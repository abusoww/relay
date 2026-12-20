import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { enrichDocument, getDb, getSettings, runWithBusyRetry, safeJsonArray, setSetting, toPlain } from '@/lib/db';
import {
  buildAutoDerkenarAz,
  computeDueDateIso,
  getSlaMeta,
  OFFICIAL_UNIT_IDS,
  SLA_TIERS,
} from '@/lib/taxonomy';
import { maskPiiLocal } from '@/lib/security-shield';
import type { DocumentRow, ExecutionType, SlaTier } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const existing = toPlain<DocumentRow>(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
    );
    if (!existing) {
      return NextResponse.json({ ok: false, error: 'Sənəd tapılmadı' }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      final_unit_id?: string;
      co_executors?: string[];
      sla_tier?: SlaTier;
      execution_type?: ExecutionType;
      controlled?: boolean;
      derkenar_az?: string;
      actor?: string;
    };

    const settings = getSettings(db);
    const actor = (body.actor || settings.active_clerk_name || 'N. Abuşov').trim();

    // Enforce M.7.13 conflict lock server-side: accused faculty can NEVER be chosen and SLA cannot be downgraded!
    let finalUnitId =
      body.final_unit_id && OFFICIAL_UNIT_IDS.has(body.final_unit_id)
        ? body.final_unit_id
        : existing.final_unit_id;

    let slaTier: SlaTier =
      body.sla_tier && body.sla_tier in SLA_TIERS
        ? body.sla_tier
        : existing.sla_tier;

    const rawCoExecutors: string[] = Array.isArray(body.co_executors)
      ? body.co_executors
      : safeJsonArray(existing.co_executors_json);

    if (existing.m713_conflict_lock === 1) {
      finalUnitId = 'unit-rektorluq';
      slaTier = 'ETHICS_INVESTIGATION_20D';
    }

    let coExecutors = Array.from(
      new Set(
        rawCoExecutors.filter(
          (u) => typeof u === 'string' && OFFICIAL_UNIT_IDS.has(u) && u !== finalUnitId
        )
      )
    );

    if (existing.m713_conflict_lock === 1) {
      coExecutors = coExecutors.filter(
        (u) => u !== existing.m713_blocked_unit_id && !u.startsWith('fac-')
      );
    }

    if (
      existing.folder === 'quarantine' ||
      existing.folder === 'spam' ||
      existing.status === 'completed' ||
      finalUnitId === 'out-of-scope-spam' ||
      body.final_unit_id === 'out-of-scope-spam'
    ) {
      const errorMsg =
        existing.status === 'completed'
          ? 'Tamamlanmış sənəd yenidən təsdiqlənib AzDOC-a göndərilə bilməz.'
          : 'Karantin və ya Spam qovluğundakı sənəd birbaşa AzDOC-a göndərilə bilməz — əvvəlcə Gələnlərə qaytarın.';
      return NextResponse.json({ ok: false, error: errorMsg }, { status: 409 });
    }

    const slaMeta = getSlaMeta(slaTier);
    const createdDateIso =
      existing.created_at && /^\d{4}-\d{2}-\d{2}/.test(existing.created_at)
        ? existing.created_at.slice(0, 10)
        : undefined;
    const dueDateIso = computeDueDateIso(slaMeta.working_days, createdDateIso);
    const executionType: ExecutionType = body.execution_type ?? existing.execution_type;
    const controlled = body.controlled === undefined ? existing.controlled : body.controlled ? 1 : 0;
    const derkenarAz =
      (body.derkenar_az && body.derkenar_az.trim()) ||
      buildAutoDerkenarAz({
        unitId: finalUnitId,
        coExecutors,
        summaryAz: existing.summary_az,
        slaWorkingDays: slaMeta.working_days,
        executionType,
        m713Lock: existing.m713_conflict_lock === 1,
      });

    const operatorOverride =
      existing.ai_suggested_unit_id &&
      existing.ai_suggested_unit_id !== finalUnitId &&
      existing.m713_conflict_lock === 0
        ? 1
        : 0;

    const now = new Date().toISOString();
    let regNumber: string | null = null;
    let earlyResp: NextResponse | null = null;

    runWithBusyRetry(() => {
      earlyResp = null;
      db.exec('BEGIN IMMEDIATE');
      try {
        const freshDoc = toPlain<DocumentRow>(
          db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
        );
        if (!freshDoc) {
          db.exec('ROLLBACK');
          earlyResp = NextResponse.json({ ok: false, error: 'Sənəd tapılmadı' }, { status: 404 });
          return;
        }
        if (
          freshDoc.folder === 'quarantine' ||
          freshDoc.folder === 'spam' ||
          freshDoc.status === 'completed'
        ) {
          db.exec('ROLLBACK');
          earlyResp = NextResponse.json(
            {
              ok: false,
              error:
                freshDoc.status === 'completed'
                  ? 'Tamamlanmış sənəd yenidən təsdiqlənib AzDOC-a göndərilə bilməz.'
                  : 'Karantin və ya Spam qovluğundakı sənəd birbaşa AzDOC-a göndərilə bilməz — əvvəlcə Gələnlərə qaytarın.',
            },
            { status: 409 }
          );
          return;
        }

        regNumber = freshDoc.reg_number;
        if (!regNumber) {
          const seqRow = toPlain<{ value: string }>(
            db.prepare("SELECT value FROM app_settings WHERE key = 'last_reg_seq'").get()
          );
          let nextSeq = Number(seqRow?.value || '4182') + 1;
          regNumber = `VM-${nextSeq}`;
          while (db.prepare('SELECT 1 FROM documents WHERE reg_number = ?').get(regNumber)) {
            nextSeq += 1;
            regNumber = `VM-${nextSeq}`;
          }
          setSetting(db, 'last_reg_seq', String(nextSeq));
        }

        const existingAz = toPlain<{ id: number; status: 'new' | 'in_progress' | 'completed' }>(
          db.prepare('SELECT id, status FROM azdoc_inbox WHERE doc_id = ?').get(id)
        );
        if (existingAz?.status === 'completed') {
          db.exec('ROLLBACK');
          earlyResp = NextResponse.json(
            {
              ok: false,
              error: 'Tamamlanmış sənəd yenidən təsdiqlənib AzDOC-a göndərilə bilməz.',
            },
            { status: 409 }
          );
          return;
        }

        const nextAzStatus = existingAz?.status === 'in_progress' ? 'in_progress' : 'new';
        const nextDocStatus =
          nextAzStatus === 'in_progress' || freshDoc.status === 'in_progress'
            ? 'in_progress'
            : 'sent_to_azdoc';

        db.prepare(
          `UPDATE documents
           SET reg_number = ?,
               final_unit_id = ?,
               co_executors_json = ?,
               sla_tier = ?,
               sla_working_days = ?,
               sla_law_article = ?,
               due_date_iso = ?,
               execution_type = ?,
               controlled = ?,
               derkenar_az = ?,
               folder = 'sent',
               status = ?,
               operator_override = ?,
               updated_at = ?
           WHERE id = ?`
        ).run(
          regNumber,
          finalUnitId,
          JSON.stringify(coExecutors),
          slaMeta.tier,
          slaMeta.working_days,
          slaMeta.law_article,
          dueDateIso,
          executionType,
          controlled,
          derkenarAz,
          nextDocStatus,
          operatorOverride,
          now,
          id
        );

        if (existingAz) {
          db.prepare(
            `UPDATE azdoc_inbox
             SET reg_number = ?, unit_id = ?, co_executors_json = ?, derkenar_az = ?,
                 sla_law_article = ?, due_date_iso = ?, controlled = ?, status = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            regNumber,
            finalUnitId,
            JSON.stringify(coExecutors),
            derkenarAz,
            slaMeta.law_article,
            dueDateIso,
            controlled,
            nextAzStatus,
            now,
            existingAz.id
          );
        } else {
          db.prepare(
            `INSERT INTO azdoc_inbox (
              doc_id, reg_number, unit_id, co_executors_json, derkenar_az,
              sla_law_article, due_date_iso, controlled, status, delivered_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
          ).run(
            id,
            regNumber,
            finalUnitId,
            JSON.stringify(coExecutors),
            derkenarAz,
            slaMeta.law_article,
            dueDateIso,
            controlled,
            now,
            now
          );
        }

        if (
          operatorOverride === 1 &&
          freshDoc.injection_detected === 0 &&
          (freshDoc.fraud_risk_level || 'none') === 'none' &&
          freshDoc.quarantine_released === 0 &&
          freshDoc.ai_suggested_unit_id !== 'out-of-scope-spam' &&
          freshDoc.special_category_m216 === 0 &&
          freshDoc.confidential === 0 &&
          freshDoc.m713_conflict_lock === 0
        ) {
          const safeSummary = maskPiiLocal(freshDoc.summary_az || freshDoc.subject_title || '')
            .maskedText.replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120);
          if (safeSummary.length >= 8) {
            db.prepare(
              `INSERT INTO routing_memory (masked_summary, ai_unit_id, final_unit_id, sla_tier, created_at)
               VALUES (?, ?, ?, ?, ?)`
            ).run(safeSummary, freshDoc.ai_suggested_unit_id, finalUnitId, slaMeta.tier, now);
            const memRow = toPlain<{ value: string }>(
              db.prepare("SELECT value FROM app_settings WHERE key = 'memory_ver'").get()
            );
            const nextMemVer = Number(memRow?.value || '1') + 1;
            setSetting(db, 'memory_ver', String(nextMemVer));
          }
        }

        appendAuditLog(db, {
          actor,
          action: operatorOverride ? 'Kargüzar düzəlişi + göndərildi' : 'AzDOC-a göndərildi',
          docId: id,
          aiUnit: freshDoc.ai_suggested_unit_id,
          finalUnit: finalUnitId,
          operatorOverride,
          details: {
            reg_number: regNumber,
            sla_tier: slaMeta.tier,
            co_executors: coExecutors,
            azdoc_mode: settings.azdoc_mode || 'sandbox',
          },
          inTransaction: true,
        });

        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    });

    if (earlyResp) return earlyResp;

    const updated = toPlain<DocumentRow>(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
    )!;

    return NextResponse.json({
      ok: true,
      reg_number: regNumber,
      status: updated.status,
      document: enrichDocument(updated),
    });
  } catch (err) {
    console.error('[POST /api/documents/[id]/approve]', err);
    return NextResponse.json(
      { ok: false, error: 'Sənəd AzDOC-a göndərilərkən xəta baş verdi' },
      { status: 500 }
    );
  }
}

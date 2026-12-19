import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { enrichDocument, getDb, getSettings, setSetting, toPlain } from '@/lib/db';
import {
  buildAutoDerkenarAz,
  computeDueDateIso,
  getSlaMeta,
  OFFICIAL_UNIT_IDS,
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

    // Enforce M.7.13 conflict lock server-side: accused faculty can NEVER be chosen!
    let finalUnitId =
      body.final_unit_id && OFFICIAL_UNIT_IDS.has(body.final_unit_id)
        ? body.final_unit_id
        : existing.final_unit_id;
    let coExecutors = Array.isArray(body.co_executors)
      ? body.co_executors.filter((u) => OFFICIAL_UNIT_IDS.has(u) && u !== finalUnitId)
      : JSON.parse(existing.co_executors_json || '[]');

    if (existing.m713_conflict_lock === 1) {
      finalUnitId = 'unit-rektorluq';
      coExecutors = coExecutors.filter(
        (u: string) => u !== existing.m713_blocked_unit_id && !u.startsWith('fac-')
      );
    }

    if (
      existing.folder === 'quarantine' ||
      existing.folder === 'spam' ||
      finalUnitId === 'out-of-scope-spam' ||
      body.final_unit_id === 'out-of-scope-spam'
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Karantin və ya Spam qovluğundakı sənəd birbaşa AzDOC-a göndərilə bilməz — əvvəlcə Gələnlərə qaytarın.',
        },
        { status: 409 }
      );
    }

    const slaTier: SlaTier = body.sla_tier ?? existing.sla_tier;
    const slaMeta = getSlaMeta(slaTier);
    const dueDateIso = computeDueDateIso(slaMeta.working_days);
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
    let regNumber = existing.reg_number;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (!regNumber) {
        const nextSeq = Number(settings.last_reg_seq || '4182') + 1;
        setSetting(db, 'last_reg_seq', String(nextSeq));
        regNumber = `VM-${nextSeq}`;
      }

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
             status = 'sent_to_azdoc',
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
        operatorOverride,
        now,
        id
      );

      // Upsert into azdoc_inbox
      const existingAz = toPlain<{ id: number }>(
        db.prepare('SELECT id FROM azdoc_inbox WHERE doc_id = ?').get(id)
      );
      if (existingAz) {
        db.prepare(
          `UPDATE azdoc_inbox
           SET reg_number = ?, unit_id = ?, co_executors_json = ?, derkenar_az = ?,
               sla_law_article = ?, due_date_iso = ?, controlled = ?, status = 'new', updated_at = ?
           WHERE id = ?`
        ).run(
          regNumber,
          finalUnitId,
          JSON.stringify(coExecutors),
          derkenarAz,
          slaMeta.law_article,
          dueDateIso,
          controlled,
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

      // Silent safe precedent memory: ONLY on clean non-quarantined, non-M216, non-confidential overrides!
      if (
        operatorOverride === 1 &&
        existing.injection_detected === 0 &&
        existing.special_category_m216 === 0 &&
        existing.confidential === 0 &&
        existing.m713_conflict_lock === 0
      ) {
        const safeSummary = maskPiiLocal(existing.summary_az || existing.subject_title || '')
          .maskedText.replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        if (safeSummary.length >= 8) {
          db.prepare(
            `INSERT INTO routing_memory (masked_summary, ai_unit_id, final_unit_id, sla_tier, created_at)
             VALUES (?, ?, ?, ?, ?)`
          ).run(safeSummary, existing.ai_suggested_unit_id, finalUnitId, slaMeta.tier, now);
          const nextMemVer = Number(settings.memory_ver || '1') + 1;
          setSetting(db, 'memory_ver', String(nextMemVer));
        }
      }

      appendAuditLog(db, {
        actor,
        action: operatorOverride ? 'Kargüzar düzəlişi + göndərildi' : 'AzDOC-a göndərildi',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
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

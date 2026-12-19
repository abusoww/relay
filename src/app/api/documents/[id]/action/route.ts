import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { enrichDocument, getDb, getSettings, safeJsonArray, toPlain } from '@/lib/db';
import { classifyOffline } from '@/lib/offline-classifier';
import { applyM713Lock, detectSpecialCategoryM216 } from '@/lib/security-shield';
import { buildAutoDerkenarAz, computeDueDateIso, getSlaMeta, OFFICIAL_UNIT_IDS } from '@/lib/taxonomy';
import type { AiProviderTier, DocumentRow, ExecutionType, SlaTier } from '@/lib/types';

export const dynamic = 'force-dynamic';

function normalizeConfidence(c: number): number {
  if (!Number.isFinite(c)) return 0;
  const pct = c > 0 && c <= 1 ? Math.round(c * 100) : Math.round(c);
  return Math.max(0, Math.min(100, pct));
}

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
      action?: 'mark_spam' | 'release_quarantine' | 'restore_to_inbox';
      actor?: string;
    };
    const settings = getSettings(db);
    const actor = (body.actor || settings.active_clerk_name || 'N. Abuşov').trim();
    const now = new Date().toISOString();
    const createdDateIso =
      existing.created_at && /^\d{4}-\d{2}-\d{2}/.test(existing.created_at)
        ? existing.created_at.slice(0, 10)
        : undefined;

    if (body.action === 'mark_spam') {
      if (existing.folder === 'sent' || existing.reg_number !== null) {
        return NextResponse.json(
          {
            ok: false,
            error: 'AzDOC-a göndərilmiş sənəd Spam qovluğuna köçürülə bilməz',
          },
          { status: 409 }
        );
      }

      db.prepare(
        `UPDATE documents
         SET folder = 'spam', status = 'spam', final_unit_id = 'out-of-scope-spam', updated_at = ?
         WHERE id = ?`
      ).run(now, id);
      appendAuditLog(db, {
        actor,
        action: 'Spam / Kənar olaraq işarələndi',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: 'out-of-scope-spam',
      });
    } else if (body.action === 'release_quarantine') {
      if (existing.folder !== 'quarantine') {
        return NextResponse.json(
          {
            ok: false,
            error: 'Yalnız Karantin qovluğundakı sənədlər karantindən çıxarıla bilər',
          },
          { status: 409 }
        );
      }

      const rawText = existing.extracted_text_original || existing.extracted_text_masked || '';
      const m216Check = detectSpecialCategoryM216(`${existing.original_filename}\n${rawText}`);
      const specialCategoryM216 = existing.special_category_m216 === 1 || m216Check.triggered ? 1 : 0;

      let unitId = existing.final_unit_id;
      let aiSuggestedUnitId = existing.ai_suggested_unit_id;
      let confidence = normalizeConfidence(existing.ai_confidence);
      let coExecutors = safeJsonArray(existing.co_executors_json);
      let slaTier: SlaTier = existing.sla_tier;
      let summaryAz = existing.summary_az;
      let reason = existing.reason_az;
      let aiProviderTier: AiProviderTier =
        existing.ai_provider_tier === 'quarantined' ? 'tier3_offline' : existing.ai_provider_tier;

      const needsReclassify =
        confidence === 0 ||
        unitId === 'unit-smis' ||
        unitId === 'out-of-scope-spam' ||
        existing.ai_provider_tier === 'quarantined';

      if (needsReclassify) {
        const reclassified = classifyOffline(rawText, {
          filename: existing.original_filename,
          m216Triggered: specialCategoryM216 === 1,
        });
        unitId =
          reclassified.unit_id === 'out-of-scope-spam' ? 'unit-smis' : reclassified.unit_id;
        aiSuggestedUnitId = unitId;
        confidence = normalizeConfidence(reclassified.confidence);
        slaTier = reclassified.sla_tier;
        coExecutors = reclassified.co_executors.filter(
          (u) => OFFICIAL_UNIT_IDS.has(u) && u !== unitId
        );
        summaryAz = reclassified.summary_az || summaryAz;
        aiProviderTier = specialCategoryM216 === 1 ? 'blocked_m216' : 'tier3_offline';
        reason = 'Kargüzar tərəfindən karantindən çıxarıldı və yenidən təsnif edildi';
      }

      if (specialCategoryM216 === 1) {
        aiProviderTier = 'blocked_m216';
      }

      const m713 = applyM713Lock({
        text: rawText,
        slaTier,
        unitId,
        coExecutors,
      });

      const m713ConflictLock = existing.m713_conflict_lock === 1 || m713.locked ? 1 : 0;
      const m713BlockedUnitId = m713.blockedUnitId ?? existing.m713_blocked_unit_id ?? null;

      if (m713ConflictLock === 1) {
        unitId = 'unit-rektorluq';
        slaTier = 'ETHICS_INVESTIGATION_20D';
        if (needsReclassify) {
          aiSuggestedUnitId = 'unit-rektorluq';
        }
        coExecutors = Array.from(
          new Set(
            m713.coExecutors.filter(
              (u) =>
                OFFICIAL_UNIT_IDS.has(u) &&
                u !== 'unit-rektorluq' &&
                u !== m713BlockedUnitId &&
                !u.startsWith('fac-')
            )
          )
        );
      } else {
        coExecutors = Array.from(
          new Set(coExecutors.filter((u) => OFFICIAL_UNIT_IDS.has(u) && u !== unitId))
        );
      }

      const confidential =
        existing.confidential === 1 || m713ConflictLock === 1 || specialCategoryM216 === 1 ? 1 : 0;
      const slaMeta = getSlaMeta(slaTier);
      const due = computeDueDateIso(slaMeta.working_days, createdDateIso);
      const derkenar = buildAutoDerkenarAz({
        unitId,
        coExecutors,
        summaryAz: summaryAz || existing.subject_title || 'daxil olmuş müraciət',
        slaWorkingDays: slaMeta.working_days,
        executionType: existing.execution_type,
        m713Lock: m713ConflictLock === 1,
      });

      db.prepare(
        `UPDATE documents
         SET folder = 'inbox',
             status = 'pending_review',
             quarantine_released = 1,
             final_unit_id = ?,
             ai_suggested_unit_id = ?,
             ai_confidence = ?,
             co_executors_json = ?,
             ai_provider_tier = ?,
             m713_conflict_lock = ?,
             m713_blocked_unit_id = ?,
             special_category_m216 = ?,
             confidential = ?,
             sla_tier = ?,
             sla_working_days = ?,
             sla_law_article = ?,
             due_date_iso = ?,
             derkenar_az = ?,
             reason_az = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        unitId,
        aiSuggestedUnitId,
        confidence,
        JSON.stringify(coExecutors),
        aiProviderTier,
        m713ConflictLock,
        m713BlockedUnitId,
        specialCategoryM216,
        confidential,
        slaMeta.tier,
        slaMeta.working_days,
        slaMeta.law_article,
        due,
        derkenar,
        reason,
        now,
        id
      );
      appendAuditLog(db, {
        actor,
        action: 'Karantindən çıxarıldı (kargüzar təsdiqi)',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: unitId,
        details: { quarantine_released_by: actor },
      });
    } else if (body.action === 'restore_to_inbox') {
      if (existing.folder !== 'spam') {
        return NextResponse.json(
          {
            ok: false,
            error: 'Yalnız Spam qovluğundakı sənədlər Gələnlərə qaytarıla bilər',
          },
          { status: 409 }
        );
      }

      const rawText = existing.extracted_text_original || existing.extracted_text_masked || '';
      const m216Check = detectSpecialCategoryM216(`${existing.original_filename}\n${rawText}`);
      const specialCategoryM216 = existing.special_category_m216 === 1 || m216Check.triggered ? 1 : 0;

      const reclassified = classifyOffline(rawText, {
        filename: existing.original_filename,
        m216Triggered: specialCategoryM216 === 1,
      });

      let targetUnit =
        reclassified.unit_id && reclassified.unit_id !== 'out-of-scope-spam'
          ? reclassified.unit_id
          : existing.ai_suggested_unit_id &&
              existing.ai_suggested_unit_id !== 'out-of-scope-spam' &&
              OFFICIAL_UNIT_IDS.has(existing.ai_suggested_unit_id)
            ? existing.ai_suggested_unit_id
            : 'unit-smis';
      let slaTier: SlaTier = reclassified.sla_tier;
      let coExecutors = Array.from(
        new Set(
          (reclassified.co_executors || []).filter(
            (u) => OFFICIAL_UNIT_IDS.has(u) && u !== targetUnit
          )
        )
      );

      const m713 = applyM713Lock({
        text: rawText,
        slaTier,
        unitId: targetUnit,
        coExecutors,
      });
      const m713ConflictLock = existing.m713_conflict_lock === 1 || m713.locked ? 1 : 0;
      const m713BlockedUnitId = m713.blockedUnitId ?? existing.m713_blocked_unit_id ?? null;

      if (m713ConflictLock === 1) {
        targetUnit = 'unit-rektorluq';
        slaTier = 'ETHICS_INVESTIGATION_20D';
        coExecutors = Array.from(
          new Set(
            m713.coExecutors.filter(
              (u) =>
                OFFICIAL_UNIT_IDS.has(u) &&
                u !== 'unit-rektorluq' &&
                u !== m713BlockedUnitId &&
                !u.startsWith('fac-')
            )
          )
        );
      }

      const aiSuggestedUnitId =
        existing.ai_suggested_unit_id === 'out-of-scope-spam'
          ? targetUnit
          : existing.ai_suggested_unit_id;
      const confidence = normalizeConfidence(reclassified.confidence);
      const confidential =
        existing.confidential === 1 || m713ConflictLock === 1 || specialCategoryM216 === 1 ? 1 : 0;
      const slaMeta = getSlaMeta(slaTier);
      const due = computeDueDateIso(slaMeta.working_days, createdDateIso);
      const executionType: ExecutionType = 'Cavab hazırlanmalı';
      const summaryForDerkenar =
        reclassified.unit_id !== 'out-of-scope-spam' && reclassified.summary_az
          ? reclassified.summary_az
          : existing.summary_az || existing.subject_title || 'daxil olmuş müraciət';
      const derkenar = buildAutoDerkenarAz({
        unitId: targetUnit,
        coExecutors,
        summaryAz: summaryForDerkenar,
        slaWorkingDays: slaMeta.working_days,
        executionType,
        m713Lock: m713ConflictLock === 1,
      });

      db.prepare(
        `UPDATE documents
         SET folder = 'inbox',
             status = 'pending_review',
             final_unit_id = ?,
             ai_suggested_unit_id = ?,
             ai_confidence = ?,
             co_executors_json = ?,
             sla_tier = ?,
             sla_working_days = ?,
             sla_law_article = ?,
             due_date_iso = ?,
             execution_type = ?,
             controlled = 1,
             derkenar_az = ?,
             m713_conflict_lock = ?,
             m713_blocked_unit_id = ?,
             special_category_m216 = ?,
             confidential = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        targetUnit,
        aiSuggestedUnitId,
        confidence,
        JSON.stringify(coExecutors),
        slaMeta.tier,
        slaMeta.working_days,
        slaMeta.law_article,
        due,
        executionType,
        derkenar,
        m713ConflictLock,
        m713BlockedUnitId,
        specialCategoryM216,
        confidential,
        now,
        id
      );
      appendAuditLog(db, {
        actor,
        action: 'Gələnlərə qaytarıldı',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: targetUnit,
      });
    } else {
      return NextResponse.json({ ok: false, error: 'Naməlum əməliyyat' }, { status: 400 });
    }

    const updated = toPlain<DocumentRow>(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
    )!;
    return NextResponse.json({ ok: true, document: enrichDocument(updated) });
  } catch (err) {
    console.error('[POST /api/documents/[id]/action]', err);
    return NextResponse.json({ ok: false, error: 'Əməliyyat icra edilmədi' }, { status: 500 });
  }
}

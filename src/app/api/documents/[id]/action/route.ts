import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { enrichDocument, getDb, getSettings, toPlain } from '@/lib/db';
import { classifyOffline } from '@/lib/offline-classifier';
import { buildAutoDerkenarAz, computeDueDateIso, getSlaMeta } from '@/lib/taxonomy';
import type { DocumentRow } from '@/lib/types';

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
      action?: 'mark_spam' | 'release_quarantine' | 'restore_to_inbox';
      actor?: string;
    };
    const settings = getSettings(db);
    const actor = (body.actor || settings.active_clerk_name || 'N. Abuşov').trim();
    const now = new Date().toISOString();

    if (body.action === 'mark_spam') {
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
      // Re-classify cleanly if previously parked without unit/confidence
      let unitId = existing.final_unit_id;
      let confidence = existing.ai_confidence;
      let derkenar = existing.derkenar_az;
      let slaTier = existing.sla_tier;
      let reason = existing.reason_az;
      if (confidence === 0 || unitId === 'unit-smis') {
        const reclassified = classifyOffline(existing.extracted_text_masked || existing.extracted_text_original, {
          filename: existing.original_filename,
        });
        unitId = reclassified.unit_id === 'out-of-scope-spam' ? 'unit-smis' : reclassified.unit_id;
        confidence = reclassified.confidence;
        slaTier = reclassified.sla_tier;
        const slaMeta = getSlaMeta(slaTier);
        derkenar = buildAutoDerkenarAz({
          unitId,
          summaryAz: reclassified.summary_az,
          slaWorkingDays: slaMeta.working_days,
        });
        reason = 'Kargüzar tərəfindən karantindən çıxarıldı və yenidən təsnif edildi';
      }
      const slaMeta = getSlaMeta(slaTier);
      const due = computeDueDateIso(slaMeta.working_days);
      db.prepare(
        `UPDATE documents
         SET folder = 'inbox',
             status = 'pending_review',
             quarantine_released = 1,
             final_unit_id = ?,
             ai_suggested_unit_id = ?,
             ai_confidence = ?,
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
        unitId,
        confidence,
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
      const targetUnit =
        existing.ai_suggested_unit_id === 'out-of-scope-spam'
          ? 'unit-smis'
          : existing.ai_suggested_unit_id;
      db.prepare(
        `UPDATE documents
         SET folder = 'inbox', status = 'pending_review', final_unit_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(targetUnit, now, id);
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

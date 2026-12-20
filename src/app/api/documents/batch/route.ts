import fs from 'node:fs';
import path from 'node:path';
import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import {
  getDataPaths,
  getDb,
  getSettings,
  runWithBusyRetry,
  safeJsonArray,
  setSetting,
  toPlain,
} from '@/lib/db';
import { classifyOffline } from '@/lib/offline-classifier';
import { applyM713Lock, detectSpecialCategoryM216, maskPiiLocal } from '@/lib/security-shield';
import {
  buildAutoDerkenarAz,
  computeDueDateIso,
  getSlaMeta,
  OFFICIAL_UNIT_IDS,
} from '@/lib/taxonomy';
import type { AiProviderTier, DocumentRow, ExecutionType, SlaTier } from '@/lib/types';

export const dynamic = 'force-dynamic';

type BatchAction =
  | 'approve'
  | 'archive_doc'
  | 'mark_spam'
  | 'release_quarantine'
  | 'restore_to_inbox'
  | 'restore_from_archive'
  | 'reassign_unit'
  | 'delete_doc';

const ALLOWED_ACTIONS = new Set<BatchAction>([
  'approve',
  'archive_doc',
  'mark_spam',
  'release_quarantine',
  'restore_to_inbox',
  'restore_from_archive',
  'reassign_unit',
  'delete_doc',
]);

interface BatchRequestBody {
  ids?: string[];
  action?: BatchAction;
  unit_id?: string;
  actor?: string;
}

function normalizeConfidence(c: number): number {
  if (!Number.isFinite(c)) return 0;
  const pct = c > 0 && c <= 1 ? Math.round(c * 100) : Math.round(c);
  return Math.max(0, Math.min(100, pct));
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as BatchRequestBody;
    const rawIds = Array.isArray(body.ids) ? body.ids : [];
    const ids = Array.from(
      new Set(
        rawIds
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter(Boolean)
      )
    ).slice(0, 200);

    if (ids.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Ən azı bir sənəd seçilməlidir' },
        { status: 400 }
      );
    }

    const action = body.action;
    if (!action || !ALLOWED_ACTIONS.has(action)) {
      return NextResponse.json(
        { ok: false, error: 'Naməlum toplu əməliyyat növü' },
        { status: 400 }
      );
    }

    const nextUnitId = (body.unit_id || '').trim();
    if (action === 'reassign_unit' && (!nextUnitId || !OFFICIAL_UNIT_IDS.has(nextUnitId))) {
      return NextResponse.json(
        { ok: false, error: 'Düzgün BDU bölməsi seçilməyib' },
        { status: 400 }
      );
    }

    const db = getDb();
    const settings = getSettings(db);
    const actor = (body.actor || settings.active_clerk_name || 'N. Abuşov').trim();
    const now = new Date().toISOString();

    const processedIds: string[] = [];
    const skippedIds: string[] = [];
    const regNumbers: string[] = [];
    const filesToUnlink: string[] = [];

    runWithBusyRetry(() => {
      processedIds.length = 0;
      skippedIds.length = 0;
      regNumbers.length = 0;
      filesToUnlink.length = 0;

      db.exec('BEGIN IMMEDIATE');
      try {
        for (const id of ids) {
          const existing = toPlain<DocumentRow>(
            db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
          );
          if (!existing) {
            skippedIds.push(id);
            continue;
          }

          const createdDateIso =
            existing.created_at && /^\d{4}-\d{2}-\d{2}/.test(existing.created_at)
              ? existing.created_at.slice(0, 10)
              : undefined;

          if (action === 'approve') {
            if (
              existing.folder !== 'inbox' ||
              existing.status === 'completed' ||
              existing.status === 'sent_to_azdoc' ||
              existing.status === 'in_progress' ||
              (existing.final_unit_id === 'out-of-scope-spam' && existing.m713_conflict_lock !== 1)
            ) {
              skippedIds.push(id);
              continue;
            }

            let finalUnitId = OFFICIAL_UNIT_IDS.has(existing.final_unit_id)
              ? existing.final_unit_id
              : 'unit-smis';
            let slaTier: SlaTier = existing.sla_tier;
            let coExecutors = Array.from(
              new Set(
                safeJsonArray(existing.co_executors_json).filter(
                  (u) => OFFICIAL_UNIT_IDS.has(u) && u !== finalUnitId
                )
              )
            );

            if (existing.m713_conflict_lock === 1) {
              finalUnitId = 'unit-rektorluq';
              slaTier = 'ETHICS_INVESTIGATION_20D';
              coExecutors = coExecutors.filter(
                (u) => u !== existing.m713_blocked_unit_id && !u.startsWith('fac-')
              );
            }

            const slaMeta = getSlaMeta(slaTier);
            const dueDateIso = computeDueDateIso(slaMeta.working_days, createdDateIso);
            const executionType: ExecutionType = existing.execution_type || 'Cavab hazırlanmalı';
            const derkenarAz =
              (existing.derkenar_az && existing.derkenar_az.trim()) ||
              buildAutoDerkenarAz({
                unitId: finalUnitId,
                coExecutors,
                summaryAz: existing.summary_az || existing.subject_title,
                slaWorkingDays: slaMeta.working_days,
                executionType,
                m713Lock: existing.m713_conflict_lock === 1,
              });

            const existingAz = toPlain<{ id: number; status: 'new' | 'in_progress' | 'completed' }>(
              db.prepare('SELECT id, status FROM azdoc_inbox WHERE doc_id = ?').get(id)
            );
            if (existingAz?.status === 'completed') {
              skippedIds.push(id);
              continue;
            }

            let regNumber = existing.reg_number;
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

            const operatorOverride =
              existing.ai_suggested_unit_id &&
              existing.ai_suggested_unit_id !== finalUnitId &&
              existing.m713_conflict_lock === 0
                ? 1
                : 0;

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
                   controlled = 1,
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
              derkenarAz,
              operatorOverride,
              now,
              id
            );

            if (existingAz) {
              db.prepare(
                `UPDATE azdoc_inbox
                 SET reg_number = ?, unit_id = ?, co_executors_json = ?, derkenar_az = ?,
                     sla_law_article = ?, due_date_iso = ?, controlled = 1, status = 'new', updated_at = ?
                 WHERE id = ?`
              ).run(
                regNumber,
                finalUnitId,
                JSON.stringify(coExecutors),
                derkenarAz,
                slaMeta.law_article,
                dueDateIso,
                now,
                existingAz.id
              );
            } else {
              db.prepare(
                `INSERT INTO azdoc_inbox (
                  doc_id, reg_number, unit_id, co_executors_json, derkenar_az,
                  sla_law_article, due_date_iso, controlled, status, delivered_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'new', ?, ?)`
              ).run(
                id,
                regNumber,
                finalUnitId,
                JSON.stringify(coExecutors),
                derkenarAz,
                slaMeta.law_article,
                dueDateIso,
                now,
                now
              );
            }

            if (
              operatorOverride === 1 &&
              existing.injection_detected === 0 &&
              (existing.fraud_risk_level || 'none') === 'none' &&
              existing.quarantine_released === 0 &&
              existing.ai_suggested_unit_id !== 'out-of-scope-spam' &&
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
                const memRow = toPlain<{ value: string }>(
                  db.prepare("SELECT value FROM app_settings WHERE key = 'memory_ver'").get()
                );
                setSetting(db, 'memory_ver', String(Number(memRow?.value || '1') + 1));
              }
            }

            appendAuditLog(db, {
              actor,
              action: 'Toplu təsdiq + AzDOC-a göndərildi',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: finalUnitId,
              operatorOverride,
              details: {
                reg_number: regNumber,
                sla_tier: slaMeta.tier,
                batch_size: ids.length,
              },
              inTransaction: true,
            });

            regNumbers.push(regNumber);
            processedIds.push(id);
          } else if (action === 'reassign_unit') {
            if (existing.folder !== 'inbox' || existing.m713_conflict_lock === 1) {
              skippedIds.push(id);
              continue;
            }
            const nextCoExecutors = safeJsonArray(existing.co_executors_json).filter(
              (u) => OFFICIAL_UNIT_IDS.has(u) && u !== nextUnitId
            );
            const nextDerkenar = buildAutoDerkenarAz({
              unitId: nextUnitId,
              coExecutors: nextCoExecutors,
              summaryAz: existing.summary_az || existing.subject_title || 'daxil olmuş müraciət',
              slaWorkingDays: existing.sla_working_days,
              executionType: existing.execution_type,
              m713Lock: false,
            });
            const operatorOverride = nextUnitId !== existing.ai_suggested_unit_id ? 1 : 0;

            db.prepare(
              `UPDATE documents
               SET final_unit_id = ?,
                   co_executors_json = ?,
                   derkenar_az = ?,
                   operator_override = ?,
                   updated_at = ?
               WHERE id = ?`
            ).run(
              nextUnitId,
              JSON.stringify(nextCoExecutors),
              nextDerkenar,
              operatorOverride,
              now,
              id
            );

            appendAuditLog(db, {
              actor,
              action: 'Toplu bölmə dəyişikliyi',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: nextUnitId,
              operatorOverride,
              details: { batch_size: ids.length },
              inTransaction: true,
            });
            processedIds.push(id);
          } else if (action === 'archive_doc') {
            if (existing.folder === 'archive') {
              skippedIds.push(id);
              continue;
            }
            db.prepare(`UPDATE documents SET folder = 'archive', updated_at = ? WHERE id = ?`).run(
              now,
              id
            );
            appendAuditLog(db, {
              actor,
              action: 'Toplu arxivə köçürüldü',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: existing.final_unit_id,
              details: { previous_folder: existing.folder, batch_size: ids.length },
              inTransaction: true,
            });
            processedIds.push(id);
          } else if (action === 'mark_spam') {
            if (
              existing.folder === 'sent' ||
              existing.reg_number !== null ||
              existing.folder === 'spam'
            ) {
              skippedIds.push(id);
              continue;
            }
            db.prepare(
              `UPDATE documents
               SET folder = 'spam', status = 'spam', final_unit_id = 'out-of-scope-spam', updated_at = ?
               WHERE id = ?`
            ).run(now, id);
            appendAuditLog(db, {
              actor,
              action: 'Toplu Spam olaraq işarələndi',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: 'out-of-scope-spam',
              details: { batch_size: ids.length },
              inTransaction: true,
            });
            processedIds.push(id);
          } else if (action === 'release_quarantine') {
            if (existing.folder !== 'quarantine') {
              skippedIds.push(id);
              continue;
            }

            const rawText = existing.extracted_text_original || existing.extracted_text_masked || '';
            const m216Check = detectSpecialCategoryM216(`${existing.original_filename}\n${rawText}`);
            const specialCategoryM216 =
              existing.special_category_m216 === 1 || m216Check.triggered ? 1 : 0;

            let unitId = existing.final_unit_id;
            let aiSuggestedUnitId = existing.ai_suggested_unit_id;
            let confidence = normalizeConfidence(existing.ai_confidence);
            let coExecutors = safeJsonArray(existing.co_executors_json);
            let slaTier: SlaTier = existing.sla_tier;
            let summaryAz = existing.summary_az;
            let reason = existing.reason_az;
            let aiProviderTier: AiProviderTier =
              existing.ai_provider_tier === 'quarantined'
                ? 'tier3_offline'
                : existing.ai_provider_tier;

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

            const m713 = applyM713Lock({ text: rawText, slaTier, unitId, coExecutors });
            const m713ConflictLock = existing.m713_conflict_lock === 1 || m713.locked ? 1 : 0;
            const m713BlockedUnitId = m713.blockedUnitId ?? existing.m713_blocked_unit_id ?? null;

            if (m713ConflictLock === 1) {
              unitId = 'unit-rektorluq';
              slaTier = 'ETHICS_INVESTIGATION_20D';
              if (needsReclassify) aiSuggestedUnitId = 'unit-rektorluq';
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
              existing.confidential === 1 || m713ConflictLock === 1 || specialCategoryM216 === 1
                ? 1
                : 0;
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
              action: 'Toplu karantindən çıxarıldı',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: unitId,
              details: { quarantine_released_by: actor, batch_size: ids.length },
              inTransaction: true,
            });
            processedIds.push(id);
          } else if (action === 'restore_to_inbox') {
            if (existing.folder !== 'spam') {
              skippedIds.push(id);
              continue;
            }
            const rawText = existing.extracted_text_original || existing.extracted_text_masked || '';
            const m216Check = detectSpecialCategoryM216(`${existing.original_filename}\n${rawText}`);
            const specialCategoryM216 =
              existing.special_category_m216 === 1 || m216Check.triggered ? 1 : 0;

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

            const m713 = applyM713Lock({ text: rawText, slaTier, unitId: targetUnit, coExecutors });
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
              existing.confidential === 1 || m713ConflictLock === 1 || specialCategoryM216 === 1
                ? 1
                : 0;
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
              action: 'Toplu Gələnlərə qaytarıldı',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: targetUnit,
              details: { batch_size: ids.length },
              inTransaction: true,
            });
            processedIds.push(id);
          } else if (action === 'restore_from_archive') {
            if (existing.folder !== 'archive') {
              skippedIds.push(id);
              continue;
            }
            const targetFolder = existing.reg_number ? 'sent' : 'inbox';
            const targetStatus =
              targetFolder === 'sent'
                ? existing.status === 'completed' || existing.status === 'in_progress'
                  ? existing.status
                  : 'sent_to_azdoc'
                : 'pending_review';
            db.prepare(
              `UPDATE documents SET folder = ?, status = ?, updated_at = ? WHERE id = ?`
            ).run(targetFolder, targetStatus, now, id);
            appendAuditLog(db, {
              actor,
              action:
                targetFolder === 'sent'
                  ? 'Toplu arxivdən Göndərilənlərə qaytarıldı'
                  : 'Toplu arxivdən Gələnlərə qaytarıldı',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: existing.final_unit_id,
              details: { batch_size: ids.length },
              inTransaction: true,
            });
            processedIds.push(id);
          } else if (action === 'delete_doc') {
            appendAuditLog(db, {
              actor,
              action: 'Toplu sənəd silindi',
              docId: id,
              aiUnit: existing.ai_suggested_unit_id,
              finalUnit: existing.final_unit_id,
              details: {
                filename: existing.original_filename,
                previous_folder: existing.folder,
                batch_size: ids.length,
              },
              inTransaction: true,
            });
            db.prepare(
              'UPDATE documents SET duplicate_of_doc_id = NULL WHERE duplicate_of_doc_id = ?'
            ).run(id);
            db.prepare(
              'UPDATE documents SET repeat_appeal_of_doc_id = NULL WHERE repeat_appeal_of_doc_id = ?'
            ).run(id);
            db.prepare('DELETE FROM pii_vault WHERE doc_id = ?').run(id);
            db.prepare('DELETE FROM azdoc_inbox WHERE doc_id = ?').run(id);
            db.prepare('DELETE FROM documents WHERE id = ?').run(id);

            const { uploadsDir, previewsDir, attachmentsDir } = getDataPaths();
            if (
              existing.stored_file_path &&
              (existing.stored_file_path.startsWith(uploadsDir + path.sep) ||
                existing.stored_file_path.includes('/data/uploads/'))
            ) {
              filesToUnlink.push(existing.stored_file_path);
            }
            if (
              existing.preview_image_path &&
              (existing.preview_image_path.startsWith(previewsDir + path.sep) ||
                existing.preview_image_path.includes('/data/previews/'))
            ) {
              filesToUnlink.push(existing.preview_image_path);
            }
            const docAttDir = path.join(attachmentsDir, path.basename(id));
            if (fs.existsSync(docAttDir)) {
              filesToUnlink.push(docAttDir);
            }
            processedIds.push(id);
          }
        }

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

    for (const filePath of filesToUnlink) {
      try {
        if (fs.existsSync(filePath)) {
          fs.rmSync(filePath, { recursive: true, force: true });
        }
      } catch {
        // non-fatal cleanup
      }
    }

    return NextResponse.json({
      ok: true,
      processed_count: processedIds.length,
      skipped_count: skippedIds.length,
      processed_ids: processedIds,
      skipped_ids: skippedIds,
      reg_numbers: regNumbers,
    });
  } catch (err) {
    console.error('[POST /api/documents/batch]', err);
    return NextResponse.json(
      { ok: false, error: 'Toplu əməliyyat icra edilərkən xəta baş verdi' },
      { status: 500 }
    );
  }
}

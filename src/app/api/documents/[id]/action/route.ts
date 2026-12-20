import fs from 'node:fs';
import path from 'node:path';
import { NextResponse, type NextRequest } from 'next/server';
import { routeDocumentWithCascade } from '@/lib/ai-router';
import { appendAuditLog } from '@/lib/audit';
import { enrichDocument, getDataPaths, getDb, getSettings, safeJsonArray, toPlain } from '@/lib/db';
import { extractDocumentFromBuffer } from '@/lib/ingest';
import { classifyOffline } from '@/lib/offline-classifier';
import {
  applyM713Lock,
  detectSpecialCategoryM216,
  extractApplicantDisplayName,
  maskPiiLocal,
  scanPromptInjection,
} from '@/lib/security-shield';
import { buildAutoDerkenarAz, computeDueDateIso, getSlaMeta, OFFICIAL_UNIT_IDS } from '@/lib/taxonomy';
import type { AiProviderTier, DocFolder, DocStatus, DocumentRow, ExecutionType, SignatureStatus, SlaTier } from '@/lib/types';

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
      action?:
        | 'mark_spam'
        | 'release_quarantine'
        | 'restore_to_inbox'
        | 'archive_doc'
        | 'restore_from_archive'
        | 'delete_doc'
        | 'reassign_unit'
        | 'reprocess_doc';
      unit_id?: string;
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
    } else if (body.action === 'archive_doc') {
      if (existing.folder === 'archive') {
        return NextResponse.json({ ok: true, document: enrichDocument(existing) });
      }
      db.prepare(`UPDATE documents SET folder = 'archive', updated_at = ? WHERE id = ?`).run(
        now,
        id
      );
      appendAuditLog(db, {
        actor,
        action: 'Arxivə köçürüldü',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: existing.final_unit_id,
        details: { previous_folder: existing.folder },
      });
    } else if (body.action === 'restore_from_archive') {
      if (existing.folder !== 'archive') {
        return NextResponse.json(
          { ok: false, error: 'Yalnız Arxiv qovluğundakı sənədlər geri qaytarıla bilər' },
          { status: 409 }
        );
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
            ? 'Arxivdən Göndərilənlərə qaytarıldı'
            : 'Arxivdən Gələnlərə qaytarıldı',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: existing.final_unit_id,
      });
    } else if (body.action === 'reassign_unit') {
      const nextUnitId = (body.unit_id || '').trim();
      if (!nextUnitId || !OFFICIAL_UNIT_IDS.has(nextUnitId)) {
        return NextResponse.json(
          { ok: false, error: 'Düzgün BDU bölməsi seçilməyib' },
          { status: 400 }
        );
      }
      if (existing.m713_conflict_lock === 1) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Maddə 7.13 məxfilik kilidi aktivdir — bölmə dəyişdirilə bilməz',
          },
          { status: 409 }
        );
      }
      if (existing.folder !== 'inbox') {
        return NextResponse.json(
          {
            ok: false,
            error: 'Yalnız Gələnlər qovluğundakı sənədlərin bölməsi dəyişdirilə bilər',
          },
          { status: 409 }
        );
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
        action: 'İcraçı bölmə dəyişdirildi',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: nextUnitId,
        operatorOverride,
      });
    } else if (body.action === 'delete_doc') {
      appendAuditLog(db, {
        actor,
        action: 'Sənəd silindi',
        docId: id,
        aiUnit: existing.ai_suggested_unit_id,
        finalUnit: existing.final_unit_id,
        details: {
          filename: existing.original_filename,
          previous_folder: existing.folder,
        },
      });
      db.prepare('UPDATE documents SET duplicate_of_doc_id = NULL WHERE duplicate_of_doc_id = ?').run(id);
      db.prepare('UPDATE documents SET repeat_appeal_of_doc_id = NULL WHERE repeat_appeal_of_doc_id = ?').run(id);
      db.prepare('DELETE FROM documents WHERE id = ?').run(id);

      const { uploadsDir, previewsDir, attachmentsDir } = getDataPaths();
      try {
        if (
          existing.stored_file_path &&
          (existing.stored_file_path.startsWith(uploadsDir + path.sep) ||
            existing.stored_file_path.includes('/data/uploads/')) &&
          fs.existsSync(existing.stored_file_path)
        ) {
          fs.unlinkSync(existing.stored_file_path);
        }
      } catch {
        // ignore file cleanup failure
      }
      try {
        if (
          existing.preview_image_path &&
          (existing.preview_image_path.startsWith(previewsDir + path.sep) ||
            existing.preview_image_path.includes('/data/previews/')) &&
          fs.existsSync(existing.preview_image_path)
        ) {
          fs.unlinkSync(existing.preview_image_path);
        }
      } catch {
        // ignore preview cleanup failure
      }
      try {
        const docAttDir = path.join(attachmentsDir, path.basename(id));
        if (fs.existsSync(docAttDir)) {
          fs.rmSync(docAttDir, { recursive: true, force: true });
        }
      } catch {
        // ignore attachment dir cleanup failure
      }

      return NextResponse.json({ ok: true, deleted_id: id });
    } else if (body.action === 'reprocess_doc') {
      if (existing.folder === 'sent' || existing.reg_number !== null) {
        return NextResponse.json(
          { ok: false, error: 'AzDOC-a göndərilmiş sənəd yenidən analiz edilə bilməz' },
          { status: 409 }
        );
      }
      if (!existing.stored_file_path || !fs.existsSync(existing.stored_file_path)) {
        return NextResponse.json(
          { ok: false, error: 'Orijinal fayl diskdə tapılmadı' },
          { status: 404 }
        );
      }

      let extractedOriginal = existing.extracted_text_original || '';
      let processingChannel: 'A' | 'B' = existing.processing_channel;
      let signatureStatus: SignatureStatus = existing.signature_status;
      let signatureIssuer: string | null = existing.signature_issuer;
      let visionImagePaths: string[] = [];

      if (existing.preview_image_path && fs.existsSync(existing.preview_image_path)) {
        visionImagePaths = [existing.preview_image_path];
      } else if (processingChannel === 'B' || extractedOriginal.trim().length < 15) {
        const reIngested = await extractDocumentFromBuffer({
          buffer: fs.readFileSync(existing.stored_file_path),
          originalFilename: existing.original_filename,
          mimeType: existing.mime_type,
          docId: existing.id,
        });
        extractedOriginal = reIngested.extractedTextOriginal;
        processingChannel = reIngested.processingChannel;
        signatureStatus = reIngested.signatureStatus;
        signatureIssuer = reIngested.signatureIssuer;
        visionImagePaths = reIngested.visionImagePaths;
      }

      const preTextForM216 = `${existing.original_filename}\n${extractedOriginal}`;
      const m216Pre = detectSpecialCategoryM216(preTextForM216);
      const piiPre = maskPiiLocal(extractedOriginal);
      const sourceHint =
        processingChannel === 'B'
          ? 'scan'
          : existing.mime_type === 'message/rfc822'
            ? 'email'
            : existing.mime_type === 'application/pdf'
              ? 'pdf'
              : 'docx';
      const injPre = scanPromptInjection(piiPre.maskedText, sourceHint);

      const routed = await routeDocumentWithCascade({
        db,
        docId: existing.id,
        originalFilename: existing.original_filename,
        processingChannel,
        extractedTextOriginal: extractedOriginal,
        maskedText: piiPre.maskedText,
        signatureHint: signatureStatus,
        visionImagePaths,
        m216PreTriggered: m216Pre.triggered,
        injectionPreDetected: injPre.detected,
        injectionPreReason: injPre.reasonAz,
        xmlWrapped: injPre.xmlWrapped,
        xmlNonce: injPre.nonce,
      });

      const finalOriginalText =
        processingChannel === 'B' && routed.postOcrOriginalText
          ? routed.postOcrOriginalText
          : extractedOriginal;
      const finalMaskedText =
        processingChannel === 'B' && routed.postOcrMaskedText !== undefined
          ? routed.postOcrMaskedText
          : piiPre.maskedText;
      const finalPiiItems =
        processingChannel === 'B' && routed.postOcrPiiItems
          ? routed.postOcrPiiItems
          : piiPre.items;
      const finalFinHmac =
        processingChannel === 'B'
          ? routed.postOcrFinHmac ?? piiPre.finHmac
          : piiPre.finHmac;

      let finalSigStatus: SignatureStatus = signatureStatus;
      let finalSigIssuer: string | null = signatureIssuer;
      if (
        processingChannel === 'B' &&
        finalSigStatus === 'none_detected' &&
        routed.output.handwritten_signature_detected
      ) {
        finalSigStatus = 'handwritten_detected';
        finalSigIssuer = 'Əlyazma imza (OCR)';
      }

      const isSpam =
        !routed.injectionDetected &&
        (routed.output.unit_id === 'out-of-scope-spam' || !routed.output.is_bdu_relevant);
      let nextFolder: DocFolder = 'inbox';
      let nextStatus: DocStatus = 'pending_review';
      if (routed.injectionDetected) {
        nextFolder = 'quarantine';
        nextStatus = 'quarantined';
      } else if (isSpam) {
        nextFolder = 'spam';
        nextStatus = 'spam';
      } else if (routed.failClosedManualReview) {
        nextFolder = 'inbox';
        nextStatus = 'needs_manual_review';
      }

      const slaMeta = getSlaMeta(routed.output.sla_tier);
      const dueDateIso = computeDueDateIso(slaMeta.working_days, createdDateIso);
      const nextExecType: ExecutionType =
        routed.output.sla_tier === 'IMMEDIATE_24H' || routed.output.sla_tier === 'STANDARD_STATUTORY'
          ? 'Cavab hazırlanmalı'
          : 'İcra üçün';
      const nextDerkenar =
        routed.output.derkenar_az?.trim() ||
        buildAutoDerkenarAz({
          unitId: routed.output.unit_id,
          coExecutors: routed.output.co_executors,
          summaryAz: routed.output.summary_az,
          slaWorkingDays: slaMeta.working_days,
          executionType: nextExecType,
          m713Lock: routed.m713Locked,
        });
      const nextSubject =
        routed.output.subject_title_az?.trim() ||
        routed.output.summary_az?.slice(0, 72) ||
        existing.original_filename;
      const summaryBriefPayload =
        routed.output.summary_who_az ||
        routed.output.summary_what_az ||
        routed.output.summary_when_az ||
        routed.output.summary_action_az
          ? JSON.stringify({
              headline_az: routed.output.summary_az,
              who_az: routed.output.summary_who_az,
              what_az: routed.output.summary_what_az,
              when_az: routed.output.summary_when_az,
              action_az: routed.output.summary_action_az,
            })
          : null;

      db.prepare(
        `UPDATE documents
         SET subject_title = ?,
             extracted_text_original = ?,
             extracted_text_masked = ?,
             last_ai_payload_json = ?,
             folder = ?,
             status = ?,
             ai_provider_tier = ?,
             ai_model_used = ?,
             ai_latency_ms = ?,
             ai_suggested_unit_id = ?,
             ai_secondary_unit_id = ?,
             ai_confidence = ?,
             evidence_quotes_json = ?,
             reason_az = ?,
             summary_az = ?,
             summary_brief_json = ?,
             final_unit_id = ?,
             co_executors_json = ?,
             sla_tier = ?,
             sla_working_days = ?,
             sla_law_article = ?,
             due_date_iso = ?,
             execution_type = ?,
             derkenar_az = ?,
             signature_status = ?,
             signature_issuer = ?,
             pii_count = ?,
             special_category_m216 = ?,
             m713_conflict_lock = ?,
             m713_blocked_unit_id = ?,
             confidential = ?,
             injection_detected = ?,
             injection_reason = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        nextSubject,
        finalOriginalText,
        finalMaskedText,
        JSON.stringify(routed.lastAiPayload),
        nextFolder,
        nextStatus,
        routed.providerTier,
        routed.modelUsed,
        routed.latencyMs,
        routed.output.unit_id,
        routed.output.secondary_unit_id,
        normalizeConfidence(routed.output.confidence),
        JSON.stringify(routed.output.evidence_quotes_az),
        routed.output.reason_az,
        routed.output.summary_az,
        summaryBriefPayload,
        routed.output.unit_id,
        JSON.stringify(routed.output.co_executors),
        slaMeta.tier,
        slaMeta.working_days,
        slaMeta.law_article,
        dueDateIso,
        nextExecType,
        nextDerkenar,
        finalSigStatus,
        finalSigIssuer,
        finalPiiItems.length,
        routed.m216Triggered ? 1 : 0,
        routed.m713Locked ? 1 : 0,
        routed.m713BlockedUnitId,
        routed.confidential ? 1 : 0,
        routed.injectionDetected ? 1 : 0,
        routed.injectionReason,
        now,
        id
      );

      if (finalPiiItems.length > 0 || finalFinHmac) {
        const applicantName = extractApplicantDisplayName(finalPiiItems);
        db.prepare(
          `INSERT OR REPLACE INTO pii_vault (doc_id, fin_hmac, applicant_name, pii_map_json, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(id, finalFinHmac, applicantName, JSON.stringify(finalPiiItems), now);
      }

      appendAuditLog(db, {
        actor,
        action: 'AI analizi yeniləndi',
        docId: id,
        aiUnit: routed.output.unit_id,
        finalUnit: routed.output.unit_id,
        details: { model: routed.modelUsed, provider_tier: routed.providerTier },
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

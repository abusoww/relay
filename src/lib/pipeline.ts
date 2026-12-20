import type { DatabaseSync } from 'node:sqlite';
import {
  buildAutoDerkenarAz,
  computeDueDateIso,
  getSlaMeta,
} from './taxonomy';
import { appendAuditLog } from './audit';
import { enrichDocument, getSettings, runWithBusyRetry, setSetting, toPlain } from './db';
import { extractDocumentFromBuffer } from './ingest';
import { routeDocumentWithCascade, type RouteDocumentResult } from './ai-router';
import { classifyOffline } from './offline-classifier';
import {
  detectSenderSpoofing,
  detectSpecialCategoryM216,
  extractApplicantDisplayName,
  maskPiiLocal,
  namesConflict,
  scanPromptInjection,
  unmaskTextForClerk,
} from './security-shield';
import type {
  DocFolder,
  DocStatus,
  DocumentRow,
  DocumentSummary,
  ExecutionType,
  FraudFlag,
  FraudRiskLevel,
  SignatureStatus,
} from './types';

export async function processAndStoreDocument(params: {
  db: DatabaseSync;
  buffer: Buffer;
  originalFilename: string;
  mimeType?: string;
  sourceChannel: 'web_upload' | 'mobile_scan' | 'api_upload' | 'email_inbound';
}): Promise<DocumentSummary> {
  const { db, buffer, originalFilename, mimeType, sourceChannel } = params;
  const now = new Date().toISOString();

  // 1. Hardened local extraction (magic-byte dispatch, pdfsig, image-only DOCX, EML attachments)
  const ingested = await extractDocumentFromBuffer({
    buffer,
    originalFilename,
    mimeType,
  });

  // Check duplicate SHA-256 against existing documents
  const dupRow = toPlain<{ id: string }>(
    db
      .prepare('SELECT id FROM documents WHERE file_sha256 = ? ORDER BY created_at DESC LIMIT 1')
      .get(ingested.fileSha256)
  );
  const duplicateOfDocId = dupRow?.id ?? null;

  // Handle corrupt/empty/unsupported files gracefully (ZERO HTTP 500!)
  if (ingested.corruptWarningAz) {
    const due = computeDueDateIso(15);
    const derkenar = 'Fayl avtomatik oxuna bilmədi — kargüzar tərəfindən əl ilə yoxlanılıb yönləndirilməlidir.';
    db.prepare(
      `INSERT INTO documents (
        id, reg_number, subject_title, original_filename, stored_file_path, preview_image_path,
        mime_type, source_channel, processing_channel, file_sha256, file_size_bytes, page_count, attachments_json, attachment_files_json,
        extracted_text_original, extracted_text_masked, last_ai_payload_json,
        folder, status, ai_provider_tier, ai_model_used, ai_latency_ms,
        ai_suggested_unit_id, ai_secondary_unit_id, ai_confidence, evidence_quotes_json,
        reason_az, summary_az, final_unit_id, co_executors_json, sla_tier, sla_working_days,
        sla_law_article, due_date_iso, execution_type, controlled, derkenar_az,
        signature_status, signature_issuer, signature_is_test_ca, pii_count,
        special_category_m216, m713_conflict_lock, m713_blocked_unit_id, confidential,
        injection_detected, injection_reason, quarantine_released, duplicate_of_doc_id,
        repeat_appeal_of_doc_id, operator_override, created_at, updated_at
      ) VALUES (
        ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        'inbox', 'needs_manual_review', 'tier3_offline', 'corrupt-file-guard', 1,
        'unit-smis', NULL, 0, '[]', ?, ?, 'unit-smis', '[]', 'STANDARD_STATUTORY', 15,
        'Maddə 10.1', ?, 'İcra üçün', 1, ?,
        ?, ?, ?, 0, 0, 0, NULL, 0, 0, NULL, 0, ?, NULL, 0, ?, ?
      )`
    ).run(
      ingested.docId,
      `${originalFilename} — Əl ilə yoxlama`,
      originalFilename,
      ingested.storedFilePath,
      ingested.previewImagePath,
      ingested.mimeType,
      sourceChannel,
      ingested.processingChannel,
      ingested.fileSha256,
      ingested.fileSizeBytes,
      ingested.pageCount,
      JSON.stringify(ingested.attachments),
      JSON.stringify(ingested.attachmentFiles),
      ingested.corruptWarningAz,
      ingested.corruptWarningAz,
      JSON.stringify({ blocked: true, reason: ingested.corruptWarningAz }),
      ingested.corruptWarningAz,
      ingested.corruptWarningAz,
      due,
      derkenar,
      ingested.signatureStatus,
      ingested.signatureIssuer,
      ingested.signatureIsTestCa ? 1 : 0,
      duplicateOfDocId,
      now,
      now
    );

    appendAuditLog(db, {
      actor: 'Sistem',
      action: 'Oxunmayan fayl əl ilə yoxlamaya yönləndirildi',
      docId: ingested.docId,
      aiUnit: 'unit-smis',
      finalUnit: 'unit-smis',
      details: { reason: ingested.corruptWarningAz },
    });

    const row = toPlain<DocumentRow>(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(ingested.docId)
    )!;
    return enrichDocument(row);
  }

  // 2. Local Security Shield: PII Masking, M.2.1.6 Check, Prompt-Injection Pre-Scan, Pre-Cloud Fraud Guard
  const preTextForM216 = `${originalFilename}\n${ingested.extractedTextOriginal}`;
  const m216Pre = detectSpecialCategoryM216(preTextForM216);
  const piiPre = maskPiiLocal(ingested.extractedTextOriginal);
  const sourceHint =
    ingested.processingChannel === 'B'
      ? 'scan'
      : ingested.mimeType === 'message/rfc822'
        ? 'email'
        : ingested.mimeType === 'application/pdf'
          ? 'pdf'
          : 'docx';
  const injPre = scanPromptInjection(piiPre.maskedText, sourceHint);

  const preSigTampered = ingested.signatureStatus === 'sig_tampered_or_partial';
  const preSpoofFlag = detectSenderSpoofing(ingested.extractedTextOriginal, ingested.mimeType);

  let routed: RouteDocumentResult;
  if (preSigTampered || preSpoofFlag) {
    // Pre-cloud Fraud Guard: 0 cloud calls for tampered signatures or spoofed senders!
    const tForensics = Date.now();
    const localMeta = classifyOffline(piiPre.maskedText, {
      filename: originalFilename,
      isScan: ingested.processingChannel === 'B',
      m216Triggered: m216Pre.triggered,
    });
    const forensicCodes = [
      ...(preSigTampered ? ['SIG_TAMPERED'] : []),
      ...(preSpoofFlag ? [preSpoofFlag.code] : []),
    ];
    const forensicReason = preSigTampered
      ? 'Rəqəmsal imza imzalanmadan sonra pozulub — buluda göndərilmədən karantinə alındı'
      : preSpoofFlag?.detail_az || 'Saxta rəsmi göndərən aşkarlandı — buluda göndərilmədən karantinə alındı';

    routed = {
      output: {
        ...localMeta,
        confidence: 0,
        derkenar_az: 'Saxtakarlıq yoxlaması tələb olunur — icraya verilməsin.',
        reason_az: forensicReason,
      },
      providerTier: 'quarantined',
      modelUsed: 'local-forensics-guard',
      latencyMs: Math.max(1, Date.now() - tForensics),
      lastAiPayload: {
        blocked: true,
        cloud_bytes_sent: 0,
        forensic_guard: true,
        forensic_codes: forensicCodes,
        filename: '[LOKALDA SAXLANILIB]',
      },
      m216Triggered: m216Pre.triggered,
      m713Locked: false,
      m713BlockedUnitId: null,
      confidential: m216Pre.triggered,
      injectionDetected: injPre.detected,
      injectionReason: injPre.reasonAz,
    };
  } else {
    // 3. 4-Tier AI Cascade (with pre-cloud M.2.1.6 hard block, fail-closed On-Prem, Tier 0 cache, Gemini, Cloudflare, Offline)
    routed = await routeDocumentWithCascade({
      db,
      docId: ingested.docId,
      originalFilename,
      processingChannel: ingested.processingChannel,
      extractedTextOriginal: ingested.extractedTextOriginal,
      maskedText: piiPre.maskedText,
      signatureHint: ingested.signatureStatus,
      visionImagePaths: ingested.visionImagePaths,
      m216PreTriggered: m216Pre.triggered,
      injectionPreDetected: injPre.detected,
      injectionPreReason: injPre.reasonAz,
      xmlWrapped: injPre.xmlWrapped,
      xmlNonce: injPre.nonce,
    });
  }

  const rawConfidence = Number.isFinite(routed.output.confidence) ? routed.output.confidence : 0;
  const safeConfidence = Math.max(
    0,
    Math.min(
      100,
      rawConfidence > 0 && rawConfidence <= 1
        ? Math.round(rawConfidence * 100)
        : Math.round(rawConfidence)
    )
  );

  // Merge post-OCR text & PII results if Channel B
  const finalOriginalText =
    ingested.processingChannel === 'B' && routed.postOcrOriginalText
      ? routed.postOcrOriginalText
      : ingested.extractedTextOriginal;
  const finalMaskedText =
    ingested.processingChannel === 'B' && routed.postOcrMaskedText !== undefined
      ? routed.postOcrMaskedText
      : piiPre.maskedText;
  const finalPiiItems =
    ingested.processingChannel === 'B' && routed.postOcrPiiItems
      ? routed.postOcrPiiItems
      : piiPre.items;
  const finalPiiCount = finalPiiItems.length;
  const finalFinHmac =
    ingested.processingChannel === 'B'
      ? routed.postOcrFinHmac ?? piiPre.finHmac
      : piiPre.finHmac;

  // Check M.8.1.5 Repeat Appeal + FIN Identity Mismatch via salted local HMAC(FIN)
  let repeatAppealOfDocId: string | null = null;
  let finMismatchFlag: FraudFlag | null = null;
  const currentApplicantName = extractApplicantDisplayName(finalPiiItems);
  if (finalFinHmac) {
    let prev = toPlain<{ doc_id: string; applicant_name?: string | null }>(
      db
        .prepare(
          `SELECT p.doc_id, p.applicant_name
           FROM pii_vault p
           JOIN documents d ON d.id = p.doc_id
           WHERE p.fin_hmac = ? AND p.doc_id != ? AND d.folder IN ('inbox', 'sent')
           ORDER BY (p.applicant_name IS NULL) ASC, p.created_at ASC
           LIMIT 1`
        )
        .get(finalFinHmac, ingested.docId)
    );
    if (!prev) {
      prev = toPlain<{ doc_id: string; applicant_name?: string | null }>(
        db
          .prepare(
            `SELECT doc_id, applicant_name
             FROM pii_vault
             WHERE fin_hmac = ? AND doc_id != ?
             ORDER BY (applicant_name IS NULL) ASC, created_at ASC
             LIMIT 1`
          )
          .get(finalFinHmac, ingested.docId)
      );
    }
    if (prev && prev.doc_id !== ingested.docId) {
      repeatAppealOfDocId = prev.doc_id;
      if (prev.applicant_name && currentApplicantName && namesConflict(prev.applicant_name, currentApplicantName)) {
        finMismatchFlag = {
          code: 'FIN_IDENTITY_MISMATCH',
          severity: 'high',
          title_az: 'FİN / Şəxsiyyət uyğunsuzluğu aşkarlandı',
          detail_az:
            'Eyni FİN kod bazada əvvəlki müraciətdə fərqli şəxs adına qeydiyyatdadır — mümkün şəxsiyyət saxtakarlığı.',
          evidence_az: `HMAC(FİN) uyğunluğu: "${prev.applicant_name}" != "${currentApplicantName}"`,
        };
      }
    }
  }

  // Aggregate real forensic Fraud & Tampering flags
  const fraudFlags: FraudFlag[] = [];
  if (ingested.signatureStatus === 'sig_tampered_or_partial') {
    fraudFlags.push({
      code: 'SIG_TAMPERED',
      severity: 'critical',
      title_az: 'Rəqəmsal imza bloku pozulub (SİMA)',
      detail_az:
        'PDF sənədi imzalandıqdan sonra bayt səviyyəsində dəyişdirilib — pdfsig bütün sənədin qorunmadığını aşkarladı.',
      evidence_az: `pdfsig: Total document signed = false (${ingested.signatureIssuer || 'PKCS#7'})`,
    });
  }
  const spoofFlag = preSpoofFlag ?? detectSenderSpoofing(finalOriginalText, ingested.mimeType);
  if (spoofFlag) {
    fraudFlags.push(spoofFlag);
  }
  if (routed.injectionDetected) {
    fraudFlags.push({
      code: 'PROMPT_INJECTION',
      severity: 'critical',
      title_az: 'Gizli yönləndirmə müdaxiləsi (Prompt-Injection)',
      detail_az:
        routed.injectionReason ||
        'Sənəddə süni intellekti çaşdırmağa çalışan gizli əmr aşkarlandı.',
      evidence_az: routed.output.evidence_quotes_az[0] || 'Gizli təlimat bloku aşkarlandı',
    });
  }
  if (finMismatchFlag) {
    fraudFlags.push(finMismatchFlag);
  }

  const fraudRiskLevel: FraudRiskLevel = fraudFlags.some((f) => f.severity === 'critical')
    ? 'critical'
    : fraudFlags.length > 0
      ? 'high'
      : 'none';

  // Final signature status (for Channel B scans without PKCS#7, use Vision handwritten detection)
  let finalSigStatus: SignatureStatus = ingested.signatureStatus;
  let finalSigIssuer: string | null = ingested.signatureIssuer;
  if (
    ingested.processingChannel === 'B' &&
    finalSigStatus === 'none_detected' &&
    routed.output.handwritten_signature_detected
  ) {
    finalSigStatus = 'handwritten_detected';
    finalSigIssuer = 'Əlyazma imza (OCR)';
  }

  // Determine Folder & Status (fraud/tampering/spoofing/injection -> quarantine!)
  const isSpam =
    fraudFlags.length === 0 &&
    !routed.injectionDetected &&
    (routed.output.unit_id === 'out-of-scope-spam' || !routed.output.is_bdu_relevant);
  let folder: DocFolder = 'inbox';
  let status: DocStatus = 'pending_review';
  if (
    routed.injectionDetected ||
    fraudFlags.some((f) => f.code === 'SIG_TAMPERED' || f.code === 'SPOOFED_SENDER' || f.code === 'FIN_IDENTITY_MISMATCH')
  ) {
    folder = 'quarantine';
    status = 'quarantined';
  } else if (isSpam) {
    folder = 'spam';
    status = 'spam';
  } else if (routed.failClosedManualReview) {
    folder = 'inbox';
    status = 'needs_manual_review';
  }

  const slaMeta = getSlaMeta(routed.output.sla_tier);
  const dueDateIso = computeDueDateIso(slaMeta.working_days);
  const executionType: ExecutionType =
    routed.output.sla_tier === 'IMMEDIATE_24H' || routed.output.sla_tier === 'STANDARD_STATUTORY'
      ? 'Cavab hazırlanmalı'
      : 'İcra üçün';

  // De-mask local clerk-facing fields so [AD_1]/[FIN_1] NEVER leak into Qısa xülasə or Dərkənar
  // (extracted_text_masked and last_ai_payload_json remain 100% masked!)
  const cleanSummaryAz = unmaskTextForClerk(routed.output.summary_az, finalPiiItems);
  const cleanReasonAz = unmaskTextForClerk(routed.output.reason_az, finalPiiItems);
  const derkenarAz = unmaskTextForClerk(
    routed.output.derkenar_az?.trim() ||
      buildAutoDerkenarAz({
        unitId: routed.output.unit_id,
        coExecutors: routed.output.co_executors,
        summaryAz: cleanSummaryAz,
        slaWorkingDays: slaMeta.working_days,
        executionType,
        m713Lock: routed.m713Locked,
      }),
    finalPiiItems
  );

  const subjectTitle = unmaskTextForClerk(
    routed.output.subject_title_az?.trim() ||
      cleanSummaryAz?.slice(0, 72) ||
      originalFilename,
    finalPiiItems
  );

  const summaryBriefPayload =
    routed.output.summary_who_az ||
    routed.output.summary_what_az ||
    routed.output.summary_when_az ||
    routed.output.summary_action_az
      ? JSON.stringify({
          headline_az: cleanSummaryAz,
          who_az: unmaskTextForClerk(routed.output.summary_who_az, finalPiiItems),
          what_az: unmaskTextForClerk(routed.output.summary_what_az, finalPiiItems),
          when_az: unmaskTextForClerk(routed.output.summary_when_az, finalPiiItems),
          action_az: unmaskTextForClerk(routed.output.summary_action_az, finalPiiItems),
        })
      : null;

  db.prepare(
    `INSERT INTO documents (
      id, reg_number, subject_title, original_filename, stored_file_path, preview_image_path,
      mime_type, source_channel, processing_channel, file_sha256, file_size_bytes, page_count, attachments_json, attachment_files_json,
      extracted_text_original, extracted_text_masked, last_ai_payload_json,
      folder, status, ai_provider_tier, ai_model_used, ai_latency_ms,
      ai_suggested_unit_id, ai_secondary_unit_id, ai_confidence, evidence_quotes_json,
      reason_az, summary_az, summary_brief_json, final_unit_id, co_executors_json, sla_tier, sla_working_days,
      sla_law_article, due_date_iso, execution_type, controlled, derkenar_az,
      signature_status, signature_issuer, signature_is_test_ca, pii_count,
      special_category_m216, m713_conflict_lock, m713_blocked_unit_id, confidential,
      injection_detected, injection_reason, quarantine_released, duplicate_of_doc_id,
      repeat_appeal_of_doc_id, operator_override, fraud_risk_level, fraud_flags_json, created_at, updated_at
    ) VALUES (
      ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      0, ?, ?, 0, ?, ?, ?, ?
    )`
  ).run(
    ingested.docId,
    subjectTitle,
    originalFilename,
    ingested.storedFilePath,
    ingested.previewImagePath,
    ingested.mimeType,
    sourceChannel,
    ingested.processingChannel,
    ingested.fileSha256,
    ingested.fileSizeBytes,
    ingested.pageCount,
    JSON.stringify(ingested.attachments),
    JSON.stringify(ingested.attachmentFiles),
    finalOriginalText,
    finalMaskedText,
    JSON.stringify(routed.lastAiPayload),
    folder,
    status,
    routed.providerTier,
    routed.modelUsed,
    routed.latencyMs,
    routed.output.unit_id,
    routed.output.secondary_unit_id,
    safeConfidence,
    JSON.stringify(routed.output.evidence_quotes_az),
    cleanReasonAz,
    cleanSummaryAz,
    summaryBriefPayload,
    routed.output.unit_id,
    JSON.stringify(routed.output.co_executors),
    slaMeta.tier,
    slaMeta.working_days,
    slaMeta.law_article,
    dueDateIso,
    executionType,
    isSpam ? 0 : 1,
    derkenarAz,
    finalSigStatus,
    finalSigIssuer,
    ingested.signatureIsTestCa ? 1 : 0,
    finalPiiCount,
    routed.m216Triggered ? 1 : 0,
    routed.m713Locked ? 1 : 0,
    routed.m713BlockedUnitId,
    routed.confidential ? 1 : 0,
    routed.injectionDetected ? 1 : 0,
    routed.injectionReason || fraudFlags[0]?.detail_az || null,
    duplicateOfDocId,
    repeatAppealOfDocId,
    fraudRiskLevel,
    JSON.stringify(fraudFlags),
    now,
    now
  );

  db.prepare(
    `INSERT OR REPLACE INTO pii_vault (doc_id, fin_hmac, applicant_name, pii_map_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(ingested.docId, finalFinHmac, currentApplicantName, JSON.stringify(finalPiiItems), now);

  // Write contextual Audit Log entry
  const hasForensicFraudQuarantine = fraudFlags.some(
    (f) =>
      f.code === 'SIG_TAMPERED' ||
      f.code === 'SPOOFED_SENDER' ||
      f.code === 'FIN_IDENTITY_MISMATCH'
  );
  let auditAction = 'Yeni sənəd təsnif edildi';
  if (hasForensicFraudQuarantine) {
    auditAction = 'Karantinə alındı (Saxtakarlıq / Fraud)';
  } else if (routed.injectionDetected) {
    auditAction = 'Karantinə alındı (Gizli əmr)';
  } else if (routed.m216Triggered) {
    auditAction = 'Yalnız lokal işləndi (M.2.1.6)';
  } else if (routed.m713Locked) {
    auditAction = 'Məxfi şikayət qorundu (M.7.13)';
  } else if (isSpam) {
    auditAction = 'Spam / Kənar olaraq ayrıldı';
  } else if (finalSigStatus === 'none_detected') {
    auditAction = 'İmzasız sənəd qeyd edildi (M.6.4)';
  }

  appendAuditLog(db, {
    actor: 'Sistem',
    action: auditAction,
    docId: ingested.docId,
    aiUnit: routed.m713Locked && routed.m713BlockedUnitId ? routed.m713BlockedUnitId : routed.output.unit_id,
    finalUnit: folder === 'quarantine' ? null : routed.output.unit_id,
    details: {
      channel: ingested.processingChannel,
      tier: routed.providerTier,
      model: routed.modelUsed,
      extension_mismatch_repaired: ingested.extensionMismatchRepaired,
      pii_count: finalPiiCount,
      ...(fraudFlags.length > 0 ? { fraud_codes: fraudFlags.map((f) => f.code) } : {}),
    },
  });

  // Safe Auto-Route ONLY for newly arriving documents AFTER auto_route_enabled was turned on,
  // and ONLY if ALL mandatory safety invariants pass!
  const settings = getSettings(db);
  const autoRouteMinConfidence = Math.min(
    98,
    Math.max(70, Number(settings.auto_route_min_confidence || '85') || 85)
  );
  const autoRouteRequireSig = settings.auto_route_require_signature === 'true';
  const autoRouteEnabledAt = (settings.auto_route_enabled_at || '').trim();
  const canAutoRoute =
    settings.auto_route_enabled === 'true' &&
    (!autoRouteEnabledAt || now >= autoRouteEnabledAt) &&
    folder === 'inbox' &&
    status === 'pending_review' &&
    fraudFlags.length === 0 &&
    !routed.injectionDetected &&
    !routed.m216Triggered &&
    !routed.m713Locked &&
    !routed.confidential &&
    finalSigStatus !== 'sig_tampered_or_partial' &&
    (!autoRouteRequireSig || finalSigStatus !== 'none_detected') &&
    safeConfidence >= autoRouteMinConfidence &&
    !isSpam;

  if (canAutoRoute) {
    runWithBusyRetry(() => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const seqRow = toPlain<{ value: string }>(
          db.prepare("SELECT value FROM app_settings WHERE key = 'last_reg_seq'").get()
        );
        let nextSeq = Number(seqRow?.value || '4182') + 1;
        if (!Number.isFinite(nextSeq) || nextSeq < 1) {
          nextSeq = 4183;
        }
        while (
          db
            .prepare('SELECT 1 FROM documents WHERE reg_number = ? LIMIT 1')
            .get(`VM-${nextSeq}`)
        ) {
          nextSeq += 1;
        }
        const regNumber = `VM-${nextSeq}`;
        setSetting(db, 'last_reg_seq', String(nextSeq));
        db.prepare(
          `UPDATE documents SET reg_number = ?, folder = 'sent', status = 'sent_to_azdoc', auto_routed = 1, updated_at = ? WHERE id = ?`
        ).run(regNumber, now, ingested.docId);
        db.prepare(
          `INSERT INTO azdoc_inbox (doc_id, reg_number, unit_id, co_executors_json, derkenar_az, sla_law_article, due_date_iso, controlled, status, delivered_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'new', ?, ?)`
        ).run(
          ingested.docId,
          regNumber,
          routed.output.unit_id,
          JSON.stringify(routed.output.co_executors),
          derkenarAz,
          slaMeta.law_article,
          dueDateIso,
          now,
          now
        );
        appendAuditLog(db, {
          actor: 'Avto',
          action: 'Avto-yönləndirmə ilə AzDOC-a göndərildi',
          docId: ingested.docId,
          aiUnit: routed.output.unit_id,
          finalUnit: routed.output.unit_id,
          details: {
            reg_number: regNumber,
            ai_confidence: safeConfidence,
            min_confidence: autoRouteMinConfidence,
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
  }

  const finalRow = toPlain<DocumentRow>(
    db.prepare('SELECT * FROM documents WHERE id = ?').get(ingested.docId)
  )!;
  return enrichDocument(finalRow);
}

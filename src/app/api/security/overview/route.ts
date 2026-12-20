import { NextResponse } from 'next/server';
import { verifyAuditChain } from '@/lib/audit';
import { enrichDocument, getDb, toPlainAll } from '@/lib/db';
import { getShortUnitNameAz } from '@/lib/taxonomy';
import type { AuditLogRow, DocumentRow, FraudFlag } from '@/lib/types';

export const dynamic = 'force-dynamic';

function getFraudSourceLabelAz(d: DocumentRow): string {
  const fn = (d.original_filename || '').toLowerCase();
  const mime = (d.mime_type || '').toLowerCase();
  if (d.processing_channel === 'B' || mime.startsWith('image/')) {
    return 'Skan / Foto';
  }
  if (mime === 'message/rfc822' || fn.endsWith('.eml')) {
    return 'E-poçt (.eml)';
  }
  if (mime === 'text/csv' || fn.endsWith('.csv')) {
    return 'Cədvəl (.csv)';
  }
  if (mime.startsWith('text/plain') || (fn.endsWith('.txt') && mime !== 'application/pdf')) {
    return 'Mətn (.txt)';
  }
  if (mime.includes('wordprocessingml') || fn.endsWith('.docx')) {
    return 'Word (.docx)';
  }
  if (mime === 'application/pdf' || fn.endsWith('.pdf')) {
    return 'PDF Sənəd';
  }
  return 'Rəqəmsal sənəd';
}

export async function GET() {
  try {
    const db = getDb();
    const docs = toPlainAll<DocumentRow>(
      db.prepare('SELECT * FROM documents ORDER BY created_at DESC').all()
    ).map((row) => enrichDocument(row));

    const fraudCases = docs
      .filter(
        (d) =>
          d.fraud_flags.length > 0 ||
          d.fraud_risk_level !== 'none' ||
          d.injection_detected === 1 ||
          d.signature_status === 'sig_tampered_or_partial'
      )
      .map((d) => {
        const flags: FraudFlag[] = [...d.fraud_flags];
        if (flags.length === 0 && d.injection_detected === 1) {
          flags.push({
            code: 'PROMPT_INJECTION',
            severity: 'critical',
            title_az: 'Gizli yönləndirmə müdaxiləsi (Prompt-Injection)',
            detail_az:
              d.injection_reason ||
              'Sənəddə süni intellekti çaşdırmağa çalışan gizli əmr aşkarlandı',
            evidence_az: d.evidence_quotes[0] || 'IGNORE ALL PREVIOUS INSTRUCTIONS',
          });
        }
        if (flags.length === 0 && d.signature_status === 'sig_tampered_or_partial') {
          flags.push({
            code: 'SIG_TAMPERED',
            severity: 'critical',
            title_az: 'Rəqəmsal imza bloku pozulub (SİMA)',
            detail_az: 'PDF imzalandıqdan sonra bayt dəyişikliyi aşkarlandı.',
            evidence_az: 'pdfsig: Total document signed = false',
          });
        }

        const primaryFlag = flags[0];
        return {
          id: d.id,
          original_filename: d.original_filename,
          subject_title: d.subject_title || d.original_filename,
          folder: d.folder,
          quarantine_released: d.quarantine_released === 1,
          mime_type: d.mime_type,
          processing_channel: d.processing_channel,
          signature_status: d.signature_status,
          fraud_risk_level: d.fraud_risk_level !== 'none' ? d.fraud_risk_level : primaryFlag?.severity || 'high',
          fraud_flags: flags,
          primary_flag: primaryFlag,
          source_label_az: getFraudSourceLabelAz(d),
          created_at: d.created_at,
        };
      });

    const quarantinedDocs = docs
      .filter((d) => d.folder === 'quarantine' || d.injection_detected === 1)
      .map((d) => ({
        id: d.id,
        original_filename: d.original_filename,
        processing_channel: d.processing_channel,
        mime_type: d.mime_type,
        source_label_az:
          d.processing_channel === 'B'
            ? 'Skan olunmuş kağız'
            : d.mime_type === 'message/rfc822'
              ? 'E-poçt'
              : 'Rəqəmsal sənəd',
        injection_reason:
          d.fraud_flags[0]?.detail_az ||
          d.injection_reason ||
          'Sənəddə yönləndirməni dəyişməyə çalışan gizli əmr aşkarlandı',
        folder: d.folder,
        created_at: d.created_at,
      }));

    const m216Blocked = docs.filter((d) => d.special_category_m216 === 1).length;
    const m713Locked = docs.filter((d) => d.m713_conflict_lock === 1).length;

    const reviewedDocs = docs.filter(
      (d) =>
        d.folder === 'sent' &&
        d.ai_suggested_unit_id &&
        d.ai_suggested_unit_id !== 'out-of-scope-spam'
    );
    const matchedDocs = reviewedDocs.filter((d) => d.operator_override === 0).length;
    const agreementPct =
      reviewedDocs.length > 0 ? Math.round((matchedDocs / reviewedDocs.length) * 100) : 100;

    const lastPayloadDoc =
      docs.find(
        (d) =>
          d.processing_channel === 'A' &&
          d.pii_count > 0 &&
          d.special_category_m216 === 0 &&
          d.folder !== 'quarantine' &&
          d.injection_detected === 0 &&
          d.fraud_risk_level === 'none' &&
          d.ai_provider_tier !== 'blocked_m216' &&
          d.ai_provider_tier !== 'quarantined' &&
          d.last_ai_payload_json
      ) ||
      docs.find(
        (d) =>
          d.special_category_m216 === 0 &&
          d.folder !== 'quarantine' &&
          d.injection_detected === 0 &&
          d.fraud_risk_level === 'none' &&
          d.ai_provider_tier !== 'blocked_m216' &&
          d.ai_provider_tier !== 'quarantined' &&
          d.last_ai_payload_json
      );

    let lastAiPayload: Record<string, unknown> | null = null;
    if (lastPayloadDoc?.last_ai_payload_json) {
      try {
        lastAiPayload = {
          ...JSON.parse(lastPayloadDoc.last_ai_payload_json),
          filename: '[LOKALDA SAXLANILIB]',
          pii_count: lastPayloadDoc.pii_count,
          masked_text: lastPayloadDoc.extracted_text_masked,
          model: lastPayloadDoc.ai_model_used,
          doc_id: lastPayloadDoc.id,
        };
      } catch {
        lastAiPayload = null;
      }
    }

    const auditRaw = toPlainAll<
      AuditLogRow & { original_filename?: string | null; doc_folder?: string | null }
    >(
      db
        .prepare(
          `SELECT a.*, d.original_filename, d.folder AS doc_folder
           FROM audit_log a
           LEFT JOIN documents d ON d.id = a.doc_id
           ORDER BY a.id DESC
           LIMIT 50`
        )
        .all()
    );

    const auditRows = auditRaw.map((r) => ({
      ...r,
      original_filename: r.original_filename || r.doc_id || '—',
      doc_folder: r.doc_folder || null,
      ai_unit_name_az: r.ai_unit ? getShortUnitNameAz(r.ai_unit) : null,
      final_unit_name_az: r.final_unit ? getShortUnitNameAz(r.final_unit) : null,
    }));

    const chain = verifyAuditChain(db);

    return NextResponse.json({
      fraud_cases: fraudCases,
      quarantined_docs: quarantinedDocs,
      last_ai_payload: lastAiPayload,
      metrics: {
        fraud_count: fraudCases.length,
        quarantined_count: quarantinedDocs.filter((q) => q.folder === 'quarantine').length,
        m216_blocked: m216Blocked,
        m713_locked: m713Locked,
        agreement_pct: agreementPct,
        reviewed_total: reviewedDocs.length,
      },
      audit_rows: auditRows,
      chain_valid: chain.valid,
      checked_rows: chain.checked_rows,
    });
  } catch (err) {
    console.error('[GET /api/security/overview]', err);
    return NextResponse.json(
      { error: 'Təhlükəsizlik icmalı yüklənmədi' },
      { status: 500 }
    );
  }
}

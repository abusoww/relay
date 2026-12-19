import { NextResponse } from 'next/server';
import { verifyAuditChain } from '@/lib/audit';
import { getDb, toPlainAll } from '@/lib/db';
import { getShortUnitNameAz } from '@/lib/taxonomy';
import type { AuditLogRow, DocumentRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = getDb();
    const docs = toPlainAll<DocumentRow>(
      db.prepare('SELECT * FROM documents ORDER BY created_at DESC').all()
    );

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
          d.injection_reason || 'Sənəddə yönləndirməni dəyişməyə çalışan gizli əmr aşkarlandı',
        folder: d.folder,
        created_at: d.created_at,
      }));

    const m216Blocked = docs.filter((d) => d.special_category_m216 === 1).length;
    const m713Locked = docs.filter((d) => d.m713_conflict_lock === 1).length;

    // Dynamically compute AI agreement % from all reviewed/sent documents
    const reviewedDocs = docs.filter(
      (d) =>
        d.folder === 'sent' &&
        d.ai_suggested_unit_id &&
        d.ai_suggested_unit_id !== 'out-of-scope-spam'
    );
    const matchedDocs = reviewedDocs.filter((d) => d.operator_override === 0).length;
    const agreementPct =
      reviewedDocs.length > 0 ? Math.round((matchedDocs / reviewedDocs.length) * 100) : 100;

    // Last non-blocked masked AI payload for human-readable privacy proof
    const lastPayloadDoc =
      docs.find(
        (d) =>
          d.processing_channel === 'A' &&
          d.pii_count > 0 &&
          d.special_category_m216 === 0 &&
          d.injection_detected === 0 &&
          d.last_ai_payload_json
      ) || docs.find((d) => d.last_ai_payload_json);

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

    const auditRaw = toPlainAll<AuditLogRow & { original_filename?: string | null }>(
      db
        .prepare(
          `SELECT a.*, d.original_filename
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
      ai_unit_name_az: r.ai_unit ? getShortUnitNameAz(r.ai_unit) : null,
      final_unit_name_az: r.final_unit ? getShortUnitNameAz(r.final_unit) : null,
    }));

    const chain = verifyAuditChain(db);

    return NextResponse.json({
      quarantined_docs: quarantinedDocs,
      last_ai_payload: lastAiPayload,
      metrics: {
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

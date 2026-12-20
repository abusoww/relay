import { NextResponse, type NextRequest } from 'next/server';
import {
  autoArchiveExpiredDocuments,
  enrichDocument,
  getDb,
  getDepartments,
  toPlainAll,
} from '@/lib/db';
import { normalizeAzSearch } from '@/lib/summary-brief';
import type { DocumentRow, PiiVaultItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

function matchesFormat(doc: DocumentRow, format: string): boolean {
  if (!format || format === 'all') return true;
  const fn = doc.original_filename.toLowerCase();
  const mime = (doc.mime_type || '').toLowerCase();
  const isEmlExt = fn.endsWith('.eml');
  const isDocxExt = fn.endsWith('.docx');
  if (format === 'scan') {
    return doc.processing_channel === 'B' || mime.startsWith('image/');
  }
  if (format === 'pdf') {
    if (isEmlExt || isDocxExt) return false;
    return mime === 'application/pdf' || fn.endsWith('.pdf');
  }
  if (format === 'docx') {
    if (isEmlExt) return false;
    return mime.includes('wordprocessingml') || isDocxExt;
  }
  if (format === 'eml') {
    if (isDocxExt) return false;
    return mime === 'message/rfc822' || isEmlExt;
  }
  return true;
}

function matchesSig(doc: DocumentRow, sig: string): boolean {
  if (!sig || sig === 'all') return true;
  if (sig === 'digital') {
    return (
      doc.signature_status === 'sima_valid' ||
      doc.signature_status === 'asan_valid' ||
      doc.signature_status === 'digital_valid'
    );
  }
  if (sig === 'handwritten') return doc.signature_status === 'handwritten_detected';
  if (sig === 'unsigned') return doc.signature_status === 'none_detected';
  if (sig === 'tampered') return doc.signature_status === 'sig_tampered_or_partial';
  return true;
}

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    autoArchiveExpiredDocuments(db);
    const { searchParams } = request.nextUrl;
    const folder = searchParams.get('folder') || 'inbox';
    const scope = (searchParams.get('scope') || '').trim();
    const filter = searchParams.get('filter') || 'all';
    const q = normalizeAzSearch(searchParams.get('q') || '');
    const unit = (searchParams.get('unit') || '').trim();
    const format = (searchParams.get('format') || 'all').trim();
    const sla = (searchParams.get('sla') || 'all').trim();
    const sig = (searchParams.get('sig') || 'all').trim();

    const allRows = toPlainAll<DocumentRow>(
      db.prepare('SELECT * FROM documents ORDER BY created_at DESC').all()
    );

    const counts = {
      inbox: 0,
      sent: 0,
      quarantine: 0,
      spam: 0,
      archive: 0,
      urgent: 0,
      fraud: 0,
    };

    for (const r of allRows) {
      if (r.folder === 'inbox') counts.inbox += 1;
      else if (r.folder === 'sent') counts.sent += 1;
      else if (r.folder === 'quarantine') counts.quarantine += 1;
      else if (r.folder === 'spam') counts.spam += 1;
      else if (r.folder === 'archive') counts.archive += 1;
      if (
        r.folder === 'inbox' &&
        (r.sla_tier === 'IMMEDIATE_24H' || r.sla_tier === 'FORWARDING_3D')
      ) {
        counts.urgent += 1;
      }
      if (r.fraud_risk_level && r.fraud_risk_level !== 'none') {
        counts.fraud += 1;
      }
    }

    const vaultRows = toPlainAll<{ doc_id: string; pii_map_json: string }>(
      db.prepare('SELECT doc_id, pii_map_json FROM pii_vault').all()
    );
    const vaultMap = new Map<string, PiiVaultItem[]>();
    for (const vr of vaultRows) {
      if (!vr.pii_map_json) continue;
      try {
        const parsed = JSON.parse(vr.pii_map_json);
        if (Array.isArray(parsed)) {
          vaultMap.set(vr.doc_id, parsed as PiiVaultItem[]);
        }
      } catch {
        // ignore malformed vault row
      }
    }

    let filtered = allRows.map((row) => enrichDocument(row, vaultMap.get(row.id) ?? []));
    if (scope === 'active') {
      filtered = filtered.filter(
        (d) =>
          (d.folder === 'inbox' || d.folder === 'sent') &&
          d.status !== 'completed' &&
          d.final_unit_id !== 'out-of-scope-spam'
      );
    } else if (folder && folder !== 'all') {
      filtered = filtered.filter((d) => d.folder === folder);
    }

    if (filter === 'urgent') {
      filtered = filtered.filter(
        (d) => d.sla_tier === 'IMMEDIATE_24H' || d.sla_tier === 'FORWARDING_3D'
      );
    } else if (filter === 'confidential') {
      filtered = filtered.filter(
        (d) => d.confidential === 1 || d.m713_conflict_lock === 1 || d.special_category_m216 === 1
      );
    } else if (filter === 'unsigned') {
      filtered = filtered.filter(
        (d) =>
          d.signature_status === 'none_detected' ||
          d.signature_status === 'sig_tampered_or_partial'
      );
    } else if (filter === 'low_confidence') {
      filtered = filtered.filter((d) => d.ai_confidence < 85);
    } else if (filter === 'signed') {
      filtered = filtered.filter(
        (d) =>
          d.signature_status === 'sima_valid' ||
          d.signature_status === 'asan_valid' ||
          d.signature_status === 'digital_valid' ||
          d.signature_status === 'handwritten_detected'
      );
    } else if (filter === 'scans') {
      filtered = filtered.filter(
        (d) => d.processing_channel === 'B' || (d.mime_type || '').toLowerCase().startsWith('image/')
      );
    } else if (filter === 'repeat') {
      filtered = filtered.filter(
        (d) => Boolean(d.repeat_appeal_of_doc_id || d.duplicate_of_doc_id)
      );
    } else if (filter === 'auto_routed') {
      filtered = filtered.filter((d) => d.auto_routed === 1);
    } else if (filter === 'fraud') {
      filtered = filtered.filter(
        (d) =>
          d.fraud_risk_level !== 'none' ||
          d.fraud_flags.length > 0 ||
          d.injection_detected === 1 ||
          d.signature_status === 'sig_tampered_or_partial'
      );
    }

    if (unit && unit !== 'all') {
      filtered = filtered.filter((d) =>
        scope === 'active'
          ? d.final_unit_id === unit
          : d.final_unit_id === unit || (d.co_executors || []).includes(unit)
      );
    }

    if (format && format !== 'all') {
      filtered = filtered.filter((d) => matchesFormat(d, format));
    }

    if (sla && sla !== 'all') {
      if (sla === 'EXTENDED_OR_ETHICS') {
        filtered = filtered.filter(
          (d) =>
            d.sla_tier === 'ETHICS_INVESTIGATION_20D' ||
            d.sla_tier === 'EXTENDED_INVESTIGATION'
        );
      } else {
        filtered = filtered.filter((d) => d.sla_tier === sla);
      }
    }

    if (sig && sig !== 'all') {
      filtered = filtered.filter((d) => matchesSig(d, sig));
    }

    if (q) {
      filtered = filtered.filter((d) => {
        const hay = normalizeAzSearch(
          [
            d.subject_title,
            d.original_filename,
            d.reg_number ?? '',
            d.final_unit_name_az,
            d.extracted_text_original,
            d.summary_az,
          ].join(' ')
        );
        return hay.includes(q);
      });
    }

    const departments = getDepartments(db);
    return NextResponse.json({
      documents: filtered,
      counts,
      departments,
    });
  } catch (err) {
    console.error('[GET /api/documents]', err);
    return NextResponse.json(
      { error: 'Sənədlər yüklənərkən xəta baş verdi' },
      { status: 500 }
    );
  }
}

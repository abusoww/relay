import { NextResponse, type NextRequest } from 'next/server';
import { getDb, getDepartments, safeJsonArray, toPlainAll } from '@/lib/db';
import { normalizeAzSearch } from '@/lib/summary-brief';
import { getShortUnitNameAz, getUnitNameAz } from '@/lib/taxonomy';
import type { AttachmentFileMeta } from '@/lib/types';

export const dynamic = 'force-dynamic';

interface AzdocJoinedRow {
  id: number;
  doc_id: string;
  reg_number: string;
  unit_id: string;
  co_executors_json: string;
  derkenar_az: string;
  sla_law_article: string;
  due_date_iso: string;
  controlled: number;
  status: 'new' | 'in_progress' | 'completed';
  delivered_at: string;
  updated_at: string;
  subject_title: string;
  original_filename: string;
  mime_type: string;
  file_sha256: string;
  processing_channel: 'A' | 'B';
  signature_status: string;
  signature_issuer: string | null;
  extracted_text_original: string;
  preview_image_path: string | null;
  sla_working_days: number;
  sla_tier: string;
  confidential: number;
  m713_conflict_lock: number;
  attachments_json: string;
  attachment_files_json: string;
}

function parseAttachmentFiles(raw: string | null | undefined): AttachmentFileMeta[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AttachmentFileMeta[]) : [];
  } catch {
    return [];
  }
}

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    const { searchParams } = request.nextUrl;
    const hasRequestedUnit = searchParams.has('unit_id');
    const requestedUnitId = (searchParams.get('unit_id') || 'all').trim();
    const docId = (searchParams.get('doc_id') || '').trim();
    const tab = (searchParams.get('tab') || 'inbox').trim();
    const q = normalizeAzSearch(searchParams.get('q') || '');

    const departments = getDepartments(db).filter((d) => d.type !== 'guard');

    const allRows = toPlainAll<AzdocJoinedRow>(
      db
        .prepare(
          `SELECT a.*,
                  d.subject_title,
                  d.original_filename,
                  d.mime_type,
                  d.file_sha256,
                  d.processing_channel,
                  d.signature_status,
                  d.signature_issuer,
                  d.extracted_text_original,
                  d.preview_image_path,
                  d.sla_working_days,
                  d.sla_tier,
                  d.confidential,
                  d.m713_conflict_lock,
                  d.attachments_json,
                  d.attachment_files_json
           FROM azdoc_inbox a
           JOIN documents d ON d.id = a.doc_id
           WHERE d.folder IN ('sent', 'archive')
           ORDER BY a.delivered_at DESC`
        )
        .all()
    );

    // If deep-linked by doc_id, resolve its unit automatically (unless explicitly viewing all or co-executor)
    let candidateUnitId = requestedUnitId;
    if (docId) {
      const target = allRows.find((r) => r.doc_id === docId);
      if (target) {
        const targetCoIds = safeJsonArray(target.co_executors_json);
        const requestedMatchesTarget =
          hasRequestedUnit &&
          (requestedUnitId === 'all' ||
            target.unit_id === requestedUnitId ||
            targetCoIds.includes(requestedUnitId));
        candidateUnitId = requestedMatchesTarget ? requestedUnitId : target.unit_id;
      }
    }

    const isAllUnits = candidateUnitId === 'all';
    const allUnitsSynthetic = {
      id: 'all',
      type: 'admin_unit' as const,
      name_az: 'Bütün BDU bölmələri',
      name_en: 'All BDU Departments',
      existing_system: 'AzDOC Pro',
      scope_json: '[]',
    };

    const activeUnit = isAllUnits
      ? allUnitsSynthetic
      : departments.find((d) => d.id === candidateUnitId) ||
        allUnitsSynthetic;
    const resolvedUnitId = activeUnit.id;

    const unitCounts: Record<string, { inbox: number; completed: number; total: number }> = {
      all: { inbox: 0, completed: 0, total: 0 },
    };
    for (const dept of departments) {
      unitCounts[dept.id] = { inbox: 0, completed: 0, total: 0 };
    }
    for (const r of allRows) {
      unitCounts.all.total += 1;
      if (r.status === 'completed') unitCounts.all.completed += 1;
      else unitCounts.all.inbox += 1;

      const coIds = safeJsonArray(r.co_executors_json);
      const recipients = new Set<string>([r.unit_id, ...coIds.filter(Boolean)]);
      for (const uid of recipients) {
        if (!unitCounts[uid]) {
          unitCounts[uid] = { inbox: 0, completed: 0, total: 0 };
        }
        unitCounts[uid].total += 1;
        if (r.status === 'completed') unitCounts[uid].completed += 1;
        else unitCounts[uid].inbox += 1;
      }
    }

    let items = allRows
      .filter((r) => {
        if (resolvedUnitId === 'all') return true;
        if (r.unit_id === resolvedUnitId) return true;
        const coIds = safeJsonArray(r.co_executors_json);
        return coIds.includes(resolvedUnitId);
      })
      .filter((r) => (tab === 'completed' ? r.status === 'completed' : r.status !== 'completed'))
      .map((r) => ({
        ...r,
        unit_name_az: getUnitNameAz(r.unit_id),
        is_co_executor: resolvedUnitId !== 'all' && r.unit_id !== resolvedUnitId,
        attachments: safeJsonArray(r.attachments_json),
        attachment_files: parseAttachmentFiles(r.attachment_files_json),
        co_executors: safeJsonArray(r.co_executors_json).map((cid) => ({
          id: cid,
          name_az: getShortUnitNameAz(cid),
        })),
      }));

    if (q) {
      items = items.filter((it) =>
        normalizeAzSearch(
          `${it.reg_number} ${it.subject_title} ${it.original_filename} ${it.unit_name_az} ${it.extracted_text_original} ${it.derkenar_az}`
        ).includes(q)
      );
    }

    return NextResponse.json({
      unit: activeUnit,
      items,
      unit_counts: unitCounts,
      active_counts: unitCounts[resolvedUnitId] ?? { inbox: 0, completed: 0, total: 0 },
      departments,
    });
  } catch (err) {
    console.error('[GET /api/azdoc/inbox]', err);
    return NextResponse.json({ error: 'AzDOC qutusu yüklənmədi' }, { status: 500 });
  }
}

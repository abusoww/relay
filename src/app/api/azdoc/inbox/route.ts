import { NextResponse, type NextRequest } from 'next/server';
import { getDb, getDepartments, safeJsonArray, toPlainAll } from '@/lib/db';
import { getShortUnitNameAz, getUnitNameAz } from '@/lib/taxonomy';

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
}

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    const { searchParams } = request.nextUrl;
    const requestedUnitId = (searchParams.get('unit_id') || 'fac-fizika').trim();
    const docId = (searchParams.get('doc_id') || '').trim();
    const tab = (searchParams.get('tab') || 'inbox').trim();
    const q = (searchParams.get('q') || '').trim().toLowerCase();

    const departments = getDepartments(db).filter((d) => d.type !== 'guard');

    const allRows = toPlainAll<AzdocJoinedRow>(
      db
        .prepare(
          `SELECT a.*,
                  d.subject_title,
                  d.original_filename,
                  d.file_sha256,
                  d.processing_channel,
                  d.signature_status,
                  d.signature_issuer,
                  d.extracted_text_original,
                  d.preview_image_path,
                  d.sla_working_days,
                  d.sla_tier,
                  d.confidential,
                  d.m713_conflict_lock
           FROM azdoc_inbox a
           JOIN documents d ON d.id = a.doc_id
           ORDER BY a.delivered_at DESC`
        )
        .all()
    );

    // If deep-linked by doc_id, resolve its unit automatically
    let activeUnitId = requestedUnitId;
    if (docId) {
      const target = allRows.find((r) => r.doc_id === docId);
      if (target) activeUnitId = target.unit_id;
    }

    const unitCounts: Record<string, { inbox: number; completed: number; total: number }> = {};
    for (const dept of departments) {
      unitCounts[dept.id] = { inbox: 0, completed: 0, total: 0 };
    }
    for (const r of allRows) {
      if (!unitCounts[r.unit_id]) {
        unitCounts[r.unit_id] = { inbox: 0, completed: 0, total: 0 };
      }
      unitCounts[r.unit_id].total += 1;
      if (r.status === 'completed') unitCounts[r.unit_id].completed += 1;
      else unitCounts[r.unit_id].inbox += 1;
    }

    let items = allRows
      .filter((r) => r.unit_id === activeUnitId)
      .filter((r) => (tab === 'completed' ? r.status === 'completed' : r.status !== 'completed'))
      .map((r) => ({
        ...r,
        unit_name_az: getUnitNameAz(r.unit_id),
        co_executors: safeJsonArray(r.co_executors_json).map((cid) => ({
          id: cid,
          name_az: getShortUnitNameAz(cid),
        })),
      }));

    if (q) {
      items = items.filter((it) =>
        `${it.reg_number} ${it.subject_title} ${it.extracted_text_original} ${it.derkenar_az}`
          .toLowerCase()
          .includes(q)
      );
    }

    const unit =
      departments.find((d) => d.id === activeUnitId) ||
      departments.find((d) => d.id === 'fac-fizika') ||
      departments[0];

    return NextResponse.json({
      unit,
      items,
      unit_counts: unitCounts,
      active_counts: unitCounts[activeUnitId] ?? { inbox: 0, completed: 0, total: 0 },
      departments,
    });
  } catch (err) {
    console.error('[GET /api/azdoc/inbox]', err);
    return NextResponse.json({ error: 'AzDOC qutusu yüklənmədi' }, { status: 500 });
  }
}

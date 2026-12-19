import { NextResponse, type NextRequest } from 'next/server';
import { enrichDocument, getDb, getDepartments, toPlainAll } from '@/lib/db';
import type { DocumentRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    const { searchParams } = request.nextUrl;
    const folder = searchParams.get('folder') || 'inbox';
    const filter = searchParams.get('filter') || 'all';
    const q = (searchParams.get('q') || '').trim().toLowerCase();
    const unit = (searchParams.get('unit') || '').trim();

    const allRows = toPlainAll<DocumentRow>(
      db.prepare('SELECT * FROM documents ORDER BY created_at DESC').all()
    );

    const counts = {
      inbox: 0,
      sent: 0,
      quarantine: 0,
      spam: 0,
      urgent: 0,
    };

    for (const r of allRows) {
      if (r.folder === 'inbox') counts.inbox += 1;
      else if (r.folder === 'sent') counts.sent += 1;
      else if (r.folder === 'quarantine') counts.quarantine += 1;
      else if (r.folder === 'spam') counts.spam += 1;
      if (
        r.folder === 'inbox' &&
        (r.sla_tier === 'IMMEDIATE_24H' || r.sla_tier === 'FORWARDING_3D')
      ) {
        counts.urgent += 1;
      }
    }

    let filtered = allRows.map(enrichDocument);
    if (folder && folder !== 'all') {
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
        (d) => d.signature_status === 'none_detected' || d.signature_status === 'sig_tampered_or_partial'
      );
    }

    if (unit) {
      filtered = filtered.filter((d) => d.final_unit_id === unit);
    }

    if (q) {
      filtered = filtered.filter((d) => {
        const hay = [
          d.subject_title,
          d.original_filename,
          d.reg_number ?? '',
          d.final_unit_name_az,
          d.extracted_text_original,
          d.summary_az,
        ]
          .join(' ')
          .toLowerCase();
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

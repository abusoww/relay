import { NextResponse, type NextRequest } from 'next/server';
import { getDb, getDepartments, toPlainAll } from '@/lib/db';
import { getShortUnitNameAz, getUnitCategoryLabelAz } from '@/lib/taxonomy';
import type { DocumentRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    const { searchParams } = request.nextUrl;
    const typeFilter = searchParams.get('type') || 'all';
    const urgentOnly = searchParams.get('urgent_only') === '1';

    const departments = getDepartments(db).filter((d) => d.type !== 'guard');
    const docs = toPlainAll<DocumentRow>(
      db
        .prepare(
          `SELECT * FROM documents
           WHERE folder IN ('inbox', 'sent') AND status != 'completed' AND final_unit_id != 'out-of-scope-spam'
           ORDER BY due_date_iso ASC`
        )
        .all()
    );

    const urgentDocs = docs
      .filter(
        (d) =>
          d.sla_tier === 'IMMEDIATE_24H' ||
          d.sla_tier === 'FORWARDING_3D' ||
          d.m713_conflict_lock === 1 ||
          d.special_category_m216 === 1 ||
          d.confidential === 1
      )
      .slice(0, 50)
      .map((d) => ({
        id: d.id,
        reg_number: d.reg_number,
        subject_title: d.subject_title || d.original_filename,
        unit_id: d.final_unit_id,
        unit_name_az: getShortUnitNameAz(d.final_unit_id),
        sla_tier: d.sla_tier,
        sla_working_days: d.sla_working_days,
        sla_law_article: d.sla_law_article,
        due_date_iso: d.due_date_iso,
        confidential: d.confidential === 1,
        m713_conflict_lock: d.m713_conflict_lock === 1,
        special_category_m216: d.special_category_m216 === 1,
        folder: d.folder,
      }));

    const unitStats = departments
      .filter((dept) => {
        if (typeFilter === 'faculty') return dept.type === 'faculty';
        if (typeFilter === 'admin_unit') return dept.type === 'admin_unit';
        return true;
      })
      .map((dept) => {
        const unitDocs = docs.filter((d) => d.final_unit_id === dept.id);
        const urgent24 = unitDocs.filter((d) => d.sla_tier === 'IMMEDIATE_24H').length;
        const urgent3d = unitDocs.filter((d) => d.sla_tier === 'FORWARDING_3D').length;
        const confidentialCount = unitDocs.filter(
          (d) =>
            d.m713_conflict_lock === 1 ||
            d.confidential === 1 ||
            d.special_category_m216 === 1
        ).length;
        const localOnlyCount = unitDocs.filter((d) => d.special_category_m216 === 1).length;
        const nearestDue = unitDocs.length > 0 ? unitDocs[0].due_date_iso : null;

        return {
          id: dept.id,
          name_az: dept.name_az,
          type: dept.type,
          category_label_az: getUnitCategoryLabelAz(dept),
          active_count: unitDocs.length,
          urgent_24h: urgent24,
          urgent_3d: urgent3d,
          confidential_count: confidentialCount,
          local_only_count: localOnlyCount,
          nearest_due_iso: nearestDue,
          has_urgent: urgent24 > 0 || urgent3d > 0 || confidentialCount > 0 || localOnlyCount > 0,
        };
      })
      .filter((u) => (!urgentOnly ? true : u.has_urgent))
      .sort((a, b) => {
        if (a.has_urgent !== b.has_urgent) return a.has_urgent ? -1 : 1;
        if (b.active_count !== a.active_count) return b.active_count - a.active_count;
        return a.name_az.localeCompare(b.name_az, 'az');
      });

    return NextResponse.json({
      total_active_docs: docs.length,
      urgent_docs: urgentDocs,
      unit_stats: unitStats,
      counts: {
        all: departments.length,
        faculty: departments.filter((d) => d.type === 'faculty').length,
        admin_unit: departments.filter((d) => d.type === 'admin_unit').length,
      },
    });
  } catch (err) {
    console.error('[GET /api/sla-overview]', err);
    return NextResponse.json({ error: 'SLA icmalı yüklənmədi' }, { status: 500 });
  }
}

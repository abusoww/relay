import { NextResponse } from 'next/server';
import { exportAuditCsv } from '@/lib/audit';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = getDb();
    const csv = exportAuditCsv(db);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="relay_bdu_audit_jurnali.csv"',
      },
    });
  } catch (err) {
    console.error('[GET /api/audit/export]', err);
    return NextResponse.json({ error: 'CSV ixracı uğursuz oldu' }, { status: 500 });
  }
}

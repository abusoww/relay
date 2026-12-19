import { NextResponse } from 'next/server';
import { verifyAuditChain } from '@/lib/audit';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = getDb();
    const res = verifyAuditChain(db);
    return NextResponse.json(res);
  } catch (err) {
    console.error('[GET /api/audit/verify]', err);
    return NextResponse.json({ valid: false, checked_rows: 0, error: 'Yoxlama xətası' }, { status: 500 });
  }
}

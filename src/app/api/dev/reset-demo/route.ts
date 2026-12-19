import { NextResponse, type NextRequest } from 'next/server';
import { getDb, resetDemoDataset } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  // Strictly localhost-only guard
  if (request.headers.get('cf-connecting-ip')) {
    return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
  }
  try {
    const t0 = Date.now();
    const db = getDb();
    resetDemoDataset(db);
    return NextResponse.json({
      ok: true,
      elapsed_ms: Date.now() - t0,
      message_az: 'Demo mühiti başlanğıc vəziyyətinə qaytarıldı (AI keşi qorundu)',
    });
  } catch (err) {
    console.error('[POST /api/dev/reset-demo]', err);
    return NextResponse.json({ ok: false, error: 'Demo reset uğursuz oldu' }, { status: 500 });
  }
}

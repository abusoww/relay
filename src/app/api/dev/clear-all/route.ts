import { NextResponse, type NextRequest } from 'next/server';
import { clearAllDocuments, getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

function isLoopbackHost(hostHeader: string | null): boolean {
  if (!hostHeader) return true;
  const host = hostHeader.trim().toLowerCase();
  return (
    host === 'localhost' ||
    host.startsWith('localhost:') ||
    host === '127.0.0.1' ||
    host.startsWith('127.0.0.1:') ||
    host === '[::1]' ||
    host.startsWith('[::1]:')
  );
}

export async function POST(request: NextRequest) {
  if (request.headers.get('cf-connecting-ip') || !isLoopbackHost(request.headers.get('host'))) {
    return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
  }
  if (process.env.RELAY_STAGE_LOCK === 'true' || process.env.RELAY_STAGE_LOCK === '1') {
    return NextResponse.json(
      {
        ok: false,
        error: 'Səhnə kilidi aktivdir (RELAY_STAGE_LOCK=true) — baza təmizlənməsi bloklanıb',
      },
      { status: 423 }
    );
  }
  try {
    const t0 = Date.now();
    const db = getDb();
    clearAllDocuments(db);
    return NextResponse.json({
      ok: true,
      elapsed_ms: Date.now() - t0,
      message_az: 'Bütün sənədlər və mesajlar təmizləndi — sistem stress testinə hazırdır',
    });
  } catch (err) {
    console.error('[POST /api/dev/clear-all]', err);
    return NextResponse.json({ ok: false, error: 'Təmizləmə uğursuz oldu' }, { status: 500 });
  }
}

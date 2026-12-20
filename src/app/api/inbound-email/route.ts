import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { processAndStoreDocument } from '@/lib/pipeline';
import { verifyIntakeKey } from '@/lib/security-shield';

export const dynamic = 'force-dynamic';

const MAX_EMAIL_BYTES = 15 * 1024 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 60;

declare global {
  // eslint-disable-next-line no-var
  var __relayInboundEmailRate: Map<string, number[]> | undefined;
}

function checkInboundRateLimit(key: string): boolean {
  if (!globalThis.__relayInboundEmailRate) {
    globalThis.__relayInboundEmailRate = new Map();
  }
  const now = Date.now();
  const prev = (globalThis.__relayInboundEmailRate.get(key) || []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );
  if (prev.length >= RATE_MAX_REQUESTS) {
    globalThis.__relayInboundEmailRate.set(key, prev);
    return false;
  }
  prev.push(now);
  globalThis.__relayInboundEmailRate.set(key, prev);
  return true;
}

function extractHeaderBlock(rawBuf: Buffer): string {
  const head = rawBuf.subarray(0, 24_576).toString('latin1').replace(/\r\n/g, '\n');
  const sepIdx = head.indexOf('\n\n');
  return sepIdx >= 0 ? head.slice(0, sepIdx) : head;
}

function isAutoResponderOrLoop(headerBlock: string): string | null {
  if (/^X-Relay-Loop-Guard:\s*1\b/im.test(headerBlock)) {
    return 'loop_guard';
  }
  const autoSubmitted = headerBlock.match(/^Auto-Submitted:\s*([^\n]+)/im)?.[1]?.trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') {
    return `auto_submitted:${autoSubmitted.slice(0, 32)}`;
  }
  if (/^X-Autoreply:\s*yes\b/im.test(headerBlock)) {
    return 'x_autoreply';
  }
  if (/^Precedence:\s*auto_reply\b/im.test(headerBlock)) {
    return 'precedence_auto_reply';
  }
  return null;
}

function sanitizeEmailFilename(rawLabel: string | null | undefined, senderEmail: string | null | undefined): string {
  const senderPrefix = (senderEmail || '')
    .split('@')[0]
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  const subjSlug = (rawLabel || '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const stem = [senderPrefix, subjSlug].filter(Boolean).join('_') || 'inbound_email';
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `${stem}_${ts}.eml`;
}

export async function POST(request: NextRequest) {
  try {
    const providedKey = request.headers.get('x-relay-intake-key');
    if (!verifyIntakeKey(providedKey)) {
      return NextResponse.json(
        { ok: false, error: 'Yanlış və ya çatışmayan X-Relay-Intake-Key açarı' },
        { status: 401 }
      );
    }

    const rateKey = (request.headers.get('cf-connecting-ip') || 'cloudflare-email-worker').trim();
    if (!checkInboundRateLimit(rateKey)) {
      return NextResponse.json(
        { ok: false, error: 'Daxil olan e-poçt sorğu limiti aşıldı (60/dəq)' },
        { status: 429 }
      );
    }

    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredLen = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_EMAIL_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'E-poçt ölçüsü 15 MB limitini aşır' },
          { status: 413 }
        );
      }
    }

    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    let buffer: Buffer;
    let envelopeFrom = request.headers.get('x-email-from') || undefined;
    let envelopeSubject = request.headers.get('x-email-subject') || undefined;

    if (envelopeSubject) {
      try {
        envelopeSubject = decodeURIComponent(envelopeSubject);
      } catch {
        // keep raw header value
      }
    }

    if (contentType.includes('application/json')) {
      const body = (await request.json().catch(() => null)) as {
        raw_eml?: string;
        from?: string;
        subject?: string;
      } | null;
      if (!body || typeof body.raw_eml !== 'string' || !body.raw_eml.trim()) {
        return NextResponse.json(
          { ok: false, error: 'JSON gövdəsində raw_eml sahəsi tələb olunur' },
          { status: 400 }
        );
      }
      buffer = Buffer.from(body.raw_eml, 'utf8');
      envelopeFrom = envelopeFrom || body.from;
      envelopeSubject = envelopeSubject || body.subject;
    } else {
      buffer = Buffer.from(await request.arrayBuffer());
    }

    if (buffer.length === 0) {
      return NextResponse.json({ ok: false, error: 'Boş e-poçt axını qəbul edildi' }, { status: 400 });
    }
    if (buffer.length > MAX_EMAIL_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'E-poçt ölçüsü 15 MB limitini aşır' },
        { status: 413 }
      );
    }

    const headerBlock = extractHeaderBlock(buffer);
    const skipReason = isAutoResponderOrLoop(headerBlock);
    if (skipReason) {
      return NextResponse.json(
        { ok: true, skipped: skipReason, message_az: 'Avtomatik cavab/döngü məktubu filtrləndi' },
        { status: 202 }
      );
    }

    const fallbackSubject =
      envelopeSubject || headerBlock.match(/^Subject:\s*([^\n]+)/im)?.[1]?.trim();
    const originalFilename = sanitizeEmailFilename(fallbackSubject, envelopeFrom);

    const db = getDb();
    const document = await processAndStoreDocument({
      db,
      buffer,
      originalFilename,
      mimeType: 'message/rfc822',
      sourceChannel: 'email_inbound',
    });

    return NextResponse.json(
      {
        ok: true,
        document: {
          id: document.id,
          folder: document.folder,
          status: document.status,
          final_unit_id: document.final_unit_id,
          subject_title: document.subject_title,
          fraud_risk_level: document.fraud_risk_level,
          attachments: document.attachments,
          source_channel: document.source_channel,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[POST /api/inbound-email]', err);
    const msg = err instanceof Error ? err.message : 'E-poçt emal edilərkən xəta baş verdi';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

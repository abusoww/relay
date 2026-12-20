import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { processAndStoreDocument } from '@/lib/pipeline';
import { verifyIntakeKey } from '@/lib/security-shield';

export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 15 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const providedKey = request.headers.get('x-relay-intake-key');
    if (!verifyIntakeKey(providedKey)) {
      return NextResponse.json(
        { ok: false, error: 'Yanlış və ya çatışmayan X-Relay-Intake-Key açarı' },
        { status: 401 }
      );
    }

    const db = getDb();
    const contentType = request.headers.get('content-type') || '';

    let buffer: Buffer;
    let originalFilename: string;
    let mimeType: string | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return NextResponse.json({ ok: false, error: 'file sahəsi tələb olunur' }, { status: 400 });
      }
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Faylın ölçüsü 15 MB limitindən böyükdür' },
          { status: 413 }
        );
      }
      buffer = Buffer.from(await file.arrayBuffer());
      originalFilename = file.name || 'upload.bin';
      mimeType = file.type || undefined;
    } else if (contentType.includes('message/rfc822')) {
      const rawBuf = Buffer.from(await request.arrayBuffer());
      if (rawBuf.length === 0) {
        return NextResponse.json({ ok: false, error: 'Boş e-poçt gövdəsi (.eml)' }, { status: 400 });
      }
      if (rawBuf.length > MAX_FILE_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'E-poçt ölçüsü 15 MB limitindən böyükdür' },
          { status: 413 }
        );
      }
      buffer = rawBuf;
      originalFilename = `email_${Date.now()}.eml`;
      mimeType = 'message/rfc822';
    } else {
      const body = (await request.json().catch(() => null)) as {
        filename?: string;
        text?: string;
        source?: string;
      } | null;
      if (!body || typeof body.text !== 'string' || !body.text.trim()) {
        return NextResponse.json(
          { ok: false, error: 'JSON gövdəsində filename və text sahələri tələb olunur' },
          { status: 400 }
        );
      }
      if (Buffer.byteLength(body.text, 'utf8') > MAX_FILE_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Mətn ölçüsü 15 MB limitindən böyükdür' },
          { status: 413 }
        );
      }
      originalFilename = (body.filename || 'api_muraciet.txt').trim();
      buffer = Buffer.from(body.text, 'utf8');
      mimeType = 'text/plain';
    }

    const document = await processAndStoreDocument({
      db,
      buffer,
      originalFilename,
      mimeType,
      sourceChannel: 'api_upload',
    });

    return NextResponse.json({ ok: true, document });
  } catch (err) {
    console.error('[POST /api/upload]', err);
    const msg = err instanceof Error ? err.message : 'Sənəd qəbul edilərkən xəta baş verdi';
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse, type NextRequest } from 'next/server';
import { simpleParser } from 'mailparser';
import { getDataPaths, getDb, toPlain } from '@/lib/db';
import type { AttachmentFileMeta, DocumentRow } from '@/lib/types';

const execFileAsync = promisify(execFile);

export const dynamic = 'force-dynamic';

function isHeicLike(filename: string, mime: string, buf: Buffer): boolean {
  const fn = filename.toLowerCase();
  const m = (mime || '').toLowerCase();
  if (fn.endsWith('.heic') || fn.endsWith('.heif') || m === 'image/heic' || m === 'image/heif') {
    return true;
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    return brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx' || brand === 'heif' || brand === 'mif1' || brand === 'msf1';
  }
  return false;
}

async function convertHeicBufferToCachedJpg(
  docId: string,
  attIndex: number,
  buf: Buffer
): Promise<Buffer | null> {
  const { previewsDir } = getDataPaths();
  fs.mkdirSync(previewsDir, { recursive: true });
  const cachePath = path.join(previewsDir, `att_${path.basename(docId)}_${attIndex}.jpg`);
  if (fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_heic_att_'));
  const inPath = path.join(tmpDir, 'input.heic');
  const tmpOut = path.join(tmpDir, 'out.jpg');
  try {
    fs.writeFileSync(inPath, buf);
    try {
      await execFileAsync(
        '/usr/bin/magick',
        [inPath, '-auto-orient', '-strip', '-quality', '88', tmpOut],
        { timeout: 10_000, maxBuffer: 5 * 1024 * 1024 }
      );
    } catch {
      await execFileAsync('/usr/bin/heif-convert', ['-q', '88', inPath, tmpOut], {
        timeout: 10_000,
        maxBuffer: 5 * 1024 * 1024,
      });
    }
    if (fs.existsSync(tmpOut)) {
      const jpgBuf = fs.readFileSync(tmpOut);
      try {
        fs.writeFileSync(cachePath, jpgBuf);
      } catch {
        // non-fatal cache write
      }
      return jpgBuf;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

function safeContentType(rawMime: string | undefined, filename: string): string {
  const mime = (rawMime || 'application/octet-stream').trim().toLowerCase();
  if (mime.startsWith('text/html') || mime.startsWith('image/svg+xml')) {
    return 'text/plain; charset=utf-8';
  }
  const fn = filename.toLowerCase();
  if (fn.endsWith('.pdf') || mime === 'application/pdf') return 'application/pdf';
  if (fn.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (fn.endsWith('.jpg') || fn.endsWith('.jpeg')) return 'image/jpeg';
  if (fn.endsWith('.png')) return 'image/png';
  if (fn.endsWith('.webp')) return 'image/webp';
  if (fn.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (fn.endsWith('.csv')) return 'text/csv; charset=utf-8';
  return mime || 'application/octet-stream';
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; index: string }> }
) {
  try {
    const { id, index } = await context.params;
    const attIndex = Number.parseInt(index, 10);
    if (!Number.isFinite(attIndex) || attIndex < 0 || attIndex > 50) {
      return NextResponse.json({ error: 'Yanlış əlavə indeksi' }, { status: 400 });
    }

    const db = getDb();
    const row = toPlain<DocumentRow>(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
    );
    if (!row) {
      return NextResponse.json({ error: 'Sənəd tapılmadı' }, { status: 404 });
    }

    const forceDownload = request.nextUrl.searchParams.get('download') === '1';

    let storedFiles: AttachmentFileMeta[] = [];
    if (row.attachment_files_json) {
      try {
        const parsed = JSON.parse(row.attachment_files_json);
        if (Array.isArray(parsed)) storedFiles = parsed as AttachmentFileMeta[];
      } catch {
        storedFiles = [];
      }
    }

    let target = storedFiles.find((f) => f.index === attIndex) ?? storedFiles[attIndex];
    let fileBuf: Buffer | null = null;
    let filename = target?.filename || `attachment_${attIndex + 1}`;
    let mimeType = target?.mime_type || 'application/octet-stream';

    if (target?.stored_path && fs.existsSync(target.stored_path)) {
      fileBuf = fs.readFileSync(target.stored_path);
    } else if (
      row.stored_file_path &&
      fs.existsSync(row.stored_file_path) &&
      (row.mime_type === 'message/rfc822' || row.original_filename.toLowerCase().endsWith('.eml'))
    ) {
      // Self-healing fallback: parse original .eml on the fly & cache extracted attachments to disk
      const emlBuf = fs.readFileSync(row.stored_file_path);
      const parsedEml = await simpleParser(emlBuf);
      const allAtts = parsedEml.attachments ?? [];
      if (attIndex < allAtts.length && Buffer.isBuffer(allAtts[attIndex].content)) {
        const { attachmentsDir } = getDataPaths();
        const docAttDir = path.join(attachmentsDir, path.basename(row.id));
        fs.mkdirSync(docAttDir, { recursive: true });
        const updatedMeta: AttachmentFileMeta[] = [];
        for (let i = 0; i < allAtts.length; i++) {
          const a = allAtts[i];
          if (!Buffer.isBuffer(a.content) || a.content.length === 0) continue;
          const aName = (a.filename || `attachment_${i + 1}`).trim();
          const safeBase =
            path
              .basename(aName)
              .replace(/[^a-zA-Z0-9._\-\u00C0-\u024F\u0400-\u04FF ]+/g, '_')
              .slice(0, 120) || `attachment_${i + 1}`;
          const sp = path.join(docAttDir, `${i}_${safeBase}`);
          fs.writeFileSync(sp, a.content);
          updatedMeta.push({
            index: i,
            filename: aName,
            mime_type: safeContentType(a.contentType, aName),
            size_bytes: a.content.length,
            stored_path: sp,
          });
        }
        try {
          db.prepare('UPDATE documents SET attachment_files_json = ? WHERE id = ?').run(
            JSON.stringify(updatedMeta),
            row.id
          );
        } catch {
          // non-fatal cache write
        }
        const matched = allAtts[attIndex];
        fileBuf = matched.content;
        filename = (matched.filename || `attachment_${attIndex + 1}`).trim();
        mimeType = safeContentType(matched.contentType, filename);
      }
    }

    if (!fileBuf) {
      return NextResponse.json({ error: 'Əlavə fayl tapılmadı' }, { status: 404 });
    }

    let ct = safeContentType(mimeType, filename);
    let outBuf: Buffer = fileBuf;
    let outFilename = filename;

    // Verify %PDF- magic header before serving inline as application/pdf
    if (ct === 'application/pdf' && !fileBuf.subarray(0, 12).includes('%PDF-')) {
      ct = 'application/octet-stream';
    }

    // Inline preview of iPhone HEIC/HEIF email attachments: convert to cached JPEG so browsers render it
    if (!forceDownload && isHeicLike(filename, mimeType, fileBuf)) {
      const jpgBuf = await convertHeicBufferToCachedJpg(row.id, attIndex, fileBuf);
      if (jpgBuf) {
        outBuf = jpgBuf;
        ct = 'image/jpeg';
        outFilename = filename.replace(/\.(heic|heif)$/i, '.jpg');
      }
    }

    const disposition = forceDownload ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(outFilename);
    const asciiFallback = outFilename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');

    const headers: Record<string, string> = {
      'content-type': ct,
      'content-disposition': `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=120',
    };

    const isSafeInline =
      ct === 'application/pdf' ||
      ct.startsWith('image/jpeg') ||
      ct.startsWith('image/png') ||
      ct.startsWith('image/webp') ||
      ct.includes('wordprocessingml');
    if (!isSafeInline) {
      headers['content-security-policy'] = 'sandbox';
    }

    return new NextResponse(new Uint8Array(outBuf), { status: 200, headers });
  } catch (err) {
    console.error('[GET /api/documents/[id]/attachments/[index]]', err);
    return NextResponse.json({ error: 'Əlavə oxunarkən xəta baş verdi' }, { status: 500 });
  }
}

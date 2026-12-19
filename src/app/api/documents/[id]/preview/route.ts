import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb, toPlain } from '@/lib/db';
import type { DocumentRow } from '@/lib/types';

const execFileAsync = promisify(execFile);

export const dynamic = 'force-dynamic';

function isPdfBuffer(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const head12 = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, head12, 0, 12, 0);
    return head12.subarray(0, bytesRead).includes('%PDF-');
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

async function renderPdfPageCached(
  docId: string,
  fileSha256: string | null | undefined,
  pdfPath: string,
  pageNum: number
): Promise<string | null> {
  const previewsDir = path.join(process.cwd(), 'data', 'previews');
  fs.mkdirSync(previewsDir, { recursive: true });
  const safeDocId = path.basename(docId);
  const hashPart = (fileSha256 || 'nohash').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'nohash';
  const cacheFilename = `${safeDocId}_${hashPart}_p${pageNum}.jpg`;
  const cachedPath = path.join(previewsDir, cacheFilename);
  if (fs.existsSync(cachedPath)) {
    return cachedPath;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_pdf_'));
  const tmpOutPath = path.join(previewsDir, `.${cacheFilename}.${process.pid}.${Date.now()}.tmp`);
  try {
    const prefix = path.join(tmpDir, 'pg');
    await execFileAsync(
      '/usr/bin/pdftoppm',
      ['-png', '-r', '140', '-f', String(pageNum), '-l', String(pageNum), pdfPath, prefix],
      { timeout: 5000, maxBuffer: 5 * 1024 * 1024 }
    );
    const pngs = fs
      .readdirSync(tmpDir)
      .filter((f) => f.endsWith('.png'))
      .sort();
    if (pngs.length === 0) return null;
    await execFileAsync(
      '/usr/bin/magick',
      [path.join(tmpDir, pngs[0]), '-strip', '-quality', '88', `jpeg:${tmpOutPath}`],
      { timeout: 5000, maxBuffer: 5 * 1024 * 1024 }
    );
    if (!fs.existsSync(tmpOutPath)) return null;
    fs.renameSync(tmpOutPath, cachedPath);
    return fs.existsSync(cachedPath) ? cachedPath : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (fs.existsSync(tmpOutPath)) {
      try {
        fs.unlinkSync(tmpOutPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const row = toPlain<DocumentRow>(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(id)
    );
    if (!row) {
      return NextResponse.json({ error: 'Sənəd tapılmadı' }, { status: 404 });
    }

    const downloadRaw = request.nextUrl.searchParams.get('raw') === '1';
    const pageImg = request.nextUrl.searchParams.get('page_img') === '1';
    const maxPage = Math.max(1, row.page_count || 1);
    const rawPage = Number.parseInt(request.nextUrl.searchParams.get('page') || '1', 10);
    const pageNum = Number.isFinite(rawPage) ? Math.min(maxPage, Math.max(1, rawPage)) : 1;

    if (
      !downloadRaw &&
      pageNum === 1 &&
      row.preview_image_path &&
      fs.existsSync(row.preview_image_path)
    ) {
      const imgBuf = fs.readFileSync(row.preview_image_path);
      return new NextResponse(imgBuf, {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'private, max-age=120',
          'x-content-type-options': 'nosniff',
        },
      });
    }

    if (pageImg) {
      if (
        row.stored_file_path &&
        fs.existsSync(row.stored_file_path) &&
        isPdfBuffer(row.stored_file_path)
      ) {
        const rendered = await renderPdfPageCached(
          row.id,
          row.file_sha256,
          row.stored_file_path,
          pageNum
        );
        if (rendered && fs.existsSync(rendered)) {
          return new NextResponse(fs.readFileSync(rendered), {
            status: 200,
            headers: {
              'content-type': 'image/jpeg',
              'cache-control': 'private, max-age=120',
              'x-content-type-options': 'nosniff',
            },
          });
        }
      }
      return NextResponse.json(
        { error: 'Önizləmə təsviri mövcud deyil' },
        { status: 422 }
      );
    }

    if (row.stored_file_path && fs.existsSync(row.stored_file_path)) {
      const fileBuf = fs.readFileSync(row.stored_file_path);
      const rawMime = (row.mime_type || 'application/octet-stream').trim().toLowerCase();
      const safeContentType =
        rawMime.startsWith('text/html') || rawMime.startsWith('image/svg+xml')
          ? 'text/plain; charset=utf-8'
          : row.mime_type || 'application/octet-stream';

      return new NextResponse(fileBuf, {
        status: 200,
        headers: {
          'content-type': safeContentType,
          'content-disposition': `inline; filename="${encodeURIComponent(row.original_filename)}"`,
          'x-content-type-options': 'nosniff',
          'content-security-policy': 'sandbox',
        },
      });
    }

    return NextResponse.json({ error: 'Önizləmə faylı mövcud deyil' }, { status: 404 });
  } catch (err) {
    console.error('[GET /api/documents/[id]/preview]', err);
    return NextResponse.json({ error: 'Önizləmə oxunmadı' }, { status: 500 });
  }
}

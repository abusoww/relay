import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse, type NextRequest } from 'next/server';
import { getDataPaths, getDb, toPlain } from '@/lib/db';
import { normalizeDocxForPreview } from '@/lib/docx-normalizer';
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
  const { previewsDir } = getDataPaths();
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
    const forceDownload = request.nextUrl.searchParams.get('download') === '1';
    const wantNormalizedDocx = request.nextUrl.searchParams.get('normalized') === '1';
    const pageImg = request.nextUrl.searchParams.get('page_img') === '1';
    const maxPage = Math.max(1, row.page_count || 1);
    const rawPage = Number.parseInt(request.nextUrl.searchParams.get('page') || '1', 10);
    const pageNum = Number.isFinite(rawPage) ? Math.min(maxPage, Math.max(1, rawPage)) : 1;

    if (
      !downloadRaw &&
      !forceDownload &&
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
      const rawMime = (row.mime_type || 'application/octet-stream').trim().toLowerCase();
      const fnLower = row.original_filename.toLowerCase();
      const isHeic =
        rawMime === 'image/heic' ||
        rawMime === 'image/heif' ||
        fnLower.endsWith('.heic') ||
        fnLower.endsWith('.heif');

      // Browsers cannot display inline HEIC/HEIF -> serve the converted JPEG preview for "Yeni tabda aç"
      if (isHeic && !forceDownload && row.preview_image_path && fs.existsSync(row.preview_image_path)) {
        const jpgBuf = fs.readFileSync(row.preview_image_path);
        const jpgName = row.original_filename.replace(/\.(heic|heif)$/i, '.jpg');
        const encodedJpg = encodeURIComponent(jpgName);
        const asciiJpg = jpgName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
        return new NextResponse(jpgBuf, {
          status: 200,
          headers: {
            'content-type': 'image/jpeg',
            'content-disposition': `inline; filename="${asciiJpg}"; filename*=UTF-8''${encodedJpg}`,
            'x-content-type-options': 'nosniff',
            'cache-control': 'private, max-age=120',
          },
        });
      }

      const fileBuf = fs.readFileSync(row.stored_file_path);
      const isHtmlOrSvg =
        rawMime.startsWith('text/html') || rawMime.startsWith('image/svg+xml');
      const isRealPdf = isPdfBuffer(row.stored_file_path);
      const isDocx =
        !isRealPdf &&
        (rawMime.includes('wordprocessingml') ||
          row.original_filename.toLowerCase().endsWith('.docx'));
      const isSafeImage =
        rawMime === 'image/jpeg' || rawMime === 'image/png' || rawMime === 'image/webp';

      // When requested by DocxLiveRenderer (?raw=1&normalized=1), normalize complex OOXML
      // (<mc:AlternateContent>, <wpg:wgp>, <wps:txbx>, VML, tracked changes) and disk-cache it!
      // Original untouched bytes are ALWAYS preserved for ?download=1!
      let responseBuf: Buffer = fileBuf;
      let wasNormalized = false;
      if (isDocx && wantNormalizedDocx && !forceDownload) {
        try {
          const previewsDir = path.join(process.cwd(), 'data', 'previews');
          fs.mkdirSync(previewsDir, { recursive: true });
          const safeDocId = path.basename(row.id);
          const hashPart =
            (row.file_sha256 || 'nohash').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'nohash';
          const cachePath = path.join(previewsDir, `${safeDocId}_${hashPart}_norm_v1.docx`);
          if (fs.existsSync(cachePath)) {
            responseBuf = fs.readFileSync(cachePath);
            wasNormalized = true;
          } else {
            const norm = await normalizeDocxForPreview(fileBuf);
            if (norm.normalized) {
              responseBuf = norm.buffer;
              wasNormalized = true;
              const tmpOut = path.join(
                previewsDir,
                `.${safeDocId}_${hashPart}.${process.pid}.${Date.now()}.tmp`
              );
              try {
                fs.writeFileSync(tmpOut, norm.buffer);
                fs.renameSync(tmpOut, cachePath);
              } catch {
                try {
                  if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
                } catch {
                  // ignore cleanup failure
                }
              }
            }
          }
        } catch (normErr) {
          console.warn('[preview] DOCX normalization fallback to raw:', normErr);
          responseBuf = fileBuf;
        }
      }

      const safeContentType = isHtmlOrSvg
        ? 'text/plain; charset=utf-8'
        : isRealPdf
          ? 'application/pdf'
          : rawMime === 'application/pdf'
            ? 'text/plain; charset=utf-8'
            : row.mime_type || 'application/octet-stream';

      const dispositionType = forceDownload ? 'attachment' : 'inline';
      const encodedName = encodeURIComponent(row.original_filename);
      const asciiFallback = row.original_filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');

      const headers: Record<string, string> = {
        'content-type': safeContentType,
        'content-disposition': `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=120',
      };
      if (isDocx && wantNormalizedDocx) {
        headers['x-relay-docx-normalized'] = wasNormalized ? '1' : '0';
      }

      // NOTE: Do NOT set `content-security-policy: sandbox` on PDFs/DOCX/safe raster images,
      // because Chromium's native PDF viewer refuses to render inside a sandboxed response!
      if (!isRealPdf && !isDocx && !isSafeImage) {
        headers['content-security-policy'] = 'sandbox';
      }

      return new NextResponse(new Uint8Array(responseBuf), {
        status: 200,
        headers,
      });
    }

    return NextResponse.json({ error: 'Önizləmə faylı mövcud deyil' }, { status: 404 });
  } catch (err) {
    console.error('[GET /api/documents/[id]/preview]', err);
    return NextResponse.json({ error: 'Önizləmə oxunmadı' }, { status: 500 });
  }
}

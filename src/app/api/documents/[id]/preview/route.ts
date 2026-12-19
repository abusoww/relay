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
  try {
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(5);
    fs.readSync(fd, hdr, 0, 5, 0);
    fs.closeSync(fd);
    return hdr.toString('ascii') === '%PDF-';
  } catch {
    return false;
  }
}

async function renderPdfPage1Cached(docId: string, pdfPath: string): Promise<string | null> {
  const previewsDir = path.join(process.cwd(), 'data', 'previews');
  fs.mkdirSync(previewsDir, { recursive: true });
  const cachedPath = path.join(previewsDir, `${docId}_pdf_p1.jpg`);
  if (fs.existsSync(cachedPath)) {
    return cachedPath;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_p1_'));
  try {
    const prefix = path.join(tmpDir, 'pg');
    await execFileAsync(
      '/usr/bin/pdftoppm',
      ['-png', '-r', '140', '-f', '1', '-l', '1', pdfPath, prefix],
      { timeout: 5000, maxBuffer: 5 * 1024 * 1024 }
    );
    const pngs = fs
      .readdirSync(tmpDir)
      .filter((f) => f.endsWith('.png'))
      .sort();
    if (pngs.length === 0) return null;
    await execFileAsync(
      '/usr/bin/magick',
      [path.join(tmpDir, pngs[0]), '-strip', '-quality', '88', cachedPath],
      { timeout: 5000, maxBuffer: 5 * 1024 * 1024 }
    );
    return fs.existsSync(cachedPath) ? cachedPath : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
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

    if (!downloadRaw && row.preview_image_path && fs.existsSync(row.preview_image_path)) {
      const imgBuf = fs.readFileSync(row.preview_image_path);
      return new NextResponse(imgBuf, {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'private, max-age=120',
        },
      });
    }

    if (pageImg && row.stored_file_path && fs.existsSync(row.stored_file_path)) {
      if (isPdfBuffer(row.stored_file_path)) {
        const rendered = await renderPdfPage1Cached(row.id, row.stored_file_path);
        if (rendered && fs.existsSync(rendered)) {
          return new NextResponse(fs.readFileSync(rendered), {
            status: 200,
            headers: {
              'content-type': 'image/jpeg',
              'cache-control': 'private, max-age=120',
            },
          });
        }
      }
    }

    if (row.stored_file_path && fs.existsSync(row.stored_file_path)) {
      const fileBuf = fs.readFileSync(row.stored_file_path);
      return new NextResponse(fileBuf, {
        status: 200,
        headers: {
          'content-type': row.mime_type || 'application/octet-stream',
          'content-disposition': `inline; filename="${encodeURIComponent(row.original_filename)}"`,
        },
      });
    }

    return NextResponse.json({ error: 'Önizləmə faylı mövcud deyil' }, { status: 404 });
  } catch (err) {
    console.error('[GET /api/documents/[id]/preview]', err);
    return NextResponse.json({ error: 'Önizləmə oxunmadı' }, { status: 500 });
  }
}

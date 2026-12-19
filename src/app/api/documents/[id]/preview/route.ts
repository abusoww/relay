import fs from 'node:fs';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb, toPlain } from '@/lib/db';
import type { DocumentRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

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
    if (!downloadRaw && row.preview_image_path && fs.existsSync(row.preview_image_path)) {
      const imgBuf = fs.readFileSync(row.preview_image_path);
      return new NextResponse(imgBuf, {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'private, max-age=60',
        },
      });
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

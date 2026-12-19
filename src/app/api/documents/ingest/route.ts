import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { processAndStoreDocument } from '@/lib/pipeline';
import type { DocumentSummary } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 15 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const db = getDb();
    const formData = await request.formData();
    const entries: File[] = [];

    for (const [key, value] of formData.entries()) {
      if ((key === 'files' || key === 'files[]' || key === 'file') && value instanceof File) {
        entries.push(value);
      }
    }

    if (entries.length === 0) {
      return NextResponse.json(
        { error: 'Yükləmək üçün ən azı 1 fayl seçin', processed: [], errors: [] },
        { status: 400 }
      );
    }

    const processed: DocumentSummary[] = [];
    const errors: Array<{ filename: string; reason_az: string }> = [];

    // Strict concurrency = 2 to protect AI rate limits & SQLite WAL throughput
    const CONCURRENCY = 2;
    let idx = 0;

    async function worker() {
      while (idx < entries.length) {
        const current = entries[idx++];
        try {
          if (current.size > MAX_FILE_BYTES) {
            errors.push({
              filename: current.name || 'fayl',
              reason_az: 'Faylın ölçüsü 15 MB limitindən böyükdür',
            });
            continue;
          }
          const ab = await current.arrayBuffer();
          const buf = Buffer.from(ab);
          const doc = await processAndStoreDocument({
            db,
            buffer: buf,
            originalFilename: current.name || 'sened.bin',
            mimeType: current.type || undefined,
            sourceChannel: 'web_upload',
          });
          processed.push(doc);
        } catch (e) {
          const msg = e instanceof Error ? e.message : 'Fayl emal edilə bilmədi';
          errors.push({ filename: current.name || 'fayl', reason_az: msg });
        }
      }
    }

    await Promise.all([worker(), worker()]);

    return NextResponse.json({ processed, errors });
  } catch (err) {
    console.error('[POST /api/documents/ingest]', err);
    return NextResponse.json(
      { error: 'Fayl yükləmə zamanı xəta baş verdi', processed: [], errors: [] },
      { status: 500 }
    );
  }
}

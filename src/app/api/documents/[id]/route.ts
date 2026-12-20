import { NextResponse, type NextRequest } from 'next/server';
import { enrichDocument, getDb, toPlain } from '@/lib/db';
import type { DocumentRow, PiiVaultItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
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

    const vaultRow = toPlain<{ pii_map_json: string }>(
      db.prepare('SELECT pii_map_json FROM pii_vault WHERE doc_id = ?').get(id)
    );
    let piiItems: PiiVaultItem[] = [];
    if (vaultRow?.pii_map_json) {
      try {
        piiItems = JSON.parse(vaultRow.pii_map_json);
      } catch {
        piiItems = [];
      }
    }

    let repeatDoc: { id: string; reg_number: string | null; folder: string; created_at: string } | null = null;
    if (row.repeat_appeal_of_doc_id) {
      const r = toPlain<{ id: string; reg_number: string | null; folder: string; created_at: string }>(
        db
          .prepare('SELECT id, reg_number, folder, created_at FROM documents WHERE id = ?')
          .get(row.repeat_appeal_of_doc_id)
      );
      if (r) repeatDoc = r;
    }

    let duplicateDoc: { id: string; original_filename: string } | null = null;
    if (row.duplicate_of_doc_id) {
      const d = toPlain<{ id: string; original_filename: string }>(
        db
          .prepare('SELECT id, original_filename FROM documents WHERE id = ?')
          .get(row.duplicate_of_doc_id)
      );
      if (d) duplicateDoc = d;
    }

    return NextResponse.json({
      document: enrichDocument(row),
      pii_items: piiItems,
      repeat_doc: repeatDoc,
      duplicate_doc: duplicateDoc,
    });
  } catch (err) {
    console.error('[GET /api/documents/[id]]', err);
    return NextResponse.json({ error: 'Sənəd oxunarkən xəta baş verdi' }, { status: 500 });
  }
}

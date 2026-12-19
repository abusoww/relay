import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { getDb, toPlain } from '@/lib/db';
import { getShortUnitNameAz } from '@/lib/taxonomy';
import type { AzdocInboxRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const azdocId = Number(id);
    if (!Number.isInteger(azdocId)) {
      return NextResponse.json({ ok: false, error: 'Yanlış AzDOC ID' }, { status: 400 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      status?: 'in_progress' | 'completed';
    };
    if (body.status !== 'in_progress' && body.status !== 'completed') {
      return NextResponse.json(
        { ok: false, error: 'Status yalnız in_progress və ya completed ola bilər' },
        { status: 400 }
      );
    }

    const db = getDb();
    const row = toPlain<AzdocInboxRow>(
      db.prepare('SELECT * FROM azdoc_inbox WHERE id = ?').get(azdocId)
    );
    if (!row) {
      return NextResponse.json({ ok: false, error: 'AzDOC sənədi tapılmadı' }, { status: 404 });
    }

    const now = new Date().toISOString();
    const docStatus = body.status === 'completed' ? 'completed' : 'in_progress';
    const actionLabel =
      body.status === 'completed'
        ? `AzDOC Pro: Cavablandırıldı (${row.reg_number})`
        : `AzDOC Pro: İcraya götürüldü (${row.reg_number})`;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE azdoc_inbox SET status = ?, updated_at = ? WHERE id = ?').run(
        body.status,
        now,
        azdocId
      );
      db.prepare('UPDATE documents SET status = ?, updated_at = ? WHERE id = ?').run(
        docStatus,
        now,
        row.doc_id
      );
      appendAuditLog(db, {
        actor: `${getShortUnitNameAz(row.unit_id)}`,
        action: actionLabel,
        docId: row.doc_id,
        aiUnit: row.unit_id,
        finalUnit: row.unit_id,
        details: { reg_number: row.reg_number, status: body.status },
        inTransaction: true,
      });
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    return NextResponse.json({
      ok: true,
      id: azdocId,
      doc_id: row.doc_id,
      status: body.status,
    });
  } catch (err) {
    console.error('[POST /api/azdoc/inbox/[id]/status]', err);
    return NextResponse.json({ ok: false, error: 'Status yenilənmədi' }, { status: 500 });
  }
}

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
      acting_unit_id?: string;
    };
    if (body.status !== 'in_progress' && body.status !== 'completed') {
      return NextResponse.json(
        { ok: false, error: 'Status yalnız in_progress və ya completed ola bilər' },
        { status: 400 }
      );
    }

    const nextStatus = body.status;
    const db = getDb();
    const now = new Date().toISOString();
    const docStatus = nextStatus === 'completed' ? 'completed' : 'in_progress';

    db.exec('BEGIN IMMEDIATE');
    try {
      const row = toPlain<AzdocInboxRow & { ai_suggested_unit_id?: string | null }>(
        db
          .prepare(
            `SELECT a.*, d.ai_suggested_unit_id
             FROM azdoc_inbox a
             LEFT JOIN documents d ON d.id = a.doc_id
             WHERE a.id = ?`
          )
          .get(azdocId)
      );
      if (!row) {
        db.exec('ROLLBACK');
        return NextResponse.json({ ok: false, error: 'AzDOC sənədi tapılmadı' }, { status: 404 });
      }

      if (row.status === 'completed' && nextStatus === 'in_progress') {
        db.exec('ROLLBACK');
        return NextResponse.json(
          {
            ok: false,
            error: 'Cavablandırılmış (tamamlanmış) sənəd yenidən icrada statusuna qaytarıla bilməz',
          },
          { status: 409 }
        );
      }

      if (row.status === nextStatus) {
        db.exec('COMMIT');
        return NextResponse.json({
          ok: true,
          id: azdocId,
          doc_id: row.doc_id,
          status: nextStatus,
          unchanged: true,
        });
      }

      const actionLabel =
        nextStatus === 'completed'
          ? `AzDOC Pro: Cavablandırıldı (${row.reg_number})`
          : `AzDOC Pro: İcraya götürüldü (${row.reg_number})`;

      db.prepare('UPDATE azdoc_inbox SET status = ?, updated_at = ? WHERE id = ?').run(
        nextStatus,
        now,
        azdocId
      );
      db.prepare('UPDATE documents SET status = ?, updated_at = ? WHERE id = ?').run(
        docStatus,
        now,
        row.doc_id
      );
      const actorUnitId =
        body.acting_unit_id && body.acting_unit_id !== 'all'
          ? body.acting_unit_id
          : row.unit_id;

      appendAuditLog(db, {
        actor: `${getShortUnitNameAz(actorUnitId)}`,
        action: actionLabel,
        docId: row.doc_id,
        aiUnit: row.ai_suggested_unit_id ?? null,
        finalUnit: row.unit_id,
        details: {
          reg_number: row.reg_number,
          status: nextStatus,
          acting_unit_id: actorUnitId,
        },
        inTransaction: true,
      });
      db.exec('COMMIT');

      return NextResponse.json({
        ok: true,
        id: azdocId,
        doc_id: row.doc_id,
        status: nextStatus,
      });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  } catch (err) {
    console.error('[POST /api/azdoc/inbox/[id]/status]', err);
    return NextResponse.json({ ok: false, error: 'Status yenilənmədi' }, { status: 500 });
  }
}

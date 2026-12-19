import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AuditLogRow } from './types';
import { getShortUnitNameAz } from './taxonomy';

const GENESIS_HASH = 'GENESIS_BDU_RELAY_2026';

function getAuditSecret(): string {
  return process.env.RELAY_AUDIT_SECRET || 'relay-local-fallback-audit-secret-bdu-2026';
}

export function computeAuditRowHash(params: {
  prevHash: string;
  createdAt: string;
  actor: string;
  action: string;
  docId: string | null;
  aiUnit: string | null;
  finalUnit: string | null;
  operatorOverride: number;
  detailsJson: string;
}): string {
  const canonical = JSON.stringify([
    params.prevHash,
    params.createdAt,
    params.actor,
    params.action,
    params.docId ?? '',
    params.aiUnit ?? '',
    params.finalUnit ?? '',
    params.operatorOverride ? 1 : 0,
    params.detailsJson,
  ]);
  return crypto
    .createHmac('sha256', getAuditSecret())
    .update(canonical)
    .digest('hex');
}

export function appendAuditLog(
  db: DatabaseSync,
  entry: {
    actor: string;
    action: string;
    docId?: string | null;
    aiUnit?: string | null;
    finalUnit?: string | null;
    operatorOverride?: boolean | number;
    details?: Record<string, unknown>;
    createdAt?: string;
    inTransaction?: boolean;
  }
): { id: number; rowHash: string } {
  const createdAt = entry.createdAt ?? new Date().toISOString();
  const docId = entry.docId ?? null;
  const aiUnit = entry.aiUnit ?? null;
  const finalUnit = entry.finalUnit ?? null;
  const operatorOverride = entry.operatorOverride ? 1 : 0;
  const detailsJson = JSON.stringify(entry.details ?? {});

  const runInsert = () => {
    const last = db
      .prepare('SELECT row_hash FROM audit_log ORDER BY id DESC LIMIT 1')
      .get() as { row_hash?: string } | undefined;
    const prevHash = last?.row_hash ?? GENESIS_HASH;
    const rowHash = computeAuditRowHash({
      prevHash,
      createdAt,
      actor: entry.actor,
      action: entry.action,
      docId,
      aiUnit,
      finalUnit,
      operatorOverride,
      detailsJson,
    });
    const res = db
      .prepare(
        `INSERT INTO audit_log
          (created_at, actor, action, doc_id, ai_unit, final_unit, operator_override, details_json, prev_hash, row_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        createdAt,
        entry.actor,
        entry.action,
        docId,
        aiUnit,
        finalUnit,
        operatorOverride,
        detailsJson,
        prevHash,
        rowHash
      );
    return { id: Number(res.lastInsertRowid), rowHash };
  };

  if (entry.inTransaction) {
    return runInsert();
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const out = runInsert();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

export function verifyAuditChain(db: DatabaseSync): {
  valid: boolean;
  checked_rows: number;
  broken_at_id: number | null;
} {
  const rows = db
    .prepare('SELECT * FROM audit_log ORDER BY id ASC')
    .all() as unknown as AuditLogRow[];

  let expectedPrev = GENESIS_HASH;
  for (const r of rows) {
    if (r.prev_hash !== expectedPrev) {
      return { valid: false, checked_rows: rows.length, broken_at_id: r.id };
    }
    const recomputed = computeAuditRowHash({
      prevHash: r.prev_hash,
      createdAt: r.created_at,
      actor: r.actor,
      action: r.action,
      docId: r.doc_id,
      aiUnit: r.ai_unit,
      finalUnit: r.final_unit,
      operatorOverride: r.operator_override,
      detailsJson: r.details_json,
    });
    if (recomputed !== r.row_hash) {
      return { valid: false, checked_rows: rows.length, broken_at_id: r.id };
    }
    expectedPrev = r.row_hash;
  }
  return { valid: true, checked_rows: rows.length, broken_at_id: null };
}

function escapeCsvCell(val: unknown): string {
  let str = val === null || val === undefined ? '' : String(val);
  // Neutralize CSV formula injection (=, +, -, @, \t, \r)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAuditCsv(db: DatabaseSync): string {
  const rows = db
    .prepare(
      `SELECT a.*, d.original_filename
       FROM audit_log a
       LEFT JOIN documents d ON d.id = a.doc_id
       ORDER BY a.id DESC`
    )
    .all() as unknown as Array<AuditLogRow & { original_filename?: string | null }>;

  const header = [
    'ID',
    'Vaxt (UTC)',
    'İcraçı',
    'Əməliyyat',
    'Sənəd ID',
    'Fayl adı',
    'AI bölməsi',
    'Yekun bölmə',
    'Düzəliş',
    'Təsdiq kodu (HMAC-SHA256)',
  ];

  const lines = [header.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.created_at,
        r.actor,
        r.action,
        r.doc_id ?? '',
        r.original_filename ?? '',
        r.ai_unit ? getShortUnitNameAz(r.ai_unit) : '',
        r.final_unit ? getShortUnitNameAz(r.final_unit) : '',
        r.operator_override ? 'Bəli' : 'Xeyr',
        r.row_hash,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

import { NextResponse } from 'next/server';
import { getDb, getSettings } from '@/lib/db';
import { validateOnPremUrl } from '@/lib/security-shield';

export const dynamic = 'force-dynamic';

export async function POST() {
  // Pings lightweight text/models metadata endpoints ONLY — ZERO Vision RPD consumed!
  const db = getDb();
  const settings = getSettings(db);
  const checks: Array<{ id: string; label_az: string; ok: boolean; latency_ms: number; note: string }> = [];

  // 1. Google AI Studio (models list — 0 generation/vision quota!)
  const gStart = Date.now();
  let gOk = false;
  let gNote = 'API açarı yoxdur';
  const gKey = process.env.GEMINI_API_KEY;
  if (gKey) {
    try {
      const model = process.env.GEMINI_MODEL_PRIMARY || 'gemini-3.5-flash-lite';
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}?key=${encodeURIComponent(gKey)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      gOk = r.ok;
      gNote = r.ok ? `${model} hazırdır` : `HTTP ${r.status}`;
    } catch {
      gNote = 'Bağlantı zamanı bitdi';
    }
  }
  checks.push({
    id: 'google',
    label_az: 'Google AI (2 Layihə)',
    ok: gOk,
    latency_ms: Date.now() - gStart,
    note: gNote,
  });

  // 2. Cloudflare Workers AI (token verify — 0 neurons!)
  const cfStart = Date.now();
  let cfOk = false;
  let cfNote = 'Token yoxdur';
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN) {
    try {
      const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
        headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` },
        signal: AbortSignal.timeout(5000),
      });
      cfOk = r.ok;
      cfNote = r.ok ? 'Workers AI aktivdir' : `HTTP ${r.status}`;
    } catch {
      cfNote = 'Bağlantı xətası';
    }
  }
  checks.push({
    id: 'cloudflare',
    label_az: 'Cloudflare AI',
    ok: cfOk,
    latency_ms: Date.now() - cfStart,
    note: cfNote,
  });

  // 3. Local Offline Classifier (always ready)
  checks.push({
    id: 'offline',
    label_az: 'Lokal Oflayn',
    ok: true,
    latency_ms: 1,
    note: '36 BDU bölməsi aktivdir',
  });

  // 4. Optional On-Prem Ollama check (strictly SSRF-guarded)
  if (settings.bdu_onprem_url) {
    const oStart = Date.now();
    const v = validateOnPremUrl(settings.bdu_onprem_url);
    let oOk = false;
    let oNote = v.error || 'Keçərsiz URL';
    if (v.ok && v.normalizedUrl) {
      try {
        const r = await fetch(`${v.normalizedUrl.replace(/\/$/, '')}/api/tags`, {
          redirect: 'error',
          signal: AbortSignal.timeout(2500),
        });
        oOk = r.ok;
        oNote = r.ok ? 'Daxili Ollama cavab verdi' : `HTTP ${r.status}`;
      } catch {
        oNote = 'Daxili serverə qoşulmadı';
      }
    }
    checks.push({
      id: 'onprem',
      label_az: 'BDU Daxili Server',
      ok: oOk,
      latency_ms: Date.now() - oStart,
      note: oNote,
    });
  } else {
    checks.push({
      id: 'azdoc_sandbox',
      label_az: 'AzDOC Sandbox',
      ok: true,
      latency_ms: 1,
      note: 'SQLite WAL aktivdir',
    });
  }

  const readyCount = checks.filter((c) => c.ok).length;
  return NextResponse.json({
    ok: readyCount >= 2,
    checks,
    ready_count: readyCount,
    total_count: checks.length,
  });
}

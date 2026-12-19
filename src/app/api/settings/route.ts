import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { getDb, getSettings, setSetting } from '@/lib/db';
import { validateOnPremUrl } from '@/lib/security-shield';

export const dynamic = 'force-dynamic';

const ALLOWED_KEYS = new Set([
  'auto_route_enabled',
  'auto_advance_enabled',
  'strict_onprem_scans',
  'shortcuts_enabled',
  'offline_simulation',
  'bdu_onprem_url',
  'azdoc_mode',
  'azdoc_live_url',
  'azdoc_live_key',
  'active_clerk_name',
  'active_clerk_role',
]);

export async function GET() {
  try {
    const db = getDb();
    const s = getSettings(db);
    const intakeKey = process.env.RELAY_INTAKE_KEY || '';
    const maskedIntakePrefix = intakeKey ? `${intakeKey.slice(0, 6)}••••` : 'rly_••••';

    return NextResponse.json({
      settings: {
        auto_route_enabled: s.auto_route_enabled === 'true',
        auto_advance_enabled: s.auto_advance_enabled !== 'false',
        strict_onprem_scans: s.strict_onprem_scans === 'true',
        shortcuts_enabled: s.shortcuts_enabled !== 'false',
        offline_simulation: s.offline_simulation === 'true',
        bdu_onprem_url: s.bdu_onprem_url || '',
        azdoc_mode: s.azdoc_mode === 'live' ? 'live' : 'sandbox',
        azdoc_live_url: s.azdoc_live_url || '',
        has_azdoc_live_key: Boolean(s.azdoc_live_key),
        active_clerk_name: s.active_clerk_name || 'N. Abuşov',
        active_clerk_role: s.active_clerk_role || 'Kargüzar · Ümumi Şöbə',
      },
      env_status: {
        google_configured: Boolean(process.env.GEMINI_API_KEY),
        google_project_count:
          (process.env.GEMINI_API_KEY ? 1 : 0) + (process.env.GEMINI_API_KEY_BACKUP ? 1 : 0),
        cloudflare_configured: Boolean(
          process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN
        ),
        offline_ready: true,
        intake_curl_preview: `curl -X POST http://localhost:3000/api/upload -H "X-Relay-Intake-Key: ${maskedIntakePrefix}" -F "file=@erize.pdf"`,
      },
    });
  } catch (err) {
    console.error('[GET /api/settings]', err);
    return NextResponse.json({ error: 'Ayarlar yüklənmədi' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const db = getDb();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    if (typeof body.bdu_onprem_url === 'string') {
      const check = validateOnPremUrl(body.bdu_onprem_url);
      if (!check.ok) {
        return NextResponse.json(
          { ok: false, error: check.error || 'Yalnız lokal/LAN IP ünvanlarına icazə verilir' },
          { status: 400 }
        );
      }
      body.bdu_onprem_url = check.normalizedUrl ?? '';
    }

    const updatedKeys: string[] = [];
    for (const [k, rawVal] of Object.entries(body)) {
      if (!ALLOWED_KEYS.has(k)) continue;
      // Write-only secret safety: never overwrite saved key with blank or masked dots!
      if (k === 'azdoc_live_key') {
        if (typeof rawVal !== 'string') continue;
        const trimmed = rawVal.trim();
        if (!trimmed || /^[•*]+$/.test(trimmed)) continue;
        setSetting(db, k, trimmed);
        updatedKeys.push(k);
        continue;
      }

      if (typeof rawVal === 'boolean') {
        setSetting(db, k, rawVal ? 'true' : 'false');
        updatedKeys.push(k);
      } else if (typeof rawVal === 'string') {
        setSetting(db, k, rawVal.trim());
        updatedKeys.push(k);
      }
    }

    if (updatedKeys.length > 0) {
      const s = getSettings(db);
      appendAuditLog(db, {
        actor: s.active_clerk_name || 'N. Abuşov',
        action: 'Sistem ayarları yeniləndi',
        details: { keys: updatedKeys.filter((k) => k !== 'azdoc_live_key') },
      });
    }

    return NextResponse.json({ ok: true, updated: updatedKeys });
  } catch (err) {
    console.error('[PATCH /api/settings]', err);
    return NextResponse.json({ ok: false, error: 'Ayarlar yadda saxlanılmadı' }, { status: 500 });
  }
}

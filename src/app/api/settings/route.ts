import { NextResponse, type NextRequest } from 'next/server';
import { appendAuditLog } from '@/lib/audit';
import { getDb, getSettings, setSetting } from '@/lib/db';
import { validateOnPremUrl } from '@/lib/security-shield';

export const dynamic = 'force-dynamic';

const ALLOWED_KEYS = new Set([
  'auto_route_enabled',
  'auto_route_min_confidence',
  'auto_route_require_signature',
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
        auto_route_enabled_at: s.auto_route_enabled_at || '',
        auto_route_min_confidence: Math.min(
          98,
          Math.max(70, Number(s.auto_route_min_confidence || '85') || 85)
        ),
        auto_route_require_signature: s.auto_route_require_signature === 'true',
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

    const prevSettings = getSettings(db);
    const prevMap = prevSettings as unknown as Record<string, string | undefined>;
    const prevAutoRoute = prevSettings.auto_route_enabled === 'true';

    const nextAzdocMode =
      typeof body.azdoc_mode === 'string'
        ? body.azdoc_mode.trim() === 'live'
          ? 'live'
          : 'sandbox'
        : prevSettings.azdoc_mode === 'live'
          ? 'live'
          : 'sandbox';
    const nextAzdocLiveUrl =
      typeof body.azdoc_live_url === 'string'
        ? body.azdoc_live_url.trim()
        : (prevSettings.azdoc_live_url || '').trim();
    if (nextAzdocMode === 'live') {
      if (!nextAzdocLiveUrl) {
        return NextResponse.json(
          { ok: false, error: 'AzDOC canlı rejimi üçün etibarlı URL (https://...) daxil edin' },
          { status: 400 }
        );
      }
      try {
        const parsedUrl = new URL(nextAzdocLiveUrl);
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          throw new Error('bad protocol');
        }
      } catch {
        return NextResponse.json(
          { ok: false, error: 'AzDOC canlı URL formatı yanlışdır (http:// və ya https:// tələb olunur)' },
          { status: 400 }
        );
      }
    }

    const updatedKeys: string[] = [];
    for (const [k, rawVal] of Object.entries(body)) {
      if (!ALLOWED_KEYS.has(k)) continue;
      // Write-only secret safety: never overwrite saved key with blank or masked dots!
      if (k === 'azdoc_live_key') {
        if (typeof rawVal !== 'string') continue;
        const trimmed = rawVal.trim();
        if (!trimmed || /^[•*]+$/.test(trimmed)) continue;
        if ((prevMap[k] || '') === trimmed) continue;
        setSetting(db, k, trimmed);
        updatedKeys.push(k);
        continue;
      }

      if (k === 'auto_route_min_confidence') {
        const parsed = Number(rawVal);
        if (Number.isFinite(parsed)) {
          const clamped = String(Math.min(98, Math.max(70, Math.round(parsed))));
          if ((prevMap[k] || '85') !== clamped) {
            setSetting(db, k, clamped);
            updatedKeys.push(k);
          }
        }
        continue;
      }

      if (k === 'auto_route_enabled' && typeof rawVal === 'boolean') {
        const nextStr = rawVal ? 'true' : 'false';
        if (prevAutoRoute !== rawVal) {
          setSetting(db, k, nextStr);
          // Record exact activation timestamp so Auto-Route ONLY applies to new docs arriving AFTER enabling!
          if (rawVal && (!prevAutoRoute || !prevSettings.auto_route_enabled_at)) {
            setSetting(db, 'auto_route_enabled_at', new Date().toISOString());
          } else if (!rawVal) {
            setSetting(db, 'auto_route_enabled_at', '');
          }
          updatedKeys.push(k);
        }
        continue;
      }

      if (typeof rawVal === 'boolean') {
        const nextStr = rawVal ? 'true' : 'false';
        const defaultBool = k === 'auto_advance_enabled' || k === 'shortcuts_enabled' ? 'true' : 'false';
        const prevStr = prevMap[k] ?? defaultBool;
        if (prevStr !== nextStr) {
          setSetting(db, k, nextStr);
          updatedKeys.push(k);
        }
      } else if (typeof rawVal === 'string') {
        const nextStr = rawVal.trim();
        const prevStr = prevMap[k] ?? '';
        if (prevStr !== nextStr) {
          setSetting(db, k, nextStr);
          updatedKeys.push(k);
        }
      }
    }

    const afterSettings = getSettings(db);
    if (updatedKeys.length > 0) {
      appendAuditLog(db, {
        actor: afterSettings.active_clerk_name || 'N. Abuşov',
        action: 'Sistem ayarları yeniləndi',
        details: { keys: updatedKeys.filter((k) => k !== 'azdoc_live_key') },
      });
    }

    return NextResponse.json({
      ok: true,
      updated: updatedKeys,
      auto_route_enabled_at: afterSettings.auto_route_enabled_at || '',
    });
  } catch (err) {
    console.error('[PATCH /api/settings]', err);
    return NextResponse.json({ ok: false, error: 'Ayarlar yadda saxlanılmadı' }, { status: 500 });
  }
}

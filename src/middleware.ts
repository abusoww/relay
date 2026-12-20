import { NextResponse, type NextRequest } from 'next/server';

// Safe Dual-Boundary Security Guard for Relay (BDU · AzDOC):
// 1. Localhost (http://localhost:3000) -> full operator console, zero friction.
// 2. External traffic (Cloudflare Tunnel relay.abusov.com or LAN IP):
//    - ALWAYS 403 Forbidden: /api/dev/* (wipe/reset NEVER reachable externally!) and GET /api/inbound-email
//    - ALWAYS Public (no password): /scan, /api/scan-upload, POST /api/inbound-email (protected by X-Relay-Intake-Key), static assets
//    - Full Console & APIs: protected by HTTP Basic Auth (RELAY_PUBLIC_USER + RELAY_PUBLIC_PASS in .env.local).
//      Fails CLOSED (403) if RELAY_PUBLIC_PASS is not configured.
const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function timingSafeStringEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function checkBasicAuth(authHeader: string | null, expectedUser: string, expectedPass: string): boolean {
  if (!authHeader || !authHeader.startsWith('Basic ')) return false;
  try {
    const decoded = atob(authHeader.slice(6).trim());
    const colon = decoded.indexOf(':');
    if (colon === -1) return false;
    const user = decoded.slice(0, colon);
    const pass = decoded.slice(colon + 1);
    return timingSafeStringEqual(user, expectedUser) && timingSafeStringEqual(pass, expectedPass);
  } catch {
    return false;
  }
}

export function middleware(request: NextRequest) {
  const fromTunnel = Boolean(request.headers.get('cf-connecting-ip'));
  const host = (request.headers.get('host') || '').trim();
  const fromNonLoopbackHost = Boolean(host) && !LOOPBACK_HOST_RE.test(host);

  // Local workstation (localhost / 127.0.0.1 / [::1]) passes straight through
  if (!fromTunnel && !fromNonLoopbackHost) {
    return NextResponse.next();
  }

  const { pathname } = request.nextUrl;

  // Hard block destructive dev endpoints & non-POST inbound-email from ANY external source (even with auth!)
  if (
    pathname.startsWith('/api/dev/') ||
    (pathname === '/api/inbound-email' && request.method !== 'POST')
  ) {
    return new NextResponse(
      JSON.stringify({ error: 'Forbidden (403) — Destructive dev endpoints are permanently blocked externally.' }),
      {
        status: 403,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }
    );
  }

  // Always allow public mobile scanner, Cloudflare Email Worker webhook (key-gated), and static assets
  const isAlwaysPublic =
    pathname === '/scan' ||
    pathname === '/api/scan-upload' ||
    (pathname === '/api/inbound-email' && request.method === 'POST') ||
    pathname.startsWith('/_next/static') ||
    pathname === '/pdf.worker.min.mjs' ||
    pathname === '/icon.svg' ||
    pathname === '/favicon.ico';

  if (isAlwaysPublic) {
    return NextResponse.next();
  }

  // Protect full console & APIs over external URL with HTTP Basic Auth
  const publicPass = (process.env.RELAY_PUBLIC_PASS || '').trim();
  const publicUser = (process.env.RELAY_PUBLIC_USER || 'bdu').trim();

  if (!publicPass) {
    return new NextResponse(
      JSON.stringify({
        error:
          'Forbidden (403) — External console access is locked (RELAY_PUBLIC_PASS not set). Only /scan is public.',
      }),
      {
        status: 403,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }
    );
  }

  if (checkBasicAuth(request.headers.get('authorization'), publicUser, publicPass)) {
    return NextResponse.next();
  }

  return new NextResponse('Authentication required — Relay (BDU · AzDOC)', {
    status: 401,
    headers: {
      'www-authenticate': 'Basic realm="Relay BDU Console", charset="UTF-8"',
      'content-type': 'text/plain; charset=utf-8',
    },
  });
}

export const config = {
  matcher: ['/((?!_next/image).*)'],
};

import { NextResponse, type NextRequest } from 'next/server';

// Dual-Boundary /scan-Only 403 Isolation Guard:
// Restricts BOTH public Cloudflare Tunnel traffic (cf-connecting-ip) AND non-loopback LAN Wi-Fi
// access (Host != localhost / 127.0.0.1 / [::1]) strictly to /scan and /api/scan-upload.
const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function middleware(request: NextRequest) {
  const fromTunnel = Boolean(request.headers.get('cf-connecting-ip'));
  const host = (request.headers.get('host') || '').trim();
  const fromNonLoopbackHost = Boolean(host) && !LOOPBACK_HOST_RE.test(host);

  if (!fromTunnel && !fromNonLoopbackHost) {
    return NextResponse.next();
  }

  const { pathname } = request.nextUrl;
  const isAllowed =
    pathname === '/scan' ||
    pathname === '/api/scan-upload' ||
    pathname.startsWith('/_next/static') ||
    pathname === '/icon.svg' ||
    pathname === '/favicon.ico';

  if (isAllowed) return NextResponse.next();

  return new NextResponse(
    JSON.stringify({
      error:
        'Forbidden (403) — Relay operator console is restricted to local BDU workstation (localhost). Only /scan is reachable externally.',
    }),
    {
      status: 403,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    }
  );
}

export const config = {
  matcher: ['/((?!_next/image).*)'],
};

import { NextResponse, type NextRequest } from 'next/server';

// 4-Line Public Cloudflare Tunnel Isolation Guard:
// Public internet (cf-connecting-ip present) may ONLY access /scan, /api/scan-upload, and static assets.
export function middleware(request: NextRequest) {
  const isFromPublicTunnel = Boolean(request.headers.get('cf-connecting-ip'));
  if (!isFromPublicTunnel) return NextResponse.next();

  const { pathname } = request.nextUrl;
  const isAllowed =
    pathname === '/scan' ||
    pathname === '/api/scan-upload' ||
    pathname.startsWith('/_next/static') ||
    pathname === '/favicon.ico';

  if (isAllowed) return NextResponse.next();

  return new NextResponse(
    JSON.stringify({
      error: 'Forbidden (403) — Relay operator console is restricted to local BDU network.',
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

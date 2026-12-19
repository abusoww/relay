import crypto from 'node:crypto';
import os from 'node:os';
import { NextResponse, type NextRequest } from 'next/server';
import QRCode from 'qrcode';
import { getDb, getSettings, setSetting } from '@/lib/db';
import { createScanToken } from '@/lib/security-shield';

export const dynamic = 'force-dynamic';

function detectLanIpv4(): string | null {
  const ifaces = os.networkInterfaces();
  const candidates: string[] = [];
  for (const entries of Object.values(ifaces)) {
    for (const info of entries ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (
        info.address.startsWith('192.168.') ||
        info.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)
      ) {
        candidates.push(info.address);
      }
    }
  }
  return candidates[0] ?? null;
}

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    const rotate = request.nextUrl.searchParams.get('rotate') === '1';
    const settings = getSettings(db);
    let nonce = settings.scan_qr_nonce;
    if (!nonce || rotate) {
      nonce = crypto.randomBytes(8).toString('hex');
      setSetting(db, 'scan_qr_nonce', nonce);
    }

    const { token, expiresAtIso } = createScanToken(nonce, 15 * 60 * 1000);
    const publicBase = (process.env.RELAY_PUBLIC_SCAN_URL || 'https://relay.abusov.com').replace(
      /\/$/,
      ''
    );
    const scanUrl = `${publicBase}/scan?t=${encodeURIComponent(token)}`;
    const localScanUrl = `/scan?t=${encodeURIComponent(token)}`;
    const qrDataUrl = await QRCode.toDataURL(scanUrl, {
      margin: 1,
      width: 220,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    const lanIp = detectLanIpv4();
    const port = process.env.PORT || '3000';
    const lanHostLabel = lanIp ? `${lanIp}:${port}/scan` : null;
    const lanScanUrl = lanIp ? `http://${lanIp}:${port}/scan?t=${encodeURIComponent(token)}` : null;
    const lanQrDataUrl = lanScanUrl
      ? await QRCode.toDataURL(lanScanUrl, {
          margin: 1,
          width: 220,
          color: { dark: '#0F172A', light: '#FFFFFF' },
        })
      : null;

    return NextResponse.json({
      token,
      scan_url: scanUrl,
      local_scan_url: localScanUrl,
      expires_at: expiresAtIso,
      qr_data_url: qrDataUrl,
      lan_scan_url: lanScanUrl,
      lan_host_label: lanHostLabel,
      lan_qr_data_url: lanQrDataUrl,
    });
  } catch (err) {
    console.error('[GET /api/scan-token]', err);
    return NextResponse.json({ error: 'QR token yaradıla bilmədi' }, { status: 500 });
  }
}

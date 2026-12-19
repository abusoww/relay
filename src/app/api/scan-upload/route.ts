import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb, getSettings } from '@/lib/db';
import { processAndStoreDocument } from '@/lib/pipeline';
import { checkScanRateLimit, verifyScanToken } from '@/lib/security-shield';
import { getShortUnitNameAz, getSlaMeta } from '@/lib/taxonomy';

export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 15 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const db = getDb();
    const settings = getSettings(db);

    const formData = await request.formData();
    const token =
      (formData.get('token') as string | null) ||
      request.nextUrl.searchParams.get('t') ||
      request.headers.get('x-scan-token');

    const check = verifyScanToken(token, settings.scan_qr_nonce);
    if (!check.valid) {
      return NextResponse.json(
        {
          ok: false,
          error: 'QR kodun müddəti bitib və ya etibarsızdır. Kargüzar ekranından yeni QR skan edin.',
        },
        { status: 401 }
      );
    }

    const cfIp = request.headers.get('cf-connecting-ip')?.trim();
    const tokenKeyHash = crypto
      .createHash('sha256')
      .update(token || '')
      .digest('hex')
      .slice(0, 16);
    const rateKey = cfIp ? `cf:${cfIp}` : `tok:${tokenKeyHash}`;

    const rl = checkScanRateLimit(rateKey);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Çox sayda sorğu göndərildi (maks. 5 skan / 10 dəqiqə). Bir qədər sonra yenidən cəhd edin.',
        },
        { status: 429 }
      );
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'Skan faylı seçilməyib' }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'Faylın ölçüsü 15 MB limitindən böyükdür' },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const doc = await processAndStoreDocument({
      db,
      buffer,
      originalFilename: file.name || 'mobil_skan.jpg',
      mimeType: file.type || undefined,
      sourceChannel: 'mobile_scan',
    });

    const slaMeta = getSlaMeta(doc.sla_tier);
    let statusAz = 'Gələnlərə düşdü';
    if (doc.folder === 'quarantine') statusAz = 'Karantinə yönləndirildi';
    else if (doc.folder === 'spam') statusAz = 'Aidiyyətsiz (Spam)';
    else if (doc.folder === 'sent') statusAz = 'Avto-yönləndirildi';
    else if (doc.status === 'needs_manual_review') statusAz = 'Əl ilə yoxlama gözləyir';

    let sigHintAz = 'İmzasız';
    if (doc.signature_status === 'handwritten_detected') sigHintAz = 'Əlyazma imza';
    else if (doc.signature_status === 'sima_valid') sigHintAz = 'SİMA imzalı';
    else if (doc.signature_status === 'asan_valid') sigHintAz = 'ASAN imzalı';
    else if (doc.signature_status === 'digital_valid') sigHintAz = 'Rəqəmsal imza';
    else if (doc.signature_status === 'sig_tampered_or_partial') sigHintAz = 'İmza pozulub';

    // ZERO PII returned to mobile scanner!
    return NextResponse.json({
      ok: true,
      doc_id: doc.id,
      status: doc.status,
      status_az: statusAz,
      detected_unit_az: getShortUnitNameAz(doc.final_unit_id),
      sla_label_az: `${slaMeta.working_days <= 1 ? '24 saat' : `${slaMeta.working_days} iş günü`}`,
      signature_hint_az: sigHintAz,
      folder: doc.folder,
    });
  } catch (err) {
    console.error('[POST /api/scan-upload]', err);
    const msg = err instanceof Error ? err.message : 'Skan qəbul edilə bilmədi';
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}

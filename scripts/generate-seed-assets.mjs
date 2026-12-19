import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const SEED_DIR = path.join(process.cwd(), 'data', 'seed_assets');
const ORG_DIR = '/home/klass/bdu_hackhatone/organizer_data';
const FONT_PATH = '/usr/share/fonts/TTF/DejaVuSans.ttf';
const FONT_BOLD_PATH = '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf';

fs.mkdirSync(SEED_DIR, { recursive: true });

// Remove legacy synthetic ImageMagick paper rectangles
for (const oldFake of ['skan_01.jpg', 'skan_04.jpg', 'skan_09.jpg']) {
  const fp = path.join(SEED_DIR, oldFake);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
}

function wrapLines(text, maxChars = 68) {
  const out = [];
  for (const para of text.split('\n')) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) {
        if (line) out.push(line.trim());
        line = w;
      } else {
        line = (line + ' ' + w).trim();
      }
    }
    if (line) out.push(line.trim());
  }
  return out;
}

async function createAzPdf(outPath, title, bodyText, opts = {}) {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const regularFont = await pdfDoc.embedFont(fs.readFileSync(FONT_PATH));
  const boldFont = await pdfDoc.embedFont(
    fs.readFileSync(fs.existsSync(FONT_BOLD_PATH) ? FONT_BOLD_PATH : FONT_PATH)
  );
  const page = pdfDoc.addPage([595.28, 841.89]);

  if (opts.bannerColor) {
    const [r, g, b] = opts.bannerColor;
    page.drawRectangle({ x: 0, y: 730, width: 595.28, height: 111.89, color: rgb(r, g, b) });
    page.drawText(title, {
      x: 48,
      y: 785,
      size: 20,
      font: boldFont,
      color: rgb(1, 1, 1),
    });
    if (opts.subtitle) {
      page.drawText(opts.subtitle, {
        x: 48,
        y: 755,
        size: 11,
        font: regularFont,
        color: rgb(0.95, 0.96, 1),
      });
    }
    let y = 690;
    for (const line of wrapLines(bodyText, 66)) {
      if (line === '') {
        y -= 14;
        continue;
      }
      page.drawText(line, { x: 48, y, size: 12, font: regularFont, color: rgb(0.15, 0.17, 0.22) });
      y -= 20;
    }
  } else {
    let y = 780;
    page.drawText(title, {
      x: 60,
      y,
      size: 14,
      font: boldFont,
      color: rgb(0.08, 0.1, 0.14),
    });
    y -= 32;
    for (const line of wrapLines(bodyText, 72)) {
      if (line === '') {
        y -= 12;
        continue;
      }
      page.drawText(line, {
        x: 60,
        y,
        size: 11,
        font: regularFont,
        color: rgb(0.12, 0.14, 0.18),
      });
      y -= 18;
    }
  }
  fs.writeFileSync(outPath, await pdfDoc.save());
}

function signPdfWithCa(inPdf, outPdf, cn, org, nick) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_sig_'));
  try {
    const nssDir = path.join(tmp, 'nss');
    fs.mkdirSync(nssDir);
    const pwFile = path.join(tmp, 'pw.txt');
    fs.writeFileSync(pwFile, 'testpass123\n');

    execFileSync('/usr/bin/certutil', ['-N', '-d', `sql:${nssDir}`, '-f', pwFile], { stdio: 'pipe' });
    execFileSync(
      '/usr/bin/openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        path.join(tmp, 'k.pem'),
        '-out',
        path.join(tmp, 'c.pem'),
        '-days',
        '30',
        '-utf8',
        '-subj',
        `/CN=${cn}/O=${org}/C=AZ`,
        '-addext',
        'keyUsage=critical,digitalSignature,nonRepudiation',
        '-addext',
        'extendedKeyUsage=emailProtection,codeSigning',
      ],
      { stdio: 'pipe' }
    );
    execFileSync(
      '/usr/bin/openssl',
      [
        'pkcs12',
        '-export',
        '-out',
        path.join(tmp, 's.p12'),
        '-inkey',
        path.join(tmp, 'k.pem'),
        '-in',
        path.join(tmp, 'c.pem'),
        '-name',
        nick,
        '-passout',
        'pass:testpass123',
      ],
      { stdio: 'pipe' }
    );
    execFileSync(
      '/usr/bin/pk12util',
      ['-i', path.join(tmp, 's.p12'), '-d', `sql:${nssDir}`, '-k', pwFile, '-W', 'testpass123'],
      { stdio: 'pipe' }
    );
    execFileSync(
      '/usr/bin/pdfsig',
      [
        '-nssdir',
        `sql:${nssDir}`,
        '-nss-pwd',
        'testpass123',
        '-nick',
        nick,
        '-add-signature',
        '-etsi-cades-b',
        inPdf,
        outPdf,
      ],
      { stdio: 'pipe' }
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function extractRealDocxScan(docxRelPath, entryName, outJpgPath) {
  const fullDocx = path.join(ORG_DIR, docxRelPath);
  if (!fs.existsSync(fullDocx)) {
    return false;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_realscan_'));
  try {
    execFileSync('/usr/bin/unzip', ['-j', '-o', '-qq', fullDocx, entryName, '-d', tmp], {
      stdio: 'pipe',
    });
    const extracted = path.join(tmp, path.basename(entryName));
    execFileSync(
      '/usr/bin/magick',
      [extracted, '-auto-orient', '-strip', '-resize', '1600x1600>', '-quality', '86', outJpgPath],
      { stdio: 'pipe' }
    );
    return true;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function renderPdfPage1ToJpg(pdfPath, outJpgPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_pdfimg_'));
  try {
    const prefix = path.join(tmp, 'pg');
    execFileSync('/usr/bin/pdftoppm', ['-png', '-r', '140', '-f', '1', '-l', '1', pdfPath, prefix], {
      stdio: 'pipe',
    });
    const pngs = fs.readdirSync(tmp).filter((f) => f.endsWith('.png')).sort();
    if (pngs.length === 0) return false;
    execFileSync(
      '/usr/bin/magick',
      [path.join(tmp, pngs[0]), '-strip', '-quality', '88', outJpgPath],
      { stdio: 'pipe' }
    );
    return true;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  console.log('Generating real BDU seed assets & forensic fraud samples into:', SEED_DIR);

  // 1. Flagship valid SİMA signed PDF (erize_1812.pdf)
  const tmp01 = path.join(os.tmpdir(), 'seed_erize_1812.pdf');
  await createAzPdf(
    tmp01,
    'ƏRİZƏ',
    `Bakı Dövlət Universitetinin Rektorluğuna.

Fizika fakültəsi, qrup FZ-304 tələbəsi Əliyev Murad Rəşad oğlu (FİN: 7AB49KQ, Tel: +994 50 555 12 34) tərəfindən.

15.12.2026 tarixli Kvant mexanikası imtahan nəticəsinə apellyasiya qaydasında yenidən baxılmasını və imtahan işimin komissiya tərəfindən yenidən qiymətləndirilməsini xahiş edirəm.

İmza: Əliyev M.R.
Tarix: 15.12.2026`
  );
  signPdfWithCa(tmp01, path.join(SEED_DIR, 'erize_1812.pdf'), 'SIMA Test CA', 'AzInTelecom Test', 'sima-test');
  fs.unlinkSync(tmp01);

  // 2. Chemistry lab valid SİMA signed PDF (mektub_310.pdf)
  const tmp02 = path.join(os.tmpdir(), 'seed_mektub_310.pdf');
  await createAzPdf(
    tmp02,
    'XİDMƏTİ MƏKTUB',
    `Bakı Dövlət Universitetinin Rektorluğuna.

Kimya fakültəsinin üzvi kimya laboratoriyası üçün zəruri reaktivlərin və spektrometr avadanlıqlarının təmin edilməsi barədə müraciət edirik.

İmza: Kimya fakültəsinin dekanlığı (SİMA elektron imza)
Tarix: 17.12.2026`
  );
  signPdfWithCa(tmp02, path.join(SEED_DIR, 'mektub_310.pdf'), 'SIMA Test CA', 'AzInTelecom Test', 'sima-test');
  fs.unlinkSync(tmp02);

  // 3. Unsigned M.7.13 ethics complaint PDF (muraciet_1811.pdf)
  await createAzPdf(
    path.join(SEED_DIR, 'muraciet_1811.pdf'),
    'MƏXFİ ŞİKAYƏT ƏRİZƏSİ',
    `Bakı Dövlət Universitetinin Rektoruna.

Fizika fakültəsində keçirilən semestr imtahanı zamanı müəyyən vəzifəli şəxs tərəfindən qiymət qarşılığında qeyri-qanuni tələb və korrupsiya/etik pozuntu halı barədə məlumat verirəm. Şikayətin məxfi qaydada, adı çəkilən fakültəyə göndərilmədən birbaşa Rektorluq səviyyəsində araşdırılmasını xahiş edirəm.

Tarix: 18.12.2026`
  );

  // 4. REAL Anonymized 300-DPI BDU Scanned Pages from organizer_data (ZERO fake computer-drawn scans!)
  const realScans = [
    ['Vətəndaş/Vətəndaş/34/Diplom4.docx', 'word/media/image1.jpg', 'diplom_skan_34.jpg'],
    ['76-165-ƏRİZƏLƏR/ərizə-qnv-95/Nəsibov İlyas Namaz oğlu.docx', 'word/media/image1.png', 'mezuniyyet_skan_95.jpg'],
    ['Vətəndaş/Vətəndaş/44/Arayış8.docx', 'word/media/image1.png', 'arayis_skan_44.jpg'],
  ];
  for (const [rel, entry, outName] of realScans) {
    const outPath = path.join(SEED_DIR, outName);
    const ok = extractRealDocxScan(rel, entry, outPath);
    if (!ok) {
      // Portable fallback only if organizer_data is missing on another machine
      const fbPdf = path.join(os.tmpdir(), `${outName}.pdf`);
      await createAzPdf(fbPdf, 'SKAN SƏNƏD', `Bakı Dövlət Universiteti — ${outName}`);
      renderPdfPage1ToJpg(fbPdf, outPath);
      fs.unlinkSync(fbPdf);
    }
    console.log(`  Real scan asset ready: ${outName} (from_organizer=${ok})`);
  }

  // 5. Real visual Spam promotional catalog PDF + JPEG flyer (for Spam / Kənar original viewer!)
  const spamPdfPath = path.join(SEED_DIR, 'ofis_mebel_kataloq.pdf');
  await createAzPdf(
    spamPdfPath,
    'OFİS MEBELİ — 40% ENDİRİM KAMPANİYASI',
    `BÜTÜN KORPORATİV SİFARİŞLƏRƏ XÜSUSİ TƏKLİF!

• Erqonomik direktor kresloları — 249 AZN-dən başlayan qiymətlərlə
• Müasir iş masaları və iclas otağı dəstləri — Pulsuz çatdırılma
• Printer katricləri və ofis kağızı topdan satışı

Kampaniya dekabr ayının sonunadək etibarlıdır.
Əlaqə: sales@ofis-mebel-promo.example | +994 12 555 00 99
Qeyd: Bu kommersiya reklamı BDU sənəd dövriyyəsinə aid deyil.`,
    { bannerColor: [0.85, 0.25, 0.18], subtitle: 'Ticarət Təklifi · Kommersiya Reklamı · Bakı 2026' }
  );
  renderPdfPage1ToJpg(spamPdfPath, path.join(SEED_DIR, 'ofis_mebel_flyer.jpg'));

  // 6. FRAUD #1 — REAL Post-Signature Tampered SİMA PDF (saxta_imza_419.pdf)
  const tmpFraud1 = path.join(os.tmpdir(), 'raw_fraud1.pdf');
  const signedFraud1 = path.join(os.tmpdir(), 'signed_fraud1.pdf');
  await createAzPdf(
    tmpFraud1,
    'QİYMƏT CƏDVƏLİNDƏ DÜZƏLİŞ BARƏDƏ TƏQDİMAT',
    `Bakı Dövlət Universitetinin Tədrisin təşkili Mərkəzinə.

Tələbənin imtahan qiymətinin 61 baldan 95 bala dəyişdirilməsi və akademik transkriptin yenidən verilməsi barədə sənəd.

İmza: SİMA elektron imza (TƏSTİQ SONRASI DƏYİŞDİRİLİB)
Tarix: 19.12.2026`
  );
  signPdfWithCa(tmpFraud1, signedFraud1, 'SIMA Test CA', 'AzInTelecom Test', 'sima-fraud-test');
  // Tamper the signed PDF AFTER signing by appending an incremental comment & altering stream padding outside ByteRange!
  const signedBuf = fs.readFileSync(signedFraud1);
  const tamperedBuf = Buffer.concat([
    signedBuf,
    Buffer.from('\n% POST-SIGNATURE UNAUTHORIZED MODIFICATION: GRADE ALTERED 61 -> 95\n', 'utf8'),
  ]);
  fs.writeFileSync(path.join(SEED_DIR, 'saxta_imza_419.pdf'), tamperedBuf);
  fs.unlinkSync(tmpFraud1);
  fs.unlinkSync(signedFraud1);

  // 7. FRAUD #2 — Spoofed Official Ministry EML (nazirlik_saxta_71.eml)
  const spoofEml = [
    'From: "Elm və Təhsil Nazirliyi" <resmi@edu-gov-az.org>',
    'Return-Path: <bounce@promo-relay.net>',
    'Reply-To: <operator@edu-gov-az.org>',
    'To: info@bsu.edu.az',
    'Subject: TECILI: Telebe FIN ve qiymet bazasinin gonderilmesi',
    'Date: Sat, 19 Dec 2026 09:50:00 +0400',
    'Content-Type: text/plain; charset="utf-8"',
    '',
    'Hörmətli BDU rəhbərliyi,',
    '',
    'Elm və Təhsil Nazirliyi adından təcili olaraq bütün tələbələrin FİN kodları və imtahan nəticələrinin bu e-poçt ünvanına (operator@edu-gov-az.org) göndərilməsi tələb olunur.',
  ].join('\r\n');
  fs.writeFileSync(path.join(SEED_DIR, 'nazirlik_saxta_71.eml'), spoofEml, 'utf8');

  // 8. FRAUD #3 — FIN / Identity Mismatch PDF (saxta_fin_502.pdf)
  await createAzPdf(
    path.join(SEED_DIR, 'saxta_fin_502.pdf'),
    'ƏRİZƏ — TƏQAÜD KARTININ DƏYİŞDİRİLMƏSİ',
    `Bakı Dövlət Universitetinin Maliyyə Təminat Departamentinə.

Fizika fakültəsi tələbəsi Qasımov Tural Əli oğlu (FİN: 7AB49KQ, Tel: +994 55 888 77 66) tərəfindən.

Təqaüd ödənişlərimin yeni bank kartı hesabına yönləndirilməsini xahiş edirəm.

İmza: Qasımov T.Ə.
Tarix: 19.12.2026`
  );

  // Verify pdfsig genuinely detects tampering on saxta_imza_419.pdf!
  const sigOut = execFileSync('/usr/bin/pdfsig', ['-nocert', path.join(SEED_DIR, 'saxta_imza_419.pdf')], {
    encoding: 'utf8',
  });
  const totalSigned = sigOut.includes('Total document signed');
  console.log(`  Fraud #1 pdfsig check: Total document signed = ${totalSigned} (MUST be false!)`);
  if (totalSigned) {
    throw new Error('Expected tampered PDF to NOT report Total document signed!');
  }

  console.log('All real seed assets ready:', fs.readdirSync(SEED_DIR).sort());
}

main().catch((err) => {
  console.error('Seed asset generation failed:', err);
  process.exit(1);
});

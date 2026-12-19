import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const SEED_DIR = path.join(APP_ROOT, 'data', 'seed_assets');
const FONT_PATH = '/usr/share/fonts/TTF/DejaVuSans.ttf';
const EXEC_TIMEOUT_MS = 10000;
const EXEC_MAX_BUFFER = 5 * 1024 * 1024;

function runExecFile(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: EXEC_TIMEOUT_MS,
        maxBuffer: EXEC_MAX_BUFFER,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = `${bin} failed (${err.code ?? 'err'}): ${stderr || stdout || err.message}`;
          reject(new Error(msg));
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

async function buildPdfBuffer({ fontBytes, title, headerLines, bodyLines, footerLines }) {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const font = await pdfDoc.embedFont(fontBytes);

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  const dark = rgb(0.11, 0.13, 0.17);
  const muted = rgb(0.35, 0.39, 0.45);
  const accent = rgb(0.09, 0.32, 0.65);

  let y = 780;

  page.drawText('BAKI DÖVLƏT UNİVERSİTETİ', {
    x: 60,
    y,
    size: 13,
    font,
    color: accent,
  });
  y -= 18;
  page.drawText('Elektron Sənəd Dövriyyəsi Nümunəsi', {
    x: 60,
    y,
    size: 9.5,
    font,
    color: muted,
  });

  y -= 28;
  for (const line of headerLines) {
    page.drawText(line, {
      x: 310,
      y,
      size: 11,
      font,
      color: dark,
    });
    y -= 16;
  }

  y -= 28;
  page.drawText(title, {
    x: 240,
    y,
    size: 15,
    font,
    color: dark,
  });

  y -= 34;
  for (const line of bodyLines) {
    if (line === '') {
      y -= 12;
      continue;
    }
    page.drawText(line, {
      x: 60,
      y,
      size: 11,
      font,
      color: dark,
    });
    y -= 19;
  }

  y -= 26;
  for (const line of footerLines) {
    page.drawText(line, {
      x: 60,
      y,
      size: 10.5,
      font,
      color: muted,
    });
    y -= 17;
  }

  const bytes = await pdfDoc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

async function setupNssTestSigner(tmpDir) {
  const keyPath = path.join(tmpDir, 'sima-test.key.pem');
  const certPath = path.join(tmpDir, 'sima-test.cert.pem');
  const p12Path = path.join(tmpDir, 'sima-test.p12');
  const passFile = path.join(tmpDir, 'nss-pass.txt');
  const nssDir = path.join(tmpDir, 'nssdb');

  await fs.mkdir(nssDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(passFile, 'testpass123\n', { mode: 0o600 });

  await runExecFile('/usr/bin/openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    keyPath,
    '-out',
    certPath,
    '-days',
    '365',
    '-subj',
    '/CN=SIMA Test CA/O=AzInTelecom Test/C=AZ',
    '-addext',
    'keyUsage=critical,digitalSignature,nonRepudiation,keyCertSign',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
  ]);

  await runExecFile('/usr/bin/openssl', [
    'pkcs12',
    '-export',
    '-out',
    p12Path,
    '-inkey',
    keyPath,
    '-in',
    certPath,
    '-name',
    'sima-test',
    '-passout',
    'pass:testpass123',
  ]);

  await runExecFile('/usr/bin/certutil', ['-N', '-d', `sql:${nssDir}`, '-f', passFile]);
  await runExecFile('/usr/bin/pk12util', [
    '-i',
    p12Path,
    '-d',
    `sql:${nssDir}`,
    '-k',
    passFile,
    '-w',
    passFile,
  ]);
  await runExecFile('/usr/bin/certutil', [
    '-M',
    '-n',
    'sima-test',
    '-t',
    'CTu,Cu,Cu',
    '-d',
    `sql:${nssDir}`,
    '-f',
    passFile,
  ]);

  return nssDir;
}

async function signPdfWithPdfsig({ nssDir, rawPdfBuffer, tmpDir, outPath, etsiCadesB, reason }) {
  const baseName = path.basename(outPath, '.pdf');
  const rawPath = path.join(tmpDir, `${baseName}_raw.pdf`);
  const signedTmpPath = path.join(tmpDir, `${baseName}_signed.pdf`);

  await fs.writeFile(rawPath, rawPdfBuffer);

  const args = [
    '-nssdir',
    `sql:${nssDir}`,
    '-nss-pwd',
    'testpass123',
    '-nick',
    'sima-test',
    '-add-signature',
  ];
  if (etsiCadesB) {
    args.push('-etsi-cades-b');
  }
  if (reason) {
    args.push('-reason', reason);
  }
  args.push(rawPath, signedTmpPath);

  await runExecFile('/usr/bin/pdfsig', args);
  await fs.copyFile(signedTmpPath, outPath);
}

async function generateScanImage({
  outPath,
  headerRight,
  title,
  bodyParagraph,
  dateLine,
  withHandwrittenSignature,
  tiltDeg,
}) {
  const args = [
    '-size',
    '1000x1400',
    'xc:#DAD3C7',
    // Subtle paper drop shadow
    '-fill',
    '#B8B0A2',
    '-draw',
    'roundrectangle 108,108 912,1312 6,6',
    // Crisp white paper sheet
    '-fill',
    '#FCFBF8',
    '-stroke',
    '#E6E1D6',
    '-strokewidth',
    '2',
    '-draw',
    'roundrectangle 96,96 900,1300 4,4',
    '-stroke',
    'none',
    '-font',
    FONT_PATH,
    // Header right
    '-fill',
    '#272B33',
    '-pointsize',
    '24',
    '-annotate',
    '+480+195',
    headerRight,
    // Document title
    '-gravity',
    'North',
    '-fill',
    '#1D222B',
    '-pointsize',
    '30',
    '-annotate',
    '+0+300',
    title,
    // Main paragraph
    '-gravity',
    'NorthWest',
    '-fill',
    '#22262E',
    '-pointsize',
    '24',
    '-interline-spacing',
    '14',
    '-annotate',
    '+165+390',
    bodyParagraph,
    // Footer date
    '-interline-spacing',
    '0',
    '-fill',
    '#343A46',
    '-pointsize',
    '22',
    '-annotate',
    '+165+1150',
    dateLine,
  ];

  if (withHandwrittenSignature) {
    args.push(
      '-annotate',
      '+530+1150',
      'İmza:',
      '-fill',
      'none',
      '-stroke',
      '#1D4ED8',
      '-strokewidth',
      '5',
      '-draw',
      "path 'M 615,1148 C 630,1115 650,1162 670,1135 C 685,1115 702,1158 725,1132 C 745,1118 760,1152 795,1136'"
    );
  } else {
    args.push('-annotate', '+530+1150', 'İmza: ______________');
  }

  if (tiltDeg !== 0) {
    args.push(
      '-background',
      '#DAD3C7',
      '-rotate',
      String(tiltDeg),
      '-gravity',
      'Center',
      '-extent',
      '1000x1400'
    );
  }

  args.push('-strip', '-quality', '88', outPath);
  await runExecFile('/usr/bin/magick', args);
}

async function main() {
  await fs.mkdir(SEED_DIR, { recursive: true });
  const fontBytes = await fs.readFile(FONT_PATH);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-seed-'));
  await fs.chmod(tmpDir, 0o700);

  try {
    const nssDir = await setupNssTestSigner(tmpDir);

    // 1. erize_1812.pdf — ETSI CAdES-B signed by SIMA Test CA
    const erizeRaw = await buildPdfBuffer({
      fontBytes,
      title: 'Ə R İ Z Ə',
      headerLines: [
        'Bakı Dövlət Universitetinin',
        'Rektorluğuna',
      ],
      bodyLines: [
        'Fizika fakültəsi, qrup FZ-304 tələbəsi Əliyev Murad Rəşad oğlu',
        '(FİN: 7AB49KQ, Tel: +994 50 555 12 34) tərəfindən.',
        '',
        '15.12.2026 tarixli Kvant mexanikası imtahan nəticəsinə apellyasiya',
        'qaydasında yenidən baxılmasını və yazı işimin təkrar qiymətləndirilməsini',
        'xahiş edirəm. İmtahan bileti #14 üzrə 3-cü sualın ballarının hesablanmasında',
        'texniki uyğunsuzluq olduğunu düşünürəm.',
      ],
      footerLines: [
        'Tarix: 18.12.2026',
        'Elektron imza: SİMA Rəqəmsal İmza (SIMA Test CA)',
      ],
    });

    await signPdfWithPdfsig({
      nssDir,
      rawPdfBuffer: erizeRaw,
      tmpDir,
      outPath: path.join(SEED_DIR, 'erize_1812.pdf'),
      etsiCadesB: true,
      reason: 'Telebe imtahan apellyasiyasi - SIMA Test CA',
    });

    // 2. mektub_310.pdf — PKCS#7 signed by SIMA Test CA
    const mektubRaw = await buildPdfBuffer({
      fontBytes,
      title: 'XİDMƏTİ MƏKTUB',
      headerLines: [
        'Bakı Dövlət Universitetinin',
        'Rektorluğuna və Maliyyə Departamentinə',
      ],
      bodyLines: [
        'Kimya fakültəsinin Üzvi kimya kafedrasının tədris laboratoriyası üçün',
        '2027-ci ilin yaz semestrində zəruri olan reaktivlər və analitik',
        'laboratoriya avadanlıqlarının yenilənməsi barədə sorğu.',
        '',
        'Laboratoriya məşğələlərinin təhlükəsiz və standartlara uyğun keçirilməsi',
        'üçün 2 ədəd rəqəmsal pH-metr və spektrofotometr dəstinin satınalma',
        'planına daxil edilməsinə müvafiq göstəriş verməyinizi xahiş edirik.',
      ],
      footerLines: [
        'Tarix: 18.12.2026',
        'Kimya fakültəsinin dekanlığı',
      ],
    });

    await signPdfWithPdfsig({
      nssDir,
      rawPdfBuffer: mektubRaw,
      tmpDir,
      outPath: path.join(SEED_DIR, 'mektub_310.pdf'),
      etsiCadesB: false,
      reason: 'Kimya fakultesi laboratoriya avadanligi sorgusu - SIMA Test CA',
    });

    // 3. muraciet_1811.pdf — Unsigned ethics complaint mentioning Fizika fakultesi (M.7.13 lock)
    const muracietRaw = await buildPdfBuffer({
      fontBytes,
      title: 'MƏXFİ ŞİKAYƏT MÜRACİƏTİ',
      headerLines: [
        'Bakı Dövlət Universitetinin',
        'Rektoruna (Şəxsi nəzarət üçün)',
      ],
      bodyLines: [
        'Fizika fakültəsi əməkdaşlarının imtahan qiymətləndirmə prosesi ilə bağlı',
        'müəllim-tələbə etik davranış qaydalarının pozulması və qeyri-obyektiv',
        'münasibət halları barədə araşdırma aparılmasını xahiş edirik.',
        '',
        'Azərbaycan Respublikasının "Vətəndaşların müraciətləri haqqında"',
        'Qanununun 7.13-cü maddəsinə əsasən müraciətin şikayət olunan bölməyə',
        'yönləndirilməməsi və birbaşa yuxarı orqan tərəfindən baxılması xahiş olunur.',
      ],
      footerLines: [
        'Tarix: 18.12.2026',
        'İmza: Qeyd edilməyib (sənəd imzasızdır)',
      ],
    });
    await fs.writeFile(path.join(SEED_DIR, 'muraciet_1811.pdf'), muracietRaw);

    // 4. skan_01.jpg — Realistic A4 mobile scan with handwritten blue signature
    await generateScanImage({
      outPath: path.join(SEED_DIR, 'skan_01.jpg'),
      headerRight: 'Bakı Dövlət Universitetinin\nRektorluğuna',
      title: 'Ə R İ Z Ə',
      bodyParagraph: [
        'Fizika fakültəsi, qrup FZ-304 tələbəsi',
        'Əliyev Murad Rəşad oğlu (FİN: 7AB49KQ,',
        'Tel: +994 50 555 12 34) tərəfindən.',
        '',
        '15.12.2026 tarixli Kvant mexanikası',
        'imtahan nəticəsinə apellyasiya qaydasında',
        'yenidən baxılmasını xahiş edirəm.',
      ].join('\n'),
      dateLine: 'Tarix: 18.12.2026',
      withHandwrittenSignature: true,
      tiltDeg: -0.8,
    });

    // 5. skan_04.jpg — Realistic A4 mobile scan WITHOUT signature (Imzasiz)
    await generateScanImage({
      outPath: path.join(SEED_DIR, 'skan_04.jpg'),
      headerRight: 'Bakı Dövlət Universitetinin\nRektorluğuna',
      title: 'Ə R İ Z Ə',
      bodyParagraph: [
        'Hüquq fakültəsi, II kurs tələbəsi',
        'Məmmədova Nigar Tural qızı (FİN: 5KL82MN,',
        'Tel: +994 55 412 88 90) tərəfindən.',
        '',
        'Sosial müavinət və tələbə təqaüdünün',
        'yenidən hesablanması barədə müraciətimə',
        'baxılmasını xahiş edirəm.',
      ].join('\n'),
      dateLine: 'Tarix: 18.12.2026',
      withHandwrittenSignature: false,
      tiltDeg: 0.6,
    });

    // 6. skan_09.jpg — Realistic A4 mobile scan for academic transcript request
    await generateScanImage({
      outPath: path.join(SEED_DIR, 'skan_09.jpg'),
      headerRight: 'Bakı Dövlət Universitetinin\nRektorluğuna',
      title: 'M Ü R A C İ Ə T',
      bodyParagraph: [
        'Biologiya fakültəsi, qrup BL-202 tələbəsi',
        'Həsənov Kamran Elçin oğlu (FİN: 3RT64VP,',
        'Tel: +994 70 318 45 11) tərəfindən.',
        '',
        'Akademik arayışın və transkript sənədinin',
        'təqdim olunması barədə müvafiq göstəriş',
        'verməyinizi xahiş edirəm.',
      ].join('\n'),
      dateLine: 'Tarix: 18.12.2026',
      withHandwrittenSignature: true,
      tiltDeg: -0.4,
    });

    console.log('Seed assets generated successfully in:', SEED_DIR);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('Failed to generate seed assets:', err);
  process.exit(1);
});

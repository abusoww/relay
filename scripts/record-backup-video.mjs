import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const BASE = (process.env.RELAY_VIDEO_URL || 'http://localhost:3099').trim();
const BASE_PORT = Number.parseInt(new URL(BASE).port || '80', 10);
if (BASE_PORT === 3000 && process.env.ALLOW_LIVE_RESET !== '1') {
  console.error(
    'ABORT: Refusing to reset live :3000 database during video recording! ' +
      'Point RELAY_VIDEO_URL to an isolated :3099 server (RELAY_DATA_DIR=/tmp/...) or set ALLOW_LIVE_RESET=1.'
  );
  process.exit(1);
}
const CHROME = '/usr/bin/google-chrome-stable';
const OUT_MP4 = '/home/klass/bdu_hackhatone/demo_samples/relay_backup_demo.mp4';

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_vid_'));
  await fetch(`${BASE}/api/dev/reset-demo`, { method: 'POST' });

  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  // Record crisp 1280x720 keyframes + hold durations (total ~64s) via Playwright + system ffmpeg!
  const scenes = [];
  let idx = 0;
  const snap = async (page, durationSec) => {
    idx += 1;
    const p = path.join(tmpDir, `scene_${String(idx).padStart(2, '0')}.png`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: p });
    scenes.push({ file: p, duration: durationSec });
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    // Beat 1: Main Relay Inbox + Enterprise Filters -> Orijinal Sənəd -> Maskalanmış (AI) -> Approve -> Special Cases
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=erize_1812.pdf');
    await snap(page, 4.0);

    await page.getByRole('button', { name: /Orijinal Sənəd/ }).click();
    await page.waitForSelector('[data-testid="original-pdf-page-img"]');
    await snap(page, 3.5);

    await page.getByRole('button', { name: /Maskalanmış \(AI\)/ }).click();
    await snap(page, 4.0);

    await page.getByRole('button', { name: /Mətn \(X-Ray\)/ }).click();
    await snap(page, 1.8);

    await page.getByRole('button', { name: /Təsdiqlə və AzDOC-a göndər/ }).click();
    await page.waitForSelector('text=VM-4183');
    await snap(page, 3.5);

    await page.getByText('Məxfi etik şikayət müraciəti').first().click();
    await snap(page, 3.5);

    await page.getByText('Tibbi-psixoloji arayış').first().click();
    await snap(page, 3.2);

    await page.getByText('Diplomda ad dəyişikliyi (real skan)').first().click();
    await snap(page, 4.5);

    // Beat 2: Spam / Kənar Real Visual Flyer + Archive Hold Inspector
    await page.getByTestId('nav-folder-spam').click();
    await page.waitForSelector('[data-testid="original-pdf-page-img"]');
    await snap(page, 3.5);

    // Beat 3: Obsidian Dark AZDOC PRO (/azdoc-sandbox) Top-Bar 36-Unit Switcher + № VM-4183
    await page.goto(`${BASE}/azdoc-sandbox?unit_id=fac-fizika&doc_id=doc_erize1812`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('text=VM-4183');
    await snap(page, 4.5);

    await page.locator('[data-testid="azdoc-topbar-unit-selector"] button').first().click();
    await page.waitForSelector('text=BDU Bölmə Qutuları (36 bölmə)');
    await snap(page, 3.5);
    await page.locator('[data-testid="azdoc-topbar-unit-selector"] button').first().click();

    await page.getByRole('button', { name: 'İcraya götür' }).click();
    await snap(page, 3.0);

    // Beat 4: Security & Fraud Forensics Showcase + Audit Slide-Over Drawer + Bölmələr & SLA Progress Bars + Ayarlar
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.getByTestId('nav-security').click();
    await page.waitForSelector('[data-testid="fraud-showcase-section"]');
    await snap(page, 4.5);

    await page.getByTestId('open-audit-drawer-btn').click();
    await page.waitForSelector('[data-testid="audit-drawer-panel"]');
    await page.getByRole('button', { name: /Bütövlüyü yoxla/ }).click();
    await snap(page, 3.5);
    await page.keyboard.press('Escape');

    await page.getByTestId('nav-sla').click();
    await page.waitForSelector('text=Bölmələr və İcra Müddətləri');
    await snap(page, 4.0);

    await page.getByTestId('open-settings-btn').click();
    await snap(page, 2.5);

    await page.getByRole('button', { name: /Bağlantılar & API/ }).click();
    await snap(page, 3.0);

    await context.close();
  } finally {
    await browser.close();
    await fetch(`${BASE}/api/dev/reset-demo`, { method: 'POST' });
  }

  // Assemble smooth 1280x720 H.264 MP4 via system /usr/bin/ffmpeg concat demuxer
  const concatLines = [];
  for (const s of scenes) {
    concatLines.push(`file '${s.file}'`);
    concatLines.push(`duration ${s.duration}`);
  }
  concatLines.push(`file '${scenes[scenes.length - 1].file}'`);
  const listFile = path.join(tmpDir, 'concat.txt');
  fs.writeFileSync(listFile, concatLines.join('\n') + '\n');

  fs.mkdirSync(path.dirname(OUT_MP4), { recursive: true });
  execFileSync(
    '/usr/bin/ffmpeg',
    [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-vf',
      'fps=24,format=yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '20',
      '-movflags',
      '+faststart',
      OUT_MP4,
    ],
    { stdio: 'pipe' }
  );
  fs.rmSync(tmpDir, { recursive: true, force: true });

  const totalSec = scenes.reduce((a, b) => a + b.duration, 0);
  const szKb = Math.round(fs.statSync(OUT_MP4).size / 1024);
  console.log(`Backup demo video ready: ${OUT_MP4} (${totalSec}s, ${szKb} KB, 1280x720 H.264)`);
}

main().catch((err) => {
  console.error('VIDEO RECORD FAILED:', err);
  process.exit(1);
});

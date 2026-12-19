import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const BASE = 'http://localhost:3000';
const CHROME = '/usr/bin/google-chrome-stable';
const OUT_MP4 = '/home/klass/bdu_hackhatone/demo_samples/relay_backup_demo.mp4';

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay_vid_'));
  await fetch(`${BASE}/api/dev/reset-demo`, { method: 'POST' });

  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  // Record crisp 1280x720 keyframes + hold durations (total ~55s) via Playwright + system ffmpeg!
  const scenes = [];
  let idx = 0;
  const snap = async (page, durationSec) => {
    idx += 1;
    const p = path.join(tmpDir, `scene_${String(idx).padStart(2, '0')}.png`);
    await page.waitForTimeout(350);
    await page.screenshot({ path: p });
    scenes.push({ file: p, duration: durationSec });
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    // Beat 1: Main Relay Inbox -> X-Ray -> Maskalanmış (AI) -> Approve -> Special Cases
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=erize_1812.pdf');
    await snap(page, 4.5);

    await page.getByRole('button', { name: /Maskalanmış \(AI\)/ }).click();
    await snap(page, 4.5);

    await page.getByRole('button', { name: /Orijinal/ }).click();
    await snap(page, 2.0);

    await page.getByRole('button', { name: /Təsdiqlə və AzDOC-a göndər/ }).click();
    await page.waitForSelector('text=VM-4183');
    await snap(page, 3.5);

    await page.getByText('Məxfi etik şikayət müraciəti').first().click();
    await snap(page, 4.0);

    await page.getByText('Tibbi-psixoloji arayış').first().click();
    await snap(page, 3.5);

    await page.getByText('Əliyev M. — İmtahan apellyasiyası (skan)').first().click();
    await snap(page, 4.5);

    // Beat 2: Obsidian Dark AZDOC PRO (/azdoc-sandbox) -> № VM-4183 -> İcraya götür
    await page.goto(`${BASE}/azdoc-sandbox?unit_id=fac-fizika&doc_id=doc_erize1812`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('text=VM-4183');
    await snap(page, 5.0);

    await page.getByRole('button', { name: 'İcraya götür' }).click();
    await snap(page, 3.5);

    // Beat 3: Security & Audit Scoreboard + HMAC Verify + Texniki JSON + Bölmələr & SLA + Ayarlar
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.getByTestId('nav-security').click();
    await page.waitForSelector('text=Zəncir bütövlüyü təsdiqlənib');
    await snap(page, 4.5);

    await page.getByRole('button', { name: /Texniki JSON/ }).click();
    await snap(page, 3.0);

    await page.getByTestId('nav-sla').click();
    await page.waitForSelector('text=Bölmələr və İcra Müddətləri');
    await snap(page, 4.0);

    await page.getByTestId('open-settings-btn').click();
    await snap(page, 3.0);

    await page.getByRole('button', { name: /Bağlantılar & API/ }).click();
    await snap(page, 3.5);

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

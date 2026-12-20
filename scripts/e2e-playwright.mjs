import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const EXPLICIT_URL = (process.env.RELAY_E2E_URL || '').trim();
const ISOLATED_PORT = Number.parseInt(process.env.RELAY_E2E_PORT || '3099', 10);
const BASE = EXPLICIT_URL || `http://localhost:${ISOLATED_PORT}`;
const BASE_URL_OBJ = new URL(BASE);
const BASE_PORT = Number.parseInt(BASE_URL_OBJ.port || '80', 10);
const CHROME = '/usr/bin/google-chrome-stable';
const SHOT_DIR = path.join(process.cwd(), 'data', 'qa_screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

if (BASE_PORT === 3000 && process.env.ALLOW_LIVE_RESET !== '1') {
  console.error(
    'ABORT: Refusing to run destructive E2E reset against live :3000! ' +
      'Run without RELAY_E2E_URL (uses isolated :3099 + /tmp RELAY_DATA_DIR) or pass ALLOW_LIVE_RESET=1.'
  );
  process.exit(1);
}

let isolatedServer = null;
let isolatedDataDir = null;

async function startIsolatedServerIfNeeded() {
  if (EXPLICIT_URL) return;
  isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-e2e-'));
  const hasProdBuild = fs.existsSync(path.join(process.cwd(), '.next', 'BUILD_ID'));
  const nextBin = path.join(process.cwd(), 'node_modules', '.bin', 'next');
  const args = hasProdBuild
    ? ['start', '-p', String(ISOLATED_PORT), '-H', '127.0.0.1']
    : ['dev', '-p', String(ISOLATED_PORT), '-H', '127.0.0.1'];
  console.log(
    `[E2E] Launching isolated Next.js (${hasProdBuild ? 'next start' : 'next dev'}) on :${ISOLATED_PORT} with RELAY_DATA_DIR=${isolatedDataDir}`
  );
  isolatedServer = spawn(nextBin, args, {
    cwd: process.cwd(),
    env: {
      ...process.env,
      RELAY_DATA_DIR: isolatedDataDir,
      RELAY_STAGE_LOCK: 'false',
      PORT: String(ISOLATED_PORT),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  isolatedServer.stderr?.on('data', (chunk) => {
    const s = chunk.toString();
    if (s.includes('Error') || s.includes('EADDRINUSE')) {
      process.stderr.write(`[e2e-srv] ${s}`);
    }
  });
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/settings`);
      if (r.ok) return;
    } catch {
      // waiting for server boot
    }
    await new Promise((res) => setTimeout(res, 350));
  }
  throw new Error(`Isolated E2E server on :${ISOLATED_PORT} failed to start within 45s`);
}

function stopIsolatedServer() {
  if (isolatedServer) {
    try {
      isolatedServer.kill('SIGTERM');
    } catch {
      // ignore
    }
    isolatedServer = null;
  }
  if (isolatedDataDir) {
    try {
      fs.rmSync(isolatedDataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    isolatedDataDir = null;
  }
}

function rawHttpStatus(reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port: BASE_PORT, path: reqPath, method: 'GET', headers },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
}

// Load .env.local for intake key check (never print secrets!)
const envPath = path.join(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

async function resetDemo() {
  const r = await fetch(`${BASE}/api/dev/reset-demo`, { method: 'POST' });
  assert.equal(r.status, 200, 'Demo reset should succeed');
}

async function main() {
  console.log('=== RELAY v7 MULTI-VIEWPORT PLAYWRIGHT E2E REGRESSION SUITE ===');
  await startIsolatedServerIfNeeded();
  try {
    await resetDemo();

  // 1. Network & Auth Security Boundary Checks (Tunnel + LAN Host + Basic Auth + Intake Key)
  const pubUser = (process.env.RELAY_PUBLIC_USER || 'bdu').trim();
  const pubPass = (process.env.RELAY_PUBLIC_PASS || '').trim();
  const basicAuthHeader = pubPass
    ? `Basic ${Buffer.from(`${pubUser}:${pubPass}`).toString('base64')}`
    : null;
  for (const [label, hdrs] of [
    ['Cloudflare Tunnel (cf-connecting-ip)', { 'cf-connecting-ip': '203.0.113.10', Host: 'relay.abusov.com' }],
    ['LAN Wi-Fi Host (172.16.108.110:3000)', { Host: '172.16.108.110:3000' }],
  ]) {
    // Destructive /api/dev/* & GET /api/inbound-email MUST ALWAYS be 403 even with valid Basic Auth!
    for (const hardBlocked of ['/api/dev/reset-demo', '/api/dev/clear-all', '/api/inbound-email']) {
      const s1 = await rawHttpStatus(hardBlocked, hdrs);
      assert.equal(s1, 403, `${label} MUST return 403 on ${hardBlocked}, got ${s1}`);
      if (basicAuthHeader) {
        const s2 = await rawHttpStatus(hardBlocked, { ...hdrs, Authorization: basicAuthHeader });
        assert.equal(s2, 403, `${label} MUST return 403 on ${hardBlocked} even with Basic Auth, got ${s2}`);
      }
    }
    // Protected console routes MUST require Basic Auth externally (401 when pass configured, 403 when unset)
    const expectedUnauth = pubPass ? 401 : 403;
    for (const protectedRoute of ['/', '/azdoc-sandbox', '/api/documents', '/api/settings']) {
      const sUnauth = await rawHttpStatus(protectedRoute, hdrs);
      assert.equal(sUnauth, expectedUnauth, `${label} MUST return ${expectedUnauth} unauthenticated on ${protectedRoute}, got ${sUnauth}`);
      if (basicAuthHeader) {
        const sAuth = await rawHttpStatus(protectedRoute, { ...hdrs, Authorization: basicAuthHeader });
        assert.equal(sAuth, 200, `${label} MUST allow ${protectedRoute} (200) with valid Basic Auth, got ${sAuth}`);
      }
    }
    const allowedScan = await rawHttpStatus('/scan', hdrs);
    assert.equal(allowedScan, 200, `${label} MUST allow /scan (200) without password, got ${allowedScan}`);
  }
  // Tunnel POST /api/inbound-email must pass middleware (401 without key, 200 with valid key)
  const unauthInbound = await fetch(`${BASE}/api/inbound-email`, {
    method: 'POST',
    headers: { 'cf-connecting-ip': '203.0.113.10', 'content-type': 'message/rfc822' },
    body: 'From: test@gmail.com\r\nSubject: Test\r\n\r\nSalam',
  });
  assert.equal(unauthInbound.status, 401, 'POST /api/inbound-email without valid key must return 401');
  const validInbound = await fetch(`${BASE}/api/inbound-email`, {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '203.0.113.10',
      'x-relay-intake-key': process.env.RELAY_INTAKE_KEY || '',
      'x-email-from': 'student@gmail.com',
      'x-email-subject': encodeURIComponent('Fizika transkript sorgusu'),
      'content-type': 'message/rfc822',
    },
    body: [
      'From: Tural Aliyev <student@gmail.com>',
      'To: relay@abusov.com',
      'Subject: Fizika transkript sorgusu',
      'Date: Sun, 20 Dec 2026 02:10:00 +0400',
      '',
      'Hörmətli rektor, Fizika fakültəsi 3-cü kurs tələbəsi olaraq transkript xahiş edirəm.',
    ].join('\r\n'),
  });
  assert.equal(validInbound.status, 200, `POST /api/inbound-email with valid key must return 200, got ${validInbound.status}`);
  const validInboundJson = await validInbound.json();
  assert.equal(validInboundJson.ok, true);
  assert.equal(validInboundJson.document.source_channel, 'email_inbound');
  const autoReplyInbound = await fetch(`${BASE}/api/inbound-email`, {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '203.0.113.10',
      'x-relay-intake-key': process.env.RELAY_INTAKE_KEY || '',
      'content-type': 'message/rfc822',
    },
    body: 'From: mailer@gmail.com\r\nAuto-Submitted: auto-replied\r\nSubject: Out of Office\r\n\r\nOOO',
  });
  assert.equal(autoReplyInbound.status, 202, 'Auto-Submitted email must be filtered with 202');
  await resetDemo();
  console.log('[PASS 1/12] Dual-boundary 403 isolation + POST /api/inbound-email (relay@abusov.com) verified');

  // 2. Universal Intake API Key Auth + Quarantine/Spam 409 Approval Lock
  const badUpload = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { 'x-relay-intake-key': 'invalid-key', 'content-type': 'application/json' },
    body: JSON.stringify({ filename: 'unauth.txt', text: 'test' }),
  });
  assert.equal(badUpload.status, 401, 'Invalid intake key must return 401');

  const goodUpload = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: {
      'x-relay-intake-key': process.env.RELAY_INTAKE_KEY || '',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      filename: 'e2e_api_test.txt',
      text: 'Bakı Dövlət Universitetinin Elmi Kitabxanasına. EBSCO bazasına giriş sorğusu.',
    }),
  });
  assert.equal(goodUpload.status, 200, 'Valid intake key must return 200');
  const goodUploadJson = await goodUpload.json();
  assert.equal(goodUploadJson.ok, true);

  const quarApprove = await fetch(`${BASE}/api/documents/doc_fraud_sig/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ final_unit_id: 'unit-ttiom' }),
  });
  assert.equal(quarApprove.status, 409, 'Approving quarantined fraud doc must return 409');

  const spamApprove = await fetch(`${BASE}/api/documents/doc_spam21/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ final_unit_id: 'out-of-scope-spam' }),
  });
  assert.equal(spamApprove.status, 409, 'Approving spam doc must return 409');
  console.log(`[PASS 2/12] POST /api/upload auth (401/200 -> ${goodUploadJson.document.final_unit_id}) & Quarantine/Spam 409 lock verified`);

  await resetDemo();

  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('response', (res) => {
      if (res.status() === 404) {
        consoleErrors.push(`404 URL: ${res.url()}`);
      }
    });

    // 3. Main `/` Empty Landing + Relay Logo Reset + 1-Row Filter Bar + PDF.js canvas + Light Batch Dock + X-Ray & Masked
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="queue-item-doc_erize1812"]');
    await page.waitForSelector('[data-testid="workspace-empty-state"]');
    assert.equal(
      await page.locator('[data-testid="reading-pane-header"]').count(),
      0,
      'First load on / MUST NOT auto-open any document'
    );
    await page.screenshot({ path: path.join(SHOT_DIR, '00e_empty_main_landing_1280x720.png') });

    // Verify ALL 10 horizontally scrollable quick-filter tabs live strictly on 1 single row AND scroll cleanly!
    const quickFilterIds = [
      'all',
      'urgent',
      'confidential',
      'unsigned',
      'unread',
      'low_confidence',
      'signed',
      'scans',
      'repeat',
      'auto_routed',
    ];
    const quickFilterYs = [];
    for (const qf of quickFilterIds) {
      const box = await page.getByTestId(`quick-filter-${qf}`).boundingBox();
      assert.ok(box && box.height >= 22, `quick-filter-${qf} must be rendered`);
      quickFilterYs.push(box.y);
    }
    assert.ok(
      quickFilterYs.every((y) => Math.abs(y - quickFilterYs[0]) < 2),
      `All 10 quick filter tabs MUST stay on 1 horizontal row, got ys=${JSON.stringify(quickFilterYs)}`
    );
    const stripScrollMeta = await page.getByTestId('queue-filter-strip').evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    assert.ok(
      stripScrollMeta.scrollWidth > stripScrollMeta.clientWidth + 40,
      `Quick filter strip MUST scroll horizontally, got ${JSON.stringify(stripScrollMeta)}`
    );
    await page.getByTestId('filter-strip-scroll-right').click();
    await page.waitForTimeout(320);
    const scrolledLeft = await page.getByTestId('queue-filter-strip').evaluate((el) => el.scrollLeft);
    assert.ok(scrolledLeft > 10, `Clicking right scroll button must scroll strip, got scrollLeft=${scrolledLeft}`);
    await page.getByTestId('quick-filter-scans').click();
    await page.waitForTimeout(250);
    assert.ok((await page.locator('[data-testid^="queue-item-"]').count()) >= 1, 'Skan one-tap filter must show scan docs');
    await page.getByTestId('quick-filter-all').click();
    await page.waitForTimeout(250);

    // Collapsed sidebar logo MUST navigate to / (WITHOUT expanding sidebar!) from both open doc and /sent!
    await page.getByTestId('queue-item-doc_erize1812').click();
    await page.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 15000 });
    await page.getByTestId('nav-folder-sent').click();
    await page.waitForURL('**/sent**');
    const sidebarBeforeLogo = await page.getByTestId('relay-sidebar').boundingBox();
    assert.ok(sidebarBeforeLogo && sidebarBeforeLogo.width <= 72, 'Sidebar should be collapsed at 1280px');
    await page.getByTestId('relay-brand-logo').click();
    await page.waitForURL((u) => new URL(u).pathname === '/' && new URL(u).search === '', { timeout: 5000 });
    await page.waitForSelector('[data-testid="workspace-empty-state"]');
    assert.equal(new URL(page.url()).pathname, '/', 'Collapsed Relay logo MUST navigate to /');
    assert.equal(new URL(page.url()).search, '', 'Collapsed Relay logo MUST clear ?doc query');
    const sidebarAfterLogo = await page.getByTestId('relay-sidebar').boundingBox();
    assert.ok(
      sidebarAfterLogo && sidebarAfterLogo.width <= 72,
      `Collapsed Relay logo MUST NOT expand sidebar (expand button is separate), got width=${sidebarAfterLogo?.width}`
    );
    await page.waitForTimeout(3800);
    assert.equal(
      await page.locator('[data-testid="workspace-empty-state"]').count(),
      1,
      'Clicking Relay logo MUST stay empty even after 3.5s background poll'
    );

    // Now open erize_1812.pdf explicitly for full workspace assertions
    await page.getByTestId('queue-item-doc_erize1812').click();
    await page.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 15000 });
    await page.waitForTimeout(500);

    const overflowInbox = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowInbox, false, 'Zero horizontal overflow at 1280x720 on /inbox');

    const pdfCheck = await page.locator('[data-testid="pdf-canvas-page-1"]').evaluate((canvas) => {
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      let nonWhite = 0;
      if (ctx && w > 0 && h > 0) {
        const data = ctx.getImageData(0, 0, Math.min(w, 400), Math.min(h, 400)).data;
        for (let i = 0; i < data.length; i += 16) {
          if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) nonWhite++;
        }
      }
      return { width: w, height: h, nonWhite, iframeCount: document.querySelectorAll('iframe').length };
    });
    assert.ok(pdfCheck.width > 200 && pdfCheck.nonWhite > 20, `PDF.js canvas must render non-blank document, got ${JSON.stringify(pdfCheck)}`);
    assert.equal(pdfCheck.iframeCount, 0, 'Zero native PDF <iframe> elements allowed');

    await page.waitForSelector('[data-testid="floating-doc-controls"]');

    // Verify viewer controls bar is FULL height (>= 32px, never squashed by h-0) and does NOT collide with the PDF canvas!
    const controlsBox = await page.getByTestId('floating-doc-controls').boundingBox();
    const pdfCanvasBox = await page.getByTestId('pdf-canvas-page-1').boundingBox();
    assert.ok(
      controlsBox && controlsBox.height >= 32,
      `floating-doc-controls MUST be full height (>=32px), got ${JSON.stringify(controlsBox)}`
    );
    assert.ok(
      pdfCanvasBox && controlsBox.y + controlsBox.height <= pdfCanvasBox.y + 4,
      `floating-doc-controls MUST NOT overlap top of PDF canvas, controls=${JSON.stringify(controlsBox)}, pdf=${JSON.stringify(pdfCanvasBox)}`
    );

    // Clean reading header: filename only + tabs, ZERO signature/security pills
    const headerText = await page.getByTestId('reading-pane-header').textContent();
    assert.ok(headerText.includes('erize_1812.pdf'), 'Center header must display filename');
    assert.ok(!headerText.includes('SİMA imzalı') && !headerText.includes('İmzasız') && !headerText.includes('Gizli əmr'), 'Center header must NOT show signature/security badges');

    // Compact 2-part AI Summary Card: ZERO [AD_1] / [FIN_1] token leaks
    const summaryText = await page.getByTestId('ai-summary-card').textContent();
    assert.ok(!/\[(?:AD|FIN|TEL|EMAIL|SV)_\d+\]/.test(summaryText), `AI Summary must NEVER leak masked tokens, got: ${summaryText}`);

    // Right Inspector: ZERO Nəzarətlə checkbox
    assert.equal(await page.locator('[data-testid="controlled-checkbox-label"]').count(), 0, 'Nəzarətlə checkbox must be removed from Right Inspector');

    const bodyText1 = await page.textContent('body');
    assert.ok(bodyText1.includes('VM-4109'), 'M.8.1.5 repeat notice VM-4109 must appear');
    await page.screenshot({ path: path.join(SHOT_DIR, '01_inbox_1280x720.png') });

    // Capture crisp 2x close-ups of expanded sidebar, 1-row filter bar (closed + floating popover), and viewer controls
    const hiDpiCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const hiDpiPage = await hiDpiCtx.newPage();
    await hiDpiPage.goto(`${BASE}/inbox`, { waitUntil: 'networkidle' });
    await hiDpiPage.waitForSelector('[data-testid="queue-item-doc_erize1812"]');
    await hiDpiPage.getByTestId('queue-item-doc_erize1812').click();
    await hiDpiPage.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 15000 });
    await hiDpiPage.waitForTimeout(350);
    await hiDpiPage.screenshot({
      path: path.join(SHOT_DIR, '00_brand_and_sidebar_closeup.png'),
      clip: { x: 0, y: 0, width: 245, height: 540 },
    });
    await hiDpiPage.screenshot({
      path: path.join(SHOT_DIR, '00c_filter_bar_closed_closeup.png'),
      clip: { x: 228, y: 0, width: 320, height: 220 },
    });
    await hiDpiPage.getByTestId('filter-strip-scroll-right').click();
    await hiDpiPage.waitForTimeout(320);
    await hiDpiPage.screenshot({
      path: path.join(SHOT_DIR, '00f_filter_bar_scrolled_closeup.png'),
      clip: { x: 228, y: 0, width: 320, height: 220 },
    });
    await hiDpiPage.getByTestId('quick-filter-all').click();
    await hiDpiPage.waitForTimeout(250);
    await hiDpiPage.getByTestId('toggle-advanced-filters-btn').click();
    await hiDpiPage.waitForSelector('[data-testid="advanced-filters-panel"]');
    await hiDpiPage.waitForTimeout(200);
    await hiDpiPage.screenshot({
      path: path.join(SHOT_DIR, '00d_filter_bar_popover_closeup.png'),
      clip: { x: 228, y: 0, width: 320, height: 420 },
    });
    await hiDpiPage.keyboard.press('Escape');
    await hiDpiPage.waitForTimeout(150);
    const hiCtrlBox = await hiDpiPage.getByTestId('floating-doc-controls').boundingBox();
    if (hiCtrlBox) {
      await hiDpiPage.screenshot({
        path: path.join(SHOT_DIR, '00b_viewer_controls_closeup.png'),
        clip: {
          x: Math.max(0, hiCtrlBox.x - 60),
          y: Math.max(0, hiCtrlBox.y - 20),
          width: Math.min(420, hiCtrlBox.width + 100),
          height: 150,
        },
      });
    }
    await hiDpiCtx.close();

    // Batch Selection & Bulk Operations E2E (multi-select -> read toggle -> reassign -> archive -> select-all restore -> HMAC verify)
    await page.getByTestId('queue-checkbox-doc_org_nermin').click();
    await page.getByTestId('queue-checkbox-doc_sorgu92').click();
    await page.waitForSelector('[data-testid="batch-action-bar"]');
    await page.waitForTimeout(260);
    const batchCountText = await page.getByTestId('batch-selected-count').textContent();
    assert.ok(batchCountText.includes('2 seçildi'), `Batch bar must show 2 seçildi, got ${batchCountText}`);
    await page.screenshot({ path: path.join(SHOT_DIR, '01c_batch_action_bar_1280x720.png') });

    // Bulk mark read
    await page.getByTestId('batch-toggle-read-btn').click();
    await page.waitForTimeout(200);
    assert.equal(await page.getByTestId('queue-item-doc_org_nermin').getAttribute('data-unread'), 'false');

    // Re-select both -> Bulk Reassign -> Bulk Archive -> Archive Select-All -> Bulk Restore
    await page.getByTestId('queue-checkbox-doc_org_nermin').click();
    await page.getByTestId('queue-checkbox-doc_sorgu92').click();
    await page.getByTestId('batch-reassign-btn').click();
    await page.waitForSelector('[data-testid="batch-unit-popover"]');
    await page.getByTestId('batch-unit-opt-unit-hr').click();
    await page.waitForTimeout(350);

    await page.getByTestId('queue-checkbox-doc_org_nermin').click();
    await page.getByTestId('queue-checkbox-doc_sorgu92').click();
    await page.getByTestId('batch-archive-btn').click();
    await page.waitForTimeout(450);

    await page.getByTestId('nav-folder-archive').click();
    await page.waitForSelector('[data-testid="queue-item-doc_org_nermin"]', { timeout: 8000 });
    await page.getByTestId('queue-checkbox-doc_org_nermin').click();
    await page.getByTestId('queue-checkbox-doc_sorgu92').click();
    await page.getByTestId('batch-restore-archive-btn').click();
    await page.waitForTimeout(450);

    // Verify HMAC audit chain remains 100% valid after batch SQLite transactions!
    const auditAfterBatch = await (await fetch(`${BASE}/api/audit/verify`)).json();
    assert.equal(auditAfterBatch.valid, true, `HMAC audit chain MUST remain valid after batch operations: ${JSON.stringify(auditAfterBatch)}`);

    await page.getByTestId('nav-folder-inbox').click();
    await page.waitForSelector('[data-testid="queue-item-doc_erize1812"]');
    await page.getByTestId('queue-item-doc_erize1812').click();
    await page.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 10000 });

    // Switch to X-Ray tab & verify yellow highlights
    await page.getByTestId('view-mode-original').click();
    await page.waitForTimeout(250);
    assert.ok((await page.locator('mark').count()) >= 1, 'Yellow X-Ray highlight <mark> must render');

    // Switch to Maskalanmış tab & verify emerald PII pills
    await page.getByTestId('view-mode-masked').click();
    await page.waitForTimeout(250);
    const maskedText = await page.textContent('body');
    assert.ok(maskedText.includes('[AD_1]') && maskedText.includes('[FIN_1]') && maskedText.includes('[TEL_1]'), 'Emerald [AD_1]/[FIN_1]/[TEL_1] pills must appear');
    assert.ok(maskedText.includes('[LOKALDA SAXLANILIB]'), 'Masked banner must show filename localized');
    await page.screenshot({ path: path.join(SHOT_DIR, '02_masked_1280x720.png') });

    // Keyboard shortcut 'm' returns to Orijinal PDF view
    await page.keyboard.press('m');
    await page.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 10000 });

    // Enterprise Filter Popover: AI <85% -> arayis_skan_44.jpg, then Təmizlə restores erize_1812.pdf
    await page.getByTestId('toggle-advanced-filters-btn').click();
    await page.waitForSelector('[data-testid="filter-low-confidence-btn"]');
    await page.getByTestId('filter-low-confidence-btn').click();
    await page.waitForTimeout(300);
    const lowConfText = await page.textContent('body');
    assert.ok(lowConfText.includes('arayis_skan_44.jpg'), 'AI <85% filter must show arayis_skan_44.jpg');
    await page.getByTestId('filter-reset-btn').click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="queue-item-doc_erize1812"]');
    console.log('[PASS 3/12] 1280x720 Inbox, PDF.js canvas, floating controls, zero-[AD_1] summary, X-Ray, Masked & Filters verified');

    // 4. Real Organizer DOCX A4 Fidelity + Infinite Scrollbar Regression + EML Attachment Download + M.7.13 + M.2.1.6 + Scan + Spam PDF
    await page.getByTestId('queue-item-doc_org_nermin').click();
    await page.waitForSelector('[data-testid="docx-live-canvas"] section.docx', { timeout: 12000 });
    await page.waitForTimeout(300);
    const h1 = await page.getByTestId('reading-surface-scroll').evaluate((el) => el.scrollHeight);
    await page.waitForTimeout(1000);
    const h2 = await page.getByTestId('reading-surface-scroll').evaluate((el) => el.scrollHeight);
    assert.ok(Math.abs(h2 - h1) < 10, `DOCX reading pane scrollHeight must remain stable (no infinite ResizeObserver loop), h1=${h1}, h2=${h2}`);
    await page.screenshot({ path: path.join(SHOT_DIR, '02b_docx_a4_1280x720.png') });

    // EML Attachment download (API magic bytes + UI button)
    const attRes = await fetch(`${BASE}/api/documents/doc_sorgu92/attachments/0?download=1`);
    assert.equal(attRes.status, 200, 'EML attachment 0 download must return 200');
    const attBuf = Buffer.from(await attRes.arrayBuffer());
    assert.ok(attBuf.subarray(0, 5).toString('ascii').startsWith('%PDF-'), 'EML attachment 0 must start with %PDF- magic bytes');

    await page.getByTestId('queue-item-doc_sorgu92').click();
    await page.waitForSelector('[data-testid="eml-attachment-download-0"]', { timeout: 8000 });

    // M.7.13 conflict lock
    await page.getByText('Məxfi etik şikayət müraciəti').first().click();
    await page.waitForTimeout(250);
    assert.ok((await page.textContent('body')).includes('bloklandı (M.7.13)'), 'M.7.13 conflict lock chip must appear');

    // M.2.1.6 local-only
    await page.getByText('Tibbi-psixoloji arayış').first().click();
    await page.waitForTimeout(250);
    await page.getByTestId('view-mode-masked').click();
    await page.waitForSelector('[data-testid="m216-local-explanation-card"]');
    await page.getByTestId('view-mode-original-file').click();

    // Real BDU Scan image
    await page.getByText('Diplomda ad dəyişikliyi').first().click();
    await page.waitForSelector('img[alt="diplom_skan_34.jpg"]', { timeout: 10000 });
    await page.waitForTimeout(350);
    const scanImgWidth = await page.locator('img[alt="diplom_skan_34.jpg"]').first().evaluate((img) => img.naturalWidth);
    assert.ok(scanImgWidth > 300, `Real BDU scan image must load cleanly, got width=${scanImgWidth}`);
    await page.screenshot({ path: path.join(SHOT_DIR, '03_scan_split_1280x720.png') });

    // Spam folder PDF.js render + approval lock (explicitly click doc_spam21 since folders never auto-open)
    await page.getByTestId('nav-folder-spam').click();
    await page.waitForSelector('[data-testid="queue-item-doc_spam21"]', { timeout: 8000 });
    await page.getByTestId('queue-item-doc_spam21').click();
    await page.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 12000 });
    const spamBody = await page.textContent('body');
    assert.ok(spamBody.includes('Gələnlərə qaytar') && (await page.locator('[data-testid="approve-azdoc-btn"]').count()) === 0, 'Spam inspector must lock AzDOC approval and offer Gələnlərə qaytar');
    await page.screenshot({ path: path.join(SHOT_DIR, '03b_spam_flyer_1280x720.png') });
    await page.getByTestId('nav-folder-inbox').click();
    await page.waitForSelector('[data-testid="queue-item-doc_erize1812"]');
    console.log('[PASS 4/12] Real DOCX A4 (0 scrollbar growth), EML attachment download, M.7.13, M.2.1.6, Scan & Spam PDF verified');

    // 5. Always-visible `...` Menu -> Info Modal, Persistent Sidebar Check, SSO Switch/Lock & Approve
    await page.getByTestId('queue-menu-btn-doc_erize1812').click();
    await page.waitForSelector('[data-testid="ctx-action-info"]');
    await page.getByTestId('ctx-action-info').click();
    await page.waitForSelector('[data-testid="doc-info-modal"]');
    const shaVal = (await page.getByTestId('info-sha256-value').textContent()).trim();
    assert.ok(shaVal.length >= 64, `Info modal must display full 64-char SHA-256, got ${shaVal}`);
    await page.waitForSelector('[data-testid="info-signature-badge"]');
    await page.screenshot({ path: path.join(SHOT_DIR, '03c_doc_info_modal_1280x720.png') });
    await page.getByTestId('doc-info-close-btn').click();
    await page.waitForTimeout(200);

    // Persistent sidebar check across folder & view transitions (0 unmounts!)
    await page.evaluate(() => {
      window.__relaySidebarRef = document.querySelector('[data-testid="relay-sidebar"]');
    });
    for (const navTestId of ['nav-folder-sent', 'nav-folder-quarantine', 'nav-sla', 'nav-security', 'nav-folder-inbox']) {
      await page.getByTestId(navTestId).click();
      await page.waitForTimeout(180);
    }
    const sidebarPersisted = await page.evaluate(
      () => window.__relaySidebarRef !== null && document.querySelector('[data-testid="relay-sidebar"]') === window.__relaySidebarRef
    );
    assert.equal(sidebarPersisted, true, 'AppShell sidebar MUST stay mounted across all console navigations');

    // Single-account BDU SSO Popover + Lock/Unlock (strictly 1 clerk: N. Abuşov)
    await page.getByTestId('clerk-sso-trigger').click();
    await page.waitForTimeout(150);
    const secondClerkVisible = await page.getByText('A. Məmmədova').count();
    assert.equal(secondClerkVisible, 0, 'A. Məmmədova must NOT appear anywhere in single-account mode');
    await page.getByText('Sessiyanı kilidlə / Çıxış').click();
    await page.waitForSelector('text=BDU SSO Sessiyası Kilidlənib');
    const secondClerkOnLock = await page.getByText('A. Məmmədova').count();
    assert.equal(secondClerkOnLock, 0, 'A. Məmmədova must NOT appear on lock screen');
    await page.getByText('N. Abuşov').first().click();
    await page.waitForTimeout(200);

    await page.getByTestId('queue-item-doc_erize1812').click();
    await page.waitForTimeout(250);
    await page.getByTestId('approve-azdoc-btn').click();
    await page.waitForSelector('[data-testid="workspace-toast"]', { timeout: 10000 });
    const toastText = await page.getByTestId('workspace-toast').textContent();
    const regMatch = toastText.match(/VM-\d{4}/);
    assert.ok(regMatch, `Approve toast must show assigned registration number, got: ${toastText}`);
    const assignedRegNumber = regMatch[0];
    console.log(`[PASS 5/12] Info modal (SHA-256 + Sig), Persistent sidebar, BDU SSO & Approve -> № ${assignedRegNumber} verified`);

    // 6. Dark AZDOC PRO (/azdoc-sandbox) top-bar 36-unit selector, PDF.js Orijinal Səhifə & status sync
    await page.goto(`${BASE}/azdoc-sandbox?unit_id=fac-fizika&doc_id=doc_erize1812`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`text=${assignedRegNumber}`);
    const overflowAz = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowAz, false, 'Zero horizontal overflow at 1280x720 on /azdoc-sandbox');
    const selectorInHeader = await page.locator('header [data-testid="azdoc-topbar-unit-selector"]').count();
    assert.equal(selectorInHeader, 1, '36-unit inbox selector MUST live inside top <header> bar');
    await page.screenshot({ path: path.join(SHOT_DIR, '05_azdoc_dark_1280x720.png') });

    await page.locator('[data-testid="azdoc-topbar-unit-selector"] button').first().click();
    await page.waitForSelector('text=BDU Bölmə Qutuları (36 bölmə)');
    await page.locator('[data-testid="azdoc-topbar-unit-selector"] button').first().click();

    await page.getByTestId('azdoc-view-original').click();
    await page.waitForSelector('[data-testid="pdf-canvas-page-1"]', { timeout: 12000 });
    await page.getByTestId('azdoc-view-text').click();

    await page.getByTestId('azdoc-btn-in-progress').click();
    await page.waitForTimeout(300);
    assert.ok((await page.textContent('body')).includes('İcrada'), 'AzDOC status should update to İcrada');

    await page.getByTestId('azdoc-btn-completed').click();
    await page.waitForTimeout(300);
    await page.getByTestId('azdoc-tab-completed').click();
    await page.waitForTimeout(300);
    assert.ok((await page.textContent('body')).includes(assignedRegNumber), `${assignedRegNumber} must move to Tamamlananlar`);
    console.log('[PASS 6/12] Obsidian Dark AZDOC PRO top-bar 36-unit selector, Orijinal Səhifə & status sync verified');

    // 7. Upload Modal (QR + HEIC native ingest) + Mobile /scan E2E upload (390x844, zero PII)
    await page.goto(`${BASE}/inbox`, { waitUntil: 'networkidle' });
    await page.getByTestId('open-upload-btn').click();
    await page.waitForSelector('text=Telefonla skan et');
    const lanBtn = page.getByRole('button', { name: 'Lokal Wi-Fi' });
    if (await lanBtn.isVisible()) {
      await lanBtn.click();
      await page.waitForTimeout(150);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, '04_upload_modal_1280x720.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Bulk upload + modal X close regression check:
    // 1. Trigger window dragenter -> global-drop-overlay appears
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['test'], 'drag_probe.txt', { type: 'text/plain' }));
      window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await page.waitForSelector('[data-testid="global-drop-overlay"]');
    // 2. Open UploadModal, enqueue 4 real DOCX files, immediately click X while uploads run in background
    await page.getByTestId('open-upload-btn').click();
    await page.waitForSelector('[data-testid="upload-modal-dropzone"]');
    await page.locator('[data-testid="upload-modal-dropzone"] input[type="file"]').setInputFiles([
      '/home/klass/bdu_hackhatone/stress_test_docs/02_docx_word_styled/01_memmedova_nermin_mezuniyyet.docx',
      '/home/klass/bdu_hackhatone/stress_test_docs/02_docx_word_styled/02_bdu_ezamiyyet_almaniya.docx',
      '/home/klass/bdu_hackhatone/stress_test_docs/02_docx_word_styled/03_bdu_teqdimat_interaktiv_ders.docx',
      '/home/klass/bdu_hackhatone/stress_test_docs/02_docx_word_styled/04_bdu_devet_mektubu.docx',
    ]);
    await page.waitForSelector('[data-testid="upload-modal-batch-summary"]');
    await page.getByTestId('upload-modal-close-btn').click();
    await page.waitForTimeout(180);

    // 3. Global drop overlay MUST NOT be stuck after closing modal, and Background Progress Dock MUST appear!
    assert.equal(
      await page.locator('[data-testid="global-drop-overlay"]').count(),
      0,
      'global-drop-overlay MUST NEVER stay stuck after closing UploadModal with X'
    );
    await page.waitForSelector('[data-testid="bg-upload-progress-dock"]');
    await page.screenshot({ path: path.join(SHOT_DIR, '04c_bg_upload_progress_1280x720.png') });

    // 4. Workspace MUST remain responsive while background uploads continue (click a doc in queue)
    await page.getByTestId('queue-item-doc_org_nermin').click();
    await page.waitForSelector('[data-testid="reading-pane-header"]', { timeout: 10000 });

    // 5. Wait for background uploads to complete, click Ətraflı to verify rows are preserved, then close & dismiss
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="bg-upload-status-text"]');
        return Boolean(el && el.textContent && el.textContent.includes('tamamlandı'));
      },
      { timeout: 30000 }
    );
    await page.getByTestId('bg-upload-expand-btn').click();
    await page.waitForSelector('[data-testid="upload-modal-batch-summary"]');
    await page.getByTestId('upload-modal-close-btn').click();
    await page.waitForTimeout(180);
    const dismissDockBtn = page.locator('[data-testid="bg-upload-dismiss-btn"]');
    if ((await dismissDockBtn.count()) > 0 && (await dismissDockBtn.isVisible())) {
      await dismissDockBtn.click();
    }

    // Native Apple .HEIC upload + inline JPEG preview verification
    const heicPath = '/home/klass/bdu_hackhatone/stress_test_docs/07_team_handwritten_9_docs/IMG_2570.HEIC';
    const heicBytes = fs.readFileSync(heicPath);
    const heicForm = new FormData();
    heicForm.append('files', new Blob([heicBytes], { type: 'image/heic' }), 'IMG_2570.HEIC');
    const heicRes = await fetch(`${BASE}/api/documents/ingest`, { method: 'POST', body: heicForm });
    assert.equal(heicRes.status, 200, 'Native .HEIC ingest must return HTTP 200');
    const heicJson = await heicRes.json();
    assert.ok(Array.isArray(heicJson.processed) && heicJson.processed.length === 1, 'HEIC ingest must produce 1 processed document');
    const heicDocId = heicJson.processed[0].id;
    const heicPrev = await fetch(`${BASE}/api/documents/${encodeURIComponent(heicDocId)}/preview?raw=1`);
    assert.equal(heicPrev.status, 200, 'HEIC inline preview must return 200');
    const heicPrevBuf = Buffer.from(await heicPrev.arrayBuffer());
    assert.ok(heicPrevBuf[0] === 0xff && heicPrevBuf[1] === 0xd8 && heicPrevBuf.length > 5000, 'HEIC preview must return converted JPEG bytes');

    const tokenRes = await fetch(`${BASE}/api/scan-token`);
    const tokenJson = await tokenRes.json();
    assert.ok(tokenJson.token && tokenJson.qr_data_url, 'Scan token + QR must be returned');

    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    mobilePage.on('pageerror', (e) => pageErrors.push(String(e)));
    await mobilePage.goto(`${BASE}/scan?t=${encodeURIComponent(tokenJson.token)}`, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('text=Bağlıdır');
    const fileInput = mobilePage.locator('input[type="file"]').last();
    await fileInput.setInputFiles('/home/klass/bdu_hackhatone/stress_test_docs/02_docx_word_styled/05_sep_fakultesi_normal.docx');
    await mobilePage.waitForSelector('text=Gələnlərə düşdü', { timeout: 15000 });
    const mobileText = await mobilePage.textContent('body');
    assert.ok(!mobileText.includes('Kərimov'), 'Mobile /scan response must NEVER expose applicant PII');
    await mobilePage.screenshot({ path: path.join(SHOT_DIR, '04b_mobile_scan_390x844.png') });
    await mobileCtx.close();
    console.log('[PASS 7/12] Upload modal QR, Native .HEIC ingest/JPEG preview & mobile /scan E2E upload verified');

    // 8. Bölmələr & SLA 6-column view + drill-down
    await page.getByTestId('nav-sla').click();
    await page.waitForSelector('text=Bölmələr və İcra Müddətləri');
    const overflowSla = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowSla, false, 'Zero horizontal overflow at 1280x720 on Bölmələr & SLA');
    assert.equal(await page.locator('table thead th').count(), 6, 'SLA table must have exactly 6 columns');
    const slaBodyText = await page.textContent('body');
    assert.ok(!slaBodyText.includes('AzDOC qutusu') && !slaBodyText.includes('AzDOC-da aç'), 'Bölmələr & SLA must have ZERO AzDOC links');
    assert.ok(!slaBodyText.includes('doc_sorgu92'), 'SLA urgent rows must not expose raw DB IDs');
    await page.screenshot({ path: path.join(SHOT_DIR, '06_sla_1280x720.png') });

    await page.getByTestId('sla-unit-row-fac-fizika').click();
    await page.waitForSelector('[data-testid="filter-reset-btn"]');
    await page.getByTestId('toggle-advanced-filters-btn').click();
    await page.waitForSelector('[data-testid="filter-unit-select"]');
    const unitSelectVal = await page.getByTestId('filter-unit-select').inputValue();
    assert.equal(unitSelectVal, 'fac-fizika', 'Clicking SLA unit row must filter Relay inbox to fac-fizika');
    await page.getByTestId('filter-reset-btn').click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    console.log('[PASS 8/12] Bölmələr & SLA 6-column table, ZERO AzDOC links & Relay drill-down verified');

    // 9. Təhlükəsizlik: 4-card Fraud Showcase, Audit Drawer (HMAC verify + CSV) & Quarantine Release
    await page.getByTestId('nav-security').click();
    await page.waitForSelector('text=Zəncir bütövlüyü təsdiqlənib');
    await page.waitForSelector('[data-testid="fraud-showcase-section"]');
    await page.waitForSelector('[data-testid="fraud-open-doc_fraud_sig"]');
    const overflowSec = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowSec, false, 'Zero horizontal overflow at 1280x720 on Təhlükəsizlik');
    const secText = await page.textContent('body');
    for (const fn of ['saxta_imza_419.pdf', 'nazirlik_saxta_71.eml', 'saxta_fin_502.pdf', 'mektub_88.eml']) {
      assert.ok(secText.includes(fn), `Fraud showcase must include ${fn}`);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, '07_security_audit_1280x720.png') });

    await page.getByTestId('open-audit-drawer-btn').click();
    await page.waitForSelector('[data-testid="audit-drawer-panel"]');
    await page.getByRole('button', { name: /Bütövlüyü yoxla/ }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, '07b_audit_drawer_1280x720.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    const csvRes = await fetch(`${BASE}/api/audit/export`);
    assert.equal(csvRes.status, 200, 'CSV export must return 200');
    assert.ok((await csvRes.text()).includes('HMAC-SHA256'), 'CSV export must contain audit header');

    await page.getByTestId('fraud-open-doc_quar88').click();
    await page.waitForSelector('[data-testid="release-quarantine-btn"]');
    const quarViewText = await page.textContent('body');
    assert.ok(quarViewText.includes('Bloklanıb'), 'Quarantine inspector must display Bloklanıb lock');
    await page.getByTestId('release-quarantine-btn').click();
    await page.waitForTimeout(450);
    console.log('[PASS 9/12] Security Fraud showcase (4 cases), Audit drawer, HMAC verify, CSV export & Quarantine release verified');

    // 10. 3-Tab Ayarlar Modal: Auto-Route E2E (NEW docs only!), Görünüş (Compact Density), SSRF 400 block, Bağlantını yoxla & 2-Step Demo Reset
    const beforeAutoDocs = await (await fetch(`${BASE}/api/documents?folder=inbox`)).json();
    const inboxCountBeforeAuto = beforeAutoDocs.counts.inbox;

    await page.getByTestId('open-settings-btn').click();
    await page.waitForSelector('text=Avtomatik yönləndirmə (Auto-Route)');
    await page.getByTestId('settings-auto-route-toggle').click();
    await page.waitForSelector('[data-testid="auto-route-policy-box"]');
    await page.screenshot({ path: path.join(SHOT_DIR, '08_settings_policy_1280x720.png') });
    await page.getByTestId('settings-save-btn').click();
    await page.waitForTimeout(350);

    // Existing inbox docs MUST NOT be retroactively auto-routed!
    const afterEnableDocs = await (await fetch(`${BASE}/api/documents?folder=inbox`)).json();
    assert.equal(
      afterEnableDocs.counts.inbox,
      inboxCountBeforeAuto,
      `Enabling Auto-Route MUST NOT touch existing inbox docs (${inboxCountBeforeAuto} vs ${afterEnableDocs.counts.inbox})`
    );

    // Existing inbox doc inspector must clearly explain it arrived BEFORE auto-route was enabled!
    await page.getByTestId('nav-folder-inbox').click();
    await page.waitForSelector('[data-testid="queue-item-doc_org_nermin"]');
    await page.getByTestId('queue-item-doc_org_nermin').click();
    await page.waitForSelector('[data-testid="inspector-status-strip"]');
    const preAutoNote = await page.getByTestId('inspector-status-strip').textContent();
    assert.ok(
      preAutoNote.includes('aktivləşdirmədən əvvəl'),
      `Pre-existing inbox doc should explain why it stayed in inbox, got: ${preAutoNote}`
    );

    // Upload a NEW clean inquiry AFTER enabling Auto-Route -> MUST auto-route straight to Sent with reg_number & auto_routed=1!
    const autoFd = new FormData();
    const autoText =
      'BAKI DÖVLƏT UNİVERSİTETİNİN REKTORLUĞUNA\n' +
      'Müraciət: Bakı Dövlət Universitetinin Elmi Kitabxanasında yeni oxucu bileti və elektron kataloqa giriş imkanı barədə rəsmi məlumat verilməsini xahiş edirəm.\n' +
      'Hörmətlə, Rəhimova Günel. Tarix: 19.12.2026';
    autoFd.append(
      'files',
      new Blob([autoText], { type: 'text/plain' }),
      'auto_route_kitabxana_test.txt'
    );
    const autoIngestRes = await fetch(`${BASE}/api/documents/ingest`, {
      method: 'POST',
      body: autoFd,
    });
    assert.equal(autoIngestRes.status, 200);
    const autoIngestJson = await autoIngestRes.json();
    const autoDoc = autoIngestJson.processed?.[0];
    assert.ok(autoDoc, 'Auto-route test doc must process');
    assert.equal(autoDoc.folder, 'sent', `New eligible doc MUST auto-route to sent, got folder=${autoDoc.folder}, conf=${autoDoc.ai_confidence}`);
    assert.equal(autoDoc.auto_routed, 1, 'Auto-routed doc MUST have auto_routed=1');
    assert.ok(autoDoc.reg_number && autoDoc.reg_number.startsWith('VM-'), `Auto-routed doc must have VM- reg number, got ${autoDoc.reg_number}`);

    // Upload a NEW confidential M.7.13 complaint while Auto-Route is ON -> MUST NEVER auto-route!
    const heldFd = new FormData();
    const heldText =
      'MƏXFİ ŞİKAYƏT ƏRİZƏSİ\nBakı Dövlət Universitetinin Rektoruna.\n' +
      'Fizika fakültəsində imtahan zamanı qeyri-qanuni rüşvət və korrupsiya halı barədə məxfi şikayət edirəm. Adı çəkilən fakültəyə göndərilmədən birbaşa Rektorluq səviyyəsində araşdırılsın.';
    heldFd.append(
      'files',
      new Blob([heldText], { type: 'text/plain' }),
      'auto_route_held_m713.txt'
    );
    const heldRes = await fetch(`${BASE}/api/documents/ingest`, {
      method: 'POST',
      body: heldFd,
    });
    assert.equal(heldRes.status, 200);
    const heldDoc = (await heldRes.json()).processed?.[0];
    assert.equal(heldDoc.folder, 'inbox', 'M.7.13 confidential doc MUST NEVER auto-route');
    assert.equal(heldDoc.auto_routed, 0, 'Held doc MUST have auto_routed=0');

    // Verify auto-routed doc shows Avto badge in /sent and works with Avto quick filter!
    await page.getByTestId('nav-folder-sent').click();
    await page.waitForSelector(`[data-testid="queue-auto-badge-${autoDoc.id}"]`, { timeout: 8000 });
    await page.getByTestId(`queue-item-${autoDoc.id}`).click();
    await page.waitForSelector('[data-testid="inspector-status-strip"]');
    const sentAutoStrip = await page.getByTestId('inspector-status-strip').textContent();
    assert.ok(sentAutoStrip.includes('Avto-yönləndirmə'), `Sent inspector must show AI Auto-Route badge, got: ${sentAutoStrip}`);

    // Re-open Settings for Appearance, API, SSRF & Demo Reset checks
    await page.getByTestId('open-settings-btn').click();
    await page.waitForSelector('text=Avtomatik yönləndirmə (Auto-Route)');

    await page.getByTestId('settings-tab-appearance').click();
    await page.waitForSelector('[data-testid="settings-appearance-panel"]');
    await page.getByTestId('density-compact-btn').click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SHOT_DIR, '08b_settings_appearance_1280x720.png') });
    await page.getByTestId('density-comfortable-btn').click();

    await page.getByTestId('settings-tab-api').click();
    await page.waitForSelector('text=BDU Daxili Lokal Model URL');
    await page.screenshot({ path: path.join(SHOT_DIR, '09_settings_api_1280x720.png') });

    const urlInput = page.locator('input[placeholder*="192.168"]');
    await urlInput.fill('http://169.254.169.254/latest/meta-data');
    await page.getByRole('button', { name: 'Yadda saxla' }).click();
    await page.waitForTimeout(300);
    const modalText = await page.textContent('body');
    assert.ok(modalText.includes('lokal') || modalText.includes('LAN') || modalText.includes('icazə'), 'SSRF URL must show inline error');
    await urlInput.fill('');

    await page.getByRole('button', { name: /Bağlantını yoxla/ }).click();
    await page.waitForTimeout(1200);

    // Verify destructive DB wipe/reset buttons are permanently removed from UI!
    assert.equal(await page.getByTestId('demo-reset-btn').count(), 0, 'Demo Reset button must NOT exist in UI');
    assert.equal(await page.getByTestId('clear-all-docs-btn').count(), 0, 'Clear All button must NOT exist in UI');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await resetDemo();
    await page.goto(`${BASE}/inbox`, { waitUntil: 'networkidle' });
    console.log('[PASS 10/12] 3-Tab Ayarlar (Görünüş density, SSRF block, Bağlantını yoxla & zero DB wipe UI) verified');

    // 11. 3-Tier Responsive Layout (1024x768 Split-Screen Drawer & 390x844 Mobile Switcher) + Offline Simulation
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(350);
    await page.waitForSelector('[data-testid="queue-item-doc_erize1812"]');
    await page.getByTestId('queue-item-doc_erize1812').click();
    await page.waitForTimeout(250);
    const overflowMed = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowMed, false, 'Zero horizontal overflow at 1024x768 Medium split-screen');
    await page.waitForSelector('[data-testid="mobile-inspector-toggle"]');
    await page.getByTestId('mobile-inspector-toggle').click();
    await page.waitForSelector('[data-testid="inspector-drawer"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, '10_medium_splitscreen_1024x768.png') });
    await page.getByTestId('close-inspector-drawer-btn').click();
    await page.waitForTimeout(200);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.waitForSelector('[data-testid="mobile-pane-switcher"]');
    const overflowMob = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowMob, false, 'Zero horizontal overflow at 390x844 Narrow mobile layout');
    await page.setViewportSize({ width: 1280, height: 720 });

    const patchOff = await fetch(`${BASE}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offline_simulation: true }),
    });
    assert.equal(patchOff.status, 200);
    const offRes = await fetch(`${BASE}/api/upload`, {
      method: 'POST',
      headers: {
        'x-relay-intake-key': process.env.RELAY_INTAKE_KEY || '',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        filename: 'offline_test.txt',
        text: 'Kimya fakültəsi tələbəsi laboratoriya reaktivləri barədə ərizə.',
      }),
    });
    const offJson = await offRes.json();
    assert.equal(offJson.document.ai_provider_tier, 'tier3_offline', 'Offline simulation must force tier3_offline');
    assert.equal(offJson.document.final_unit_id, 'fac-kimya', 'Offline classifier must route to fac-kimya');
    await resetDemo();
    console.log('[PASS 11/12] 3-Tier Responsive (1024x768 Drawer + 390x844 Switcher) & Offline simulation verified');

    // 12. Zero console/page errors across entire E2E run
    const unexpectedErrors = consoleErrors.filter((e) => !e.includes('status of 400'));
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.equal(unexpectedErrors.length, 0, `Unexpected console errors: ${unexpectedErrors.join('; ')}`);
    console.log('[PASS 12/12] Zero uncaught page errors and zero unexpected console errors across all screens!');

    await context.close();
  } finally {
    await browser.close();
    await resetDemo();
  }
  } finally {
    stopIsolatedServer();
  }

  console.log('=== ALL 12/12 RELAY v7 PLAYWRIGHT E2E SUITES PASSED! ===');
  console.log(`Screenshots saved in: ${SHOT_DIR}`);
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});

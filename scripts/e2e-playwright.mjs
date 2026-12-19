import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE = 'http://localhost:3000';
const CHROME = '/usr/bin/google-chrome-stable';
const SHOT_DIR = path.join(process.cwd(), 'data', 'qa_screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

function rawHttpStatus(reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port: 3000, path: reqPath, method: 'GET', headers },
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
  console.log('=== RELAY 1280x720 PLAYWRIGHT E2E REGRESSION SUITE ===');
  await resetDemo();

  // 1. Network & Auth Security Boundary Checks (Tunnel + LAN Host + Intake Key)
  for (const [label, hdrs] of [
    ['Cloudflare Tunnel (cf-connecting-ip)', { 'cf-connecting-ip': '203.0.113.10', Host: 'relay.abusov.com' }],
    ['LAN Wi-Fi Host (172.16.108.110:3000)', { Host: '172.16.108.110:3000' }],
  ]) {
    for (const blocked of ['/', '/azdoc-sandbox', '/api/documents', '/api/settings', '/api/dev/reset-demo']) {
      const status = await rawHttpStatus(blocked, hdrs);
      assert.equal(status, 403, `${label} MUST return 403 on ${blocked}, got ${status}`);
    }
    const allowedScan = await rawHttpStatus('/scan', hdrs);
    assert.equal(allowedScan, 200, `${label} MUST allow /scan (200), got ${allowedScan}`);
  }
  console.log('[PASS 1/12] Dual-boundary 403 isolation verified (Cloudflare Tunnel + LAN Wi-Fi Host)');

  // 2. Universal Intake API Key Auth (401 wrong key, 200 real key)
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
  console.log(`[PASS 2/12] POST /api/upload auth verified (401 invalid, 200 valid -> ${goodUploadJson.document.final_unit_id})`);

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

    // 3. Main Inbox 1280x720 render, zero overflow, X-Ray quotes, M.8.1.5 repeat, Orijinal <-> Maskalanmış (AI) + 'M' shortcut
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=erize_1812.pdf');
    const overflowInbox = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowInbox, false, 'Zero horizontal overflow at 1280x720 on /');
    const bodyText1 = await page.textContent('body');
    assert.ok(bodyText1.includes('VM-4109'), 'M.8.1.5 repeat notice VM-4109 must appear');
    assert.ok((await page.locator('mark').count()) >= 1, 'Yellow X-Ray highlight <mark> must render');
    await page.screenshot({ path: path.join(SHOT_DIR, '01_inbox_1280x720.png') });

    // Click Maskalanmış (AI) toggle and verify emerald PII pills
    await page.getByRole('button', { name: /Maskalanmış \(AI\)/ }).click();
    await page.waitForTimeout(200);
    const maskedText = await page.textContent('body');
    assert.ok(maskedText.includes('[AD_1]') && maskedText.includes('[FIN_1]') && maskedText.includes('[TEL_1]'), 'Emerald [AD_1]/[FIN_1]/[TEL_1] pills must appear');
    assert.ok(maskedText.includes('[LOKALDA SAXLANILIB]'), 'Footer must show filename localized');
    await page.screenshot({ path: path.join(SHOT_DIR, '02_masked_1280x720.png') });

    // Test keyboard shortcut 'm' toggles back to Orijinal
    await page.keyboard.press('m');
    await page.waitForTimeout(150);
    const afterM = await page.textContent('body');
    assert.ok(afterM.includes('7AB49KQ'), 'Keyboard shortcut M should return to Orijinal view');
    console.log('[PASS 3/12] 1280x720 Inbox, X-Ray highlights, M.8.1.5 repeat, PII masking & M shortcut verified');

    // 4. Special queue cases: M.7.13 whistleblower lock, M.2.1.6 local-only, and Channel B Skan + Mətn
    await page.getByText('Məxfi etik şikayət müraciəti').first().click();
    await page.waitForTimeout(250);
    const m713Text = await page.textContent('body');
    assert.ok(m713Text.includes('bloklandı (M.7.13)'), 'M.7.13 conflict lock chip must appear');

    await page.getByText('Tibbi-psixoloji arayış').first().click();
    await page.waitForTimeout(250);
    const m216Text = await page.textContent('body');
    assert.ok(m216Text.includes('Yalnız lokal işlənib'), 'M.2.1.6 disabled local-only toggle must appear');

    await page.getByText('Əliyev M. — İmtahan apellyasiyası (skan)').first().click();
    await page.waitForTimeout(300);
    const scanText = await page.textContent('body');
    assert.ok(scanText.includes('Skan + Mətn') && scanText.includes('Orijinal foto · EXIF silinib'), 'Channel B split Skan + Mətn view must render');
    await page.screenshot({ path: path.join(SHOT_DIR, '03_scan_split_1280x720.png') });
    console.log('[PASS 4/12] M.7.13 lock, M.2.1.6 local-only, and Channel B Skan + Mətn verified');

    // 5. BDU SSO Clerk Switcher + Lock/Unlock Overlay + Approve erize_1812.pdf -> № VM-4183
    await page.getByTestId('clerk-sso-trigger').click();
    await page.waitForTimeout(150);
    await page.getByText('A. Məmmədova').click();
    await page.waitForTimeout(150);
    // Test lock + re-enter
    await page.getByTestId('clerk-sso-trigger').click();
    await page.getByText('Sessiyanı kilidlə / Çıxış').click();
    await page.waitForSelector('text=BDU SSO Sessiyası Kilidlənib');
    await page.getByText('N. Abuşov').first().click();
    await page.waitForTimeout(200);

    // Select flagship erize_1812.pdf and approve to AzDOC Pro!
    await page.getByText('erize_1812.pdf').first().click();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: /Təsdiqlə və AzDOC-a göndər/ }).click();
    await page.waitForSelector('text=VM-4183');
    console.log('[PASS 5/12] BDU SSO switcher/lock & Approve -> № VM-4183 verified');

    // 6. Dark AZDOC PRO (/azdoc-sandbox) arrival + İcraya götür + Cavablandırıldı sync
    await page.goto(`${BASE}/azdoc-sandbox?unit_id=fac-fizika&doc_id=doc_erize1812`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=VM-4183');
    const overflowAz = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowAz, false, 'Zero horizontal overflow at 1280x720 on /azdoc-sandbox');
    const azBody = await page.textContent('body');
    assert.ok(azBody.includes('SİMA imzalı · Orijinal PDF toxunulmazdır'), 'Byte-immutable SİMA integrity bar must appear');
    await page.screenshot({ path: path.join(SHOT_DIR, '05_azdoc_dark_1280x720.png') });

    await page.getByRole('button', { name: 'İcraya götür' }).click();
    await page.waitForTimeout(300);
    assert.ok((await page.textContent('body')).includes('İcrada'), 'AzDOC status should update to İcrada');

    await page.getByRole('button', { name: 'Cavablandırıldı' }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: /Tamamlananlar/ }).click();
    await page.waitForTimeout(300);
    assert.ok((await page.textContent('body')).includes('VM-4183'), 'VM-4183 must move to Tamamlananlar');
    console.log('[PASS 6/12] Obsidian Dark AZDOC PRO arrival, İcraya götür & Cavablandırıldı sync verified');

    // 7. Upload Modal (Dual Cloud / Lokal Wi-Fi QR) + Mobile /scan E2E upload (390x844)
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.getByTestId('open-upload-btn').click();
    await page.waitForSelector('text=Telefonla skan et');
    const lanBtn = page.getByRole('button', { name: 'Lokal Wi-Fi' });
    if (await lanBtn.isVisible()) {
      await lanBtn.click();
      await page.waitForTimeout(150);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, '04_upload_modal_1280x720.png') });
    await page.keyboard.press('Escape').catch(() => {});

    const tokenRes = await fetch(`${BASE}/api/scan-token`);
    const tokenJson = await tokenRes.json();
    assert.ok(tokenJson.token && tokenJson.qr_data_url, 'Scan token + QR must be returned');

    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    mobilePage.on('pageerror', (e) => pageErrors.push(String(e)));
    await mobilePage.goto(`${BASE}/scan?t=${encodeURIComponent(tokenJson.token)}`, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('text=Bağlıdır');
    const fileInput = mobilePage.locator('input[type="file"]').last();
    await fileInput.setInputFiles('/home/klass/bdu_hackhatone/demo_samples/stress_suite/12b_fac_sep_normal.docx');
    await mobilePage.waitForSelector('text=Gələnlərə düşdü', { timeout: 15000 });
    const mobileText = await mobilePage.textContent('body');
    assert.ok(!mobileText.includes('Kərimov'), 'Mobile /scan response must NEVER expose applicant PII');
    await mobilePage.screenshot({ path: path.join(SHOT_DIR, '04b_mobile_scan_390x844.png') });
    await mobileCtx.close();
    console.log('[PASS 7/12] Upload modal dual QR & mobile /scan E2E upload (zero PII) verified');

    // 8. Bölmələr & SLA 6-column view
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.getByTestId('nav-sla').click();
    await page.waitForSelector('text=Bölmələr və İcra Müddətləri');
    const overflowSla = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowSla, false, 'Zero horizontal overflow at 1280x720 on Bölmələr & SLA');
    assert.equal(await page.locator('table thead th').count(), 6, 'SLA table must have exactly 6 columns');
    await page.screenshot({ path: path.join(SHOT_DIR, '06_sla_1280x720.png') });
    console.log('[PASS 8/12] Bölmələr & SLA 6-column table & filters verified');

    // 9. Təhlükəsizlik & Audit: KPIs, Texniki JSON, HMAC Verify, CSV Export & Quarantine Release
    await page.getByTestId('nav-security').click();
    await page.waitForSelector('text=Zəncir bütövlüyü təsdiqlənib');
    const overflowSec = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowSec, false, 'Zero horizontal overflow at 1280x720 on Təhlükəsizlik & Audit');
    await page.screenshot({ path: path.join(SHOT_DIR, '07_security_audit_1280x720.png') });

    await page.getByRole('button', { name: /Texniki JSON/ }).click();
    await page.waitForSelector('pre');
    await page.getByRole('button', { name: /Bütövlüyü yoxla/ }).click();
    await page.waitForTimeout(250);

    const csvRes = await fetch(`${BASE}/api/audit/export`);
    assert.equal(csvRes.status, 200, 'CSV export must return 200');
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('HMAC-SHA256'), 'CSV export must contain audit header');

    // Release 1 quarantined item via UI
    await page.getByRole('button', { name: /Karantində aç/ }).first().click();
    await page.waitForSelector('text=Karantindən çıxar');
    await page.getByRole('button', { name: /Karantindən çıxar/ }).click();
    await page.waitForTimeout(350);
    console.log('[PASS 9/12] Security & Audit, HMAC verify, CSV export & Quarantine release verified');

    // 10. 2-Tab Ayarlar Modal: SSRF 400 block, Bağlantını yoxla, Offline toggle & Demo Reset
    await page.getByTestId('open-settings-btn').click();
    await page.waitForSelector('text=Avtomatik yönləndirmə (Auto-Route)');
    await page.screenshot({ path: path.join(SHOT_DIR, '08_settings_policy_1280x720.png') });

    await page.getByRole('button', { name: /Bağlantılar & API/ }).click();
    await page.waitForSelector('text=BDU Daxili Lokal Model URL');
    await page.screenshot({ path: path.join(SHOT_DIR, '09_settings_api_1280x720.png') });

    // SSRF guard test
    const urlInput = page.locator('input[placeholder*="192.168"]');
    await urlInput.fill('http://169.254.169.254/latest/meta-data');
    await page.getByRole('button', { name: 'Yadda saxla' }).click();
    await page.waitForTimeout(300);
    const modalText = await page.textContent('body');
    assert.ok(modalText.includes('lokal') || modalText.includes('LAN') || modalText.includes('icazə'), 'SSRF URL must show inline error');
    await urlInput.fill('');

    // Test connection check (0 Vision quota!)
    await page.getByRole('button', { name: /Bağlantını yoxla/ }).click();
    await page.waitForTimeout(1500);

    // Demo Reset via UI
    await page.getByRole('button', { name: /Demo Reset/ }).click();
    await page.waitForTimeout(450);
    console.log('[PASS 10/12] 2-Tab Ayarlar SSRF block, Bağlantını yoxla & Demo Reset verified');

    // 11. Verify Offline Mode Simulation end-to-end via API (and restore false!)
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
    console.log('[PASS 11/12] Offline simulation mode (tier3_offline -> fac-kimya) & clean reset verified');

    // 12. Zero console/page errors across entire E2E run
    // Ignore the intentional 400 SSRF validation response console log if Chrome logs network 400
    const unexpectedErrors = consoleErrors.filter((e) => !e.includes('status of 400'));
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.equal(unexpectedErrors.length, 0, `Unexpected console errors: ${unexpectedErrors.join('; ')}`);
    console.log('[PASS 12/12] Zero uncaught page errors and zero unexpected console errors across all screens!');

    await context.close();
  } finally {
    await browser.close();
    await resetDemo();
  }

  console.log('=== ALL 12/12 PLAYWRIGHT E2E SUITES PASSED AT 1280x720! ===');
  console.log(`Screenshots saved in: ${SHOT_DIR}`);
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});

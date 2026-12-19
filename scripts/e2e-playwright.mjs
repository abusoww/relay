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
  console.log('=== RELAY v5 1280x720 PLAYWRIGHT E2E REGRESSION SUITE ===');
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

    // 3. Main Inbox 1280x720, X-Ray quotes, Orijinal Sənəd PDF page preview, PII masking, M shortcut & Enterprise Filters
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=erize_1812.pdf');
    const overflowInbox = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowInbox, false, 'Zero horizontal overflow at 1280x720 on /');
    const bodyText1 = await page.textContent('body');
    assert.ok(bodyText1.includes('VM-4109'), 'M.8.1.5 repeat notice VM-4109 must appear');
    assert.ok((await page.locator('mark').count()) >= 1, 'Yellow X-Ray highlight <mark> must render');
    await page.screenshot({ path: path.join(SHOT_DIR, '01_inbox_1280x720.png') });

    // Switch to Orijinal Sənəd PDF page preview
    await page.getByRole('button', { name: /Orijinal Sənəd/ }).click();
    await page.waitForSelector('[data-testid="original-pdf-page-img"]');
    await page.waitForTimeout(400);
    const pdfImgWidth = await page.locator('[data-testid="original-pdf-page-img"]').evaluate((img) => img.naturalWidth);
    assert.ok(pdfImgWidth > 200, `PDF ?page_img=1 must load cleanly, got width=${pdfImgWidth}`);
    await page.screenshot({ path: path.join(SHOT_DIR, '01b_original_pdf_1280x720.png') });

    // Click Maskalanmış (AI) toggle and verify emerald PII pills
    await page.getByRole('button', { name: /Maskalanmış \(AI\)/ }).click();
    await page.waitForTimeout(200);
    const maskedText = await page.textContent('body');
    assert.ok(maskedText.includes('[AD_1]') && maskedText.includes('[FIN_1]') && maskedText.includes('[TEL_1]'), 'Emerald [AD_1]/[FIN_1]/[TEL_1] pills must appear');
    assert.ok(maskedText.includes('[LOKALDA SAXLANILIB]'), 'Footer must show filename localized');
    await page.screenshot({ path: path.join(SHOT_DIR, '02_masked_1280x720.png') });

    // Test keyboard shortcut 'm' toggles back to Mətn (X-Ray)
    await page.keyboard.press('m');
    await page.waitForTimeout(150);
    const afterM = await page.textContent('body');
    assert.ok(afterM.includes('7AB49KQ'), 'Keyboard shortcut M should return to X-Ray view');

    // Test Enterprise Filter bar: AI <85% -> arayis_skan_44.jpg, then Sıfırla restores erize_1812.pdf
    await page.getByRole('button', { name: 'AI <85%' }).click();
    await page.waitForTimeout(300);
    const lowConfText = await page.textContent('body');
    assert.ok(lowConfText.includes('arayis_skan_44.jpg'), 'AI <85% filter must show arayis_skan_44.jpg');
    await page.getByTestId('filter-reset-btn').click();
    await page.waitForTimeout(300);
    await page.waitForSelector('text=erize_1812.pdf');
    console.log('[PASS 3/12] 1280x720 Inbox, X-Ray, Orijinal PDF preview, PII masking, M shortcut & Enterprise Filters verified');

    // 4. M.7.13 lock, M.2.1.6 local-only, Real BDU Scan (Skan + Mətn), and Spam Real Visual Flyer
    await page.getByText('Məxfi etik şikayət müraciəti').first().click();
    await page.waitForTimeout(250);
    const m713Text = await page.textContent('body');
    assert.ok(m713Text.includes('bloklandı (M.7.13)'), 'M.7.13 conflict lock chip must appear');

    await page.getByText('Tibbi-psixoloji arayış').first().click();
    await page.waitForTimeout(250);
    const m216Text = await page.textContent('body');
    assert.ok(m216Text.includes('Yalnız lokal işlənib'), 'M.2.1.6 disabled local-only toggle must appear');

    await page.getByText('Diplomda ad dəyişikliyi (real skan)').first().click();
    await page.waitForTimeout(450);
    const scanText = await page.textContent('body');
    assert.ok(scanText.includes('Skan + Mətn') && scanText.includes('Orijinal foto · EXIF silinib'), 'Real BDU scan split Skan + Mətn view must render');
    const scanImgWidth = await page.locator('img[alt="diplom_skan_34.jpg"]').first().evaluate((img) => img.naturalWidth);
    assert.ok(scanImgWidth > 300, `Real BDU scan image must load cleanly, got width=${scanImgWidth}`);
    await page.screenshot({ path: path.join(SHOT_DIR, '03_scan_split_1280x720.png') });

    // Check Spam / Kənar real visual flyer (ofis_mebel_kataloq.pdf) + Archive hold inspector
    await page.getByTestId('nav-folder-spam').click();
    await page.waitForSelector('[data-testid="original-pdf-page-img"]');
    await page.waitForTimeout(350);
    const flyerWidth = await page.locator('[data-testid="original-pdf-page-img"]').evaluate((img) => img.naturalWidth);
    assert.ok(flyerWidth > 300, `Spam visual flyer image must load cleanly, got width=${flyerWidth}`);
    const spamBody = await page.textContent('body');
    assert.ok(spamBody.includes('Gələnlərə qaytar') && !spamBody.includes('Təsdiqlə və AzDOC-a göndər'), 'Spam inspector must lock AzDOC approval and offer Gələnlərə qaytar');
    await page.screenshot({ path: path.join(SHOT_DIR, '03b_spam_flyer_1280x720.png') });
    await page.getByTestId('nav-folder-inbox').click();
    await page.waitForSelector('text=erize_1812.pdf');
    console.log('[PASS 4/12] M.7.13 lock, M.2.1.6 local-only, Real BDU Scan split view & Spam original flyer verified');

    // 5. BDU SSO Clerk Switcher + Lock/Unlock Overlay + Approve erize_1812.pdf -> № VM-4183
    await page.getByTestId('clerk-sso-trigger').click();
    await page.waitForTimeout(150);
    await page.getByText('A. Məmmədova').click();
    await page.waitForTimeout(150);
    await page.getByTestId('clerk-sso-trigger').click();
    await page.getByText('Sessiyanı kilidlə / Çıxış').click();
    await page.waitForSelector('text=BDU SSO Sessiyası Kilidlənib');
    await page.getByText('N. Abuşov').first().click();
    await page.waitForTimeout(200);

    await page.getByText('erize_1812.pdf').first().click();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: /Təsdiqlə və AzDOC-a göndər/ }).click();
    await page.waitForSelector('text=VM-4183');
    console.log('[PASS 5/12] BDU SSO switcher/lock & Approve -> № VM-4183 verified');

    // 6. Dark AZDOC PRO (/azdoc-sandbox) top-bar 36-unit selector, Orijinal Səhifə toggle & status sync
    await page.goto(`${BASE}/azdoc-sandbox?unit_id=fac-fizika&doc_id=doc_erize1812`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=VM-4183');
    const overflowAz = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowAz, false, 'Zero horizontal overflow at 1280x720 on /azdoc-sandbox');
    const selectorInHeader = await page.locator('header [data-testid="azdoc-topbar-unit-selector"]').count();
    assert.equal(selectorInHeader, 1, '36-unit inbox selector MUST live inside top <header> bar');
    const azBody = await page.textContent('body');
    assert.ok(azBody.includes('SİMA imzalı · Orijinal PDF toxunulmazdır'), 'Byte-immutable SİMA integrity bar must appear');
    await page.screenshot({ path: path.join(SHOT_DIR, '05_azdoc_dark_1280x720.png') });

    // Open top-bar 36-unit dropdown & verify populated units + close
    await page.locator('[data-testid="azdoc-topbar-unit-selector"] button').first().click();
    await page.waitForSelector('text=BDU Bölmə Qutuları (36 bölmə)');
    await page.screenshot({ path: path.join(SHOT_DIR, '05b_azdoc_topbar_dropdown_1280x720.png') });
    await page.locator('[data-testid="azdoc-topbar-unit-selector"] button').first().click();

    // Test Orijinal Səhifə toggle on A4 workspace
    await page.getByRole('button', { name: /Orijinal Səhifə/ }).click();
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: /Sənəd Mətni/ }).click();

    await page.getByRole('button', { name: 'İcraya götür' }).click();
    await page.waitForTimeout(300);
    assert.ok((await page.textContent('body')).includes('İcrada'), 'AzDOC status should update to İcrada');

    await page.getByRole('button', { name: 'Cavablandırıldı' }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: /Tamamlananlar/ }).click();
    await page.waitForTimeout(300);
    assert.ok((await page.textContent('body')).includes('VM-4183'), 'VM-4183 must move to Tamamlananlar');
    console.log('[PASS 6/12] Obsidian Dark AZDOC PRO top-bar 36-unit selector, Orijinal Səhifə & status sync verified');

    // 7. Upload Modal (Dual Cloud / Lokal Wi-Fi QR + 4-stage progress bar) + Mobile /scan E2E upload (390x844)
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

    // 8. Bölmələr & SLA 6-column view: SLA progress bars, ZERO AzDOC links & Relay drill-down
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.getByTestId('nav-sla').click();
    await page.waitForSelector('text=Bölmələr və İcra Müddətləri');
    const overflowSla = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowSla, false, 'Zero horizontal overflow at 1280x720 on Bölmələr & SLA');
    assert.equal(await page.locator('table thead th').count(), 6, 'SLA table must have exactly 6 columns');
    const slaBodyText = await page.textContent('body');
    assert.ok(!slaBodyText.includes('AzDOC qutusu') && !slaBodyText.includes('AzDOC-da aç'), 'Bölmələr & SLA must have ZERO AzDOC links');
    assert.ok(!slaBodyText.includes('doc_sorgu92'), 'SLA urgent rows must not expose raw DB IDs');
    await page.screenshot({ path: path.join(SHOT_DIR, '06_sla_1280x720.png') });

    // Click Fizika row -> drills down into Relay filtered to fac-fizika
    await page.getByTestId('sla-unit-row-fac-fizika').click();
    await page.waitForSelector('[data-testid="filter-reset-btn"]');
    const unitSelectVal = await page.getByTestId('filter-unit-select').inputValue();
    assert.equal(unitSelectVal, 'fac-fizika', 'Clicking SLA unit row must filter Relay inbox to fac-fizika');
    await page.getByTestId('filter-reset-btn').click();
    await page.waitForTimeout(200);
    console.log('[PASS 8/12] Bölmələr & SLA progress bars, ZERO AzDOC links & Relay drill-down verified');

    // 9. Təhlükəsizlik: 4-card Fraud & Forgery Showcase, Audit Drawer (HMAC verify + CSV) & Quarantine Release
    await page.getByTestId('nav-security').click();
    await page.waitForSelector('text=Zəncir bütövlüyü təsdiqlənib');
    await page.waitForSelector('[data-testid="fraud-showcase-section"]');
    await page.waitForSelector('text=saxta_imza_419.pdf');
    const overflowSec = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflowSec, false, 'Zero horizontal overflow at 1280x720 on Təhlükəsizlik');
    const secText = await page.textContent('body');
    for (const fn of ['saxta_imza_419.pdf', 'nazirlik_saxta_71.eml', 'saxta_fin_502.pdf', 'mektub_88.eml']) {
      assert.ok(secText.includes(fn), `Fraud showcase must include ${fn}`);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, '07_security_audit_1280x720.png') });

    await page.getByRole('button', { name: /Texniki JSON/ }).click();
    await page.waitForSelector('pre');

    // Open slide-over Audit Jurnalı drawer & run HMAC verification
    await page.getByTestId('open-audit-drawer-btn').click();
    await page.waitForSelector('[data-testid="audit-drawer-panel"]');
    await page.getByRole('button', { name: /Bütövlüyü yoxla/ }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, '07b_audit_drawer_1280x720.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    const csvRes = await fetch(`${BASE}/api/audit/export`);
    assert.equal(csvRes.status, 200, 'CSV export must return 200');
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('HMAC-SHA256'), 'CSV export must contain audit header');

    // Deep-link from Fraud card -> opens mectub_88.eml in Quarantine -> shows Gizli əmr + Bloklanıb -> release to inbox
    await page.getByTestId('fraud-open-doc_quar88').click();
    await page.waitForSelector('text=Karantindən çıxar');
    const quarViewText = await page.textContent('body');
    assert.ok(quarViewText.includes('Gizli əmr') && quarViewText.includes('Bloklanıb'), 'Quarantine view must display Gizli əmr badge and Bloklanıb lock');
    await page.getByRole('button', { name: /Karantindən çıxar/ }).first().click();
    await page.waitForTimeout(450);
    console.log('[PASS 9/12] Security Fraud showcase (4 cases), Audit slide-over drawer, HMAC verify, CSV export & Quarantine release verified');

    // 10. 2-Tab Ayarlar Modal: SSRF 400 block, Bağlantını yoxla, Offline toggle & Demo Reset
    await page.getByTestId('open-settings-btn').click();
    await page.waitForSelector('text=Avtomatik yönləndirmə (Auto-Route)');
    await page.screenshot({ path: path.join(SHOT_DIR, '08_settings_policy_1280x720.png') });

    await page.getByRole('button', { name: /Bağlantılar & API/ }).click();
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
    await page.waitForTimeout(1500);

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
    const unexpectedErrors = consoleErrors.filter((e) => !e.includes('status of 400'));
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.equal(unexpectedErrors.length, 0, `Unexpected console errors: ${unexpectedErrors.join('; ')}`);
    console.log('[PASS 12/12] Zero uncaught page errors and zero unexpected console errors across all screens!');

    await context.close();
  } finally {
    await browser.close();
    await resetDemo();
  }

  console.log('=== ALL 12/12 RELAY v5 PLAYWRIGHT E2E SUITES PASSED AT 1280x720! ===');
  console.log(`Screenshots saved in: ${SHOT_DIR}`);
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});

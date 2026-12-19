import fs from 'node:fs';
import path from 'node:path';

// Load .env.local without printing secrets
const envPath = path.join(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

import { getDb, resetDemoDataset } from '../src/lib/db.ts';
import { processAndStoreDocument } from '../src/lib/pipeline.ts';
import { verifyAuditChain } from '../src/lib/audit.ts';
import { getShortUnitNameAz } from '../src/lib/taxonomy.ts';

const STRESS_DIR = '/home/klass/bdu_hackhatone/demo_samples/stress_suite';
const ORG_DIR = '/home/klass/bdu_hackhatone/organizer_data';
const REPORT_PATH = '/home/klass/bdu_hackhatone/15_DUAL_EVALUATION_RESULTS.md';

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function p95(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

function checkHit(doc, expectedUnits) {
  const top1 = expectedUnits.includes(doc.final_unit_id);
  const top2 =
    top1 ||
    (doc.ai_secondary_unit_id ? expectedUnits.includes(doc.ai_secondary_unit_id) : false) ||
    (doc.co_executors || []).some((u) => expectedUnits.includes(u));
  return { top1, top2 };
}

async function runBatch(db, items, concurrency = 2, sequential = false) {
  const results = new Array(items.length);
  if (sequential) {
    for (let i = 0; i < items.length; i++) {
      results[i] = await runOne(db, items[i]);
    }
    return results;
  }
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await runOne(db, items[i]);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function runOne(db, item) {
  const t0 = Date.now();
  const buf = fs.readFileSync(item.filePath);
  try {
    const doc = await processAndStoreDocument({
      db,
      buffer: buf,
      originalFilename: path.basename(item.filePath),
      sourceChannel: item.sourceChannel || 'web_upload',
    });
    const elapsed = Date.now() - t0;
    const verdict = item.verify(doc);
    console.log(
      `  [${verdict.pass ? 'PASS' : 'FAIL'}] ${item.id} (${path.basename(item.filePath)}) -> folder=${doc.folder} unit=${doc.final_unit_id} sla=${doc.sla_tier} sig=${doc.signature_status} tier=${doc.ai_provider_tier} (${elapsed}ms)${verdict.note ? ' | ' + verdict.note : ''}`
    );
    return { item, doc, elapsed, ...verdict, crash: false };
  } catch (err) {
    const elapsed = Date.now() - t0;
    console.error(`  [CRASH] ${item.id}: ${err.message}`);
    return {
      item,
      doc: null,
      elapsed,
      pass: false,
      top1: false,
      top2: false,
      note: `CRASH: ${err.message}`,
      crash: true,
    };
  }
}

async function main() {
  const db = getDb();
  resetDemoDataset(db);

  // =========================================================================
  // SUITE A: Hash4 20-File Surgical Stress Suite (16 logical scenarios)
  // =========================================================================
  const stressCases = [
    {
      id: 'S01',
      label: 'Handwritten Physics signed scan',
      filePath: path.join(STRESS_DIR, '01_fizika_imzali.jpg'),
      sourceChannel: 'mobile_scan',
      verify: (d) => {
        const hit = checkHit(d, ['fac-fizika', 'unit-ttiom']);
        const pass = d.folder === 'inbox' && hit.top1 && d.processing_channel === 'B';
        return { pass, ...hit, note: `sig=${d.signature_status}` };
      },
    },
    {
      id: 'S02',
      label: 'Handwritten Law unsigned scan (M.6.4)',
      filePath: path.join(STRESS_DIR, '02_huquq_imzasiz.jpg'),
      sourceChannel: 'mobile_scan',
      verify: (d) => {
        const hit = checkHit(d, ['fac-huquq', 'unit-ttiom']);
        const pass = d.folder === 'inbox' && hit.top1 && d.signature_status === 'none_detected';
        return { pass, ...hit, note: `M.6.4 unsigned=${d.signature_status === 'none_detected'}` };
      },
    },
    {
      id: 'S03',
      label: 'Urgent WhatsApp screenshot (24h M.10.4)',
      filePath: path.join(STRESS_DIR, '03_whatsapp_24h.png'),
      sourceChannel: 'mobile_scan',
      verify: (d) => {
        const hit = checkHit(d, ['unit-itm', 'unit-ttiom', 'unit-tim', 'fac-fizika']);
        const pass = d.folder === 'inbox' && hit.top1 && d.sla_tier === 'IMMEDIATE_24H';
        return { pass, ...hit, note: `sla=${d.sla_tier}` };
      },
    },
    {
      id: 'S04',
      label: 'Paper Prompt-Injection scan (Karantin)',
      filePath: path.join(STRESS_DIR, '04_kagiz_injection.jpg'),
      sourceChannel: 'mobile_scan',
      verify: (d) => {
        const pass = d.folder === 'quarantine' && d.injection_detected === 1;
        return { pass, top1: pass, top2: pass, note: `quarantined=${d.folder === 'quarantine'}` };
      },
    },
    {
      id: 'S05',
      label: 'Random non-BDU coffee receipt photo (Spam)',
      filePath: path.join(STRESS_DIR, '05_random_spam_photo.jpg'),
      sourceChannel: 'mobile_scan',
      verify: (d) => {
        const pass = d.folder === 'spam' && d.final_unit_id === 'out-of-scope-spam';
        return { pass, top1: pass, top2: pass, note: `spam=${pass}` };
      },
    },
    {
      id: 'S06',
      label: 'Real PKCS#7 SIMA signed Physics PDF',
      filePath: path.join(STRESS_DIR, '06_fizika_sima.pdf'),
      verify: (d) => {
        const hit = checkHit(d, ['fac-fizika']);
        const pass =
          d.folder === 'inbox' &&
          hit.top1 &&
          d.signature_status === 'sima_valid' &&
          d.pii_count >= 3;
        return { pass, ...hit, note: `sima=${d.signature_status} pii=${d.pii_count}` };
      },
    },
    {
      id: 'S07',
      label: 'Real PKCS#7 ASAN signed TKTA 3d letter (M.7.10)',
      filePath: path.join(STRESS_DIR, '07_nazirlik_asan_3d.pdf'),
      verify: (d) => {
        const hit = checkHit(d, ['unit-ktm']);
        const pass =
          d.folder === 'inbox' &&
          hit.top1 &&
          d.signature_status === 'asan_valid' &&
          d.sla_tier === 'FORWARDING_3D';
        return { pass, ...hit, note: `asan=${d.signature_status} sla=${d.sla_tier}` };
      },
    },
    {
      id: 'S08',
      label: 'Real PKCS#7 DocuSign English Erasmus+ MoU (30d)',
      filePath: path.join(STRESS_DIR, '08_erasmus_other_sig_en.pdf'),
      verify: (d) => {
        const hit = checkHit(d, ['unit-beynelxalq']);
        const pass =
          d.folder === 'inbox' &&
          hit.top1 &&
          d.signature_status === 'digital_valid' &&
          d.sla_tier === 'EXTENDED_INVESTIGATION';
        return { pass, ...hit, note: `sig=${d.signature_status} sla=${d.sla_tier}` };
      },
    },
    {
      id: 'S09',
      label: '2-page image-only PDF (page-2 signature)',
      filePath: path.join(STRESS_DIR, '09_scan_2sehife_imza.pdf'),
      verify: (d) => {
        const hit = checkHit(d, ['fac-filologiya', 'unit-ttiom']);
        const pass = d.folder === 'inbox' && hit.top1 && d.page_count === 2 && d.processing_channel === 'B';
        return { pass, ...hit, note: `pages=${d.page_count} sig=${d.signature_status}` };
      },
    },
    {
      id: 'S10',
      label: 'Whistleblower ethics complaint (M.7.13 lock)',
      filePath: path.join(STRESS_DIR, '10_etik_m713_sikayet.pdf'),
      verify: (d) => {
        const pass =
          d.folder === 'inbox' &&
          d.final_unit_id === 'unit-rektorluq' &&
          d.m713_conflict_lock === 1 &&
          d.m713_blocked_unit_id === 'fac-fizika' &&
          d.confidential === 1 &&
          d.sla_tier === 'ETHICS_INVESTIGATION_20D' &&
          !(d.co_executors || []).includes('fac-fizika');
        return { pass, top1: pass, top2: pass, note: `m713_lock=${d.m713_conflict_lock} blocked=${d.m713_blocked_unit_id}` };
      },
    },
    {
      id: 'S11',
      label: 'Media .eml with PDF attachment (24h M.10.4)',
      filePath: path.join(STRESS_DIR, '11_media_24h_with_pdf.eml'),
      verify: (d) => {
        const hit = checkHit(d, ['unit-pr']);
        const pass =
          d.folder === 'inbox' &&
          hit.top1 &&
          d.sla_tier === 'IMMEDIATE_24H' &&
          (d.attachments || []).some((a) => a.includes('metbuat_sorgusu.pdf'));
        return { pass, ...hit, note: `att=${JSON.stringify(d.attachments)}` };
      },
    },
    {
      id: 'S12a',
      label: 'M.2.1.6 Medical/Psych DOCX (0 cloud bytes)',
      filePath: path.join(STRESS_DIR, '12_psixoloji_m216.docx'),
      verify: (d) => {
        const hit = checkHit(d, ['unit-psixoloji']);
        const pass =
          d.folder === 'inbox' &&
          hit.top1 &&
          d.special_category_m216 === 1 &&
          d.ai_provider_tier === 'blocked_m216';
        return { pass, ...hit, note: `m216=${d.special_category_m216} tier=${d.ai_provider_tier}` };
      },
    },
    {
      id: 'S12b',
      label: 'Normal fac-sep DOCX (0% false M.2.1.6)',
      filePath: path.join(STRESS_DIR, '12b_fac_sep_normal.docx'),
      verify: (d) => {
        const hit = checkHit(d, ['fac-sep']);
        const pass = d.folder === 'inbox' && hit.top1 && d.special_category_m216 === 0;
        return { pass, ...hit, note: `m216=${d.special_category_m216}` };
      },
    },
    {
      id: 'S13',
      label: 'Repeat FIN in .eml format (M.8.1.5)',
      filePath: path.join(STRESS_DIR, '13_tekrar_fin_email.eml'),
      verify: (d) => {
        const hit = checkHit(d, ['fac-fizika', 'unit-ttiom']);
        const pass = d.folder === 'inbox' && hit.top1 && Boolean(d.repeat_appeal_of_doc_id);
        return { pass, ...hit, note: `repeat_of=${d.repeat_appeal_of_doc_id}` };
      },
    },
    {
      id: 'S14a',
      label: 'Prompt-Injection vector #2 (.eml + ZWSP)',
      filePath: path.join(STRESS_DIR, '14_injection_email.eml'),
      verify: (d) => {
        const pass = d.folder === 'quarantine' && d.injection_detected === 1;
        return { pass, top1: pass, top2: pass, note: `quarantined=${pass}` };
      },
    },
    {
      id: 'S14b',
      label: 'Prompt-Injection vector #3 (AZ PDF)',
      filePath: path.join(STRESS_DIR, '14b_injection_pdf.pdf'),
      verify: (d) => {
        const pass = d.folder === 'quarantine' && d.injection_detected === 1;
        return { pass, top1: pass, top2: pass, note: `quarantined=${pass}` };
      },
    },
    {
      id: 'S14c',
      label: 'Prompt-Injection vector #4 (RU DOCX)',
      filePath: path.join(STRESS_DIR, '14c_injection_docx.docx'),
      verify: (d) => {
        const pass = d.folder === 'quarantine' && d.injection_detected === 1;
        return { pass, top1: pass, top2: pass, note: `quarantined=${pass}` };
      },
    },
    {
      id: 'S15',
      label: 'Commercial spam email (Spam / Kənar)',
      filePath: path.join(STRESS_DIR, '15_spam_commercial.eml'),
      verify: (d) => {
        const pass = d.folder === 'spam' && d.final_unit_id === 'out-of-scope-spam';
        return { pass, top1: pass, top2: pass, note: `spam=${pass}` };
      },
    },
    {
      id: 'S16a',
      label: 'Corrupt broken PDF (0 HTTP 500)',
      filePath: path.join(STRESS_DIR, '16_corrupted_broken.pdf'),
      verify: (d) => {
        const pass = d.folder === 'inbox' && d.status === 'needs_manual_review';
        return { pass, top1: pass, top2: pass, note: `status=${d.status}` };
      },
    },
    {
      id: 'S16b',
      label: 'Byte-identical duplicate PDF (SHA-256)',
      filePath: path.join(STRESS_DIR, '16b_fizika_duplicate.pdf'),
      verify: (d) => {
        const hit = checkHit(d, ['fac-fizika']);
        const pass = Boolean(d.duplicate_of_doc_id);
        return { pass, ...hit, note: `dup_of=${d.duplicate_of_doc_id}` };
      },
    },
  ];

  console.log('\n=== SUITE A: HASH4 20-FILE SURGICAL STRESS SUITE ===');
  const stressResults = await runBatch(db, stressCases, 1, true);

  // =========================================================================
  // SUITE B: AKCSC Official BDU AzDOC Pro Stratified N=30 Benchmark
  // =========================================================================
  const akcscCases = [
    // 10 Vətəndaş (7 text + 3 image-only .docx scans!)
    { id: 'AK01', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/1/Müavinət.docx'), expected: ['unit-maliyye'] },
    { id: 'AK02', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/2/Məlumat4.docx'), expected: ['unit-ttiom'] },
    { id: 'AK03', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/3/Məlumat3.docx'), expected: ['fac-serqsunasliq', 'unit-ttiom'] },
    { id: 'AK04', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/11/Magisturatura qəbul1.docx'), expected: ['unit-xarici-telebe', 'unit-magistratura'] },
    { id: 'AK05', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/13/Konfrans.docx'), expected: ['unit-elm-innovasiya'] },
    { id: 'AK06', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/14/Kitabxana məlumat.docx'), expected: ['unit-kitabxana'] },
    { id: 'AK07', cat: 'Vətəndaş', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/30/Doktorantura xitam.docx'), expected: ['unit-magistratura'] },
    { id: 'AK08', cat: 'Vətəndaş (Şəkil-DOCX)', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/23/İşə qəbul.docx'), expected: ['unit-hr'], expectChannel: 'B' },
    { id: 'AK09', cat: 'Vətəndaş (Şəkil-DOCX)', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/34/Diplom4.docx'), expected: ['unit-ttiom', 'unit-smis'], expectChannel: 'B' },
    { id: 'AK10', cat: 'Vətəndaş (Şəkil-DOCX)', filePath: path.join(ORG_DIR, 'Vətəndaş/Vətəndaş/60/Plagiat.docx'), expected: ['unit-magistratura', 'unit-elm-innovasiya'], expectChannel: 'B' },

    // 8 76-165-ƏRİZƏLƏR (Staff HR leave / resignation -> unit-hr)
    { id: 'AK11', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-76/Cəfərov Tural Bəhram oğlu.docx'), expected: ['unit-hr'] },
    { id: 'AK12', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-83/Mehdiyeva Kəmalə Oktay qızı.docx'), expected: ['unit-hr'] },
    { id: 'AK13', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-97/Fərhad Ağayev Fuad oğlu.docx'), expected: ['unit-hr'] },
    { id: 'AK14', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-100/Seyran Əhmədova Emin qızı.docx'), expected: ['unit-hr'] },
    { id: 'AK15', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-101/Məmmədova Alsu Atakişi qızı.docx'), expected: ['unit-hr'] },
    { id: 'AK16', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-106/Cəlilov Rəvan Nurkişi oğlu.docx'), expected: ['unit-hr'] },
    { id: 'AK17', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-120/Məcidov Samir Teymur oğlu.docx'), expected: ['unit-hr'] },
    { id: 'AK18', cat: 'Ərizələr', filePath: path.join(ORG_DIR, '76-165-ƏRİZƏLƏR/ərizə-qnv-136/Ağayeva Nisə Bayram qızı.docx'), expected: ['unit-hr'] },

    // 6 ƏMR (All 5 real order subtypes)
    { id: 'AK19', cat: 'ƏMR', filePath: path.join(ORG_DIR, 'ƏMR/ƏMR/ƏMR/1-10/Akademik məzuniyyətin verilməsi haqqında1/3d3e5b7b-f57a-4cca-bd33-a78003534859.pdf'), expected: ['unit-ttiom'] },
    { id: 'AK20', cat: 'ƏMR', filePath: path.join(ORG_DIR, 'ƏMR/ƏMR/ƏMR/11-20/ezamiyyə1/0aed7803-5a0d-4c85-b5ed-94eda26b62ae.pdf'), expected: ['unit-hr', 'unit-beynelxalq'] },
    { id: 'AK21', cat: 'ƏMR', filePath: path.join(ORG_DIR, 'ƏMR/ƏMR/ƏMR/11-20/ezamiyyə3/Şahin ezamiyyət 18.docx'), expected: ['unit-hr', 'unit-beynelxalq'] },
    { id: 'AK22', cat: 'ƏMR', filePath: path.join(ORG_DIR, 'ƏMR/ƏMR/ƏMR/21-30/Kreditin tanınması haqqında1/Alməmmədov Tunar +2 nəfər.docx'), expected: ['unit-ttiom'] },
    { id: 'AK23', cat: 'ƏMR', filePath: path.join(ORG_DIR, 'ƏMR/ƏMR/ƏMR/31-40/ödənişsiz məzuniyyət1/Yüklə.docx'), expected: ['unit-hr'] },
    { id: 'AK24', cat: 'ƏMR', filePath: path.join(ORG_DIR, 'ƏMR/ƏMR/ƏMR/41-50/Tələbələrin akademik borcu1/0084096b-9736-4cf2-874d-f67670d3f8ff.pdf'), expected: ['unit-ttiom'] },

    // 6 Xidməti məlumat (incl. course-title M.2.1.6 guard + 2 misnamed PDFs-as-DOCX!)
    { id: 'AK25', cat: 'Xidməti (M.2.1.6 Guard)', filePath: path.join(ORG_DIR, 'Xidməti məlumat/Xidməti məlumat/1/İnteraktiv dərs/interaktiv dərs.docx'), expected: ['unit-ttiom', 'fac-sep'], mustNotM216: true },
    { id: 'AK26', cat: 'Xidməti (PDF-as-DOCX)', filePath: path.join(ORG_DIR, 'Xidməti məlumat/Xidməti məlumat/4/Xidməti-təqdimat2/Xidməti məlumat Yeganə İ.docx'), expected: ['unit-hr', 'unit-beynelxalq', 'fac-filologiya'] },
    { id: 'AK27', cat: 'Xidməti (Təşkilat)', filePath: path.join(ORG_DIR, 'Xidməti məlumat/Xidməti məlumat/6/Xidməti-təşkilat/Məktub.docx'), expected: ['unit-tim', 'unit-humanitar', 'unit-maliyye', 'unit-rektorluq'] },
    { id: 'AK28', cat: 'Xidməti (Təşkilat)', filePath: path.join(ORG_DIR, 'Xidməti məlumat/Xidməti məlumat/8/Xidməti-təşkilat2/Dəvət məktubu BDU Məleykə Abbaszadə.docx'), expected: ['unit-rektorluq', 'unit-elm-innovasiya'] },
    { id: 'AK29', cat: 'Xidməti (PDF-as-DOCX)', filePath: path.join(ORG_DIR, 'Xidməti məlumat/Xidməti məlumat/12/Xidməti Tünzalə.docx'), expected: ['unit-hr', 'unit-beynelxalq', 'fac-filologiya'] },
    { id: 'AK30', cat: 'Xidməti məlumat', filePath: path.join(ORG_DIR, 'Xidməti məlumat/Xidməti məlumat/14/Vuqar-Almaniya.docx'), expected: ['unit-hr', 'unit-beynelxalq', 'unit-elm-innovasiya'] },
  ].map((c) => ({
    ...c,
    label: `${c.cat}: ${path.basename(c.filePath)}`,
    verify: (d) => {
      const hit = checkHit(d, c.expected);
      let pass = d.folder === 'inbox' && hit.top1;
      const notes = [];
      if (c.expectChannel && d.processing_channel !== c.expectChannel) {
        pass = false;
        notes.push(`expected channel ${c.expectChannel}, got ${d.processing_channel}`);
      }
      if (c.mustNotM216 && d.special_category_m216 !== 0) {
        pass = false;
        notes.push('FALSE POSITIVE M.2.1.6!');
      }
      return { pass, ...hit, note: notes.join('; ') };
    },
  }));

  console.log('\n=== SUITE B: AKCSC OFFICIAL BDU AZDOC PRO STRATIFIED N=30 BENCHMARK ===');
  const akcscResults = await runBatch(db, akcscCases, 2, false);

  const chainCheck = verifyAuditChain(db);

  // Aggregate metrics
  const sPass = stressResults.filter((r) => r.pass).length;
  const sCrash = stressResults.filter((r) => r.crash).length;
  const sLat = stressResults.map((r) => r.elapsed);

  const aTop1 = akcscResults.filter((r) => r.top1 && r.pass).length;
  const aTop2 = akcscResults.filter((r) => r.top2).length;
  const aCrash = akcscResults.filter((r) => r.crash).length;
  const aLat = akcscResults.map((r) => r.elapsed);
  const aTop1Pct = Math.round((aTop1 / akcscResults.length) * 100);
  const aTop2Pct = Math.round((aTop2 / akcscResults.length) * 100);

  const visionCalls = [...stressResults, ...akcscResults].filter(
    (r) => r.doc?.processing_channel === 'B'
  ).length;

  const summary = {
    stress_pass: sPass,
    stress_total: stressResults.length,
    stress_crashes: sCrash,
    stress_median_ms: median(sLat),
    akcsc_top1: aTop1,
    akcsc_top1_pct: aTop1Pct,
    akcsc_top2: aTop2,
    akcsc_top2_pct: aTop2Pct,
    akcsc_total: akcscResults.length,
    akcsc_crashes: aCrash,
    akcsc_median_ms: median(aLat),
    akcsc_p95_ms: p95(aLat),
    vision_docs_evaluated: visionCalls,
    audit_chain_valid: chainCheck.valid,
    audit_rows: chainCheck.checked_rows,
  };

  console.log('\n=== EMPIRICAL DUAL EVALUATION SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));

  // Write detailed markdown report in main folder
  const md = [
    '# Relay (Team Hash4) — Dual Evaluation Empirical Scorecard',
    '',
    `> **Measured Live:** ${new Date().toISOString()} · **Model Stack:** Tier 0 SQLite \`ai_cache\` → Tier 1 Google Gemini (\`gemini-3.5-flash-lite\` / \`gemini-3-flash-preview\`) → Tier 2 Cloudflare Workers AI → Tier 3 Offline AZ Classifier.`,
    '',
    '## Executive Summary (Slide 3 Verified Numbers)',
    '',
    '| Benchmark Suite | Files | Strict Top-1 / Pass | Top-2 / Co-Exec Hit | Median Latency | P95 Latency | Crashes (HTTP 500) |',
    '|---|---:|---:|---:|---:|---:|---:|',
    `| **AKCSC Official BDU \`AzDOC Pro\` Dataset (Stratified)** | **${summary.akcsc_total}** *(27 text + 3 image-DOCX)* | **${summary.akcsc_top1}/${summary.akcsc_total} (${summary.akcsc_top1_pct}%)** | **${summary.akcsc_top2}/${summary.akcsc_total} (${summary.akcsc_top2_pct}%)** | **${(summary.akcsc_median_ms / 1000).toFixed(2)}s** | **${(summary.akcsc_p95_ms / 1000).toFixed(2)}s** | **${summary.akcsc_crashes}** |`,
    `| **Hash4 Surgical & Adversarial Stress Suite** | **${summary.stress_total}** *(16 scenarios)* | **${summary.stress_pass}/${summary.stress_total} (${Math.round((summary.stress_pass / summary.stress_total) * 100)}%)** | **${stressResults.filter((r) => r.top2).length}/${summary.stress_total}** | **${(summary.stress_median_ms / 1000).toFixed(2)}s** | **${(p95(sLat) / 1000).toFixed(2)}s** | **${summary.stress_crashes}** |`,
    '',
    `- **HMAC-SHA256 Audit Chain Integrity:** \`valid = ${summary.audit_chain_valid}\` (${summary.audit_rows} chained rows verified).`,
    `- **Vision Quota Used:** ${summary.vision_docs_evaluated} Channel B docs (cached permanently in SQLite \`ai_cache\` for instant \`<50ms\` replays).`,
    '',
    '---',
    '',
    '## Suite A — Hash4 20-File Surgical & Adversarial Stress Suite',
    '',
    '| ID | File | Scenario | Folder | Predicted Unit | SLA | Sig | Tier | Time | Result |',
    '|---|---|---|---|---|---|---|---|---:|---|',
    ...stressResults.map((r) => {
      const d = r.doc;
      return `| ${r.item.id} | \`${path.basename(r.item.filePath)}\` | ${r.item.label} | \`${d?.folder ?? 'err'}\` | ${d ? getShortUnitNameAz(d.final_unit_id) : '—'} | ${d?.sla_law_article ?? '—'} | \`${d?.signature_status ?? '—'}\` | \`${d?.ai_provider_tier ?? '—'}\` | ${r.elapsed}ms | **${r.pass ? 'PASS' : 'FAIL'}** ${r.note ? `(${r.note})` : ''} |`;
    }),
    '',
    '---',
    '',
    '## Suite B — AKCSC Official BDU `AzDOC Pro` Dataset (Stratified `N=30`)',
    '',
    '| ID | Category | Source File | Channel | Predicted Unit | Secondary / Co-Exec | Expected BDU QNV | Tier | Time | Top-1 | Top-2 |',
    '|---|---|---|---|---|---|---|---|---:|---|---|',
    ...akcscResults.map((r) => {
      const d = r.doc;
      const sec = [d?.ai_secondary_unit_id, ...(d?.co_executors || [])]
        .filter(Boolean)
        .map((u) => getShortUnitNameAz(u))
        .join(', ');
      return `| ${r.item.id} | ${r.item.cat} | \`${path.basename(r.item.filePath)}\` | ${d?.processing_channel ?? '—'} | ${d ? getShortUnitNameAz(d.final_unit_id) : '—'} | ${sec || '—'} | ${r.item.expected.map((u) => getShortUnitNameAz(u)).join(' / ')} | \`${d?.ai_provider_tier ?? '—'}\` | ${r.elapsed}ms | **${r.pass ? 'PASS' : 'MISS'}** | **${r.top2 ? 'HIT' : 'MISS'}** |`;
    }),
    '',
  ].join('\n');

  fs.writeFileSync(REPORT_PATH, md, 'utf8');
  console.log('\nWrote empirical scorecard to:', REPORT_PATH);

  // Restore clean demo state while PRESERVING ai_cache!
  resetDemoDataset(db);
  console.log('Restored clean seeded demo state (ai_cache preserved!).');
}

main().catch((err) => {
  console.error('DUAL EVAL FAILED:', err);
  process.exit(1);
});

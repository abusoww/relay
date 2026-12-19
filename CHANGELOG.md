# Changelog — Relay (BDU • AzDOC · Team Hash4)

## [0.5.1] - 2026-12-19 (Deep 4-Agent Full-App Hardening & Wider Split-Pane + AI Summary)
### Root-Cause Fixes Across All 26 Documents, Backend & UI
- **100% Real Physical Assets for All 26 Seeded Docs:** Generated real `%PDF-` A4 files (12/12 with real `pdfsig` SİMA / ASAN / DocuSign / tampered signatures), real `PK\x03\x04` OOXML `.docx` files (6/6 verified via `mammoth`), valid CRLF RFC-822 `.eml` files (5/5 verified via `mailparser`, including real PDF attachment), and bound all 3 real anonymized 300-DPI BDU scans (`arayis_skan_44.jpg`, `diplom_skan_34.jpg`, `mezuniyyet_skan_95.jpg` in `Göndərilənlər`) — ZERO broken `<img>` previews across Relay and Dark `AZDOC PRO`
- **Wider Original Document Split-Pane (`Skan + Mətn`) & `Qısa AI Xülasəsi`:** Upgraded scan split view to `1.28fr / 1fr` (56% full-fit original scan photo / 44% stacked verbatim **`Oxunmuş mətn (OCR)`** + **`Qısa AI Xülasəsi`** card) plus compact 1-line summary strip above A4 sheets in `Mətn (X-Ray)`
- **Dedicated Read-Only `Göndərilənlər` Inspector & State-Machine Fixes:** Locked sent documents from accidental editing or `Spam` (`409` enforced on backend), prevented auto-sync from clobbering curated/approved dərkənars, fixed polling/folder-switch/shortcut race conditions, added graceful `<img>` `onError` fallbacks, fixed `SettingsModal` 720p scroll fit, and disabled `İcraya götür` on completed AZDOC items
- **Critical Backend & Security Fixes:** Fixed `extractEml` to preserve RFC-822 `From:`/`Return-Path:`/`Reply-To:` headers for live spoofing detection, fixed `offline-classifier` `0–100` confidence scaling & Unicode `\b` rules (`əlillik`, `əmək məzuniyyəti`, Russian keywords), inverted tampered-attachment signature priority, fixed `VM-4185` reg-sequence collision (`BEGIN IMMEDIATE` transactional allocator), added pre-cloud fraud guard & XSS `nosniff`/`sandbox` headers, enabled `co_executor` visibility in AZDOC Pro, and synced exact SLA-to-Relay active counts
- **Verification:** Passed exhaustive 26-doc + 11-unit AZDOC + live-upload Playwright audit (**0 defects, 0 broken images, 0 console/page errors**), **12/12 Playwright E2E**, and refreshed `demo_samples/relay_backup_demo.mp4`

## [0.5.0] - 2026-12-19 (v5 UX, Real BDU Scans, Enterprise Filters & Fraud Forensics)
### Product UX & Security Forensics
- **Zero Synthetic Images + Universal Original File Viewer (All 4 Folders):** Replaced computer-drawn scans with real 300-DPI anonymized BDU scans (`arayis_skan_44.jpg`, `diplom_skan_34.jpg`, `mezuniyyet_skan_95.jpg`) and a visual commercial flyer (`ofis_mebel_kataloq.pdf` / `ofis_mebel_flyer.jpg`) in `Spam / Kənar`; added cached `?page_img=1` PDF page renderer (`pdftoppm` + `magick`) and structured RFC-822 `.eml` / Word `.docx` original viewers across every folder
- **Compact Enterprise Filter Bar:** Added `AI <85%` quick chip + 4 custom-chevron dropdown filters (`Bölmə (36)`, `Format`, `Müddət`, `İmza`) with active tints and 1-click `Sıfırla` wired to `GET /api/documents`
- **`Bölmələr & SLA` Upgrade:** Removed 100% of outbound `AzDOC` links; added color-coded SLA workload/urgency progress bars and click-to-filter Relay drill-down on every department and urgent alert row
- **`Təhlükəsizlik` Fraud & Forgery Showcase + Slide-Over Audit Drawer:** Added 4 concrete forensic fraud detectors (`SIG_TAMPERED`, `SPOOFED_SENDER`, `FIN_IDENTITY_MISMATCH`, `PROMPT_INJECTION`) with interactive `Sənədi aç` deep-links, enforced UI + HTTP `409` approval locks on Quarantine and Spam documents, and tucked the HMAC-SHA256 audit log (`Bütövlüyü yoxla` + `CSV ixrac` + clickable document rows) into a slide-over `Audit Jurnalı` drawer
- **Dark `AZDOC PRO` Top-Bar 36-Unit Switcher:** Moved the searchable 36-unit department inbox selector (with per-unit unread counts & active-first sorting) into the top header bar, added `Sənəd Mətni` | `Orijinal Səhifə` toggle, and brought the emerald `SHA-256` integrity bar above the `720px` fold
- **Live 4-Stage Pipeline Progress Bars & Micro-Animations:** Added 4-stage pipeline progress bars (`1. Fayl yoxlanır` → `2. İmza & PII` → `3. AI təsnifat` → `4. Hazırdır`) in `UploadModal` and `/scan`, top `2px` busy indicator, `180ms` row slide-out, and `prefers-reduced-motion` support
- **Verification:** Passed 3-reviewer 2-round `cross-critique` visual UX gate, **12/12 `1280×720` Playwright E2E suites** (`0` console/page errors, `0` horizontal overflow, `0` Unicode emojis), and re-recorded 60s `1280×720` H.264 backup video (`demo_samples/relay_backup_demo.mp4`)

## [0.4.0] - 2026-12-19 (Sprint 4 & 5 Tech Freeze — 12/12 Playwright E2E, LAN+Tunnel 403 & Backup Video)
### Security & Verification
- Hardened `src/middleware.ts` to enforce `/scan`-only `403` isolation on **BOTH** Cloudflare Tunnel (`cf-connecting-ip`) AND non-loopback LAN Wi-Fi hosts (`172.16.x.x:3000`)
- Added auto-detected **`Lokal Wi-Fi`** + **`Bulud`** dual QR mode inside `+ Yüklə / Skan et` (`GET /api/scan-token` & `UploadModal.tsx`) + ready-to-run `./tunnel.sh` (`--protocol http2`)
- Added full 12-suite **`1280×720` Playwright E2E regression suite** (`npm run test:e2e`, **12/12 PASS**, 0 console/page errors, 0 horizontal overflow)
- Fixed Unicode dotted-`İ` index offset in X-Ray yellow highlights (`ui-helpers.tsx`) and `Yalnız lokal` badge priority (`InboxWorkspace.tsx`)
- Recorded `1280×720` H.264 backup demo video (`scripts/record-backup-video.mjs` → `demo_samples/relay_backup_demo.mp4`) and finalized submission-ready `README.md` + `docs/`

## [0.3.0] - 2026-12-19 (Sprint 3 — Dual Evaluation 50/50 Pass & Hardened Precision)
### Added & Verified
- Generated 20-file (16-scenario) Hash4 Surgical & Adversarial Stress Suite (`scripts/generate-stress-suite.mjs`) + automated Dual Evaluation runner (`scripts/run-dual-eval.mjs`)
- **AKCSC Official BDU `AzDOC Pro` Dataset (`N=30` Stratified):** **30/30 (100% Top-1 & Top-2)**, `1.74s` cold cloud median (`15ms` warm `ai_cache`), `0` crashes, 3/3 image-only `.docx` Vision OCR, 2/2 PDF-as-DOCX magic-byte dispatch
- **Hash4 20-File Stress Suite:** **20/20 (100%)**, `1.53s` cold median, `4/4` prompt-injection vectors quarantined, `M.7.13` lock verified, `M.2.1.6` 0 cloud bytes + 0% false blocks on `fac-sep`, `"Genderin psixoloji problemləri" fənni`, and `Eksperimental Onkoloji Cərrahiyyə Mərkəzi`
- Tightened nullable Vision Zod schema, `M.7.13` whistleblower false-injection guard, and biomedical research center `M.2.1.6` allowlist

## [0.2.0] - 2026-12-19 (Sprint 2 — Unified Enterprise UI & Dark AzDOC Pro)
### Added
- Unified Light Proton/Linear `<AppShell>` (100% `lucide-react` SVG icons, zero emojis, collapsible `56px` rail for `1280×720`, clickable BDU SSO clerk session switcher)
- 3-pane `Gələnlər` workspace (`Orijinal` / `Maskalanmış (AI)` emerald pills / `Skan + Mətn` side-by-side OCR, yellow X-Ray highlights, `M.8.1.5` repeat banner, `M.7.13` conflict lock, auto-synced `Dərkənar layihəsi`, `⌘↵` / `M` / `↑↓` shortcuts)
- Upload & 15-min QR Modal + standalone mobile `/scan` route
- Authentic Obsidian Dark `AZDOC PRO` `/azdoc-sandbox` supporting all 36 BDU units with live status sync and matching byte-immutable `SHA-256`
- 6-column `Bölmələr & SLA` monitor, `Təhlükəsizlik & Audit` console (human-readable masked payload + HMAC-SHA256 verification + CSV export), and 2-tab `Ayarlar` modal

## [0.1.0] - 2026-12-19 (Sprint 1 — Hardened Backend, Privacy Shield & 4-Tier AI Cascade)
### Security & Backend
- Zero-Docker Next.js 15 (`--webpack`) + `node:sqlite` WAL (8 tables + append-only `audit_log` triggers + `ai_cache`)
- Magic-byte parser dispatch (handling misnamed PDFs-as-DOCX), `/usr/bin/unzip` + `magick` embedded image extraction for image-only `.docx` files, `/usr/bin/pdfsig` (exit code 2 safe + `Total document signed`), `.eml` top-2 attachment unpacking, and corrupt-file guard
- 3-layer local AZ PII masker (Law 998-IIIQ), faculty + academic-course-title-safe `Maddə 2.1.6` cloud block, `Maddə 7.13` whistleblower lock, 4-vector prompt-injection firewall, and 4-line `/scan`-only `403` tunnel guard
- 4-tier zero-downtime AI cascade (`SQLite ai_cache` -> Google Gemini 3.5/3.1 & Vision -> Cloudflare Qwen 3.8/Mistral/Llama-4-Scout -> Local 36-unit AZ classifier) + 17 REST API routes

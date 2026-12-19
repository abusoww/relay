# Relay (BDU · AzDOC Zero-Trust AI Intake & Routing Layer)

**Team `Hash4`** — BDU Hackathon 2026 · Track 1 (*Daxil olan sənədlərin süni intellektlə yönləndirilməsi*)

> **Core Principle:** Relay does **not** replace Bakı Dövlət Universiteti's existing `AzDOC Pro` (`dms.bsu.edu.az`) system. It sits as a **Zero-Trust AI Intake & Resolution-Drafting (`Dərkənar layihəsi`) layer** inside **one single office** (*Sənədlər və müraciətlərlə iş şöbəsi*), while all **36 official BDU units** (16 faculties + 20 departments/centers) continue working inside their existing `AzDOC Pro` inbox with zero retraining.

---

## Key Capabilities

- **Multi-Format Hardened Ingestion (Verified 498/498 on BDU's Official AKCSC Dataset):**
  - Dispatches strictly by **magic bytes** (seamlessly handles real clerk mistakes such as PDFs misnamed `.docx`).
  - Unpacks **image-only `.docx` files** (`word/media/*`) automatically via `/usr/bin/unzip` + `/usr/bin/magick` (EXIF-stripped) into Vision OCR + side-by-side **`Skan + Mətn`** view.
  - Native Poppler inspection: `/usr/bin/pdftotext`, `/usr/bin/pdfsig -nocert` (exit code `2` safe, detects real PKCS#7 `SİMA` / `ASAN` / digital signatures and checks `Total document signed` integrity while keeping signed PDFs **100% byte-immutable**), `/usr/bin/pdfinfo`, and `/usr/bin/pdftoppm` (renders first + last page so page-2 signatures are never lost).
  - `.eml` parser (`mailparser`) with RFC-2047 UTF-8 / `windows-1251` decoding + **top-2 attachment unpacking** (`PDF` / `DOCX` / images).
  - Corrupt / encrypted / 0-byte file guard (**zero HTTP 500 crashes**).
- **Verified Azerbaijani Statutory Compliance (`e-qanun.az`):**
  - **Qanun 1308-IVQ (*Vətəndaşların müraciətləri haqqında*):**
    - `Maddə 10.4` — 24 saat (urgent media/time-critical requests)
    - `Maddə 7.10` — 3 iş günü (inter-unit forwarding / multi-unit copy)
    - `Maddə 10.1` — 15 / 30 iş günü (standard & extended investigation, business-day due dates skipping weekends & AZ holidays)
    - **`Maddə 9.2` + `Maddə 7.13` Conflict-of-Interest Lock:** corruption/ethics complaints lock strictly to `Rektorluq` (`20 iş günü`, `confidential=1`) and automatically block any accused faculty from primary & co-executor selection.
    - **`Maddə 6.4`:** flags unsigned/anonymous submissions clearly.
    - **`Maddə 8.1.5`:** detects repeat appeals across formats using local salted `HMAC-SHA256(FIN)`.
  - **Qanun 998-IIIQ (*Fərdi məlumatlar haqqında*):**
    - 3-layer local AZ PII masker (`[AD_1]`, `[FIN_1]`, `[SV_1]`, `[TEL_1]`, `[EMAIL_1]`, `[BANK_1]`, `[UNVAN_1]`, inflected surnames, and 36-unit BDU allowlist).
    - **Allowlist & Course-Title-Safe `Maddə 2.1.6` Hard Cloud Block:** personal medical/psychological/disability records send **0 bytes to external cloud AI** (local Ollama or offline deterministic classifier only), while avoiding false positives on `Sosial elmlər və psixologiya fakültəsi`, `"Genderin psixoloji problemləri" fənni`, and biomedical research centers.
- **Zero-Trust Security & Resilience:**
  - **4-Vector Prompt-Injection Firewall** (Email, PDF, DOCX, and post-OCR paper scan) quarantining adversarial documents automatically with audited clerk release.
  - **Dual-Boundary `/scan`-Only `403` Isolation (`src/middleware.ts`):** restricts BOTH Cloudflare Tunnel (`cf-connecting-ip`) AND non-loopback LAN Wi-Fi hosts strictly to `/scan` & `POST /api/scan-upload` (15-min HMAC QR token + `5 req / 10 min` rate limit, zero PII response).
  - **Append-Only HMAC-SHA256 Audit Chain** inside embedded `node:sqlite` (`WAL` mode + `BEFORE UPDATE`/`BEFORE DELETE` abort triggers + live verification + formula-safe CSV export).
  - **4-Tier `$0` Zero-Downtime AI Cascade:** `Tier 0` SQLite `ai_cache` (`<50ms`) → `Tier 1` Google AI Studio (`gemini-3.5-flash-lite` / `3.1-flash-lite` / `gemini-3-flash-preview` Vision) → `Tier 2` Cloudflare Workers AI (`qwen3.8-27b` / `mistral-small-3.1-24b` / `llama-4-scout` Vision) → `Tier 3` local deterministic 36-unit AZ classifier (plus optional SSRF-guarded local `Ollama/vLLM` endpoint with fail-closed `Strict On-Prem` mode).

---

## Empirical Dual Evaluation Results (Measured Dec 19, 2026)

| Benchmark Suite | Documents | Strict Top-1 / Pass | Top-2 / Co-Exec | Cold Cloud Median | Warm Cache Median | Crashes |
|---|---:|---:|---:|---:|---:|---:|
| **AKCSC Official BDU `AzDOC Pro` Dataset (Stratified)** | **30** *(27 text + 3 image-DOCX)* | **30/30 (100%)** | **30/30 (100%)** | **1.74s** | **15ms** | **0** |
| **Hash4 Adversarial & Statutory Stress Suite** | **20** *(16 scenarios)* | **20/20 (100%)** | **20/20 (100%)** | **1.53s** | **36ms** | **0** |
| **1280x720 Playwright E2E Regression Suite** | **12 full suites** | **12/12 (100%)** | — | — | — | **0** |

---

## Quick Start (Zero Docker, Zero Python Backend)

### Prerequisites
- Linux with Node.js `>=22` (verified on `v26.15.0` with native `node:sqlite`)
- Poppler tools (`pdftotext`, `pdfsig`, `pdfinfo`, `pdftoppm`), ImageMagick (`magick`), `unzip`, `openssl`

### 1. Run Locally (One Command)
```bash
./start.sh
```
- **Relay Clerk Workspace:** `http://localhost:3000`
- **Obsidian Dark `AZDOC PRO` Sandbox:** `http://localhost:3000/azdoc-sandbox`
- **Mobile QR Scanner:** Open **`+ Yüklə / Skan et`** inside Relay (supports both **`Bulud`** and **`Lokal Wi-Fi`** 403-isolated QR codes!)

### 2. Optional Public Mobile Scanner Tunnel (`--protocol http2`)
```bash
./tunnel.sh
```

### 3. Run Automated Verification Suites
```bash
# Backend 10-point smoke test (SQLite, pdfsig, M.2.1.6, M.7.13, AI cascade, HMAC chain)
node scripts/smoke-sprint1.mjs

# Full 12-suite 1280x720 Playwright E2E regression test (requires running server on :3000)
npm run test:e2e
```

---

## Architecture & Security Documentation
- [Architecture Decision Records (ADRs)](docs/01_ADRS.md)
- [STRIDE Cybersecurity Threat Model](docs/02_THREAT_MODEL_STRIDE.md)
- [PII Masking & Raw AI Payload Dataflow Spec](docs/03_DATAFLOW_PII_AND_AI_PAYLOAD.md)
- [Changelog](CHANGELOG.md)

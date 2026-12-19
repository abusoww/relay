# Relay — Architecture Decision Records (ADRs)

> **Project:** `Relay` (*BDU • AzDOC Zero-Trust AI Intake & Routing Layer*) · **Team:** `Hash4` (BDU Cybersecurity)
> **Purpose:** Concise, 2-round cross-critiqued engineering trade-offs documented *before* coding so every technical, UX, and legal decision is defensible to BDU IT, AKCSC researchers, and security reviewers.

---

## ADR-001: Single-Shot Structured Pipeline + Safe Clerk Precedent Memory (1 Doc / Call, Zod-Validated)
- **Decision:** 4-stage hybrid pipeline where Stages 1, 2, and 4 are **100% deterministic local code (`<20ms`)** and Stage 3 makes **ONE strict Zod-validated LLM call per document (`~1.4s`, concurrency `2`)** returning `evidence_quotes_az[]`, `secondary_unit_id`, and `reason_az`. Clerk unit overrides populate `routing_memory` (`Düzəlişdən Öyrən`), injecting up to **5 strictly sanitized, non-quarantined, non-`M.2.1.6`, PII-masked short precedents (`<=120 chars`)** into passive `<verified_clerk_precedents>` tags.
- **Rejected Alternatives:** 4-agent LLM chains (4× latency/quota), 5-in-1 doc packing (cross-doc injection), or injecting raw unmasked override text (persistent prompt-poisoning / `M.2.1.6` leak risk).

## ADR-002: First-Class `Spam / Kənar` vs. Verified `1308-IVQ` Statutory Rules (`M.7.10`, `M.7.13`, `M.6.4`, `M.8.1.5`)
- **Decision:** Alongside BDU's **36 official units** (SQLite `departments`), separate junk/memes (`Spam / Kənar`) from genuine out-of-jurisdiction citizen appeals (`M.7.10` 3-working-day forwarding — NOT `M.7.9`, which is 7 working days!). Enforce **`M.7.13` conflict-of-interest lock** on `M.9.2` ethics/corruption complaints (force `unit-rektorluq`, `confidential = 1`, strip accused faculty from `co_executors`), flag unsigned petitions under **`M.6.4`**, and detect repeat appeals via local salted **HMAC-SHA256(FIN)** (`M.8.1.5`).

## ADR-003: Native Poppler (`pdftotext`, `pdfsig`, `pdfinfo`, `pdftoppm`), `magick`, Byte-Immutable PDFs & `.eml` Attachments
- **Decision:** Execute verified host binaries via `execFile` (`timeout: 5000`, `maxBuffer: 5MB`, private `0700` temp dirs cleaned in `finally`): `/usr/bin/pdftotext`, `/usr/bin/pdfsig -nocert` (**exit code `2` = unsigned**, plus checking BOTH `Signature is Valid` & `Total document signed`), `/usr/bin/pdfinfo` + `/usr/bin/pdftoppm` (**first + last page, max 2 pages** so page-2 signatures aren't dropped!), `/usr/bin/magick -auto-orient -strip`. Keep original signed PDFs **byte-immutable** (never mutate a signed binary; mask only the extracted text copy sent to AI!). Parse `.eml` with **`mailparser`** including up to 2 PDF/DOCX/image `parsed.attachments`. Gate `exceljs` strictly behind AKCSC's `09:55` dataset.

## ADR-004: Embedded `node:sqlite` (WAL + `BEGIN IMMEDIATE` + Append-Only HMAC Audit)
- **Decision:** Node.js `v26.15.0` built-in `node:sqlite` (`DatabaseSync`) with `serverExternalPackages`, `globalThis.__relayDb`, `PRAGMA journal_mode = WAL`, `busy_timeout = 5000`, `foreign_keys = ON`, and 8 tables (`departments`, `documents`, `pii_vault`, `ai_cache`, `azdoc_inbox`, `audit_log`, `app_settings`, `routing_memory`). Wrap all `audit_log` writes in `BEGIN IMMEDIATE ... COMMIT` using canonical ordered JSON arrays + **HMAC-SHA256** (`RELAY_AUDIT_SECRET`) + SQLite `BEFORE UPDATE/DELETE` abort triggers!

## ADR-005: 2-Channel Privacy (`998-IIIQ`), Allowlist-Safe `M.2.1.6` Cloud Hard-Block & Post-OCR Vision Masking
- **Decision:**
  - **Channel A:** 3-layer local PII masking (structured regex + petition anchors + AZ names + inflected/ASCII AZ surnames + 36-unit BDU allowlist + nonced internal tokens + filename/header stripping) labeled honestly as **`Maskalanmış (Lokal Filtr)`**.
  - **Allowlist-Safe `Maddə 2.1.6` Cloud Hard-Block:** Strip BDU unit names (e.g., `Sosial elmlər və psixologiya fakültəsi`) **before** scanning health/psych/disability/criminal keywords so `fac-sep` never false-triggers; when genuine `M.2.1.6` triggers → **HARD-BLOCK external cloud egress**!
  - **Channel B (Scans):** Strip EXIF via `magick`; run local PII masker **post-OCR** on Vision outputs before storing; fail-closed `Strict On-Prem` routes scans exclusively to BDU's local Ollama/vLLM server.

## ADR-006: Live-Verified 4-Tier Free AI Cascade with Distinct Provider Wire Adapters ($0 Cost)
- **Live-Probed Dec 18, 2026:**
  - **Tier 0:** SQLite `ai_cache` (`<50ms`, 0 quota).
  - **Tier 1 (Google AI Studio):** Text `gemini-3.5-flash-lite` (`1.41s`) → `gemini-3.1-flash-lite` (`0.71s`) across 2 GCP projects; Vision `gemini-3-flash-preview` (`0.92s`, `40 RPD` images ONLY).
  - **Tier 2 (Cloudflare Workers AI — OpenAI `{ messages }`, 10K Neurons/day):** Text `@cf/qwen/qwen3.8-27b` (`1.13s`) → `@cf/mistralai/mistral-small-3.1-24b-instruct` (`0.94s`); Vision `@cf/meta/llama-4-scout-17b-16e-instruct` (live-verified on base64 PNG in `1.13s` using `image_url`; strips `<think>` & code fences before Zod parse!).
  - **Tier 3:** Local deterministic 36-unit AZ classifier.

## ADR-007: 4-Line `/scan`-Only Tunnel Guard + Clean Separate Dark `AZDOC PRO` Tab
- **Decision:** Run projector stage demo locally on `http://localhost:3000`. Protect public Cloudflare Tunnel (`https://relay.abusov.com`) with a **4-line `middleware.ts` guard**: when `cf-connecting-ip` is present, allow **ONLY `/scan`, `/api/scan-upload` (15-min HMAC QR token + rate limit), and static assets** — return `403` on all operator UI/API routes (zero PII exposure, zero sabotage, zero cookie-session complexity!). Keep Dark `AZDOC PRO` (`/azdoc-sandbox`) as a clean separate tab readable at `1280×720` with `Dərkənar layihəsi`, `Dərkənarı kopyala`, and Dean `↩ Aidiyyətsizdir` return.

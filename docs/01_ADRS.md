# Architecture Decision Records

Engineering trade-offs for `relay` (BDU / `AzDOC Pro` intake & routing gateway).

## ADR-001: Single-Shot Zod-Validated Pipeline + Sanitized Precedent Memory

- **Decision:** Keep ingestion, PII masking, statutory checks, and persistence deterministic (`Stages 1, 2, 4`). Stage 3 issues one Zod-validated LLM call per document returning `unit_id`, `secondary_unit_id`, `co_executors`, `evidence_quotes_az`, `summary_az`, `derkenar_az`, and `reason_az`. Clerk unit overrides write into `routing_memory`, which injects at most 5 masked, non-quarantined, non-`M.2.1.6` precedents (`<=120` chars) inside `<verified_clerk_precedents>`.
- **Rejected:** Multi-agent LLM chains (higher latency and quota burn), multi-document batching in a single prompt (cross-document injection surface), or raw unmasked override memory (persistent prompt poisoning / PII leakage).

## ADR-002: Spam Separation & Law 1308-IVQ Enforcement

- **Decision:** Separate commercial spam/noise (`out-of-scope-spam`) from legitimate out-of-jurisdiction appeals (`M.7.10`, 3 working days). Enforce `M.7.13` / `M.9.2` conflict-of-interest locking on ethics and corruption complaints (`unit-rektorluq`, `20` working days, `confidential = 1`, accused faculty stripped from `co_executors`). Flag unsigned submissions (`M.6.4`) and detect repeat appeals locally via salted `HMAC-SHA256(FIN)` (`M.8.1.5`).

## ADR-003: Native Poppler, ImageMagick & Byte-Immutable Signed PDFs

- **Decision:** Shell out via `execFile` (`timeout: 5000`, `maxBuffer: 5MB`, private `0700` temp dirs cleaned in `finally`) to `/usr/bin/pdftotext`, `/usr/bin/pdfsig -nocert` (exit code `2` treated as unsigned; checks both `Signature is Valid` and `Total document signed`), `/usr/bin/pdfinfo`, `/usr/bin/pdftoppm` (first + last page so page-2 signatures are not dropped), and `/usr/bin/magick -auto-orient -strip`. Signed PDFs remain byte-immutable on disk; masking is applied only to the extracted text copy. `.eml` messages are parsed with `mailparser` with up to 2 attachments unpacked.

## ADR-004: Embedded `node:sqlite` (WAL + Append-Only HMAC Audit)

- **Decision:** Use Node.js built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA journal_mode = WAL`, `busy_timeout = 5000`, `foreign_keys = ON`, and `BEGIN IMMEDIATE` transactions. `audit_log` rows chain `prev_hash -> row_hash` using canonical JSON arrays and `HMAC-SHA256` (`RELAY_AUDIT_SECRET`), backed by SQLite `BEFORE UPDATE` and `BEFORE DELETE` abort triggers.

## ADR-005: Two-Channel Privacy (Law 998-IIIQ) & `M.2.1.6` Cloud Block

- **Decision:**
  - **Channel A (text):** 3-layer local PII masker (structured regex, petition anchors, Azerbaijani names/inflected surnames, nonced internal tokens, filename/header stripping) guarded by the 36-unit BDU allowlist.
  - **Art. 2.1.6 hard block:** Strip BDU unit names (e.g., `Sosial elmlər və psixologiya fakültəsi`) and academic course titles before scanning for clinical/health/disability keywords so legitimate academic memos do not false-trigger. When triggered, external cloud egress is blocked (`0` bytes sent).
  - **Channel B (scans):** Strip EXIF via `magick`, run post-OCR PII masking on Vision output before persistence, and support fail-closed `Strict On-Prem` routing to an internal Ollama/vLLM endpoint.

## ADR-006: 4-Tier AI Cascade

- **Decision:**
  - **Tier 0:** SQLite `ai_cache`
  - **Tier 1 (Google AI Studio):** `gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite` (text); `gemini-3-flash-preview` (Vision)
  - **Tier 2 (Cloudflare Workers AI):** `@cf/qwen/qwen3.8-27b` -> `@cf/mistralai/mistral-small-3.1-24b-instruct` (text); `@cf/meta/llama-4-scout-17b-16e-instruct` (Vision)
  - **Tier 3:** Deterministic local 36-unit Azerbaijani classifier

## ADR-007: Dual-Boundary External Access Guard & Separate `AzDOC Pro` View

- **Decision:** Run the operator console on `http://localhost:3000` with zero friction. For any non-loopback `Host` or `cf-connecting-ip` request, `src/middleware.ts` hard-blocks `/api/dev/*` (`403`), keeps `/scan`, `POST /api/scan-upload`, and `POST /api/inbound-email` (protected by `X-Relay-Intake-Key`) reachable, and gates all other routes behind HTTP Basic Auth (`RELAY_PUBLIC_USER` / `RELAY_PUBLIC_PASS`, failing closed with `403` if unset). Keep `AzDOC Pro` simulation isolated at `/azdoc-sandbox`.

<p align="center">
  <img src="https://raw.githubusercontent.com/catppuccin/catppuccin/main/assets/footers/gray0_ctp_on_line.svg?sanitize=true" alt="catppuccin footer" />
</p>

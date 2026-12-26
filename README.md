# relay

Intake, PII redaction, and routing gateway for Baku State University (`AzDOC Pro` / `Sənədlər və müraciətlərlə iş şöbəsi`). Built by Team Hash4 for BDU Hackathon 2026 (Track 1).

Relay does not replace `AzDOC Pro`. It sits in front of the central chancellery inbox as a local-first triage and `dərkənar` drafting layer, forwarding approved assignments to BDU's 36 official units (16 faculties, 20 departments/centers) without altering existing workflows.

![Relay Operator Console](docs/assets/01-operator-inbox.png)

## Interface

| Local PII Shield & Evidence X-Ray | Cursive Handwritten Scan & Vision Triage |
|---|---|
| ![Local PII Redaction and X-Ray](docs/assets/02-pii-shield-xray.png) | ![Handwritten Scan Triage](docs/assets/03-handwritten-scan.png) |
| **Fraud, Tampering & Injection Forensics** | **Downstream `AzDOC Pro` Unit Inbox** |
| ![Security and Fraud Forensics](docs/assets/04-security-forensics.png) | ![AzDOC Pro Downstream Inbox](docs/assets/05-azdoc-pro-sandbox.png) |

## Architecture Overview

- **Magic-byte ingestion (`src/lib/ingest.ts`):** Dispatches parsers by file signature rather than extension, handling misnamed files (e.g., PDFs saved as `.docx`), image-only `.docx` archives (`word/media/*` via `unzip` + EXIF-stripped `magick`), and RFC-822 `.eml` mail with top-2 attachment extraction via `mailparser`.
- **Signature & PDF inspection:** Uses Poppler (`/usr/bin/pdftotext`, `/usr/bin/pdfinfo`, `/usr/bin/pdftoppm`, `/usr/bin/pdfsig -nocert`) to extract first/last pages and verify PKCS#7 signatures (`SİMA` / `ASAN` / DocuSign) without mutating the original PDF binary.
- **PII shield & statutory rules (`src/lib/security-shield.ts`):**
  - Local 3-layer Azerbaijani PII masker (`FIN`, `AZE`/`AA`, phone, email, IBAN/card, DOB, address, names/patronymics) guarded by a 36-unit institutional allowlist and staff directory (`src/data/bdu-staff-directory.json`).
  - **Law 998-IIIQ Art. 2.1.6:** Health, psychological, and disability records are blocked from external cloud AI egress and routed locally.
  - **Law 1308-IVQ:** Enforces SLA tiers (`24h` media inquiries under Art. 10.4, `3 working days` forwarding under Art. 7.10, `15`/`30 working days` under Art. 10.1), Art. 6.4 unsigned flags, Art. 8.1.5 repeat-appeal detection via local salted `HMAC-SHA256(FIN)`, and Art. 7.13 / 9.2 conflict-of-interest locking to `unit-rektorluq`.
- **4-vector prompt-injection firewall:** Strips zero-width/bidi Unicode, escapes angle brackets, wraps untrusted text in random-nonce XML tags, scans `.eml` attachments and post-OCR Vision transcripts, and quarantines flagged documents for manual clerk review.
- **AI routing cascade (`src/lib/ai-router.ts`):** `ai_cache` (SQLite) -> Google Gemini (`gemini-3.5-flash-lite` / `3.1-flash-lite` / `gemini-3-flash-preview` Vision) -> Cloudflare Workers AI (`qwen3.8-27b` / `mistral-small-3.1-24b` / `llama-4-scout` Vision) -> local deterministic 36-unit classifier (plus optional RFC1918-guarded Ollama/vLLM endpoint).
- **Tamper-evident audit & boundary guard:** Embedded `node:sqlite` (`WAL` mode) with `BEFORE UPDATE`/`BEFORE DELETE` triggers and chained `HMAC-SHA256` hashes on `audit_log`. External traffic (`cf-connecting-ip` or non-loopback `Host`) is restricted by `src/middleware.ts`: `/api/dev/*` returns `403`, `/scan` and `POST /api/inbound-email` (key-gated) remain reachable, and console routes require HTTP Basic Auth (`RELAY_PUBLIC_USER` / `RELAY_PUBLIC_PASS`).

## Stack & Requirements

- Linux, Node.js `>=22` (uses native `node:sqlite`)
- `pdftotext`, `pdfsig`, `pdfinfo`, `pdftoppm` (Poppler)
- `magick` (ImageMagick), `unzip`, `openssl`

## Running Locally

```bash
./start.sh
```

- Operator console: `http://localhost:3000`
- `AzDOC Pro` sandbox: `http://localhost:3000/azdoc-sandbox`
- Mobile scanner: `http://localhost:3000/scan` (also available over LAN Wi-Fi QR or Cloudflare Tunnel via `./tunnel.sh`)

## Verification

```bash
# Backend smoke suite (SQLite, pdfsig, M.2.1.6, M.7.13, AI cascade, HMAC audit chain)
node scripts/smoke-sprint1.mjs

# 12-suite 1280x720 Playwright E2E regression (expects server on :3000)
npm run test:e2e
```

## Documentation

- [Architecture Decision Records](docs/01_ADRS.md)
- [STRIDE Threat Model](docs/02_THREAT_MODEL_STRIDE.md)
- [Dataflow, PII Masking & Raw AI Payloads](docs/03_DATAFLOW_PII_AND_AI_PAYLOAD.md)
- [Changelog](CHANGELOG.md)

<p align="center">
  <img src="https://raw.githubusercontent.com/catppuccin/catppuccin/main/assets/footers/gray0_ctp_on_line.svg?sanitize=true" alt="catppuccin footer" />
</p>

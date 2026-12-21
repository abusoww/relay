# STRIDE Threat Model

Security boundaries and mitigations for `relay`.

## Trust Boundaries

1. **Untrusted Intake -> `POST /api/upload`, `POST /api/scan-upload`, `POST /api/inbound-email`:** All inbound PDFs, `.eml` files, `.docx` archives, and camera images are treated as hostile input (magic-byte dispatch, `15MB` cap, `5s` subprocess timeout, `0700` temp directories).
2. **Local Server -> External Cloud AI:** Only PII-masked, non-`M.2.1.6` text (Channel A) or EXIF-stripped scan renders (Channel B) leave the host. Raw PII remains in local `pii_vault`, original signed PDFs remain byte-immutable, and `M.2.1.6` special-category records never leave the box.
3. **External Network (Cloudflare Tunnel / LAN) -> Local Operator Host:** `src/middleware.ts` isolates non-loopback traffic: `/api/dev/*` is permanently `403`, `/scan` and key-gated webhooks are exposed as intended, and console routes fail closed (`403`) unless `RELAY_PUBLIC_PASS` is configured for HTTP Basic Auth.
4. **Human Approval Gate -> `AzDOC Pro`:** `auto_route` is `OFF` by default and never fires on quarantined, unsigned, `M.2.1.6`, `M.7.13`, or spam items. Every dispatch is recorded in `audit_log`.

## STRIDE Matrix

| Threat | Attack Vector | Mitigation |
|---|---|---|
| **Spoofing** | Forged `.eml` sender headers, unsigned PDFs posing as official orders, unauthorized upload/webhook calls. | Header consistency checks (`From` vs `Return-Path` / `Reply-To`), `/usr/bin/pdfsig -nocert` signature validation, `timingSafeEqual` check on `X-Relay-Intake-Key`, and rate limiting on `/scan` & `/api/inbound-email`. |
| **Tampering** | Mutating `audit_log` rows, post-sign PDF edits, zero-width/bidi/hidden-text prompt injection, poisoning `routing_memory`, `[FIN_1]` token collisions. | `BEFORE UPDATE`/`BEFORE DELETE` SQLite abort triggers + chained `HMAC-SHA256` (`audit_log`); `Total document signed` check on PDFs; Unicode strip + angle-bracket escape + random-nonce XML + post-OCR regex; `routing_memory` excludes quarantined/M.2.1.6 records; nonced internal tokens (`⟪PII_FIN_1_xxxx⟫`). |
| **Repudiation** | Operator denies overriding a unit, releasing quarantine, or changing settings. | Append-only `audit_log` seals `actor`, `action`, `ai_unit`, `final_unit`, `operator_override`, UTC timestamp, and HMAC chain. CSV export neutralizes `=+-@\t\r` formula injection. |
| **Information Disclosure** | PII or `M.2.1.6` clinical data sent to cloud AI, `M.9.2` ethics complaint routed to the accused faculty (`M.7.13`), external access to console, secret overwrite via masked UI inputs. | 3-layer local masker + allowlist-safe `M.2.1.6` cloud block + `Strict On-Prem` mode; `M.7.13` hard-locks to `unit-rektorluq` (`confidential = 1`) and strips accused units from `co_executors`; middleware boundary guard; write-only API fields ignore blank or masked (`••••`) values. |
| **Denial of Service** | Malformed/encrypted PDFs causing HTTP `500`, spam floods, SQLite lock contention, upstream AI `429`s. | Magic-byte validation + `15MB` limit + `execFile` timeout/buffer caps; `Spam / Kənar` triage + `SHA-256` deduplication + per-IP/token rate limits; SQLite `WAL` + `busy_timeout = 5000`; 4-tier AI fallback cascade. |
| **Elevation of Privilege** | Prompt injection triggering DB writes/routing, SSRF via `bdu_onprem_url` (e.g., `169.254.169.254`), external caller hitting `/api/dev/*` or `/api/settings`. | LLM output is passive Zod-validated JSON; `validateOnPremUrl` restricts `bdu_onprem_url` to loopback/RFC1918 hosts with `redirect: 'error'`; middleware blocks `/api/dev/*` externally and requires Basic Auth for console/settings routes. |

<p align="center">
  <img src="https://raw.githubusercontent.com/catppuccin/catppuccin/main/assets/footers/gray0_ctp_on_line.svg?sanitize=true" alt="catppuccin footer" />
</p>

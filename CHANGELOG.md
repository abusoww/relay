# Changelog — Relay (BDU • AzDOC · Team Hash4)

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

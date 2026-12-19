'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  Info,
  Lock,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { renderHighlightedDocumentText, shortHashMid } from './ui-helpers';

interface QuarantinedDocItem {
  id: string;
  original_filename: string;
  processing_channel: string;
  mime_type: string;
  source_label_az: string;
  injection_reason: string;
  folder: string;
  created_at: string;
}

interface SecurityAuditRow {
  id: number;
  created_at: string;
  actor: string;
  action: string;
  doc_id: string | null;
  ai_unit: string | null;
  final_unit: string | null;
  operator_override: number;
  details_json: string;
  prev_hash: string;
  row_hash: string;
  original_filename: string;
  ai_unit_name_az: string | null;
  final_unit_name_az: string | null;
}

interface SecurityOverviewResponse {
  quarantined_docs: QuarantinedDocItem[];
  last_ai_payload: Record<string, unknown> | null;
  metrics: {
    quarantined_count: number;
    m216_blocked: number;
    m713_locked: number;
    agreement_pct: number;
    reviewed_total: number;
  };
  audit_rows: SecurityAuditRow[];
  chain_valid: boolean;
  checked_rows: number;
}

interface VerifyResponse {
  valid: boolean;
  checked_rows: number;
  broken_row_id?: number;
  error?: string;
}

function formatTimeHmsAz(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || iso;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatRouteCell(row: SecurityAuditRow): string {
  if (row.ai_unit_name_az && row.final_unit_name_az) {
    return `${row.ai_unit_name_az} → ${row.final_unit_name_az}`;
  }
  if (row.final_unit_name_az) return row.final_unit_name_az;
  if (row.ai_unit_name_az) return row.ai_unit_name_az;
  return '—';
}

export function SecurityAuditView({
  onOpenQuarantineDoc,
  refreshKey,
}: {
  onOpenQuarantineDoc: (docId: string) => void;
  refreshKey: number;
}) {
  const [data, setData] = useState<SecurityOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<VerifyResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/security/overview', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error('Təhlükəsizlik icmalı yüklənmədi');
        }
        const json = (await res.json()) as SecurityOverviewResponse;
        if (active) {
          setData(json);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && active) {
          setError('Təhlükəsizlik və audit məlumatları yüklənərkən xəta baş verdi.');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshKey]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    try {
      const res = await fetch('/api/audit/verify', { cache: 'no-store' });
      const json = (await res.json()) as VerifyResponse;
      setVerifyNotice(json);
    } catch {
      setVerifyNotice({
        valid: false,
        checked_rows: data?.checked_rows ?? 0,
        error: 'Yoxlama zamanı bağlantı xətası',
      });
    } finally {
      setVerifying(false);
    }
  };

  const chainValid = verifyNotice ? verifyNotice.valid : (data?.chain_valid ?? true);
  const checkedRows = verifyNotice
    ? verifyNotice.checked_rows
    : (data?.checked_rows ?? 0);

  const quarantinedDocs = data?.quarantined_docs ?? [];
  const lastPayload = data?.last_ai_payload ?? null;
  const maskedText =
    typeof lastPayload?.masked_text === 'string'
      ? lastPayload.masked_text
      : '';
  const piiCount =
    typeof lastPayload?.pii_count === 'number' ? lastPayload.pii_count : 0;

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F5F6F8]">
      <div className="mx-auto max-w-[1440px] px-6 py-6 space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-[#111827]">
              Təhlükəsizlik &amp; Audit
            </h1>
            <p className="mt-0.5 text-[13px] text-[#6B7280]">
              Şübhəli sənədlərin yoxlanması, şəxsi məlumatların qorunması və dəyişdirilməz əməliyyat jurnalı
            </p>
          </div>

          {chainValid ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-1.5 text-[12px] font-medium text-[#047857] whitespace-nowrap shrink-0">
              <ShieldCheck size={14} strokeWidth={1.75} className="shrink-0" />
              Zəncir bütövlüyü təsdiqlənib
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-1.5 text-[12px] font-medium text-[#DC2626] whitespace-nowrap shrink-0">
              <ShieldAlert size={14} strokeWidth={1.75} className="shrink-0" />
              Zəncir bütövlüyündə xəta
            </span>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#B91C1C]">
            {error}
          </div>
        )}

        {/* 4 KPI Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* KPI 1 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                Bloklanan Şübhəli Sənədlər
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#FECACA]/70 bg-[#FEF2F2] text-[#DC2626]">
                <ShieldAlert size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-2 text-[24px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.quarantined_count ?? 0}
            </div>
            <p className="mt-1 text-[12px] text-[#6B7280]">
              E-poçt və skan olunmuş kağız
            </p>
          </div>

          {/* KPI 2 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                Yalnız Lokal İşlənənlər
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#DDD6FE]/70 bg-[#F5F3FF] text-[#7C3AED]">
                <Lock size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-2 text-[24px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.m216_blocked ?? 0}
            </div>
            <p className="mt-1 text-[12px] text-[#6B7280]">
              Tibbi/həssas — 0 bayt buluda çıxıb
            </p>
          </div>

          {/* KPI 3 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                Məxfi Şikayət Qorunması
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE]/70 bg-[#EFF6FF] text-[#2563EB]">
                <EyeOff size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-2 text-[24px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.m713_locked ?? 0}
            </div>
            <p className="mt-1 text-[12px] text-[#6B7280]">
              Şikayət edilən bölmə bloklanıb
            </p>
          </div>

          {/* KPI 4 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                AI Dəqiqliyi
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#A7F3D0]/70 bg-[#ECFDF5] text-[#059669]">
                <CheckCircle2 size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-2 text-[24px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.agreement_pct ?? 100}%
            </div>
            <p className="mt-1 text-[12px] text-[#6B7280]">
              Kargüzar təsdiqləri ilə uyğunluq
            </p>
          </div>
        </div>

        {/* 2 Middle Cards */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Left Card: Quarantine */}
          <section className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between gap-2 border-b border-[#F3F4F6] px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  size={16}
                  strokeWidth={1.75}
                  className="text-[#374151] shrink-0"
                />
                <h2 className="text-[14px] font-semibold text-[#111827]">
                  Karantin (Şübhəli Sənədlər)
                </h2>
              </div>
              <span className="inline-flex items-center rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 text-[12px] font-medium text-[#DC2626] whitespace-nowrap shrink-0">
                {quarantinedDocs.length} sənəd
              </span>
            </div>

            <div className="flex-1 space-y-2.5 p-4">
              {loading && !data ? (
                <p className="text-[13px] text-[#6B7280]">Yüklənir...</p>
              ) : quarantinedDocs.length === 0 ? (
                <p className="text-[13px] text-[#6B7280]">
                  Hal-hazırda karantində şübhəli sənəd yoxdur.
                </p>
              ) : (
                quarantinedDocs.map((q) => (
                  <div
                    key={q.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2]/35 px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13px] font-semibold text-[#111827]">
                          {q.original_filename}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 text-[11px] font-medium text-[#4B5563] whitespace-nowrap shrink-0">
                          {q.source_label_az}
                        </span>
                      </div>
                      <p className="mt-1 text-[12px] text-[#DC2626]">
                        {q.injection_reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenQuarantineDoc(q.id)}
                      className="inline-flex items-center gap-1 text-[13px] font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
                    >
                      Karantində aç
                      <ArrowRight size={14} strokeWidth={1.75} className="shrink-0" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Right Card: Last AI Payload / Privacy Proof */}
          <section className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between gap-2 border-b border-[#F3F4F6] px-4 py-3">
              <div className="flex items-center gap-2">
                <Lock
                  size={16}
                  strokeWidth={1.75}
                  className="text-[#374151] shrink-0"
                />
                <h2 className="text-[14px] font-semibold text-[#111827]">
                  AI-yə Göndərilən Son Mətn
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowJson((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[12px] font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
              >
                {showJson ? (
                  <ChevronDown size={13} strokeWidth={1.75} className="shrink-0" />
                ) : (
                  <ChevronRight size={13} strokeWidth={1.75} className="shrink-0" />
                )}
                Texniki JSON
              </button>
            </div>

            <div className="flex-1 p-4">
              {!lastPayload ? (
                <p className="text-[13px] text-[#6B7280]">
                  Hələlik AI-yə göndərilmiş mətn qeydi yoxdur.
                </p>
              ) : showJson ? (
                <pre className="max-h-[240px] overflow-x-auto rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 font-mono text-[11.5px] leading-relaxed text-[#1F2937]">
                  {JSON.stringify(lastPayload, null, 2)}
                </pre>
              ) : (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB]/80 pb-2.5">
                    <div className="flex items-center gap-1.5 text-[12px] text-[#6B7280]">
                      <span>Fayl adı:</span>
                      <span className="font-mono font-semibold text-[#059669]">
                        [LOKALDA SAXLANILIB]
                      </span>
                    </div>
                    <span className="inline-flex items-center rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-medium text-[#047857] whitespace-nowrap shrink-0">
                      {piiCount} sahə maskalanıb
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#1F2937]">
                    {renderHighlightedDocumentText(maskedText, [], true)}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Bottom Card: Immutable Audit Log */}
        <section className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
            <div className="flex items-center gap-2">
              <ScrollText
                size={16}
                strokeWidth={1.75}
                className="text-[#374151] shrink-0"
              />
              <h2 className="text-[14px] font-semibold text-[#111827]">
                Əməliyyat Tarixçəsi (Qorunan Jurnal)
              </h2>
              <span
                className="group relative inline-flex items-center text-[#9CA3AF] hover:text-[#4B5563]"
                title="HMAC-SHA256 zəncirli dəyişdirilməz audit jurnalı — SQLite append-only triggerlə qorunur"
              >
                <Info size={14} strokeWidth={1.75} />
                <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-72 -translate-x-1/2 rounded-lg bg-[#111827] px-2.5 py-1.5 text-[11px] font-normal text-white shadow-lg group-hover:block">
                  HMAC-SHA256 zəncirli dəyişdirilməz audit jurnalı — SQLite append-only triggerlə qorunur
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {verifyNotice && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-medium whitespace-nowrap shrink-0 ${
                    verifyNotice.valid
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                  }`}
                >
                  {verifyNotice.valid
                    ? `Təsdiqləndi (${verifyNotice.checked_rows} qeyd)`
                    : verifyNotice.error || 'Zəncir xətası'}
                </span>
              )}

              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[12px] font-medium text-[#047857] whitespace-nowrap shrink-0">
                <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0" />
                {checkedRows} qeyd qorunur
              </span>

              <button
                type="button"
                onClick={handleVerifyChain}
                disabled={verifying}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <ShieldCheck size={14} strokeWidth={1.75} className="shrink-0" />
                {verifying ? 'Yoxlanılır...' : 'Bütövlüyü yoxla'}
              </button>

              <a
                href="/api/audit/export"
                download
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
              >
                <Download size={14} strokeWidth={1.75} className="shrink-0" />
                CSV ixrac
              </a>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[12px] font-medium text-[#6B7280]">
                  <th className="px-4 py-2.5 font-medium">Vaxt</th>
                  <th className="px-4 py-2.5 font-medium">İcraçı</th>
                  <th className="px-4 py-2.5 font-medium">Əməliyyat</th>
                  <th className="px-4 py-2.5 font-medium">Sənəd</th>
                  <th className="px-4 py-2.5 font-medium">AI → Təsdiq bölməsi</th>
                  <th className="px-4 py-2.5 font-medium">Təsdiq kodu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] text-[13px]">
                {loading && !data ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                      Yüklənir...
                    </td>
                  </tr>
                ) : (data?.audit_rows.length ?? 0) === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                      Audit qeydi yoxdur
                    </td>
                  </tr>
                ) : (
                  data?.audit_rows.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-[#FAFAFB] transition-colors"
                    >
                      <td className="px-4 py-2.5 font-mono text-[12.5px] text-[#6B7280] tabular-nums whitespace-nowrap">
                        {formatTimeHmsAz(row.created_at)}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[#111827] whitespace-nowrap">
                        {row.actor}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151]">
                        {row.action}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151]">
                        {row.original_filename}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151]">
                        {formatRouteCell(row)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[12px] text-[#6B7280] whitespace-nowrap">
                        {shortHashMid(row.row_hash)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

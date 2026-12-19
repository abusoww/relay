'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  FileWarning,
  Info,
  Lock,
  Mail,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  UserX,
  X,
} from 'lucide-react';
import type { DocFolder, FraudFlag } from '@/lib/types';
import { renderHighlightedDocumentText, shortHashMid } from './ui-helpers';

export interface SecurityAuditViewProps {
  onOpenDoc: (docId: string, folder: DocFolder) => void;
  refreshKey: number;
}

interface FraudCaseItem {
  id: string;
  original_filename: string;
  subject_title: string;
  folder: DocFolder | string;
  mime_type: string;
  processing_channel: string;
  signature_status: string;
  fraud_risk_level: string;
  fraud_flags: FraudFlag[];
  primary_flag?: FraudFlag;
  quarantine_released?: boolean;
  source_label_az: string;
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
  doc_folder: string | null;
  ai_unit_name_az: string | null;
  final_unit_name_az: string | null;
}

interface SecurityOverviewResponse {
  fraud_cases: FraudCaseItem[];
  last_ai_payload: Record<string, unknown> | null;
  metrics: {
    fraud_count: number;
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
  const trimmed = iso.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return trimmed.slice(11, 19) || trimmed;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Baku',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(d);
  } catch {
    const baku = new Date(d.getTime() + 4 * 60 * 60 * 1000);
    const hh = String(baku.getUTCHours()).padStart(2, '0');
    const mm = String(baku.getUTCMinutes()).padStart(2, '0');
    const ss = String(baku.getUTCSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
}

function formatRouteCell(row: SecurityAuditRow): string {
  if (row.ai_unit_name_az && row.final_unit_name_az) {
    return `${row.ai_unit_name_az} → ${row.final_unit_name_az}`;
  }
  if (row.final_unit_name_az) return row.final_unit_name_az;
  if (row.ai_unit_name_az) return row.ai_unit_name_az;
  return '—';
}

function renderFraudFlagIcon(code?: FraudFlag['code']): React.ReactNode {
  switch (code) {
    case 'SIG_TAMPERED':
      return <FileWarning size={15} strokeWidth={1.75} className="shrink-0" />;
    case 'SPOOFED_SENDER':
      return <Mail size={15} strokeWidth={1.75} className="shrink-0" />;
    case 'FIN_IDENTITY_MISMATCH':
      return <UserX size={15} strokeWidth={1.75} className="shrink-0" />;
    case 'PROMPT_INJECTION':
    default:
      return <ShieldAlert size={15} strokeWidth={1.75} className="shrink-0" />;
  }
}

function getAuditActionStyle(action: string): {
  dotClass: string;
  textClass: string;
} {
  const lower = action.toLowerCase();
  if (
    lower.includes('fraud') ||
    lower.includes('spoof') ||
    (lower.includes('karantin') && !lower.includes('çıxarıldı')) ||
    lower.includes('bloklandı')
  ) {
    return { dotClass: 'bg-[#DC2626]', textClass: 'text-[#B91C1C]' };
  }
  if (lower.includes('m.2.1.6') || lower.includes('lokal')) {
    return { dotClass: 'bg-[#7C3AED]', textClass: 'text-[#6D28D9]' };
  }
  if (lower.includes('azdoc-a göndərildi')) {
    return { dotClass: 'bg-[#059669]', textClass: 'text-[#047857]' };
  }
  if (
    action.includes('İmzasız') ||
    lower.includes('imzasız') ||
    lower.includes('düzəlişi')
  ) {
    return { dotClass: 'bg-[#D97706]', textClass: 'text-[#B45309]' };
  }
  return { dotClass: 'bg-[#9CA3AF]', textClass: 'text-[#374151]' };
}

export function SecurityAuditView({
  onOpenDoc,
  refreshKey,
}: SecurityAuditViewProps) {
  const [data, setData] = useState<SecurityOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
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
          setError(
            'Təhlükəsizlik və saxtakarlıq analizi məlumatları yüklənərkən xəta baş verdi.'
          );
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

  useEffect(() => {
    if (!auditDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAuditDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [auditDrawerOpen]);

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

  const chainValid = verifyNotice
    ? verifyNotice.valid
    : (data?.chain_valid ?? true);
  const checkedRows = verifyNotice
    ? verifyNotice.checked_rows
    : (data?.checked_rows ?? 0);

  const fraudCases = data?.fraud_cases ?? [];
  const lastPayload = data?.last_ai_payload ?? null;
  const maskedText =
    typeof lastPayload?.masked_text === 'string'
      ? lastPayload.masked_text
      : '';
  const piiCount =
    typeof lastPayload?.pii_count === 'number' ? lastPayload.pii_count : 0;

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F5F6F8]">
      <div className="mx-auto max-w-[1440px] px-6 py-4 space-y-3.5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold tracking-tight text-[#111827]">
              Təhlükəsizlik və Saxtakarlıq Analizi
            </h1>
            <p className="mt-0.5 text-[13px] text-[#6B7280]">
              Saxta sənədlərin kriminalistik aşkarlanması, şəxsi məlumatların lokal maskalanması və qorunan jurnal
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {chainValid ? (
              <button
                type="button"
                onClick={() => setAuditDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] px-3.5 py-1.5 text-[12px] font-medium text-[#047857] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ShieldCheck size={14} strokeWidth={1.75} className="shrink-0" />
                Zəncir bütövlüyü təsdiqlənib
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuditDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] px-3.5 py-1.5 text-[12px] font-medium text-[#DC2626] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ShieldAlert size={14} strokeWidth={1.75} className="shrink-0" />
                Zəncir bütövlüyündə xəta
              </button>
            )}

            <button
              type="button"
              data-testid="open-audit-drawer-btn"
              onClick={() => setAuditDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] px-3 py-1.5 text-[12.5px] font-medium text-[#111827] shadow-xs whitespace-nowrap shrink-0"
            >
              <ScrollText
                size={14}
                strokeWidth={1.75}
                className="shrink-0 text-[#4B5563]"
              />
              <span>Audit Jurnalı</span>
              <span className="inline-flex items-center rounded-full bg-[#F3F4F6] px-1.5 py-0.5 text-[11px] font-medium text-[#4B5563] tabular-nums whitespace-nowrap shrink-0">
                {checkedRows}
              </span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#B91C1C]">
            {error}
          </div>
        )}

        {/* 4 KPI Cards */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {/* KPI 1 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                Aşkarlanan Saxtakarlıq &amp; Müdaxilə
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#FECACA]/70 bg-[#FEF2F2] text-[#DC2626]">
                <ShieldAlert size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1.5 text-[22px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.fraud_count ?? 0}
            </div>
            <p className="mt-0.5 text-[12px] text-[#6B7280]">
              Pozulmuş imza, spoofing, FİN və gizli əmr
            </p>
          </div>

          {/* KPI 2 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                Yalnız Lokal İşlənənlər
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#DDD6FE]/70 bg-[#F5F3FF] text-[#7C3AED]">
                <Lock size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1.5 text-[22px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.m216_blocked ?? 0}
            </div>
            <p className="mt-0.5 text-[12px] text-[#6B7280]">
              Tibbi/həssas — 0 bayt buluda çıxıb
            </p>
          </div>

          {/* KPI 3 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                Məxfi Şikayət Qorunması
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE]/70 bg-[#EFF6FF] text-[#2563EB]">
                <EyeOff size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1.5 text-[22px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.m713_locked ?? 0}
            </div>
            <p className="mt-0.5 text-[12px] text-[#6B7280]">
              Şikayət edilən bölmə bloklanıb
            </p>
          </div>

          {/* KPI 4 */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[13px] font-medium text-[#374151]">
                AI Dəqiqliyi
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#A7F3D0]/70 bg-[#ECFDF5] text-[#059669]">
                <CheckCircle2 size={15} strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1.5 text-[22px] font-bold tracking-tight text-[#111827] tabular-nums">
              {data?.metrics.agreement_pct ?? 100}%
            </div>
            <p className="mt-0.5 text-[12px] text-[#6B7280]">
              Kargüzar təsdiqləri ilə uyğunluq
            </p>
          </div>
        </div>

        {/* Primary Showcase: Fraud & Forgery */}
        <section
          data-testid="fraud-showcase-section"
          className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3F4F6] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <ShieldAlert
                size={16}
                strokeWidth={1.75}
                className="text-[#DC2626] shrink-0"
              />
              <h2 className="text-[14px] font-semibold text-[#111827]">
                Saxta və Müdaxilə Edilmiş Sənədlər (Fraud &amp; Forgery)
              </h2>
              <span className="inline-flex items-center rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#DC2626] whitespace-nowrap shrink-0">
                {fraudCases.length} kriminalistik hadisə
              </span>
            </div>
            <span className="text-[12px] text-[#6B7280]">
              Sənədi açaraq orijinal faylı və sübutları yoxlayın
            </span>
          </div>

          {loading && !data ? (
            <div className="p-4 text-[13px] text-[#6B7280]">Yüklənir...</div>
          ) : fraudCases.length === 0 ? (
            <div className="p-4 text-[13px] text-[#6B7280]">
              Hal-hazırda aşkarlanmış saxtakarlıq və ya müdaxilə hadisəsi yoxdur.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-3.5">
              {fraudCases.map((c) => {
                const severity =
                  c.primary_flag?.severity || c.fraud_risk_level || 'high';
                const isCritical = severity === 'critical';
                const targetFolder = (c.folder as DocFolder) || 'quarantine';

                return (
                  <article
                    key={c.id}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-white p-3 transition-colors hover:border-[#D1D5DB] hover:bg-[#FAFAFB]/70 min-w-0"
                  >
                    <div className="space-y-1.5 min-w-0">
                      {/* Top row */}
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                              isCritical
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : 'border-amber-200 bg-amber-50 text-amber-700'
                            }`}
                          >
                            {renderFraudFlagIcon(c.primary_flag?.code)}
                          </span>

                          {isCritical ? (
                            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 whitespace-nowrap shrink-0">
                              Kritik
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 whitespace-nowrap shrink-0">
                              Yüksək risk
                            </span>
                          )}

                          {Boolean(c.quarantine_released) && c.folder !== 'quarantine' && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 whitespace-nowrap shrink-0">
                              <CheckCircle2 size={11} strokeWidth={2} className="shrink-0" />
                              Karantindən çıxarılıb
                            </span>
                          )}

                          <span className="inline-flex items-center rounded-md border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 text-[11px] font-medium text-[#4B5563] whitespace-nowrap shrink-0">
                            {c.source_label_az}
                          </span>
                        </div>

                        <button
                          type="button"
                          data-testid={`fraud-open-${c.id}`}
                          onClick={() => onOpenDoc(c.id, targetFolder)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[12px] font-medium text-[#2563EB] hover:border-[#BFDBFE] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
                        >
                          Sənədi aç
                          <ArrowRight
                            size={13}
                            strokeWidth={1.75}
                            className="shrink-0"
                          />
                        </button>
                      </div>

                      {/* Title + subline */}
                      <div className="min-w-0">
                        <h3 className="text-[13.5px] font-semibold leading-snug text-[#111827]">
                          {c.primary_flag?.title_az || c.subject_title}
                        </h3>
                        <p
                          className="mt-0.5 text-[12px] text-[#6B7280] truncate"
                          title={`${c.original_filename} · ${c.subject_title}`}
                        >
                          {c.original_filename} · {c.subject_title}
                        </p>
                      </div>

                      {/* Forensic description */}
                      {c.primary_flag?.detail_az && (
                        <p className="text-[12.5px] leading-snug text-[#374151]">
                          {c.primary_flag.detail_az}
                        </p>
                      )}
                    </div>

                    {/* Monospace forensic evidence box */}
                    {c.primary_flag?.evidence_az && (
                      <div
                        className="rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[11.5px] text-[#B91C1C] break-words line-clamp-2 leading-snug"
                        title={c.primary_flag.evidence_az}
                      >
                        {c.primary_flag.evidence_az}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Secondary Card: Zero-Leakage Privacy Proof */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3F4F6] px-4 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Lock
                size={16}
                strokeWidth={1.75}
                className="text-[#374151] shrink-0"
              />
              <h2 className="text-[14px] font-semibold text-[#111827]">
                AI-yə Göndərilən Maskalanmış Mətn (Sıfır Sızma Sübutu)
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

          <div className="p-4">
            {!lastPayload ? (
              <p className="text-[13px] text-[#6B7280]">
                Hələlik AI-yə göndərilmiş mətn qeydi yoxdur.
              </p>
            ) : showJson ? (
              <pre className="max-h-[260px] overflow-x-auto rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 font-mono text-[11.5px] leading-relaxed text-[#1F2937]">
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

      {/* Slide-Over Audit Log Drawer */}
      {auditDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/30 backdrop-blur-[2px] flex justify-end"
          onClick={() => setAuditDrawerOpen(false)}
        >
          <aside
            data-testid="audit-drawer-panel"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[780px] h-full bg-white border-l border-[#E5E7EB] shadow-2xl flex flex-col relay-drawer-in"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3.5 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ScrollText
                  size={16}
                  strokeWidth={1.75}
                  className="text-[#374151] shrink-0"
                />
                <h2 className="text-[14.5px] font-semibold text-[#111827] truncate">
                  Əməliyyat Tarixçəsi (HMAC-SHA256 Qorunan Jurnal)
                </h2>
                <span
                  className="inline-flex items-center text-[#9CA3AF] shrink-0"
                  title="HMAC-SHA256 zəncirli dəyişdirilməz audit jurnalı — SQLite append-only triggerlə qorunur"
                >
                  <Info size={14} strokeWidth={1.75} />
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAuditDrawerOpen(false)}
                aria-label="Bağla"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[#6B7280] hover:border-[#E5E7EB] hover:bg-[#F9FAFB] hover:text-[#111827] transition-colors shrink-0"
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            </div>

            {/* Drawer Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F9FAFB] px-5 py-2.5 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[12px] font-medium text-[#047857] whitespace-nowrap shrink-0">
                  <CheckCircle2
                    size={13}
                    strokeWidth={1.75}
                    className="shrink-0"
                  />
                  {checkedRows} qeyd qorunur
                </span>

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
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleVerifyChain}
                  disabled={verifying}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <ShieldCheck
                    size={14}
                    strokeWidth={1.75}
                    className="shrink-0"
                  />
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

            {/* Scrollable 6-Column Immutable Audit Table */}
            <div className="flex-1 overflow-y-auto overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 bg-[#F9FAFB]">
                  <tr className="border-b border-[#E5E7EB] text-[12px] font-medium text-[#6B7280]">
                    <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                      Vaxt
                    </th>
                    <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                      İcraçı
                    </th>
                    <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                      Əməliyyat
                    </th>
                    <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                      Sənəd
                    </th>
                    <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                      AI → Təsdiq bölməsi
                    </th>
                    <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                      Təsdiq kodu
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6] text-[12.5px]">
                  {loading && !data ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-8 text-center text-[#6B7280]"
                      >
                        Yüklənir...
                      </td>
                    </tr>
                  ) : (data?.audit_rows.length ?? 0) === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-8 text-center text-[#6B7280]"
                      >
                        Audit qeydi yoxdur
                      </td>
                    </tr>
                  ) : (
                    data?.audit_rows.map((row) => {
                      const actionStyle = getAuditActionStyle(row.action);
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-[#FAFAFB] transition-colors"
                        >
                          <td className="px-4 py-2.5 font-mono text-[12px] text-[#6B7280] tabular-nums whitespace-nowrap">
                            {formatTimeHmsAz(row.created_at)}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-[#111827] whitespace-nowrap">
                            {row.actor}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`inline-flex items-center gap-2 font-medium ${actionStyle.textClass}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full shrink-0 ${actionStyle.dotClass}`}
                                aria-hidden="true"
                              />
                              <span>{row.action}</span>
                            </span>
                          </td>
                          <td
                            className="px-4 py-2.5 text-[#374151] max-w-[160px] truncate"
                            title={row.original_filename}
                          >
                            {row.doc_id && row.doc_folder ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onOpenDoc(
                                    row.doc_id as string,
                                    row.doc_folder as DocFolder
                                  );
                                  setAuditDrawerOpen(false);
                                }}
                                className="block max-w-full truncate text-[#2563EB] hover:underline text-left cursor-pointer"
                              >
                                {row.original_filename}
                              </button>
                            ) : (
                              row.original_filename
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[#374151]">
                            {formatRouteCell(row)}
                          </td>
                          <td
                            className="px-4 py-2.5 font-mono text-[11.5px] text-[#6B7280] whitespace-nowrap"
                            title={`HMAC: ${row.row_hash} | Prev: ${row.prev_hash}`}
                          >
                            {shortHashMid(row.row_hash)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

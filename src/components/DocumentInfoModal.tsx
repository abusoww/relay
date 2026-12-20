'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileText,
  Fingerprint,
  Info,
  Lock,
  Pen,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { DocumentSummary, PiiVaultItem } from '@/lib/types';
import { formatDateTimeAz, formatShortDateAz } from './ui-helpers';

export interface DocumentInfoModalProps {
  doc: DocumentSummary | null;
  onClose: () => void;
}

const PII_CATEGORY_LABELS: Record<PiiVaultItem['category'], string> = {
  AD: 'Ad / Soyad',
  FIN: 'FİN kod',
  SV: 'Şəxsiyyət vəs.',
  TEL: 'Telefon',
  EMAIL: 'E-poçt',
  BANK: 'Bank / IBAN',
  DOGUM: 'Doğum tarixi',
  UNVAN: 'Ünvan',
};

const SOURCE_LABELS: Record<DocumentSummary['source_channel'], string> = {
  web_upload: 'Veb yükləmə',
  mobile_scan: 'Mobil skan (QR)',
  api_upload: 'API inteqrasiyası',
  email_inbound: 'E-poçt qutusu (relay@abusov.com)',
  seed: 'Sistem arxivi / BDU nümunəsi',
};

const PROVIDER_LABELS: Record<DocumentSummary['ai_provider_tier'], string> = {
  tier0_cache: 'Lokal Keş (Tier 0)',
  tier1_gemini: 'Google Gemini (Tier 1)',
  tier2_cloudflare: 'Cloudflare Workers AI (Tier 2)',
  tier3_offline: 'Lokal Oflayn Mühərrik (Tier 3)',
  local_ollama: 'Lokal Ollama LLM',
  blocked_m216: 'Yalnız Lokal · Maddə 2.1.6',
  quarantined: 'Karantin (AI Bloklanıb)',
};

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getSignatureDisplay(doc: DocumentSummary): {
  label: string;
  detail: string;
  toneClass: string;
  icon: 'valid' | 'handwritten' | 'tampered' | 'unsigned';
} {
  if (
    doc.signature_status === 'sig_tampered_or_partial' ||
    doc.fraud_flags?.some((f) => f.code === 'SIG_TAMPERED')
  ) {
    return {
      label: 'Rəqəmsal imza pozulub',
      detail: 'Sənəd imzalandıqdan sonra dəyişdirilib və ya kriptoqrafik blok zədələnib.',
      toneClass: 'bg-red-50 text-red-700 border-red-200',
      icon: 'tampered',
    };
  }
  if (
    doc.signature_status === 'sima_valid' ||
    doc.signature_status === 'asan_valid' ||
    doc.signature_status === 'digital_valid'
  ) {
    const label =
      doc.signature_status === 'asan_valid'
        ? 'ASAN İmza təsdiqləndi'
        : doc.signature_status === 'digital_valid'
          ? 'Rəqəmsal imza təsdiqləndi'
          : 'SİMA İmza təsdiqləndi';
    return {
      label,
      detail: doc.signature_issuer
        ? `Sertifikat verən: ${doc.signature_issuer}`
        : 'Kriptoqrafik elektron imza bloku yoxlanılıb.',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: 'valid',
    };
  }
  if (doc.signature_status === 'handwritten_detected') {
    return {
      label: 'Əlyazma imza aşkarlandı',
      detail: 'Skan / foto sənəddə əlyazma imza sahəsi təsdiqlənib.',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: 'handwritten',
    };
  }
  return {
    label: 'İmzasız (Maddə 6.4)',
    detail: 'Elektron və ya əlyazma imza aşkarlanmadı — rəsmi qəbul zamanı yoxlanılmalıdır.',
    toneClass: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: 'unsigned',
  };
}

export function DocumentInfoModal({ doc, onClose }: DocumentInfoModalProps) {
  const [piiItems, setPiiItems] = useState<PiiVaultItem[]>([]);
  const [loadingPii, setLoadingPii] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  useEffect(() => {
    if (!doc) return;
    setCopiedHash(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, onClose]);

  useEffect(() => {
    if (!doc) {
      setPiiItems([]);
      return;
    }
    let cancelled = false;
    setLoadingPii(true);
    (async () => {
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { pii_items?: PiiVaultItem[] };
        if (!cancelled) {
          setPiiItems(Array.isArray(data.pii_items) ? data.pii_items : []);
        }
      } catch {
        // non-fatal
      } finally {
        if (!cancelled) setLoadingPii(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc]);

  const piiBreakdown = useMemo(() => {
    const counts = new Map<PiiVaultItem['category'], number>();
    for (const item of piiItems) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [piiItems]);

  if (typeof document === 'undefined') return null;

  const isImageLike = Boolean(
    doc &&
      ((doc.mime_type || '').startsWith('image/') ||
        /\.(jpg|jpeg|png|webp|heic|heif)$/i.test(doc.original_filename || '') ||
        doc.source_channel === 'mobile_scan')
  );

  const handleCopySha = async () => {
    if (!doc?.file_sha256) return;
    try {
      await navigator.clipboard.writeText(doc.file_sha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return createPortal(
    <AnimatePresence>
      {doc && (
        <motion.div
          key="doc-info-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          data-modal-open="true"
          className="fixed inset-0 z-[110] bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <motion.div
            key={doc.id}
            role="dialog"
            aria-modal="true"
            aria-labelledby="doc-info-modal-title"
            data-testid="doc-info-modal"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[580px] max-h-[88vh] rounded-2xl bg-[#F8FAFC] border border-[#CBD5E1] shadow-[0_24px_60px_rgba(15,23,42,0.28)] flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="px-5 py-3.5 bg-white border-b border-[#CBD5E1] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#2563EB] flex items-center justify-center shrink-0">
                  <Info size={16} strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <h2
                    id="doc-info-modal-title"
                    className="text-[14px] font-semibold text-[#0F172A] leading-tight"
                  >
                    Sənəd haqqında
                  </h2>
                  <p className="text-[12px] text-[#64748B] truncate mt-0.5">
                    {doc.original_filename}
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="doc-info-close-btn"
                onClick={onClose}
                aria-label="Bağla"
                className="h-8 w-8 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] inline-flex items-center justify-center transition-colors shrink-0"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-[12.5px]">
              {/* Section 1: Signature & Security Status */}
              {(() => {
                const sig = getSignatureDisplay(doc);
                return (
                  <div className="rounded-xl bg-white border border-[#CBD5E1] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold uppercase tracking-wide text-[#475569]">
                        İmza və Təhlükəsizlik
                      </span>
                      <span
                        data-testid="info-signature-badge"
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11.5px] font-semibold ${sig.toneClass}`}
                      >
                        {sig.icon === 'valid' && <CheckCircle2 size={12} strokeWidth={2.2} />}
                        {sig.icon === 'handwritten' && <Pen size={12} strokeWidth={2.1} />}
                        {sig.icon === 'tampered' && <ShieldAlert size={12} strokeWidth={2.2} />}
                        {sig.icon === 'unsigned' && <AlertTriangle size={12} strokeWidth={2.1} />}
                        <span>{sig.label}</span>
                      </span>
                    </div>
                    <p className="text-[12px] text-[#475569] leading-relaxed">{sig.detail}</p>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {isImageLike && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium">
                          <ShieldCheck size={11} strokeWidth={2} />
                          <span>EXIF / GPS təmizlənib</span>
                        </span>
                      )}
                      {doc.special_category_m216 === 1 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-purple-800 text-[11px] font-medium">
                          <Lock size={11} strokeWidth={2} />
                          <span>Maddə 2.1.6 · Yalnız lokal (0 bayt bulud)</span>
                        </span>
                      )}
                      {doc.m713_conflict_lock === 1 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-700 text-[11px] font-medium">
                          <Lock size={11} strokeWidth={2} />
                          <span>Maddə 7.13 · Maraqların toqquşması kilidi</span>
                        </span>
                      )}
                      {doc.fraud_flags?.map((flag) => (
                        <span
                          key={flag.code}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-700 text-[11px] font-medium"
                        >
                          <ShieldAlert size={11} strokeWidth={2} />
                          <span>{flag.title_az}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Section 2: Cryptographic Integrity & PII Vault */}
              <div className="rounded-xl bg-white border border-[#CBD5E1] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#475569]">
                    <Fingerprint size={13} strokeWidth={2} className="text-[#2563EB]" />
                    <span>SHA-256 Bütövlük və Məxfilik</span>
                  </span>
                  <button
                    type="button"
                    data-testid="info-copy-sha256-btn"
                    onClick={handleCopySha}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11.5px] font-medium transition-colors ${
                      copiedHash
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                    }`}
                  >
                    {copiedHash ? <Check size={11.5} strokeWidth={2.2} /> : <Copy size={11.5} />}
                    <span>{copiedHash ? 'Kopyalandı' : 'SHA-256 kopyala'}</span>
                  </button>
                </div>

                <div
                  data-testid="info-sha256-value"
                  className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-2 font-mono text-[11px] text-[#0F172A] break-all select-all"
                >
                  {doc.file_sha256 || '—'}
                </div>

                <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[12px] text-[#475569]">
                    Lokal PII seyfi:{' '}
                    <strong className="font-semibold text-[#0F172A]">
                      {doc.pii_count} qorunan element
                    </strong>
                  </span>
                  {loadingPii ? (
                    <span className="text-[11px] text-[#94A3B8]">Yüklənir...</span>
                  ) : piiBreakdown.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {piiBreakdown.map(([cat, count]) => (
                        <span
                          key={cat}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[10.5px] font-medium"
                        >
                          <span>{PII_CATEGORY_LABELS[cat] || cat}</span>
                          <span className="font-mono">×{count}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Section 3: File Metadata */}
              <div className="rounded-xl bg-white border border-[#CBD5E1] p-3.5 space-y-2">
                <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#475569]">
                  <FileText size={13} strokeWidth={2} className="text-[#475569]" />
                  <span>Fayl parametrləri</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Format / MIME</dt>
                    <dd className="font-medium text-[#0F172A] truncate font-mono text-[11.5px]">
                      {doc.mime_type || '—'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Fayl ölçüsü · Səhifə</dt>
                    <dd className="font-medium text-[#0F172A] tabular-nums">
                      {formatFileSize(doc.file_size_bytes)} · {doc.page_count || 1} səh.
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Daxilolma kanalı</dt>
                    <dd className="font-medium text-[#0F172A]">
                      {SOURCE_LABELS[doc.source_channel] || doc.source_channel}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Emal kanalı</dt>
                    <dd className="font-medium text-[#0F172A]">
                      Kanal {doc.processing_channel} (
                      {doc.processing_channel === 'B' ? 'OCR / Vizual' : 'Birbaşa mətn'})
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Daxil olma tarixi</dt>
                    <dd className="font-medium text-[#0F172A] tabular-nums">
                      {formatDateTimeAz(doc.created_at)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Qeydiyyat / Son tarix</dt>
                    <dd className="font-medium text-[#0F172A] tabular-nums">
                      {doc.reg_number ? `№ ${doc.reg_number} · ` : ''}
                      {formatShortDateAz(doc.due_date_iso)}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Section 4: AI Classification Telemetry */}
              <div className="rounded-xl bg-white border border-[#CBD5E1] p-3.5 space-y-2">
                <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-[#475569]">
                  {doc.ai_provider_tier === 'tier3_offline' || doc.special_category_m216 === 1 ? (
                    <Cpu size={13} strokeWidth={2} className="text-[#475569]" />
                  ) : (
                    <Sparkles size={13} strokeWidth={2} className="text-[#2563EB]" />
                  )}
                  <span>AI Təsnifat Məlumatları</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Mühərrik səviyyəsi</dt>
                    <dd className="font-medium text-[#0F172A] truncate">
                      {PROVIDER_LABELS[doc.ai_provider_tier] || doc.ai_provider_tier}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Model</dt>
                    <dd className="font-medium text-[#0F172A] truncate font-mono text-[11.5px]">
                      {doc.ai_model_used || '—'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Əminlik · Cavab müddəti</dt>
                    <dd className="font-medium text-[#0F172A] tabular-nums">
                      {doc.ai_confidence}% · {doc.ai_latency_ms} ms
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[#64748B]">Hüquqi əsas (SLA)</dt>
                    <dd className="font-medium text-[#0F172A]">
                      {doc.sla_law_article} ({doc.sla_working_days <= 1 ? '24 saat' : `${doc.sla_working_days} iş günü`})
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 bg-white border-t border-[#CBD5E1] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <a
                  href={`/api/documents/${encodeURIComponent(doc.id)}/preview?raw=1`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[12px] font-medium text-[#334155] transition-colors"
                >
                  <ArrowUpRight size={13} strokeWidth={2} />
                  <span>Yeni tabda aç</span>
                </a>
                <a
                  href={`/api/documents/${encodeURIComponent(doc.id)}/preview?raw=1&download=1`}
                  download={doc.original_filename}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[12px] font-medium text-[#334155] transition-colors"
                >
                  <Download size={13} strokeWidth={2} />
                  <span>Faylı yüklə</span>
                </a>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-4 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] text-[#0F172A] text-[12.5px] font-medium transition-colors"
              >
                Bağla
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

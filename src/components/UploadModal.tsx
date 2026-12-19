'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  UploadCloud,
  X,
} from 'lucide-react';
import type { DocFolder, DocumentSummary } from '@/lib/types';

export interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (docId: string, folder: DocFolder) => void;
  onAnyUploaded?: () => void;
}

type UploadPipelineStage = 1 | 2 | 3 | 4;

interface UploadItemRow {
  localId: string;
  filename: string;
  state: 'uploading' | 'done' | 'error';
  stage: UploadPipelineStage;
  doc?: DocumentSummary;
  error?: string;
}

const UPLOAD_PIPELINE_STEPS: {
  stage: UploadPipelineStage;
  label: string;
  microLabel: string;
  pct: number;
}[] = [
  { stage: 1, label: 'Fayl yoxlanır', microLabel: '1. Fayl yoxlanır', pct: 25 },
  { stage: 2, label: 'İmza & PII filtr', microLabel: '2. İmza & PII', pct: 55 },
  { stage: 3, label: 'AI təsnifat', microLabel: '3. AI təsnifat', pct: 82 },
  { stage: 4, label: 'Hazırdır', microLabel: '4. Hazırdır', pct: 100 },
];

function getUploadStageMeta(stage: UploadPipelineStage) {
  return UPLOAD_PIPELINE_STEPS.find((s) => s.stage === stage) ?? UPLOAD_PIPELINE_STEPS[0];
}

interface ScanTokenPayload {
  token: string;
  scan_url: string;
  local_scan_url: string;
  expires_at: string;
  qr_data_url: string;
  lan_scan_url?: string | null;
  lan_host_label?: string | null;
  lan_qr_data_url?: string | null;
}

function getFileIcon(filename: string) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.eml')) return Mail;
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp')) {
    return ImageIcon;
  }
  return FileText;
}

function getUploadStatusPill(doc: DocumentSummary): {
  label: string;
  toneClass: string;
  icon: 'check' | 'lock' | 'shield' | 'ban' | 'warning';
} {
  if ((doc.fraud_flags?.length ?? 0) > 0 || doc.signature_status === 'sig_tampered_or_partial') {
    return {
      label: 'Saxtakarlıq · Karantin',
      toneClass: 'bg-rose-50 text-rose-700 border-rose-200/90',
      icon: 'shield',
    };
  }
  if (doc.folder === 'quarantine' || doc.injection_detected === 1) {
    return {
      label: 'Şübhəli əmr · Karantin',
      toneClass: 'bg-red-50 text-red-700 border-red-200/80',
      icon: 'shield',
    };
  }
  if (doc.folder === 'spam') {
    return {
      label: 'Aidiyyətsiz · Spam',
      toneClass: 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]',
      icon: 'ban',
    };
  }
  if (doc.status === 'needs_manual_review') {
    return {
      label: 'Əl ilə yoxlama',
      toneClass: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: 'warning',
    };
  }
  if (doc.special_category_m216 === 1) {
    return {
      label: 'Yalnız lokal',
      toneClass: 'bg-purple-50 text-purple-700 border-purple-200/80',
      icon: 'lock',
    };
  }
  if (doc.m713_conflict_lock === 1 || doc.confidential === 1) {
    return {
      label: 'Məxfi · Rektorluq',
      toneClass: 'bg-red-50 text-red-700 border-red-200/80',
      icon: 'lock',
    };
  }
  if (doc.signature_status === 'sima_valid') {
    return {
      label: 'SİMA · Gələnlər',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      icon: 'check',
    };
  }
  if (doc.signature_status === 'asan_valid') {
    return {
      label: 'ASAN · Gələnlər',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      icon: 'check',
    };
  }
  if (doc.signature_status === 'digital_valid') {
    return {
      label: 'İmzalı · Gələnlər',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      icon: 'check',
    };
  }
  if (doc.signature_status === 'handwritten_detected') {
    return {
      label: 'Əlyazma · Gələnlər',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      icon: 'check',
    };
  }
  return {
    label: 'Gələnlər',
    toneClass: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#DBEAFE]',
    icon: 'check',
  };
}

function formatCountdown(expiresAtIso: string | undefined): string {
  if (!expiresAtIso) return '15:00';
  const diffSec = Math.max(0, Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000));
  const mm = String(Math.floor(diffSec / 60)).padStart(2, '0');
  const ss = String(diffSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function UploadModal({ open, onClose, onUploaded, onAnyUploaded }: UploadModalProps) {
  const [dragOver, setDragOver] = useState(false);
  const [items, setItems] = useState<UploadItemRow[]>([]);
  const [scanToken, setScanToken] = useState<ScanTokenPayload | null>(null);
  const [qrMode, setQrMode] = useState<'cloud' | 'lan'>('cloud');
  const [rotatingToken, setRotatingToken] = useState(false);
  const [countdown, setCountdown] = useState('15:00');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageTimersRef = useRef<Set<number>>(new Set());
  const prevOpenRef = useRef(false);

  useEffect(() => {
    const timers = stageTimersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      stageTimersRef.current.forEach((id) => window.clearTimeout(id));
      stageTimersRef.current.clear();
      setItems([]);
    }
    prevOpenRef.current = open;
  }, [open]);

  const loadScanToken = useCallback(async (rotate = false) => {
    setRotatingToken(true);
    try {
      const res = await fetch(`/api/scan-token${rotate ? '?rotate=1' : ''}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as ScanTokenPayload;
      setScanToken(data);
      setCountdown(formatCountdown(data.expires_at));
    } catch {
      // ignore
    } finally {
      setRotatingToken(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadScanToken(false);
  }, [open, loadScanToken]);

  useEffect(() => {
    if (!open || !scanToken?.expires_at) return;
    const update = () => setCountdown(formatCountdown(scanToken.expires_at));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [open, scanToken]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const uploadFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const newRows: UploadItemRow[] = files.map((f, idx) => ({
      localId: `${Date.now()}-${idx}-${f.name}`,
      filename: f.name,
      state: 'uploading',
      stage: 1,
    }));

    setItems((prev) => [...newRows, ...prev]);

    await Promise.all(
      files.map(async (file, i) => {
        const targetId = newRows[i].localId;
        let settled = false;

        const t1 = window.setTimeout(() => {
          if (settled) return;
          setItems((prev) =>
            prev.map((row) =>
              row.localId === targetId && row.state === 'uploading'
                ? { ...row, stage: 2 }
                : row
            )
          );
        }, 280);

        const t2 = window.setTimeout(() => {
          if (settled) return;
          setItems((prev) =>
            prev.map((row) =>
              row.localId === targetId && row.state === 'uploading'
                ? { ...row, stage: 3 }
                : row
            )
          );
        }, 680);

        stageTimersRef.current.add(t1);
        stageTimersRef.current.add(t2);

        try {
          const fd = new FormData();
          fd.append('files', file);
          const res = await fetch('/api/documents/ingest', {
            method: 'POST',
            body: fd,
          });
          let data: {
            processed?: DocumentSummary[];
            errors?: Array<{ reason_az?: string }>;
            error?: string;
          } = {};
          try {
            data = await res.json();
          } catch {
            data = { error: `Server cavabı oxunmadı (${res.status})` };
          }
          settled = true;
          if (res.ok && Array.isArray(data.processed) && data.processed.length > 0) {
            const doc = data.processed[0] as DocumentSummary;
            setItems((prev) =>
              prev.map((row) =>
                row.localId === targetId ? { ...row, state: 'done', stage: 4, doc } : row
              )
            );
            onAnyUploaded?.();
          } else {
            const reason =
              data.errors?.[0]?.reason_az || data.error || 'Fayl emal edilə bilmədi';
            setItems((prev) =>
              prev.map((row) =>
                row.localId === targetId ? { ...row, state: 'error', error: reason } : row
              )
            );
          }
        } catch {
          settled = true;
          setItems((prev) =>
            prev.map((row) =>
              row.localId === targetId
                ? { ...row, state: 'error', error: 'Şəbəkə xətası' }
                : row
            )
          );
        } finally {
          settled = true;
          window.clearTimeout(t1);
          window.clearTimeout(t2);
          stageTimersRef.current.delete(t1);
          stageTimersRef.current.delete(t2);
        }
      })
    );
  }, [onAnyUploaded]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 backdrop-blur-sm bg-slate-900/25 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sənəd Yüklə və ya Skan Et"
        className="max-w-[780px] w-full rounded-2xl bg-white shadow-2xl border border-[#E5E7EB] overflow-hidden relay-modal-in"
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UploadCloud size={18} strokeWidth={1.85} className="text-[#374151] shrink-0" />
            <h2 className="text-[15px] font-semibold text-[#111827]">
              Sənəd Yüklə və ya Skan Et
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bağla"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
          >
            <X size={16} strokeWidth={1.85} />
          </button>
        </div>

        {/* 2-Column Body */}
        <div className="p-5 flex flex-col md:flex-row gap-5">
          {/* Left: Dropzone + Live Processed File Rows */}
          <div className="flex-1 min-w-0 flex flex-col gap-3">
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files?.length) {
                  uploadFiles(e.dataTransfer.files);
                }
              }}
              className={`rounded-xl border-2 border-dashed text-center cursor-pointer transition-colors ${
                items.length === 0
                  ? 'flex-1 flex flex-col items-center justify-center p-8'
                  : 'p-5'
              } ${
                dragOver
                  ? 'border-[#2563EB] bg-[#EFF6FF]'
                  : 'border-[#BFDBFE] bg-[#F8FAFC] hover:bg-[#EFF6FF]/60 hover:border-[#2563EB]'
              }`}
            >
              <UploadCloud
                size={26}
                strokeWidth={1.75}
                className="mx-auto text-[#2563EB] mb-2"
              />
              <div className="text-[13.5px] font-semibold text-[#111827]">
                Faylları bura sürükləyin və ya seçin
              </div>
              <div className="mt-1 text-[11.5px] text-[#6B7280]">
                PDF, DOCX, EML (əlavəli), TXT, CSV, JPG/PNG · Maks. 15 MB
              </div>
              {items.length === 0 && (
                <div className="text-[11px] text-[#9CA3AF] mt-3">
                  Lokal PII filtr · İmza yoxlaması · Avtomatik yönləndirmə
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.eml,.txt,.csv,.jpg,.jpeg,.png,.webp"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    uploadFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {items.length > 0 && (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
                {items.map((row) => {
                  const FileIcon = getFileIcon(row.filename);
                  const pill = row.doc ? getUploadStatusPill(row.doc) : null;
                  const stageMeta = getUploadStageMeta(row.state === 'done' ? 4 : row.stage);
                  const isManualReview =
                    row.state === 'done' && row.doc?.status === 'needs_manual_review';

                  return (
                    <button
                      key={row.localId}
                      type="button"
                      disabled={row.state !== 'done' || !row.doc}
                      onClick={() => {
                        if (row.doc) {
                          onUploaded(row.doc.id, row.doc.folder);
                          onClose();
                        }
                      }}
                      className={`w-full px-3 py-2.5 rounded-xl border border-[#E5E7EB] bg-white flex flex-col gap-2 text-left transition-colors ${
                        row.state === 'done'
                          ? 'hover:border-[#2563EB] hover:bg-[#F9FAFB] cursor-pointer'
                          : 'cursor-default'
                      }`}
                    >
                      <div className="w-full flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileIcon size={15} strokeWidth={1.75} className="text-[#6B7280] shrink-0" />
                          <span className="text-[13px] font-medium text-[#111827] truncate">
                            {row.filename}
                          </span>
                        </div>

                        {row.state === 'uploading' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#DBEAFE] text-[11px] font-medium whitespace-nowrap shrink-0">
                            <Loader2 size={11} strokeWidth={2} className="animate-spin shrink-0" />
                            <span>
                              {stageMeta.label} · {stageMeta.pct}%
                            </span>
                          </span>
                        )}

                        {row.state === 'error' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200/80 text-[11.5px] font-medium whitespace-nowrap shrink-0 max-w-[200px] truncate">
                            <ShieldAlert size={11} strokeWidth={2} className="shrink-0" />
                            <span className="truncate">{row.error || 'Xəta'}</span>
                          </span>
                        )}

                        {row.state === 'done' && pill && (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11.5px] font-medium whitespace-nowrap shrink-0 ${pill.toneClass}`}
                          >
                            {pill.icon === 'check' && <CheckCircle2 size={11} strokeWidth={2} />}
                            {pill.icon === 'lock' && <Lock size={11} strokeWidth={2} />}
                            {pill.icon === 'shield' && <ShieldAlert size={11} strokeWidth={2} />}
                            {pill.icon === 'ban' && <Ban size={11} strokeWidth={2} />}
                            {pill.icon === 'warning' && <AlertTriangle size={11} strokeWidth={2} />}
                            <span>{pill.label}</span>
                          </span>
                        )}
                      </div>

                      {/* 4-Stage Pipeline Progress Bar + Micro-Labels */}
                      <div className="w-full space-y-1.5">
                        <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ${
                              row.state === 'done'
                                ? isManualReview
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                                : row.state === 'error'
                                  ? 'bg-red-500'
                                  : 'bg-[#2563EB]'
                            }`}
                            style={{ width: `${stageMeta.pct}%` }}
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          {UPLOAD_PIPELINE_STEPS.map((step) => {
                            const isCompleted =
                              row.state === 'done' ||
                              (row.state === 'uploading' && row.stage > step.stage) ||
                              (row.state === 'error' && row.stage > step.stage);
                            const isActive =
                              row.state === 'uploading' && row.stage === step.stage;
                            const isErrorStep =
                              row.state === 'error' && row.stage === step.stage;

                            return (
                              <span
                                key={step.stage}
                                className={`inline-flex items-center gap-1 text-[10.5px] leading-none whitespace-nowrap shrink-0 ${
                                  isCompleted
                                    ? isManualReview
                                      ? 'text-amber-700 font-medium'
                                      : 'text-emerald-700 font-medium'
                                    : isActive
                                      ? 'text-[#2563EB] font-semibold'
                                      : isErrorStep
                                        ? 'text-red-700 font-medium'
                                        : 'text-[#9CA3AF]'
                                }`}
                              >
                                {isCompleted ? (
                                  isManualReview && step.stage === 4 ? (
                                    <AlertTriangle
                                      size={10}
                                      strokeWidth={2.25}
                                      className="text-amber-600 shrink-0"
                                    />
                                  ) : (
                                    <Check
                                      size={10}
                                      strokeWidth={2.25}
                                      className={
                                        isManualReview
                                          ? 'text-amber-600 shrink-0'
                                          : 'text-emerald-600 shrink-0'
                                      }
                                    />
                                  )
                                ) : isActive ? (
                                  <Loader2
                                    size={10}
                                    strokeWidth={2}
                                    className="animate-spin text-[#2563EB] shrink-0"
                                  />
                                ) : isErrorStep ? (
                                  <ShieldAlert
                                    size={10}
                                    strokeWidth={2}
                                    className="text-red-600 shrink-0"
                                  />
                                ) : (
                                  <span className="h-1.5 w-1.5 rounded-full bg-[#D1D5DB] shrink-0" />
                                )}
                                <span>{step.microLabel}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Mobile QR Scan Panel */}
          <div className="w-full md:w-[250px] shrink-0 rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4 flex flex-col items-center text-center">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#111827]">
              <Smartphone size={14} strokeWidth={1.85} className="text-[#374151] shrink-0" />
              <span>Telefonla skan et</span>
            </div>

            {scanToken?.lan_qr_data_url && (
              <div className="mt-2 inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setQrMode('cloud')}
                  className={`px-2 py-0.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                    qrMode === 'cloud'
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  Bulud
                </button>
                <button
                  type="button"
                  onClick={() => setQrMode('lan')}
                  className={`px-2 py-0.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                    qrMode === 'lan'
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  Lokal Wi-Fi
                </button>
              </div>
            )}

            <div className="mt-2.5 bg-white p-2.5 rounded-xl border border-[#E5E7EB] shadow-sm">
              {(qrMode === 'lan' && scanToken?.lan_qr_data_url ? scanToken.lan_qr_data_url : scanToken?.qr_data_url) ? (
                <img
                  src={
                    qrMode === 'lan' && scanToken?.lan_qr_data_url
                      ? scanToken.lan_qr_data_url
                      : scanToken?.qr_data_url
                  }
                  alt="Mobil skan QR kodu"
                  className="w-[164px] h-[164px] block"
                />
              ) : (
                <div className="w-[164px] h-[164px] flex items-center justify-center text-[12px] text-[#9CA3AF]">
                  QR yüklənir...
                </div>
              )}
            </div>

            {scanToken?.local_scan_url ? (
              <a
                href={scanToken.local_scan_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2.5 text-[12px] font-mono font-medium text-[#2563EB] hover:underline whitespace-nowrap"
              >
                {qrMode === 'lan' && scanToken.lan_host_label
                  ? scanToken.lan_host_label
                  : 'relay.abusov.com/scan'}
              </a>
            ) : (
              <span className="mt-2.5 text-[12px] font-mono font-medium text-[#2563EB]">
                relay.abusov.com/scan
              </span>
            )}

            <div className="mt-2 flex items-center justify-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-[#E5E7EB] text-[12px] font-mono text-[#374151] whitespace-nowrap shrink-0">
                <Clock size={12} strokeWidth={1.75} className="text-[#6B7280]" />
                <span>{countdown}</span>
              </span>

              <button
                type="button"
                disabled={rotatingToken}
                onClick={() => loadScanToken(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-[#E5E7EB] hover:bg-[#F3F4F6] disabled:opacity-60 text-[12px] font-medium text-[#374151] whitespace-nowrap shrink-0 transition-colors"
              >
                <RefreshCw
                  size={12}
                  strokeWidth={1.75}
                  className={rotatingToken ? 'animate-spin' : ''}
                />
                <span>Yenilə</span>
              </button>
            </div>

            <p className="mt-2.5 text-[11px] leading-snug text-[#6B7280]">
              Telefon yalnız yeni skan göndərir — bütün kargüzarlıq bölmələri bağlıdır (403)
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

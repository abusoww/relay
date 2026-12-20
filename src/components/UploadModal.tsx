'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import { extractTransferFiles } from '@/lib/transfer-files';
import type { DocFolder, DocumentSummary } from '@/lib/types';

export interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  onRequestOpen?: () => void;
  onUploaded: (docId: string, folder: DocFolder) => void;
  onAnyUploaded?: () => void;
  onOpenSentFolder?: () => void;
  autoRouteEnabled?: boolean;
  autoRouteMinConfidence?: number;
  pendingDroppedFiles?: File[] | null;
  onConsumedPendingFiles?: () => void;
  externalWarning?: string | null;
  onClearExternalWarning?: () => void;
}

const CLIENT_UPLOAD_CONCURRENCY = 2;
const MAX_MODAL_RENDERED_ROWS = 50;

type UploadPipelineStage = 1 | 2 | 3 | 4;

interface UploadItemRow {
  localId: string;
  filename: string;
  state: 'queued' | 'uploading' | 'done' | 'error' | 'skipped' | 'cancelled';
  stage: UploadPipelineStage;
  doc?: DocumentSummary;
  error?: string;
  skipNote?: string;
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
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.heic') ||
    lower.endsWith('.heif') ||
    lower.endsWith('.avif')
  ) {
    return ImageIcon;
  }
  return FileText;
}

function getSkippedSystemFileReason(filename: string): string | null {
  const normalized = (filename || '').trim().replace(/\\/g, '/').toLowerCase();
  const base = normalized.split('/').pop() || normalized;
  if (base === 'qnv.docx') {
    return 'AzDOC tarixçə vərəqi ötürüldü — yalnız əsas sənəd yüklənir';
  }
  if (base.startsWith('dms.bsu.edu.az')) {
    return 'AzDOC sistem qeydiyyat kartı ötürüldü — yalnız əsas sənəd yüklənir';
  }
  if (base.startsWith('~$') || base.startsWith('.-lock.')) {
    return 'Müvəqqəti Office kilid faylı ötürüldü';
  }
  return null;
}

function getUploadStatusPill(doc: DocumentSummary): {
  label: string;
  toneClass: string;
  icon: 'check' | 'lock' | 'shield' | 'ban' | 'warning' | 'zap';
} {
  if (doc.folder === 'sent' && doc.auto_routed === 1) {
    return {
      label: doc.reg_number ? `Avto-göndərildi · № ${doc.reg_number}` : 'Avto-göndərildi · Göndərilənlər',
      toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: 'zap',
    };
  }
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

export function UploadModal({
  open,
  onClose,
  onRequestOpen,
  onUploaded,
  onAnyUploaded,
  onOpenSentFolder,
  autoRouteEnabled = false,
  autoRouteMinConfidence = 85,
  pendingDroppedFiles,
  onConsumedPendingFiles,
  externalWarning,
  onClearExternalWarning,
}: UploadModalProps) {
  const [dragOver, setDragOver] = useState(false);
  const [items, setItems] = useState<UploadItemRow[]>([]);
  const [bgDockDismissed, setBgDockDismissed] = useState(false);
  const [localWarning, setLocalWarning] = useState<string | null>(null);
  const [scanToken, setScanToken] = useState<ScanTokenPayload | null>(null);
  const [qrMode, setQrMode] = useState<'cloud' | 'lan'>('cloud');
  const [rotatingToken, setRotatingToken] = useState(false);
  const [countdown, setCountdown] = useState('15:00');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageTimersRef = useRef<Set<number>>(new Set());
  const prevOpenRef = useRef(false);
  const pendingQueueRef = useRef<Array<{ file: File; localId: string }>>([]);
  const activeWorkersRef = useRef(0);
  const activeAbortsRef = useRef<Map<string, AbortController>>(new Map());
  const reopenedFromDockRef = useRef(false);
  const itemsRef = useRef<UploadItemRow[]>(items);
  itemsRef.current = items;

  useEffect(() => {
    const timers = stageTimersRef.current;
    const aborts = activeAbortsRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      aborts.forEach((ctrl) => ctrl.abort());
      aborts.clear();
      pendingQueueRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const hasActiveUploads = itemsRef.current.some(
        (r) => r.state === 'queued' || r.state === 'uploading'
      );
      const fromDock = reopenedFromDockRef.current;
      reopenedFromDockRef.current = false;
      if (!hasActiveUploads && !fromDock && (!pendingDroppedFiles || pendingDroppedFiles.length === 0)) {
        setItems([]);
      }
      setLocalWarning(null);
    }
    prevOpenRef.current = open;
  }, [open, pendingDroppedFiles]);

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

  const startNextWorker = useCallback(() => {
    activeWorkersRef.current += 1;
    (async () => {
      try {
        while (pendingQueueRef.current.length > 0) {
          const next = pendingQueueRef.current.shift();
          if (!next) break;
          const { file, localId: targetId } = next;

          setItems((prev) =>
            prev.map((r) =>
              r.localId === targetId ? { ...r, state: 'uploading', stage: 1 } : r
            )
          );

          let settled = false;
          const t1 = window.setTimeout(() => {
            if (settled) return;
            setItems((prev) =>
              prev.map((r) =>
                r.localId === targetId && r.state === 'uploading'
                  ? { ...r, stage: 2 }
                  : r
              )
            );
          }, 280);

          const t2 = window.setTimeout(() => {
            if (settled) return;
            setItems((prev) =>
              prev.map((r) =>
                r.localId === targetId && r.state === 'uploading'
                  ? { ...r, stage: 3 }
                  : r
              )
            );
          }, 680);

          stageTimersRef.current.add(t1);
          stageTimersRef.current.add(t2);

          const controller = new AbortController();
          activeAbortsRef.current.set(targetId, controller);

          try {
            const fd = new FormData();
            fd.append('files', file);
            const res = await fetch('/api/documents/ingest', {
              method: 'POST',
              body: fd,
              signal: controller.signal,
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
                prev.map((r) =>
                  r.localId === targetId ? { ...r, state: 'done', stage: 4, doc } : r
                )
              );
              onAnyUploaded?.();
            } else {
              const reason =
                data.errors?.[0]?.reason_az || data.error || 'Fayl emal edilə bilmədi';
              setItems((prev) =>
                prev.map((r) =>
                  r.localId === targetId ? { ...r, state: 'error', error: reason } : r
                )
              );
            }
          } catch (err) {
            settled = true;
            if (err instanceof DOMException && err.name === 'AbortError') {
              setItems((prev) =>
                prev.map((r) =>
                  r.localId === targetId
                    ? { ...r, state: 'cancelled', error: 'Dayandırıldı' }
                    : r
                )
              );
            } else {
              setItems((prev) =>
                prev.map((r) =>
                  r.localId === targetId
                    ? { ...r, state: 'error', error: 'Şəbəkə xətası' }
                    : r
                )
              );
            }
          } finally {
            settled = true;
            window.clearTimeout(t1);
            window.clearTimeout(t2);
            stageTimersRef.current.delete(t1);
            stageTimersRef.current.delete(t2);
            activeAbortsRef.current.delete(targetId);
          }
        }
      } finally {
        activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
        if (activeWorkersRef.current === 0 && pendingQueueRef.current.length === 0) {
          onAnyUploaded?.();
        }
      }
    })();
  }, [onAnyUploaded]);

  const cancelRemainingUploads = useCallback(() => {
    pendingQueueRef.current = [];
    stageTimersRef.current.forEach((id) => window.clearTimeout(id));
    stageTimersRef.current.clear();
    activeAbortsRef.current.forEach((ctrl) => ctrl.abort());
    activeAbortsRef.current.clear();
    setItems((prev) =>
      prev.map((r) =>
        r.state === 'queued' || r.state === 'uploading'
          ? { ...r, state: 'cancelled', error: 'Dayandırıldı' }
          : r
      )
    );
  }, []);

  const uploadFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      setBgDockDismissed(false);

      const nowTs = Date.now();
      const skippedRows: UploadItemRow[] = [];
      const queuedEntries: Array<{ file: File; row: UploadItemRow }> = [];

      files.forEach((f, idx) => {
        const skipReason = getSkippedSystemFileReason(f.name);
        if (skipReason) {
          skippedRows.push({
            localId: `${nowTs}-skip-${idx}-${f.name}`,
            filename: f.name,
            state: 'skipped',
            stage: 4,
            skipNote: skipReason,
          });
        } else {
          queuedEntries.push({
            file: f,
            row: {
              localId: `${nowTs}-${idx}-${f.name}`,
              filename: f.name,
              state: 'queued',
              stage: 1,
            },
          });
        }
      });

      const newRows: UploadItemRow[] = [
        ...queuedEntries.map((e) => e.row),
        ...skippedRows,
      ];
      setItems((prev) => [...newRows, ...prev]);

      if (queuedEntries.length === 0) return;

      for (const entry of queuedEntries) {
        pendingQueueRef.current.push({ file: entry.file, localId: entry.row.localId });
      }

      while (
        activeWorkersRef.current < CLIENT_UPLOAD_CONCURRENCY &&
        pendingQueueRef.current.length > 0
      ) {
        startNextWorker();
      }
    },
    [startNextWorker]
  );

  // Auto-ingest files dropped anywhere onto the Relay window
  useEffect(() => {
    if (!open || !pendingDroppedFiles || pendingDroppedFiles.length === 0) return;
    setItems((prev) =>
      prev.some((r) => r.state === 'queued' || r.state === 'uploading') ? prev : []
    );
    setLocalWarning(null);
    uploadFiles(pendingDroppedFiles);
    onConsumedPendingFiles?.();
  }, [open, pendingDroppedFiles, uploadFiles, onConsumedPendingFiles]);

  // Scoped Ctrl+V clipboard paste — strictly active ONLY while UploadModal is open!
  useEffect(() => {
    if (!open) return;
    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const hasClipboardFiles = Boolean(e.clipboardData?.files && e.clipboardData.files.length > 0);
      if ((tag === 'INPUT' || tag === 'TEXTAREA') && !hasClipboardFiles) {
        return;
      }
      const { files, crossOriginWarning } = await extractTransferFiles(
        e.clipboardData,
        'clipboard'
      );
      if (files.length > 0) {
        e.preventDefault();
        setLocalWarning(null);
        onClearExternalWarning?.();
        uploadFiles(files);
      } else if (crossOriginWarning) {
        setLocalWarning(crossOriginWarning);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, uploadFiles, onClearExternalWarning]);

  const activeWarning = localWarning || externalWarning;

  const actionableItems = items.filter((r) => r.state !== 'skipped');
  const uploadingItems = items.filter((r) => r.state === 'uploading');
  const queuedCount = items.filter((r) => r.state === 'queued').length;
  const uploadingCount = uploadingItems.length;
  const activeCount = queuedCount + uploadingCount;
  const doneCount = items.filter((r) => r.state === 'done').length;
  const errorCount = items.filter((r) => r.state === 'error').length;
  const cancelledCount = items.filter((r) => r.state === 'cancelled').length;
  const skippedCount = items.filter((r) => r.state === 'skipped').length;
  const autoRoutedCount = items.filter(
    (r) => r.state === 'done' && r.doc?.folder === 'sent' && r.doc?.auto_routed === 1
  ).length;
  const batchPct =
    activeCount === 0
      ? 100
      : Math.min(
          99,
          Math.max(
            4,
            Math.round(
              ((doneCount + errorCount + cancelledCount + uploadingCount * 0.45) /
                Math.max(1, actionableItems.length)) *
                100
            )
          )
        );

  // Auto-dismiss background upload dock 8s after a clean completion
  useEffect(() => {
    if (open || items.length === 0 || activeCount > 0 || errorCount > 0 || bgDockDismissed) {
      return;
    }
    const timer = window.setTimeout(() => {
      setBgDockDismissed(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [open, items.length, activeCount, errorCount, bgDockDismissed]);

  const showBgDock = !open && items.length > 0 && !bgDockDismissed;

  return (
    <>
    <AnimatePresence>
      {open && (
        <motion.div
          key="upload-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          data-modal-open="true"
          className="fixed inset-0 z-50 backdrop-blur-sm bg-[#0F172A]/35 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Sənəd Yüklə və ya Skan Et"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className="max-w-[790px] w-full rounded-2xl bg-white shadow-2xl border border-[#CBD5E1] overflow-hidden"
          >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#CBD5E1] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UploadCloud size={18} strokeWidth={1.85} className="text-[#235789] shrink-0" />
            <h2 className="text-[15px] font-semibold text-[#0F172A]">
              Sənəd Yüklə və ya Skan Et
            </h2>
          </div>
          <button
            type="button"
            data-testid="upload-modal-close-btn"
            onClick={onClose}
            aria-label="Bağla"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
          >
            <X size={16} strokeWidth={1.85} />
          </button>
        </div>

        {/* 2-Column Body */}
        <div className="p-5 flex flex-col md:flex-row gap-5">
          {/* Left: Dropzone + Live Processed File Rows */}
          <div className="flex-1 min-w-0 flex flex-col gap-3">
            {activeWarning && (
              <div
                data-testid="upload-cross-origin-warning"
                className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex items-start justify-between gap-2.5 text-[12px] text-amber-900"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle size={14} strokeWidth={2} className="text-amber-600 shrink-0 mt-0.5" />
                  <span className="leading-snug">{activeWarning}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLocalWarning(null);
                    onClearExternalWarning?.();
                  }}
                  aria-label="Xəbərdarlığı bağla"
                  className="text-amber-700 hover:text-amber-950 shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            <div
              data-testid="upload-modal-dropzone"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragOver(false);
                const { files, crossOriginWarning } = await extractTransferFiles(
                  e.dataTransfer,
                  'suruklenen'
                );
                if (files.length > 0) {
                  setLocalWarning(null);
                  onClearExternalWarning?.();
                  uploadFiles(files);
                } else if (crossOriginWarning) {
                  setLocalWarning(crossOriginWarning);
                }
              }}
              className={`rounded-xl border-2 border-dashed text-center cursor-pointer transition-colors ${
                items.length === 0
                  ? 'flex-1 flex flex-col items-center justify-center p-8'
                  : 'p-5'
              } ${
                dragOver
                  ? 'border-[#235789] bg-[#EDF3F9]'
                  : 'border-[#B6CBE0] bg-[#F8FAFC] hover:bg-[#EDF3F9]/60 hover:border-[#235789]'
              }`}
            >
              <UploadCloud
                size={26}
                strokeWidth={1.75}
                className="mx-auto text-[#235789] mb-2"
              />
              <div className="text-[13.5px] font-semibold text-[#0F172A]">
                Faylları və ya qovluqları bura sürükləyin
              </div>
              <div className="mt-1 text-[11.5px] text-[#475569]">
                PDF, DOCX, EML (əlavəli), HEIC, JPG/PNG/WEBP, TXT, CSV · Maks. 15 MB
              </div>
              <div className="mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#CBD5E1] text-[11px] font-medium text-[#475569]">
                <ClipboardPaste size={11.5} strokeWidth={2} className="text-[#235789]" />
                <span>Ctrl+V ilə buferdən şəkil və ya fayl yapışdırın</span>
              </div>
              {autoRouteEnabled ? (
                <div className="mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-medium text-emerald-800">
                  <Zap size={11.5} strokeWidth={2} className="text-emerald-600 shrink-0" />
                  <span>
                    Avto-yönləndirmə aktivdir (≥{autoRouteMinConfidence}%) · Uyğun yeni sənədlər birbaşa Göndərilənlərə düşür
                  </span>
                </div>
              ) : items.length === 0 ? (
                <div className="text-[11px] text-[#64748B] mt-2.5">
                  Lokal PII filtr · İmza yoxlaması · Avtomatik yönləndirmə
                </div>
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.eml,.txt,.csv,.jpg,.jpeg,.png,.webp,.heic,.heif"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    setLocalWarning(null);
                    onClearExternalWarning?.();
                    uploadFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {items.length > 0 && (() => {
              // Prioritize active/errored/completed items in DOM cap (50 rows max) for smooth 90-231 file batches
              const stateRank: Record<UploadItemRow['state'], number> = {
                uploading: 0,
                error: 1,
                done: 2,
                skipped: 3,
                cancelled: 4,
                queued: 5,
              };
              const orderedRows =
                items.length > MAX_MODAL_RENDERED_ROWS
                  ? [...items].sort((a, b) => stateRank[a.state] - stateRank[b.state])
                  : items;
              const visibleRows = orderedRows.slice(0, MAX_MODAL_RENDERED_ROWS);
              const hiddenCount = orderedRows.length - visibleRows.length;

              return (
              <div className="space-y-2">
                {items.length > 1 && (
                  <div
                    data-testid="upload-modal-batch-summary"
                    className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0 text-[12px]">
                        {activeCount > 0 ? (
                          <Loader2 size={13.5} strokeWidth={2} className="animate-spin text-[#235789] shrink-0" />
                        ) : (
                          <CheckCircle2 size={13.5} strokeWidth={2} className="text-emerald-600 shrink-0" />
                        )}
                        <span className="font-semibold text-[#0F172A] tabular-nums truncate">
                          {activeCount > 0
                            ? `Emal edilir: ${doneCount} / ${actionableItems.length} sənəd (${batchPct}%)`
                            : `Tamamlandı: ${doneCount} / ${actionableItems.length} sənəd`}
                        </span>
                        {errorCount > 0 && (
                          <span className="text-[11px] font-medium text-red-600 whitespace-nowrap">
                            · {errorCount} xəta
                          </span>
                        )}
                        {skippedCount > 0 && (
                          <span className="text-[11px] font-medium text-[#64748B] whitespace-nowrap">
                            · {skippedCount} ötürüldü
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {activeCount > 0 ? (
                          <>
                            <button
                              type="button"
                              data-testid="upload-minimize-bg-btn"
                              onClick={onClose}
                              className="h-6 px-2 rounded-md bg-white hover:bg-[#EDF3F9] border border-[#CBD5E1] text-[11px] font-medium text-[#163A5F] whitespace-nowrap transition-colors"
                            >
                              Arxa fonda davam et
                            </button>
                            <button
                              type="button"
                              data-testid="upload-cancel-batch-btn"
                              onClick={cancelRemainingUploads}
                              className="h-6 px-2 rounded-md bg-white hover:bg-red-50 border border-red-200 text-[11px] font-medium text-red-600 whitespace-nowrap transition-colors"
                            >
                              Dayandır
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setItems([])}
                            className="h-6 px-2 rounded-md bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[11px] font-medium text-[#475569] whitespace-nowrap transition-colors"
                          >
                            Siyahını təmizlə
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          activeCount > 0 ? 'bg-[#235789]' : 'bg-emerald-600'
                        }`}
                        style={{ width: `${batchPct}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
                {autoRoutedCount > 0 && (
                  <div
                    data-testid="upload-auto-routed-banner"
                    className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-[12px] text-emerald-900"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 font-medium">
                      <Zap size={13.5} strokeWidth={2} className="text-emerald-600 shrink-0" />
                      <span className="truncate">
                        {autoRoutedCount} sənəd avtomatik AzDOC-a göndərildi
                      </span>
                    </div>
                    {onOpenSentFolder && (
                      <button
                        type="button"
                        data-testid="upload-open-sent-btn"
                        onClick={() => onOpenSentFolder()}
                        className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-800 hover:underline whitespace-nowrap shrink-0"
                      >
                        <span>Göndərilənlərə bax</span>
                        <ArrowRight size={12} strokeWidth={2} />
                      </button>
                    )}
                  </div>
                )}
                {visibleRows.map((row, rowIdx) => {
                  const FileIcon = getFileIcon(row.filename);
                  const pill = row.doc ? getUploadStatusPill(row.doc) : null;
                  const stageMeta = getUploadStageMeta(
                    row.state === 'done' || row.state === 'skipped' ? 4 : row.stage
                  );
                  const isManualReview =
                    row.state === 'done' && row.doc?.status === 'needs_manual_review';
                  const showFullPipelineBar =
                    row.state === 'uploading' ||
                    row.state === 'error' ||
                    (row.state === 'done' && (items.length <= 12 || rowIdx < 12));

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
                      className={`w-full px-3 py-2 rounded-xl border bg-white flex flex-col gap-2 text-left transition-colors ${
                        row.state === 'skipped' || row.state === 'queued' || row.state === 'cancelled'
                          ? 'border-[#CBD5E1] bg-[#F8FAFC] cursor-default'
                          : row.state === 'done'
                            ? 'border-[#CBD5E1] hover:border-[#235789] hover:bg-[#F8FAFC] cursor-pointer'
                            : 'border-[#CBD5E1] cursor-default'
                      }`}
                    >
                      <div className="w-full flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileIcon size={15} strokeWidth={1.75} className="text-[#64748B] shrink-0" />
                          <span className="text-[13px] font-medium text-[#0F172A] truncate">
                            {row.filename}
                          </span>
                        </div>

                        {row.state === 'queued' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1] text-[11px] font-medium whitespace-nowrap shrink-0">
                            <Clock size={11} strokeWidth={2} className="shrink-0" />
                            <span>Növbədə</span>
                          </span>
                        )}

                        {row.state === 'cancelled' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#64748B] border border-[#CBD5E1] text-[11px] font-medium whitespace-nowrap shrink-0">
                            <Ban size={11} strokeWidth={2} className="shrink-0" />
                            <span>Dayandırıldı</span>
                          </span>
                        )}

                        {row.state === 'uploading' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF3F9] text-[#163A5F] border border-[#C5D7EA] text-[11px] font-medium whitespace-nowrap shrink-0">
                            <Loader2 size={11} strokeWidth={2} className="animate-spin text-[#235789] shrink-0" />
                            <span>
                              {stageMeta.label} · {stageMeta.pct}%
                            </span>
                          </span>
                        )}

                        {row.state === 'skipped' && (
                          <span
                            data-testid="upload-skipped-qnv"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300 text-[11px] font-medium whitespace-nowrap shrink-0"
                          >
                            <Info size={11} strokeWidth={2} className="shrink-0 text-[#235789]" />
                            <span>Tarixçə vərəqi ötürüldü</span>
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
                            {pill.icon === 'zap' && <Zap size={11} strokeWidth={2} />}
                            {pill.icon === 'lock' && <Lock size={11} strokeWidth={2} />}
                            {pill.icon === 'shield' && <ShieldAlert size={11} strokeWidth={2} />}
                            {pill.icon === 'ban' && <Ban size={11} strokeWidth={2} />}
                            {pill.icon === 'warning' && <AlertTriangle size={11} strokeWidth={2} />}
                            <span>{pill.label}</span>
                          </span>
                        )}
                      </div>

                      {row.state === 'skipped' ? (
                        <div className="text-[11.5px] text-[#475569] leading-snug">
                          {row.skipNote}
                        </div>
                      ) : showFullPipelineBar ? (
                      /* 4-Stage Pipeline Progress Bar + Micro-Labels */
                      <div className="w-full space-y-1.5">
                        <div className="h-1.5 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ${
                              row.state === 'done'
                                ? isManualReview
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                                : row.state === 'error'
                                  ? 'bg-red-500'
                                  : 'bg-[#235789]'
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
                                      ? 'text-[#235789] font-semibold'
                                      : isErrorStep
                                        ? 'text-red-700 font-medium'
                                        : 'text-[#94A3B8]'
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
                                    className="animate-spin text-[#235789] shrink-0"
                                  />
                                ) : isErrorStep ? (
                                  <ShieldAlert
                                    size={10}
                                    strokeWidth={2}
                                    className="text-red-600 shrink-0"
                                  />
                                ) : (
                                  <span className="h-1.5 w-1.5 rounded-full bg-[#CBD5E1] shrink-0" />
                                )}
                                <span>{step.microLabel}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      ) : null}
                    </button>
                  );
                })}
                {hiddenCount > 0 && (
                  <div className="py-1.5 text-center text-[11.5px] text-[#64748B]">
                    Növbədə daha {hiddenCount} sənəd gözləyir...
                  </div>
                )}
                </div>
              </div>
              );
            })()}
          </div>

          {/* Right: Mobile QR Scan Panel */}
          <div className="w-full md:w-[250px] shrink-0 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 flex flex-col items-center text-center">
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
                href={
                  qrMode === 'lan' && scanToken.lan_scan_url
                    ? scanToken.lan_scan_url
                    : scanToken.local_scan_url
                }
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2.5 text-[12px] font-mono font-medium text-[#2563EB] hover:underline whitespace-nowrap"
              >
                {qrMode === 'lan' && scanToken.lan_host_label
                  ? scanToken.lan_host_label
                  : '/scan (Mobil Skaner)'}
              </a>
            ) : (
              <a
                href="/scan"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2.5 text-[12px] font-mono font-medium text-[#2563EB] hover:underline"
              >
                /scan (Mobil Skaner)
              </a>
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

            <p className="mt-2.5 text-[11px] leading-snug text-[#64748B]">
              Telefon yalnız yeni skan göndərir — bütün kargüzarlıq bölmələri bağlıdır (403)
            </p>
          </div>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>

    {/* Non-Blocking Floating Background Upload Progress Dock (when modal is closed during/after upload) */}
    <AnimatePresence>
      {showBgDock && (
        <motion.div
          key="bg-upload-progress-wrapper"
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="fixed inset-x-0 bottom-4 z-[48] pointer-events-none flex justify-center px-4"
        >
          <div
            data-testid="bg-upload-progress-dock"
            className="pointer-events-auto w-[410px] max-w-full rounded-xl bg-white text-[#0F172A] border border-[#CBD5E1] ring-1 ring-[#0F172A]/5 shadow-[0_16px_40px_rgba(15,23,42,0.18)] px-3.5 py-2.5 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {activeCount > 0 ? (
                  <Loader2 size={15} strokeWidth={2.1} className="animate-spin text-[#235789] shrink-0" />
                ) : (
                  <CheckCircle2 size={15} strokeWidth={2.1} className="text-emerald-600 shrink-0" />
                )}
                <span
                  data-testid="bg-upload-status-text"
                  className="text-[12.5px] font-semibold text-[#0F172A] truncate tabular-nums"
                >
                  {activeCount > 0
                    ? `Arxa fonda yüklənir · ${doneCount} / ${actionableItems.length}`
                    : `Yükləmə tamamlandı · ${doneCount} sənəd hazır${
                        errorCount > 0 ? ` · ${errorCount} xəta` : ''
                      }`}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="bg-upload-expand-btn"
                  onClick={() => {
                    reopenedFromDockRef.current = true;
                    onRequestOpen?.();
                  }}
                  className="h-6 px-2 rounded-md bg-[#EDF3F9] hover:bg-[#DCE7F3] border border-[#C5D7EA] text-[11px] font-semibold text-[#163A5F] whitespace-nowrap transition-colors"
                >
                  Ətraflı
                </button>
                {activeCount > 0 ? (
                  <button
                    type="button"
                    data-testid="bg-upload-cancel-btn"
                    onClick={cancelRemainingUploads}
                    className="h-6 px-2 rounded-md bg-white hover:bg-red-50 border border-red-200 text-[11px] font-medium text-red-600 whitespace-nowrap transition-colors"
                  >
                    Dayandır
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="bg-upload-dismiss-btn"
                    aria-label="Bağla"
                    onClick={() => setBgDockDismissed(true)}
                    className="h-6 w-6 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] inline-flex items-center justify-center transition-colors"
                  >
                    <X size={13.5} strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>

            <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] overflow-hidden">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${
                  activeCount > 0 ? 'bg-[#235789]' : 'bg-emerald-600'
                }`}
                style={{ width: `${batchPct}%` }}
              />
            </div>

            {activeCount > 0 && uploadingItems.length > 0 && (
              <div className="text-[11px] text-[#64748B] truncate">
                {uploadingItems.map((u) => u.filename).join(' · ')}
                {queuedCount > 0 ? ` (+${queuedCount} növbədə)` : ''}
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}

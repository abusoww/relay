'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  FileText,
  FolderOpen,
  GitFork,
  Loader2,
  ShieldCheck,
} from 'lucide-react';

interface ScanUploadResult {
  doc_id: string;
  status?: string;
  status_az: string;
  detected_unit_az: string;
  sla_label_az: string;
  signature_hint_az: string;
  folder: 'inbox' | 'sent' | 'quarantine' | 'spam';
  filename: string;
  timeLabel: string;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024;

type ScanUploadStage = 0 | 1 | 2 | 3 | 4;

const SCAN_PIPELINE_STEPS: {
  stage: 1 | 2 | 3 | 4;
  label: string;
  pct: number;
}[] = [
  { stage: 1, label: '1. Fayl yoxlanır', pct: 25 },
  { stage: 2, label: '2. İmza & PII filtr', pct: 55 },
  { stage: 3, label: '3. AI təsnifat', pct: 82 },
  { stage: 4, label: '4. Hazırdır', pct: 100 },
];

function getScanStageMeta(stage: ScanUploadStage) {
  const effective = stage > 0 ? stage : 1;
  return SCAN_PIPELINE_STEPS.find((s) => s.stage === effective) ?? SCAN_PIPELINE_STEPS[0];
}

function formatLocalHhMm(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function MobileScanContent() {
  const searchParams = useSearchParams();
  const urlToken = (searchParams.get('t') || '').trim();

  const [manualToken, setManualToken] = useState<string>('');
  const [isLocalhost, setIsLocalhost] = useState<boolean>(false);
  const [fetchingToken, setFetchingToken] = useState<boolean>(false);

  const [uploading, setUploading] = useState<boolean>(false);
  const [uploadStage, setUploadStage] = useState<ScanUploadStage>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [recentUploads, setRecentUploads] = useState<ScanUploadResult[]>([]);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeTimersRef = useRef<Set<number>>(new Set());
  const resetStageTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const activeTimers = activeTimersRef.current;
    return () => {
      activeTimers.forEach((id) => window.clearTimeout(id));
      activeTimers.clear();
      if (resetStageTimerRef.current !== null) {
        window.clearTimeout(resetStageTimerRef.current);
        resetStageTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const host = window.location.hostname;
      setIsLocalhost(host === 'localhost' || host === '127.0.0.1');
    }
  }, []);

  const activeToken = urlToken || manualToken;

  const handleFetchLocalToken = async () => {
    if (!isLocalhost || fetchingToken) return;
    setFetchingToken(true);
    setUploadError(null);
    try {
      const res = await fetch('/api/scan-token', { cache: 'no-store' });
      let data: { token?: string; error?: string };
      try {
        data = (await res.json()) as { token?: string; error?: string };
      } catch {
        throw new Error(`Server cavabı oxunmadı (${res.status})`);
      }
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Token alına bilmədi');
      }
      setManualToken(data.token);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Token alına bilmədi');
    } finally {
      setFetchingToken(false);
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!activeToken) {
      setUploadError('QR token tapılmadı. Kargüzar ekranından yeni QR kod skan edin.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setUploadError('Faylın ölçüsü 15 MB limitindən böyükdür.');
      return;
    }

    if (resetStageTimerRef.current !== null) {
      window.clearTimeout(resetStageTimerRef.current);
      resetStageTimerRef.current = null;
    }

    setUploading(true);
    setUploadStage(1);
    setUploadError(null);

    let settled = false;
    const t1 = window.setTimeout(() => {
      if (!settled) setUploadStage(2);
    }, 280);
    const t2 = window.setTimeout(() => {
      if (!settled) setUploadStage(3);
    }, 680);
    activeTimersRef.current.add(t1);
    activeTimersRef.current.add(t2);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('token', activeToken);

      const res = await fetch('/api/scan-upload', {
        method: 'POST',
        body: formData,
      });

      let data: {
        ok?: boolean;
        error?: string;
        doc_id?: string;
        status?: string;
        status_az?: string;
        detected_unit_az?: string;
        sla_label_az?: string;
        signature_hint_az?: string;
        folder?: 'inbox' | 'sent' | 'quarantine' | 'spam';
      };
      try {
        data = await res.json();
      } catch {
        throw new Error(`Server cavabı oxunmadı (${res.status})`);
      }

      if (res.status === 401) {
        throw new Error(
          data.error || 'QR kodun müddəti bitib və ya etibarsızdır. Kargüzar ekranından yeniləyin.'
        );
      }
      if (res.status === 429) {
        throw new Error(
          data.error ||
            'Çox sayda sorğu göndərildi (maks. 5 skan / 10 dəqiqə). Bir qədər sonra yenidən cəhd edin.'
        );
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Skan qəbul edilə bilmədi');
      }

      const nextEntry: ScanUploadResult = {
        doc_id: data.doc_id || String(Date.now()),
        status: data.status,
        status_az: data.status_az || 'Gələnlərə düşdü',
        detected_unit_az: data.detected_unit_az || 'Aidiyyəti bölmə',
        sla_label_az: data.sla_label_az || '15 iş günü',
        signature_hint_az: data.signature_hint_az || 'İmzasız',
        folder: data.folder || 'inbox',
        filename: file.name || 'mobil_skan.jpg',
        timeLabel: 'İndi',
      };

      setRecentUploads((prev) => {
        const aged = prev.map((item) =>
          item.timeLabel === 'İndi' ? { ...item, timeLabel: formatLocalHhMm() } : item
        );
        return [nextEntry, ...aged].slice(0, 8);
      });

      settled = true;
      setUploadStage(4);
      resetStageTimerRef.current = window.setTimeout(() => {
        setUploadStage(0);
        resetStageTimerRef.current = null;
      }, 1200);
    } catch (err) {
      settled = true;
      setUploadStage(0);
      setUploadError(err instanceof Error ? err.message : 'Yükləmə zamanı xəta baş verdi');
    } finally {
      settled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      activeTimersRef.current.delete(t1);
      activeTimersRef.current.delete(t2);
      setUploading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (selected) {
      void handleUploadFile(selected);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#F5F6F8] flex justify-center">
      <div className="w-full max-w-[420px] min-h-screen bg-[#F5F6F8] p-4 flex flex-col justify-between">
        <div className="space-y-4">
          {/* Header */}
          <header className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB]">
            <div className="flex items-center gap-2 min-w-0">
              <GitFork size={18} strokeWidth={1.75} className="text-[#2563EB] shrink-0" />
              <span className="text-[15px] font-bold tracking-tight text-[#111827] truncate">
                Relay · Mobil Skaner
              </span>
            </div>

            {activeToken ? (
              <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0">
                Bağlıdır
              </span>
            ) : (
              <span className="bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0">
                Token yoxdur
              </span>
            )}
          </header>

          {/* Amber Notice Box */}
          <div className="bg-[#FEF9E7] border border-[#FDE68A] rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-[#92400E]">
            <AlertTriangle size={15} strokeWidth={1.75} className="shrink-0 mt-0.5 text-[#D97706]" />
            <span>Test rejimi: yalnız uydurma test sənədləri yükləyin</span>
          </div>

          {/* Missing Token Prompt */}
          {!activeToken && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-2.5 text-[12px] text-amber-900">
              <p className="leading-relaxed">
                Bu səhifə QR tokeni olmadan açılıb. Davam etmək üçün kargüzar ekranındakı QR kodu
                skan edin.
              </p>
              {isLocalhost && (
                <button
                  type="button"
                  onClick={handleFetchLocalToken}
                  disabled={fetchingToken}
                  className="bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[12px] font-semibold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  {fetchingToken && <Loader2 size={13} strokeWidth={2} className="animate-spin" />}
                  <span>Lokal test tokeni al</span>
                </button>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-2.5">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFileChange}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.eml,.txt,.csv,image/*"
              className="hidden"
              onChange={handleFileChange}
            />

            <button
              type="button"
              disabled={uploading || !activeToken}
              onClick={() => cameraInputRef.current?.click()}
              className="w-full bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white rounded-xl py-3.5 px-4 font-semibold text-[14px] flex items-center justify-center gap-2 shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              {uploading ? (
                <Loader2 size={17} strokeWidth={1.75} className="animate-spin" />
              ) : (
                <Camera size={17} strokeWidth={1.75} />
              )}
              <span>{uploading ? 'Skan göndərilir...' : 'Kamera ilə çək'}</span>
            </button>

            <button
              type="button"
              disabled={uploading || !activeToken}
              onClick={() => fileInputRef.current?.click()}
              className="w-full bg-white hover:bg-[#F9FAFB] disabled:opacity-50 border border-[#E5E7EB] rounded-xl py-3 px-4 flex items-center gap-3 text-left shadow-xs transition-colors"
            >
              <FolderOpen size={18} strokeWidth={1.75} className="text-[#2563EB] shrink-0" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-[#111827]">
                  Fayl və ya Qalereya seç
                </p>
                <p className="text-[11.5px] text-[#6B7280]">PDF, Foto, E-poçt · Maks. 15 MB</p>
              </div>
            </button>
          </div>

          {/* 4-Stage Pipeline Progress Card (ZERO PII) */}
          {(uploading || uploadStage > 0) && (() => {
            const effectiveStage: 1 | 2 | 3 | 4 = uploadStage !== 0 ? uploadStage : 1;
            const stageMeta = getScanStageMeta(effectiveStage);
            const isComplete = effectiveStage === 4;

            return (
              <div
                data-testid="scan-pipeline-progress"
                className="bg-white border border-[#E5E7EB] rounded-xl p-3.5 shadow-xs space-y-2.5 relay-modal-in"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isComplete ? (
                      <CheckCircle2
                        size={15}
                        strokeWidth={2}
                        className="text-emerald-600 shrink-0"
                      />
                    ) : (
                      <Loader2
                        size={15}
                        strokeWidth={2}
                        className="animate-spin text-[#2563EB] shrink-0"
                      />
                    )}
                    <span
                      className={`text-[12.5px] font-semibold truncate ${
                        isComplete ? 'text-emerald-700' : 'text-[#111827]'
                      }`}
                    >
                      {stageMeta.label}
                    </span>
                  </div>
                  <span
                    className={`font-mono text-[11.5px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                      isComplete
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#DBEAFE]'
                    }`}
                  >
                    {stageMeta.pct}%
                  </span>
                </div>

                <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      isComplete ? 'bg-emerald-500' : 'bg-[#2563EB]'
                    }`}
                    style={{ width: `${stageMeta.pct}%` }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-0.5">
                  {SCAN_PIPELINE_STEPS.map((step) => {
                    const isDone = isComplete || effectiveStage > step.stage;
                    const isCurrent = !isComplete && effectiveStage === step.stage;

                    return (
                      <div
                        key={step.stage}
                        className={`inline-flex items-center gap-1.5 text-[11px] leading-tight whitespace-nowrap shrink-0 ${
                          isDone
                            ? 'text-emerald-700 font-medium'
                            : isCurrent
                              ? 'text-[#2563EB] font-semibold'
                              : 'text-[#9CA3AF]'
                        }`}
                      >
                        {isDone ? (
                          <Check
                            size={11}
                            strokeWidth={2.25}
                            className="text-emerald-600 shrink-0"
                          />
                        ) : isCurrent ? (
                          <Loader2
                            size={11}
                            strokeWidth={2}
                            className="animate-spin text-[#2563EB] shrink-0"
                          />
                        ) : (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#D1D5DB] shrink-0" />
                        )}
                        <span className="truncate">{step.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Error Banner */}
          {uploadError && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-rose-800">
              <AlertCircle size={15} strokeWidth={1.75} className="shrink-0 mt-0.5 text-rose-600" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Recent Uploads (ZERO PII!) */}
          <section className="pt-2 space-y-2.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              SON GÖNDƏRİLƏNLƏR
            </h2>

            {recentUploads.length === 0 ? (
              <div className="bg-white border border-[#E5E7EB] rounded-xl px-4 py-6 text-center text-[12.5px] text-[#6B7280]">
                Göndərilən sənədlərin yalnız qısa statusu burada görünəcək.
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentUploads.map((item, idx) => {
                  const isManualReview = item.status === 'needs_manual_review';
                  const isAlertFolder =
                    item.folder === 'quarantine' || item.folder === 'spam';
                  const isSuccessHighlight =
                    idx === 0 &&
                    !isManualReview &&
                    (item.folder === 'inbox' || item.folder === 'sent');
                  return (
                    <div
                      key={`${item.doc_id}-${idx}`}
                      className={`rounded-xl p-3 border flex items-start gap-3 ${
                        isManualReview
                          ? 'bg-amber-50 border-amber-200'
                          : isSuccessHighlight
                            ? 'bg-[#ECFDF5] border-[#86EFAC]'
                            : isAlertFolder
                              ? 'bg-rose-50/70 border-rose-200'
                              : 'bg-white border-[#E5E7EB]'
                      }`}
                    >
                      <div
                        className={`w-10 h-11 rounded-lg border flex items-center justify-center shrink-0 ${
                          isManualReview
                            ? 'bg-white border-amber-200 text-amber-600'
                            : isSuccessHighlight
                              ? 'bg-white border-emerald-200 text-emerald-600'
                              : isAlertFolder
                                ? 'bg-white border-rose-200 text-rose-600'
                                : 'bg-[#F9FAFB] border-[#E5E7EB] text-[#9CA3AF]'
                        }`}
                      >
                        {isManualReview ? (
                          <AlertTriangle size={16} strokeWidth={1.75} />
                        ) : (
                          <FileText size={16} strokeWidth={1.75} />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        {isManualReview ? (
                          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-amber-900">
                            <AlertTriangle
                              size={14}
                              strokeWidth={1.75}
                              className="text-amber-600 shrink-0"
                            />
                            <span className="truncate">{item.status_az}</span>
                          </div>
                        ) : isSuccessHighlight ? (
                          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-800">
                            <CheckCircle2
                              size={14}
                              strokeWidth={1.75}
                              className="text-emerald-600 shrink-0"
                            />
                            <span className="truncate">{item.status_az}</span>
                          </div>
                        ) : (
                          <p className="text-[13px] font-semibold text-[#111827] truncate">
                            {item.filename}
                          </p>
                        )}

                        <p className="text-[12px] text-[#374151] truncate">
                          {item.detected_unit_az} · {item.sla_label_az}
                        </p>

                        <p className="text-[11px] text-[#6B7280] truncate">
                          {isSuccessHighlight || isManualReview
                            ? `${item.signature_hint_az} · ${item.timeLabel}`
                            : `${item.status_az} · ${item.signature_hint_az} · ${item.timeLabel}`}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <footer className="pt-4 mt-6 border-t border-[#E5E7EB] flex items-center justify-center gap-1.5 text-[11.5px] text-[#6B7280]">
          <ShieldCheck size={14} strokeWidth={1.75} className="text-[#6B7280] shrink-0" />
          <span>EXIF GPS silinir · Arxivə çıxış bağlıdır</span>
        </footer>
      </div>
    </div>
  );
}

export default function MobileScanPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-[#F5F6F8] flex items-center justify-center text-[13px] text-[#6B7280]">
          Mobil skaner yüklənir...
        </div>
      }
    >
      <MobileScanContent />
    </Suspense>
  );
}

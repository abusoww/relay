'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  SwitchCamera,
  X,
} from 'lucide-react';

interface ScanUploadResult {
  doc_id: string;
  status?: string;
  status_az: string;
  detected_unit_az: string;
  sla_label_az: string;
  signature_hint_az: string;
  folder: 'inbox' | 'sent' | 'quarantine' | 'spam' | 'archive';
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

function RelayScanIcon() {
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#2563EB] text-white shrink-0">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M5 6.5H13.5C15.9853 6.5 18 8.51472 18 11C18 13.4853 15.9853 15.5 13.5 15.5H8.5"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M15.2 12.6L19 16.4L15.2 20.2"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="5.5" cy="15.5" r="2.2" fill="currentColor" />
      </svg>
    </span>
  );
}

function MobileScanContent() {
  const searchParams = useSearchParams();
  const urlToken = (searchParams.get('t') || '').trim();

  const [uploadingSource, setUploadingSource] = useState<'camera' | 'file' | null>(null);
  const [uploadStage, setUploadStage] = useState<ScanUploadStage>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [recentUploads, setRecentUploads] = useState<ScanUploadResult[]>([]);

  // Live WebRTC Camera State
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraFallbackRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeTimersRef = useRef<Set<number>>(new Set());
  const resetStageTimerRef = useRef<number | null>(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    const activeTimers = activeTimersRef.current;
    return () => {
      stopCameraStream();
      activeTimers.forEach((id) => window.clearTimeout(id));
      activeTimers.clear();
      if (resetStageTimerRef.current !== null) {
        window.clearTimeout(resetStageTimerRef.current);
        resetStageTimerRef.current = null;
      }
    };
  }, [stopCameraStream]);

  useEffect(() => {
    return () => {
      if (capturedPreviewUrl) {
        URL.revokeObjectURL(capturedPreviewUrl);
      }
    };
  }, [capturedPreviewUrl]);

  const startLiveCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopCameraStream();
      setCameraError(null);
      setCameraStarting(true);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStarting(false);
        setCameraError(
          'Bu brauzer və ya bağlantı (HTTPS olmayan ünvan) canlı kamera API-ni dəstəkləmir. Aşağıdakı düymə ilə cihaz kamerasını aça bilərsiniz.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          // Fallback to any available webcam if ideal facingMode constraint fails on desktop
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Kamera icazəsi rədd edildi. Brauzer ayarlarından kamera icazəsini verin və ya aşağıdan foto seçin.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError(
            'Bu cihazda qoşulu kamera tapılmadı. Kamera qoşun və ya aşağıdakı düymədən fayl seçin.'
          );
        } else {
          setCameraError(
            'Kamera açıla bilmədi. Başqa tətbiq kameranı istifadə edə bilər — yenidən cəhd edin və ya fayl seçin.'
          );
        }
      } finally {
        setCameraStarting(false);
      }
    },
    [stopCameraStream]
  );

  const handleOpenCamera = () => {
    setUploadError(null);
    setCapturedBlob(null);
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl(null);
    }
    setCameraOpen(true);
    void startLiveCamera(facingMode);
  };

  const handleCloseCamera = () => {
    stopCameraStream();
    setCameraOpen(false);
    setCameraError(null);
    setCapturedBlob(null);
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl(null);
    }
  };

  const handleSwitchCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    void startLiveCamera(next);
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stopCameraStream();
        if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
        const url = URL.createObjectURL(blob);
        setCapturedBlob(blob);
        setCapturedPreviewUrl(url);
      },
      'image/jpeg',
      0.92
    );
  };

  const handleRetakePhoto = () => {
    setCapturedBlob(null);
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl(null);
    }
    void startLiveCamera(facingMode);
  };

  const handleUploadFile = async (file: File, source: 'camera' | 'file') => {
    if (file.size === 0) {
      setUploadError('Seçilmiş fayl boşdur (0 bayt).');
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

    setUploadingSource(source);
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
      if (urlToken) {
        formData.append('token', urlToken);
      }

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
        folder?: 'inbox' | 'sent' | 'quarantine' | 'spam' | 'archive';
      };
      try {
        data = await res.json();
      } catch {
        throw new Error(`Server cavabı oxunmadı (${res.status})`);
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
        timeLabel: formatLocalHhMm(),
      };

      setRecentUploads((prev) => [nextEntry, ...prev].slice(0, 8));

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
      setUploadingSource(null);
    }
  };

  const handleConfirmCapturedPhoto = async () => {
    if (!capturedBlob) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const photoFile = new File([capturedBlob], `kamera_skan_${stamp}.jpg`, {
      type: 'image/jpeg',
    });
    handleCloseCamera();
    await handleUploadFile(photoFile, 'camera');
  };

  const handleFileChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    source: 'camera' | 'file'
  ) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (selected) {
      if (cameraOpen) handleCloseCamera();
      void handleUploadFile(selected, source);
    }
  };

  const uploading = uploadingSource !== null;

  return (
    <div className="min-h-screen w-full bg-[#F5F6F8] flex justify-center">
      <div className="w-full max-w-[440px] min-h-screen bg-[#F5F6F8] p-4 flex flex-col justify-between">
        <div className="space-y-4">
          {/* Clean Header — NO QR token lock! */}
          <header className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB]">
            <div className="flex items-center gap-2.5 min-w-0">
              <RelayScanIcon />
              <span className="text-[16px] font-bold tracking-tight text-[#0F172A] truncate">
                Relay · Skaner
              </span>
            </div>

            <span
              data-testid="scan-ready-badge"
              className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0"
            >
              Hazırdır
            </span>
          </header>

          {/* Action Buttons */}
          <div className="space-y-2.5">
            {/* Hidden fallback inputs */}
            <input
              ref={nativeCameraFallbackRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => handleFileChange(e, 'camera')}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.eml,.txt,.csv,image/*"
              className="hidden"
              onChange={(e) => handleFileChange(e, 'file')}
            />

            {/* Opens REAL Live WebRTC Camera Viewfinder! */}
            <button
              type="button"
              data-testid="open-live-camera-btn"
              disabled={uploading}
              onClick={handleOpenCamera}
              className="w-full bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white rounded-xl py-3.5 px-4 font-semibold text-[14px] flex items-center justify-center gap-2 shadow-sm transition-colors whitespace-nowrap"
            >
              {uploadingSource === 'camera' ? (
                <Loader2 size={17} strokeWidth={2} className="animate-spin" />
              ) : (
                <Camera size={17} strokeWidth={2} />
              )}
              <span>{uploadingSource === 'camera' ? 'Skan göndərilir...' : 'Kamera ilə çək'}</span>
            </button>

            {/* File / Gallery Picker */}
            <button
              type="button"
              data-testid="open-file-picker-btn"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full bg-white hover:bg-[#F9FAFB] disabled:opacity-50 border border-[#E5E7EB] rounded-xl py-3 px-4 flex items-center gap-3 text-left shadow-sm transition-colors"
            >
              {uploadingSource === 'file' ? (
                <Loader2 size={18} strokeWidth={2} className="animate-spin text-[#2563EB] shrink-0" />
              ) : (
                <FolderOpen size={18} strokeWidth={1.75} className="text-[#2563EB] shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-[#111827]">
                  {uploadingSource === 'file' ? 'Fayl göndərilir...' : 'Fayl və ya Qalereya seç'}
                </p>
                <p className="text-[11.5px] text-[#6B7280]">
                  PDF, DOCX, EML, Foto, TXT/CSV · Maks. 15 MB
                </p>
              </div>
            </button>
          </div>

          {/* 4-Stage Pipeline Progress Card */}
          {(uploading || uploadStage > 0) && (() => {
            const effectiveStage: 1 | 2 | 3 | 4 = uploadStage !== 0 ? uploadStage : 1;
            const stageMeta = getScanStageMeta(effectiveStage);
            const isComplete = effectiveStage === 4;

            return (
              <div
                data-testid="scan-pipeline-progress"
                className="bg-white border border-[#E5E7EB] rounded-xl p-3.5 shadow-sm space-y-2.5 relay-modal-in"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isComplete ? (
                      <CheckCircle2 size={15} strokeWidth={2} className="text-emerald-600 shrink-0" />
                    ) : (
                      <Loader2 size={15} strokeWidth={2} className="animate-spin text-[#2563EB] shrink-0" />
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
                          <Check size={11} strokeWidth={2.25} className="text-emerald-600 shrink-0" />
                        ) : isCurrent ? (
                          <Loader2 size={11} strokeWidth={2} className="animate-spin text-[#2563EB] shrink-0" />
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

          {/* Dismissible Error Banner */}
          {uploadError && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 flex items-start justify-between gap-2.5 text-[12px] text-rose-800">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle size={15} strokeWidth={1.75} className="shrink-0 mt-0.5 text-rose-600" />
                <span>{uploadError}</span>
              </div>
              <button
                type="button"
                onClick={() => setUploadError(null)}
                aria-label="Xətanı bağla"
                className="text-rose-500 hover:text-rose-800 shrink-0"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Recent Uploads (ZERO PII — never exposes raw filenames!) */}
          <section className="pt-2 space-y-2.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
              SON GÖNDƏRİLƏNLƏR
            </h2>

            {recentUploads.length === 0 ? (
              <div className="bg-white border border-[#E5E7EB] rounded-xl px-4 py-6 text-center text-[12.5px] text-[#6B7280]">
                Göndərilən sənədlərin qısa statusu burada görünəcək.
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentUploads.map((item, idx) => {
                  const isManualReview = item.status === 'needs_manual_review';
                  const isQuarantine = item.folder === 'quarantine';
                  const isSpam = item.folder === 'spam';
                  const isSuccessHighlight =
                    idx === 0 &&
                    !isManualReview &&
                    !isQuarantine &&
                    !isSpam;
                  return (
                    <div
                      key={`${item.doc_id}-${idx}`}
                      className={`rounded-xl p-3 border flex items-start gap-3 ${
                        isManualReview
                          ? 'bg-amber-50 border-amber-200'
                          : isQuarantine
                            ? 'bg-rose-50/70 border-rose-200'
                            : isSpam
                              ? 'bg-[#F3F4F6] border-[#E5E7EB]'
                              : isSuccessHighlight
                                ? 'bg-[#ECFDF5] border-[#86EFAC]'
                                : 'bg-white border-[#E5E7EB]'
                      }`}
                    >
                      <div
                        className={`w-10 h-11 rounded-lg border flex items-center justify-center shrink-0 ${
                          isManualReview
                            ? 'bg-white border-amber-200 text-amber-600'
                            : isQuarantine
                              ? 'bg-white border-rose-200 text-rose-600'
                              : isSuccessHighlight
                                ? 'bg-white border-emerald-200 text-emerald-600'
                                : 'bg-[#F9FAFB] border-[#E5E7EB] text-[#6B7280]'
                        }`}
                      >
                        {isManualReview || isQuarantine ? (
                          <AlertTriangle size={16} strokeWidth={1.75} />
                        ) : (
                          <FileText size={16} strokeWidth={1.75} />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div
                          className={`flex items-center gap-1.5 text-[13px] font-semibold ${
                            isManualReview
                              ? 'text-amber-900'
                              : isQuarantine
                                ? 'text-rose-800'
                                : isSuccessHighlight
                                  ? 'text-emerald-800'
                                  : 'text-[#111827]'
                          }`}
                        >
                          {isSuccessHighlight && (
                            <CheckCircle2 size={14} strokeWidth={1.85} className="text-emerald-600 shrink-0" />
                          )}
                          <span className="truncate">{item.status_az}</span>
                        </div>

                        <p className="text-[12px] text-[#374151] truncate">
                          {item.detected_unit_az} · {item.sla_label_az}
                        </p>

                        <p className="text-[11px] text-[#6B7280] truncate">
                          {item.signature_hint_az} · {item.timeLabel}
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

      {/* Live WebRTC Camera Modal Overlay */}
      {cameraOpen && (
        <div
          data-testid="live-camera-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Kamera ilə sənəd çəkilişi"
          className="fixed inset-0 z-50 bg-[#0B0D12] text-white flex flex-col"
        >
          {/* Camera Top Bar */}
          <div className="h-14 px-4 flex items-center justify-between border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <Camera size={17} className="text-[#72B7EB]" />
              <span>Sənəd Kamerası</span>
            </div>
            <div className="flex items-center gap-2">
              {!capturedPreviewUrl && !cameraError && (
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  title="Kameranı dəyiş"
                  className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <SwitchCamera size={15} />
                  <span>Çevir</span>
                </button>
              )}
              <button
                type="button"
                data-testid="close-live-camera-btn"
                onClick={handleCloseCamera}
                aria-label="Kameranı bağla"
                className="h-9 w-9 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center justify-center transition-colors"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Camera Viewport */}
          <div className="flex-1 min-h-0 relative flex items-center justify-center bg-black overflow-hidden">
            {capturedPreviewUrl ? (
              <img
                src={capturedPreviewUrl}
                alt="Çəkilmiş sənəd fotosu"
                className="max-h-full max-w-full object-contain"
              />
            ) : cameraError ? (
              <div className="max-w-sm mx-auto p-6 text-center space-y-4">
                <div className="mx-auto h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
                  <AlertTriangle size={22} />
                </div>
                <p className="text-[13.5px] leading-relaxed text-[#E5E7EB]">{cameraError}</p>
                <div className="flex flex-col gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => void startLiveCamera(facingMode)}
                    className="w-full h-10 rounded-xl bg-white/10 hover:bg-white/20 text-[13px] font-medium inline-flex items-center justify-center gap-2"
                  >
                    <RefreshCw size={14} />
                    <span>Kameranı yenidən yoxla</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => nativeCameraFallbackRef.current?.click()}
                    className="w-full h-10 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-[13px] font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <FolderOpen size={14} />
                    <span>Cihaz kamerası / Foto seç</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  data-testid="live-camera-video"
                  className="w-full h-full object-contain"
                />
                {/* Document Alignment Corner Frame */}
                <div className="pointer-events-none absolute inset-6 sm:inset-10 border-2 border-dashed border-white/35 rounded-xl" />
                {cameraStarting && (
                  <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2 text-[13px] text-white/80">
                    <Loader2 size={24} className="animate-spin text-[#72B7EB]" />
                    <span>Kamera açılır...</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Camera Bottom Controls */}
          <div className="p-5 bg-[#111319] border-t border-white/10 flex items-center justify-center gap-4 shrink-0">
            {capturedPreviewUrl ? (
              <>
                <button
                  type="button"
                  onClick={handleRetakePhoto}
                  className="h-11 px-5 rounded-xl bg-white/10 hover:bg-white/20 text-[13.5px] font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <RotateCcw size={15} />
                  <span>Yenidən çək</span>
                </button>
                <button
                  type="button"
                  data-testid="send-captured-photo-btn"
                  onClick={handleConfirmCapturedPhoto}
                  className="h-11 px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#0B0D12] text-[13.5px] font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <Send size={15} />
                  <span>Relay-ə göndər</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                data-testid="capture-shutter-btn"
                disabled={cameraStarting || Boolean(cameraError)}
                onClick={handleCapturePhoto}
                className="h-16 w-16 rounded-full bg-white hover:bg-blue-50 disabled:opacity-40 p-1.5 flex items-center justify-center shadow-lg transition-transform active:scale-95"
                aria-label="Şəkil çək"
              >
                <span className="h-full w-full rounded-full border-[3px] border-[#0B0D12] bg-white block" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function MobileScanPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-[#F5F6F8] flex items-center justify-center text-[13px] text-[#6B7280]">
          Skaner yüklənir...
        </div>
      }
    >
      <MobileScanContent />
    </Suspense>
  );
}

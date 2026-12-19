'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  RotateCcw,
  Settings,
  Shield,
  X,
  Zap,
} from 'lucide-react';

type SettingsTab = 'policy' | 'api';

interface SettingsApiResponse {
  settings: {
    auto_route_enabled: boolean;
    auto_advance_enabled: boolean;
    strict_onprem_scans: boolean;
    shortcuts_enabled: boolean;
    offline_simulation: boolean;
    bdu_onprem_url: string;
    azdoc_mode: 'sandbox' | 'live';
    azdoc_live_url: string;
    has_azdoc_live_key: boolean;
    active_clerk_name: string;
    active_clerk_role: string;
  };
  env_status: {
    google_configured: boolean;
    google_project_count: number;
    cloudflare_configured: boolean;
    offline_ready: boolean;
    intake_curl_preview: string;
  };
}

interface ConnectionCheckItem {
  id: string;
  label_az: string;
  ok: boolean;
  latency_ms: number;
  note: string;
}

interface SettingsTestResponse {
  ok: boolean;
  checks: ConnectionCheckItem[];
  ready_count: number;
  total_count: number;
}

function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none ${
        checked ? 'bg-[#2563EB]' : 'bg-[#D1D5DB]'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function SettingsModal({
  open,
  onClose,
  onSaved,
  onDemoReset,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDemoReset: () => void;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('policy');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Settings fields
  const [autoRouteEnabled, setAutoRouteEnabled] = useState(false);
  const [autoAdvanceEnabled, setAutoAdvanceEnabled] = useState(true);
  const [strictOnpremScans, setStrictOnpremScans] = useState(false);
  const [shortcutsEnabled, setShortcutsEnabled] = useState(true);

  const [bduOnpremUrl, setBduOnpremUrl] = useState('');
  const [offlineSimulation, setOfflineSimulation] = useState(false);
  const [azdocMode, setAzdocMode] = useState<'sandbox' | 'live'>('sandbox');
  const [azdocLiveUrl, setAzdocLiveUrl] = useState('');
  const [azdocLiveKey, setAzdocLiveKey] = useState('');
  const [hasAzdocLiveKey, setHasAzdocLiveKey] = useState(false);

  // Env & test state
  const [envStatus, setEnvStatus] = useState<SettingsApiResponse['env_status']>({
    google_configured: false,
    google_project_count: 2,
    cloudflare_configured: false,
    offline_ready: true,
    intake_curl_preview:
      'curl -X POST http://localhost:3000/api/upload -H "X-Relay-Intake-Key: rly_••••" -F "file=@erize.pdf"',
  });
  const [testChecks, setTestChecks] = useState<Record<string, ConnectionCheckItem>>({});
  const [onpremError, setOnpremError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    let active = true;
    setOnpremError(null);
    setSaveError(null);
    setDemoNotice(null);
    setTestChecks({});

    async function loadSettings() {
      setLoading(true);
      try {
        const res = await fetch('/api/settings', { cache: 'no-store' });
        if (!res.ok) throw new Error('Ayarlar yüklənmədi');
        const json = (await res.json()) as SettingsApiResponse;
        if (!active) return;

        setAutoRouteEnabled(json.settings.auto_route_enabled);
        setAutoAdvanceEnabled(json.settings.auto_advance_enabled);
        setStrictOnpremScans(json.settings.strict_onprem_scans);
        setShortcutsEnabled(json.settings.shortcuts_enabled);
        setOfflineSimulation(json.settings.offline_simulation);
        setBduOnpremUrl(json.settings.bdu_onprem_url || '');
        setAzdocMode(json.settings.azdoc_mode === 'live' ? 'live' : 'sandbox');
        setAzdocLiveUrl(json.settings.azdoc_live_url || '');
        setHasAzdocLiveKey(json.settings.has_azdoc_live_key);
        setAzdocLiveKey('');
        setEnvStatus(json.env_status);
      } catch {
        if (active) {
          setSaveError('Ayarlar yüklənərkən xəta baş verdi.');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadSettings();
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleTestConnections = async () => {
    setTesting(true);
    try {
      const res = await fetch('/api/settings/test', { method: 'POST' });
      const json = (await res.json()) as SettingsTestResponse;
      if (Array.isArray(json.checks)) {
        const mapped: Record<string, ConnectionCheckItem> = {};
        for (const c of json.checks) {
          mapped[c.id] = c;
        }
        setTestChecks(mapped);
      }
    } catch {
      setSaveError('Bağlantı yoxlaması uğursuz oldu.');
    } finally {
      setTesting(false);
    }
  };

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(envStatus.intake_curl_preview);
      setCopiedCurl(true);
      window.setTimeout(() => setCopiedCurl(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS context
    }
  };

  const handleDemoReset = async () => {
    setResetting(true);
    setDemoNotice(null);
    setSaveError(null);
    try {
      const res = await fetch('/api/dev/reset-demo', { method: 'POST' });
      const json = (await res.json()) as { ok: boolean; message_az?: string; error?: string };
      if (!res.ok || !json.ok) {
        setSaveError(json.error || 'Demo reset uğursuz oldu');
        return;
      }
      setDemoNotice(json.message_az || 'Demo mühiti başlanğıc vəziyyətinə qaytarıldı');
      onDemoReset();
    } catch {
      setSaveError('Demo reset zamanı xəta baş verdi.');
    } finally {
      setResetting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setOnpremError(null);
    setSaveError(null);
    try {
      const payload: Record<string, unknown> = {
        auto_route_enabled: autoRouteEnabled,
        auto_advance_enabled: autoAdvanceEnabled,
        strict_onprem_scans: strictOnpremScans,
        shortcuts_enabled: shortcutsEnabled,
        offline_simulation: offlineSimulation,
        bdu_onprem_url: bduOnpremUrl.trim(),
        azdoc_mode: azdocMode,
        azdoc_live_url: azdocLiveUrl.trim(),
      };
      if (azdocMode === 'live' && azdocLiveKey.trim()) {
        payload.azdoc_live_key = azdocLiveKey.trim();
      }

      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        const msg = json.error || 'Ayarlar yadda saxlanılmadı';
        const isAzdocError = /azdoc/i.test(msg);
        if (res.status === 400 && !isAzdocError) {
          setActiveTab('api');
          setOnpremError(msg);
        } else {
          if (res.status === 400) {
            setActiveTab('api');
          }
          setSaveError(msg);
        }
        return;
      }

      onSaved();
      onClose();
    } catch {
      setSaveError('Ayarları saxlayarkən bağlantı xətası baş verdi.');
    } finally {
      setSaving(false);
    }
  };

  const googleCheck = testChecks.google;
  const cfCheck = testChecks.cloudflare;
  const offlineCheck = testChecks.offline;

  const googleOk = googleCheck ? googleCheck.ok : envStatus.google_configured;
  const cfOk = cfCheck ? cfCheck.ok : envStatus.cloudflare_configured;
  const offlineOk = offlineCheck ? offlineCheck.ok : envStatus.offline_ready;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/35 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="w-full max-w-[660px] max-h-[88vh] flex flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-6 pt-5 pb-3">
          <div className="flex items-center gap-2">
            <Settings size={17} strokeWidth={1.75} className="text-[#374151] shrink-0" />
            <h2
              id="settings-modal-title"
              className="text-[16px] font-semibold text-[#111827]"
            >
              Ayarlar
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bağla"
            className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        {/* 2 Tabs */}
        <div className="shrink-0 flex items-center gap-6 border-b border-[#E5E7EB] px-6">
          <button
            type="button"
            onClick={() => setActiveTab('policy')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'policy'
                ? 'border-[#2563EB] text-[#2563EB]'
                : 'border-transparent text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Shield size={14} strokeWidth={1.75} className="shrink-0" />
            Siyasət
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'api'
                ? 'border-[#2563EB] text-[#2563EB]'
                : 'border-transparent text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Zap size={14} strokeWidth={1.75} className="shrink-0" />
            Bağlantılar &amp; API
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="py-12 text-center text-[13px] text-[#6B7280]">
              Ayarlar yüklənir...
            </div>
          ) : activeTab === 'policy' ? (
            <div className="space-y-5">
              {/* Row 1: Auto-Route + Amber Warning */}
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-[#111827]">
                      Avtomatik yönləndirmə (Auto-Route)
                    </div>
                    <div className="mt-0.5 text-[12.5px] text-[#6B7280]">
                      Təsdiqsiz birbaşa AzDOC-a göndərmə (default sönülüdür)
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={autoRouteEnabled}
                    onChange={setAutoRouteEnabled}
                    ariaLabel="Avtomatik yönləndirmə"
                  />
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#92400E]">
                  <AlertTriangle
                    size={15}
                    strokeWidth={1.75}
                    className="mt-0.5 text-[#D97706] shrink-0"
                  />
                  <span>
                    Tövsiyə edilmir (Default: Sönülü) — Hər sənəd kargüzar təsdiqindən keçməlidir. Açılsa belə Karantin, İmzasız, Məxfi şikayət və Tibbi sənədlər heç vaxt avtomatik göndərilmir.
                  </span>
                </div>
              </div>

              {/* Row 2: Auto-Advance */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#111827]">
                    Təsdiqdən sonra növbəti sənədə keç
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#6B7280]">
                    100+ sənədli gündəlik kargüzarlıq işini sürətləndirir
                  </div>
                </div>
                <ToggleSwitch
                  checked={autoAdvanceEnabled}
                  onChange={setAutoAdvanceEnabled}
                  ariaLabel="Təsdiqdən sonra növbəti sənədə keç"
                />
              </div>

              {/* Row 3: Strict on-prem scans */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#111827]">
                    Skanları yalnız BDU daxili serverində işlə
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#6B7280]">
                    Açıq olduqda kağız fotoları yalnız daxili Ollama/vLLM serverinə gedir, buluda çıxmır
                  </div>
                </div>
                <ToggleSwitch
                  checked={strictOnpremScans}
                  onChange={setStrictOnpremScans}
                  ariaLabel="Skanları yalnız BDU daxili serverində işlə"
                />
              </div>

              {/* Row 4: Keyboard shortcuts */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#111827]">
                    Klaviatura qısayolları (⌘↵ / ↑↓)
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#6B7280]">
                    Sənədlər arasında sürətli keçid və bir düymə ilə təsdiq
                  </div>
                </div>
                <ToggleSwitch
                  checked={shortcutsEnabled}
                  onChange={setShortcutsEnabled}
                  ariaLabel="Klaviatura qısayolları"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Status Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap shrink-0 ${
                      googleOk
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                    }`}
                  >
                    {googleOk ? (
                      <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0" />
                    ) : (
                      <AlertCircle size={13} strokeWidth={1.75} className="shrink-0" />
                    )}
                    Google AI ({envStatus.google_project_count || 2} Layihə)
                    {googleCheck ? ` · ${googleCheck.latency_ms}ms` : ''}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap shrink-0 ${
                      cfOk
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                    }`}
                  >
                    {cfOk ? (
                      <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0" />
                    ) : (
                      <AlertCircle size={13} strokeWidth={1.75} className="shrink-0" />
                    )}
                    Cloudflare AI
                    {cfCheck ? ` · ${cfCheck.latency_ms}ms` : ''}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap shrink-0 ${
                      offlineOk
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                    }`}
                  >
                    <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0" />
                    Lokal Oflayn
                    {offlineCheck ? ` · ${offlineCheck.latency_ms}ms` : ''}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleTestConnections}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[12px] font-medium text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Zap size={13} strokeWidth={1.75} className="shrink-0" />
                  {testing ? 'Yoxlanılır...' : 'Bağlantını yoxla'}
                </button>
              </div>

              {/* On-Prem URL */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="bdu-onprem-url"
                    className="text-[13px] font-semibold text-[#111827]"
                  >
                    BDU Daxili Lokal Model URL (Ollama / vLLM)
                  </label>
                  <span className="text-[12px] text-[#6B7280]">
                    Yalnız lokal/LAN IP
                  </span>
                </div>
                <input
                  id="bdu-onprem-url"
                  type="text"
                  value={bduOnpremUrl}
                  onChange={(e) => {
                    setBduOnpremUrl(e.target.value);
                    if (onpremError) setOnpremError(null);
                  }}
                  placeholder="http://192.168.10.50:11434"
                  className={`w-full rounded-lg border bg-white px-3 py-2 font-mono text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none ${
                    onpremError
                      ? 'border-[#EF4444] focus:border-[#DC2626]'
                      : 'border-[#E5E7EB] focus:border-[#2563EB]'
                  }`}
                />
                {onpremError && (
                  <p className="mt-1.5 flex items-center gap-1 text-[12px] text-[#DC2626]">
                    <AlertCircle size={13} strokeWidth={1.75} className="shrink-0" />
                    <span>{onpremError}</span>
                  </p>
                )}
              </div>

              {/* Offline simulation */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#111827]">
                    Oflayn Rejim Simulyasiyası
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#6B7280]">
                    İnternetsiz lokal təsnifat mühərrikini canlı yoxlayır
                  </div>
                </div>
                <ToggleSwitch
                  checked={offlineSimulation}
                  onChange={setOfflineSimulation}
                  ariaLabel="Oflayn Rejim Simulyasiyası"
                />
              </div>

              {/* AzDOC Pro Connection */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13.5px] font-semibold text-[#111827]">
                      AzDOC Pro Bağlantısı
                    </div>
                    <div className="mt-0.5 text-[12px] text-[#6B7280]">
                      Canlı API seçildikdə BDU AzDOC ünvanı və açarı daxil edilir
                    </div>
                  </div>

                  <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] p-0.5">
                    <button
                      type="button"
                      onClick={() => setAzdocMode('sandbox')}
                      className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        azdocMode === 'sandbox'
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      Test Mühiti (Sandbox)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAzdocMode('live')}
                      className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        azdocMode === 'live'
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      Canlı AzDOC API
                    </button>
                  </div>
                </div>

                {azdocMode === 'live' && (
                  <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="azdoc-live-url"
                        className="mb-1 block text-[12px] font-medium text-[#374151]"
                      >
                        AzDOC Canlı API URL
                      </label>
                      <input
                        id="azdoc-live-url"
                        type="url"
                        value={azdocLiveUrl}
                        onChange={(e) => {
                          setAzdocLiveUrl(e.target.value);
                          if (saveError) setSaveError(null);
                        }}
                        placeholder="https://azdoc.bsu.edu.az/api/v1"
                        className={`w-full rounded-lg border bg-white px-2.5 py-1.5 font-mono text-[12.5px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none ${
                          saveError && /azdoc/i.test(saveError)
                            ? 'border-[#EF4444] focus:border-[#DC2626]'
                            : 'border-[#E5E7EB] focus:border-[#2563EB]'
                        }`}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="azdoc-live-key"
                        className="mb-1 block text-[12px] font-medium text-[#374151]"
                      >
                        AzDOC API Açarı (Write-only)
                      </label>
                      <input
                        id="azdoc-live-key"
                        type="password"
                        value={azdocLiveKey}
                        onChange={(e) => {
                          setAzdocLiveKey(e.target.value);
                          if (saveError) setSaveError(null);
                        }}
                        placeholder={
                          hasAzdocLiveKey
                            ? '•••••••• (saxlanılıb)'
                            : 'azdoc_live_...'
                        }
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-[12.5px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Universal Intake Endpoint */}
              <div>
                <div className="mb-1.5 text-[13px] font-semibold text-[#111827]">
                  Universal Giriş Endpoint (POST /api/upload)
                </div>
                <div className="flex items-stretch gap-2">
                  <div className="flex-1 overflow-x-auto rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 font-mono text-[12px] leading-relaxed text-[#374151]">
                    {envStatus.intake_curl_preview}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyCurl}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[12.5px] font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
                  >
                    {copiedCurl ? (
                      <>
                        <Check size={13} strokeWidth={1.75} className="text-[#059669] shrink-0" />
                        Kopyalandı
                      </>
                    ) : (
                      <>
                        <Copy size={13} strokeWidth={1.75} className="shrink-0" />
                        cURL
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Bottom Demo Reset Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F3F4F6] pt-3">
                <span className="text-[12px] text-[#6B7280]">
                  Demo Mühiti · Test sənədlərini başlanğıc vəziyyətinə qaytar (keş qorunur)
                </span>
                <button
                  type="button"
                  onClick={handleDemoReset}
                  disabled={resetting}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <RotateCcw size={13} strokeWidth={1.75} className="shrink-0" />
                  {resetting ? 'Sıfırlanır...' : 'Demo Reset'}
                </button>
              </div>

              {demoNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[12.5px] text-[#047857]">
                  <CheckCircle2 size={14} strokeWidth={1.75} className="shrink-0" />
                  <span>{demoNotice}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {saveError && (
          <div className="shrink-0 flex items-center gap-2 border-t border-[#FECACA] bg-[#FEF2F2] px-6 py-2.5 text-[12.5px] text-[#DC2626]">
            <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        {/* Footer (BOTH tabs) */}
        <div className="shrink-0 flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] bg-[#F9FAFB]/70 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-[13px] font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
          >
            Ləğv et
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="rounded-lg bg-[#2563EB] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {saving ? 'Saxlanılır...' : 'Yadda saxla'}
          </button>
        </div>
      </div>
    </div>
  );
}

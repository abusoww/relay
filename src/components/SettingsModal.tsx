'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Settings,
  Shield,
  Sliders,
  X,
  Zap,
} from 'lucide-react';
import { useAppearanceSettings } from '@/lib/appearance';

type SettingsTab = 'policy' | 'appearance' | 'api';

interface SettingsApiResponse {
  settings: {
    auto_route_enabled: boolean;
    auto_route_enabled_at: string;
    auto_route_min_confidence: number;
    auto_route_require_signature: boolean;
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
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      data-testid={testId}
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none ${
        checked ? 'bg-[#235789]' : 'bg-[#CBD5E1]'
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
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDemoReset?: () => void;
}) {
  const { appearance, updateAppearance } = useAppearanceSettings();
  const [activeTab, setActiveTab] = useState<SettingsTab>('policy');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Settings fields
  const [autoRouteEnabled, setAutoRouteEnabled] = useState(false);
  const [autoRouteEnabledAt, setAutoRouteEnabledAt] = useState('');
  const [autoRouteMinConfidence, setAutoRouteMinConfidence] = useState(85);
  const [autoRouteRequireSignature, setAutoRouteRequireSignature] = useState(false);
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

  useEffect(() => {
    if (!open) return;

    let active = true;
    setOnpremError(null);
    setSaveError(null);
    setTestChecks({});

    async function loadSettings() {
      setLoading(true);
      try {
        const res = await fetch('/api/settings', { cache: 'no-store' });
        if (!res.ok) throw new Error('Ayarlar yüklənmədi');
        const json = (await res.json()) as SettingsApiResponse;
        if (!active) return;

        setAutoRouteEnabled(json.settings.auto_route_enabled);
        setAutoRouteEnabledAt(json.settings.auto_route_enabled_at || '');
        setAutoRouteMinConfidence(json.settings.auto_route_min_confidence || 85);
        setAutoRouteRequireSignature(Boolean(json.settings.auto_route_require_signature));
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

  const handleSave = async () => {
    setSaving(true);
    setOnpremError(null);
    setSaveError(null);
    try {
      const payload: Record<string, unknown> = {
        auto_route_enabled: autoRouteEnabled,
        auto_route_min_confidence: autoRouteMinConfidence,
        auto_route_require_signature: autoRouteRequireSignature,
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
  const extraCheck = testChecks.onprem ?? testChecks.azdoc_sandbox;

  const googleOk = googleCheck ? googleCheck.ok : envStatus.google_configured;
  const cfOk = cfCheck ? cfCheck.ok : envStatus.cloudflare_configured;
  const offlineOk = offlineCheck ? offlineCheck.ok : envStatus.offline_ready;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="settings-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          data-modal-open="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-modal-title"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className="w-full max-w-[660px] max-h-[88vh] flex flex-col overflow-hidden rounded-2xl border border-[#CBD5E1] bg-white shadow-2xl"
          >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-6 pt-5 pb-3">
          <div className="flex items-center gap-2">
            <Settings size={17} strokeWidth={1.75} className="text-[#235789] shrink-0" />
            <h2
              id="settings-modal-title"
              className="text-[16px] font-semibold text-[#0F172A]"
            >
              Ayarlar
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bağla"
            className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        {/* 3 Tabs: Siyasət | Görünüş | Bağlantılar & API */}
        <div className="shrink-0 flex items-center gap-6 border-b border-[#CBD5E1] px-6">
          <button
            type="button"
            data-testid="settings-tab-policy"
            onClick={() => setActiveTab('policy')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'policy'
                ? 'border-[#235789] text-[#235789]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <Shield size={14} strokeWidth={1.8} className="shrink-0" />
            Siyasət
          </button>
          <button
            type="button"
            data-testid="settings-tab-appearance"
            onClick={() => setActiveTab('appearance')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'appearance'
                ? 'border-[#235789] text-[#235789]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <Sliders size={14} strokeWidth={1.8} className="shrink-0" />
            Görünüş
          </button>
          <button
            type="button"
            data-testid="settings-tab-api"
            onClick={() => setActiveTab('api')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'api'
                ? 'border-[#235789] text-[#235789]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <Zap size={14} strokeWidth={1.8} className="shrink-0" />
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
              {/* Row 1: Auto-Route + Transparent Policy Card */}
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-[#111827]">
                      Avtomatik yönləndirmə (Auto-Route)
                    </div>
                    <div className="mt-0.5 text-[12.5px] text-[#6B7280]">
                      Yalnız aktivləşdirildikdən sonra daxil olan yeni sənədləri birbaşa AzDOC-a göndərir (mövcud növbəyə toxunmur)
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={autoRouteEnabled}
                    onChange={setAutoRouteEnabled}
                    ariaLabel="Avtomatik yönləndirmə"
                    testId="settings-auto-route-toggle"
                  />
                </div>

                {autoRouteEnabled ? (
                  <div
                    data-testid="auto-route-policy-box"
                    className="rounded-xl border border-[#C5D7EA] bg-[#F8FBFF] p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div>
                        <div className="text-[12.5px] font-semibold text-[#0F172A]">
                          Minimum AI əminlik həddi
                        </div>
                        <div className="text-[11.5px] text-[#64748B]">
                          Bu həddən aşağı nəticəli sənədlər Gələnlərdə saxlanılır
                        </div>
                      </div>
                      <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-[#E9EDF2] p-0.5 gap-0.5 shrink-0">
                        {[80, 85, 90, 95].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            data-testid={`auto-route-conf-${pct}`}
                            onClick={() => setAutoRouteMinConfidence(pct)}
                            className={`h-7 px-2.5 rounded-md text-[12px] font-medium tabular-nums transition-colors ${
                              autoRouteMinConfidence === pct
                                ? 'bg-white text-[#163A5F] font-semibold shadow-sm'
                                : 'text-[#475569] hover:text-[#0F172A]'
                            }`}
                          >
                            ≥{pct}%
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-start justify-between gap-3 pt-2.5 border-t border-[#DCE7F3]">
                      <div>
                        <div className="text-[12.5px] font-semibold text-[#0F172A]">
                          Yalnız imzalı sənədləri avto-yönləndir (M.6.4)
                        </div>
                        <div className="text-[11.5px] text-[#64748B]">
                          Sönülü olduqda yüksək əminlikli DOCX/EML/PDF sorğuları da avtomatik göndərilir; açıq olduqda imzasız sənədlər Gələnlərdə qalır
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={autoRouteRequireSignature}
                        onChange={setAutoRouteRequireSignature}
                        ariaLabel="Yalnız imzalı sənədləri avto-yönləndir"
                        testId="settings-auto-route-require-sig-toggle"
                      />
                    </div>

                    <div className="pt-2 border-t border-[#DCE7F3] text-[11.5px] text-[#475569] leading-relaxed space-y-1">
                      <div className="flex items-center gap-1.5 text-[#163A5F] font-medium">
                        <Zap size={12.5} strokeWidth={2} className="text-[#235789] shrink-0" />
                        <span>
                          {autoRouteEnabledAt
                            ? `Aktivdir (${new Date(autoRouteEnabledAt).toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit' })}-dən etibarən) · Yalnız yeni yüklənən sənədlər avto-yönləndirilir.`
                            : 'Yadda saxladıqdan sonra gələn yeni sənədlər avtomatik Göndərilənlərə düşəcək (mövcud Gələnlərə toxunulmur).'}
                        </span>
                      </div>
                      <div>
                        Həmişə əl ilə yoxlanılanlar: <strong>Karantin/Saxtakarlıq</strong>, <strong>Məxfi şikayət (M.7.13)</strong>, <strong>Tibbi/Psixoloji (M.2.1.6)</strong> və <strong>Spam</strong>.
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#92400E]">
                    <AlertTriangle
                      size={15}
                      strokeWidth={1.75}
                      className="mt-0.5 text-[#D97706] shrink-0"
                    />
                    <span>
                      Default olaraq sönülüdür — hər sənəd kargüzar təsdiqindən keçir. Açılsa belə yalnız aktivləşdirildikdən sonra gələn yeni sənədlərə tətbiq olunur; Karantin, Məxfi şikayət (M.7.13), Tibbi (M.2.1.6) və Spam heç vaxt avtomatik göndərilmir.
                    </span>
                  </div>
                )}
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
          ) : activeTab === 'appearance' ? (
            <div data-testid="settings-appearance-panel" className="space-y-5">
              {/* Row 1: Queue Density (Proton-style Comfortable / Compact) */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0F172A]">
                    Siyahı sıxlığı
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#64748B]">
                    Kompakt rejimdə sol sənəd növbəsi 2 sətirli sıx düzülüşlə göstərilir
                  </div>
                </div>
                <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-[#F1F5F9] p-0.5 shrink-0">
                  <button
                    type="button"
                    data-testid="density-comfortable-btn"
                    onClick={() => updateAppearance({ density: 'comfortable' })}
                    className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      appearance.density === 'comfortable'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Rahat
                  </button>
                  <button
                    type="button"
                    data-testid="density-compact-btn"
                    onClick={() => updateAppearance({ density: 'compact' })}
                    className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      appearance.density === 'compact'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Kompakt
                  </button>
                </div>
              </div>

              {/* Row 2: Default Summary Collapsed */}
              <div className="flex items-start justify-between gap-4 pt-3 border-t border-[#E2E8F0]">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0F172A]">
                    Qısa xülasəni yığılmış başlat
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#64748B]">
                    Açıq olduqda mərkəz oxu sahəsində sənəd səhifəsinə daha çox yer ayrılır
                  </div>
                </div>
                <ToggleSwitch
                  testId="toggle-default-summary-collapsed"
                  checked={appearance.defaultSummaryCollapsed}
                  onChange={(next) => updateAppearance({ defaultSummaryCollapsed: next })}
                  ariaLabel="Qısa xülasəni yığılmış başlat"
                />
              </div>

              {/* Row 3: Reduced Motion */}
              <div className="flex items-start justify-between gap-4 pt-3 border-t border-[#E2E8F0]">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0F172A]">
                    Azaldılmış animasiya
                  </div>
                  <div className="mt-0.5 text-[12.5px] text-[#64748B]">
                    Panel keçidləri və yay (spring) effektlərini sadələşdirir
                  </div>
                </div>
                <ToggleSwitch
                  testId="toggle-reduced-motion"
                  checked={appearance.reducedMotion}
                  onChange={(next) => updateAppearance({ reducedMotion: next })}
                  ariaLabel="Azaldılmış animasiya"
                />
              </div>

              <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-[12px] text-[#475569]">
                Görünüş seçimləri dərhal tətbiq olunur və bu brauzerdə avtomatik yadda saxlanılır.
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
                    Google AI ({envStatus.google_project_count ?? 0} Layihə)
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
                    {offlineOk ? (
                      <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0" />
                    ) : (
                      <AlertCircle size={13} strokeWidth={1.75} className="shrink-0" />
                    )}
                    Lokal Oflayn
                    {offlineCheck ? ` · ${offlineCheck.latency_ms}ms` : ''}
                  </span>

                  {extraCheck && (
                    <span
                      title={extraCheck.note}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap shrink-0 ${
                        extraCheck.ok
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                          : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                      }`}
                    >
                      {extraCheck.ok ? (
                        <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0" />
                      ) : (
                        <AlertCircle size={13} strokeWidth={1.75} className="shrink-0" />
                      )}
                      {extraCheck.label_az}
                      {` · ${extraCheck.latency_ms}ms`}
                    </span>
                  )}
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
                          ? 'bg-white text-[#111827] shadow-sm'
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
                          ? 'bg-white text-[#111827] shadow-sm'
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

              {/* Database Protection Notice (Destructive Wipe/Reset removed from UI) */}
              <div className="border-t border-[#E2E8F0] pt-3">
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[12px] text-emerald-800">
                  <Shield size={14} strokeWidth={1.85} className="shrink-0 text-emerald-600" />
                  <span>
                    Baza qorunması aktivdir — kütləvi silmə və sıfırlama veb-interfeysdən birdəfəlik söndürülüb.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {saveError && (
          <div className="shrink-0 flex items-center gap-2 border-t border-[#FECACA] bg-[#FEF2F2] px-6 py-2.5 text-[12.5px] text-[#DC2626]">
            <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        {/* Footer (ALL tabs) */}
        <div className="shrink-0 flex items-center justify-end gap-2.5 border-t border-[#CBD5E1] bg-[#F8FAFC] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-[13px] font-medium text-[#334155] hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
          >
            Ləğv et
          </button>
          <button
            type="button"
            data-testid="settings-save-btn"
            onClick={handleSave}
            disabled={saving || loading}
            className="rounded-lg bg-[#235789] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#1B456D] disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
          >
            {saving ? 'Saxlanılır...' : 'Yadda saxla'}
          </button>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

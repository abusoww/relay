'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Inbox,
  Loader2,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { formatShortDateAz, formatShortTimeAz, shortSha256 } from '@/components/ui-helpers';
import type { DepartmentRecord } from '@/lib/types';

interface CoExecutorItem {
  id: string;
  name_az: string;
}

interface AzdocInboxItem {
  id: number;
  doc_id: string;
  reg_number: string;
  unit_id: string;
  unit_name_az: string;
  co_executors_json: string;
  co_executors: CoExecutorItem[];
  derkenar_az: string;
  sla_law_article: string;
  due_date_iso: string;
  controlled: number;
  status: 'new' | 'in_progress' | 'completed';
  delivered_at: string;
  updated_at: string;
  subject_title: string;
  original_filename: string;
  mime_type?: string;
  is_co_executor?: boolean;
  file_sha256: string;
  processing_channel: 'A' | 'B';
  signature_status: string;
  signature_issuer: string | null;
  extracted_text_original: string;
  preview_image_path: string | null;
  sla_working_days: number;
  sla_tier: string;
  confidential: number;
  m713_conflict_lock: number;
}

interface UnitCounts {
  inbox: number;
  completed: number;
  total: number;
}

interface AzdocInboxResponse {
  unit: DepartmentRecord;
  items: AzdocInboxItem[];
  unit_counts: Record<string, UnitCounts>;
  active_counts: UnitCounts;
  departments: DepartmentRecord[];
  error?: string;
}

function formatQueueTimestamp(iso: string): string {
  if (!iso) return '';
  const dayIso = iso.slice(0, 10);
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  if (dayIso === todayIso) {
    return formatShortTimeAz(iso);
  }
  if (dayIso === yesterday) {
    return 'Dünən';
  }
  const m = dayIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}.${m[2]}`;
  return formatShortTimeAz(iso);
}

function formatShortLawArticle(article: string): string {
  if (!article) return 'M.10.1';
  return article.replace(/^Maddə\s+/i, 'M.');
}

function getUnitBadgeMeta(unit: DepartmentRecord | undefined): {
  initials: string;
  shortLabel: string;
} {
  if (!unit) {
    return { initials: 'FD', shortLabel: 'Fizika Dekanlığı' };
  }
  if (unit.id === 'fac-fizika') {
    return { initials: 'FD', shortLabel: 'Fizika Dekanlığı' };
  }
  if (unit.type === 'faculty') {
    const clean = unit.name_az.replace(/\s+fakültəsi$/i, '').trim();
    const first = clean[0]?.toUpperCase() || 'B';
    return { initials: `${first}D`, shortLabel: `${clean} Dekanlığı` };
  }
  const words = unit.name_az
    .replace(/[()]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : unit.name_az.slice(0, 2).toUpperCase();
  return { initials, shortLabel: unit.name_az };
}

function getIntegrityLabel(item: AzdocInboxItem): string {
  const lower = (item.original_filename || '').toLowerCase();
  const isScan =
    item.processing_channel === 'B' ||
    Boolean(item.mime_type?.startsWith('image/')) ||
    /\.(png|jpe?g|webp|tiff?|bmp)$/i.test(lower);
  const isPdf = !isScan && (item.mime_type === 'application/pdf' || lower.endsWith('.pdf'));
  const formatLabel = isScan
    ? 'Orijinal skan qorunur'
    : isPdf
      ? 'Orijinal PDF toxunulmazdır'
      : 'Orijinal sənəd toxunulmazdır';

  if (item.signature_status === 'sima_valid') {
    return `SİMA imzalı · ${formatLabel}`;
  }
  if (item.signature_status === 'asan_valid') {
    return `ASAN imzalı · ${formatLabel}`;
  }
  if (item.signature_status === 'digital_valid') {
    return `Rəqəmsal imzalı · ${formatLabel}`;
  }
  if (item.signature_status === 'handwritten_detected') {
    return `Əlyazma imza · ${formatLabel}`;
  }
  return formatLabel;
}

function getStageDisplay(item: AzdocInboxItem): { label: string; className: string } {
  if (item.status === 'completed') {
    return { label: 'Cavablandırıldı', className: 'text-emerald-300' };
  }
  if (item.status === 'in_progress') {
    return { label: 'İcrada', className: 'text-amber-300' };
  }
  if (item.controlled === 1) {
    return { label: 'Yeni · Nəzarətdə', className: 'text-[#72B7EB]' };
  }
  return { label: 'Yeni', className: 'text-[#72B7EB]' };
}

function renderA4DocumentBody(text: string): React.ReactNode {
  const normalized = (text || '').trim();
  if (!normalized) {
    return <p className="text-[14px] text-[#6B7280] italic">Sənəd mətni mövcud deyil.</p>;
  }
  const paragraphs = normalized.split(/\n{2,}/);
  const first = paragraphs[0]?.trim() || '';
  const isCenteredTitle =
    paragraphs.length > 1 &&
    first.length <= 24 &&
    first === first.toUpperCase() &&
    !first.includes('.');

  if (isCenteredTitle) {
    return (
      <div className="space-y-5 text-[#111827]">
        <h2 className="text-center text-[15px] font-bold tracking-[0.28em] text-[#111827] pb-2">
          {first}
        </h2>
        <div className="space-y-4 text-[14px] leading-[1.7] text-[#1F2937] whitespace-pre-wrap">
          {paragraphs.slice(1).join('\n\n')}
        </div>
      </div>
    );
  }

  return (
    <div className="text-[14px] leading-[1.7] text-[#1F2937] whitespace-pre-wrap">
      {normalized}
    </div>
  );
}

function AzdocSandboxContent() {
  const searchParams = useSearchParams();
  const initialUnitId = (searchParams.get('unit_id') || 'fac-fizika').trim();
  const deepDocId = (searchParams.get('doc_id') || '').trim();

  const [unitId, setUnitId] = useState<string>(initialUnitId);
  const [tab, setTab] = useState<'inbox' | 'completed'>('inbox');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');

  const [data, setData] = useState<AzdocInboxResponse | null>(null);
  const [loadedTab, setLoadedTab] = useState<'inbox' | 'completed'>('inbox');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [docViewMode, setDocViewMode] = useState<'text' | 'page'>('text');
  const [pageImgErrorDocId, setPageImgErrorDocId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [switchingContext, setSwitchingContext] = useState<boolean>(false);
  const [updatingStatus, setUpdatingStatus] = useState<'in_progress' | 'completed' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Searchable unit switcher dropdown state
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [unitFilter, setUnitFilter] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const deepLinkHandledRef = useRef<boolean>(false);
  const reqSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Sync URL query updates if navigated via Link
  useEffect(() => {
    const paramUnit = searchParams.get('unit_id');
    if (paramUnit && paramUnit.trim() !== unitId && !deepDocId) {
      setUnitId(paramUnit.trim());
    }
    if (deepDocId) {
      deepLinkHandledRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Close unit dropdown on outside click
  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const loadInbox = useCallback(
    async (opts?: {
      targetUnitId?: string;
      targetTab?: 'inbox' | 'completed';
      withDeepLink?: boolean;
    }) => {
      const activeUnit = opts?.targetUnitId ?? unitId;
      const activeTab = opts?.targetTab ?? tab;
      const useDocId = opts?.withDeepLink && !deepLinkHandledRef.current ? deepDocId : '';

      const seq = ++reqSeqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setErrorMsg(null);
      try {
        const params = new URLSearchParams();
        params.set('unit_id', activeUnit);
        params.set('tab', activeTab);
        if (debouncedQuery) params.set('q', debouncedQuery);
        if (useDocId) params.set('doc_id', useDocId);

        const res = await fetch(`/api/azdoc/inbox?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = (await res.json()) as AzdocInboxResponse;
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          throw new Error(json.error || 'AzDOC qutusu yüklənmədi');
        }

        // If deep-linked doc_id is already completed, automatically switch to completed tab once
        if (useDocId && !json.items.some((it) => it.doc_id === useDocId) && activeTab === 'inbox') {
          const compParams = new URLSearchParams();
          compParams.set('unit_id', json.unit?.id || activeUnit);
          compParams.set('tab', 'completed');
          compParams.set('doc_id', useDocId);
          const compRes = await fetch(`/api/azdoc/inbox?${compParams.toString()}`, {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (seq !== reqSeqRef.current) return;
          if (compRes.ok) {
            const compJson = (await compRes.json()) as AzdocInboxResponse;
            if (seq !== reqSeqRef.current) return;
            const foundComp = compJson.items.find((it) => it.doc_id === useDocId);
            if (foundComp) {
              deepLinkHandledRef.current = true;
              setTab('completed');
              setLoadedTab('completed');
              setUnitId(compJson.unit.id);
              setData(compJson);
              setSelectedId(foundComp.id);
              setSwitchingContext(false);
              setLoading(false);
              return;
            }
          }
        }

        if (useDocId && json.unit?.id) {
          deepLinkHandledRef.current = true;
          setUnitId(json.unit.id);
        }

        setData(json);
        setLoadedTab(activeTab);
        setSwitchingContext(false);

        setSelectedId((prev) => {
          if (useDocId) {
            const deepMatch = json.items.find((it) => it.doc_id === useDocId);
            if (deepMatch) return deepMatch.id;
          }
          if (prev !== null && json.items.some((it) => it.id === prev)) {
            return prev;
          }
          return json.items[0]?.id ?? null;
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError' || seq !== reqSeqRef.current) {
          return;
        }
        setErrorMsg(err instanceof Error ? err.message : 'Xəta baş verdi');
        setSwitchingContext(false);
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setSwitchingContext(false);
        }
      }
    },
    [unitId, tab, debouncedQuery, deepDocId]
  );

  useEffect(() => {
    loadInbox({ withDeepLink: Boolean(deepDocId) && !deepLinkHandledRef.current });
  }, [loadInbox, deepDocId]);

  const isContextTransitioning =
    switchingContext ||
    (loading &&
      (!data ||
        loadedTab !== tab ||
        (data.unit?.id !== unitId && !(Boolean(deepDocId) && !deepLinkHandledRef.current))));

  const items = useMemo(
    () => (isContextTransitioning ? [] : data?.items ?? []),
    [data?.items, isContextTransitioning]
  );
  const selected = useMemo(
    () =>
      isContextTransitioning
        ? null
        : items.find((it) => it.id === selectedId) ?? items[0] ?? null,
    [items, selectedId, isContextTransitioning]
  );

  useEffect(() => {
    setDocViewMode('text');
    setPageImgErrorDocId(null);
  }, [selected?.id]);

  const departments = useMemo(() => data?.departments ?? [], [data?.departments]);
  const unitCounts = useMemo(() => data?.unit_counts ?? {}, [data?.unit_counts]);

  const { activeUnitCount, emptyUnitCount } = useMemo(() => {
    let active = 0;
    for (const dept of departments) {
      if ((unitCounts[dept.id]?.total ?? 0) > 0) {
        active += 1;
      }
    }
    return {
      activeUnitCount: active,
      emptyUnitCount: Math.max(0, departments.length - active),
    };
  }, [departments, unitCounts]);

  const filteredDepartments = useMemo(() => {
    const q = unitFilter.trim().toLowerCase();
    const base = q
      ? departments.filter(
          (d) => d.name_az.toLowerCase().includes(q) || d.id.toLowerCase().includes(q)
        )
      : [...departments];
    return base.sort((a, b) => {
      const inboxA = unitCounts[a.id]?.inbox ?? 0;
      const inboxB = unitCounts[b.id]?.inbox ?? 0;
      if (inboxA !== inboxB) return inboxB - inboxA;
      const totalA = unitCounts[a.id]?.total ?? 0;
      const totalB = unitCounts[b.id]?.total ?? 0;
      if (totalA !== totalB) return totalB - totalA;
      return a.name_az.localeCompare(b.name_az, 'az');
    });
  }, [departments, unitFilter, unitCounts]);

  const handleSelectUnit = (newUnitId: string) => {
    deepLinkHandledRef.current = true;
    setDropdownOpen(false);
    setUnitFilter('');
    if (newUnitId === unitId) return;
    setSwitchingContext(true);
    setUnitId(newUnitId);
    setSelectedId(null);
  };

  const handleTabChange = (nextTab: 'inbox' | 'completed') => {
    if (nextTab === tab) return;
    setSwitchingContext(true);
    setTab(nextTab);
    setSelectedId(null);
  };

  const handleUpdateStatus = async (nextStatus: 'in_progress' | 'completed') => {
    if (!selected || updatingStatus) return;
    setUpdatingStatus(nextStatus);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/azdoc/inbox/${selected.id}/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Status yenilənmədi');
      }
      await loadInbox();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Status yenilənmədi');
    } finally {
      setUpdatingStatus(null);
    }
  };

  const activeUnit =
    departments.find((d) => d.id === unitId) ?? data?.unit;
  const activeCounts =
    unitCounts[unitId] ?? data?.active_counts ?? { inbox: 0, completed: 0, total: 0 };
  const badgeMeta = getUnitBadgeMeta(activeUnit);

  return (
    <div className="h-screen w-full bg-[#0E0F12] text-[#E5E7EB] flex flex-col overflow-hidden">
      {/* Top Bar (52px) */}
      <header className="relative z-30 h-[52px] shrink-0 bg-[#141519] border-b border-[#262933] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[16px] font-bold tracking-tight text-white whitespace-nowrap">
              AZDOC
            </span>
            <span className="bg-[#72B7EB]/15 text-[#72B7EB] border border-[#72B7EB]/30 text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
              PRO
            </span>
          </div>

          {/* Top-Bar 36-Unit BDU Department Inbox Selector */}
          <div
            ref={dropdownRef}
            data-testid="azdoc-topbar-unit-selector"
            className="relative shrink-0"
          >
            <button
              type="button"
              onClick={() => setDropdownOpen((o) => !o)}
              className="h-[36px] min-w-[235px] max-w-[300px] bg-[#1B1D23] hover:bg-[#22252E] border border-[#72B7EB]/40 rounded-lg px-3 text-left text-[12.5px] font-medium text-white flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Building2 size={14} strokeWidth={1.75} className="text-[#72B7EB] shrink-0" />
                <span className="truncate">{activeUnit?.name_az || 'Fizika fakültəsi'}</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                <span className="bg-[#72B7EB]/20 text-[#72B7EB] text-[11px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0">
                  {activeCounts.inbox}
                </span>
                <ChevronDown
                  size={14}
                  strokeWidth={1.75}
                  className={`text-[#9CA3AF] shrink-0 transition-transform ${
                    dropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {dropdownOpen && (
              <div className="absolute left-0 mt-1.5 w-[340px] bg-[#1B1D23] border border-[#262933] rounded-xl shadow-2xl z-50 overflow-hidden relay-modal-in">
                <div className="p-2.5 border-b border-[#262933] space-y-2">
                  <p className="text-[11px] font-semibold text-[#9CA3AF] px-0.5">
                    BDU Bölmə Qutuları (36 bölmə)
                  </p>
                  <div className="relative flex items-center">
                    <Search
                      size={12}
                      strokeWidth={1.75}
                      className="absolute left-2.5 text-[#6B7280] pointer-events-none"
                    />
                    <input
                      type="text"
                      value={unitFilter}
                      onChange={(e) => setUnitFilter(e.target.value)}
                      placeholder="Bölmə axtar..."
                      autoFocus
                      className="w-full bg-[#141519] border border-[#262933] focus:border-[#72B7EB]/60 focus:outline-none rounded-lg pl-7 pr-2.5 py-1.5 text-[11.5px] text-white placeholder:text-[#6B7280]"
                    />
                  </div>
                </div>
                <div className="max-h-[296px] overflow-y-auto p-1 space-y-0.5">
                  {filteredDepartments.length === 0 ? (
                    <div className="px-2.5 py-3 text-[11.5px] text-[#6B7280] text-center">
                      Bölmə tapılmadı
                    </div>
                  ) : (
                    filteredDepartments.map((dept) => {
                      const counts = unitCounts[dept.id] ?? { inbox: 0, completed: 0, total: 0 };
                      const isSelected = dept.id === unitId;
                      return (
                        <button
                          key={dept.id}
                          type="button"
                          onClick={() => handleSelectUnit(dept.id)}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] flex items-center justify-between gap-2 transition-colors ${
                            isSelected
                              ? 'bg-[#72B7EB]/15 text-[#72B7EB] font-medium'
                              : 'text-[#D1D5DB] hover:bg-[#262933]/70'
                          }`}
                        >
                          <span className="truncate">{dept.name_az}</span>
                          {counts.inbox > 0 ? (
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-[#72B7EB]/20 text-[#72B7EB] font-semibold">
                              {counts.inbox}
                            </span>
                          ) : counts.total > 0 ? (
                            <span
                              title={`${counts.completed} tamamlanmış sənəd`}
                              className="inline-flex items-center gap-0.5 text-[10.5px] px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-semibold"
                            >
                              <span>{counts.total}</span>
                              <Check size={10} strokeWidth={2.25} className="shrink-0" />
                            </span>
                          ) : (
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 text-[#6B7280]">
                              0
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
                {unitFilter.trim() === '' && departments.length > 0 && (
                  <div className="border-t border-[#262933] px-3 py-1.5 text-[10.5px] text-[#6B7280] flex items-center justify-between">
                    <span>
                      {activeUnitCount} aktiv · {emptyUnitCount} boş bölmə
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 min-w-0 max-w-[360px]">
          <div className="relative flex items-center">
            <Search
              size={14}
              strokeWidth={1.75}
              className="absolute left-3.5 text-[#6B7280] pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Qeydiyyat nömrəsi və ya mətn üzrə axtarış"
              className="w-full h-[34px] bg-[#1B1D23] border border-[#262933] focus:border-[#72B7EB]/60 focus:outline-none rounded-full pl-9 pr-4 text-[12.5px] text-[#E5E7EB] placeholder:text-[#6B7280] transition-colors"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="bg-[#1B1D23] border border-[#262933] rounded-full px-3 py-1.5 text-[12px] text-[#D1D5DB] flex items-center gap-2 whitespace-nowrap shrink-0">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
            <span>Test Mühiti · BDU</span>
          </div>
          <Link
            href="/"
            className="bg-[#1B1D23] hover:bg-[#22252E] border border-[#262933] rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[#E5E7EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ArrowLeft size={13} strokeWidth={1.75} />
            <span>Relay-ə qayıt</span>
          </Link>
        </div>
      </header>

      {/* Main 3-Pane Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Sidebar (196px) */}
        <aside className="w-[196px] shrink-0 bg-[#141519] border-r border-[#262933] flex flex-col justify-between p-3">
          {/* ONLY 2 Navigation Buttons */}
          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => handleTabChange('inbox')}
              className={`w-full rounded-lg px-2.5 py-2 text-[13px] font-medium flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'inbox'
                  ? 'bg-[#1B1D23] border border-[#262933] text-white'
                  : 'text-[#9CA3AF] hover:bg-[#1B1D23]/60 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Inbox
                  size={15}
                  strokeWidth={1.75}
                  className={tab === 'inbox' ? 'text-[#72B7EB]' : 'text-[#6B7280]'}
                />
                <span>Gələnlər</span>
              </span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                  tab === 'inbox'
                    ? 'bg-[#72B7EB] text-[#0E0F12]'
                    : 'bg-[#262933] text-[#9CA3AF]'
                }`}
              >
                {activeCounts.inbox}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleTabChange('completed')}
              className={`w-full rounded-lg px-2.5 py-2 text-[13px] font-medium flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'completed'
                  ? 'bg-[#1B1D23] border border-[#262933] text-white'
                  : 'text-[#9CA3AF] hover:bg-[#1B1D23]/60 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2
                  size={15}
                  strokeWidth={1.75}
                  className={tab === 'completed' ? 'text-[#72B7EB]' : 'text-[#6B7280]'}
                />
                <span>Tamamlananlar</span>
              </span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                  tab === 'completed'
                    ? 'bg-[#72B7EB] text-[#0E0F12]'
                    : 'text-[#6B7280]'
                }`}
              >
                {activeCounts.completed}
              </span>
            </button>
          </nav>

          {/* Bottom Unit Badge */}
          <div className="pt-3 border-t border-[#262933] flex items-center gap-2.5 px-1">
            <div className="h-8 w-8 rounded-full bg-[#1B1D23] border border-[#262933] flex items-center justify-center text-[11px] font-bold text-[#72B7EB] shrink-0">
              {badgeMeta.initials}
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-white truncate">
                {badgeMeta.shortLabel}
              </p>
              <p className="text-[11px] text-[#6B7280] truncate">Bölmə qutusu</p>
            </div>
          </div>
        </aside>

        {/* Queue Column (276px) */}
        <section className="w-[276px] shrink-0 bg-[#141519]/60 border-r border-[#262933] flex flex-col">
          <div className="h-[52px] shrink-0 px-3.5 border-b border-[#262933] flex items-center justify-between">
            <h2 className="text-[13px] font-semibold text-white">
              {tab === 'completed' ? 'Tamamlananlar' : 'Gələnlər qutusu'}
            </h2>
            <span className="text-[12px] font-medium text-[#9CA3AF]">
              {isContextTransitioning ? '—' : items.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {isContextTransitioning ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-[#6B7280] text-[12px]">
                <Loader2 size={18} strokeWidth={1.75} className="animate-spin text-[#72B7EB]" />
                <span>Yüklənir...</span>
              </div>
            ) : items.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <div className="mx-auto h-9 w-9 rounded-full bg-[#1B1D23] border border-[#262933] flex items-center justify-center text-[#6B7280]">
                  {tab === 'completed' ? (
                    <CheckCircle2 size={16} strokeWidth={1.75} />
                  ) : (
                    <Inbox size={16} strokeWidth={1.75} />
                  )}
                </div>
                <p className="text-[12px] text-[#6B7280]">
                  {debouncedQuery
                    ? 'Axtarışa uyğun sənəd tapılmadı'
                    : tab === 'completed'
                      ? 'Bu bölmədə tamamlanmış sənəd yoxdur'
                      : 'Bu bölmənin gələnlər qutusu boşdur'}
                </p>
              </div>
            ) : (
              items.map((item) => {
                const isSelected = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left rounded-xl p-3 border transition-all ${
                      isSelected
                        ? 'bg-[#1B1D23] border-[#72B7EB]/60 ring-1 ring-[#72B7EB]/20'
                        : 'bg-[#16181E] hover:bg-[#1B1D23] border-[#262933]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-white font-mono">
                        № {item.reg_number}
                      </span>
                      <span className="text-[11px] text-[#6B7280] whitespace-nowrap shrink-0">
                        {formatQueueTimestamp(item.delivered_at)}
                      </span>
                    </div>

                    <p className="mt-1.5 text-[12px] text-[#D1D5DB] leading-snug line-clamp-2">
                      {item.subject_title}
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {item.status === 'new' && (
                        <span className="bg-[#72B7EB]/15 text-[#72B7EB] border border-[#72B7EB]/30 text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
                          Yeni
                        </span>
                      )}
                      {item.controlled === 1 && item.status !== 'completed' && (
                        <span className="bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
                          Nəzarətdə
                        </span>
                      )}
                      {item.status === 'in_progress' && (
                        <span className="bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
                          İcrada
                        </span>
                      )}
                      {item.status === 'completed' && (
                        <span className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
                          Cavablandırıldı
                        </span>
                      )}
                      {item.is_co_executor && (
                        <span className="bg-violet-500/15 text-violet-300 border border-violet-500/30 text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
                          Həmicraçı
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Detail Workspace */}
        <main className="flex-1 min-w-0 flex flex-col bg-[#0E0F12] overflow-hidden">
          {errorMsg && (
            <div className="mx-6 mt-3 rounded-lg bg-rose-950/50 border border-rose-500/30 px-3.5 py-2 text-[12px] text-rose-300">
              {errorMsg}
            </div>
          )}

          {isContextTransitioning ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-[#6B7280] p-8">
              <Loader2 size={20} strokeWidth={1.75} className="animate-spin text-[#72B7EB]" />
              <p className="text-[12.5px]">Bölmə sənədləri yüklənir...</p>
            </div>
          ) : !selected ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-[#6B7280] p-8">
              <div className="h-12 w-12 rounded-2xl bg-[#141519] border border-[#262933] flex items-center justify-center">
                <FileText size={20} strokeWidth={1.75} />
              </div>
              <p className="text-[13px]">Baxmaq üçün soldakı siyahıdan sənəd seçin</p>
            </div>
          ) : (
            <>
              {/* Workspace Header */}
              <div className="h-[52px] shrink-0 px-6 border-b border-[#262933] bg-[#141519]/40 flex items-center justify-between gap-4">
                <h1 className="text-[14px] font-semibold text-white truncate">
                  Vətəndaş müraciəti · № {selected.reg_number}
                </h1>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={
                      updatingStatus !== null ||
                      selected.status === 'in_progress' ||
                      selected.status === 'completed'
                    }
                    onClick={() => handleUpdateStatus('in_progress')}
                    className={`text-[12px] font-semibold px-4 py-1.5 rounded-full whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                      selected.status === 'in_progress' || selected.status === 'completed'
                        ? 'bg-[#1B1D23] border border-[#262933] text-[#6B7280] cursor-default'
                        : 'bg-[#72B7EB] hover:bg-[#5CA8E4] border border-transparent disabled:opacity-50 text-[#0E0F12]'
                    }`}
                  >
                    {updatingStatus === 'in_progress' && (
                      <Loader2 size={13} strokeWidth={2} className="animate-spin" />
                    )}
                    <span>İcraya götür</span>
                  </button>

                  <button
                    type="button"
                    disabled={updatingStatus !== null || selected.status === 'completed'}
                    onClick={() => handleUpdateStatus('completed')}
                    className={`text-[12px] font-semibold px-4 py-1.5 rounded-full whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                      selected.status === 'in_progress'
                        ? 'bg-emerald-500 hover:bg-emerald-400 border border-emerald-400/40 text-[#0E0F12] shadow-sm shadow-emerald-500/20 disabled:opacity-50'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-emerald-300 border border-emerald-500/30'
                    }`}
                  >
                    {updatingStatus === 'completed' ? (
                      <Loader2 size={13} strokeWidth={2} className="animate-spin" />
                    ) : (
                      <Check size={13} strokeWidth={2} />
                    )}
                    <span>Cavablandırıldı</span>
                  </button>
                </div>
              </div>

              {/* 2-Column Inner Workspace */}
              <div className="flex-1 min-h-0 flex overflow-hidden">
                {/* Left: Byte-Immutable A4 Sheet + Integrity Bar */}
                <div className="flex-1 min-w-0 overflow-y-auto p-4 flex flex-col items-center">
                  <div className="w-full max-w-[660px] flex flex-col gap-3">
                    {/* A4 Sheet View Toggle Row */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="inline-flex items-center rounded-lg bg-[#141519] border border-[#262933] p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setDocViewMode('text')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                            docViewMode === 'text'
                              ? 'bg-[#1B1D23] text-white border border-[#262933]'
                              : 'text-[#9CA3AF] hover:text-[#E5E7EB] border border-transparent'
                          }`}
                        >
                          <FileText
                            size={13}
                            strokeWidth={1.75}
                            className={
                              docViewMode === 'text' ? 'text-[#72B7EB]' : 'text-[#6B7280]'
                            }
                          />
                          <span>Sənəd Mətni</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDocViewMode('page')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                            docViewMode === 'page'
                              ? 'bg-[#1B1D23] text-white border border-[#262933]'
                              : 'text-[#9CA3AF] hover:text-[#E5E7EB] border border-transparent'
                          }`}
                        >
                          <ImageIcon
                            size={13}
                            strokeWidth={1.75}
                            className={
                              docViewMode === 'page' ? 'text-[#72B7EB]' : 'text-[#6B7280]'
                            }
                          />
                          <span>Orijinal Səhifə</span>
                        </button>
                      </div>

                      <a
                        href={`/api/documents/${encodeURIComponent(selected.doc_id)}/preview?raw=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#9CA3AF] hover:text-[#72B7EB] whitespace-nowrap shrink-0 transition-colors"
                      >
                        <ExternalLink size={12} strokeWidth={1.75} className="shrink-0" />
                        <span>Orijinal faylı aç</span>
                      </a>
                    </div>

                    <div className="bg-white text-[#111827] rounded-xl p-7 shadow-xl min-h-[340px]">
                      {docViewMode === 'page' ? (
                        (() => {
                          const lowerFilename = selected.original_filename.toLowerCase();
                          const supportsPageImg =
                            pageImgErrorDocId !== selected.doc_id &&
                            (selected.processing_channel === 'B' ||
                              Boolean(selected.preview_image_path) ||
                              ((selected.mime_type === 'application/pdf' ||
                                lowerFilename.endsWith('.pdf')) &&
                                !lowerFilename.endsWith('.docx') &&
                                !lowerFilename.endsWith('.eml')));

                          return supportsPageImg ? (
                            <img
                              src={`/api/documents/${encodeURIComponent(selected.doc_id)}/preview?page_img=1`}
                              alt={selected.original_filename}
                              onError={() => setPageImgErrorDocId(selected.doc_id)}
                              className="w-full max-h-[460px] object-contain rounded-lg border border-gray-200 bg-gray-50"
                            />
                          ) : (
                            <>
                              <div className="mb-6 pb-4 border-b border-gray-200 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="h-8 w-8 rounded-lg bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-600 shrink-0">
                                    <FileText size={15} strokeWidth={1.75} />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-gray-500">
                                      Orijinal Fayl
                                    </p>
                                    <p className="text-[13px] font-semibold text-gray-900 truncate">
                                      {selected.original_filename}
                                    </p>
                                  </div>
                                </div>
                                <span className="px-2 py-0.5 rounded-md bg-gray-100 border border-gray-200 text-[11px] font-mono text-gray-600 whitespace-nowrap shrink-0">
                                  {selected.original_filename.split('.').pop()?.toUpperCase() ||
                                    'FAYL'}
                                </span>
                              </div>
                              {renderA4DocumentBody(selected.extracted_text_original)}
                            </>
                          );
                        })()
                      ) : (
                        renderA4DocumentBody(selected.extracted_text_original)
                      )}
                    </div>

                    <div className="bg-emerald-950/50 border border-emerald-500/30 rounded-lg px-3.5 py-2 flex items-center justify-between gap-3 text-[12px] text-emerald-300">
                      <span className="flex items-center gap-2 min-w-0 truncate">
                        <ShieldCheck
                          size={15}
                          strokeWidth={1.75}
                          className="shrink-0 text-emerald-400"
                        />
                        <span className="truncate">{getIntegrityLabel(selected)}</span>
                      </span>
                      <span className="font-mono text-[11px] text-emerald-300/90 whitespace-nowrap shrink-0">
                        SHA-256: {shortSha256(selected.file_sha256)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: Metadata Panel (290px) */}
                <aside className="w-[290px] shrink-0 border-l border-[#262933] bg-[#141519]/50 p-5 overflow-y-auto space-y-5">
                  <h2 className="text-[13px] font-semibold text-white">Sənəd məlumatları</h2>

                  <div className="space-y-4">
                    <div>
                      <p className="text-[11px] text-[#9CA3AF] mb-1">Əsas icraçı</p>
                      <p className="text-[13px] font-semibold text-white">
                        {selected.unit_name_az}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#9CA3AF] mb-1.5">Həmicraçı</p>
                      {selected.co_executors && selected.co_executors.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {selected.co_executors.map((co) => (
                            <span
                              key={co.id}
                              className="bg-[#72B7EB]/15 text-[#72B7EB] border border-[#72B7EB]/30 text-[11px] font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0"
                            >
                              {co.name_az}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[12px] text-[#6B7280]">Təyin edilməyib</p>
                      )}
                    </div>

                    <div>
                      <p className="text-[11px] text-[#9CA3AF] mb-1">Son icra tarixi</p>
                      <p className="text-[13px] font-semibold text-white">
                        {formatShortDateAz(selected.due_date_iso)} (
                        {selected.sla_working_days <= 1
                          ? '24 saat'
                          : `${selected.sla_working_days} iş günü`}{' '}
                        · {formatShortLawArticle(selected.sla_law_article)})
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#9CA3AF] mb-1">Mərhələ</p>
                      {(() => {
                        const stage = getStageDisplay(selected);
                        return (
                          <p className={`text-[13px] font-semibold ${stage.className}`}>
                            {stage.label}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="bg-[#1B1D23] border border-[#262933] rounded-xl p-4 space-y-2">
                    <p className="text-[11px] font-medium text-[#9CA3AF]">
                      Dərkənar layihəsi
                    </p>
                    <p className="text-[12.5px] leading-relaxed text-[#E5E7EB]">
                      {selected.derkenar_az}
                    </p>
                  </div>
                </aside>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function AzdocSandboxPage() {
  return (
    <Suspense
      fallback={
        <div className="h-screen w-full bg-[#0E0F12] text-[#9CA3AF] flex items-center justify-center text-[13px]">
          AZDOC Pro yüklənir...
        </div>
      }
    >
      <AzdocSandboxContent />
    </Suspense>
  );
}

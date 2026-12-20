'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronRight,
  Lock,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { DocFolder } from '@/lib/types';
import { Tooltip } from './Tooltip';
import { formatShortDateAz } from './ui-helpers';

type UnitFilterType = 'all' | 'faculty' | 'admin_unit';
type SlaSortColumn =
  | 'name_az'
  | 'category_label_az'
  | 'active_count'
  | 'urgency'
  | 'sla_load'
  | 'nearest_due_iso';

export interface SlaViewProps {
  refreshKey: number;
  onSelectUnit: (unitId: string) => void;
  onOpenDoc: (docId: string, folder: DocFolder) => void;
}

interface SlaUrgentDoc {
  id: string;
  reg_number: string | null;
  subject_title: string;
  unit_id: string;
  unit_name_az: string;
  sla_tier: string;
  sla_working_days: number;
  sla_law_article: string;
  due_date_iso: string;
  confidential: boolean;
  m713_conflict_lock: boolean;
  folder: string;
}

interface SlaUnitStat {
  id: string;
  name_az: string;
  type: 'faculty' | 'admin_unit' | 'guard';
  category_label_az: string;
  active_count: number;
  urgent_24h: number;
  urgent_3d: number;
  confidential_count: number;
  local_only_count: number;
  nearest_due_iso: string | null;
  has_urgent: boolean;
}

interface SlaOverviewResponse {
  total_active_docs: number;
  urgent_docs: SlaUrgentDoc[];
  unit_stats: SlaUnitStat[];
  counts: {
    all: number;
    faculty: number;
    admin_unit: number;
  };
}

function normalizeAzClient(input: string): string {
  return input
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .trim();
}

function renderUrgentBadge(doc: SlaUrgentDoc): React.ReactNode {
  const diffMs = doc.due_date_iso
    ? new Date(doc.due_date_iso).getTime() - Date.now()
    : Number.NaN;
  const diffDays = Number.isFinite(diffMs)
    ? Math.ceil(diffMs / (1000 * 60 * 60 * 24))
    : Number.NaN;
  const diffHours = Number.isFinite(diffMs)
    ? Math.round(diffMs / (1000 * 60 * 60))
    : Number.NaN;
  const isOverdue =
    (Number.isFinite(diffDays) && diffDays < 0) ||
    (Boolean(doc.due_date_iso?.includes('T')) &&
      doc.sla_tier === 'IMMEDIATE_24H' &&
      Number.isFinite(diffHours) &&
      diffHours < 0);

  if (
    doc.m713_conflict_lock ||
    doc.confidential ||
    doc.sla_tier === 'ETHICS_INVESTIGATION_20D'
  ) {
    const confidentialLabel =
      doc.sla_working_days <= 1
        ? 'Məxfi · 24 saat'
        : `Məxfi · ${doc.sla_working_days} iş günü`;
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E9D5FF] bg-[#F3E8FF] px-2.5 py-0.5 text-[12px] font-medium text-[#6D28D9] whitespace-nowrap shrink-0">
        <Lock size={12} strokeWidth={1.75} className="shrink-0" />
        <span>
          {confidentialLabel}
          {isOverdue && (
            <span className="font-semibold text-[#DC2626]"> · Vaxtı keçib</span>
          )}
        </span>
      </span>
    );
  }

  if (doc.sla_tier === 'IMMEDIATE_24H') {
    let suffix = '';
    if (!isOverdue && Number.isFinite(diffHours) && diffHours > 0 && diffHours <= 48) {
      suffix = ` · Qalıb: ${diffHours} saat`;
    }
    return (
      <span className="inline-flex items-center rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 text-[12px] font-medium text-[#DC2626] whitespace-nowrap shrink-0">
        24 saat
        {isOverdue ? (
          <span className="font-semibold text-[#DC2626]"> · Vaxtı keçib</span>
        ) : (
          suffix
        )}
      </span>
    );
  }

  const daysLabel =
    doc.sla_working_days > 0 ? `${doc.sla_working_days} iş günü` : '3 iş günü';
  let daySuffix = '';
  if (!isOverdue && Number.isFinite(diffDays) && diffDays > 0 && diffDays <= 10) {
    daySuffix = ` · Qalıb: ${diffDays} gün`;
  }
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap shrink-0 ${
        isOverdue
          ? 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
          : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
      }`}
    >
      {daysLabel}
      {isOverdue ? (
        <span className="font-semibold text-[#DC2626]"> · Vaxtı keçib</span>
      ) : (
        daySuffix
      )}
    </span>
  );
}

function getSlaLoadMeta(u: SlaUnitStat, maxActive: number): {
  pct: number;
  severityRank: number;
  barClass: string;
  labelClass: string;
  statusLabel: string;
} {
  const pct =
    u.active_count === 0
      ? 0
      : Math.max(14, Math.min(100, Math.round((u.active_count / maxActive) * 100)));

  if (u.urgent_24h > 0) {
    return {
      pct,
      severityRank: 4,
      barClass: 'bg-[#DC2626]',
      labelClass: 'text-[#DC2626]',
      statusLabel: 'Kritik · 24s',
    };
  }
  if (u.urgent_3d > 0) {
    return {
      pct,
      severityRank: 3,
      barClass: 'bg-[#D97706]',
      labelClass: 'text-[#B45309]',
      statusLabel: 'Nəzarət · 3g',
    };
  }
  if (u.confidential_count > 0 || u.local_only_count > 0) {
    return {
      pct,
      severityRank: 2,
      barClass: 'bg-[#7C3AED]',
      labelClass: 'text-[#6D28D9]',
      statusLabel: 'Məxfi',
    };
  }
  if (u.active_count > 0) {
    return {
      pct,
      severityRank: 1,
      barClass: 'bg-[#2563EB]',
      labelClass: 'text-[#374151]',
      statusLabel: 'Normal',
    };
  }
  return {
    pct: 0,
    severityRank: 0,
    barClass: 'bg-transparent',
    labelClass: 'text-[#9CA3AF]',
    statusLabel: 'Boş',
  };
}

function getUrgencyWeight(u: SlaUnitStat): number {
  return (
    u.urgent_24h * 1000 +
    u.urgent_3d * 100 +
    u.confidential_count * 10 +
    u.local_only_count
  );
}

export function SlaView({ refreshKey, onSelectUnit, onOpenDoc }: SlaViewProps) {
  const [typeFilter, setTypeFilter] = useState<UnitFilterType>('all');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortCol, setSortCol] = useState<SlaSortColumn | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [data, setData] = useState<SlaOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/sla-overview?type=${encodeURIComponent(typeFilter)}&urgent_only=${urgentOnly ? '1' : '0'}`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (!res.ok) {
          throw new Error('SLA icmalı yüklənmədi');
        }
        const json = (await res.json()) as SlaOverviewResponse;
        if (active) {
          setData(json);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && active) {
          setError('Bölmələr və icra müddətləri yüklənərkən xəta baş verdi.');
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
  }, [typeFilter, urgentOnly, refreshKey]);

  const maxActive = Math.max(
    3,
    ...((data?.unit_stats ?? []).map((x) => x.active_count))
  );

  const handleSortClick = (col: SlaSortColumn) => {
    if (sortCol === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir(col === 'name_az' || col === 'category_label_az' || col === 'nearest_due_iso' ? 'asc' : 'desc');
    }
  };

  const filteredAndSortedUnits = useMemo(() => {
    const list = data?.unit_stats ?? [];
    const q = normalizeAzClient(searchQuery);
    const filtered = q
      ? list.filter(
          (u) =>
            normalizeAzClient(u.name_az).includes(q) ||
            normalizeAzClient(u.category_label_az).includes(q)
        )
      : [...list];

    if (!sortCol) return filtered;

    const dir = sortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      switch (sortCol) {
        case 'name_az':
          return a.name_az.localeCompare(b.name_az, 'az') * dir;
        case 'category_label_az': {
          const cmp = a.category_label_az.localeCompare(b.category_label_az, 'az');
          return cmp !== 0 ? cmp * dir : a.name_az.localeCompare(b.name_az, 'az');
        }
        case 'active_count': {
          const diff = a.active_count - b.active_count;
          return diff !== 0 ? diff * dir : a.name_az.localeCompare(b.name_az, 'az');
        }
        case 'urgency': {
          const diff = getUrgencyWeight(a) - getUrgencyWeight(b);
          return diff !== 0 ? diff * dir : (a.active_count - b.active_count) * dir;
        }
        case 'sla_load': {
          const la = getSlaLoadMeta(a, maxActive);
          const lb = getSlaLoadMeta(b, maxActive);
          const rankDiff = la.severityRank - lb.severityRank;
          if (rankDiff !== 0) return rankDiff * dir;
          const pctDiff = la.pct - lb.pct;
          return pctDiff !== 0 ? pctDiff * dir : a.name_az.localeCompare(b.name_az, 'az');
        }
        case 'nearest_due_iso': {
          const ta = a.nearest_due_iso ? Date.parse(a.nearest_due_iso) : Number.NaN;
          const tb = b.nearest_due_iso ? Date.parse(b.nearest_due_iso) : Number.NaN;
          const aValid = Number.isFinite(ta);
          const bValid = Number.isFinite(tb);
          if (!aValid && !bValid) return a.name_az.localeCompare(b.name_az, 'az');
          if (!aValid) return 1;
          if (!bValid) return -1;
          return (ta - tb) * dir;
        }
        default:
          return 0;
      }
    });
  }, [data, searchQuery, sortCol, sortDir, maxActive]);

  const hasActiveFilters =
    typeFilter !== 'all' || urgentOnly || searchQuery.trim() !== '' || sortCol !== null;

  const handleResetAll = () => {
    setTypeFilter('all');
    setUrgentOnly(false);
    setSearchQuery('');
    setSortCol(null);
  };

  const renderSortIcon = (col: SlaSortColumn) => {
    if (sortCol !== col) {
      return <ArrowUpDown size={13} strokeWidth={1.75} className="text-[#9CA3AF] shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp size={13} strokeWidth={2.2} className="text-[#2563EB] shrink-0" />
    ) : (
      <ArrowDown size={13} strokeWidth={2.2} className="text-[#2563EB] shrink-0" />
    );
  };

  const urgentDocs = data?.urgent_docs ?? [];
  const counts = data?.counts ?? { all: 36, faculty: 16, admin_unit: 20 };

  const sortableHeaders: Array<{ col: SlaSortColumn; label: string; tip?: string }> = [
    { col: 'name_az', label: 'Bölmə' },
    { col: 'category_label_az', label: 'Növ' },
    { col: 'active_count', label: 'Aktiv', tip: 'Bölmənin hazırda icrada və ya təsdiq gözləyən aktiv sənədlərinin sayı' },
    { col: 'urgency', label: 'Təcili / Qeyd', tip: '24 saatlıq (M.10.4), 3 günlük (M.7.10) və məxfi (M.7.13 / M.2.1.6) sənədlər' },
    { col: 'sla_load', label: 'İcra Yükü (SLA)', tip: 'Qanun 1308-IVQ üzrə bölmənin icra müddəti yükü və təcililik səviyyəsi' },
    { col: 'nearest_due_iso', label: 'Ən Yaxın Son Tarix', tip: 'Bölmədə vaxtı ən tez bitən sənədin rəsmi son icra tarixi' },
  ];

  return (
    <div className="h-full w-full overflow-y-auto bg-[#EEF0F4]">
      <div className="mx-auto max-w-[1440px] px-6 py-5 space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold tracking-tight text-[#111827]">
              Bölmələr və İcra Müddətləri
            </h1>
            <p className="mt-0.5 text-[13px] text-[#6B7280]">
              36 rəsmi BDU bölməsi üzrə aktiv müraciətlər və Qanun 1308-IVQ son icra tarixləri
            </p>
          </div>
          <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#374151] whitespace-nowrap shrink-0">
            Cəmi {data?.total_active_docs ?? 0} aktiv sənəd
          </span>
        </div>

        {error && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#B91C1C]">
            {error}
          </div>
        )}

        {/* Top Alert Card */}
        {urgentDocs.length > 0 ? (
          <section className="overflow-hidden rounded-xl border border-[#FECACA] bg-white">
            <div className="flex items-center gap-2 border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5">
              <AlertTriangle size={15} strokeWidth={1.75} className="text-[#DC2626] shrink-0" />
              <h2 className="text-[13px] font-semibold text-[#991B1B]">
                Təcili və Məxfi Nəzarət ({urgentDocs.length})
              </h2>
            </div>
            <div className="divide-y divide-[#F3F4F6]">
              {urgentDocs.map((d) => {
                const targetFolder = (d.folder as DocFolder) || 'sent';
                return (
                  <div
                    key={d.id}
                    onClick={() => onOpenDoc(d.id, targetFolder)}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 cursor-pointer hover:bg-[#EFF6FF]/50 transition-colors group"
                  >
                    <div className="min-w-0 flex-1 text-[13px] text-[#111827] truncate">
                      <span className="font-semibold">
                        {d.reg_number ? `№ ${d.reg_number}` : 'Gələnlər (qeydiyyatsız)'}
                      </span>{' '}
                      · <span className="font-medium">{d.unit_name_az}</span> —{' '}
                      <span className="text-[#374151]">{d.subject_title}</span>
                    </div>
                    <div className="flex items-center gap-4 shrink-0">
                      {renderUrgentBadge(d)}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDoc(d.id, targetFolder);
                        }}
                        className="inline-flex items-center gap-1 text-[13px] font-medium text-[#2563EB] hover:text-[#1D4ED8] group-hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
                      >
                        Relay-də aç
                        <ArrowRight
                          size={14}
                          strokeWidth={1.75}
                          className="shrink-0 transition-transform group-hover:translate-x-0.5"
                        />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-[13px] font-medium text-[#065F46]">
            <CheckCircle2 size={15} strokeWidth={1.75} className="text-[#059669] shrink-0" />
            <span>Təcili və ya vaxtı çatan müraciət yoxdur</span>
          </div>
        )}

        {/* Main 36-unit Table Card */}
        <section className="overflow-hidden rounded-xl border border-[#D5DAE2] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5DAE2] px-4 py-3">
            <div className="relative w-full sm:w-[290px]">
              <Search
                size={14}
                strokeWidth={1.75}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="36 BDU bölməsi arasında axtar..."
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] py-1.5 pl-8 pr-8 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:bg-white focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Axtarışı təmizlə"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#4B5563]"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setUrgentOnly(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === 'all' && !urgentOnly
                    ? 'bg-[#EFF6FF] text-[#2563EB]'
                    : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                }`}
              >
                Hamısı ({counts.all})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('faculty');
                  setUrgentOnly(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === 'faculty'
                    ? 'bg-[#EFF6FF] text-[#2563EB]'
                    : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                }`}
              >
                Fakültələr ({counts.faculty})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('admin_unit');
                  setUrgentOnly(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === 'admin_unit'
                    ? 'bg-[#EFF6FF] text-[#2563EB]'
                    : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                }`}
              >
                Mərkəz &amp; Şöbələr ({counts.admin_unit})
              </button>
              <Tooltip content="Yalnız 24 saatlıq (M.10.4) və ya 3 günlük (M.7.10) təcili sənədi olan bölmələri göstər">
                <button
                  type="button"
                  onClick={() => setUrgentOnly((prev) => !prev)}
                  className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    urgentOnly
                      ? 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]'
                      : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                  }`}
                >
                  Yalnız təcili
                </button>
              </Tooltip>
              {hasActiveFilters && (
                <button
                  type="button"
                  data-testid="sla-clear-filters-btn"
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw size={12} strokeWidth={2} />
                  <span>Təmizlə</span>
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#D5DAE2] bg-[#F8F9FB] text-[12px] font-medium text-[#64748B]">
                  {sortableHeaders.map(({ col, label, tip }) => {
                    const isActive = sortCol === col;
                    return (
                      <th key={col} className="px-4 py-2.5 font-medium whitespace-nowrap">
                        <Tooltip content={tip} side="bottom">
                          <button
                            type="button"
                            data-testid={`sla-sort-${col}`}
                            onClick={() => handleSortClick(col)}
                            aria-sort={
                              isActive
                                ? sortDir === 'asc'
                                  ? 'ascending'
                                  : 'descending'
                                : 'none'
                            }
                            className={`inline-flex items-center gap-1.5 rounded px-1 -ml-1 py-0.5 transition-colors select-none ${
                              isActive
                                ? 'text-[#1D4ED8] font-semibold bg-[#EFF6FF]/80'
                                : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60'
                            }`}
                          >
                            <span>{label}</span>
                            {renderSortIcon(col)}
                          </button>
                        </Tooltip>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] text-[13px]">
                {loading && !data ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                      Yüklənir...
                    </td>
                  </tr>
                ) : filteredAndSortedUnits.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                      Uyğun bölmə tapılmadı
                    </td>
                  </tr>
                ) : (
                  filteredAndSortedUnits.map((u) => {
                    const hasNotes =
                      u.urgent_24h > 0 ||
                      u.urgent_3d > 0 ||
                      u.confidential_count > 0 ||
                      u.local_only_count > 0;
                    const slaLoad = getSlaLoadMeta(u, maxActive);
                    return (
                      <tr
                        key={u.id}
                        data-testid={`sla-unit-row-${u.id}`}
                        onClick={() => onSelectUnit(u.id)}
                        className="cursor-pointer hover:bg-[#EFF6FF]/60 transition-colors group"
                      >
                        <td className="px-4 py-3 font-semibold text-[#111827]">
                          <div className="flex items-center gap-1.5">
                            <span>{u.name_az}</span>
                            <ChevronRight
                              size={14}
                              strokeWidth={1.75}
                              className="shrink-0 text-[#2563EB] opacity-0 transition-opacity group-hover:opacity-100"
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[#6B7280] whitespace-nowrap">
                          {u.category_label_az}
                        </td>
                        <td className="px-4 py-3 font-medium text-[#111827] tabular-nums">
                          {u.active_count}
                        </td>
                        <td className="px-4 py-3">
                          {!hasNotes ? (
                            <span className="text-[#9CA3AF]">—</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {u.urgent_24h > 0 && (
                                <span className="inline-flex items-center rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11.5px] font-medium text-[#DC2626] whitespace-nowrap shrink-0">
                                  {u.urgent_24h} · 24 saat
                                </span>
                              )}
                              {u.urgent_3d > 0 && (
                                <span className="inline-flex items-center rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11.5px] font-medium text-[#B45309] whitespace-nowrap shrink-0">
                                  {u.urgent_3d} · 3 gün
                                </span>
                              )}
                              {u.confidential_count > 0 && (
                                <span className="inline-flex items-center rounded-md border border-[#E9D5FF] bg-[#F3E8FF] px-2 py-0.5 text-[11.5px] font-medium text-[#6D28D9] whitespace-nowrap shrink-0">
                                  {u.confidential_count} · Məxfi
                                </span>
                              )}
                              {u.local_only_count > 0 && (
                                <span className="inline-flex items-center rounded-md border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-0.5 text-[11.5px] font-medium text-[#7C3AED] whitespace-nowrap shrink-0">
                                  Yalnız lokal
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="h-2 w-24 rounded-full bg-[#F3F4F6] overflow-hidden shrink-0">
                              <div
                                className={`h-full rounded-full transition-[width] duration-300 ${slaLoad.barClass}`}
                                style={{ width: `${slaLoad.pct}%` }}
                              />
                            </div>
                            <span
                              className={`text-[11.5px] font-medium whitespace-nowrap ${slaLoad.labelClass}`}
                            >
                              {slaLoad.statusLabel}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[#374151] tabular-nums whitespace-nowrap">
                          {formatShortDateAz(u.nearest_due_iso)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

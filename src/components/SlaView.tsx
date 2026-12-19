'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Lock,
  Search,
} from 'lucide-react';
import type { DocFolder } from '@/lib/types';
import { formatShortDateAz } from './ui-helpers';

type UnitFilterType = 'all' | 'faculty' | 'admin_unit';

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
      barClass: 'bg-[#DC2626]',
      labelClass: 'text-[#DC2626]',
      statusLabel: 'Kritik · 24s',
    };
  }
  if (u.urgent_3d > 0) {
    return {
      pct,
      barClass: 'bg-[#D97706]',
      labelClass: 'text-[#B45309]',
      statusLabel: 'Nəzarət · 3g',
    };
  }
  if (u.confidential_count > 0 || u.local_only_count > 0) {
    return {
      pct,
      barClass: 'bg-[#7C3AED]',
      labelClass: 'text-[#6D28D9]',
      statusLabel: 'Məxfi',
    };
  }
  if (u.active_count > 0) {
    return {
      pct,
      barClass: 'bg-[#2563EB]',
      labelClass: 'text-[#374151]',
      statusLabel: 'Normal',
    };
  }
  return {
    pct: 0,
    barClass: 'bg-transparent',
    labelClass: 'text-[#9CA3AF]',
    statusLabel: 'Boş',
  };
}

export function SlaView({ refreshKey, onSelectUnit, onOpenDoc }: SlaViewProps) {
  const [typeFilter, setTypeFilter] = useState<UnitFilterType>('all');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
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

  const filteredUnits = useMemo(() => {
    const list = data?.unit_stats ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        u.name_az.toLowerCase().includes(q) ||
        u.category_label_az.toLowerCase().includes(q)
    );
  }, [data, searchQuery]);

  const maxActive = Math.max(
    3,
    ...((data?.unit_stats ?? []).map((x) => x.active_count))
  );

  const urgentDocs = data?.urgent_docs ?? [];
  const counts = data?.counts ?? { all: 36, faculty: 16, admin_unit: 20 };

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F5F6F8]">
      <div className="mx-auto max-w-[1440px] px-6 py-6 space-y-5">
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
              <AlertTriangle
                size={15}
                strokeWidth={1.75}
                className="text-[#DC2626] shrink-0"
              />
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
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 cursor-pointer hover:bg-[#EFF6FF]/50 transition-colors group"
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
            <CheckCircle2
              size={15}
              strokeWidth={1.75}
              className="text-[#059669] shrink-0"
            />
            <span>Təcili və ya vaxtı çatan müraciət yoxdur</span>
          </div>
        )}

        {/* Main 36-unit Table Card */}
        <section className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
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
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] py-1.5 pl-8 pr-3 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setUrgentOnly(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === 'all'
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
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[12px] font-medium text-[#6B7280]">
                  <th className="px-4 py-2.5 font-medium">Bölmə</th>
                  <th className="px-4 py-2.5 font-medium">Növ</th>
                  <th className="px-4 py-2.5 font-medium">Aktiv</th>
                  <th className="px-4 py-2.5 font-medium">Təcili / Qeyd</th>
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                    İcra Yükü (SLA)
                  </th>
                  <th className="px-4 py-2.5 font-medium whitespace-nowrap">
                    Ən Yaxın Son Tarix
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] text-[13px]">
                {loading && !data ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                      Yüklənir...
                    </td>
                  </tr>
                ) : filteredUnits.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">
                      Uyğun bölmə tapılmadı
                    </td>
                  </tr>
                ) : (
                  filteredUnits.map((u) => {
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

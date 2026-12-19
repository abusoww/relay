'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Columns2,
  Copy,
  Eye,
  FileText,
  Image as ImageIcon,
  Inbox,
  Lock,
  Mail,
  Paperclip,
  Pen,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import taxonomyRaw from '@/data/taxonomy.json';
import { formatShortTimeAz, renderHighlightedDocumentText, shortSha256 } from './ui-helpers';
import type { DocFolder, DocumentSummary, ExecutionType, SlaTier } from '@/lib/types';

export interface InboxWorkspaceProps {
  folder: DocFolder | 'all';
  scope?: 'active' | 'all';
  onClearScope?: () => void;
  filterResetSeq?: number;
  unitFilter: string;
  onUnitFilterChange: (unitId: string) => void;
  selectedDocId: string | null;
  onSelectDocId: (id: string | null) => void;
  onFolderChange: (f: DocFolder | 'all') => void;
  onCountsChange: (c: { inbox: number; sent: number; quarantine: number; spam: number; urgent: number }) => void;
  onBusyChange?: (busy: boolean) => void;
  activeClerkName: string;
  autoAdvance: boolean;
  shortcutsEnabled: boolean;
  autoRouteEnabled: boolean;
  refreshKey: number;
}

type QueueFilter = 'all' | 'urgent' | 'confidential' | 'unsigned' | 'low_confidence';
type FormatFilter = 'all' | 'pdf' | 'docx' | 'eml' | 'scan';
type SlaFilter =
  | 'all'
  | 'IMMEDIATE_24H'
  | 'FORWARDING_3D'
  | 'STANDARD_STATUTORY'
  | 'EXTENDED_OR_ETHICS';
type SigFilter = 'all' | 'digital' | 'handwritten' | 'unsigned' | 'tampered';
type ViewMode = 'original_file' | 'original' | 'masked' | 'split' | 'photo';

interface RawUnit {
  id: string;
  type: 'faculty' | 'admin_unit' | 'guard';
  name_az: string;
  name_en: string;
  existing_system: string;
  scope: string[];
}

const rawTaxonomy = taxonomyRaw as {
  special_guard_categories: RawUnit[];
  faculties: RawUnit[];
  key_administrative_units: RawUnit[];
};

const BDU_OFFICIAL_UNITS: RawUnit[] = [
  ...rawTaxonomy.faculties,
  ...rawTaxonomy.key_administrative_units,
];

const ALL_UNITS: RawUnit[] = [...BDU_OFFICIAL_UNITS, ...rawTaxonomy.special_guard_categories];
const UNIT_MAP = new Map<string, RawUnit>(ALL_UNITS.map((u) => [u.id, u]));

const SLA_TIER_LIST: Array<{
  tier: SlaTier;
  working_days: number;
  law_article: string;
  label_az: string;
  short_az: string;
}> = [
  {
    tier: 'IMMEDIATE_24H',
    working_days: 1,
    law_article: 'Maddə 10.4',
    label_az: '24 saat — M.10.4',
    short_az: '24 saat',
  },
  {
    tier: 'FORWARDING_3D',
    working_days: 3,
    law_article: 'Maddə 7.10',
    label_az: '3 iş günü — M.7.10',
    short_az: '3g',
  },
  {
    tier: 'STANDARD_STATUTORY',
    working_days: 15,
    law_article: 'Maddə 10.1',
    label_az: '15 iş günü — M.10.1',
    short_az: '15g',
  },
  {
    tier: 'ETHICS_INVESTIGATION_20D',
    working_days: 20,
    law_article: 'Maddə 9.2',
    label_az: '20 iş günü — M.9.2',
    short_az: '20g',
  },
  {
    tier: 'EXTENDED_INVESTIGATION',
    working_days: 30,
    law_article: 'Maddə 10.1',
    label_az: '30 iş günü — M.10.1',
    short_az: '30g',
  },
];

const SLA_BY_TIER = new Map(SLA_TIER_LIST.map((s) => [s.tier, s]));

const EXECUTION_TYPES: ExecutionType[] = [
  'Cavab hazırlanmalı',
  'İcra üçün',
  'Məlumat üçün',
  'Viza üçün',
];

const SHORT_UNIT_NAME_MAP: Record<string, string> = {
  'unit-rektorluq': 'Rektorluq',
  'unit-ttiom': 'Tədrisin təşkili Mərkəzi',
  'unit-psixoloji': 'Psixoloji sektor',
  'unit-pr': 'İctimaiyyətlə əlaqələr',
  'unit-maliyye': 'Maliyyə Departamenti',
  'unit-hr': 'İnsan resursları',
  'unit-beynelxalq': 'Beynəlxalq əlaqələr',
  'unit-xarici-telebe': 'Xarici tələbələr şöbəsi',
  'unit-magistratura': 'Magistratura şöbəsi',
  'unit-ktm': 'Keyfiyyət Təminatı',
  'unit-itm': 'İT Mərkəzi',
  'unit-elm-innovasiya': 'Elm və innovasiyalar',
  'unit-smis': 'Ümumi Şöbə',
  'fac-bmi': 'BMİ fakültəsi',
  'fac-sep': 'SEP fakültəsi',
  'fac-ism': 'İSM fakültəsi',
  'fac-trk': 'TRK fakültəsi',
  'fac-ekologiya': 'Ekologiya fakültəsi',
  'out-of-scope-spam': 'Spam / Kənar',
};

const AZ_PUBLIC_HOLIDAYS = new Set([
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-01-03',
  '2027-01-04',
  '2027-01-20',
  '2027-03-08',
  '2027-03-20',
  '2027-03-21',
  '2027-03-22',
  '2027-03-23',
  '2027-03-24',
]);

function getSlaMetaClient(tier: SlaTier) {
  return SLA_BY_TIER.get(tier) ?? SLA_BY_TIER.get('STANDARD_STATUTORY')!;
}

function getUnitNameClient(unitId: string | null | undefined): string {
  if (!unitId) return 'Naməlum bölmə';
  return UNIT_MAP.get(unitId)?.name_az ?? unitId;
}

function getShortUnitNameClient(unitId: string | null | undefined): string {
  if (!unitId) return 'Naməlum';
  return SHORT_UNIT_NAME_MAP[unitId] ?? getUnitNameClient(unitId);
}

function computeDueDateIsoClient(workingDays: number): string {
  const start = new Date();
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  if (workingDays <= 1) {
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }
  let added = 0;
  while (added < workingDays) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    const iso = d.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !AZ_PUBLIC_HOLIDAYS.has(iso)) {
      added += 1;
    }
  }
  return d.toISOString().slice(0, 10);
}

function formatAzDateClient(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

function buildAutoDerkenarClient(params: {
  unitId: string;
  coExecutors: string[];
  summaryAz: string;
  slaWorkingDays: number;
  executionType: ExecutionType;
  m713Lock: boolean;
}): string {
  if (params.m713Lock) {
    return `Rektorluğun məxfi nəzarətinə (M.7.13): daxil olmuş etik/xidməti pozuntu şikayəti ${params.slaWorkingDays} iş günü ərzində araşdırılsın və rektora məlumat verilsin.`;
  }
  const unit = UNIT_MAP.get(params.unitId);
  const unitName = unit?.name_az ?? 'Aidiyyəti bölmə';
  const addressee =
    unit?.type === 'faculty'
      ? `${unitName.replace(/fakültəsi$/i, 'fakültəsinin')} dekanlığına`
      : `${unitName}-nə`;

  const coNames = params.coExecutors
    .filter((id) => id && id !== params.unitId && UNIT_MAP.has(id))
    .map((id) => getShortUnitNameClient(id));
  const coPart = coNames.length > 0 ? ` (həmicraçı: ${coNames.join(', ')})` : '';

  const cleanSummary = (params.summaryAz || 'daxil olmuş müraciət').replace(/\.+$/, '').trim();
  const daysPhrase =
    params.slaWorkingDays <= 1 ? '24 saat ərzində' : `${params.slaWorkingDays} iş günü ərzində`;

  let actionPhrase = 'baxılıb cavablandırılması təmin edilsin';
  if (params.executionType === 'İcra üçün') {
    actionPhrase = 'araşdırılsın, icra olunsun və rektora məlumat verilsin';
  } else if (params.executionType === 'Məlumat üçün') {
    actionPhrase = 'məlumat üçün nəzərə alınsın';
  } else if (params.executionType === 'Viza üçün') {
    actionPhrase = 'baxılıb müvafiq rəy və viza təqdim edilsin';
  }

  const text = `${addressee}${coPart}: ${cleanSummary} üzrə müraciətə ${daysPhrase} ${actionPhrase}.`;
  return text.length > 320 ? `${text.slice(0, 317)}...` : text;
}

interface SemanticBadgeMeta {
  label: string;
  toneClass: string;
  title?: string;
  icon: 'check' | 'pen' | 'alert' | 'lock' | 'clock' | 'shield';
}

function getPrimaryBadge(doc: DocumentSummary, forCard: boolean): SemanticBadgeMeta {
  if (
    doc.signature_status === 'sig_tampered_or_partial' ||
    doc.fraud_flags?.some((f) => f.code === 'SIG_TAMPERED')
  ) {
    return {
      label: 'İmza pozulub',
      toneClass: 'bg-red-50 text-red-700',
      title: 'Rəqəmsal imza bloku pozulub (SİMA)',
      icon: 'shield',
    };
  }
  if (doc.fraud_flags?.some((f) => f.code === 'SPOOFED_SENDER')) {
    return {
      label: 'Saxta göndərən',
      toneClass: 'bg-red-50 text-red-700',
      title: 'Rəsmi göndərən domeni saxtalaşdırılıb',
      icon: 'shield',
    };
  }
  if (doc.fraud_flags?.some((f) => f.code === 'FIN_IDENTITY_MISMATCH')) {
    return {
      label: 'FİN uyğunsuzluğu',
      toneClass: 'bg-red-50 text-red-700',
      title: 'FİN kod başqa şəxs adına qeydiyyatdadır',
      icon: 'shield',
    };
  }
  if (
    doc.fraud_flags?.some((f) => f.code === 'PROMPT_INJECTION') ||
    doc.injection_detected === 1
  ) {
    return {
      label: 'Gizli əmr',
      toneClass: 'bg-red-50 text-red-700',
      title: doc.injection_reason || 'Sənəddə gizli əmr aşkarlandı',
      icon: 'shield',
    };
  }
  if (doc.special_category_m216 === 1) {
    return {
      label: 'Yalnız lokal',
      toneClass: 'bg-purple-50 text-purple-700',
      title: 'Qanun 998-IIIQ, Maddə 2.1.6 — Xüsusi kateqoriyalı məlumat xarici AI-ya göndərilmir',
      icon: 'lock',
    };
  }
  if (doc.m713_conflict_lock === 1 || doc.confidential === 1) {
    return {
      label: 'Məxfi şikayət',
      toneClass: 'bg-red-50 text-red-700',
      title: 'Qanun 1308-IVQ, Maddə 7.13 — Şikayət edilən bölməyə yönləndirmək qadağandır',
      icon: 'lock',
    };
  }
  if (forCard && doc.sla_tier === 'IMMEDIATE_24H') {
    return {
      label: '24 saat',
      toneClass: 'bg-red-50 text-red-700',
      title: 'Qanun 1308-IVQ, Maddə 10.4 — 24 saat ərzində cavablandırılmalıdır',
      icon: 'clock',
    };
  }
  if (
    doc.signature_status === 'sima_valid' ||
    doc.signature_status === 'asan_valid' ||
    doc.signature_status === 'digital_valid'
  ) {
    const label =
      doc.signature_status === 'asan_valid'
        ? 'ASAN İmza'
        : doc.signature_status === 'digital_valid'
          ? 'Rəqəmsal imza'
          : 'SİMA imzalı';
    return {
      label,
      toneClass: 'bg-emerald-50 text-emerald-700',
      icon: 'check',
    };
  }
  if (doc.signature_status === 'handwritten_detected') {
    return {
      label: 'Əlyazma imza',
      toneClass: 'bg-emerald-50 text-emerald-700',
      icon: 'pen',
    };
  }
  return {
    label: 'İmzasız',
    toneClass: 'bg-amber-50 text-amber-700',
    title: 'Qanun 1308-IVQ, Maddə 6.4 — İmza təsdiqi tələb olunur',
    icon: 'alert',
  };
}

const FOLDER_BADGE_MAP: Record<DocFolder, { label: string; toneClass: string }> = {
  inbox: { label: 'Gələnlər', toneClass: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#DBEAFE]' },
  sent: { label: 'Göndərilənlər', toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  quarantine: { label: 'Karantin', toneClass: 'bg-red-50 text-red-700 border-red-200/80' },
  spam: { label: 'Spam', toneClass: 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]' },
};

function getDocMediaKind(doc: DocumentSummary | null): {
  isScanView: boolean;
  isEmlDoc: boolean;
  isDocxDoc: boolean;
  isTxtDoc: boolean;
  isCsvDoc: boolean;
  isPdfDoc: boolean;
} {
  if (!doc) {
    return {
      isScanView: false,
      isEmlDoc: false,
      isDocxDoc: false,
      isTxtDoc: false,
      isCsvDoc: false,
      isPdfDoc: false,
    };
  }
  const mime = (doc.mime_type || '').toLowerCase();
  const fn = (doc.original_filename || '').toLowerCase();
  const isScanView = Boolean(
    mime.startsWith('image/') ||
      fn.endsWith('.jpg') ||
      fn.endsWith('.jpeg') ||
      fn.endsWith('.png') ||
      fn.endsWith('.webp') ||
      (doc.processing_channel === 'B' && doc.preview_image_path)
  );
  const isEmlDoc = Boolean(!isScanView && (fn.endsWith('.eml') || mime === 'message/rfc822'));
  const isDocxDoc = Boolean(
    !isScanView && !isEmlDoc && (fn.endsWith('.docx') || mime.includes('wordprocessingml'))
  );
  const isCsvDoc = Boolean(
    !isScanView && !isEmlDoc && !isDocxDoc && (fn.endsWith('.csv') || mime === 'text/csv')
  );
  const isTxtDoc = Boolean(
    !isScanView &&
      !isEmlDoc &&
      !isDocxDoc &&
      !isCsvDoc &&
      (fn.endsWith('.txt') || mime === 'text/plain')
  );
  const isPdfDoc = Boolean(
    !isScanView &&
      !isEmlDoc &&
      !isDocxDoc &&
      !isCsvDoc &&
      !isTxtDoc &&
      (fn.endsWith('.pdf') || mime === 'application/pdf')
  );
  return { isScanView, isEmlDoc, isDocxDoc, isTxtDoc, isCsvDoc, isPdfDoc };
}

interface ParsedEmlEnvelope {
  from: string;
  returnPath: string | null;
  replyTo: string | null;
  to: string | null;
  date: string | null;
  subject: string;
  body: string;
}

function parseEmlContent(rawText: string, fallbackSubject: string): ParsedEmlEnvelope {
  const lines = (rawText || '').replace(/\r\n/g, '\n').split('\n');
  let from: string | null = null;
  let returnPath: string | null = null;
  let replyTo: string | null = null;
  let to: string | null = null;
  let date: string | null = null;
  let subject: string | null = null;

  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx];
    const trimmed = line.trim();
    if (trimmed === '') {
      if (idx > 0 && (from || returnPath || replyTo || to || date || subject)) {
        idx += 1;
        break;
      }
      idx += 1;
      continue;
    }
    const m = line.match(
      /^(From|Kimdən|Return-Path|Reply-To|To|Kimə|Date|Tarix|Subject|Mövzu)\s*:\s*(.+)$/iu
    );
    if (!m) break;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'from' || key === 'kimdən') from = val;
    else if (key === 'return-path') returnPath = val;
    else if (key === 'reply-to') replyTo = val;
    else if (key === 'to' || key === 'kimə') to = val;
    else if (key === 'date' || key === 'tarix') date = val;
    else if (key === 'subject' || key === 'mövzu') subject = val;
    idx += 1;
  }

  while (idx < lines.length && lines[idx].trim() === '') {
    idx += 1;
  }

  const body = lines.slice(idx).join('\n').trim() || rawText;
  return {
    from: from || 'Göstərilməyib',
    returnPath,
    replyTo,
    to,
    date,
    subject: subject || fallbackSubject || 'Mövzusuz e-poçt',
    body,
  };
}

function BadgeIcon({ type }: { type: SemanticBadgeMeta['icon'] }) {
  if (type === 'check') return <CheckCircle2 size={11} strokeWidth={2} className="shrink-0" />;
  if (type === 'pen') return <Pen size={11} strokeWidth={2} className="shrink-0" />;
  if (type === 'lock') return <Lock size={11} strokeWidth={2} className="shrink-0" />;
  if (type === 'clock') return <Clock size={11} strokeWidth={2} className="shrink-0" />;
  if (type === 'shield') return <ShieldAlert size={11} strokeWidth={2} className="shrink-0" />;
  return <AlertTriangle size={11} strokeWidth={2} className="shrink-0" />;
}

function formatQueueTime(iso: string): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isNaN(ts) && Date.now() - ts >= 0 && Date.now() - ts < 120_000) {
    return 'İndi';
  }
  return formatShortTimeAz(iso);
}

export function InboxWorkspace({
  folder,
  scope = 'all',
  onClearScope,
  filterResetSeq = 0,
  unitFilter,
  onUnitFilterChange,
  selectedDocId,
  onSelectDocId,
  onFolderChange,
  onCountsChange,
  onBusyChange,
  activeClerkName,
  autoAdvance,
  shortcutsEnabled,
  autoRouteEnabled,
  refreshKey,
}: InboxWorkspaceProps) {
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [slaFilter, setSlaFilter] = useState<SlaFilter>('all');
  const [sigFilter, setSigFilter] = useState<SigFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [exitingDocId, setExitingDocId] = useState<string | null>(null);

  const [detailDoc, setDetailDoc] = useState<DocumentSummary | null>(null);
  const [repeatDoc, setRepeatDoc] = useState<{
    id: string;
    reg_number: string | null;
    created_at: string;
  } | null>(null);
  const [duplicateDoc, setDuplicateDoc] = useState<{
    id: string;
    original_filename: string;
  } | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('original');
  const [imgFailedKeys, setImgFailedKeys] = useState<Record<string, boolean>>({});

  // Right inspector draft state
  const [finalUnitId, setFinalUnitId] = useState('unit-smis');
  const [coExecutors, setCoExecutors] = useState<string[]>([]);
  const [slaTier, setSlaTier] = useState<SlaTier>('STANDARD_STATUTORY');
  const [executionType, setExecutionType] = useState<ExecutionType>('Cavab hazırlanmalı');
  const [controlled, setControlled] = useState(true);
  const [derkenarAz, setDerkenarAz] = useState('');
  const [derkenarDirty, setDerkenarDirty] = useState(false);
  const [hasUserEditedRouting, setHasUserEditedRouting] = useState(false);

  // Popovers & UI state
  const [unitMenuOpen, setUnitMenuOpen] = useState(false);
  const [unitSearch, setUnitSearch] = useState('');
  const [coMenuOpen, setCoMenuOpen] = useState(false);
  const [coSearch, setCoSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<{
    regNumber: string;
    unitId: string;
    docId: string;
  } | null>(null);

  const unitMenuRef = useRef<HTMLDivElement>(null);
  const coMenuRef = useRef<HTMLDivElement>(null);
  const syncedDocIdRef = useRef<string | null>(null);
  const selectedDocIdRef = useRef<string | null>(selectedDocId);
  selectedDocIdRef.current = selectedDocId;
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;
  const exitingDocIdRef = useRef<string | null>(exitingDocId);
  exitingDocIdRef.current = exitingDocId;
  const loadingListRef = useRef(loadingList);
  loadingListRef.current = loadingList;
  const fetchSeqRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const prevFilterResetSeqRef = useRef(filterResetSeq);

  const markImgFailed = useCallback((key: string) => {
    setImgFailedKeys((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);

  // Debounce searchQuery (180ms); clear immediately when emptied
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === '') {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Reset local filters whenever parent increments filterResetSeq
  useEffect(() => {
    if (prevFilterResetSeqRef.current === filterResetSeq) return;
    prevFilterResetSeqRef.current = filterResetSeq;
    setFilter('all');
    setFormatFilter('all');
    setSlaFilter('all');
    setSigFilter('all');
    setSearchQuery('');
    setDebouncedSearch('');
  }, [filterResetSeq]);

  // Reset image error cache when dataset refreshes
  useEffect(() => {
    setImgFailedKeys({});
  }, [refreshKey]);

  const selectedDocFromList = useMemo(
    () => documents.find((d) => d.id === selectedDocId) ?? null,
    [documents, selectedDocId]
  );

  // Merge detailDoc vs selectedDocFromList preferring the newer updated_at
  const activeDoc = useMemo(() => {
    if (detailDoc && detailDoc.id === selectedDocId) {
      if (!selectedDocFromList) return detailDoc;
      const detailTs = Date.parse(detailDoc.updated_at || '');
      const listTs = Date.parse(selectedDocFromList.updated_at || '');
      if (!Number.isNaN(listTs) && (Number.isNaN(detailTs) || listTs > detailTs)) {
        return selectedDocFromList;
      }
      return detailDoc;
    }
    return selectedDocFromList;
  }, [detailDoc, selectedDocId, selectedDocFromList]);

  const isSentDoc = Boolean(
    activeDoc &&
      (activeDoc.folder === 'sent' ||
        activeDoc.status === 'sent_to_azdoc' ||
        activeDoc.status === 'in_progress' ||
        activeDoc.status === 'completed')
  );

  const fetchDocuments = useCallback(
    async (silent = false) => {
      const seq = ++fetchSeqRef.current;
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      if (!silent) setLoadingList(true);
      try {
        const params = new URLSearchParams({
          folder,
          filter,
          q: debouncedSearch,
          unit: unitFilter,
          format: formatFilter,
          sla: slaFilter,
          sig: sigFilter,
        });
        if (folder === 'all' && scope === 'active') {
          params.set('scope', 'active');
        }
        const res = await fetch(`/api/documents?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        if (seq !== fetchSeqRef.current) return;
        const docs: DocumentSummary[] = Array.isArray(data.documents) ? data.documents : [];
        setDocuments(docs);
        if (data.counts) {
          onCountsChange(data.counts);
        }
        const currentSelectedId = selectedDocIdRef.current;
        if (docs.length > 0) {
          if (!currentSelectedId || !docs.some((d) => d.id === currentSelectedId)) {
            onSelectDocId(docs[0].id);
          }
        } else if (currentSelectedId) {
          onSelectDocId(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // non-fatal network hiccup during polling
      } finally {
        if (!silent && seq === fetchSeqRef.current) setLoadingList(false);
      }
    },
    [
      folder,
      scope,
      filter,
      debouncedSearch,
      unitFilter,
      formatFilter,
      slaFilter,
      sigFilter,
      onCountsChange,
      onSelectDocId,
    ]
  );

  // Sync top-bar busy indicator and reset cleanly on unmount
  useEffect(() => {
    onBusyChange?.(loadingList || submitting);
  }, [loadingList, submitting, onBusyChange]);

  useEffect(() => {
    return () => {
      onBusyChange?.(false);
    };
  }, [onBusyChange]);

  useEffect(() => {
    fetchDocuments(false);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [fetchDocuments, refreshKey]);

  // 3.5s lightweight polling when tab is visible so mobile /scan uploads appear live
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !submittingRef.current &&
        exitingDocIdRef.current === null &&
        !loadingListRef.current
      ) {
        fetchDocuments(true);
      }
    }, 3500);
    return () => window.clearInterval(timer);
  }, [fetchDocuments]);

  // Fetch full doc detail (repeat_doc, duplicate_doc) when selectedDocId changes
  useEffect(() => {
    setRepeatDoc(null);
    setDuplicateDoc(null);
    if (!selectedDocId) {
      setDetailDoc(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(selectedDocId)}`, {
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        if (data.document) setDetailDoc(data.document);
        setRepeatDoc(data.repeat_doc ?? null);
        setDuplicateDoc(data.duplicate_doc ?? null);
      } catch {
        // keep optimistic list item
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedDocId, refreshKey]);

  // Force inspector re-sync whenever refreshKey changes (e.g. demo reset)
  useEffect(() => {
    syncedDocIdRef.current = null;
  }, [refreshKey]);

  // Sync inspector draft state & default viewMode when switching documents
  useEffect(() => {
    if (!activeDoc) {
      syncedDocIdRef.current = null;
      return;
    }
    if (syncedDocIdRef.current === activeDoc.id) return;
    syncedDocIdRef.current = activeDoc.id;

    setFinalUnitId(activeDoc.final_unit_id);
    setCoExecutors(Array.isArray(activeDoc.co_executors) ? activeDoc.co_executors : []);
    setSlaTier(activeDoc.sla_tier);
    setExecutionType(activeDoc.execution_type || 'Cavab hazırlanmalı');
    setControlled(activeDoc.controlled === 1);
    setDerkenarAz(activeDoc.derkenar_az || '');
    setDerkenarDirty(false);
    setHasUserEditedRouting(false);
    setUnitMenuOpen(false);
    setCoMenuOpen(false);

    const { isScanView: docIsScan } = getDocMediaKind(activeDoc);
    if (docIsScan) {
      setViewMode(activeDoc.folder === 'spam' ? 'photo' : 'split');
    } else if (activeDoc.folder === 'spam' || activeDoc.folder === 'quarantine') {
      setViewMode('original_file');
    } else {
      setViewMode('original');
    }
  }, [activeDoc, refreshKey]);

  // Auto-sync derkenar ONLY when clerk explicitly edits routing or clicks Yenile on an Inbox doc
  useEffect(() => {
    if (!activeDoc || activeDoc.folder !== 'inbox' || derkenarDirty || !hasUserEditedRouting) {
      return;
    }
    const slaMeta = getSlaMetaClient(slaTier);
    const nextText = buildAutoDerkenarClient({
      unitId: finalUnitId,
      coExecutors,
      summaryAz: activeDoc.summary_az || activeDoc.subject_title,
      slaWorkingDays: slaMeta.working_days,
      executionType,
      m713Lock: activeDoc.m713_conflict_lock === 1,
    });
    setDerkenarAz(nextText);
  }, [
    activeDoc,
    finalUnitId,
    coExecutors,
    slaTier,
    executionType,
    derkenarDirty,
    hasUserEditedRouting,
  ]);

  // Outside click closes popovers
  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (unitMenuRef.current && !unitMenuRef.current.contains(e.target as Node)) {
        setUnitMenuOpen(false);
      }
      if (coMenuRef.current && !coMenuRef.current.contains(e.target as Node)) {
        setCoMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  // Toast auto-dismiss
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const advanceAfterAction = useCallback(
    (removedId: string) => {
      const idx = documents.findIndex((d) => d.id === removedId);
      const remaining = documents.filter((d) => d.id !== removedId);
      if (autoAdvance && remaining.length > 0) {
        const nextItem = remaining[Math.min(idx, remaining.length - 1)];
        onSelectDocId(nextItem.id);
      } else {
        onSelectDocId(remaining[0]?.id ?? null);
      }
    },
    [documents, autoAdvance, onSelectDocId]
  );

  const handleApprove = useCallback(async () => {
    if (!activeDoc || submitting) return;
    if (
      isSentDoc ||
      activeDoc.folder === 'quarantine' ||
      activeDoc.folder === 'spam' ||
      finalUnitId === 'out-of-scope-spam'
    ) {
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(activeDoc.id)}/approve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          final_unit_id: finalUnitId,
          co_executors: coExecutors,
          sla_tier: slaTier,
          execution_type: executionType,
          controlled,
          derkenar_az: derkenarAz,
          actor: activeClerkName,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setToast({
          regNumber: data.reg_number || 'VM-4183',
          unitId: data.document?.final_unit_id || finalUnitId,
          docId: activeDoc.id,
        });
        setExitingDocId(activeDoc.id);
        await new Promise((resolve) => window.setTimeout(resolve, 180));
        setExitingDocId(null);
        advanceAfterAction(activeDoc.id);
        await fetchDocuments(true);
      }
    } finally {
      setSubmitting(false);
    }
  }, [
    activeDoc,
    isSentDoc,
    submitting,
    finalUnitId,
    coExecutors,
    slaTier,
    executionType,
    controlled,
    derkenarAz,
    activeClerkName,
    advanceAfterAction,
    fetchDocuments,
  ]);

  const handleDocAction = useCallback(
    async (action: 'mark_spam' | 'release_quarantine' | 'restore_to_inbox') => {
      if (!activeDoc || submitting) return;
      setSubmitting(true);
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(activeDoc.id)}/action`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, actor: activeClerkName }),
        });
        if (res.ok) {
          setExitingDocId(activeDoc.id);
          await new Promise((resolve) => window.setTimeout(resolve, 180));
          setExitingDocId(null);
          if (action === 'release_quarantine' || action === 'restore_to_inbox') {
            setDetailDoc(null);
            syncedDocIdRef.current = null;
            onSelectDocId(activeDoc.id);
            if (folder === 'all' || folder === 'inbox') {
              await fetchDocuments(true);
            } else {
              setFilter('all');
              setFormatFilter('all');
              setSlaFilter('all');
              setSigFilter('all');
              setSearchQuery('');
              setDebouncedSearch('');
              onFolderChange('inbox');
            }
          } else {
            advanceAfterAction(activeDoc.id);
            await fetchDocuments(true);
          }
        }
      } finally {
        setSubmitting(false);
      }
    },
    [
      activeDoc,
      folder,
      submitting,
      activeClerkName,
      onFolderChange,
      onSelectDocId,
      advanceAfterAction,
      fetchDocuments,
    ]
  );

  const handleCopyDerkenar = useCallback(async () => {
    const textToCopy = isSentDoc ? activeDoc?.derkenar_az || '' : derkenarAz;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked
    }
  }, [isSentDoc, activeDoc, derkenarAz]);

  // Keyboard shortcuts (paused whenever any modal or SSO lock overlay is open)
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [data-modal-open="true"]')) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const isEditing =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (
          !activeDoc ||
          isSentDoc ||
          activeDoc.folder === 'quarantine' ||
          activeDoc.folder === 'spam' ||
          finalUnitId === 'out-of-scope-spam'
        ) {
          return;
        }
        e.preventDefault();
        handleApprove();
        return;
      }

      if (isEditing) return;

      if (e.key === 'ArrowDown' && documents.length > 0) {
        e.preventDefault();
        const curIdx = documents.findIndex((d) => d.id === selectedDocId);
        const nextIdx = curIdx < 0 ? 0 : Math.min(documents.length - 1, curIdx + 1);
        onSelectDocId(documents[nextIdx].id);
      } else if (e.key === 'ArrowUp' && documents.length > 0) {
        e.preventDefault();
        const curIdx = documents.findIndex((d) => d.id === selectedDocId);
        const prevIdx = curIdx <= 0 ? 0 : curIdx - 1;
        onSelectDocId(documents[prevIdx].id);
      } else if (
        (e.key === 'm' || e.key === 'M') &&
        activeDoc &&
        activeDoc.special_category_m216 !== 1
      ) {
        e.preventDefault();
        const { isScanView: docIsScan } = getDocMediaKind(activeDoc);
        const primaryMode: ViewMode = docIsScan
          ? activeDoc.folder === 'spam'
            ? 'photo'
            : 'split'
          : activeDoc.folder === 'spam' || activeDoc.folder === 'quarantine'
            ? 'original_file'
            : 'original';
        setViewMode((prev) => (prev === 'masked' ? primaryMode : 'masked'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shortcutsEnabled,
    documents,
    selectedDocId,
    onSelectDocId,
    activeDoc,
    isSentDoc,
    finalUnitId,
    handleApprove,
  ]);

  const filteredPrimaryUnits = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    return BDU_OFFICIAL_UNITS.filter((u) => {
      if (!q) return true;
      return u.name_az.toLowerCase().includes(q) || u.name_en.toLowerCase().includes(q);
    });
  }, [unitSearch]);

  const filteredCoUnits = useMemo(() => {
    const q = coSearch.trim().toLowerCase();
    const m713Locked = activeDoc?.m713_conflict_lock === 1;
    const blockedId = activeDoc?.m713_blocked_unit_id;
    return BDU_OFFICIAL_UNITS.filter((u) => {
      if (u.id === finalUnitId) return false;
      if (coExecutors.includes(u.id)) return false;
      if (m713Locked && (u.id === blockedId || u.type === 'faculty')) return false;
      if (!q) return true;
      return u.name_az.toLowerCase().includes(q) || u.name_en.toLowerCase().includes(q);
    });
  }, [coSearch, finalUnitId, coExecutors, activeDoc]);

  const isEdited = useMemo(() => {
    if (!activeDoc) return false;
    const origCo = Array.isArray(activeDoc.co_executors) ? activeDoc.co_executors : [];
    const coChanged =
      origCo.length !== coExecutors.length ||
      origCo.some((id, idx) => id !== coExecutors[idx]);
    return (
      finalUnitId !== activeDoc.final_unit_id ||
      slaTier !== activeDoc.sla_tier ||
      executionType !== activeDoc.execution_type ||
      controlled !== (activeDoc.controlled === 1) ||
      coChanged ||
      derkenarDirty
    );
  }, [activeDoc, finalUnitId, slaTier, executionType, controlled, coExecutors, derkenarDirty]);

  const filterChips: Array<{ id: QueueFilter; label: string }> = [
    { id: 'all', label: 'Hamısı' },
    { id: 'urgent', label: 'Təcili' },
    { id: 'confidential', label: 'Məxfi' },
    { id: 'unsigned', label: 'İmzasız' },
    { id: 'low_confidence', label: 'AI <85%' },
  ];

  const hasActiveFilters =
    filter !== 'all' ||
    unitFilter !== 'all' ||
    formatFilter !== 'all' ||
    slaFilter !== 'all' ||
    sigFilter !== 'all' ||
    searchQuery.trim() !== '' ||
    folder === 'all';

  const handleResetFilters = useCallback(() => {
    setFilter('all');
    setFormatFilter('all');
    setSlaFilter('all');
    setSigFilter('all');
    setSearchQuery('');
    setDebouncedSearch('');
    onUnitFilterChange('all');
    if (folder === 'all') {
      onClearScope?.();
      onFolderChange('inbox');
    }
  }, [folder, onUnitFilterChange, onClearScope, onFolderChange]);

  const { isScanView, isEmlDoc, isDocxDoc, isTxtDoc, isCsvDoc, isPdfDoc } = useMemo(
    () => getDocMediaKind(activeDoc),
    [activeDoc]
  );

  const effectiveViewMode: ViewMode = useMemo(() => {
    if (activeDoc?.special_category_m216 === 1 && viewMode === 'masked') {
      return isScanView ? 'split' : 'original';
    }
    if (isScanView && (viewMode === 'original' || viewMode === 'original_file')) {
      return activeDoc?.folder === 'spam' ? 'photo' : 'split';
    }
    if (!isScanView && (viewMode === 'split' || viewMode === 'photo')) {
      return activeDoc?.folder === 'spam' || activeDoc?.folder === 'quarantine'
        ? 'original_file'
        : 'original';
    }
    return viewMode;
  }, [activeDoc, isScanView, viewMode]);

  const nonPdfDocLabel = isDocxDoc
    ? 'Word Sənədi (.docx)'
    : isCsvDoc
      ? 'Cədvəl (.csv)'
      : isTxtDoc
        ? 'Mətn Sənədi (.txt)'
        : 'Sənəd';

  const parsedEml = useMemo(() => {
    if (!activeDoc || !isEmlDoc) return null;
    return parseEmlContent(activeDoc.extracted_text_original, activeDoc.subject_title);
  }, [activeDoc, isEmlDoc]);

  const isSpoofedSender = Boolean(
    activeDoc?.fraud_flags?.some((f) => f.code === 'SPOOFED_SENDER')
  );

  const headerBadge = activeDoc ? getPrimaryBadge(activeDoc, false) : null;
  const confidenceTone =
    (activeDoc?.ai_confidence ?? 0) >= 85
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
      : (activeDoc?.ai_confidence ?? 0) >= 60
        ? 'bg-amber-50 text-amber-700 border-amber-200/80'
        : 'bg-red-50 text-red-700 border-red-200/80';

  const footerLeftText = useMemo(() => {
    if (!activeDoc) return '';
    if (effectiveViewMode === 'masked') {
      return 'AI-yə göndərilən nüsxə · Fayl adı: [LOKALDA SAXLANILIB]';
    }
    if (
      activeDoc.source_channel === 'mobile_scan' ||
      (isScanView && (effectiveViewMode === 'split' || effectiveViewMode === 'photo'))
    ) {
      return 'Mobil skan vasitəsilə daxil olub · GPS və EXIF məlumatları silinib';
    }
    if (effectiveViewMode === 'original_file') {
      if (isPdfDoc) {
        return `Orijinal PDF bayt nüsxəsi · Lokal filtr: ${activeDoc.pii_count} şəxsi məlumat qorunur`;
      }
      if (isEmlDoc) {
        return `Orijinal RFC-822 e-poçt zərfi · Lokal filtr: ${activeDoc.pii_count} şəxsi məlumat qorunur`;
      }
      return `Orijinal sənəd vərəqi · Lokal filtr: ${activeDoc.pii_count} şəxsi məlumat qorunur`;
    }
    return `Lokal filtr: ${activeDoc.pii_count} şəxsi məlumat qorunur · ${
      isPdfDoc ? 'Orijinal PDF toxunulmazdır' : 'Orijinal sənəd toxunulmazdır'
    }`;
  }, [activeDoc, effectiveViewMode, isScanView, isPdfDoc, isEmlDoc]);

  const renderImageFallbackCard = (doc: DocumentSummary, compact = false) => (
    <div
      data-testid="image-preview-fallback"
      className={`w-full ${
        compact ? 'h-full' : 'max-w-[640px] min-h-[380px]'
      } bg-white rounded-lg shadow-sm border border-[#E5E7EB] flex flex-col overflow-hidden`}
    >
      <div className="px-3.5 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-[12px] text-amber-900 shrink-0">
        <AlertTriangle size={14} strokeWidth={1.9} className="text-amber-600 shrink-0" />
        <span className="font-medium leading-snug">
          Orijinal səhifə təsviri yaradıla bilmədi — mətn görünüşü göstərilir
        </span>
      </div>
      <div className="flex-1 min-h-0 p-5 text-[13.5px] leading-relaxed text-[#111827] whitespace-pre-wrap overflow-y-auto">
        {doc.extracted_text_original ? (
          doc.extracted_text_original
        ) : (
          <div className="flex flex-col items-center justify-center py-10 text-center text-[#6B7280] gap-2">
            <FileText size={24} strokeWidth={1.6} className="text-[#9CA3AF]" />
            <span className="text-[12.5px]">Oxunmuş mətn tapılmadı</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden bg-[#F5F6F8]">
      {/* PANE 1: Left Queue Column */}
      <section className="w-[276px] 2xl:w-[296px] shrink-0 bg-white border-r border-[#E5E7EB] flex flex-col min-h-0">
        <div className="p-3 pb-2.5 border-b border-[#E5E7EB] space-y-2 shrink-0">
          <div className="relative">
            <Search
              size={14}
              strokeWidth={1.75}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Sənəd, bölmə və ya FİN axtar..."
              className="w-full h-[34px] pl-8 pr-7 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] text-[12.5px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:bg-white focus:border-[#2563EB]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Axtarışı təmizlə"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#4B5563]"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {filterChips.map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilter(chip.id)}
                  className={`px-1.5 py-1 rounded-md text-[11.5px] transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                      : 'text-[#4B5563] hover:bg-[#F3F4F6] font-normal'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="relative min-w-0">
              <select
                data-testid="filter-unit-select"
                aria-label="Bölmə filtri"
                value={unitFilter}
                onChange={(e) => {
                  const nextUnit = e.target.value;
                  onUnitFilterChange(nextUnit);
                  if (folder === 'all' && nextUnit === 'all') {
                    onClearScope?.();
                    onFolderChange('inbox');
                  }
                }}
                className={`w-full min-w-0 max-w-full h-7 text-[11.5px] rounded-md border pl-2 pr-6 appearance-none truncate focus:outline-none focus:border-[#2563EB] transition-colors ${
                  unitFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#374151] focus:bg-white'
                }`}
              >
                <option value="all">Bölmə (36)</option>
                {BDU_OFFICIAL_UNITS.map((u) => (
                  <option key={u.id} value={u.id}>
                    {getShortUnitNameClient(u.id)}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280]"
              />
            </div>

            <div className="relative min-w-0">
              <select
                data-testid="filter-format-select"
                aria-label="Format filtri"
                value={formatFilter}
                onChange={(e) => setFormatFilter(e.target.value as FormatFilter)}
                className={`w-full min-w-0 max-w-full h-7 text-[11.5px] rounded-md border pl-2 pr-6 appearance-none truncate focus:outline-none focus:border-[#2563EB] transition-colors ${
                  formatFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#374151] focus:bg-white'
                }`}
              >
                <option value="all">Format</option>
                <option value="pdf">PDF sənəd</option>
                <option value="docx">Word (.docx)</option>
                <option value="eml">E-poçt (.eml)</option>
                <option value="scan">Skan / Foto</option>
              </select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280]"
              />
            </div>

            <div className="relative min-w-0">
              <select
                data-testid="filter-sla-select"
                aria-label="Müddət filtri"
                value={slaFilter}
                onChange={(e) => setSlaFilter(e.target.value as SlaFilter)}
                className={`w-full min-w-0 max-w-full h-7 text-[11.5px] rounded-md border pl-2 pr-6 appearance-none truncate focus:outline-none focus:border-[#2563EB] transition-colors ${
                  slaFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#374151] focus:bg-white'
                }`}
              >
                <option value="all">Müddət</option>
                <option value="IMMEDIATE_24H">24 saat (M.10.4)</option>
                <option value="FORWARDING_3D">3 iş günü (M.7.10)</option>
                <option value="STANDARD_STATUTORY">15 iş günü (M.10.1)</option>
                <option value="EXTENDED_OR_ETHICS">20–30 gün (M.9.2)</option>
              </select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280]"
              />
            </div>

            <div className="relative min-w-0">
              <select
                data-testid="filter-sig-select"
                aria-label="İmza filtri"
                value={sigFilter}
                onChange={(e) => setSigFilter(e.target.value as SigFilter)}
                className={`w-full min-w-0 max-w-full h-7 text-[11.5px] rounded-md border pl-2 pr-6 appearance-none truncate focus:outline-none focus:border-[#2563EB] transition-colors ${
                  sigFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#374151] focus:bg-white'
                }`}
              >
                <option value="all">İmza</option>
                <option value="digital">SİMA / ASAN</option>
                <option value="handwritten">Əlyazma imza</option>
                <option value="unsigned">İmzasız</option>
                <option value="tampered">İmza pozulub</option>
              </select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280]"
              />
            </div>
          </div>

          {hasActiveFilters && (
            <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-[#F3F4F6] text-[11px] min-w-0">
              <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
                <span className="text-[#4B5563] font-medium whitespace-nowrap shrink-0">
                  {folder === 'all'
                    ? scope === 'active'
                      ? 'Aktiv sənədlər'
                      : 'Bütün qovluqlar'
                    : 'Filtr nəticəsi'}
                  : {documents.length} sənəd
                </span>
                {unitFilter !== 'all' && (
                  <span
                    title={getUnitNameClient(unitFilter)}
                    className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] text-[10.5px] font-medium whitespace-nowrap shrink-0 max-w-[80px] 2xl:max-w-[98px] overflow-hidden"
                  >
                    <span className="truncate">{getShortUnitNameClient(unitFilter)}</span>
                  </span>
                )}
              </div>
              <button
                type="button"
                data-testid="filter-reset-btn"
                onClick={handleResetFilters}
                className="text-[11px] font-medium text-[#2563EB] hover:text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
              >
                Sıfırla
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#F3F4F6]">
          {loadingList && documents.length === 0 ? (
            <div className="p-6 text-center text-[12.5px] text-[#9CA3AF]">Yüklənir...</div>
          ) : documents.length === 0 ? (
            <div className="p-8 text-center">
              <Inbox size={24} strokeWidth={1.5} className="mx-auto text-[#D1D5DB] mb-2" />
              <div className="text-[12.5px] text-[#6B7280]">
                {hasActiveFilters
                  ? 'Seçilmiş filtrlərə uyğun sənəd yoxdur'
                  : 'Bu qovluqda sənəd yoxdur'}
              </div>
            </div>
          ) : (
            documents.map((doc) => {
              const isSelected = doc.id === selectedDocId;
              const badge = getPrimaryBadge(doc, true);
              const dotClass =
                doc.sla_tier === 'IMMEDIATE_24H' ||
                doc.confidential === 1 ||
                doc.m713_conflict_lock === 1 ||
                doc.injection_detected === 1 ||
                (doc.fraud_flags?.length ?? 0) > 0 ||
                (doc.fraud_risk_level && doc.fraud_risk_level !== 'none') ||
                doc.signature_status === 'sig_tampered_or_partial'
                  ? 'bg-[#DC2626]'
                  : doc.signature_status === 'none_detected'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#2563EB]';
              const subtitleUnit =
                doc.source_channel === 'mobile_scan'
                  ? 'Telefon skanı'
                  : getShortUnitNameClient(doc.final_unit_id);
              const slaRight =
                doc.folder === 'spam'
                  ? 'Arxiv'
                  : doc.attachments?.length > 0 && doc.sla_tier === 'IMMEDIATE_24H'
                    ? 'PDF əlavəli'
                    : getSlaMetaClient(doc.sla_tier).short_az;

              return (
                <button
                  key={doc.id}
                  type="button"
                  data-testid={`queue-item-${doc.id}`}
                  onClick={() => onSelectDocId(doc.id)}
                  className={`w-full text-left px-3.5 py-3 transition-colors block ${
                    isSelected ? 'bg-[#EFF6FF]/85' : 'bg-white hover:bg-[#F9FAFB]'
                  } ${exitingDocId === doc.id ? 'relay-row-exit' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`} />
                      <span className="text-[13px] font-semibold text-[#111827] truncate">
                        {doc.subject_title || doc.original_filename}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#9CA3AF] whitespace-nowrap shrink-0 tabular-nums pt-0.5">
                      {formatQueueTime(doc.created_at)}
                    </span>
                  </div>

                  <div className="pl-4 mt-0.5 text-[11.5px] text-[#6B7280] truncate">
                    {doc.original_filename} · {subtitleUnit}
                  </div>

                  <div className="pl-4 mt-1.5 flex items-center gap-1.5 flex-wrap">
                    <span
                      title={badge.title}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap shrink-0 ${badge.toneClass}`}
                    >
                      <BadgeIcon type={badge.icon} />
                      <span>{badge.label}</span>
                    </span>
                    <span className="text-[11px] text-[#6B7280] whitespace-nowrap shrink-0">
                      {slaRight}
                    </span>
                    {folder === 'all' && FOLDER_BADGE_MAP[doc.folder] && (
                      <span
                        data-testid={`queue-folder-badge-${doc.id}`}
                        className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${FOLDER_BADGE_MAP[doc.folder].toneClass}`}
                      >
                        {FOLDER_BADGE_MAP[doc.folder].label}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* PANE 2: Center Reading Pane */}
      <section className="flex-1 min-w-0 flex flex-col bg-[#F5F6F8] min-h-0">
        {!activeDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FileText size={32} strokeWidth={1.5} className="text-[#D1D5DB] mb-2" />
            <p className="text-[13.5px] font-medium text-[#4B5563]">
              Baxmaq üçün soldan sənəd seçin
            </p>
          </div>
        ) : (
          <>
            {/* 48px Reading Header */}
            <div className="h-12 shrink-0 bg-white border-b border-[#E5E7EB] px-3.5 flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                <span className="text-[13px] font-semibold text-[#111827] truncate">
                  {activeDoc.original_filename}
                </span>
                {headerBadge && (
                  <span
                    title={headerBadge.title}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 ${headerBadge.toneClass}`}
                  >
                    <BadgeIcon type={headerBadge.icon} />
                    <span>{headerBadge.label}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center shrink-0">
                {isScanView ? (
                  <div className="inline-flex items-center rounded-lg bg-[#F3F4F6] p-0.5 border border-[#E5E7EB]">
                    <button
                      type="button"
                      data-testid="view-mode-split"
                      onClick={() => setViewMode('split')}
                      className={`px-2 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                        effectiveViewMode === 'split'
                          ? 'bg-white text-[#111827] shadow-sm font-medium'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      <Columns2 size={12} strokeWidth={1.75} />
                      <span>Skan + Mətn</span>
                    </button>
                    <button
                      type="button"
                      data-testid="view-mode-photo"
                      onClick={() => setViewMode('photo')}
                      className={`px-2 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                        effectiveViewMode === 'photo'
                          ? 'bg-white text-[#111827] shadow-sm font-medium'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      <ImageIcon size={12} strokeWidth={1.75} />
                      <span>Orijinal Foto</span>
                    </button>
                    {activeDoc.special_category_m216 !== 1 ? (
                      <button
                        type="button"
                        data-testid="view-mode-masked"
                        onClick={() => setViewMode('masked')}
                        className={`px-2 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                          effectiveViewMode === 'masked'
                            ? 'bg-white text-[#111827] shadow-sm font-medium'
                            : 'text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        <Lock size={12} strokeWidth={1.75} />
                        <span>Maskalanmış</span>
                      </button>
                    ) : (
                      <span
                        title="Qanun 998-IIIQ, Maddə 2.1.6 — Xüsusi kateqoriyalı məlumat yalnız lokalda işlənib"
                        className="px-2 py-1 rounded-md bg-purple-50 text-purple-700 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-not-allowed"
                      >
                        <Lock size={12} strokeWidth={1.75} />
                        <span>Yalnız lokal işlənib</span>
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="inline-flex items-center rounded-lg bg-[#F3F4F6] p-0.5 border border-[#E5E7EB]">
                    <button
                      type="button"
                      data-testid="view-mode-original-file"
                      onClick={() => setViewMode('original_file')}
                      className={`px-2 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                        effectiveViewMode === 'original_file'
                          ? 'bg-white text-[#111827] shadow-sm font-medium'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      {isEmlDoc ? (
                        <Mail size={12} strokeWidth={1.75} />
                      ) : (
                        <Eye size={12} strokeWidth={1.75} />
                      )}
                      <span>{isPdfDoc ? 'Orijinal Sənəd' : 'Orijinal Görünüş'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="view-mode-original"
                      onClick={() => setViewMode('original')}
                      className={`px-2 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                        effectiveViewMode === 'original'
                          ? 'bg-white text-[#111827] shadow-sm font-medium'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      <FileText size={12} strokeWidth={1.75} />
                      <span>Mətn (X-Ray)</span>
                    </button>
                    {activeDoc.special_category_m216 !== 1 ? (
                      <button
                        type="button"
                        data-testid="view-mode-masked"
                        onClick={() => setViewMode('masked')}
                        className={`px-2 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                          effectiveViewMode === 'masked'
                            ? 'bg-white text-[#111827] shadow-sm font-medium'
                            : 'text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        <Lock size={12} strokeWidth={1.75} />
                        <span>Maskalanmış (AI)</span>
                      </button>
                    ) : (
                      <span
                        title="Qanun 998-IIIQ, Maddə 2.1.6 — Xüsusi kateqoriyalı məlumat yalnız lokalda işlənib"
                        className="px-2 py-1 rounded-md bg-purple-50 text-purple-700 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-not-allowed"
                      >
                        <Lock size={12} strokeWidth={1.75} />
                        <span>Yalnız lokal işlənib</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Conditional Context Banners */}
            {activeDoc.fraud_flags && activeDoc.fraud_flags.length > 0 ? (
              (() => {
                const primaryFlag = activeDoc.fraud_flags[0];
                return (
                  <div
                    data-testid="forensic-alert-banner"
                    className="bg-red-50 border-b border-red-200 px-4 py-2.5 flex items-start justify-between gap-3 shrink-0"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <ShieldAlert
                        size={16}
                        strokeWidth={1.85}
                        className="text-red-600 shrink-0 mt-0.5"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[12.5px] font-semibold text-red-900">
                            {primaryFlag.title_az}
                          </span>
                          {activeDoc.fraud_flags.length > 1 && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10.5px] font-medium whitespace-nowrap shrink-0">
                              +{activeDoc.fraud_flags.length - 1} siqnal
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-red-800 leading-snug">
                          {primaryFlag.detail_az}
                        </p>
                        {primaryFlag.evidence_az && (
                          <div className="pt-0.5">
                            <code className="inline-block max-w-full break-words rounded bg-red-100/80 border border-red-200/80 px-2 py-0.5 font-mono text-[11px] text-red-900">
                              {primaryFlag.evidence_az}
                            </code>
                          </div>
                        )}
                      </div>
                    </div>
                    {activeDoc.folder === 'quarantine' && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleDocAction('release_quarantine')}
                        className="px-2.5 py-1 rounded-md bg-white border border-red-300 text-red-700 hover:bg-red-100 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors"
                      >
                        Karantindən çıxar
                      </button>
                    )}
                  </div>
                );
              })()
            ) : activeDoc.folder === 'quarantine' ? (
              <div className="bg-red-50 border-b border-red-200 px-4 py-2 flex items-center justify-between gap-3 text-[12.5px] text-red-800 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldAlert size={15} strokeWidth={1.85} className="text-red-600 shrink-0" />
                  <span className="truncate">
                    {activeDoc.injection_reason ||
                      'Şübhəli əmr və ya təhlükəsizlik siqnalı aşkarlandı — sənəd karantindədir.'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('release_quarantine')}
                  className="px-2.5 py-1 rounded-md bg-white border border-red-300 text-red-700 hover:bg-red-100 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors"
                >
                  Karantindən çıxar
                </button>
              </div>
            ) : null}

            {activeDoc.folder === 'spam' && (
              <div className="bg-[#F3F4F6] border-b border-[#E5E7EB] px-4 py-2 flex items-center justify-between gap-3 text-[12.5px] text-[#374151] shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Ban size={14} strokeWidth={1.75} className="text-[#6B7280] shrink-0" />
                  <span className="truncate">Bu sənəd Spam / Kənar qovluğunda saxlanılır.</span>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('restore_to_inbox')}
                  className="px-2.5 py-1 rounded-md bg-white border border-[#D1D5DB] text-[#374151] hover:bg-[#F9FAFB] text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors"
                >
                  Gələnlərə qaytar
                </button>
              </div>
            )}

            {repeatDoc && (
              <div className="bg-[#FFFBEB] border-b border-[#FDE68A] px-4 py-2 flex items-center gap-2 text-[12.5px] text-[#92400E] shrink-0">
                <AlertTriangle size={14} strokeWidth={1.85} className="text-[#D97706] shrink-0" />
                <span className="truncate">
                  Təkrar müraciət aşkarlandı (M.8.1.5) · Əvvəlki qeydiyyat:{' '}
                  <strong className="font-semibold">
                    № {repeatDoc.reg_number || repeatDoc.id}
                  </strong>
                </span>
              </div>
            )}

            {duplicateDoc && (
              <div className="bg-[#FFFBEB]/80 border-b border-[#FDE68A] px-4 py-1.5 flex items-center gap-2 text-[12px] text-[#92400E] shrink-0">
                <Copy size={13} strokeWidth={1.75} className="text-[#D97706] shrink-0" />
                <span className="truncate">
                  Eyni faylın dublikatı aşkarlandı (SHA-256): {duplicateDoc.original_filename}
                </span>
              </div>
            )}

            {effectiveViewMode === 'masked' && activeDoc.special_category_m216 !== 1 && (
              <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 flex items-center gap-2 text-[12.5px] text-emerald-800 shrink-0">
                <ShieldCheck size={15} strokeWidth={1.85} className="text-emerald-600 shrink-0" />
                <span className="truncate">
                  {activeDoc.pii_count} şəxsi məlumat lokallaşdırılıb — xarici AI yalnız bu
                  maskalanmış mətni görür (fayl adı gizlədilib)
                </span>
              </div>
            )}

            {/* Reading Surface */}
            <div
              className={`flex-1 overflow-y-auto min-h-0 ${
                effectiveViewMode === 'split'
                  ? 'p-2.5'
                  : effectiveViewMode === 'original_file' || effectiveViewMode === 'photo'
                    ? 'p-3.5'
                    : 'p-5'
              }`}
            >
              {effectiveViewMode === 'split' && isScanView ? (
                <div className="grid grid-cols-1 lg:grid-cols-[1.28fr_1fr] gap-3 h-full min-h-[420px] max-w-[1060px] mx-auto">
                  <div className="bg-white rounded-xl border border-[#E5E7EB] shadow-sm flex flex-col overflow-hidden min-h-[360px] min-w-0">
                    <div className="h-9 px-3 border-b border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[12px] font-medium text-[#374151] whitespace-nowrap">
                        Orijinal foto · EXIF silinib
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] text-[11px] font-medium whitespace-nowrap shrink-0">
                        <Smartphone size={11} strokeWidth={1.75} />
                        <span>
                          {activeDoc.source_channel === 'mobile_scan'
                            ? 'Mobil skan'
                            : 'Skan təsviri'}
                        </span>
                      </span>
                    </div>
                    <div className="flex-1 bg-[#E6E3DC] p-2 flex items-center justify-center overflow-hidden min-h-0">
                      {imgFailedKeys[`split:${activeDoc.id}`] ? (
                        renderImageFallbackCard(activeDoc, true)
                      ) : (
                        <a
                          href={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview?raw=1`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Fotonu tam aç"
                          className="w-full h-full flex items-center justify-center cursor-zoom-in"
                        >
                          <img
                            src={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview`}
                            alt={activeDoc.original_filename}
                            onError={() => markImgFailed(`split:${activeDoc.id}`)}
                            className="max-h-full max-w-full w-auto h-auto rounded-lg shadow-md object-contain"
                          />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5 min-h-0 min-w-0">
                    <div className="flex-1 min-h-0 bg-white rounded-xl border border-[#E5E7EB] shadow-sm flex flex-col overflow-hidden">
                      <div className="h-9 px-3.5 border-b border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                        <span className="text-[12px] font-medium text-[#374151] whitespace-nowrap">
                          Oxunmuş mətn (OCR)
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 ${confidenceTone}`}
                        >
                          {activeDoc.ai_confidence}% dəqiqlik
                        </span>
                      </div>
                      <div className="flex-1 min-h-0 px-3.5 py-3 overflow-y-auto text-[13px] leading-[1.6] text-[#111827] whitespace-pre-wrap">
                        {renderHighlightedDocumentText(
                          activeDoc.extracted_text_original,
                          activeDoc.evidence_quotes,
                          false
                        )}
                      </div>
                      <div className="px-3.5 py-2 border-t border-[#F3F4F6] flex items-center justify-between gap-2 text-[11.5px] shrink-0">
                        {activeDoc.signature_status === 'handwritten_detected' ? (
                          <>
                            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium whitespace-nowrap truncate">
                              <CheckCircle2 size={14} strokeWidth={1.85} className="shrink-0" />
                              <span className="truncate">Əlyazma imza aşkarlandı</span>
                            </span>
                            <span className="text-[#6B7280] text-[11px] whitespace-nowrap shrink-0">M.6.4</span>
                          </>
                        ) : activeDoc.signature_status === 'sima_valid' ||
                          activeDoc.signature_status === 'asan_valid' ||
                          activeDoc.signature_status === 'digital_valid' ? (
                          <>
                            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium whitespace-nowrap truncate">
                              <CheckCircle2 size={14} strokeWidth={1.85} className="shrink-0" />
                              <span className="truncate">Elektron imza təsdiqləndi</span>
                            </span>
                            <span className="text-[#6B7280] text-[11px] whitespace-nowrap shrink-0">M.6.4</span>
                          </>
                        ) : activeDoc.signature_status === 'sig_tampered_or_partial' ? (
                          <>
                            <span className="inline-flex items-center gap-1.5 text-red-700 font-medium whitespace-nowrap">
                              <ShieldAlert size={14} strokeWidth={1.85} />
                              <span>İmza bloku pozulub</span>
                            </span>
                            <span className="text-[#6B7280] whitespace-nowrap">Karantin</span>
                          </>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium whitespace-nowrap">
                              <AlertTriangle size={14} strokeWidth={1.85} />
                              <span>İmza aşkarlanmadı</span>
                            </span>
                            <span className="text-[#6B7280] whitespace-nowrap">M.6.4</span>
                          </>
                        )}
                      </div>
                    </div>

                    {activeDoc.summary_az && activeDoc.folder !== 'quarantine' && (
                      <div
                        data-testid="split-ai-summary-card"
                        className={`shrink-0 rounded-xl border px-3.5 py-2.5 ${
                          activeDoc.special_category_m216 === 1
                            ? 'border-purple-200 bg-purple-50/70'
                            : 'border-[#DBEAFE] bg-[#F8FAFF]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-1.5 shrink-0">
                            {activeDoc.special_category_m216 === 1 ? (
                              <>
                                <Lock
                                  size={12}
                                  strokeWidth={1.85}
                                  className="text-purple-700 shrink-0"
                                />
                                <span className="text-[11px] font-semibold text-purple-800 whitespace-nowrap">
                                  Lokal xülasə (M.2.1.6)
                                </span>
                              </>
                            ) : (
                              <>
                                <Sparkles
                                  size={12}
                                  strokeWidth={1.85}
                                  className="text-[#2563EB] shrink-0"
                                />
                                <span className="text-[11px] font-semibold text-[#1D4ED8] whitespace-nowrap">
                                  Qısa AI Xülasəsi
                                </span>
                              </>
                            )}
                          </div>
                          <span
                            title={`${getShortUnitNameClient(activeDoc.final_unit_id)} · ${getSlaMetaClient(activeDoc.sla_tier).short_az}`}
                            className={`inline-block min-w-0 px-1.5 py-0.5 rounded text-[10.5px] font-medium whitespace-nowrap truncate ${
                              activeDoc.special_category_m216 === 1
                                ? 'bg-purple-100/80 text-purple-800'
                                : 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]/70'
                            }`}
                          >
                            {getShortUnitNameClient(activeDoc.final_unit_id)} ·{' '}
                            {getSlaMetaClient(activeDoc.sla_tier).short_az}
                          </span>
                        </div>
                        <p className="mt-1 text-[12px] leading-snug text-[#1F2937] line-clamp-2">
                          {activeDoc.summary_az}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              ) : effectiveViewMode === 'photo' && isScanView ? (
                <div className="max-w-[760px] mx-auto bg-white rounded-xl border border-[#E5E7EB] shadow-sm overflow-hidden flex flex-col">
                  <div className="h-10 px-4 border-b border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[12px] font-medium text-[#374151] truncate">
                      Orijinal foto · EXIF silinib
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] text-[11px] font-medium whitespace-nowrap shrink-0">
                        <Smartphone size={11} strokeWidth={1.75} />
                        <span>
                          {activeDoc.source_channel === 'mobile_scan' ? 'Mobil skan' : 'Skan təsviri'}
                        </span>
                      </span>
                      <a
                        data-testid="open-photo-raw-link"
                        href={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview?raw=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>Fotonu tam aç</span>
                        <ArrowUpRight size={12} strokeWidth={2} />
                      </a>
                    </div>
                  </div>
                  <div className="bg-[#E6E3DC] p-4 flex items-start justify-center min-h-[420px]">
                    {imgFailedKeys[`photo:${activeDoc.id}`] ? (
                      renderImageFallbackCard(activeDoc, false)
                    ) : (
                      <img
                        src={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview`}
                        alt={activeDoc.original_filename}
                        onError={() => markImgFailed(`photo:${activeDoc.id}`)}
                        className="w-full max-w-[540px] h-auto rounded-lg shadow-md border border-black/5 object-contain"
                      />
                    )}
                  </div>
                </div>
              ) : effectiveViewMode === 'original_file' && !isScanView ? (
                isPdfDoc ? (
                  <div className="max-w-[740px] mx-auto bg-white rounded-xl border border-[#E5E7EB] shadow-sm overflow-hidden flex flex-col">
                    <div className="h-10 px-4 border-b border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[12px] font-medium text-[#374151] truncate">
                        Orijinal PDF səhifəsi · Toxunulmaz bayt nüsxəsi
                      </span>
                      <a
                        href={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview?raw=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>PDF-i tam aç</span>
                        <ArrowUpRight size={12} strokeWidth={2} />
                      </a>
                    </div>
                    <div className="bg-[#E6E3DC] p-3.5 flex items-start justify-center min-h-[420px]">
                      {imgFailedKeys[`pdf:${activeDoc.id}`] ? (
                        renderImageFallbackCard(activeDoc, false)
                      ) : (
                        <img
                          data-testid="original-pdf-page-img"
                          src={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview?page_img=1`}
                          alt={activeDoc.original_filename}
                          onError={() => markImgFailed(`pdf:${activeDoc.id}`)}
                          className="w-full max-w-[540px] h-auto rounded-lg shadow-md border border-black/5 bg-white"
                        />
                      )}
                    </div>
                  </div>
                ) : isEmlDoc && parsedEml ? (
                  <div className="max-w-[740px] mx-auto bg-white rounded-xl border border-[#E5E7EB] shadow-sm overflow-hidden flex flex-col">
                    <div className="h-10 px-4 border-b border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <Mail size={14} strokeWidth={1.75} className="text-[#2563EB] shrink-0" />
                        <span className="text-[12px] font-medium text-[#374151] truncate">
                          E-poçt Orijinal Zərfi (RFC-822)
                        </span>
                      </div>
                      <a
                        href={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview?raw=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>Orijinal .eml aç</span>
                        <ArrowUpRight size={12} strokeWidth={2} />
                      </a>
                    </div>

                    <div className="bg-[#F9FAFB] border-b border-[#E5E7EB] px-5 py-3.5 text-[12.5px] space-y-1.5">
                      <div className="grid grid-cols-[110px_1fr] items-baseline gap-2">
                        <span className="text-[#6B7280] font-medium">From:</span>
                        <span
                          className={`min-w-0 break-all ${
                            isSpoofedSender
                              ? 'rounded bg-red-50 border border-red-200 px-2 py-0.5 font-mono text-[12px] font-medium text-red-700'
                              : 'font-mono text-[12px] text-[#111827]'
                          }`}
                        >
                          {parsedEml.from}
                        </span>
                      </div>

                      {parsedEml.returnPath && (
                        <div className="grid grid-cols-[110px_1fr] items-baseline gap-2">
                          <span className="text-[#6B7280] font-medium">Return-Path:</span>
                          <span
                            className={`min-w-0 break-all ${
                              isSpoofedSender
                                ? 'rounded bg-red-50 border border-red-200 px-2 py-0.5 font-mono text-[12px] font-medium text-red-700'
                                : 'font-mono text-[12px] text-[#374151]'
                            }`}
                          >
                            {parsedEml.returnPath}
                          </span>
                        </div>
                      )}

                      {parsedEml.replyTo && (
                        <div className="grid grid-cols-[110px_1fr] items-baseline gap-2">
                          <span className="text-[#6B7280] font-medium">Reply-To:</span>
                          <span className="min-w-0 break-all font-mono text-[12px] text-[#374151]">
                            {parsedEml.replyTo}
                          </span>
                        </div>
                      )}

                      {parsedEml.to && (
                        <div className="grid grid-cols-[110px_1fr] items-baseline gap-2">
                          <span className="text-[#6B7280] font-medium">To:</span>
                          <span className="min-w-0 break-all font-mono text-[12px] text-[#374151]">
                            {parsedEml.to}
                          </span>
                        </div>
                      )}

                      {parsedEml.date && (
                        <div className="grid grid-cols-[110px_1fr] items-baseline gap-2">
                          <span className="text-[#6B7280] font-medium">Tarix:</span>
                          <span className="min-w-0 break-words font-mono text-[12px] text-[#374151]">
                            {parsedEml.date}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-[110px_1fr] items-baseline gap-2">
                        <span className="text-[#6B7280] font-medium">Mövzu:</span>
                        <span className="min-w-0 font-semibold text-[#111827]">
                          {parsedEml.subject}
                        </span>
                      </div>
                    </div>

                    {activeDoc.attachments && activeDoc.attachments.length > 0 && (
                      <div className="px-5 py-2.5 border-b border-[#F3F4F6] bg-white flex flex-wrap items-center gap-1.5">
                        {activeDoc.attachments.map((att, idx) => (
                          <span
                            key={`${att}-${idx}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0"
                          >
                            <Paperclip size={11} strokeWidth={1.75} />
                            <span>{att}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="px-7 py-6 text-[14px] leading-relaxed text-[#111827] whitespace-pre-wrap">
                      {parsedEml.body}
                    </div>
                  </div>
                ) : (
                  <div className="max-w-[740px] mx-auto bg-white rounded-xl border border-[#E5E7EB] shadow-sm overflow-hidden flex flex-col">
                    <div className="h-10 px-4 border-b border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText size={14} strokeWidth={1.75} className="text-[#2563EB] shrink-0" />
                        <span className="text-[12px] font-medium text-[#374151] truncate">
                          {nonPdfDocLabel} · Orijinal sənəd vərəqi
                        </span>
                      </div>
                      <a
                        href={`/api/documents/${encodeURIComponent(activeDoc.id)}/preview?raw=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>Faylı yüklə</span>
                        <ArrowUpRight size={12} strokeWidth={2} />
                      </a>
                    </div>
                    <div className="bg-[#E6E3DC] p-5 flex justify-center">
                      <div className="w-full max-w-[640px] min-h-[420px] bg-white rounded-md shadow-md border border-black/5 px-10 py-9 text-[14px] leading-relaxed text-[#111827] whitespace-pre-wrap">
                        {activeDoc.attachments && activeDoc.attachments.length > 0 && (
                          <div className="mb-4 pb-3 border-b border-[#F3F4F6] flex flex-wrap items-center gap-1.5">
                            {activeDoc.attachments.map((att, idx) => (
                              <span
                                key={`${att}-${idx}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0"
                              >
                                <Paperclip size={11} strokeWidth={1.75} />
                                <span>{att}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        {activeDoc.extracted_text_original}
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <>
                  {effectiveViewMode === 'original' &&
                    activeDoc.summary_az &&
                    activeDoc.folder !== 'quarantine' &&
                    activeDoc.folder !== 'spam' && (
                      <div
                        data-testid="xray-ai-summary-strip"
                        className={`max-w-[680px] mx-auto mb-3 rounded-xl border px-3.5 py-2 flex items-start gap-2 text-[12px] leading-snug ${
                          activeDoc.special_category_m216 === 1
                            ? 'border-purple-200 bg-purple-50/70 text-purple-900'
                            : 'border-[#DBEAFE] bg-[#F8FAFF] text-[#1E3A8A]'
                        }`}
                      >
                        {activeDoc.special_category_m216 === 1 ? (
                          <Lock
                            size={13}
                            strokeWidth={1.85}
                            className="text-purple-700 shrink-0 mt-0.5"
                          />
                        ) : (
                          <Sparkles
                            size={13}
                            strokeWidth={1.85}
                            className="text-[#2563EB] shrink-0 mt-0.5"
                          />
                        )}
                        <p className="min-w-0 line-clamp-2">
                          <strong className="font-semibold">
                            {activeDoc.special_category_m216 === 1
                              ? 'Lokal xülasə (M.2.1.6):'
                              : 'Qısa AI Xülasəsi:'}
                          </strong>{' '}
                          {activeDoc.summary_az}
                        </p>
                      </div>
                    )}

                  <div className="max-w-[680px] mx-auto bg-white rounded-xl border border-[#E5E7EB]/90 shadow-sm px-9 py-8 text-[14px] leading-relaxed text-[#111827] whitespace-pre-wrap">
                    {activeDoc.attachments && activeDoc.attachments.length > 0 && (
                      <div className="mb-4 pb-3 border-b border-[#F3F4F6] flex flex-wrap items-center gap-1.5">
                        {activeDoc.attachments.map((att, idx) => (
                          <span
                            key={`${att}-${idx}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[#374151] text-[11.5px] font-medium whitespace-nowrap shrink-0"
                          >
                            <Paperclip size={11} strokeWidth={1.75} />
                            <span>{att}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {renderHighlightedDocumentText(
                      effectiveViewMode === 'masked'
                        ? activeDoc.extracted_text_masked
                        : activeDoc.extracted_text_original,
                      activeDoc.evidence_quotes,
                      effectiveViewMode === 'masked'
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Single-line White Footer */}
            <div className="h-9 shrink-0 bg-white border-t border-[#E5E7EB] px-4 flex items-center justify-between gap-3 text-[11.5px] text-[#6B7280]">
              <span className="truncate">{footerLeftText}</span>
              <span className="font-mono whitespace-nowrap shrink-0">
                SHA-256: {shortSha256(activeDoc.file_sha256)}
              </span>
            </div>
          </>
        )}
      </section>

      {/* PANE 3: Right Editable Inspector */}
      <aside className="w-[328px] 2xl:w-[356px] shrink-0 bg-white border-l border-[#E5E7EB] flex flex-col min-h-0">
        {/* 48px Inspector Header */}
        <div className="h-12 shrink-0 border-b border-[#E5E7EB] px-4 flex items-center justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-[#111827] whitespace-nowrap">
            Yönləndirmə və Dərkənar
          </h2>
          {activeDoc &&
            (activeDoc.folder === 'quarantine' ? (
              <span
                data-testid="inspector-header-pill"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-red-50 text-red-700 border-red-200"
              >
                <ShieldAlert size={11} strokeWidth={1.9} />
                <span>Bloklanıb</span>
              </span>
            ) : activeDoc.folder === 'spam' ? (
              <span
                data-testid="inspector-header-pill"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]"
              >
                <Ban size={11} strokeWidth={1.85} />
                <span>Spam · {activeDoc.ai_confidence}%</span>
              </span>
            ) : isSentDoc ? (
              <span
                data-testid="inspector-header-pill"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-emerald-50 text-emerald-700 border-emerald-200"
              >
                <CheckCircle2 size={11} strokeWidth={2} />
                <span>№ {activeDoc.reg_number || '—'}</span>
              </span>
            ) : (
              <span
                data-testid="inspector-header-pill"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 ${confidenceTone}`}
              >
                <Sparkles size={11} strokeWidth={1.85} />
                <span>AI · {activeDoc.ai_confidence}%</span>
              </span>
            ))}
        </div>

        {!activeDoc ? (
          <div className="flex-1 flex items-center justify-center p-6 text-[12.5px] text-[#9CA3AF]">
            Sənəd seçilməyib
          </div>
        ) : activeDoc.folder === 'spam' ? (
          <>
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              <div
                data-testid="inspector-status-strip"
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] text-[11.5px]"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Ban size={13} strokeWidth={1.75} className="text-[#6B7280] shrink-0" />
                  <span className="truncate font-medium text-[#374151]">
                    Spam / Kənar Arxiv
                  </span>
                </div>
                <span className="text-[#6B7280] whitespace-nowrap shrink-0">Arxiv</span>
              </div>

              <div
                data-testid="spam-summary-panel"
                className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 space-y-2.5"
              >
                <div className="space-y-1">
                  <div className="text-[11.5px] font-medium text-[#6B7280]">
                    Filtrləmə səbəbi
                  </div>
                  <p className="text-[12.5px] text-[#111827] leading-relaxed">
                    {activeDoc.reason_az ||
                      'Rəsmi universitet müraciəti və ya kargüzarlıq sənədi kimi təsnif edilməyib.'}
                  </p>
                </div>

                <div className="pt-2 border-t border-[#E5E7EB] flex items-start gap-2 text-[12px] text-[#4B5563] leading-snug">
                  <ShieldCheck
                    size={14}
                    strokeWidth={1.85}
                    className="text-[#6B7280] shrink-0 mt-0.5"
                  />
                  <span>Qanun 1308-IVQ qeydiyyatı tətbiq edilmir — AzDOC-a göndərilmir</span>
                </div>
              </div>

              {activeDoc.derkenar_az && (
                <div className="space-y-1">
                  <div className="text-[11.5px] font-medium text-[#6B7280]">Arxiv qeydi</div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-[12px] leading-snug text-[#4B5563]">
                    {activeDoc.derkenar_az}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3 border-t border-[#E5E7EB] bg-white shrink-0 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
              <button
                type="button"
                data-testid="restore-to-inbox-footer-btn"
                disabled={submitting}
                onClick={() => handleDocAction('restore_to_inbox')}
                className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-medium text-[13px] px-3.5 flex items-center justify-center gap-2 shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                <Inbox size={14} strokeWidth={1.9} />
                <span>Gələnlərə qaytar</span>
              </button>
            </div>
          </>
        ) : activeDoc.folder === 'quarantine' ? (
          <>
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              <div
                data-testid="inspector-status-strip"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-[11.5px] text-red-800"
              >
                <Lock size={13} strokeWidth={2} className="text-red-600 shrink-0" />
                <span className="truncate font-medium">
                  Karantində saxlanılır — AzDOC göndərişi bloklanıb
                </span>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-[#374151]">Əsas icraçı</label>
                  <span className="text-[11px] text-red-600 font-medium whitespace-nowrap">
                    Bloklanıb
                  </span>
                </div>
                <button
                  type="button"
                  disabled
                  className="w-full h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#6B7280] cursor-not-allowed opacity-90"
                >
                  <span className="truncate">{getUnitNameClient(finalUnitId)}</span>
                  <Lock size={12} strokeWidth={2} className="text-red-600 shrink-0" />
                </button>
                <p className="text-[11.5px] text-[#6B7280] leading-snug">
                  Səbəb:{' '}
                  {activeDoc.reason_az ||
                    activeDoc.injection_reason ||
                    'Təhlükəsizlik siqnalı aşkarlandığı üçün karantinə alınıb.'}
                </p>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-[#374151]">
                    Forensik karantin qeydi
                  </label>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10.5px] font-medium whitespace-nowrap shrink-0">
                    <ShieldAlert size={10} strokeWidth={2} />
                    <span>Yalnız oxunuş</span>
                  </span>
                </div>
                <div
                  data-testid="quarantine-hold-note"
                  className="w-full rounded-lg border border-red-200 bg-red-50/40 px-2.5 py-2 text-[12px] leading-snug text-[#374151] min-h-[74px] whitespace-pre-wrap"
                >
                  {activeDoc.derkenar_az ||
                    derkenarAz ||
                    'Karantin yoxlaması tamamlanmadan AzDOC qeydiyyatı və yönləndirmə bloklanıb.'}
                </div>
              </div>

              <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-2 text-[11.5px] text-[#4B5563] leading-snug">
                Yönləndirmə, SLA və dərkənar redaktəsi yalnız sənəd yoxlanılıb karantindən
                çıxarıldıqdan sonra aktivləşir.
              </div>
            </div>

            <div className="p-3 border-t border-[#E5E7EB] bg-white space-y-2 shrink-0 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
              <div
                data-testid="quarantine-lock-bar"
                className="w-full h-10 rounded-lg bg-red-50 border border-red-200 px-3 flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-red-800"
              >
                <Lock size={14} strokeWidth={2} className="text-red-600 shrink-0" />
                <span className="truncate">Karantin — əvvəlcə yoxlayıb çıxarın</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="release-quarantine-footer-btn"
                  disabled={submitting}
                  onClick={() => handleDocAction('release_quarantine')}
                  className="h-9 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-[12.5px] font-medium text-red-700 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ShieldCheck size={13} strokeWidth={1.85} />
                  <span>Karantindən çıxar</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('mark_spam')}
                  className="h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Ban size={13} strokeWidth={1.75} />
                  <span>Spam</span>
                </button>
              </div>
            </div>
          </>
        ) : isSentDoc ? (
          <>
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              {/* Sent Status Strip */}
              <div
                data-testid="inspector-status-strip"
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px]"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 size={14} strokeWidth={2} className="text-emerald-600 shrink-0" />
                  <span className="truncate font-medium text-emerald-900">
                    AzDOC-a göndərilib
                  </span>
                </div>
                <span
                  data-testid="sent-live-stage-pill"
                  className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10.5px] font-medium whitespace-nowrap shrink-0 ${
                    activeDoc.status === 'completed'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : activeDoc.status === 'in_progress'
                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                        : 'bg-blue-100 text-blue-700 border-blue-200'
                  }`}
                >
                  {activeDoc.status === 'completed'
                    ? 'Cavablandırıldı'
                    : activeDoc.status === 'in_progress'
                      ? 'İcrada'
                      : 'Yeni'}
                </span>
              </div>

              {/* Read-Only Primary Unit & Co-Executors */}
              <div
                data-testid="sent-routing-summary"
                className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5 space-y-2"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[11px] font-medium text-[#6B7280]">Əsas icraçı</div>
                  <div className="text-[12.5px] font-semibold text-[#111827] leading-snug">
                    {activeDoc.final_unit_name_az || getUnitNameClient(activeDoc.final_unit_id)}
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E5E7EB]/80 space-y-1">
                  <div className="text-[11px] font-medium text-[#6B7280]">Həmicraçı</div>
                  {Array.isArray(activeDoc.co_executors) && activeDoc.co_executors.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeDoc.co_executors.map((id) => (
                        <span
                          key={id}
                          className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]/70 text-[11px] font-medium whitespace-nowrap shrink-0"
                        >
                          {getShortUnitNameClient(id)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[12px] text-[#6B7280]">Təyin edilməyib</div>
                  )}
                </div>
              </div>

              {/* Persisted SLA Due Date & Execution Type */}
              <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#6B7280]">Son icra tarixi</div>
                    <div
                      data-testid="sent-due-date-value"
                      className="mt-0.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#111827] tabular-nums"
                    >
                      <Clock size={13} strokeWidth={1.85} className="text-[#4B5563] shrink-0" />
                      <span>{formatAzDateClient(activeDoc.due_date_iso)}</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-[#E5E7EB] text-[11px] font-medium text-[#374151] whitespace-nowrap shrink-0">
                    {activeDoc.sla_law_article || getSlaMetaClient(activeDoc.sla_tier).law_article}
                  </span>
                </div>

                <div className="pt-2 border-t border-[#E5E7EB]/80 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#6B7280]">İcra növü</div>
                    <div className="text-[12.5px] font-medium text-[#111827] truncate">
                      {activeDoc.execution_type || 'Cavab hazırlanmalı'}
                    </div>
                  </div>
                  {activeDoc.controlled === 1 ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] text-[11px] font-medium whitespace-nowrap shrink-0">
                      <Check size={11} strokeWidth={2.2} />
                      <span>Nəzarətlə</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-[#E5E7EB] text-[11px] text-[#6B7280] whitespace-nowrap shrink-0">
                      Standart
                    </span>
                  )}
                </div>
              </div>

              {/* Verbatim Approved Derkenar */}
              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[#374151]">Dərkənar</span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-medium whitespace-nowrap shrink-0">
                    <CheckCircle2 size={10} strokeWidth={2} />
                    <span>Təsdiqlənib</span>
                  </span>
                </div>
                <div
                  data-testid="sent-derkenar-readonly"
                  className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-2 text-[12.5px] leading-relaxed text-[#111827] whitespace-pre-wrap"
                >
                  {activeDoc.derkenar_az || '—'}
                </div>
              </div>
            </div>

            {/* Sticky Footer for Sent Docs — NO Spam button */}
            <div className="p-3 border-t border-[#E5E7EB] bg-white space-y-2 shrink-0 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
              <Link
                data-testid="sent-open-azdoc-btn"
                href={`/azdoc-sandbox?unit_id=${encodeURIComponent(activeDoc.final_unit_id)}&doc_id=${encodeURIComponent(activeDoc.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium text-[13px] px-3.5 flex items-center justify-center gap-1.5 shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                <span>AzDOC-da aç (№ {activeDoc.reg_number || '—'})</span>
                <ArrowUpRight size={14} strokeWidth={2} className="shrink-0" />
              </Link>

              <button
                type="button"
                data-testid="sent-copy-derkenar-btn"
                onClick={handleCopyDerkenar}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Copy size={13} strokeWidth={1.75} />
                <span>{copied ? 'Kopyalandı' : 'Dərkənarı kopyala'}</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              {/* 1-line status strip */}
              <div
                data-testid="inspector-status-strip"
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] text-[11.5px]"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <UserCheck
                    size={13}
                    strokeWidth={1.75}
                    className={isEdited ? 'text-amber-600 shrink-0' : 'text-[#6B7280] shrink-0'}
                  />
                  <span
                    className={`truncate ${
                      isEdited ? 'text-amber-700 font-medium' : 'text-[#4B5563]'
                    }`}
                  >
                    {isEdited
                      ? 'Kargüzar düzəlişi (jurnalda qeyd olunur)'
                      : 'Kargüzar təsdiqi gözləyir'}
                  </span>
                </div>
                <span className="text-[#6B7280] whitespace-nowrap shrink-0">
                  Avto: {autoRouteEnabled ? 'Aktiv' : 'Sönülü'}
                </span>
              </div>

              {/* Primary Unit Selector (36 BDU units) */}
              <div className="space-y-1 min-w-0" ref={unitMenuRef}>
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-[#374151]">Əsas icraçı</label>
                  <span className="text-[11px] text-[#9CA3AF] whitespace-nowrap">
                    36 BDU bölməsi
                  </span>
                </div>

                {activeDoc.m713_conflict_lock === 1 ? (
                  <div>
                    <button
                      type="button"
                      disabled
                      className="w-full h-8 px-2.5 rounded-lg border border-[#D1D5DB] bg-[#F9FAFB] flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#111827] cursor-not-allowed opacity-90"
                    >
                      <span className="truncate">Rektorluq və Prorektorluqlar</span>
                      <Lock size={13} strokeWidth={1.85} className="text-red-600 shrink-0" />
                    </button>
                    <div className="mt-1">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200 text-[11px] font-medium whitespace-nowrap shrink-0 max-w-full">
                        <Lock size={11} strokeWidth={1.85} className="shrink-0" />
                        <span className="truncate">
                          {activeDoc.m713_blocked_unit_name_az || 'Şikayət edilən bölmə'} bloklandı
                          (M.7.13)
                        </span>
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="relative min-w-0">
                    <button
                      type="button"
                      data-testid="primary-unit-trigger"
                      onClick={() => {
                        setUnitMenuOpen((o) => !o);
                        setUnitSearch('');
                      }}
                      className="w-full h-8 px-2.5 rounded-lg border border-[#D1D5DB] bg-white hover:border-[#9CA3AF] flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#111827] transition-colors"
                    >
                      <span className="truncate">{getUnitNameClient(finalUnitId)}</span>
                      <ChevronDown size={13} strokeWidth={1.75} className="text-[#6B7280] shrink-0" />
                    </button>

                    {unitMenuOpen && (
                      <div className="absolute left-0 right-0 mt-1 z-30 rounded-xl bg-white border border-[#E5E7EB] shadow-xl overflow-hidden">
                        <div className="p-2 border-b border-[#F3F4F6]">
                          <div className="relative">
                            <Search
                              size={13}
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                            />
                            <input
                              type="text"
                              autoFocus
                              value={unitSearch}
                              onChange={(e) => setUnitSearch(e.target.value)}
                              placeholder="Bölmə axtar..."
                              className="w-full h-8 pl-7 pr-2.5 rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] text-[12.5px] text-[#111827] focus:outline-none focus:border-[#2563EB]"
                            />
                          </div>
                        </div>
                        <div className="max-h-[240px] overflow-y-auto p-1">
                          {filteredPrimaryUnits.length === 0 ? (
                            <div className="p-3 text-center text-[12px] text-[#9CA3AF]">
                              Tapılmadı
                            </div>
                          ) : (
                            filteredPrimaryUnits.map((u) => {
                              const selected = u.id === finalUnitId;
                              return (
                                <button
                                  key={u.id}
                                  type="button"
                                  onClick={() => {
                                    setFinalUnitId(u.id);
                                    setCoExecutors((prev) => prev.filter((c) => c !== u.id));
                                    setHasUserEditedRouting(true);
                                    setUnitMenuOpen(false);
                                  }}
                                  className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-[12.5px] transition-colors ${
                                    selected
                                      ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                                      : 'text-[#111827] hover:bg-[#F9FAFB]'
                                  }`}
                                >
                                  <span className="truncate">{u.name_az}</span>
                                  {selected && (
                                    <Check size={13} strokeWidth={2} className="text-[#2563EB] shrink-0" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <p className="text-[11.5px] text-[#6B7280] leading-snug">
                  Səbəb: {activeDoc.reason_az || 'Məzmun əsasında yönləndirilib'}
                </p>

                {activeDoc.ai_secondary_unit_id && activeDoc.m713_conflict_lock !== 1 && (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-[#6B7280] flex-wrap">
                    <span>Alternativ:</span>
                    <button
                      type="button"
                      onClick={() => {
                        const altId = activeDoc.ai_secondary_unit_id!;
                        setFinalUnitId(altId);
                        setCoExecutors((prev) => prev.filter((c) => c !== altId));
                        setHasUserEditedRouting(true);
                      }}
                      className="px-2 py-0.5 rounded-md bg-[#F3F4F6] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#374151] font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      {getShortUnitNameClient(activeDoc.ai_secondary_unit_id)}
                    </button>
                  </div>
                )}
              </div>

              {/* Co-executors */}
              <div className="space-y-1 min-w-0" ref={coMenuRef}>
                <label className="block text-[12px] font-medium text-[#374151]">
                  Həmicraçı (istəyə bağlı)
                </label>
                <div className="flex flex-wrap items-center gap-1.5 relative">
                  {coExecutors.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] text-[11.5px] font-medium whitespace-nowrap shrink-0"
                    >
                      <span>{getShortUnitNameClient(id)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setCoExecutors((prev) => prev.filter((item) => item !== id));
                          setHasUserEditedRouting(true);
                        }}
                        aria-label="Həmicraçını sil"
                        className="hover:text-red-600 transition-colors"
                      >
                        <X size={11} strokeWidth={2} />
                      </button>
                    </span>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      setCoMenuOpen((o) => !o);
                      setCoSearch('');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-[#D1D5DB] hover:border-[#2563EB] hover:text-[#2563EB] text-[11.5px] text-[#4B5563] whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Plus size={12} strokeWidth={2} />
                    <span>Əlavə et</span>
                  </button>

                  {coMenuOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl bg-white border border-[#E5E7EB] shadow-xl overflow-hidden">
                      <div className="p-2 border-b border-[#F3F4F6]">
                        <input
                          type="text"
                          autoFocus
                          value={coSearch}
                          onChange={(e) => setCoSearch(e.target.value)}
                          placeholder="Həmicraçı axtar..."
                          className="w-full h-8 px-2.5 py-1 rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] text-[12px] text-[#111827] focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="max-h-[190px] overflow-y-auto p-1">
                        {filteredCoUnits.length === 0 ? (
                          <div className="p-2.5 text-center text-[11.5px] text-[#9CA3AF]">
                            Bölmə tapılmadı
                          </div>
                        ) : (
                          filteredCoUnits.map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                setCoExecutors((prev) => [...prev, u.id]);
                                setHasUserEditedRouting(true);
                                setCoMenuOpen(false);
                              }}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] text-[#111827] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] truncate block"
                            >
                              {u.name_az}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* SLA Tier */}
              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-[#374151]">
                    İcra müddəti (SLA)
                  </label>
                  <span className="text-[11px] text-[#9CA3AF] whitespace-nowrap">
                    Qanun 1308-IVQ
                  </span>
                </div>
                <div className="relative min-w-0">
                  <select
                    value={slaTier}
                    onChange={(e) => {
                      setSlaTier(e.target.value as SlaTier);
                      setHasUserEditedRouting(true);
                    }}
                    className="w-full min-w-0 max-w-full h-8 pl-2.5 pr-6 appearance-none truncate rounded-lg border border-[#D1D5DB] bg-white text-[12.5px] text-[#111827] focus:outline-none focus:border-[#2563EB]"
                  >
                    {SLA_TIER_LIST.map((tier) => {
                      const due = formatAzDateClient(computeDueDateIsoClient(tier.working_days));
                      return (
                        <option key={tier.tier} value={tier.tier}>
                          {tier.label_az} (Son: {due})
                        </option>
                      );
                    })}
                  </select>
                  <ChevronDown
                    size={12}
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280]"
                  />
                </div>
              </div>

              {/* Execution Type + Controlled */}
              <div className="space-y-1 min-w-0">
                <label className="block text-[12px] font-medium text-[#374151]">İcra növü</label>
                <div className="flex items-center gap-2 min-w-0">
                  <div className="relative flex-1 min-w-0">
                    <select
                      value={executionType}
                      onChange={(e) => {
                        setExecutionType(e.target.value as ExecutionType);
                        setHasUserEditedRouting(true);
                      }}
                      className="w-full min-w-0 max-w-full h-8 pl-2.5 pr-6 appearance-none truncate rounded-lg border border-[#D1D5DB] bg-white text-[12.5px] text-[#111827] focus:outline-none focus:border-[#2563EB]"
                    >
                      {EXECUTION_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={12}
                      className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280]"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#374151] whitespace-nowrap shrink-0 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={controlled}
                      onChange={(e) => setControlled(e.target.checked)}
                      className="h-4 w-4 rounded border-[#D1D5DB] text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <span>Nəzarətlə</span>
                  </label>
                </div>
              </div>

              {/* Derkenar Draft */}
              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-[#374151]">
                    Dərkənar layihəsi
                  </label>
                  {!derkenarDirty ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-medium whitespace-nowrap shrink-0">
                      <RefreshCw size={10} strokeWidth={2} />
                      <span>Avto-sinxron</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setDerkenarDirty(false);
                        setHasUserEditedRouting(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
                    >
                      <RefreshCw size={10} strokeWidth={2} />
                      <span>Yenilə</span>
                    </button>
                  )}
                </div>
                <textarea
                  value={derkenarAz}
                  onChange={(e) => {
                    setDerkenarDirty(true);
                    setDerkenarAz(e.target.value);
                  }}
                  rows={3}
                  className="w-full min-w-0 max-w-full rounded-lg border border-[#D1D5DB] px-2.5 py-2 text-[12.5px] leading-snug min-h-[74px] text-[#111827] resize-y focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                />
              </div>
            </div>

            {/* Sticky Bottom Bar — ONLY 3 BUTTONS */}
            <div className="p-3 border-t border-[#E5E7EB] bg-white space-y-2 shrink-0 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
              <button
                type="button"
                data-testid="approve-azdoc-btn"
                disabled={submitting || finalUnitId === 'out-of-scope-spam'}
                onClick={handleApprove}
                className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-medium text-[13px] px-3.5 flex items-center justify-center gap-2 shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                <span>Təsdiqlə və AzDOC-a göndər</span>
                <kbd className="px-1.5 py-0.5 rounded bg-white/20 text-[11px] font-sans whitespace-nowrap shrink-0">
                  ⌘↵
                </kbd>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyDerkenar}
                  className="h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Copy size={13} strokeWidth={1.75} />
                  <span>{copied ? 'Kopyalandı' : 'Dərkənarı kopyala'}</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('mark_spam')}
                  className="h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Ban size={13} strokeWidth={1.75} />
                  <span>Spam</span>
                </button>
              </div>
            </div>
          </>
        )}
      </aside>

      {/* Dark Bottom-Right Approval Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 bg-[#111827] text-white rounded-xl shadow-2xl border border-white/10 px-4 py-2.5 flex items-center gap-3 text-[13px]">
          <CheckCircle2 size={16} strokeWidth={2} className="text-emerald-400 shrink-0" />
          <span className="whitespace-nowrap">№ {toast.regNumber} göndərildi</span>
          <Link
            href={`/azdoc-sandbox?unit_id=${encodeURIComponent(toast.unitId)}&doc_id=${encodeURIComponent(toast.docId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#72B7EB] hover:underline font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>AzDOC-da aç</span>
            <ArrowUpRight size={13} strokeWidth={2} />
          </Link>
        </div>
      )}
    </div>
  );
}

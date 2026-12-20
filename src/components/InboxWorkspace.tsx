'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Inbox,
  Info,
  Lock,
  Mail,
  MailOpen,
  Minus,
  MoreHorizontal,
  PanelRightOpen,
  Paperclip,
  Pen,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import taxonomyRaw from '@/data/taxonomy.json';
import { useAppearanceSettings } from '@/lib/appearance';
import { DocumentContextMenu, type DocumentContextAction } from './DocumentContextMenu';
import { DocumentInfoModal } from './DocumentInfoModal';
import { OriginalDocumentViewer } from './OriginalDocumentViewer';
import { Tooltip } from './Tooltip';
import { formatShortDateAz, formatShortTimeAz, renderHighlightedDocumentText } from './ui-helpers';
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
  onOpenDoc?: (docId: string, targetFolder: DocFolder) => void;
  onCountsChange: (c: {
    inbox: number;
    sent: number;
    quarantine: number;
    spam: number;
    archive?: number;
    urgent: number;
  }) => void;
  onBusyChange?: (busy: boolean) => void;
  activeClerkName: string;
  autoAdvance: boolean;
  shortcutsEnabled: boolean;
  autoRouteEnabled: boolean;
  autoRouteEnabledAt?: string;
  autoRouteMinConfidence?: number;
  autoRouteRequireSignature?: boolean;
  refreshKey: number;
  isActiveView?: boolean;
}

type QueueFilter =
  | 'all'
  | 'urgent'
  | 'confidential'
  | 'unsigned'
  | 'unread'
  | 'low_confidence'
  | 'signed'
  | 'scans'
  | 'repeat'
  | 'auto_routed';
type FormatFilter = 'all' | 'pdf' | 'docx' | 'eml' | 'scan';
type SlaFilter =
  | 'all'
  | 'IMMEDIATE_24H'
  | 'FORWARDING_3D'
  | 'STANDARD_STATUTORY'
  | 'EXTENDED_OR_ETHICS';
type SigFilter = 'all' | 'digital' | 'handwritten' | 'unsigned' | 'tampered';
type UnifiedViewMode = 'original_file' | 'xray' | 'masked';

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

const FOLDER_TITLE_MAP: Record<DocFolder | 'all', string> = {
  inbox: 'Gələnlər',
  sent: 'Göndərilənlər',
  quarantine: 'Karantin',
  spam: 'Spam / Kənar',
  archive: 'Arxiv',
  all: 'Bütün sənədlər',
};

const FOLDER_BADGE_MAP: Record<DocFolder, { label: string; toneClass: string }> = {
  inbox: { label: 'Gələnlər', toneClass: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#DBEAFE]' },
  sent: { label: 'Göndərilənlər', toneClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  quarantine: { label: 'Karantin', toneClass: 'bg-red-50 text-red-700 border-red-200/80' },
  spam: { label: 'Spam', toneClass: 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]' },
  archive: { label: 'Arxiv', toneClass: 'bg-slate-100 text-slate-700 border-slate-200' },
};

function normalizeAzClient(input: string): string {
  return input
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .trim();
}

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

function computeDueDateIsoClient(workingDays: number, createdAtIso?: string | null): string {
  const start = createdAtIso
    ? new Date(createdAtIso)
    : new Date(Date.now() + 4 * 3600_000);
  const base = Number.isNaN(start.getTime()) ? new Date(Date.now() + 4 * 3600_000) : start;
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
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
      title: 'Qanun 998-IIIQ, Maddə 2.1.6 — Xüsusi kateqoriyalı məlumat bulud AI-ya göndərilmir',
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
        ? 'ASAN imzalı'
        : doc.signature_status === 'digital_valid'
          ? 'Rəqəmsal imzalı'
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
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso.slice(0, 10);
  const diff = Date.now() - ts;
  if (diff >= 0 && diff < 120_000) return 'İndi';

  const bakuOffset = 4 * 3600_000;
  const bakuDate = new Date(ts + bakuOffset);
  const bakuNow = new Date(Date.now() + bakuOffset);
  const docDay = bakuDate.toISOString().slice(0, 10);
  const todayDay = bakuNow.toISOString().slice(0, 10);
  const yestDay = new Date(Date.now() + bakuOffset - 86_400_000).toISOString().slice(0, 10);

  if (docDay === todayDay) return formatShortTimeAz(iso);
  if (docDay === yestDay) return 'Dünən';
  const m = docDay.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}` : formatShortTimeAz(iso);
}

function HeaderFileIcon({ doc }: { doc: DocumentSummary }) {
  const fn = (doc.original_filename || '').toLowerCase();
  const mime = (doc.mime_type || '').toLowerCase();
  if (mime.includes('message/rfc822') || fn.endsWith('.eml')) {
    return <Mail size={15} strokeWidth={1.9} className="text-[#2563EB] shrink-0" />;
  }
  if (
    mime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|heic|heif|avif)$/.test(fn)
  ) {
    return <ImageIcon size={15} strokeWidth={1.9} className="text-emerald-600 shrink-0" />;
  }
  if (mime.includes('csv') || fn.endsWith('.csv') || fn.endsWith('.xlsx')) {
    return <FileSpreadsheet size={15} strokeWidth={1.9} className="text-emerald-700 shrink-0" />;
  }
  if (mime.includes('pdf') || fn.endsWith('.pdf')) {
    return <FileText size={15} strokeWidth={1.9} className="text-red-600 shrink-0" />;
  }
  return <FileText size={15} strokeWidth={1.9} className="text-[#2563EB] shrink-0" />;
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
  onOpenDoc,
  onCountsChange,
  onBusyChange,
  activeClerkName,
  autoAdvance,
  shortcutsEnabled,
  autoRouteEnabled,
  autoRouteEnabledAt = '',
  autoRouteMinConfidence = 85,
  autoRouteRequireSignature = false,
  refreshKey,
  isActiveView = true,
}: InboxWorkspaceProps) {
  const { appearance } = useAppearanceSettings();
  const isCompact = appearance.density === 'compact';

  const [responsiveTier, setResponsiveTier] = useState<'wide' | 'medium' | 'narrow'>('wide');
  const [mobilePane, setMobilePane] = useState<'queue' | 'document' | 'inspector'>('queue');
  const [inspectorDrawerOpen, setInspectorDrawerOpen] = useState(false);

  const [filter, setFilter] = useState<QueueFilter>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [slaFilter, setSlaFilter] = useState<SlaFilter>('all');
  const [sigFilter, setSigFilter] = useState<SigFilter>('all');
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [rawDocuments, setRawDocuments] = useState<DocumentSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [exitingDocId, setExitingDocId] = useState<string | null>(null);

  const [detailDoc, setDetailDoc] = useState<DocumentSummary | null>(null);
  const [repeatDoc, setRepeatDoc] = useState<{
    id: string;
    reg_number: string | null;
    folder?: DocFolder;
    created_at: string;
  } | null>(null);
  const [duplicateDoc, setDuplicateDoc] = useState<{
    id: string;
    original_filename: string;
  } | null>(null);

  const [viewMode, setViewMode] = useState<UnifiedViewMode>('original_file');
  const [summaryCollapsed, setSummaryCollapsed] = useState(appearance.defaultSummaryCollapsed);
  const [viewerZoom, setViewerZoom] = useState(100);
  const [readStateMap, setReadStateMap] = useState<Record<string, 'read' | 'unread'>>({});
  const isDocUnread = useCallback(
    (doc: DocumentSummary) => {
      const explicit = readStateMap[doc.id];
      if (explicit) return explicit === 'unread';
      return doc.folder === 'inbox';
    },
    [readStateMap]
  );
  const documents = useMemo(
    () => (filter === 'unread' ? rawDocuments.filter((d) => isDocUnread(d)) : rawDocuments),
    [rawDocuments, filter, isDocUnread]
  );
  const filterStripRef = useRef<HTMLDivElement>(null);
  const [filterScrollState, setFilterScrollState] = useState({ left: false, right: false });
  const [contextMenu, setContextMenu] = useState<{
    doc: DocumentSummary;
    x: number;
    y: number;
  } | null>(null);
  const [infoModalDoc, setInfoModalDoc] = useState<DocumentSummary | null>(null);

  // Batch multi-select state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchUnitMenuOpen, setBatchUnitMenuOpen] = useState(false);
  const [batchUnitSearch, setBatchUnitSearch] = useState('');
  const [batchConfirmDelete, setBatchConfirmDelete] = useState(false);
  const lastToggledIdRef = useRef<string | null>(null);
  const batchUnitMenuRef = useRef<HTMLDivElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);

  // Right inspector draft state (controlled stays silently true for DB/AzDOC compatibility)
  const [finalUnitId, setFinalUnitId] = useState('unit-smis');
  const [coExecutors, setCoExecutors] = useState<string[]>([]);
  const [slaTier, setSlaTier] = useState<SlaTier>('STANDARD_STATUTORY');
  const [executionType, setExecutionType] = useState<ExecutionType>('Cavab hazırlanmalı');
  const [derkenarAz, setDerkenarAz] = useState('');
  const [derkenarDirty, setDerkenarDirty] = useState(false);
  const [hasUserEditedRouting, setHasUserEditedRouting] = useState(false);

  // Popovers & UI state
  const [unitMenuOpen, setUnitMenuOpen] = useState(false);
  const [unitSearch, setUnitSearch] = useState('');
  const [coMenuOpen, setCoMenuOpen] = useState(false);
  const [coSearch, setCoSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    regNumber?: string;
    unitId?: string;
    docId?: string;
  } | null>(null);

  const unitMenuRef = useRef<HTMLDivElement>(null);
  const coMenuRef = useRef<HTMLDivElement>(null);
  const syncedDocKeyRef = useRef<string | null>(null);
  const folderCacheRef = useRef<Map<string, DocumentSummary[]>>(new Map());
  const selectedDocIdRef = useRef<string | null>(selectedDocId);
  selectedDocIdRef.current = selectedDocId;
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;
  const exitingDocIdRef = useRef<string | null>(exitingDocId);
  exitingDocIdRef.current = exitingDocId;
  const loadingListRef = useRef(loadingList);
  loadingListRef.current = loadingList;
  const isActiveViewRef = useRef(isActiveView);
  isActiveViewRef.current = isActiveView;
  const fetchSeqRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const prevFilterResetSeqRef = useRef(filterResetSeq);

  // 3-tier responsive breakpoint listener: Wide (>=1280px), Medium (900-1279px), Narrow (<900px)
  useEffect(() => {
    const computeTier = () => {
      const w = window.innerWidth;
      if (w >= 1280) {
        setResponsiveTier('wide');
        setInspectorDrawerOpen(false);
      } else if (w >= 900) {
        setResponsiveTier('medium');
      } else {
        setResponsiveTier('narrow');
        setInspectorDrawerOpen(false);
      }
    };
    computeTier();
    window.addEventListener('resize', computeTier);
    return () => window.removeEventListener('resize', computeTier);
  }, []);

  // Sync default summary collapsed preference when changed in Settings -> Görünüş
  useEffect(() => {
    setSummaryCollapsed(appearance.defaultSummaryCollapsed);
  }, [appearance.defaultSummaryCollapsed]);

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

  useEffect(() => {
    if (prevFilterResetSeqRef.current === filterResetSeq) return;
    prevFilterResetSeqRef.current = filterResetSeq;
    folderCacheRef.current.clear();
    setDetailDoc(null);
    setSelectedIds(new Set());
    setBatchUnitMenuOpen(false);
    setBatchConfirmDelete(false);
    setFilter('all');
    setFormatFilter('all');
    setSlaFilter('all');
    setSigFilter('all');
    setSearchQuery('');
    setDebouncedSearch('');
  }, [filterResetSeq]);

  // Clear batch selection when switching folders
  useEffect(() => {
    setSelectedIds(new Set());
    setBatchUnitMenuOpen(false);
    setBatchConfirmDelete(false);
    lastToggledIdRef.current = null;
  }, [folder]);

  // Keep selectedIds pruned to documents currently visible in the list
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(documents.map((d) => d.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [documents]);

  const selectedDocFromList = useMemo(
    () => documents.find((d) => d.id === selectedDocId) ?? null,
    [documents, selectedDocId]
  );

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
      activeDoc.folder !== 'archive' &&
      (activeDoc.folder === 'sent' ||
        activeDoc.status === 'sent_to_azdoc' ||
        activeDoc.status === 'in_progress' ||
        activeDoc.status === 'completed')
  );

  const isDefaultFilterState =
    filter === 'all' &&
    debouncedSearch === '' &&
    unitFilter === 'all' &&
    formatFilter === 'all' &&
    slaFilter === 'all' &&
    sigFilter === 'all' &&
    scope === 'all';

  // Background pre-warm of all folders for 0ms instant sidebar navigation
  const prewarmFolderCache = useCallback(async () => {
    try {
      const res = await fetch('/api/documents?folder=all', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const allDocs: DocumentSummary[] = Array.isArray(data.documents) ? data.documents : [];
      const buckets: Record<DocFolder | 'all', DocumentSummary[]> = {
        inbox: [],
        sent: [],
        quarantine: [],
        spam: [],
        archive: [],
        all: allDocs,
      };
      for (const d of allDocs) {
        if (buckets[d.folder]) {
          buckets[d.folder].push(d);
        }
      }
      (Object.keys(buckets) as Array<DocFolder | 'all'>).forEach((key) => {
        folderCacheRef.current.set(key, buckets[key]);
      });
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    prewarmFolderCache();
  }, [prewarmFolderCache, refreshKey]);

  const fetchDocuments = useCallback(
    async (silent = false) => {
      const seq = ++fetchSeqRef.current;
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      // Instant 0ms render from warm folder cache on default folder switch
      const cachedDocs = isDefaultFilterState ? folderCacheRef.current.get(folder) : undefined;
      const hadCache = Array.isArray(cachedDocs);
      if (hadCache && !silent) {
        setRawDocuments(cachedDocs);
        setLoadingList(false);
        const currentSelectedId = selectedDocIdRef.current;
        if (currentSelectedId && !cachedDocs.some((d) => d.id === currentSelectedId)) {
          onSelectDocId(null);
        }
      } else if (!silent) {
        setLoadingList(true);
      }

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
        setRawDocuments(docs);
        if (isDefaultFilterState) {
          folderCacheRef.current.set(folder, docs);
        }
        if (data.counts) {
          onCountsChange(data.counts);
        }
        const currentSelectedId = selectedDocIdRef.current;
        if (currentSelectedId && !docs.some((d) => d.id === currentSelectedId)) {
          onSelectDocId(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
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
      isDefaultFilterState,
      onCountsChange,
      onSelectDocId,
    ]
  );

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

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (
        isActiveViewRef.current &&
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

  useEffect(() => {
    setRepeatDoc(null);
    setDuplicateDoc(null);
    setActionError(null);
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

  // Sync inspector draft state ONLY when document ID or folder/status changes (never wipe active edits on background refresh!)
  useEffect(() => {
    if (!activeDoc) {
      syncedDocKeyRef.current = null;
      return;
    }
    const syncKey = `${activeDoc.id}:${activeDoc.folder}:${activeDoc.status}`;
    if (syncedDocKeyRef.current === syncKey) return;
    const isNewDoc = !syncedDocKeyRef.current?.startsWith(`${activeDoc.id}:`);
    syncedDocKeyRef.current = syncKey;

    setFinalUnitId(activeDoc.final_unit_id);
    setCoExecutors(Array.isArray(activeDoc.co_executors) ? activeDoc.co_executors : []);
    setSlaTier(activeDoc.sla_tier);
    setExecutionType(activeDoc.execution_type || 'Cavab hazırlanmalı');
    setDerkenarAz(activeDoc.derkenar_az || '');
    setDerkenarDirty(false);
    setHasUserEditedRouting(false);
    setUnitMenuOpen(false);
    setCoMenuOpen(false);
    setActionError(null);

    if (isNewDoc) {
      // Unified default across ALL document formats: show the real original document first!
      setViewMode('original_file');
      setViewerZoom(100);
    }
  }, [activeDoc]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('relay_read_state_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, 'read' | 'unread'>;
        if (parsed && typeof parsed === 'object') {
          setReadStateMap(parsed);
        }
      }
    } catch {
      // ignore storage failure
    }
  }, []);

  const persistReadState = useCallback((next: Record<string, 'read' | 'unread'>) => {
    setReadStateMap(next);
    try {
      window.localStorage.setItem('relay_read_state_v1', JSON.stringify(next));
    } catch {
      // ignore storage failure
    }
  }, []);

  const updateFilterStripScroll = useCallback(() => {
    const el = filterStripRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setFilterScrollState((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right }
    );
  }, []);

  useEffect(() => {
    const el = filterStripRef.current;
    if (!el) return;
    updateFilterStripScroll();
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
        updateFilterStripScroll();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', updateFilterStripScroll);
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', updateFilterStripScroll);
    };
  }, [updateFilterStripScroll, responsiveTier]);

  const handleSelectRow = useCallback(
    (docId: string) => {
      if (readStateMap[docId] !== 'read') {
        persistReadState({ ...readStateMap, [docId]: 'read' });
      }
      onSelectDocId(docId);
      if (responsiveTier === 'narrow') {
        setMobilePane('document');
      }
    },
    [readStateMap, persistReadState, onSelectDocId, responsiveTier]
  );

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

  // Outside click & Escape close popovers / clear batch selection
  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (unitMenuRef.current && !unitMenuRef.current.contains(e.target as Node)) {
        setUnitMenuOpen(false);
      }
      if (coMenuRef.current && !coMenuRef.current.contains(e.target as Node)) {
        setCoMenuOpen(false);
      }
      if (batchUnitMenuRef.current && !batchUnitMenuRef.current.contains(e.target as Node)) {
        setBatchUnitMenuOpen(false);
      }
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setAdvancedFiltersOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [data-modal-open="true"]')) {
          return;
        }
        setUnitMenuOpen(false);
        setCoMenuOpen(false);
        setBatchUnitMenuOpen(false);
        setAdvancedFiltersOpen(false);
        setBatchConfirmDelete(false);
        setInspectorDrawerOpen(false);
        setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onEscape);
    };
  }, []);

  const toggleSelectDoc = useCallback(
    (docId: string, shiftKey: boolean) => {
      setBatchConfirmDelete(false);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastToggledIdRef.current) {
          const idxA = documents.findIndex((d) => d.id === lastToggledIdRef.current);
          const idxB = documents.findIndex((d) => d.id === docId);
          if (idxA !== -1 && idxB !== -1) {
            const shouldSelect = !prev.has(docId);
            const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
            for (let i = start; i <= end; i++) {
              if (shouldSelect) next.add(documents[i].id);
              else next.delete(documents[i].id);
            }
            return next;
          }
        }
        if (next.has(docId)) next.delete(docId);
        else next.add(docId);
        return next;
      });
      lastToggledIdRef.current = docId;
    },
    [documents]
  );

  const handleToggleSelectAll = useCallback(() => {
    setBatchConfirmDelete(false);
    setBatchUnitMenuOpen(false);
    setSelectedIds((prev) => {
      if (documents.length > 0 && prev.size === documents.length) {
        return new Set();
      }
      return new Set(documents.map((d) => d.id));
    });
  }, [documents]);

  const handleBatchToggleRead = useCallback(
    (targetDocs: DocumentSummary[], markAsRead: boolean) => {
      if (targetDocs.length === 0) return;
      const nextMap: Record<string, 'read' | 'unread'> = { ...readStateMap };
      for (const d of targetDocs) {
        nextMap[d.id] = markAsRead ? 'read' : 'unread';
      }
      persistReadState(nextMap);
      setSelectedIds(new Set());
      setBatchConfirmDelete(false);
      setToast({
        message: markAsRead
          ? `${targetDocs.length} sənəd oxunmuş kimi qeyd edildi`
          : `${targetDocs.length} sənəd oxunmamış kimi qeyd edildi`,
      });
    },
    [readStateMap, persistReadState]
  );

  const runBatchOperation = useCallback(
    async (
      action:
        | 'approve'
        | 'archive_doc'
        | 'mark_spam'
        | 'release_quarantine'
        | 'restore_to_inbox'
        | 'restore_from_archive'
        | 'reassign_unit'
        | 'delete_doc',
      targetIds: string[],
      unitId?: string
    ) => {
      if (submitting || targetIds.length === 0) return;
      setSubmitting(true);
      setActionError(null);
      setBatchUnitMenuOpen(false);
      setBatchConfirmDelete(false);
      try {
        const res = await fetch('/api/documents/batch', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ids: targetIds,
            action,
            unit_id: unitId,
            actor: activeClerkName,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          processed_count?: number;
          skipped_count?: number;
          processed_ids?: string[];
          reg_numbers?: string[];
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setActionError(data.error || 'Toplu əməliyyat icra edilmədi');
          return;
        }

        const count = data.processed_count ?? 0;
        const processedSet = new Set(data.processed_ids ?? []);
        setSelectedIds(new Set());
        folderCacheRef.current.clear();

        if (selectedDocId && processedSet.has(selectedDocId)) {
          setDetailDoc(null);
          syncedDocKeyRef.current = null;
        }

        await fetchDocuments(true);
        prewarmFolderCache();

        if (action === 'approve') {
          const regs = data.reg_numbers ?? [];
          const regSuffix =
            regs.length === 1
              ? ` (№ ${regs[0]})`
              : regs.length > 1
                ? ` (№ ${regs[0]} – ${regs[regs.length - 1]})`
                : '';
          setToast({ message: `${count} sənəd AzDOC-a göndərildi${regSuffix}` });
        } else if (action === 'reassign_unit' && unitId) {
          setToast({
            message: `${count} sənəd yenidən yönləndirildi: ${getShortUnitNameClient(unitId)}`,
          });
        } else if (action === 'archive_doc') {
          setToast({ message: `${count} sənəd Arxiv qovluğuna köçürüldü` });
        } else if (action === 'mark_spam') {
          setToast({ message: `${count} sənəd Spam qovluğuna köçürüldü` });
        } else if (action === 'release_quarantine') {
          setToast({ message: `${count} sənəd karantindən Gələnlərə çıxarıldı` });
        } else if (action === 'restore_to_inbox') {
          setToast({ message: `${count} sənəd Gələnlərə qaytarıldı` });
        } else if (action === 'restore_from_archive') {
          setToast({ message: `${count} sənəd arxivdən geri qaytarıldı` });
        } else if (action === 'delete_doc') {
          setToast({ message: `${count} sənəd silindi` });
        }
      } catch {
        setActionError('Şəbəkə xətası — yenidən cəhd edin');
      } finally {
        setSubmitting(false);
      }
    },
    [activeClerkName, fetchDocuments, prewarmFolderCache, selectedDocId, submitting]
  );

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
        onSelectDocId(null);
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
      activeDoc.folder === 'archive' ||
      finalUnitId === 'out-of-scope-spam'
    ) {
      return;
    }
    setSubmitting(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(activeDoc.id)}/approve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          final_unit_id: finalUnitId,
          co_executors: coExecutors,
          sla_tier: slaTier,
          execution_type: executionType,
          controlled: true,
          derkenar_az: derkenarAz,
          actor: activeClerkName,
        }),
      });
      let data: {
        ok?: boolean;
        reg_number?: string;
        document?: { final_unit_id?: string };
        error?: string;
      } = {};
      try {
        data = await res.json();
      } catch {
        data = { error: `Server cavabı oxunmadı (${res.status})` };
      }
      if (!res.ok || !data.ok) {
        setActionError(data.error || 'Sənəd göndərilərkən xəta baş verdi');
        return;
      }
      setToast({
        message: `№ ${data.reg_number || '—'} göndərildi`,
        regNumber: data.reg_number,
        unitId: data.document?.final_unit_id || finalUnitId,
        docId: activeDoc.id,
      });
      setExitingDocId(activeDoc.id);
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      setExitingDocId(null);
      setInspectorDrawerOpen(false);
      advanceAfterAction(activeDoc.id);
      await fetchDocuments(true);
      prewarmFolderCache();
    } catch {
      setActionError('Şəbəkə xətası — yenidən cəhd edin');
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
    derkenarAz,
    activeClerkName,
    advanceAfterAction,
    fetchDocuments,
    prewarmFolderCache,
  ]);

  const handleDocAction = useCallback(
    async (
      action:
        | 'mark_spam'
        | 'release_quarantine'
        | 'restore_to_inbox'
        | 'archive_doc'
        | 'restore_from_archive'
    ) => {
      if (!activeDoc || submitting) return;
      setSubmitting(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(activeDoc.id)}/action`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, actor: activeClerkName }),
        });
        let data: { ok?: boolean; error?: string; document?: DocumentSummary } = {};
        try {
          data = await res.json();
        } catch {
          data = { error: `Server cavabı oxunmadı (${res.status})` };
        }
        if (!res.ok || !data.ok) {
          setActionError(data.error || 'Əməliyyat icra edilmədi');
          return;
        }
        setExitingDocId(activeDoc.id);
        await new Promise((resolve) => window.setTimeout(resolve, 180));
        setExitingDocId(null);

        if (action === 'release_quarantine' || action === 'restore_to_inbox') {
          setDetailDoc(null);
          syncedDocKeyRef.current = null;
          onUnitFilterChange('all');
          setFilter('all');
          setFormatFilter('all');
          setSlaFilter('all');
          setSigFilter('all');
          setSearchQuery('');
          setDebouncedSearch('');
          if (folder === 'all' || folder === 'inbox') {
            onSelectDocId(activeDoc.id);
            await fetchDocuments(true);
          } else {
            onFolderChange('inbox');
          }
          setToast({ message: 'Sənəd Gələnlər qovluğuna qaytarıldı' });
        } else if (action === 'archive_doc') {
          advanceAfterAction(activeDoc.id);
          await fetchDocuments(true);
          setToast({ message: 'Sənəd Arxiv qovluğuna köçürüldü' });
        } else if (action === 'restore_from_archive') {
          const targetFolder = data.document?.folder || 'inbox';
          advanceAfterAction(activeDoc.id);
          await fetchDocuments(true);
          setToast({
            message:
              targetFolder === 'sent'
                ? 'Sənəd Göndərilənlərə qaytarıldı'
                : 'Sənəd Gələnlərə qaytarıldı',
          });
        } else {
          advanceAfterAction(activeDoc.id);
          await fetchDocuments(true);
          setToast({ message: 'Sənəd Spam qovluğuna köçürüldü' });
        }
        setInspectorDrawerOpen(false);
        prewarmFolderCache();
      } catch {
        setActionError('Şəbəkə xətası — yenidən cəhd edin');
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
      onUnitFilterChange,
      advanceAfterAction,
      fetchDocuments,
      prewarmFolderCache,
    ]
  );

  const handleCopyDerkenar = useCallback(async () => {
    const textToCopy = isSentDoc || activeDoc?.folder === 'archive' ? activeDoc?.derkenar_az || '' : derkenarAz;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked
    }
  }, [isSentDoc, activeDoc, derkenarAz]);

  const handleRowMenuAction = useCallback(
    async (targetDoc: DocumentSummary, action: DocumentContextAction) => {
      if (action.type === 'show_info') {
        setInfoModalDoc(targetDoc);
        return;
      }

      if (action.type === 'toggle_unread') {
        const nextUnread = !isDocUnread(targetDoc);
        persistReadState({
          ...readStateMap,
          [targetDoc.id]: nextUnread ? 'unread' : 'read',
        });
        setToast({
          message: nextUnread ? 'Oxunmamış kimi qeyd edildi' : 'Oxunmuş kimi qeyd edildi',
        });
        return;
      }

      if (action.type === 'open_tab') {
        window.open(
          `/api/documents/${encodeURIComponent(targetDoc.id)}/preview?raw=1`,
          '_blank',
          'noopener,noreferrer'
        );
        return;
      }

      if (action.type === 'download') {
        const a = document.createElement('a');
        a.href = `/api/documents/${encodeURIComponent(targetDoc.id)}/preview?raw=1&download=1`;
        a.download = targetDoc.original_filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }

      if (action.type === 'copy_derkenar') {
        const text =
          targetDoc.id === activeDoc?.id && !isSentDoc && activeDoc?.folder !== 'archive'
            ? derkenarAz
            : targetDoc.derkenar_az;
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          setToast({ message: 'Dərkənar kopyalandı' });
        } catch {
          // clipboard blocked
        }
        return;
      }

      if (action.type === 'open_azdoc') {
        window.open(
          `/azdoc-sandbox?unit_id=${encodeURIComponent(targetDoc.final_unit_id)}&doc_id=${encodeURIComponent(targetDoc.id)}`,
          '_blank',
          'noopener,noreferrer'
        );
        return;
      }

      if (submitting) return;

      if (action.type === 'approve') {
        if (targetDoc.id === activeDoc?.id) {
          await handleApprove();
          return;
        }
        setSubmitting(true);
        setActionError(null);
        try {
          const res = await fetch(`/api/documents/${encodeURIComponent(targetDoc.id)}/approve`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              final_unit_id: targetDoc.final_unit_id,
              co_executors: Array.isArray(targetDoc.co_executors) ? targetDoc.co_executors : [],
              sla_tier: targetDoc.sla_tier,
              execution_type: targetDoc.execution_type || 'Cavab hazırlanmalı',
              controlled: true,
              derkenar_az: targetDoc.derkenar_az,
              actor: activeClerkName,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            reg_number?: string;
            document?: { final_unit_id?: string };
            error?: string;
          };
          if (!res.ok || !data.ok) {
            setActionError(data.error || 'Sənəd göndərilərkən xəta baş verdi');
            return;
          }
          setToast({
            message: `№ ${data.reg_number || '—'} göndərildi`,
            regNumber: data.reg_number,
            unitId: data.document?.final_unit_id || targetDoc.final_unit_id,
            docId: targetDoc.id,
          });
          setExitingDocId(targetDoc.id);
          await new Promise((resolve) => window.setTimeout(resolve, 180));
          setExitingDocId(null);
          if (targetDoc.id === selectedDocId) {
            advanceAfterAction(targetDoc.id);
          }
          await fetchDocuments(true);
          prewarmFolderCache();
        } catch {
          setActionError('Şəbəkə xətası — yenidən cəhd edin');
        } finally {
          setSubmitting(false);
        }
        return;
      }

      if (action.type === 'reassign_unit') {
        setSubmitting(true);
        setActionError(null);
        try {
          const res = await fetch(`/api/documents/${encodeURIComponent(targetDoc.id)}/action`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'reassign_unit',
              unit_id: action.unitId,
              actor: activeClerkName,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            document?: DocumentSummary;
            error?: string;
          };
          if (!res.ok || !data.ok) {
            setActionError(data.error || 'Bölmə dəyişdirilmədi');
            return;
          }
          if (data.document && targetDoc.id === selectedDocId) {
            syncedDocKeyRef.current = null;
            setDetailDoc(data.document);
          }
          await fetchDocuments(true);
          prewarmFolderCache();
          setToast({ message: `İcraçı bölmə yeniləndi: ${getShortUnitNameClient(action.unitId)}` });
        } catch {
          setActionError('Şəbəkə xətası — yenidən cəhd edin');
        } finally {
          setSubmitting(false);
        }
        return;
      }

      if (action.type === 'reprocess_doc') {
        setSubmitting(true);
        setActionError(null);
        setToast({ message: 'Sənəd AI ilə yenidən analiz edilir...' });
        try {
          const res = await fetch(`/api/documents/${encodeURIComponent(targetDoc.id)}/action`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'reprocess_doc',
              actor: activeClerkName,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            document?: DocumentSummary;
            error?: string;
          };
          if (!res.ok || !data.ok) {
            setActionError(data.error || 'Yenidən analiz alınmadı');
            return;
          }
          if (data.document && targetDoc.id === selectedDocId) {
            syncedDocKeyRef.current = null;
            setDetailDoc(data.document);
          }
          await fetchDocuments(true);
          prewarmFolderCache();
          setToast({ message: 'AI analizi yeniləndi' });
        } catch {
          setActionError('Şəbəkə xətası — yenidən cəhd edin');
        } finally {
          setSubmitting(false);
        }
        return;
      }

      // Folder transfer or delete action on any targetDoc
      const apiAction = action.type;
      setSubmitting(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(targetDoc.id)}/action`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: apiAction, actor: activeClerkName }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          document?: DocumentSummary;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setActionError(data.error || 'Əməliyyat icra edilmədi');
          return;
        }
        setExitingDocId(targetDoc.id);
        await new Promise((resolve) => window.setTimeout(resolve, 180));
        setExitingDocId(null);

        if (targetDoc.id === selectedDocId) {
          setDetailDoc(null);
          syncedDocKeyRef.current = null;
          advanceAfterAction(targetDoc.id);
        }
        await fetchDocuments(true);
        prewarmFolderCache();

        if (apiAction === 'delete_doc') {
          setToast({ message: 'Sənəd silindi' });
        } else if (apiAction === 'archive_doc') {
          setToast({ message: 'Sənəd Arxiv qovluğuna köçürüldü' });
        } else if (apiAction === 'mark_spam') {
          setToast({ message: 'Sənəd Spam qovluğuna köçürüldü' });
        } else if (apiAction === 'release_quarantine' || apiAction === 'restore_to_inbox') {
          setToast({ message: 'Sənəd Gələnlər qovluğuna qaytarıldı' });
        } else if (apiAction === 'restore_from_archive') {
          const dest = data.document?.folder || 'inbox';
          setToast({
            message:
              dest === 'sent'
                ? 'Sənəd Göndərilənlərə qaytarıldı'
                : 'Sənəd Gələnlərə qaytarıldı',
          });
        }
      } catch {
        setActionError('Şəbəkə xətası — yenidən cəhd edin');
      } finally {
        setSubmitting(false);
      }
    },
    [
      activeDoc,
      activeClerkName,
      advanceAfterAction,
      derkenarAz,
      fetchDocuments,
      handleApprove,
      isDocUnread,
      isSentDoc,
      persistReadState,
      prewarmFolderCache,
      readStateMap,
      selectedDocId,
      submitting,
    ]
  );

  // Keyboard shortcuts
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
          activeDoc.folder === 'archive' ||
          finalUnitId === 'out-of-scope-spam'
        ) {
          return;
        }
        e.preventDefault();
        handleApprove();
        return;
      }

      if (isEditing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowDown' && documents.length > 0) {
        e.preventDefault();
        const curIdx = documents.findIndex((d) => d.id === selectedDocId);
        const nextIdx = curIdx < 0 ? 0 : Math.min(documents.length - 1, curIdx + 1);
        const nextId = documents[nextIdx].id;
        onSelectDocId(nextId);
        document
          .querySelector(`[data-testid="queue-item-${nextId}"]`)
          ?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp' && documents.length > 0) {
        e.preventDefault();
        const curIdx = documents.findIndex((d) => d.id === selectedDocId);
        const prevIdx = curIdx <= 0 ? 0 : curIdx - 1;
        const prevId = documents[prevIdx].id;
        onSelectDocId(prevId);
        document
          .querySelector(`[data-testid="queue-item-${prevId}"]`)
          ?.scrollIntoView({ block: 'nearest' });
      } else if ((e.key === 'm' || e.key === 'M') && activeDoc) {
        e.preventDefault();
        setViewMode((prev) => (prev === 'masked' ? 'original_file' : 'masked'));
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
    const q = normalizeAzClient(unitSearch);
    return BDU_OFFICIAL_UNITS.filter((u) => {
      if (!q) return true;
      return (
        normalizeAzClient(u.name_az).includes(q) || normalizeAzClient(u.name_en).includes(q)
      );
    });
  }, [unitSearch]);

  const filteredCoUnits = useMemo(() => {
    const q = normalizeAzClient(coSearch);
    const m713Locked = activeDoc?.m713_conflict_lock === 1;
    const blockedId = activeDoc?.m713_blocked_unit_id;
    return BDU_OFFICIAL_UNITS.filter((u) => {
      if (u.id === finalUnitId) return false;
      if (coExecutors.includes(u.id)) return false;
      if (m713Locked && (u.id === blockedId || u.type === 'faculty')) return false;
      if (!q) return true;
      return (
        normalizeAzClient(u.name_az).includes(q) || normalizeAzClient(u.name_en).includes(q)
      );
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
      coChanged ||
      derkenarDirty
    );
  }, [activeDoc, finalUnitId, slaTier, executionType, coExecutors, derkenarDirty]);

  const filterChips: Array<{ id: QueueFilter; label: string; tip?: string }> = [
    { id: 'all', label: 'Hamısı' },
    {
      id: 'urgent',
      label: 'Təcili',
      tip: '24 saat (M.10.4) və ya 3 iş günü (M.7.10) ərzində icra edilməli təcili sənədlər',
    },
    {
      id: 'confidential',
      label: 'Məxfi',
      tip: 'Maddə 7.13 (etik şikayət kilidi) və Maddə 2.1.6 (yalnız lokal tibbi/psixoloji) sənədlər',
    },
    {
      id: 'unsigned',
      label: 'İmzasız',
      tip: 'Elektron və ya əlyazma imzası aşkarlanmayan sənədlər (Maddə 6.4)',
    },
    {
      id: 'unread',
      label: 'Oxunmamış',
      tip: 'Hələ açılıb baxılmamış sənədlər',
    },
    {
      id: 'low_confidence',
      label: 'AI <85%',
      tip: 'AI əminliyi 85%-dən aşağı olan və əl ilə yoxlama tələb edən sənədlər',
    },
    {
      id: 'signed',
      label: 'İmzalı',
      tip: 'SİMA, ASAN, rəqəmsal və ya əlyazma imzası təsdiqlənmiş sənədlər',
    },
    {
      id: 'scans',
      label: 'Skan',
      tip: 'Telefon skanı, kamera fotosu və əlyazma görüntülər (Kanal B)',
    },
    {
      id: 'repeat',
      label: 'Təkrar',
      tip: 'Təkrar müraciət və ya dublikat sənəd (Maddə 8.1.5)',
    },
    {
      id: 'auto_routed',
      label: 'Avto',
      tip: 'AI Avto-yönləndirmə ilə avtomatik AzDOC-a göndərilmiş sənədlər',
    },
  ];

  const activeAdvancedCount =
    (unitFilter !== 'all' ? 1 : 0) +
    (formatFilter !== 'all' ? 1 : 0) +
    (slaFilter !== 'all' ? 1 : 0) +
    (sigFilter !== 'all' ? 1 : 0);

  const hasActiveFilters =
    filter !== 'all' ||
    activeAdvancedCount > 0 ||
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

  const isSpoofedSender = Boolean(
    activeDoc?.fraud_flags?.some((f) => f.code === 'SPOOFED_SENDER')
  );

  const confidenceTone =
    (activeDoc?.ai_confidence ?? 0) >= 85
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
      : (activeDoc?.ai_confidence ?? 0) >= 60
        ? 'bg-amber-50 text-amber-700 border-amber-200/80'
        : 'bg-red-50 text-red-700 border-red-200/80';

  const summaryBrief = activeDoc?.summary_brief;
  const isLocalM216 = activeDoc?.special_category_m216 === 1;
  const isOfflineEngine = activeDoc?.ai_provider_tier === 'tier3_offline';
  const isManualReviewDoc = activeDoc?.status === 'needs_manual_review';

  const filteredBatchUnits = useMemo(() => {
    const q = normalizeAzClient(batchUnitSearch);
    return BDU_OFFICIAL_UNITS.filter((u) => {
      if (!q) return true;
      return (
        normalizeAzClient(u.name_az).includes(q) || normalizeAzClient(u.name_en).includes(q)
      );
    });
  }, [batchUnitSearch]);

  const selectedDocs = useMemo(
    () => documents.filter((d) => selectedIds.has(d.id)),
    [documents, selectedIds]
  );
  const allSelected = documents.length > 0 && selectedDocs.length === documents.length;
  const someSelected = selectedDocs.length > 0 && !allSelected;
  const approvableDocs = useMemo(
    () =>
      selectedDocs.filter(
        (d) =>
          d.folder === 'inbox' &&
          d.status !== 'sent_to_azdoc' &&
          d.status !== 'in_progress' &&
          d.status !== 'completed' &&
          (d.final_unit_id !== 'out-of-scope-spam' || d.m713_conflict_lock === 1)
      ),
    [selectedDocs]
  );
  const reassignableDocs = useMemo(
    () => selectedDocs.filter((d) => d.folder === 'inbox' && d.m713_conflict_lock !== 1),
    [selectedDocs]
  );
  const quarantineBatchDocs = useMemo(
    () => selectedDocs.filter((d) => d.folder === 'quarantine'),
    [selectedDocs]
  );
  const spamBatchDocs = useMemo(
    () => selectedDocs.filter((d) => d.folder === 'spam'),
    [selectedDocs]
  );
  const archiveBatchDocs = useMemo(
    () => selectedDocs.filter((d) => d.folder === 'archive'),
    [selectedDocs]
  );
  const archivableBatchDocs = useMemo(
    () => selectedDocs.filter((d) => d.folder !== 'archive'),
    [selectedDocs]
  );
  const spammableBatchDocs = useMemo(
    () =>
      selectedDocs.filter(
        (d) => (d.folder === 'inbox' || d.folder === 'quarantine') && !d.reg_number
      ),
    [selectedDocs]
  );
  const anySelectedUnread = useMemo(
    () => selectedDocs.some((d) => isDocUnread(d)),
    [selectedDocs, isDocUnread]
  );

  const showQueuePane = responsiveTier !== 'narrow' || mobilePane === 'queue';
  const showDocumentPane = responsiveTier !== 'narrow' || mobilePane === 'document';

  return (
    <div
      className={`flex-1 min-w-0 min-h-0 flex overflow-hidden bg-[#F3F4F6] ${
        responsiveTier === 'narrow' ? 'flex-col' : 'flex-row'
      }`}
    >
      {/* Narrow (<900px) Mobile Single-Pane Switcher */}
      {responsiveTier === 'narrow' && (
        <div
          data-testid="mobile-pane-switcher"
          className="h-11 shrink-0 bg-white border-b border-[#D1D5DB] px-2 flex items-center gap-1"
        >
          {(
            [
              { id: 'queue', label: `Siyahı (${documents.length})` },
              { id: 'document', label: 'Sənəd' },
              { id: 'inspector', label: 'Yönləndirmə' },
            ] as const
          ).map((tab) => {
            const active = mobilePane === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`mobile-tab-${tab.id}`}
                onClick={() => setMobilePane(tab.id)}
                className={`flex-1 h-8 rounded-lg text-[12.5px] font-medium transition-colors ${
                  active
                    ? 'bg-[#235789] text-white'
                    : 'text-[#475569] hover:bg-[#F1F5F9]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* PANE 1: Left Queue Column */}
      {showQueuePane && (
      <section
        className={`${
          responsiveTier === 'narrow'
            ? 'flex-1 w-full'
            : responsiveTier === 'medium'
              ? 'w-[256px] shrink-0 border-r border-[#D1D5DB]'
              : 'w-[304px] 2xl:w-[320px] shrink-0 border-r border-[#D1D5DB]'
        } bg-white flex flex-col min-h-0`}
      >
        {/* Clean Aligned Folder Header with Master Select-All Checkbox */}
        <div className="h-12 shrink-0 px-3.5 border-b border-[#D1D5DB] bg-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {folder === 'all' && (
              <Tooltip content="Bölmələr & SLA səhifəsinə qayıt" side="bottom">
                <Link
                  href="/departments"
                  className="p-1 -ml-1 rounded-md text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors shrink-0"
                >
                  <ArrowLeft size={15} strokeWidth={1.85} />
                </Link>
              </Tooltip>
            )}
            {documents.length > 0 && (
              <Tooltip
                content={allSelected ? 'Bütün seçimi ləğv et' : 'Hamısını seç (toplu əməliyyat)'}
                side="bottom"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={allSelected ? true : someSelected ? 'mixed' : false}
                  aria-label={allSelected ? 'Bütün seçimi ləğv et' : 'Hamısını seç'}
                  data-testid="batch-select-all-checkbox"
                  onClick={handleToggleSelectAll}
                  className={`h-4 w-4 rounded-[4px] border inline-flex items-center justify-center shrink-0 transition-colors ${
                    allSelected || someSelected
                      ? 'bg-[#235789] border-[#235789] text-white'
                      : 'bg-white border-[#94A3B8] hover:border-[#235789]'
                  }`}
                >
                  {allSelected ? (
                    <Check size={11} strokeWidth={2.75} />
                  ) : someSelected ? (
                    <Minus size={11} strokeWidth={2.75} />
                  ) : null}
                </button>
              </Tooltip>
            )}
            <h1 className="text-[14px] font-semibold text-[#0F172A] truncate">
              {FOLDER_TITLE_MAP[folder]}
            </h1>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[11.5px] font-semibold text-[#334155] tabular-nums shrink-0">
              {documents.length}
            </span>
          </div>

          {/* Clear Filters button — calm subtle text-pill, never black */}
          <Tooltip content="Aktiv filtrləri və axtarışı sıfırla" side="bottom">
            <button
              type="button"
              data-testid="filter-reset-btn"
              disabled={!hasActiveFilters}
              onClick={handleResetFilters}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                hasActiveFilters
                  ? 'bg-[#EDF3F9] text-[#1B456D] hover:bg-[#DCE7F3] cursor-pointer'
                  : 'text-[#94A3B8] cursor-default opacity-50'
              }`}
            >
              <RotateCcw size={12} strokeWidth={2} />
              <span>Təmizlə</span>
            </button>
          </Tooltip>
        </div>

        {/* Clean 2-Line Filter Bar: Unified Search+Filter Field + Strictly 1-Row 4-Tab Segmented Strip + Floating Popover */}
        <div
          ref={filterPopoverRef}
          className="relative px-3 py-2.5 border-b border-[#D1D5DB] space-y-2 shrink-0 bg-[#F8F9FA]"
        >
          {/* Row 1: Unified Search Field with Embedded Filter Icon Trigger (Placeholder NEVER clips) */}
          <div className="h-[34px] rounded-lg bg-white border border-[#CBD5E1] focus-within:border-[#235789] focus-within:ring-2 focus-within:ring-[#235789]/15 flex items-center pl-2.5 pr-1 gap-1.5 transition-shadow">
            <Search
              size={14}
              strokeWidth={1.8}
              className="text-[#94A3B8] shrink-0 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Axtar (ad, FİN, bölmə)..."
              className="flex-1 min-w-0 bg-transparent text-[12.5px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Axtarışı təmizlə"
                className="h-6 w-6 rounded-md inline-flex items-center justify-center text-[#94A3B8] hover:text-[#334155] hover:bg-[#F1F5F9] shrink-0"
              >
                <X size={13} />
              </button>
            )}
            <span className="h-4 w-px bg-[#E2E8F0] shrink-0" aria-hidden="true" />
            <Tooltip content={advancedFiltersOpen ? undefined : 'Ətraflı filtrlər'} side="bottom">
              <button
                type="button"
                data-testid="toggle-advanced-filters-btn"
                aria-label="Ətraflı filtrlər"
                onClick={() => setAdvancedFiltersOpen((v) => !v)}
                className={`h-6 px-1.5 rounded-md inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors focus:outline-none ${
                  advancedFiltersOpen || activeAdvancedCount > 0
                    ? 'bg-[#EDF3F9] text-[#235789]'
                    : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                <SlidersHorizontal size={13.5} strokeWidth={1.9} />
                {activeAdvancedCount > 0 && (
                  <span className="h-4 min-w-[16px] px-1 rounded-full bg-[#235789] text-white text-[10px] font-semibold inline-flex items-center justify-center tabular-nums">
                    {activeAdvancedCount}
                  </span>
                )}
              </button>
            </Tooltip>
          </div>

          {/* Row 2: Horizontally Scrollable 1-Row Segmented Strip (Same crisp pill sizing + extra one-tap filters to the right!) */}
          <div className="relative rounded-lg bg-[#E9EDF2] p-0.5 overflow-hidden">
            <div
              ref={filterStripRef}
              data-testid="queue-filter-strip"
              onScroll={updateFilterStripScroll}
              className="flex items-center gap-0.5 overflow-x-auto no-scrollbar scroll-smooth"
            >
              {filterChips.map((chip) => {
                const active = filter === chip.id;
                return (
                  <Tooltip key={chip.id} content={chip.tip} side="bottom" className="shrink-0">
                    <button
                      type="button"
                      data-testid={`quick-filter-${chip.id}`}
                      onClick={(e) => {
                        setFilter(chip.id);
                        e.currentTarget.scrollIntoView({
                          behavior: 'smooth',
                          inline: 'nearest',
                          block: 'nearest',
                        });
                      }}
                      className={`h-[26px] min-w-[58px] px-2.5 rounded-md text-[11.5px] whitespace-nowrap shrink-0 text-center transition-all ${
                        active
                          ? 'bg-white text-[#0F172A] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                          : 'text-[#475569] hover:text-[#0F172A] font-medium'
                      }`}
                    >
                      {chip.label}
                    </button>
                  </Tooltip>
                );
              })}
            </div>

            {filterScrollState.left && (
              <div className="absolute inset-y-0 left-0 flex items-center pl-0.5 pr-3 bg-gradient-to-r from-[#E9EDF2] via-[#E9EDF2]/95 to-transparent pointer-events-none">
                <button
                  type="button"
                  data-testid="filter-strip-scroll-left"
                  aria-label="Filtrləri sola sürüşdür"
                  onClick={() => {
                    filterStripRef.current?.scrollBy({ left: -150, behavior: 'smooth' });
                  }}
                  className="pointer-events-auto h-6 w-5 rounded-md inline-flex items-center justify-center text-[#475569] hover:text-[#0F172A] hover:bg-white/80 transition-colors"
                >
                  <ChevronLeft size={13} strokeWidth={2.2} />
                </button>
              </div>
            )}

            {filterScrollState.right && (
              <div className="absolute inset-y-0 right-0 flex items-center pr-0.5 pl-3 bg-gradient-to-l from-[#E9EDF2] via-[#E9EDF2]/95 to-transparent pointer-events-none">
                <button
                  type="button"
                  data-testid="filter-strip-scroll-right"
                  aria-label="Daha çox filtr göstər"
                  onClick={() => {
                    filterStripRef.current?.scrollBy({ left: 150, behavior: 'smooth' });
                  }}
                  className="pointer-events-auto h-6 w-5 rounded-md inline-flex items-center justify-center text-[#475569] hover:text-[#0F172A] hover:bg-white/80 transition-colors"
                >
                  <ChevronRight size={13} strokeWidth={2.2} />
                </button>
              </div>
            )}
          </div>

          {/* Active Advanced Filter Dismissible Tags (only visible when an advanced filter is active) */}
          {activeAdvancedCount > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {unitFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF3F9] border border-[#C5D7EA] text-[11px] font-medium text-[#1B456D] max-w-full">
                  <span className="truncate">Bölmə: {getShortUnitNameClient(unitFilter)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      onUnitFilterChange('all');
                      if (folder === 'all') {
                        onClearScope?.();
                        onFolderChange('inbox');
                      }
                    }}
                    aria-label="Bölmə filtrini sil"
                    className="hover:text-[#0F172A] shrink-0"
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
              {formatFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF3F9] border border-[#C5D7EA] text-[11px] font-medium text-[#1B456D]">
                  <span>Format: {formatFilter.toUpperCase()}</span>
                  <button
                    type="button"
                    onClick={() => setFormatFilter('all')}
                    aria-label="Format filtrini sil"
                    className="hover:text-[#0F172A]"
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
              {slaFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF3F9] border border-[#C5D7EA] text-[11px] font-medium text-[#1B456D]">
                  <span>
                    Müddət:{' '}
                    {slaFilter === 'IMMEDIATE_24H'
                      ? '24s'
                      : slaFilter === 'FORWARDING_3D'
                        ? '3g'
                        : slaFilter === 'STANDARD_STATUTORY'
                          ? '15g'
                          : '20–30g'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSlaFilter('all')}
                    aria-label="Müddət filtrini sil"
                    className="hover:text-[#0F172A]"
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
              {sigFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EDF3F9] border border-[#C5D7EA] text-[11px] font-medium text-[#1B456D]">
                  <span>İmza: {sigFilter}</span>
                  <button
                    type="button"
                    onClick={() => setSigFilter('all')}
                    aria-label="İmza filtrini sil"
                    className="hover:text-[#0F172A]"
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
            </div>
          )}

          {/* Floating Advanced Filters Popover (zero vertical layout shift!) */}
          <AnimatePresence>
            {advancedFiltersOpen && (
              <motion.div
                key="advanced-filters-popover"
                data-testid="advanced-filters-panel"
                initial={{ opacity: 0, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: 0.14 }}
                className="absolute left-2.5 right-2.5 top-[46px] z-30 rounded-xl bg-white border border-[#CBD5E1] shadow-[0_16px_38px_rgba(15,23,42,0.16)] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E2E8F0]">
                  <span className="text-[12px] font-semibold text-[#0F172A]">
                    Ətraflı filtrlər
                  </span>
                  <div className="flex items-center gap-2">
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="text-[11.5px] font-medium text-[#235789] hover:underline"
                      >
                        Sıfırla
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAdvancedFiltersOpen(false)}
                      aria-label="Filtr pəncərəsini bağla"
                      className="h-5 w-5 rounded inline-flex items-center justify-center text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>

                {/* Department Select */}
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#64748B] block">Bölmə</label>
                  <div className="relative">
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
                      className="w-full h-8 text-[12px] rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pl-2.5 pr-7 appearance-none truncate text-[#0F172A] focus:outline-none focus:border-[#235789] focus:bg-white transition-colors"
                    >
                      <option value="all">Bütün bölmələr</option>
                      {BDU_OFFICIAL_UNITS.map((u) => (
                        <option key={u.id} value={u.id}>
                          {getShortUnitNameClient(u.id)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={12}
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B]"
                    />
                  </div>
                </div>

                {/* Format + SLA Side by Side */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1 min-w-0">
                    <label className="text-[11px] font-medium text-[#64748B] block">Format</label>
                    <div className="relative">
                      <select
                        data-testid="filter-format-select"
                        aria-label="Format filtri"
                        value={formatFilter}
                        onChange={(e) => setFormatFilter(e.target.value as FormatFilter)}
                        className="w-full h-8 text-[12px] rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pl-2.5 pr-6 appearance-none truncate text-[#0F172A] focus:outline-none focus:border-[#235789] focus:bg-white transition-colors"
                      >
                        <option value="all">Hamısı</option>
                        <option value="pdf">PDF</option>
                        <option value="docx">Word</option>
                        <option value="eml">E-poçt</option>
                        <option value="scan">Skan / Foto</option>
                      </select>
                      <ChevronDown
                        size={12}
                        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1 min-w-0">
                    <label className="text-[11px] font-medium text-[#64748B] block">Müddət</label>
                    <div className="relative">
                      <select
                        data-testid="filter-sla-select"
                        aria-label="Müddət filtri"
                        value={slaFilter}
                        onChange={(e) => setSlaFilter(e.target.value as SlaFilter)}
                        className="w-full h-8 text-[12px] rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pl-2.5 pr-6 appearance-none truncate text-[#0F172A] focus:outline-none focus:border-[#235789] focus:bg-white transition-colors"
                      >
                        <option value="all">Hamısı</option>
                        <option value="IMMEDIATE_24H">24 saat</option>
                        <option value="FORWARDING_3D">3 iş günü</option>
                        <option value="STANDARD_STATUTORY">15 iş günü</option>
                        <option value="EXTENDED_OR_ETHICS">20–30 gün</option>
                      </select>
                      <ChevronDown
                        size={12}
                        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B]"
                      />
                    </div>
                  </div>
                </div>

                {/* Signature Select */}
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#64748B] block">İmza statusu</label>
                  <div className="relative">
                    <select
                      data-testid="filter-sig-select"
                      aria-label="İmza filtri"
                      value={sigFilter}
                      onChange={(e) => setSigFilter(e.target.value as SigFilter)}
                      className="w-full h-8 text-[12px] rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pl-2.5 pr-7 appearance-none truncate text-[#0F172A] focus:outline-none focus:border-[#235789] focus:bg-white transition-colors"
                    >
                      <option value="all">Bütün imzalar</option>
                      <option value="digital">SİMA / ASAN</option>
                      <option value="handwritten">Əlyazma imza</option>
                      <option value="unsigned">İmzasız</option>
                      <option value="tampered">İmza pozulub</option>
                    </select>
                    <ChevronDown
                      size={12}
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B]"
                    />
                  </div>
                </div>

                {/* AI Confidence <85% Toggle Row */}
                <button
                  type="button"
                  data-testid="filter-low-confidence-btn"
                  onClick={() =>
                    setFilter((prev) => (prev === 'low_confidence' ? 'all' : 'low_confidence'))
                  }
                  className={`w-full px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-[12px] transition-colors ${
                    filter === 'low_confidence'
                      ? 'bg-[#EDF3F9] border-[#B4CCE3] text-[#163A5F] font-medium'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155] hover:bg-[#F1F5F9]'
                  }`}
                >
                  <span>Yalnız AI əminliyi &lt;85%</span>
                  <span
                    className={`h-4 w-7 rounded-full inline-flex items-center p-0.5 transition-colors ${
                      filter === 'low_confidence'
                        ? 'bg-[#235789] justify-end'
                        : 'bg-[#CBD5E1] justify-start'
                    }`}
                  >
                    <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
                  </span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Archive Retention Note */}
        {folder === 'archive' && (
          <div className="px-3.5 py-2 bg-slate-50 border-b border-[#E5E7EB] text-[11.5px] text-slate-600 flex items-center gap-1.5 shrink-0">
            <Archive size={13} strokeWidth={1.75} className="text-slate-500 shrink-0" />
            <span>60+ günlük tamamlanmış sənədlər avtomatik arxivlənir</span>
          </div>
        )}

        {/* Document Queue List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0]">
          {loadingList && documents.length === 0 ? (
            <div className="p-6 text-center text-[12.5px] text-[#94A3B8]">Yüklənir...</div>
          ) : documents.length === 0 ? (
            <div className="p-8 text-center space-y-2.5">
              <Inbox size={26} strokeWidth={1.5} className="mx-auto text-[#CBD5E1]" />
              <div className="text-[12.5px] text-[#64748B]">
                {hasActiveFilters
                  ? 'Seçilmiş filtrlərə uyğun sənəd yoxdur'
                  : 'Bu qovluqda sənəd yoxdur'}
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[12px] font-medium text-[#2563EB]"
                >
                  <RotateCcw size={12} />
                  <span>Filtrləri təmizlə</span>
                </button>
              )}
            </div>
          ) : (
            documents.map((doc) => {
              const isSelected = doc.id === selectedDocId;
              const isChecked = selectedIds.has(doc.id);
              const unread = isDocUnread(doc);
              const menuOpenForRow = contextMenu?.doc.id === doc.id;
              const badge = getPrimaryBadge(doc, true);
              const subtitleUnit =
                doc.source_channel === 'mobile_scan'
                  ? 'Telefon skanı'
                  : getShortUnitNameClient(doc.final_unit_id);

              const slaShort = getSlaMetaClient(doc.sla_tier).short_az;
              const slaRight =
                doc.folder === 'spam'
                  ? 'Kənar'
                  : doc.folder === 'archive'
                    ? 'Arxiv'
                    : badge.label === '24 saat'
                      ? doc.attachments?.length > 0
                        ? `${doc.attachments.length} əlavə`
                        : ''
                      : slaShort;

              return (
                <div
                  key={doc.id}
                  role="button"
                  tabIndex={0}
                  data-testid={`queue-item-${doc.id}`}
                  data-unread={unread ? 'true' : 'false'}
                  data-checked={isChecked ? 'true' : 'false'}
                  data-density={isCompact ? 'compact' : 'comfortable'}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey) {
                      e.preventDefault();
                      toggleSelectDoc(doc.id, false);
                      return;
                    }
                    if (e.shiftKey && selectedIds.size > 0) {
                      e.preventDefault();
                      toggleSelectDoc(doc.id, true);
                      return;
                    }
                    handleSelectRow(doc.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectRow(doc.id);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ doc, x: e.clientX, y: e.clientY });
                  }}
                  className={`group relative w-full text-left transition-colors block border-l-[3px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#235789] ${
                    isCompact ? 'px-2.5 py-2' : 'px-3 py-3'
                  } ${
                    isChecked
                      ? 'bg-[#E4EBF3]/85 border-l-[#235789]'
                      : isSelected
                        ? 'bg-[#EDF3F9] border-l-[#235789]'
                        : menuOpenForRow
                          ? 'bg-[#F1F5F9] border-l-[#94A3B8]'
                          : unread
                            ? 'bg-white hover:bg-[#F8F9FA] border-l-transparent'
                            : 'bg-[#F8F9FA] hover:bg-[#F1F5F9]/80 border-l-transparent'
                  } ${exitingDocId === doc.id ? 'relay-row-exit' : ''}`}
                >
                  <div className="flex items-start gap-2">
                    {/* Batch Select Checkbox */}
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      aria-label={`${doc.original_filename} seç`}
                      data-testid={`queue-checkbox-${doc.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectDoc(doc.id, e.shiftKey);
                      }}
                      className={`mt-0.5 h-4 w-4 rounded-[4px] border inline-flex items-center justify-center shrink-0 transition-all ${
                        isChecked
                          ? 'bg-[#235789] border-[#235789] text-white opacity-100'
                          : selectedIds.size > 0
                            ? 'bg-white border-[#94A3B8] hover:border-[#235789] opacity-100'
                            : 'bg-white border-[#CBD5E1] opacity-65 group-hover:opacity-100 group-hover:border-[#64748B]'
                      }`}
                    >
                      {isChecked && <Check size={11} strokeWidth={2.75} />}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {unread && (
                            <span
                              data-testid={`unread-dot-${doc.id}`}
                              className="h-2 w-2 rounded-full bg-[#235789] shrink-0"
                            />
                          )}
                          <span
                            className={`text-[13px] truncate ${
                              unread
                                ? 'font-semibold text-[#0F172A]'
                                : 'font-normal text-[#475569]'
                            }`}
                          >
                            {doc.subject_title || doc.original_filename}
                          </span>
                        </div>

                        <div className="shrink-0 flex items-center gap-1">
                          <span className="text-[11px] text-[#64748B] whitespace-nowrap tabular-nums">
                            {formatQueueTime(doc.created_at)}
                          </span>
                          <button
                            type="button"
                            data-testid={`queue-menu-btn-${doc.id}`}
                            aria-label="Sənəd əməliyyatları"
                            title="Əməliyyatlar"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setContextMenu({
                                doc,
                                x: rect.right - 220,
                                y: rect.bottom + 4,
                              });
                            }}
                            className={`h-6 w-6 rounded-md inline-flex items-center justify-center transition-colors ${
                              menuOpenForRow
                                ? 'bg-[#E2E8F0] text-[#0F172A]'
                                : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/80'
                            }`}
                          >
                            <MoreHorizontal size={14} strokeWidth={2} />
                          </button>
                        </div>
                      </div>

                      {isCompact ? (
                        <div className="mt-1 flex items-center justify-between gap-1.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Tooltip content={badge.title} side="bottom">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium whitespace-nowrap shrink-0 ${badge.toneClass}`}
                              >
                                <BadgeIcon type={badge.icon} />
                                <span>{badge.label}</span>
                              </span>
                            </Tooltip>
                            {doc.auto_routed === 1 && (
                              <span
                                data-testid={`queue-auto-badge-${doc.id}`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10px] font-semibold whitespace-nowrap shrink-0"
                              >
                                <Zap size={9.5} strokeWidth={2.2} />
                                <span>Avto</span>
                              </span>
                            )}
                            <span className="text-[11px] text-[#64748B] truncate">{subtitleUnit}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {slaRight && (
                              <span className="text-[10.5px] text-[#64748B] whitespace-nowrap">
                                {slaRight}
                              </span>
                            )}
                            {folder === 'all' && FOLDER_BADGE_MAP[doc.folder] && (
                              <span
                                data-testid={`queue-folder-badge-${doc.id}`}
                                className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${FOLDER_BADGE_MAP[doc.folder].toneClass}`}
                              >
                                {FOLDER_BADGE_MAP[doc.folder].label}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="mt-0.5 text-[11.5px] text-[#64748B] truncate">
                            {doc.original_filename} · {subtitleUnit}
                          </div>

                          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                            <Tooltip content={badge.title} side="bottom">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap shrink-0 ${badge.toneClass}`}
                              >
                                <BadgeIcon type={badge.icon} />
                                <span>{badge.label}</span>
                              </span>
                            </Tooltip>
                            {doc.auto_routed === 1 && (
                              <span
                                data-testid={`queue-auto-badge-${doc.id}`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10.5px] font-semibold whitespace-nowrap shrink-0"
                              >
                                <Zap size={10} strokeWidth={2.2} />
                                <span>Avto</span>
                              </span>
                            )}
                            {slaRight && (
                              <span className="text-[11px] text-[#64748B] whitespace-nowrap shrink-0">
                                {slaRight}
                              </span>
                            )}
                            {folder === 'all' && FOLDER_BADGE_MAP[doc.folder] && (
                              <span
                                data-testid={`queue-folder-badge-${doc.id}`}
                                className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${FOLDER_BADGE_MAP[doc.folder].toneClass}`}
                              >
                                {FOLDER_BADGE_MAP[doc.folder].label}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
      )}

      {/* PANE 2: Center Reading Pane — Clean neutral architectural #F3F4F6 stage */}
      {showDocumentPane && (
      <section className="flex-1 min-w-0 flex flex-col bg-[#F3F4F6] min-h-0">
        {!activeDoc ? (
          <div
            data-testid="workspace-empty-state"
            className="flex-1 flex flex-col items-center justify-center p-8 text-center select-none"
          >
            <div className="h-12 w-12 rounded-2xl bg-white border border-[#D1D5DB] shadow-[0_2px_8px_rgba(15,23,42,0.05)] flex items-center justify-center mb-3.5 text-[#64748B]">
              <FileText size={22} strokeWidth={1.6} />
            </div>
            <h2 className="text-[15px] font-semibold text-[#1E293B]">
              {documents.length === 0
                ? 'Bu qovluqda sənəd yoxdur'
                : 'Sənəd seçilməyib'}
            </h2>
            <p className="mt-1 text-[13px] text-[#64748B] max-w-[340px] leading-relaxed">
              {documents.length === 0
                ? 'Yeni sənəd yükləmək üçün sol menyudan “Yüklə / Skan et” düyməsini sıxın və ya faylları pəncərəyə sürükləyin.'
                : 'Baxmaq, analiz etmək və yönləndirmək üçün sol siyahıdan istənilən sənədi seçin.'}
            </p>
            {documents.length > 0 && (
              <div className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-[#D1D5DB] text-[11.5px] text-[#64748B]">
                <span>{FOLDER_TITLE_MAP[folder]}:</span>
                <strong className="font-semibold text-[#0F172A] tabular-nums">
                  {documents.length} sənəd
                </strong>
                <span className="text-[#CBD5E1]">·</span>
                <span>Fayl sürükləyib buraxa bilərsiniz</span>
              </div>
            )}
            {autoRouteEnabled && folder === 'inbox' && (
              <div
                data-testid="empty-auto-route-badge"
                className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11.5px] font-medium text-emerald-800"
              >
                <Zap size={12} strokeWidth={2} className="text-emerald-600 shrink-0" />
                <span>
                  Avto-yönləndirmə aktivdir (≥{autoRouteMinConfidence}%) · Yalnız yeni gələn uyğun sənədlər birbaşa Göndərilənlərə düşür
                </span>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Ultra-Clean 1-Line Reading Header: ONLY File Icon + Full Filename | Crisp Light Segmented Tabs */}
            <div
              data-testid="reading-pane-header"
              className="h-12 shrink-0 bg-white border-b border-[#D1D5DB] px-3.5 flex items-center justify-between gap-3 min-w-0"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                <HeaderFileIcon doc={activeDoc} />
                <Tooltip content={activeDoc.original_filename} side="bottom" className="min-w-0">
                  <span
                    data-testid="reading-header-filename"
                    className="text-[13.5px] font-semibold text-[#0F172A] truncate"
                  >
                    {activeDoc.original_filename}
                  </span>
                </Tooltip>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* 100% Unified 3 Tabs with Crisp Elevated White Pill */}
                <div
                  data-testid="unified-view-tabs"
                  className="inline-flex items-center rounded-lg bg-[#E9EDF2] p-0.5 border border-[#D1D5DB]/80 shrink-0"
                >
                  {(
                    [
                      {
                        id: 'original_file' as const,
                        testId: 'view-mode-original-file',
                        label: 'Orijinal',
                        icon: Eye,
                        tip: 'Orijinal Sənəd — faylın dəyişdirilməmiş əsl görünüşü (PDF, Word, Skan, E-poçt)',
                      },
                      {
                        id: 'xray' as const,
                        testId: 'view-mode-original',
                        label: 'X-Ray',
                        icon: FileText,
                        tip: 'Mətn (X-Ray) — çıxarılmış mətn və AI qərarının əsaslandığı sarı ifadələr',
                      },
                      {
                        id: 'masked' as const,
                        testId: 'view-mode-masked',
                        label: 'Maskalanmış',
                        icon: Lock,
                        tip: isLocalM216
                          ? 'Qanun 998-IIIQ Maddə 2.1.6 — Bulud AI-ya 0 bayt göndərilib, lokal işlənib'
                          : 'Maskalanmış (AI) — bulud AI-ya göndərilməzdən əvvəl FİN, ad və əlaqə məlumatlarının lokalda gizlədilmiş forması',
                      },
                    ] as const
                  ).map((tab) => {
                    const active = viewMode === tab.id;
                    const TabIcon = tab.icon;
                    return (
                      <Tooltip key={tab.id} content={tab.tip} side="bottom">
                        <button
                          type="button"
                          data-testid={tab.testId}
                          onClick={() => setViewMode(tab.id)}
                          className={`relative px-2.5 py-1 rounded-md text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'text-[#0F172A] font-semibold'
                              : tab.id === 'masked' && isLocalM216
                                ? 'text-purple-700 hover:text-purple-900 font-medium'
                                : 'text-[#475569] hover:text-[#0F172A] font-medium'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="reading-mode-pill"
                              transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                              className="absolute inset-0 rounded-md bg-white shadow-[0_1px_2px_rgba(15,23,42,0.09)] border border-[#CBD5E1]/70"
                            />
                          )}
                          <TabIcon
                            size={12.5}
                            strokeWidth={1.9}
                            className={`relative z-10 shrink-0 ${
                              active ? 'text-[#235789]' : ''
                            }`}
                          />
                          <span className="relative z-10">{tab.label}</span>
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>

                {/* Medium Split-Screen (900px–1279px) Inspector Slide-Over Drawer Toggle */}
                {responsiveTier === 'medium' && (
                  <button
                    type="button"
                    data-testid="mobile-inspector-toggle"
                    onClick={() => setInspectorDrawerOpen((v) => !v)}
                    className={`h-8 px-2.5 rounded-lg border text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      inspectorDrawerOpen
                        ? 'bg-[#235789] border-[#235789] text-white'
                        : 'bg-white border-[#CBD5E1] text-[#0F172A] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    <PanelRightOpen size={14} strokeWidth={2} />
                    <span>Yönləndirmə</span>
                    {!isSentDoc && activeDoc.folder === 'inbox' && (
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10.5px] tabular-nums ${
                          inspectorDrawerOpen
                            ? 'bg-white/20 text-white'
                            : 'bg-[#EDF3F9] text-[#1B456D]'
                        }`}
                      >
                        {activeDoc.ai_confidence}%
                      </span>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Critical Forensic / Quarantine Alert Banner (only on active fraud/quarantine docs) */}
            {activeDoc.fraud_flags && activeDoc.fraud_flags.length > 0 ? (
              (() => {
                const primaryFlag = activeDoc.fraud_flags[0];
                return (
                  <div
                    data-testid="forensic-alert-banner"
                    className="bg-red-50 border-b border-red-200 px-4 py-2.5 flex items-start gap-2.5 shrink-0"
                  >
                    <ShieldAlert size={16} strokeWidth={1.85} className="text-red-600 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1 flex-1">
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
                        <code className="inline-block max-w-full break-words rounded bg-red-100/80 border border-red-200/80 px-2 py-0.5 font-mono text-[11px] text-red-900">
                          {primaryFlag.evidence_az}
                        </code>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : activeDoc.folder === 'quarantine' ? (
              <div className="bg-red-50 border-b border-red-200 px-4 py-2 flex items-center gap-2 text-[12.5px] text-red-800 shrink-0">
                <ShieldAlert size={15} strokeWidth={1.85} className="text-red-600 shrink-0" />
                <span className="truncate">
                  {activeDoc.injection_reason ||
                    'Şübhəli əmr və ya təhlükəsizlik siqnalı aşkarlandı — sənəd karantindədir.'}
                </span>
              </div>
            ) : null}

            {/* Reading Surface — Compact 2-Part Executive Brief + Real Original Document */}
            <div
              data-testid="reading-surface-scroll"
              className="flex-1 overflow-y-auto min-h-0 p-3.5 space-y-3"
            >
              {/* Compact 2-Part Executive Brief Card (Zero [AD_1] leaks, Zero dead column gaps) */}
              {summaryBrief && viewMode !== 'masked' && (
                <div
                  data-testid="ai-summary-card"
                  className={`max-w-[920px] mx-auto rounded-xl bg-white border shadow-[0_1px_3px_rgba(15,23,42,0.06)] overflow-hidden ${
                    activeDoc.folder === 'quarantine'
                      ? 'border-red-200'
                      : isLocalM216
                        ? 'border-purple-200'
                        : 'border-[#CBD5E1]'
                  }`}
                >
                  <div className="px-4 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        {isLocalM216 ? (
                          <>
                            <Lock size={13} strokeWidth={2} className="text-purple-600 shrink-0" />
                            <span className="text-[12px] font-semibold text-purple-800 whitespace-nowrap shrink-0">
                              Lokal xülasə · M.2.1.6
                            </span>
                          </>
                        ) : (
                          <>
                            <Sparkles size={13} strokeWidth={2} className="text-[#2563EB] shrink-0" />
                            <span className="text-[12px] font-semibold text-[#334155] whitespace-nowrap shrink-0">
                              Qısa xülasə
                            </span>
                          </>
                        )}
                        {summaryCollapsed && (
                          <span className="text-[12.5px] text-[#475569] truncate">
                            — {summaryBrief.headline_az}
                          </span>
                        )}
                      </div>

                      <Tooltip
                        content={summaryCollapsed ? 'Xülasəni aç' : 'Sənəd üçün daha çox yer aç'}
                        side="left"
                      >
                        <button
                          type="button"
                          data-testid="ai-summary-collapse-btn"
                          onClick={() => setSummaryCollapsed((v) => !v)}
                          aria-label={summaryCollapsed ? 'Xülasəni aç' : 'Xülasəni yığ'}
                          className="h-6 w-6 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] inline-flex items-center justify-center transition-colors shrink-0"
                        >
                          {summaryCollapsed ? (
                            <ChevronDown size={14} strokeWidth={2} />
                          ) : (
                            <ChevronUp size={14} strokeWidth={2} />
                          )}
                        </button>
                      </Tooltip>
                    </div>

                    <AnimatePresence initial={false}>
                      {!summaryCollapsed && (
                        <motion.p
                          key="summary-headline"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.16 }}
                          className="mt-1 text-[13.5px] leading-[1.52] text-[#0F172A] max-w-[84ch] overflow-hidden"
                        >
                          {summaryBrief.headline_az}
                        </motion.p>
                      )}
                    </AnimatePresence>
                  </div>

                  <AnimatePresence initial={false}>
                    {!summaryCollapsed && (
                      <motion.div
                        key="summary-meta-strip"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden border-t border-[#E2E8F0] bg-[#F8FAFC]"
                      >
                        <div className="px-4 py-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px]">
                          <div className="inline-flex items-baseline gap-1 min-w-0">
                            <span className="text-[#64748B] shrink-0">Kimdən:</span>
                            <span className="font-medium text-[#0F172A]">{summaryBrief.who_az}</span>
                          </div>
                          <div className="inline-flex items-baseline gap-1 min-w-0">
                            <span className="text-[#64748B] shrink-0">Müddət:</span>
                            <span className="font-medium text-[#0F172A] tabular-nums">
                              {summaryBrief.when_az}
                            </span>
                          </div>
                          <div className="inline-flex items-baseline gap-1 min-w-0">
                            <span className="text-[#64748B] shrink-0">Tələb:</span>
                            <span className="font-medium text-[#0F172A]">
                              {summaryBrief.action_az}
                            </span>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Animated Reading Tab Body */}
              <motion.div
                key={`${activeDoc.id}-${viewMode}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              >
              {/* View Tab 1: REAL Original Document (floating glass controls inside viewer) */}
              {viewMode === 'original_file' ? (
                <div className="max-w-[920px] mx-auto">
                  <OriginalDocumentViewer
                    doc={{
                      id: activeDoc.id,
                      original_filename: activeDoc.original_filename,
                      mime_type: activeDoc.mime_type,
                      processing_channel: activeDoc.processing_channel,
                      page_count: activeDoc.page_count,
                      subject_title: activeDoc.subject_title,
                      extracted_text_original: activeDoc.extracted_text_original,
                      attachments: activeDoc.attachments,
                      attachment_files: activeDoc.attachment_files,
                      status: activeDoc.status,
                      source_channel: activeDoc.source_channel,
                      is_spoofed_sender: isSpoofedSender,
                      file_sha256: activeDoc.file_sha256,
                    }}
                    theme="light"
                    hideToolbar
                    zoom={viewerZoom}
                    onZoomChange={setViewerZoom}
                  />
                </div>
              ) : viewMode === 'xray' ? (
                /* View Tab 2: Mətn (X-Ray) — Unified for ALL doc types (PDF, DOCX, EML, Scan OCR) */
                <div className="max-w-[920px] mx-auto bg-white rounded-xl border border-[#CBD5E1] shadow-sm overflow-hidden">
                  <div className="h-10 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12px] font-medium text-[#334155]">
                      <FileText size={14} strokeWidth={1.75} className="text-[#2563EB]" />
                      <span>
                        {activeDoc.processing_channel === 'B'
                          ? 'Oxunmuş mətn (OCR · X-Ray)'
                          : 'Çıxarılmış mətn (X-Ray)'}
                      </span>
                    </div>
                    <span className="text-[11.5px] text-[#64748B]">
                      Sarı işarələr AI qərarının əsaslandığı ifadələrdir
                    </span>
                  </div>

                  <div className="px-8 py-7 text-[14px] leading-[1.7] text-[#111827] whitespace-pre-wrap">
                    {((activeDoc.attachment_files && activeDoc.attachment_files.length > 0) ||
                      (activeDoc.attachments && activeDoc.attachments.length > 0)) && (
                      <div className="mb-4 pb-3 border-b border-[#E2E8F0] flex flex-wrap items-center gap-2">
                        {(activeDoc.attachment_files && activeDoc.attachment_files.length > 0
                          ? activeDoc.attachment_files.map((f) => ({
                              index: f.index,
                              filename: f.filename,
                            }))
                          : (activeDoc.attachments || []).map((name, idx) => ({
                              index: idx,
                              filename: name,
                            }))
                        ).map((att) => {
                          const attUrl = `/api/documents/${encodeURIComponent(activeDoc.id)}/attachments/${att.index}`;
                          return (
                            <div
                              key={`${att.filename}-${att.index}`}
                              className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-[#1E293B] text-[11.5px] font-medium"
                            >
                              <Paperclip size={11.5} strokeWidth={1.9} className="text-[#2563EB] shrink-0" />
                              <span className="max-w-[200px] truncate">{att.filename}</span>
                              <a
                                href={attUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[10.5px] text-[#2563EB] hover:bg-[#EFF6FF]"
                              >
                                <ExternalLink size={10} />
                                <span>Aç</span>
                              </a>
                              <a
                                href={`${attUrl}?download=1`}
                                download={att.filename}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[10.5px] text-[#334155] hover:bg-[#F1F5F9]"
                              >
                                <Download size={10} />
                                <span>Yüklə</span>
                              </a>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {renderHighlightedDocumentText(
                      activeDoc.extracted_text_original,
                      activeDoc.evidence_quotes,
                      false
                    )}
                  </div>

                  {/* Unified Signature Footer inside X-Ray */}
                  <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2 text-[12px]">
                    {activeDoc.signature_status === 'handwritten_detected' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                        <CheckCircle2 size={14} strokeWidth={1.85} />
                        <span>Əlyazma imza aşkarlandı</span>
                      </span>
                    ) : activeDoc.signature_status === 'sima_valid' ||
                      activeDoc.signature_status === 'asan_valid' ||
                      activeDoc.signature_status === 'digital_valid' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                        <CheckCircle2 size={14} strokeWidth={1.85} />
                        <span>
                          Elektron imza təsdiqləndi
                          {activeDoc.signature_issuer ? ` (${activeDoc.signature_issuer})` : ''}
                        </span>
                      </span>
                    ) : activeDoc.signature_status === 'sig_tampered_or_partial' ? (
                      <span className="inline-flex items-center gap-1.5 text-red-700 font-medium">
                        <ShieldAlert size={14} strokeWidth={1.85} />
                        <span>Rəqəmsal imza bloku pozulub</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                        <AlertTriangle size={14} strokeWidth={1.85} />
                        <span>İmza aşkarlanmadı (M.6.4)</span>
                      </span>
                    )}
                    <span className="text-[#64748B] text-[11.5px] font-mono">
                      Kanal {activeDoc.processing_channel}
                    </span>
                  </div>
                </div>
              ) : (
                /* View Tab 3: Maskalanmış (AI) — Unified across ALL doc types including clear M.2.1.6 explanation! */
                <div className="max-w-[920px] mx-auto space-y-3">
                  {isLocalM216 ? (
                    <div
                      data-testid="m216-local-explanation-card"
                      className="rounded-xl border border-purple-200 bg-purple-50/80 p-4 space-y-2 text-purple-950"
                    >
                      <div className="flex items-center gap-2 text-[13.5px] font-semibold text-purple-900">
                        <Lock size={15} strokeWidth={2} className="text-purple-700 shrink-0" />
                        <span>Bulud AI-ya 0 bayt göndərilib — Yalnız lokal mühərrik işləyib (Maddə 2.1.6)</span>
                      </div>
                      <p className="text-[12.5px] leading-relaxed text-purple-900/90">
                        Bu sənəddə tibbi/psixoloji diaqnoz və ya xüsusi kateqoriyalı fərdi məlumat aşkarlanıb.
                        Azərbaycan Respublikasının <strong>998-IIIQ saylı Qanunu (Maddə 2.1.6)</strong> əsasında bu
                        sənəd heç bir xarici bulud AI servisinə (Google Gemini / Cloudflare) göndərilməyib.
                        Bölmə yönləndirilməsi, SLA müddəti və xülasə 100% BDU-nun daxili lokal təsnifat mühərriki
                        (<code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-purple-100">{activeDoc.ai_model_used}</code>)
                        tərəfindən hesablanıb.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 flex items-center gap-2 text-[12.5px] text-emerald-900">
                      <ShieldCheck size={15} strokeWidth={1.85} className="text-emerald-600 shrink-0" />
                      <span>
                        <strong>{activeDoc.pii_count} şəxsi məlumat</strong> lokalda maskalanıb — xarici AI yalnız
                        aşağıdakı anonimləşdirilmiş mətni görür (fayl adı <code className="font-mono">[LOKALDA SAXLANILIB]</code>).
                      </span>
                    </div>
                  )}

                  <div className="bg-white rounded-xl border border-[#CBD5E1] shadow-sm px-8 py-7 text-[14px] leading-[1.7] text-[#111827] whitespace-pre-wrap">
                    {renderHighlightedDocumentText(
                      activeDoc.extracted_text_masked,
                      activeDoc.evidence_quotes,
                      true
                    )}
                  </div>
                </div>
              )}
              </motion.div>
            </div>

            {/* Contextual Bottom Alert Bar — ONLY rendered when repeat appeal or duplicate exists (0px otherwise!) */}
            {(repeatDoc || duplicateDoc) && (
              <div
                data-testid="bottom-contextual-alert"
                className="bg-[#FFFBEB] border-t border-[#FCD34D] px-4 py-2 flex items-center justify-between gap-3 text-[12.5px] text-[#92400E] shrink-0"
              >
                {repeatDoc ? (
                  <>
                    <Tooltip
                      content="Qanun 1308-IVQ, Maddə 8.1.5 — eyni şəxs tərəfindən eyni məsələ üzrə təkrar müraciət aşkarlandıqda əvvəlki icra tarixçəsi yoxlanılmalıdır"
                      side="top"
                    >
                      <span className="flex items-center gap-2 min-w-0 cursor-help">
                        <AlertTriangle
                          size={14}
                          strokeWidth={1.9}
                          className="text-[#D97706] shrink-0"
                        />
                        <span className="truncate">
                          Təkrar müraciət aşkarlandı (M.8.1.5) · Əvvəlki qeydiyyat:{' '}
                          <strong className="font-semibold">
                            № {repeatDoc.reg_number || repeatDoc.id}
                          </strong>
                        </span>
                      </span>
                    </Tooltip>
                    {repeatDoc.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setDebouncedSearch('');
                          if (onOpenDoc) {
                            onOpenDoc(repeatDoc.id, repeatDoc.folder || 'sent');
                          } else {
                            onFolderChange(repeatDoc.folder || 'sent');
                            onSelectDocId(repeatDoc.id);
                          }
                        }}
                        className="text-[12px] font-medium text-[#B45309] hover:text-[#78350F] hover:underline whitespace-nowrap shrink-0"
                      >
                        Əvvəlkinə bax
                      </button>
                    )}
                  </>
                ) : duplicateDoc ? (
                  <span className="flex items-center gap-2 min-w-0">
                    <Copy size={13} strokeWidth={1.85} className="text-[#D97706] shrink-0" />
                    <span className="truncate">
                      Eyni faylın dublikatı aşkarlandı (SHA-256):{' '}
                      <strong className="font-medium">{duplicateDoc.original_filename}</strong>
                    </span>
                  </span>
                ) : null}
              </div>
            )}
          </>
        )}
      </section>
      )}

      {/* PANE 3: Calm, Sectioned Right Inspector (Inline on Wide/Narrow-Tab, Slide-Over Drawer on Medium Split-Screen) */}
      {(() => {
        const inspectorInner = (
          <>
        {/* Aligned h-12 Inspector Header */}
        <div className="h-12 shrink-0 bg-white border-b border-[#CBD5E1] px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[14px] font-semibold text-[#0F172A] whitespace-nowrap">
              Yönləndirmə
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
          {activeDoc &&
            (activeDoc.folder === 'quarantine' ? (
              <Tooltip content="Təhlükəsizlik siqnalına görə sənəd karantində saxlanılır" side="left">
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-red-50 text-red-700 border-red-200"
                >
                  <ShieldAlert size={11} strokeWidth={1.9} />
                  <span>Bloklanıb</span>
                </span>
              </Tooltip>
            ) : activeDoc.folder === 'spam' ? (
              <Tooltip content="BDU sənəd dövriyyəsinə aid olmayan kənar müraciət" side="left">
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]"
                >
                  <Ban size={11} strokeWidth={1.85} />
                  <span>Spam · {activeDoc.ai_confidence}%</span>
                </span>
              </Tooltip>
            ) : activeDoc.folder === 'archive' ? (
              <Tooltip content="Arxivlənmiş sənəd — istənilən vaxt geri qaytarıla bilər" side="left">
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-slate-100 text-slate-700 border-slate-200"
                >
                  <Archive size={11} strokeWidth={1.85} />
                  <span>{activeDoc.reg_number ? `Arxiv · № ${activeDoc.reg_number}` : 'Arxiv'}</span>
                </span>
              </Tooltip>
            ) : isSentDoc ? (
              <Tooltip content="AzDOC Pro sistemində qeydiyyata alınmış rəsmi nömrə" side="left">
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-emerald-50 text-emerald-700 border-emerald-200"
                >
                  <CheckCircle2 size={11} strokeWidth={2} />
                  <span>№ {activeDoc.reg_number || '—'}</span>
                </span>
              </Tooltip>
            ) : isManualReviewDoc ? (
              <Tooltip content="Sənədin oxunması natamam oldu — kargüzar yoxlaması tələb olunur" side="left">
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-amber-50 text-amber-800 border-amber-200"
                >
                  <AlertTriangle size={11} strokeWidth={1.9} />
                  <span>Əl ilə yoxlama</span>
                </span>
              </Tooltip>
            ) : isLocalM216 ? (
              <Tooltip
                content="Qanun 998-IIIQ Maddə 2.1.6 — xarici bulud AI istifadə olunmayıb, 100% lokal mühərrik təsnif edib"
                side="left"
              >
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-purple-50 text-purple-700 border-purple-200 cursor-help"
                >
                  <Lock size={11} strokeWidth={1.9} />
                  <span>Lokal · {activeDoc.ai_confidence}%</span>
                </span>
              </Tooltip>
            ) : isOfflineEngine ? (
              <Tooltip content="Oflayn lokal təsnifat mühərriki ilə hesablanıb" side="left">
                <span
                  data-testid="inspector-header-pill"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 bg-indigo-50 text-indigo-700 border-indigo-200 cursor-help"
                >
                  <Cpu size={11} strokeWidth={1.9} />
                  <span>Lokal · {activeDoc.ai_confidence}%</span>
                </span>
              </Tooltip>
            ) : (
              <Tooltip
                content={`AI yönləndirmə əminliyi: ${activeDoc.ai_confidence}% (${activeDoc.ai_model_used || 'Relay AI'})`}
                side="left"
              >
                <span
                  data-testid="inspector-header-pill"
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 cursor-help ${confidenceTone}`}
                >
                  <Sparkles size={11} strokeWidth={1.85} />
                  <span>AI · {activeDoc.ai_confidence}%</span>
                </span>
              </Tooltip>
            ))}
          {responsiveTier === 'medium' && (
            <button
              type="button"
              data-testid="close-inspector-drawer-btn"
              onClick={() => setInspectorDrawerOpen(false)}
              aria-label="Yönləndirmə panelini bağla"
              className="h-7 w-7 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] inline-flex items-center justify-center transition-colors shrink-0"
            >
              <X size={15} strokeWidth={2} />
            </button>
          )}
          </div>
        </div>

        {actionError && (
          <div className="mx-4 mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-[12px] text-red-700 flex items-center justify-between gap-2 shrink-0">
            <span className="leading-snug">{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} aria-label="Bağla">
              <X size={13} />
            </button>
          </div>
        )}

        {!activeDoc ? (
          <div className="flex-1 flex items-center justify-center p-6 text-[12.5px] text-[#9CA3AF]">
            Sənəd seçilməyib
          </div>
        ) : activeDoc.folder === 'spam' ? (
          <>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              <div className="rounded-xl border border-[#DCE1E8] bg-white p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <div className="text-[12px] font-semibold text-[#1E293B]">
                  Filtrləmə səbəbi
                </div>
                <p className="text-[13px] text-[#0F172A] leading-relaxed">
                  {activeDoc.reason_az ||
                    'Rəsmi universitet müraciəti və ya kargüzarlıq sənədi kimi təsnif edilməyib.'}
                </p>
                <div className="pt-2.5 border-t border-[#EAECF0] flex items-start gap-2 text-[12px] text-[#475569]">
                  <ShieldCheck size={14} strokeWidth={1.85} className="text-[#64748B] shrink-0 mt-0.5" />
                  <span>AzDOC-a göndərilmir — 60 gün sonra avtomatik arxivlənir</span>
                </div>
              </div>
            </div>

            <div className="p-3 border-t border-[#D5DAE2] bg-white space-y-2 shrink-0">
              <button
                type="button"
                data-testid="restore-to-inbox-footer-btn"
                disabled={submitting}
                onClick={() => handleDocAction('restore_to_inbox')}
                className="w-full h-10 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-60 text-white font-semibold text-[13px] px-3.5 flex items-center justify-center gap-2 transition-colors"
              >
                <Inbox size={14} strokeWidth={1.9} />
                <span>Gələnlərə qaytar</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDocAction('archive_doc')}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Archive size={13} strokeWidth={1.75} />
                <span>Arxivə köçür</span>
              </button>
            </div>
          </>
        ) : activeDoc.folder === 'quarantine' ? (
          <>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 space-y-2 text-[12.5px] text-red-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Lock size={14} strokeWidth={2} className="text-red-600 shrink-0" />
                  <span>Karantin kilidi aktivdir</span>
                </div>
                <p className="text-[12px] leading-relaxed text-red-800">
                  {activeDoc.reason_az ||
                    activeDoc.injection_reason ||
                    'Təhlükəsizlik siqnalı aşkarlandığı üçün AzDOC göndərişi bloklanıb.'}
                </p>
              </div>

              <div className="rounded-xl border border-[#DCE1E8] bg-white p-3.5 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <div className="text-[11.5px] font-medium text-[#64748B]">İlkin bölmə</div>
                <div className="text-[13px] font-semibold text-[#0F172A]">
                  {getUnitNameClient(finalUnitId)}
                </div>
                <div className="pt-2 border-t border-[#EAECF0] text-[12px] text-[#475569]">
                  Sənədi təsdiqləmək üçün əvvəlcə yoxlayıb karantindən çıxarın.
                </div>
              </div>
            </div>

            <div className="p-3 border-t border-[#D5DAE2] bg-white space-y-2 shrink-0">
              <button
                type="button"
                data-testid="release-quarantine-btn"
                disabled={submitting}
                onClick={() => handleDocAction('release_quarantine')}
                className="w-full h-10 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-60 text-white font-semibold text-[13px] px-3.5 flex items-center justify-center gap-2 transition-colors"
              >
                <ShieldCheck size={14} strokeWidth={1.9} />
                <span>Karantindən çıxar</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('mark_spam')}
                  className="h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Ban size={13} strokeWidth={1.75} />
                  <span>Spam</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('archive_doc')}
                  className="h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Archive size={13} strokeWidth={1.75} />
                  <span>Arxivlə</span>
                </button>
              </div>
            </div>
          </>
        ) : activeDoc.folder === 'archive' ? (
          <>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              <div className="rounded-xl border border-[#DCE1E8] bg-white p-3.5 space-y-1.5 text-[12.5px] shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <div className="flex items-center gap-1.5 font-semibold text-[#1E293B]">
                  <Archive size={14} strokeWidth={1.9} className="text-[#475569]" />
                  <span>Arxivdə saxlanılır</span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  60 gün qaydasına və ya kargüzar qərarına uyğun olaraq arxivləşdirilib.
                </p>
              </div>

              <div className="rounded-xl border border-[#DCE1E8] bg-white p-3.5 space-y-2.5 text-[12.5px] shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <div>
                  <div className="text-[11px] text-[#64748B]">İcraçı bölmə</div>
                  <div className="font-semibold text-[#0F172A] mt-0.5">
                    {activeDoc.final_unit_name_az || getUnitNameClient(activeDoc.final_unit_id)}
                  </div>
                </div>
                <div className="pt-2 border-t border-[#EAECF0] flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-[#64748B]">Son icra tarixi</div>
                    <div className="font-medium text-[#0F172A] tabular-nums">
                      {formatShortDateAz(activeDoc.due_date_iso)}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#DCE1E8] text-[11px] text-[#334155]">
                    {activeDoc.sla_law_article}
                  </span>
                </div>
              </div>

              {activeDoc.derkenar_az && (
                <div className="rounded-xl border border-[#DCE1E8] bg-white p-3 space-y-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                  <span className="text-[12px] font-semibold text-[#1E293B]">Dərkənar</span>
                  <div className="text-[12.5px] leading-relaxed text-[#0F172A]">
                    {activeDoc.derkenar_az}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3 border-t border-[#D5DAE2] bg-white space-y-2 shrink-0">
              <button
                type="button"
                data-testid="restore-from-archive-btn"
                disabled={submitting}
                onClick={() => handleDocAction('restore_from_archive')}
                className="w-full h-10 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-60 text-white font-semibold text-[13px] px-3.5 flex items-center justify-center gap-2 transition-colors"
              >
                <ArchiveRestore size={14} strokeWidth={1.9} />
                <span>Arxivdən çıxar</span>
              </button>
              {activeDoc.reg_number && (
                <Link
                  href={`/azdoc-sandbox?unit_id=${encodeURIComponent(activeDoc.final_unit_id)}&doc_id=${encodeURIComponent(activeDoc.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>AzDOC-da aç (№ {activeDoc.reg_number})</span>
                  <ArrowUpRight size={13} strokeWidth={2} />
                </Link>
              )}
            </div>
          </>
        ) : isSentDoc ? (
          <>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              <div
                data-testid="inspector-status-strip"
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[12px]"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {activeDoc.auto_routed === 1 ? (
                    <Zap size={14} strokeWidth={2} className="text-emerald-600 shrink-0" />
                  ) : (
                    <CheckCircle2 size={14} strokeWidth={2} className="text-emerald-600 shrink-0" />
                  )}
                  <span className="truncate font-medium text-emerald-900">
                    {activeDoc.auto_routed === 1
                      ? 'AI Avto-yönləndirmə ilə göndərilib'
                      : 'AzDOC-a göndərilib'}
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

              <div
                data-testid="sent-routing-summary"
                className="rounded-xl border border-[#DCE1E8] bg-white p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]"
              >
                <div>
                  <div className="text-[11px] font-medium text-[#64748B]">Əsas icraçı</div>
                  <div className="text-[13px] font-semibold text-[#0F172A] mt-0.5">
                    {activeDoc.final_unit_name_az || getUnitNameClient(activeDoc.final_unit_id)}
                  </div>
                </div>

                {Array.isArray(activeDoc.co_executors) && activeDoc.co_executors.length > 0 && (
                  <div className="pt-2 border-t border-[#EAECF0] space-y-1">
                    <div className="text-[11px] font-medium text-[#64748B]">Həmicraçı</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeDoc.co_executors.map((id) => (
                        <span
                          key={id}
                          className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]/70 text-[11px] font-medium"
                        >
                          {getShortUnitNameClient(id)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-[#EAECF0] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-[#64748B]">Son icra tarixi</div>
                    <div
                      data-testid="sent-due-date-value"
                      className="mt-0.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0F172A] tabular-nums"
                    >
                      <Clock size={13} strokeWidth={1.85} className="text-[#475569]" />
                      <span>{formatShortDateAz(activeDoc.due_date_iso)}</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#DCE1E8] text-[11px] font-medium text-[#334155]">
                    {activeDoc.sla_law_article || getSlaMetaClient(activeDoc.sla_tier).law_article}
                  </span>
                </div>

                <div className="pt-2 border-t border-[#EAECF0] flex items-center justify-between gap-2">
                  <span className="text-[12px] text-[#475569]">
                    {activeDoc.execution_type || 'Cavab hazırlanmalı'}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-[#DCE1E8] bg-white p-3 space-y-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[#1E293B]">Təsdiqlənmiş dərkənar</span>
                  <button
                    type="button"
                    data-testid="sent-copy-derkenar-btn"
                    onClick={handleCopyDerkenar}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#2563EB] hover:underline"
                  >
                    <Copy size={11} />
                    <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
                  </button>
                </div>
                <div
                  data-testid="sent-derkenar-readonly"
                  className="text-[12.5px] leading-relaxed text-[#0F172A] whitespace-pre-wrap"
                >
                  {activeDoc.derkenar_az || '—'}
                </div>
              </div>
            </div>

            <div className="p-3 border-t border-[#D5DAE2] bg-white space-y-2 shrink-0">
              <Link
                data-testid="sent-open-azdoc-btn"
                href={`/azdoc-sandbox?unit_id=${encodeURIComponent(activeDoc.final_unit_id)}&doc_id=${encodeURIComponent(activeDoc.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-10 rounded-lg bg-[#235789] hover:bg-[#1B456D] text-white font-semibold text-[13px] px-3.5 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span>AzDOC-da aç (№ {activeDoc.reg_number || '—'})</span>
                <ArrowUpRight size={14} strokeWidth={2} />
              </Link>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDocAction('archive_doc')}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#374151] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Archive size={13} strokeWidth={1.75} />
                <span>Arxivə köçür</span>
              </button>
            </div>
          </>
        ) : (
          /* Calm, Sectioned Inbox Inspector */
          <>
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              {(isEdited || autoRouteEnabled) && (() => {
                let autoRouteNote = 'Avto-yönləndirmə aktivdir · Yalnız yeni sənədlərə tətbiq olunur';
                let isHeldReason = false;
                if (!isEdited && autoRouteEnabled) {
                  if (autoRouteEnabledAt && activeDoc.created_at < autoRouteEnabledAt) {
                    autoRouteNote = 'Avto-yönləndirmə: bu sənəd aktivləşdirmədən əvvəl yüklənib';
                  } else if (activeDoc.m713_conflict_lock === 1 || activeDoc.confidential === 1) {
                    autoRouteNote = 'Avto-yönləndirmə saxladı · Məxfi şikayət (M.7.13)';
                    isHeldReason = true;
                  } else if (activeDoc.special_category_m216 === 1) {
                    autoRouteNote = 'Avto-yönləndirmə saxladı · Yalnız lokal tibbi sənəd (M.2.1.6)';
                    isHeldReason = true;
                  } else if (
                    autoRouteRequireSignature &&
                    activeDoc.signature_status === 'none_detected'
                  ) {
                    autoRouteNote = 'Avto-yönləndirmə saxladı · İmzasız sənəd (M.6.4)';
                    isHeldReason = true;
                  } else if (activeDoc.ai_confidence < autoRouteMinConfidence) {
                    autoRouteNote = `Avto-yönləndirmə saxladı · AI əminliyi ${activeDoc.ai_confidence}% (<${autoRouteMinConfidence}%)`;
                    isHeldReason = true;
                  }
                }
                return (
                  <div
                    data-testid="inspector-status-strip"
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11.5px] leading-snug ${
                      isEdited
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : isHeldReason
                          ? 'bg-amber-50/80 border-amber-200 text-amber-900'
                          : 'bg-[#EDF3F9] border-[#C5D7EA] text-[#163A5F]'
                    }`}
                  >
                    {isEdited ? (
                      <UserCheck size={13} strokeWidth={1.85} className="shrink-0" />
                    ) : isHeldReason ? (
                      <ShieldAlert size={13} strokeWidth={1.85} className="shrink-0 text-amber-600" />
                    ) : (
                      <Zap size={13} strokeWidth={1.85} className="shrink-0 text-[#235789]" />
                    )}
                    <span className="font-medium">
                      {isEdited ? 'Kargüzar düzəlişi qeyd olunacaq' : autoRouteNote}
                    </span>
                  </div>
                );
              })()}

              {/* Card 1: Routing (Primary Unit + Co-Executors) */}
              <div className="rounded-xl bg-white border border-[#CBD5E1] p-3 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="space-y-1.5 min-w-0" ref={unitMenuRef}>
                  <div className="flex items-center justify-between gap-1.5">
                    <label className="text-[12px] font-semibold text-[#1E293B]">
                      Əsas icraçı
                    </label>
                    {activeDoc.reason_az && (
                      <Tooltip content={`Təsnifat əsası: ${activeDoc.reason_az}`} side="left">
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B] hover:text-[#1E293B] cursor-help">
                          <Info size={12} strokeWidth={1.85} />
                          <span>Səbəb</span>
                        </span>
                      </Tooltip>
                    )}
                  </div>

                  {activeDoc.m713_conflict_lock === 1 ? (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled
                        className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#0F172A] cursor-not-allowed"
                      >
                        <span className="truncate">Rektorluq və Prorektorluqlar</span>
                        <Lock size={13} strokeWidth={1.9} className="text-red-600 shrink-0" />
                      </button>
                      <Tooltip
                        content="Qanun 1308-IVQ, Maddə 7.13 — şikayət olunan bölməyə və ya vəzifəli şəxsə sənəd göndərmək qanunla qadağandır"
                        side="left"
                      >
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200 text-[11px] font-medium max-w-full cursor-help">
                          <Lock size={11} strokeWidth={1.85} className="shrink-0" />
                          <span className="truncate">
                            {activeDoc.m713_blocked_unit_name_az || 'Şikayət edilən bölmə'} bloklandı (M.7.13)
                          </span>
                        </span>
                      </Tooltip>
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
                        className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] bg-white hover:border-[#94A3B8] flex items-center justify-between gap-2 text-[13px] font-medium text-[#0F172A] transition-colors"
                      >
                        <span className="truncate">{getUnitNameClient(finalUnitId)}</span>
                        <ChevronDown size={14} strokeWidth={1.75} className="text-[#64748B] shrink-0" />
                      </button>

                      {unitMenuOpen && (
                        <div className="absolute left-0 right-0 mt-1 z-30 rounded-xl bg-white border border-[#D5DAE2] shadow-xl overflow-hidden">
                          <div className="p-2 border-b border-[#EAECF0]">
                            <div className="relative">
                              <Search
                                size={13}
                                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                              />
                              <input
                                type="text"
                                autoFocus
                                value={unitSearch}
                                onChange={(e) => setUnitSearch(e.target.value)}
                                placeholder="Bölmə axtar..."
                                className="w-full h-8 pl-7 pr-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE1E8] text-[12.5px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                          </div>
                          <div className="max-h-[240px] overflow-y-auto p-1">
                            {filteredPrimaryUnits.length === 0 ? (
                              <div className="p-3 text-center text-[12px] text-[#94A3B8]">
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
                                        : 'text-[#0F172A] hover:bg-[#F8FAFC]'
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

                  {activeDoc.ai_secondary_unit_id &&
                    activeDoc.ai_secondary_unit_id !== finalUnitId &&
                    activeDoc.m713_conflict_lock !== 1 && (
                      <div className="flex items-center gap-1.5 text-[11.5px] text-[#64748B] flex-wrap pt-0.5">
                        <span>Alternativ:</span>
                        <button
                          type="button"
                          onClick={() => {
                            const altId = activeDoc.ai_secondary_unit_id!;
                            setFinalUnitId(altId);
                            setCoExecutors((prev) => prev.filter((c) => c !== altId));
                            setHasUserEditedRouting(true);
                          }}
                          className="px-2 py-0.5 rounded-md bg-[#F1F5F9] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#334155] font-medium transition-colors whitespace-nowrap"
                        >
                          {getShortUnitNameClient(activeDoc.ai_secondary_unit_id)}
                        </button>
                      </div>
                    )}
                </div>

                {/* Compact Co-Executors */}
                <div className="pt-2.5 border-t border-[#EAECF0] space-y-1.5 min-w-0" ref={coMenuRef}>
                  <div className="flex items-center gap-1.5">
                    <label className="text-[12px] font-semibold text-[#1E293B]">
                      Həmicraçı
                    </label>
                    <Tooltip
                      content="Əsas icraçı ilə birlikdə müraciətin icrasında iştirak edən əlavə BDU bölməsi."
                      side="left"
                    >
                      <span className="text-[#94A3B8] hover:text-[#475569] cursor-help inline-flex">
                        <Info size={12} strokeWidth={1.85} />
                      </span>
                    </Tooltip>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 relative">
                    {coExecutors.map((id) => (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#DBEAFE] text-[11.5px] font-medium"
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
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-[#CBD5E1] hover:border-[#2563EB] hover:text-[#2563EB] text-[11.5px] text-[#475569] transition-colors"
                    >
                      <Plus size={12} strokeWidth={2} />
                      <span>Əlavə et</span>
                    </button>

                    {coMenuOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl bg-white border border-[#D5DAE2] shadow-xl overflow-hidden">
                        <div className="p-2 border-b border-[#EAECF0]">
                          <input
                            type="text"
                            autoFocus
                            value={coSearch}
                            onChange={(e) => setCoSearch(e.target.value)}
                            placeholder="Həmicraçı axtar..."
                            className="w-full h-8 px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#DCE1E8] text-[12px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="max-h-[190px] overflow-y-auto p-1">
                          {filteredCoUnits.length === 0 ? (
                            <div className="p-2.5 text-center text-[11.5px] text-[#94A3B8]">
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
                                className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] text-[#0F172A] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] truncate block"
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
              </div>

              {/* Card 2: Execution Parameters */}
              <div className="rounded-xl bg-white border border-[#CBD5E1] p-3 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <label className="text-[12px] font-semibold text-[#1E293B]">
                      İcra müddəti (SLA)
                    </label>
                    <Tooltip
                      content="Qanun 1308-IVQ üzrə rəsmi iş günü müddəti. Şənbə, bazar və rəsmi bayram günləri avtomatik çıxılır."
                      side="left"
                    >
                      <span className="text-[#94A3B8] hover:text-[#475569] cursor-help inline-flex">
                        <Info size={12} strokeWidth={1.85} />
                      </span>
                    </Tooltip>
                  </div>
                  <div className="relative">
                    <select
                      value={slaTier}
                      disabled={activeDoc.m713_conflict_lock === 1}
                      onChange={(e) => {
                        setSlaTier(e.target.value as SlaTier);
                        setHasUserEditedRouting(true);
                      }}
                      className={`w-full h-9 pl-3 pr-7 appearance-none truncate rounded-lg border text-[12.5px] focus:outline-none focus:border-[#2563EB] ${
                        activeDoc.m713_conflict_lock === 1
                          ? 'border-[#DCE1E8] bg-[#F8FAFC] text-[#64748B] cursor-not-allowed'
                          : 'border-[#CBD5E1] bg-white text-[#0F172A]'
                      }`}
                    >
                      {SLA_TIER_LIST.map((tier) => {
                        const due = formatShortDateAz(
                          computeDueDateIsoClient(tier.working_days, activeDoc.created_at)
                        );
                        return (
                          <option key={tier.tier} value={tier.tier}>
                            {tier.label_az} · Son: {due}
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown
                      size={13}
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <label className="text-[12px] font-semibold text-[#1E293B]">
                      İcra növü
                    </label>
                    <Tooltip
                      content="Dərkənarın icra forması: vətəndaşa rəsmi cavab, birbaşa icra, məlumat və ya razılaşdırma (viza)."
                      side="left"
                    >
                      <span className="text-[#94A3B8] hover:text-[#475569] cursor-help inline-flex">
                        <Info size={12} strokeWidth={1.85} />
                      </span>
                    </Tooltip>
                  </div>
                  <div className="relative w-full min-w-0">
                    <select
                      aria-label="İcra növü"
                      value={executionType}
                      onChange={(e) => {
                        setExecutionType(e.target.value as ExecutionType);
                        setHasUserEditedRouting(true);
                      }}
                      className="w-full h-9 pl-3 pr-7 appearance-none truncate rounded-lg border border-[#CBD5E1] bg-white text-[12.5px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                    >
                      {EXECUTION_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={13}
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B]"
                    />
                  </div>
                </div>
              </div>

              {/* Card 3: Derkenar */}
              <div className="rounded-xl bg-white border border-[#CBD5E1] p-3 space-y-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <label className="text-[12px] font-semibold text-[#1E293B]">
                      Dərkənar
                    </label>
                    <Tooltip
                      content="Bölmə rəhbərinə göndərilən rəsmi icra tapşırığı mətni (bölmə və müddət dəyişdikdə avtomatik yenilənir)."
                      side="left"
                    >
                      <span className="text-[#94A3B8] hover:text-[#475569] cursor-help inline-flex">
                        <Info size={12} strokeWidth={1.85} />
                      </span>
                    </Tooltip>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {derkenarDirty && (
                      <Tooltip content="Dərkənarı seçilmiş bölmə və müddətə uyğun yenilə" side="top">
                        <button
                          type="button"
                          onClick={() => {
                            setDerkenarDirty(false);
                            setHasUserEditedRouting(true);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium transition-colors"
                        >
                          <RefreshCw size={10} strokeWidth={2} />
                          <span>Yenilə</span>
                        </button>
                      </Tooltip>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyDerkenar}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] text-[11px] font-medium transition-colors"
                    >
                      <Copy size={10} strokeWidth={2} />
                      <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  value={derkenarAz}
                  onChange={(e) => {
                    setDerkenarDirty(true);
                    setDerkenarAz(e.target.value);
                  }}
                  rows={3}
                  className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[12.5px] leading-relaxed text-[#0F172A] resize-y focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                />
              </div>
            </div>

            {/* Clean Sticky Footer */}
            <div className="p-3 border-t border-[#CBD5E1] bg-white space-y-2 shrink-0">
              <button
                type="button"
                data-testid="approve-azdoc-btn"
                disabled={submitting || finalUnitId === 'out-of-scope-spam'}
                onClick={handleApprove}
                className="w-full h-10 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-60 text-white font-semibold text-[13px] px-3.5 flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>Təsdiqlə və Göndər</span>
                <kbd className="px-1.5 py-0.5 rounded bg-white/20 text-[10.5px] font-sans">
                  Ctrl+↵
                </kbd>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('archive_doc')}
                  className="h-9 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[12.5px] font-medium text-[#334155] flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Archive size={13} strokeWidth={1.75} />
                  <span>Arxivlə</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDocAction('mark_spam')}
                  className="h-9 rounded-lg border border-[#CBD5E1] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-[12.5px] font-medium text-[#334155] flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Ban size={13} strokeWidth={1.75} />
                  <span>Spam</span>
                </button>
              </div>
            </div>
          </>
        )}
          </>
        );

        if (!activeDoc && responsiveTier !== 'narrow') {
          return null;
        }

        if (responsiveTier === 'medium') {
          return (
            <AnimatePresence>
              {inspectorDrawerOpen && (
                <React.Fragment key="inspector-drawer-wrap">
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    onClick={() => setInspectorDrawerOpen(false)}
                    className="fixed inset-0 z-40 bg-[#0F172A]/25 backdrop-blur-[1px]"
                  />
                  <motion.aside
                    data-testid="inspector-drawer"
                    initial={{ x: 360 }}
                    animate={{ x: 0 }}
                    exit={{ x: 360 }}
                    transition={{ type: 'spring', stiffness: 440, damping: 36 }}
                    className="fixed inset-y-0 right-0 z-50 w-[348px] max-w-[92vw] bg-[#F8FAFC] border-l border-[#CBD5E1] shadow-2xl flex flex-col min-h-0"
                  >
                    {inspectorInner}
                  </motion.aside>
                </React.Fragment>
              )}
            </AnimatePresence>
          );
        }

        if (responsiveTier === 'narrow' && mobilePane !== 'inspector') {
          return null;
        }

        return (
          <aside
            className={
              responsiveTier === 'narrow'
                ? 'flex-1 w-full bg-[#F8FAFC] flex flex-col min-h-0'
                : 'w-[336px] 2xl:w-[360px] shrink-0 bg-[#F8FAFC] border-l border-[#CBD5E1] flex flex-col min-h-0'
            }
          >
            {inspectorInner}
          </aside>
        );
      })()}

      {/* Floating Crisp Light Batch Operations Command Dock */}
      <AnimatePresence>
        {selectedDocs.length > 0 && (
          <motion.div
            key="batch-action-bar-container"
            initial={{ opacity: 0, y: 12, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.99 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="fixed inset-x-0 bottom-5 z-50 pointer-events-none flex justify-center px-4"
          >
            <div
              data-testid="batch-action-bar"
              className="pointer-events-auto max-w-full rounded-xl bg-white text-[#0F172A] border border-[#CBD5E1] ring-1 ring-[#0F172A]/5 shadow-[0_16px_40px_rgba(15,23,42,0.18)] px-3 py-2 flex flex-wrap items-center justify-center gap-1.5"
            >
            <span
              data-testid="batch-selected-count"
              className="px-2.5 py-1 rounded-lg bg-[#EDF3F9] border border-[#C5D7EA] text-[#163A5F] text-[12px] font-semibold tabular-nums whitespace-nowrap"
            >
              {selectedDocs.length} seçildi
            </span>

            <span className="h-4 w-px bg-[#E2E8F0] mx-0.5 shrink-0" aria-hidden="true" />

            {approvableDocs.length > 0 && (
              <button
                type="button"
                data-testid="batch-approve-btn"
                disabled={submitting}
                onClick={() =>
                  runBatchOperation(
                    'approve',
                    approvableDocs.map((d) => d.id)
                  )
                }
                className="h-8 px-3 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-55 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Send size={13} strokeWidth={2} />
                <span>Təsdiqlə və göndər ({approvableDocs.length})</span>
              </button>
            )}

            {reassignableDocs.length > 0 && (
              <div className="relative" ref={batchUnitMenuRef}>
                <button
                  type="button"
                  data-testid="batch-reassign-btn"
                  disabled={submitting}
                  onClick={() => {
                    setBatchUnitMenuOpen((v) => !v);
                    setBatchUnitSearch('');
                    setBatchConfirmDelete(false);
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-55 text-[#334155] hover:text-[#0F172A] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Building2 size={13} strokeWidth={1.9} className="text-[#64748B]" />
                  <span>Bölməni dəyiş</span>
                </button>

                {batchUnitMenuOpen && (
                  <div
                    data-testid="batch-unit-popover"
                    className="absolute bottom-full left-0 mb-2 w-[264px] rounded-xl bg-white text-[#0F172A] border border-[#CBD5E1] shadow-2xl overflow-hidden z-50"
                  >
                    <div className="p-2 border-b border-[#E2E8F0]">
                      <div className="relative">
                        <Search
                          size={12}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                        />
                        <input
                          type="text"
                          autoFocus
                          value={batchUnitSearch}
                          onChange={(e) => setBatchUnitSearch(e.target.value)}
                          placeholder="Bölmə axtar..."
                          className="w-full h-8 pl-7 pr-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-[12px] text-[#0F172A] focus:outline-none focus:border-[#235789]"
                        />
                      </div>
                    </div>
                    <div className="max-h-[220px] overflow-y-auto p-1">
                      {filteredBatchUnits.length === 0 ? (
                        <div className="p-3 text-center text-[11.5px] text-[#94A3B8]">
                          Tapılmadı
                        </div>
                      ) : (
                        filteredBatchUnits.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            data-testid={`batch-unit-opt-${u.id}`}
                            onClick={() =>
                              runBatchOperation(
                                'reassign_unit',
                                reassignableDocs.map((d) => d.id),
                                u.id
                              )
                            }
                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] text-[#0F172A] hover:bg-[#EDF3F9] hover:text-[#163A5F] truncate block transition-colors"
                          >
                            {u.name_az}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {quarantineBatchDocs.length > 0 && (
              <button
                type="button"
                data-testid="batch-release-quarantine-btn"
                disabled={submitting}
                onClick={() =>
                  runBatchOperation(
                    'release_quarantine',
                    quarantineBatchDocs.map((d) => d.id)
                  )
                }
                className="h-8 px-3 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-55 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <ShieldCheck size={13} strokeWidth={2} />
                <span>Karantindən çıxar ({quarantineBatchDocs.length})</span>
              </button>
            )}

            {spamBatchDocs.length > 0 && (
              <button
                type="button"
                data-testid="batch-restore-inbox-btn"
                disabled={submitting}
                onClick={() =>
                  runBatchOperation(
                    'restore_to_inbox',
                    spamBatchDocs.map((d) => d.id)
                  )
                }
                className="h-8 px-3 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-55 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Inbox size={13} strokeWidth={2} />
                <span>Gələnlərə qaytar ({spamBatchDocs.length})</span>
              </button>
            )}

            {archiveBatchDocs.length > 0 && (
              <button
                type="button"
                data-testid="batch-restore-archive-btn"
                disabled={submitting}
                onClick={() =>
                  runBatchOperation(
                    'restore_from_archive',
                    archiveBatchDocs.map((d) => d.id)
                  )
                }
                className="h-8 px-3 rounded-lg bg-[#235789] hover:bg-[#1B456D] disabled:opacity-55 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <ArchiveRestore size={13} strokeWidth={2} />
                <span>Arxivdən çıxar ({archiveBatchDocs.length})</span>
              </button>
            )}

            {archivableBatchDocs.length > 0 && (
              <button
                type="button"
                data-testid="batch-archive-btn"
                disabled={submitting}
                onClick={() =>
                  runBatchOperation(
                    'archive_doc',
                    archivableBatchDocs.map((d) => d.id)
                  )
                }
                className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-55 text-[#334155] hover:text-[#0F172A] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Archive size={13} strokeWidth={1.9} className="text-[#64748B]" />
                <span>Arxivlə</span>
              </button>
            )}

            {spammableBatchDocs.length > 0 && (
              <button
                type="button"
                data-testid="batch-spam-btn"
                disabled={submitting}
                onClick={() =>
                  runBatchOperation(
                    'mark_spam',
                    spammableBatchDocs.map((d) => d.id)
                  )
                }
                className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-55 text-[#334155] hover:text-[#0F172A] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Ban size={13} strokeWidth={1.9} className="text-[#64748B]" />
                <span>Spam</span>
              </button>
            )}

            <button
              type="button"
              data-testid="batch-toggle-read-btn"
              disabled={submitting}
              onClick={() => handleBatchToggleRead(selectedDocs, anySelectedUnread)}
              className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-55 text-[#334155] hover:text-[#0F172A] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {anySelectedUnread ? (
                <MailOpen size={13} strokeWidth={1.9} className="text-[#64748B]" />
              ) : (
                <Mail size={13} strokeWidth={1.9} className="text-[#64748B]" />
              )}
              <span>{anySelectedUnread ? 'Oxunmuş' : 'Oxunmamış'}</span>
            </button>

            {batchConfirmDelete ? (
              <div className="inline-flex items-center gap-1 pl-1">
                <button
                  type="button"
                  data-testid="batch-confirm-delete-btn"
                  disabled={submitting}
                  onClick={() =>
                    runBatchOperation(
                      'delete_doc',
                      selectedDocs.map((d) => d.id)
                    )
                  }
                  className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[12px] font-semibold whitespace-nowrap transition-colors"
                >
                  Bəli, sil ({selectedDocs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBatchConfirmDelete(false)}
                  className="h-8 px-2 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] text-[12px] font-medium"
                >
                  Ləğv
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="batch-delete-btn"
                disabled={submitting}
                onClick={() => setBatchConfirmDelete(true)}
                className="h-8 px-2.5 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-red-600 hover:text-red-700 disabled:opacity-55 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Trash2 size={13} strokeWidth={1.9} />
                <span>Sil</span>
              </button>
            )}

            <button
              type="button"
              data-testid="batch-clear-btn"
              onClick={() => {
                setSelectedIds(new Set());
                setBatchUnitMenuOpen(false);
                setBatchConfirmDelete(false);
              }}
              aria-label="Seçimi ləğv et"
              title="Seçimi ləğv et (Esc)"
              className="h-8 w-8 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] inline-flex items-center justify-center transition-colors ml-0.5"
            >
              <X size={14} strokeWidth={2} />
            </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Proton-style Floating Context Menu for Queue Items */}
      {contextMenu && (
        <DocumentContextMenu
          doc={contextMenu.doc}
          x={contextMenu.x}
          y={contextMenu.y}
          isUnread={isDocUnread(contextMenu.doc)}
          units={BDU_OFFICIAL_UNITS.map((u) => ({ id: u.id, name_az: u.name_az }))}
          onClose={() => setContextMenu(null)}
          onAction={(act) => handleRowMenuAction(contextMenu.doc, act)}
        />
      )}

      {/* Right-Click "Sənəd haqqında (Info)" Modal */}
      <DocumentInfoModal doc={infoModalDoc} onClose={() => setInfoModalDoc(null)} />

      {/* Bottom-Right Animated Light Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="workspace-toast"
            data-testid="workspace-toast"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 480, damping: 32 }}
            className="fixed bottom-4 right-4 z-50 bg-white text-[#0F172A] rounded-xl shadow-[0_12px_32px_rgba(15,23,42,0.16)] border border-[#CBD5E1] px-4 py-2.5 flex items-center gap-3 text-[13px]"
          >
            <CheckCircle2 size={16} strokeWidth={2} className="text-emerald-600 shrink-0" />
            <span className="whitespace-nowrap font-medium">{toast.message}</span>
            {toast.unitId && toast.docId && (
              <Link
                href={`/azdoc-sandbox?unit_id=${encodeURIComponent(toast.unitId)}&doc_id=${encodeURIComponent(toast.docId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#235789] hover:underline font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <span>AzDOC-da aç</span>
                <ArrowUpRight size={13} strokeWidth={2} />
              </Link>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

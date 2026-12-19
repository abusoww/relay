import crypto from 'node:crypto';
import taxonomyRaw from '@/data/taxonomy.json';
import type { DepartmentRecord, ExecutionType, SlaTier } from './types';

interface RawUnit {
  id: string;
  type: 'faculty' | 'admin_unit' | 'guard';
  name_az: string;
  name_en: string;
  existing_system: string;
  scope: string[];
}

interface RawSlaTier {
  tier: SlaTier;
  label_az: string;
  working_days: number;
  notes: string;
}

const rawData = taxonomyRaw as {
  special_guard_categories: RawUnit[];
  faculties: RawUnit[];
  key_administrative_units: RawUnit[];
  statutory_sla_rules_az: {
    tiers: RawSlaTier[];
  };
};

export const ALL_UNITS: RawUnit[] = [
  ...rawData.faculties,
  ...rawData.key_administrative_units,
  ...rawData.special_guard_categories,
];

export const BDU_OFFICIAL_UNITS: RawUnit[] = [
  ...rawData.faculties,
  ...rawData.key_administrative_units,
];

export const UNIT_BY_ID: Map<string, RawUnit> = new Map(
  ALL_UNITS.map((u) => [u.id, u])
);

export const VALID_UNIT_IDS: Set<string> = new Set(ALL_UNITS.map((u) => u.id));
export const OFFICIAL_UNIT_IDS: Set<string> = new Set(
  BDU_OFFICIAL_UNITS.map((u) => u.id)
);

export const TAXONOMY_HASH: string = crypto
  .createHash('sha256')
  .update(JSON.stringify(ALL_UNITS.map((u) => [u.id, u.name_az])))
  .digest('hex')
  .slice(0, 16);

export const SLA_TIERS: Record<
  SlaTier,
  { tier: SlaTier; working_days: number; law_article: string; label_az: string; short_az: string }
> = {
  IMMEDIATE_24H: {
    tier: 'IMMEDIATE_24H',
    working_days: 1,
    law_article: 'Maddə 10.4',
    label_az: '24 saat — M.10.4',
    short_az: '24 saat',
  },
  FORWARDING_3D: {
    tier: 'FORWARDING_3D',
    working_days: 3,
    law_article: 'Maddə 7.10',
    label_az: '3 iş günü — M.7.10',
    short_az: '3g',
  },
  STANDARD_STATUTORY: {
    tier: 'STANDARD_STATUTORY',
    working_days: 15,
    law_article: 'Maddə 10.1',
    label_az: '15 iş günü — M.10.1',
    short_az: '15g',
  },
  ETHICS_INVESTIGATION_20D: {
    tier: 'ETHICS_INVESTIGATION_20D',
    working_days: 20,
    law_article: 'Maddə 9.2',
    label_az: '20 iş günü — M.9.2',
    short_az: '20g',
  },
  EXTENDED_INVESTIGATION: {
    tier: 'EXTENDED_INVESTIGATION',
    working_days: 30,
    law_article: 'Maddə 10.1',
    label_az: '30 iş günü — M.10.1',
    short_az: '30g',
  },
};

export function getSlaMeta(tier: SlaTier) {
  return SLA_TIERS[tier] ?? SLA_TIERS.STANDARD_STATUTORY;
}

export function getUnitNameAz(unitId: string | null | undefined): string {
  if (!unitId) return 'Naməlum bölmə';
  return UNIT_BY_ID.get(unitId)?.name_az ?? unitId;
}

export function getShortUnitNameAz(unitId: string | null | undefined): string {
  if (!unitId) return 'Naməlum';
  const full = getUnitNameAz(unitId);
  const shortMap: Record<string, string> = {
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
  return shortMap[unitId] ?? full;
}

export function getUnitCategoryLabelAz(unit: Pick<DepartmentRecord, 'type' | 'name_az'>): string {
  if (unit.type === 'faculty') return 'Fakültə';
  if (unit.type === 'guard') return 'Mühafizə';
  const lower = unit.name_az.toLowerCase();
  if (lower.includes('departament')) return 'Departament';
  if (lower.includes('rektorluq')) return 'İdarə';
  if (lower.includes('sektor')) return 'Sektor';
  if (lower.includes('mərkəz') || lower.includes('kitabxana')) return 'Mərkəz';
  return 'Şöbə';
}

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

export function computeDueDateIso(workingDays: number, fromDateInput?: Date | string): string {
  const start = fromDateInput
    ? new Date(fromDateInput)
    : new Date(Date.now() + 4 * 3600_000);
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  if (workingDays <= 1) {
    // Next calendar/working day for 24h urgent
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

export function formatAzDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function buildAutoDerkenarAz(params: {
  unitId: string;
  coExecutors?: string[];
  summaryAz?: string;
  slaWorkingDays: number;
  executionType?: ExecutionType;
  m713Lock?: boolean;
}): string {
  const unit = UNIT_BY_ID.get(params.unitId);
  const unitName = unit?.name_az ?? 'Aidiyyəti bölmə';
  const addressee =
    unit?.type === 'faculty'
      ? `${unitName.replace(/fakültəsi$/i, 'fakültəsinin')} dekanlığına`
      : `${unitName}-nə`;

  const coNames = (params.coExecutors ?? [])
    .filter((id) => id && id !== params.unitId && VALID_UNIT_IDS.has(id))
    .map((id) => getShortUnitNameAz(id));
  const coPart = coNames.length > 0 ? ` (həmicraçı: ${coNames.join(', ')})` : '';

  if (params.m713Lock) {
    return `Rektorluğun məxfi nəzarətinə (M.7.13): daxil olmuş etik/xidməti pozuntu şikayəti ${params.slaWorkingDays} iş günü ərzində araşdırılsın və rektora məlumat verilsin.`;
  }

  const cleanSummary = (params.summaryAz || 'daxil olmuş müraciət')
    .replace(/\.+$/, '')
    .trim();
  const daysPhrase =
    params.slaWorkingDays <= 1
      ? '24 saat ərzində'
      : `${params.slaWorkingDays} iş günü ərzində`;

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

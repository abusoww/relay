import rawDirectory from '@/data/bdu-staff-directory.json';
import { getShortUnitNameAz } from './taxonomy';
import type { SlaTier } from './types';

export interface BduStaffEntry {
  full_name: string;
  norm_name: string;
  norm_rev_name: string;
  raw_dept_az: string;
  unit_id: string;
}

export interface BduSubdeptAlias {
  raw_dept_az: string;
  norm_dept: string;
  unit_id: string;
}

export interface QnvPrecedent {
  summary_az: string;
  topic_az?: string;
  unit_id: string;
  sla_tier: SlaTier;
}

interface StaffDirectoryData {
  meta: {
    source_xlsx: string;
    staff_count: number;
    subdept_count: number;
    qnv_files_scanned: number;
    qnv_joined_to_department: number;
    qnv_unit_distribution: Record<string, number>;
  };
  staff: BduStaffEntry[];
  subdept_aliases: BduSubdeptAlias[];
  qnv_precedents: QnvPrecedent[];
}

const directory = rawDirectory as StaffDirectoryData;

export const BDU_STAFF_DIRECTORY: BduStaffEntry[] = directory.staff ?? [];
export const BDU_SUBDEPT_ALIASES: BduSubdeptAlias[] = directory.subdept_aliases ?? [];
export const BDU_QNV_PRECEDENTS: QnvPrecedent[] = directory.qnv_precedents ?? [];
export const BDU_DIRECTORY_META = directory.meta;

function normalizeAzText(input: string): string {
  return (input || '')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface StaffDirectorySignal {
  unitId: string;
  labelAz: string;
  source: 'subdept' | 'staff';
  isAddressee: boolean;
  weight: number;
}

// Generic words too short or ambiguous to match as standalone subdept strings
const IGNORED_SUBDEPTS = new Set(['rəhbərlik', 'xüsusi şöbə', 'əməliyyat sektoru']);

/**
 * Matches granular BDU sub-departments, chairs, labs, and staff members from
 * Şəxslərin şöbələri.xlsx (306 staff / 170 sub-units) against document text.
 */
export function matchStaffAndSubdepartments(text: string): StaffDirectorySignal[] {
  const norm = normalizeAzText(text);
  if (norm.length < 8) return [];

  const signals: StaffDirectorySignal[] = [];
  const seenKeys = new Set<string>();
  const headerSlice = norm.slice(0, 320);

  // 1. Match granular sub-departments / chairs / labs (longest first)
  for (const alias of BDU_SUBDEPT_ALIASES) {
    if (alias.norm_dept.length < 10 || IGNORED_SUBDEPTS.has(alias.norm_dept)) continue;
    // Strip trailing ellipsis or parenthetical suffix for flexible matching
    const cleanNeedle = alias.norm_dept
      .replace(/…$/, '')
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanNeedle.length < 10) continue;

    // Match stem (drop final Azerbaijani vowel if ending with i/ı/u/ü to handle inflections like "kafedrasına")
    const stem = /[iıuü]$/.test(cleanNeedle) ? cleanNeedle.slice(0, -1) : cleanNeedle;
    if (norm.includes(stem)) {
      const key = `sub:${alias.unit_id}:${cleanNeedle}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        const isAddressee = headerSlice.includes(stem);
        signals.push({
          unitId: alias.unit_id,
          labelAz: alias.raw_dept_az,
          source: 'subdept',
          isAddressee,
          weight: isAddressee ? 5.2 : 4.2,
        });
      }
    }
    if (signals.length >= 6) break;
  }

  // 2. Match exact full staff names (First Last or Last First) from the 306-person directory
  for (const person of BDU_STAFF_DIRECTORY) {
    if (person.norm_name.length < 7) continue;
    const hitDirect = norm.includes(person.norm_name);
    const hitRev = !hitDirect && person.norm_rev_name.length >= 7 && norm.includes(person.norm_rev_name);
    if (!hitDirect && !hitRev) continue;

    const matchedNeedle = hitDirect ? person.norm_name : person.norm_rev_name;
    // Check if the person is referenced as an addressee (near top header, before "tərəfindən")
    const idx = norm.indexOf(matchedNeedle);
    const afterSnippet = norm.slice(idx + matchedNeedle.length, idx + matchedNeedle.length + 45);
    const isApplicant = /tərəfindən/.test(afterSnippet);
    const isAddressee = !isApplicant && idx < 280;

    const key = `staff:${person.unit_id}:${person.raw_dept_az}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      signals.push({
        unitId: person.unit_id,
        labelAz: person.raw_dept_az,
        source: 'staff',
        isAddressee,
        weight: isAddressee ? 4.5 : 2.2,
      });
    }
    if (signals.length >= 8) break;
  }

  return signals;
}

/**
 * Produces a strictly PII-free institutional department resolution hint block
 * for cloud AI prompts (ONLY sub-department -> canonical unit_id, NEVER staff names!).
 */
export function buildInstitutionalDirectoryHint(text: string): string {
  const signals = matchStaffAndSubdepartments(text);
  if (signals.length === 0) return '';

  const deduped = new Map<string, { rawDept: string; unitId: string; unitName: string }>();
  for (const s of signals) {
    const k = `${s.labelAz}::${s.unitId}`;
    if (!deduped.has(k)) {
      deduped.set(k, {
        rawDept: s.labelAz,
        unitId: s.unitId,
        unitName: getShortUnitNameAz(s.unitId),
      });
    }
  }

  const lines = Array.from(deduped.values())
    .slice(0, 4)
    .map((h) => `- "${h.rawDept}" belongs to canonical unit_id="${h.unitId}" (${h.unitName})`);

  return `<bdu_directory_hints>\n${lines.join('\n')}\n</bdu_directory_hints>\n`;
}

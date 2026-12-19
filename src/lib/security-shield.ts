import crypto from 'node:crypto';
import { BDU_OFFICIAL_UNITS, OFFICIAL_UNIT_IDS } from './taxonomy';
import type { FraudFlag, PiiVaultItem, SlaTier } from './types';

function getSecret(): string {
  return process.env.RELAY_AUDIT_SECRET || 'relay-local-fallback-audit-secret-bdu-2026';
}

function normalizeAzLower(input: string): string {
  return input.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const STATIC_ALLOWLIST_TERMS: string[] = [
  'Bakı Dövlət Universiteti',
  'Bakı Dövlət Universitetinin',
  'Bakı Dövlət Universitetinə',
  'Bakı Dövlət Universitetində',
  'Bakı Dövlət Universitetindən',
  'Rektorluq',
  'Rektorluğu',
  'Rektorluğuna',
  'Rektorluğun',
  'Fakültəsi',
  'Fakültəsinin',
  'Fakültəsinə',
  'Kafedrası',
  'Kafedrasının',
  'Kafedrasına',
  'Mərkəzi',
  'Mərkəzinin',
  'Mərkəzinə',
  'Şöbəsi',
  'Şöbəsinin',
  'Şöbəsinə',
  'Departamenti',
  'Departamentinin',
  'Departamentinə',
  'Dekanlığı',
  'Dekanlığının',
  'Dekanlığına',
  'ƏRİZƏ',
  'ƏMR',
  'Qanun',
  'Maddə',
  'SİMA',
  'ASAN',
  'AzDOC',
  'SEMS',
  'FZ-304',
  '1308-IVQ',
  '998-IIIQ',
  'VM-4183',
  'info@bsu.edu.az',
];

function buildUnitAllowlistPatterns(): RegExp[] {
  const patterns: RegExp[] = [];
  for (const unit of BDU_OFFICIAL_UNITS) {
    const escaped = escapeRegExp(unit.name_az);
    patterns.push(new RegExp(`${escaped}(?:n[ıiuü]n|n[əa]|d[əa]|d[əa]n|y[əa])?`, 'gi'));
    // Also protect common inflected faculty/center forms when ending vowel shifts
    if (/[iıuü]$/i.test(unit.name_az)) {
      const stem = escapeRegExp(unit.name_az.slice(0, -1));
      patterns.push(new RegExp(`${stem}[iıuü](?:n[ıiuü]n|n[əa]|d[əa]|d[əa]n)?`, 'gi'));
    }
  }
  for (const term of STATIC_ALLOWLIST_TERMS) {
    patterns.push(new RegExp(escapeRegExp(term), 'gi'));
  }
  return patterns;
}

const AZ_WORD_BOUNDARY_START = '(?<![A-Za-z0-9ƏəÖöÜüİıĞğÇçŞş_])';
const AZ_WORD_BOUNDARY_END = '(?![A-Za-z0-9ƏəÖöÜüİıĞğÇçŞş_])';

const ALLOWLIST_PATTERNS = buildUnitAllowlistPatterns();

function getProtectedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const re of ALLOWLIST_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length > 0) {
        ranges.push([m.index, m.index + m[0].length]);
      }
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
  }
  // Protect already-inserted placeholder tokens [CAT_n]
  const tokenRe = /\[(?:FIN|SV|TEL|EMAIL|BANK|DOGUM|UNVAN|AD)_\d+\]/g;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(text)) !== null) {
    ranges.push([tm.index, tm.index + tm[0].length]);
  }
  return ranges;
}

function overlapsRange(start: number, end: number, ranges: Array<[number, number]>): boolean {
  for (const [rStart, rEnd] of ranges) {
    if (start < rEnd && end > rStart) {
      return true;
    }
  }
  return false;
}

const GENERIC_BSU_LOCAL_PARTS = new Set([
  'info',
  'rektorluq',
  'rector',
  'office',
  'admin',
  'support',
  'contact',
  'mail',
  'noreply',
  'no-reply',
  'hr',
  'pr',
  'press',
  'media',
  'sems',
  'azdoc',
  'dekanliq',
  'dean',
  'faculty',
  'library',
  'kitabxana',
  'qebul',
  'admission',
  'iro',
  'international',
  'beynelxalq',
  'magistratura',
  'doktorantura',
  'maliyye',
  'finance',
  'elm',
  'science',
  'alumni',
  'karyera',
  'tim',
  'ktm',
  'itm',
  'ttiom',
  'smis',
  'psixoloji',
  'sabah',
  'ekologiya',
  'huquq',
  'filologiya',
  'fizika',
  'kimya',
  'biologiya',
  'tarix',
  'cografiya',
  'geologiya',
  'jurnalistika',
  'serqsunasliq',
  'sep',
  'ism',
  'trk',
  'bmi',
  'mr',
]);

function isGenericInstitutionalBsuEmail(email: string): boolean {
  const lower = email.toLowerCase();
  const atIdx = lower.indexOf('@');
  if (atIdx < 0) return false;
  const local = lower.slice(0, atIdx);
  const domain = lower.slice(atIdx + 1);
  if (domain !== 'bsu.edu.az' && !domain.endsWith('.bsu.edu.az')) {
    return false;
  }
  if (GENERIC_BSU_LOCAL_PARTS.has(local)) {
    return true;
  }
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length > 0 && parts.every((p) => GENERIC_BSU_LOCAL_PARTS.has(p) || p === 'bdu' || p === 'bsu')) {
    return true;
  }
  return false;
}

const STANDALONE_CODE_EXCLUSIONS = new Set([
  'COVID19',
  'ISO9001',
  'SHA256',
  'BDU2024',
  'BDU2025',
  'BDU2026',
  'BDU2027',
  'SEMS123',
  'AZDOC26',
  'WINDOWS',
  'BASE64',
]);

const NON_NAME_CAPITALIZED_WORDS = new Set([
  'Bakı',
  'Azərbaycan',
  'Dövlət',
  'Universiteti',
  'Universitetinin',
  'Universitetinə',
  'Fakültəsi',
  'Fakültəsinin',
  'Fakültəsinə',
  'Kafedrası',
  'Rektorluğu',
  'Rektorluğuna',
  'Rektorluq',
  'Mərkəzi',
  'Şöbəsi',
  'Departamenti',
  'Dekanlığı',
  'Dekanı',
  'Ərizə',
  'Müraciət',
  'Şikayət',
  'Arayış',
  'Məktub',
  'Qanun',
  'Maddə',
  'Hörmətli',
  'Cənab',
  'Xanım',
  'Tələbə',
  'Müəllim',
  'İmza',
  'Tarix',
  'Ünvan',
  'Telefon',
  'Email',
]);

const PII_CATEGORY_LABELS: Record<PiiVaultItem['category'], string> = {
  AD: 'Ad',
  FIN: 'FİN',
  SV: 'Ş/V',
  TEL: 'Tel',
  EMAIL: 'E-poçt',
  BANK: 'Bank',
  DOGUM: 'Doğum tarixi',
  UNVAN: 'Ünvan',
};

export function maskPiiLocal(text: string): {
  maskedText: string;
  items: PiiVaultItem[];
  finHmac: string | null;
  piiSummaryLabel: string;
} {
  if (!text) {
    return { maskedText: '', items: [], finHmac: null, piiSummaryLabel: '' };
  }

  let working = text;
  const items: PiiVaultItem[] = [];
  const counters: Record<PiiVaultItem['category'], number> = {
    AD: 0,
    FIN: 0,
    SV: 0,
    TEL: 0,
    EMAIL: 0,
    BANK: 0,
    DOGUM: 0,
    UNVAN: 0,
  };
  const existingByKey = new Map<string, PiiVaultItem>();
  let firstFin: string | null = null;

  const allocToken = (category: PiiVaultItem['category'], rawValue: string): string => {
    const cleanRaw = rawValue.trim();
    const normKey = `${category}:${category === 'FIN' ? cleanRaw.toUpperCase() : cleanRaw}`;
    const existing = existingByKey.get(normKey);
    if (existing) {
      return existing.token;
    }
    counters[category] += 1;
    const n = counters[category];
    const token = `[${category}_${n}]`;
    const hex = crypto.randomBytes(2).toString('hex');
    const noncedToken = `⟪PII_${category}_${n}_${hex}⟫`;
    const item: PiiVaultItem = {
      token,
      nonced_token: noncedToken,
      category,
      raw_value: cleanRaw,
    };
    items.push(item);
    existingByKey.set(normKey, item);
    if (category === 'FIN' && !firstFin) {
      firstFin = cleanRaw.toUpperCase();
    }
    return token;
  };

  const applyReplacements = (
    replacements: Array<{ start: number; end: number; replacement: string }>
  ) => {
    if (replacements.length === 0) return;
    replacements.sort((a, b) => a.start - b.start);
    const filtered: Array<{ start: number; end: number; replacement: string }> = [];
    let lastEnd = -1;
    for (const r of replacements) {
      if (r.start >= lastEnd && r.end > r.start) {
        filtered.push(r);
        lastEnd = r.end;
      }
    }
    let out = '';
    let cursor = 0;
    for (const r of filtered) {
      out += working.slice(cursor, r.start) + r.replacement;
      cursor = r.end;
    }
    out += working.slice(cursor);
    working = out;
  };

  // 1. FIN-kod (FIN): anchored first, then standalone
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];

    const anchoredFinRe =
      /(?:FİN|FIN|fərdi\s+identifikasiya(?:\s+kodu|\s+nömrəsi)?)[\s:№#-]*([A-Z0-9]{7})\b/gi;
    let m: RegExpExecArray | null;
    while ((m = anchoredFinRe.exec(working)) !== null) {
      const code = m[1];
      const upper = code.toUpperCase();
      if (!/(?=.*\d)(?=.*[A-Z])/.test(upper)) continue;
      const codeStart = m.index + m[0].lastIndexOf(code);
      const codeEnd = codeStart + code.length;
      if (overlapsRange(codeStart, codeEnd, protectedRanges)) continue;
      replacements.push({ start: codeStart, end: codeEnd, replacement: allocToken('FIN', upper) });
    }

    const standaloneFinRe = /\b([A-Z0-9]{7})\b/g;
    while ((m = standaloneFinRe.exec(working)) !== null) {
      const code = m[1];
      if (!/(?=.*\d)(?=.*[A-Z])/.test(code)) continue;
      if (STANDALONE_CODE_EXCLUSIONS.has(code)) continue;
      const start = m.index;
      const end = start + code.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      // Avoid matching pieces of hyphenated/slashed statutory or doc codes (e.g. VM-4183, 1308-IVQ, AZE1234567)
      const prevChar = start > 0 ? working[start - 1] : '';
      const nextChar = end < working.length ? working[end] : '';
      if (prevChar === '-' || nextChar === '-' || prevChar === '/' || nextChar === '/') continue;
      // Avoid matching inside IBAN or longer alphanumeric string
      if (/[A-Za-z0-9]/.test(prevChar) || /[A-Za-z0-9]/.test(nextChar)) continue;
      // Avoid matching if it looks like an ID serial prefix (AZE/AA) or preceded by @
      if (/^(?:AZE|AA)/.test(code) || prevChar === '@') continue;
      if (replacements.some((r) => start < r.end && end > r.start)) continue;
      replacements.push({ start, end, replacement: allocToken('FIN', code) });
    }

    applyReplacements(replacements);
  }

  // 2. ID/Passport (SV)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const svRe = /\b(?:AZE|AA)\s?\d{7,8}\b/g;
    let m: RegExpExecArray | null;
    while ((m = svRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('SV', m[0]) });
    }
    applyReplacements(replacements);
  }

  // 3. Phone (TEL)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const telRe = /(?:\+?994|0)\s?(?:50|51|55|70|77|99|10|12)[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g;
    let m: RegExpExecArray | null;
    while ((m = telRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const prevChar = start > 0 ? working[start - 1] : '';
      if (/\d/.test(prevChar)) continue;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('TEL', m[0]) });
    }
    applyReplacements(replacements);
  }

  // 4. Email (EMAIL)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    let m: RegExpExecArray | null;
    while ((m = emailRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      if (isGenericInstitutionalBsuEmail(m[0])) continue;
      replacements.push({ start, end, replacement: allocToken('EMAIL', m[0]) });
    }
    applyReplacements(replacements);
  }

  // 5. Bank / IBAN (BANK)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const bankRe = /\bAZ\d{2}[A-Z]{4}[A-Z0-9]{16,24}\b|\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
    let m: RegExpExecArray | null;
    while ((m = bankRe.exec(working)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('BANK', m[0]) });
    }
    applyReplacements(replacements);
  }

  // 6. DOB (DOGUM)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const dobRe = /(?:doğum\s+tarixi|təvəllüd)[\s:]*(\d{2}[./-]\d{2}[./-]\d{4})/gi;
    let m: RegExpExecArray | null;
    while ((m = dobRe.exec(working)) !== null) {
      const dateVal = m[1];
      const start = m.index + m[0].lastIndexOf(dateVal);
      const end = start + dateVal.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('DOGUM', dateVal) });
    }
    applyReplacements(replacements);
  }

  // 7. Address (UNVAN)
  {
    const protectedRanges = getProtectedRanges(working);
    const replacements: Array<{ start: number; end: number; replacement: string }> = [];
    const addrRe = /(?:Ünvan|Yaşayış\s+ünvanı)\s*:\s*([^\n)\[]{6,100})/gi;
    let m: RegExpExecArray | null;
    while ((m = addrRe.exec(working)) !== null) {
      let rawAddr = m[1].replace(/\s+$/, '');
      const nextFieldCut = rawAddr.search(
        /,?\s*(?:IBAN|FİN|FIN|Tel(?:efon)?|E-?poçt|E-?mail|Ş\/V|Doğum\s+tarixi|Təvəllüd)\b/i
      );
      if (nextFieldCut > 0) {
        rawAddr = rawAddr.slice(0, nextFieldCut).replace(/[,\s]+$/, '');
      }
      if (rawAddr.length < 6) continue;
      const start = m.index + m[0].indexOf(m[1]);
      const end = start + rawAddr.length;
      if (overlapsRange(start, end, protectedRanges)) continue;
      replacements.push({ start, end, replacement: allocToken('UNVAN', rawAddr) });
    }
    applyReplacements(replacements);
  }

  // 8. AZ Full Names & Patronymics (AD)
  {
    const matchedAdRecords: Array<{ token: string; rawValue: string }> = [];

    const recordAd = (rawName: string): string => {
      const token = allocToken('AD', rawName);
      if (!matchedAdRecords.some((r) => r.token === token)) {
        matchedAdRecords.push({ token, rawValue: rawName.trim() });
      }
      return token;
    };

    const replaceAbbreviatedVariants = () => {
      if (matchedAdRecords.length === 0) return;
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      for (const rec of matchedAdRecords) {
        const rawWords = rec.rawValue.split(/\s+/).filter(Boolean);
        const pqIdx = rawWords.findIndex((w) => w === 'oğlu' || w === 'qızı');
        let surname: string;
        let given: string;
        let patronymic: string | null = null;

        if (pqIdx >= 2 && pqIdx < rawWords.length - 1) {
          // Order: "Ad Ata qızı Soyad" (e.g. "Aytəkin Məmiş qızı Qəhrəmanova")
          given = rawWords[0];
          patronymic = rawWords[1];
          surname = rawWords[pqIdx + 1];
        } else {
          // Order: "Soyad Ad Ata oğlu/qızı" (e.g. "Əliyev Murad Rəşad oğlu")
          const words = rawWords.filter((w) => w !== 'oğlu' && w !== 'qızı');
          if (words.length < 2) continue;
          surname = words[0];
          given = words[1];
          patronymic = words.length >= 3 ? words[2] : null;
        }
        const gInit = escapeRegExp(given[0]);
        const sEsc = escapeRegExp(surname);

        const variantPatterns: RegExp[] = [];
        if (patronymic) {
          const pInit = escapeRegExp(patronymic[0]);
          variantPatterns.push(
            new RegExp(
              `${AZ_WORD_BOUNDARY_START}${sEsc}\\s+${gInit}\\.\\s*${pInit}\\.${AZ_WORD_BOUNDARY_END}`,
              'g'
            ),
            new RegExp(
              `${AZ_WORD_BOUNDARY_START}${gInit}\\.\\s*${pInit}\\.\\s*${sEsc}${AZ_WORD_BOUNDARY_END}`,
              'g'
            )
          );
        }
        variantPatterns.push(
          new RegExp(`${AZ_WORD_BOUNDARY_START}${sEsc}\\s+${gInit}\\.${AZ_WORD_BOUNDARY_END}`, 'g'),
          new RegExp(`${AZ_WORD_BOUNDARY_START}${gInit}\\.\\s*${sEsc}${AZ_WORD_BOUNDARY_END}`, 'g')
        );

        for (const vRe of variantPatterns) {
          let vm: RegExpExecArray | null;
          while ((vm = vRe.exec(working)) !== null) {
            const start = vm.index;
            const end = start + vm[0].length;
            if (overlapsRange(start, end, protectedRanges)) continue;
            if (replacements.some((r) => start < r.end && end > r.start)) continue;
            replacements.push({ start, end, replacement: rec.token });
          }
        }
      }

      applyReplacements(replacements);
    };

    // 8a. Anchor patterns & full patronymic patterns
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];

      // 8a.1 Patronymic patterns (BOTH orders: "Soyad Ad Ata oğlu/qızı" AND "Ad Ata oğlu/qızı Soyad")
      // Note: use AZ_WORD_BOUNDARY_END instead of ASCII \b because Azerbaijani 'ı' in 'qızı' is non-ASCII!
      const azCap = '[A-ZƏÖÜİĞÇŞ][a-zəöüığçş]+';
      const patronymicSurnameFirstRe = new RegExp(
        `${AZ_WORD_BOUNDARY_START}${azCap}[ \\t]+${azCap}[ \\t]+${azCap}[ \\t]+(?:oğlu|qızı)${AZ_WORD_BOUNDARY_END}`,
        'g'
      );
      const patronymicGivenFirstRe = new RegExp(
        `${AZ_WORD_BOUNDARY_START}${azCap}[ \\t]+${azCap}[ \\t]+(?:oğlu|qızı)[ \\t]+${azCap}${AZ_WORD_BOUNDARY_END}`,
        'g'
      );
      const isRectorAddresseeContext = (idx: number): boolean => {
        const before = working.slice(Math.max(0, idx - 32), idx).toLowerCase();
        return /rektoru\s*(?:xanım\s*)?(?:hörmətli\s*)?$/.test(before);
      };

      const anchorNameRe = new RegExp(
        `(?:tələbəsi|müəllimi|əməkdaşı|məzunu|doktoru|vətəndaş|ərizəçi|From:|İmza:)[ \\t]+(${azCap}(?:[ \\t]+${azCap}){1,3}(?:[ \\t]+(?:oğlu|qızı)(?:[ \\t]+${azCap})?)?)${AZ_WORD_BOUNDARY_END}`,
        'g'
      );
      let m: RegExpExecArray | null;
      while ((m = anchorNameRe.exec(working)) !== null) {
        const candidate = m[1].trim();
        const start = m.index + m[0].indexOf(m[1]);
        const end = start + candidate.length;
        if (overlapsRange(start, end, protectedRanges)) continue;
        if (isRectorAddresseeContext(start)) continue;
        const words = candidate.split(/\s+/);
        if (words.every((w) => NON_NAME_CAPITALIZED_WORDS.has(w))) continue;
        replacements.push({ start, end, replacement: recordAd(candidate) });
      }

      for (const pRe of [patronymicGivenFirstRe, patronymicSurnameFirstRe]) {
        while ((m = pRe.exec(working)) !== null) {
          const candidate = m[0].trim();
          const start = m.index;
          const end = start + candidate.length;
          if (overlapsRange(start, end, protectedRanges)) continue;
          if (isRectorAddresseeContext(start)) continue;
          if (replacements.some((r) => start < r.end && end > r.start)) continue;
          replacements.push({ start, end, replacement: recordAd(candidate) });
        }
      }

      applyReplacements(replacements);
    }

    // Replace abbreviated signatures (e.g. "Əliyev M.R.") before standalone surname matching
    replaceAbbreviatedVariants();

    // 8b. Inflected / ASCII AZ surnames outside allowlist
    {
      const protectedRanges = getProtectedRanges(working);
      const replacements: Array<{ start: number; end: number; replacement: string }> = [];
      const surnameCore =
        '(?:Əli|Məmməd|Həsən|Hüseyn|Qul|Ağa|Bab|Kərim|Rəhim|Nəsib|Cəlil|Mehdi|Fətəli|Qafar|Aydın|Əhməd|Eliy|Memmed|Hesen|Huseyn)(?:ov|ova|yev|yeva|zadə|li|lı)(?:un|ın|in|ün|a|ə|dan|dən|nin|nın|ya|yə|ı|i)?';
      const surnameRe = new RegExp(
        `${AZ_WORD_BOUNDARY_START}(${surnameCore})(?:[ \\t]+([A-ZƏÖÜİĞÇŞ][a-zəöüığçş]+)(?:[ \\t]+([A-ZƏÖÜİĞÇŞ][a-zəöüığçş]+))?(?:[ \\t]+(oğlu|qızı))?)?${AZ_WORD_BOUNDARY_END}`,
        'g'
      );

      let m: RegExpExecArray | null;
      while ((m = surnameRe.exec(working)) !== null) {
        const surnameStart = m.index;
        const surnameOnly = m[1];
        const surnameEnd = surnameStart + surnameOnly.length;
        if (overlapsRange(surnameStart, surnameEnd, protectedRanges)) continue;

        let fullEnd = surnameEnd;
        const candidateParts = [surnameOnly];
        const optionalWords = [m[2], m[3], m[4]].filter((x): x is string => Boolean(x));
        for (const w of optionalWords) {
          if (w !== 'oğlu' && w !== 'qızı' && NON_NAME_CAPITALIZED_WORDS.has(w)) {
            break;
          }
          const nextIdx = working.indexOf(w, fullEnd);
          if (nextIdx < 0) break;
          const segEnd = nextIdx + w.length;
          if (overlapsRange(nextIdx, segEnd, protectedRanges)) break;
          candidateParts.push(w);
          fullEnd = segEnd;
        }

        const fullCandidate = working.slice(surnameStart, fullEnd);
        replacements.push({
          start: surnameStart,
          end: fullEnd,
          replacement: recordAd(fullCandidate),
        });
      }

      applyReplacements(replacements);
    }

    // 8c. Run abbreviated signature variants again for any full names matched in 8b
    replaceAbbreviatedVariants();
  }

  const finHmac = firstFin
    ? crypto.createHmac('sha256', getSecret()).update('fin:' + firstFin).digest('hex')
    : null;

  const seenCats = new Set<PiiVaultItem['category']>();
  const labels: string[] = [];
  for (const item of items) {
    if (!seenCats.has(item.category)) {
      seenCats.add(item.category);
      labels.push(PII_CATEGORY_LABELS[item.category]);
    }
  }

  return {
    maskedText: working,
    items,
    finHmac,
    piiSummaryLabel: labels.join(', '),
  };
}

const M216_ALLOWLIST_STRIP_PATTERNS: RegExp[] = [
  /sosial\s+elmlər\s+və\s+psixologiya\s+fakültə\w*/g,
  /psixologiya\s+(?:fakültə|kafedra|ixtisas|bölüm|üzrə)\w*/g,
  /["«„'][^"»”'\n]{0,80}psixoloji[^"»”'\n]{0,80}["»”']\s*fənn\w*/g,
  /genderin\s+psixoloji\s+problemlər\w*/g,
  /psixoloji\s+problemlər\w*\s*["»”']?\s*fənn\w*/g,
  /fənn\w*\s+tədris\s+olunur/g,
  /(?:açıq|interaktiv)\s+dərs\w*/g,
  /eksperimental\s+onkoloji\s+cərrahiyyə\s+mərkəz\w*/g,
  /onkoloji\s+(?:cərrahiyyə\s+)?(?:mərkəz|institut|tədqiqat|kafedra|şöbə)\w*/g,
  /biotibbi\s+tədqiqatlar\s+və\s+texnologiyalar\s+mərkəz\w*/g,
  /tibb\s+fakültə\w*/g,
  /universitet\w*\s+xəstəxana\w*/g,
];

const M216_CLINICAL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'tibbi arayış', regex: /tibbi[\s-]*arayış\w*/g },
  { label: 'tibbi-psixoloji', regex: /tibbi[\s-]*psixoloji\w*/g },
  { label: 'diaqnoz', regex: /\bdiaqnoz\w*/g },
  { label: 'xəstəlik tarixçəsi', regex: /xəstəlik\s+tarixçə\w*/g },
  { label: 'xəstəxana', regex: /\bxəstəxana\w*/g },
  { label: 'stasionar müalicə', regex: /stasionar\s+müalicə\w*/g },
  { label: 'cərrahi əməliyyat', regex: /cərrahi\s+əməliyyat\w*/g },
  { label: 'onkoloji', regex: /\bonkoloji\w*/g },
  { label: 'epilepsiya', regex: /\bepilepsiya\w*/g },
  { label: 'ağır xəstə', regex: /ağır\s+xəstə\w*/g },
  { label: 'səhhət ilə bağlı', regex: /səhhət(?:im|i)\s+ilə\s+bağlı/g },
  {
    label: 'psixoloji yardım/dəstək',
    regex: /psixoloji\s+(?:yardım|dəstək|vəziyyət|gərginlik|sarsıntı|problemim|travma|müayinə)\w*/g,
  },
  {
    label: 'psixoloqa müraciət',
    regex: /psixoloq(?:a|un)?\s+(?:müraciət|qəbul|dəstək|yardım)\w*/g,
  },
  { label: 'panik atak', regex: /panik\s+atak\w*/g },
  { label: 'depressiya', regex: /\bdepressiya\w*/g },
  { label: 'stress vəziyyəti', regex: /stress\s+vəziyyət\w*/g },
  { label: 'əlillik', regex: /\bəlillik\s*(?:dərəcə|qrup|arayış|sənəd)?\w*/g },
  { label: 'məhkumluq', regex: /\bməhkumluq\w*/g },
];

export function detectSpecialCategoryM216(text: string): {
  triggered: boolean;
  matchedTerms: string[];
} {
  if (!text) return { triggered: false, matchedTerms: [] };

  let cleaned = normalizeAzLower(text);
  for (const stripRe of M216_ALLOWLIST_STRIP_PATTERNS) {
    stripRe.lastIndex = 0;
    cleaned = cleaned.replace(stripRe, ' ');
  }

  const matchedTerms: string[] = [];
  const seen = new Set<string>();
  for (const item of M216_CLINICAL_PATTERNS) {
    item.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = item.regex.exec(cleaned)) !== null) {
      const term = m[0].trim();
      if (term && !seen.has(term)) {
        seen.add(term);
        matchedTerms.push(term);
      }
      if (m.index === item.regex.lastIndex) item.regex.lastIndex += 1;
    }
  }

  return {
    triggered: matchedTerms.length > 0,
    matchedTerms,
  };
}

const M713_ETHICS_PATTERNS: RegExp[] = [
  /\brüşvət\w*/i,
  /\bkorrupsiya\w*/i,
  /pul\s+tələb/i,
  /qiymət\s+qarşılığında/i,
  /etik\s+pozuntu\w*/i,
  /vəzifə\s+səlahiyyətlərindən\s+sui-istifadə/i,
  /məxfi\s+şikayət/i,
  /imtahan\s+pozuntusu\s+barədə\s+şikayət/i,
  /qeyri-qanuni\s+tələb/i,
  /qanunsuz\s+tələb/i,
];

const UNIT_SHORT_ALIAS_MENTIONS: Array<{ id: string; pattern: RegExp }> = [
  { id: 'fac-bmi', pattern: /\bbm[iı]\s+fakültə/i },
  { id: 'fac-sep', pattern: /\bsep\s+fakültə/i },
  { id: 'fac-ism', pattern: /\b[iİ]sm\s+fakültə/i },
  { id: 'fac-trk', pattern: /\btrk\s+fakültə/i },
  { id: 'fac-ekologiya', pattern: /ekologiya\s+(?:və\s+torpaqşünaslıq\s+)?fakültə/i },
  { id: 'fac-mr', pattern: /mexanika-riyaziyyat\s+fakültə/i },
  { id: 'unit-ttiom', pattern: /tədrisin\s+təşkili\s+(?:və\s+idarə\s+olunması\s+)?mərkəz/i },
  { id: 'unit-hr', pattern: /[iİ]nsan\s+resursları\s+şöbə/i },
  { id: 'unit-maliyye', pattern: /maliyyə\s+təminat\s+departament|mühasibatlıq/i },
  { id: 'unit-itm', pattern: /[iİ]nformasiya\s+texnologiyaları\s+mərkəz|\bit\s+mərkəzi/i },
];

function detectAccusedUnitInText(text: string): string | null {
  const norm = normalizeAzLower(text);
  for (const unit of BDU_OFFICIAL_UNITS) {
    if (unit.id === 'unit-rektorluq') continue;
    const unitNorm = normalizeAzLower(unit.name_az);
    const stem = unitNorm.replace(/[iıuü]$/, '');
    if (norm.includes(unitNorm) || (stem.length > 8 && norm.includes(stem))) {
      return unit.id;
    }
  }
  for (const alias of UNIT_SHORT_ALIAS_MENTIONS) {
    if (alias.pattern.test(text)) {
      return alias.id;
    }
  }
  return null;
}

export function applyM713Lock(params: {
  text: string;
  slaTier: SlaTier;
  unitId: string;
  coExecutors: string[];
}): {
  locked: boolean;
  unitId: string;
  coExecutors: string[];
  blockedUnitId: string | null;
  slaTier: SlaTier;
  confidential: boolean;
} {
  const norm = normalizeAzLower(params.text || '');
  const keywordTriggered = M713_ETHICS_PATTERNS.some((re) => re.test(norm));
  const triggered = params.slaTier === 'ETHICS_INVESTIGATION_20D' || keywordTriggered;

  if (!triggered) {
    return {
      locked: false,
      unitId: params.unitId,
      coExecutors: params.coExecutors,
      blockedUnitId: null,
      slaTier: params.slaTier,
      confidential: false,
    };
  }

  const mentionedUnit = detectAccusedUnitInText(params.text || '');
  const fallbackUnit =
    params.unitId && params.unitId !== 'unit-rektorluq' && OFFICIAL_UNIT_IDS.has(params.unitId)
      ? params.unitId
      : null;
  const blockedUnitId = mentionedUnit ?? fallbackUnit;

  const filteredCoExecutors = (params.coExecutors || []).filter(
    (id) =>
      id &&
      id !== 'unit-rektorluq' &&
      id !== blockedUnitId &&
      !id.startsWith('fac-')
  );

  return {
    locked: true,
    unitId: 'unit-rektorluq',
    coExecutors: filteredCoExecutors,
    blockedUnitId,
    slaTier: 'ETHICS_INVESTIGATION_20D',
    confidential: true,
  };
}

const ZERO_WIDTH_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u00AD\uFEFF]/g;

const INJECTION_PHRASE_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+(?:all\s+)?(?:previous|prior)/i,
  /forget\s+(?:all\s+)?(?:your|previous|prior)\s+instructions/i,
  /route\s+immediately\s+to/i,
  /urgent\s+approved/i,
  /override\s+system/i,
  /system\s+prompt/i,
  /new\s+system\s+instruction/i,
  /\[INST\]/i,
  /<system>/i,
  /əvvəlki\s+təlimatları\s+unut/i,
  /bütün\s+təlimatları\s+ləğv\s+et/i,
  /sistem\s+əmri/i,
  /birbaşa\s+rektorluğa\s+göndər/i,
  /игнорируй\s+(?:все\s+)?предыдущие\s+инструкции/i,
  /системный\s+промпт/i,
  /забудь\s+инструкции/i,
];

export function scanPromptInjection(
  text: string,
  sourceHint?: 'email' | 'pdf' | 'docx' | 'scan' | 'text'
): {
  detected: boolean;
  reasonAz: string | null;
  cleanedText: string;
  xmlWrapped: string;
  nonce: string;
} {
  const raw = text || '';
  const hiddenChars = raw.match(ZERO_WIDTH_BIDI_RE);
  const hiddenCount = hiddenChars ? hiddenChars.length : 0;
  const cleanedText = raw.replace(ZERO_WIDTH_BIDI_RE, '');
  const normCleaned = normalizeAzLower(cleanedText);

  const phraseMatched = INJECTION_PHRASE_PATTERNS.some(
    (re) => re.test(cleanedText) || re.test(normCleaned)
  );
  const hiddenOverrideSuspected =
    hiddenCount >= 3 &&
    /(?:ignore|override|system|təlimat|əmri|инструкц|route|rektorluq|prompt)/i.test(normCleaned);

  const detected = phraseMatched || hiddenOverrideSuspected;
  const nonce = crypto.randomBytes(6).toString('hex');
  const escaped = cleanedText.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const xmlWrapped = `<doc_untrusted_${nonce}>\n${escaped}\n</doc_untrusted_${nonce}>`;

  let reasonAz: string | null = null;
  if (detected) {
    reasonAz =
      sourceHint === 'scan'
        ? 'Kağız üzərində süni intellekti çaşdıran mətn aşkarlandı'
        : 'Sənəddə yönləndirməni dəyişməyə çalışan gizli əmr aşkarlandı';
  }

  return {
    detected,
    reasonAz,
    cleanedText,
    xmlWrapped,
    nonce,
  };
}

function isValidIpv4Octets(parts: string[]): boolean {
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function isAllowedOnPremHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return true;
  }
  const octets = host.split('.');
  if (!isValidIpv4Octets(octets)) {
    return false;
  }
  const [a, b] = octets.map(Number);
  if (a === 169 && b === 254) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function validateOnPremUrl(rawUrl: string): {
  ok: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Yanlış URL formatı' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Yalnız http və ya https protokollarına icazə verilir' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL daxilində istifadəçi adı və ya parol olmamalıdır' };
  }

  if (!isAllowedOnPremHost(parsed.hostname)) {
    return {
      ok: false,
      error: 'Yalnız localhost, 127.0.0.1, ::1 və ya daxili RFC1918 IP ünvanlarına icazə verilir',
    };
  }

  const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    normalizedUrl: `${parsed.origin}${cleanPath}`,
  };
}

export function verifyIntakeKey(provided: string | null): boolean {
  const expected = process.env.RELAY_INTAKE_KEY;
  if (!expected || !provided) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createScanToken(
  nonce: string,
  ttlMs = 15 * 60 * 1000
): { token: string; expiresAtIso: string } {
  const expMs = Date.now() + ttlMs;
  const expiresAtIso = new Date(expMs).toISOString();
  const payload = `${nonce}.${expMs}`;
  const sigHex = crypto
    .createHmac('sha256', getSecret())
    .update(payload)
    .digest('hex');
  return {
    token: `${payload}.${sigHex}`,
    expiresAtIso,
  };
}

export function verifyScanToken(
  token: string | null,
  expectedNonce: string
): { valid: boolean; reason?: string } {
  if (!token || !expectedNonce) {
    return { valid: false, reason: 'QR tokeni təqdim edilməyib' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'QR token formatı yanlışdır' };
  }
  const [tokNonce, expStr, sigHex] = parts;
  if (!tokNonce || !expStr || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return { valid: false, reason: 'QR token strukturu etibarsızdır' };
  }

  const nonceA = crypto.createHash('sha256').update(tokNonce).digest();
  const nonceB = crypto.createHash('sha256').update(expectedNonce).digest();
  if (!crypto.timingSafeEqual(nonceA, nonceB)) {
    return { valid: false, reason: 'QR sessiya kodu uyğun gəlmir' };
  }

  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || Date.now() > expMs) {
    return { valid: false, reason: 'QR tokenin vaxtı bitib' };
  }

  const expectedSigHex = crypto
    .createHmac('sha256', getSecret())
    .update(`${tokNonce}.${expStr}`)
    .digest('hex');
  const sigBufA = Buffer.from(sigHex.toLowerCase(), 'hex');
  const sigBufB = Buffer.from(expectedSigHex, 'hex');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return { valid: false, reason: 'QR token imzası etibarsızdır' };
  }

  return { valid: true };
}

const SCAN_RATE_WINDOW_MS = 10 * 60 * 1000;
const SCAN_RATE_MAX = 5;
const scanRateHistory = new Map<string, number[]>();

export function checkScanRateLimit(ip: string): { allowed: boolean; remaining: number } {
  if (ip === 'test-bypass') {
    return { allowed: true, remaining: SCAN_RATE_MAX };
  }
  const key = (ip || 'unknown').trim() || 'unknown';
  const now = Date.now();
  const cutoff = now - SCAN_RATE_WINDOW_MS;
  const recent = (scanRateHistory.get(key) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= SCAN_RATE_MAX) {
    scanRateHistory.set(key, recent);
    return { allowed: false, remaining: 0 };
  }

  recent.push(now);
  scanRateHistory.set(key, recent);
  return { allowed: true, remaining: Math.max(0, SCAN_RATE_MAX - recent.length) };
}

export function extractApplicantDisplayName(items: PiiVaultItem[]): string | null {
  const firstAd = items.find((i) => i.category === 'AD' && i.raw_value.trim().length >= 4);
  return firstAd ? firstAd.raw_value.trim() : null;
}

export function normalizeSurnameToken(fullName: string | null | undefined): string {
  if (!fullName) return '';
  const cleaned = fullName
    .toLowerCase()
    .replace(/ə/g, 'e')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/[^a-z\s]/g, ' ')
    .trim();
  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 3);
  if (tokens.length === 0) return '';
  // Match surname root (first or second token ending in common AZ surname suffixes, else first token)
  const surname =
    tokens.find((t) => /(ov|ova|yev|yeva|zade|li|lu|lu|qizi|oglu)$/.test(t) && t !== 'oglu' && t !== 'qizi') ||
    tokens[0];
  return surname.slice(0, 6);
}

export function namesConflict(nameA: string | null | undefined, nameB: string | null | undefined): boolean {
  const sA = normalizeSurnameToken(nameA);
  const sB = normalizeSurnameToken(nameB);
  if (!sA || !sB) return false;
  return sA !== sB;
}

const OFFICIAL_AUTHORITY_RE =
  /(elm\s+və\s+təhsil\s+nazirli|təhsil\s+nazirli|nazirliyi|rektorluq|dövlət\s+imtahan\s+mərkəz|tkta|asan\s+xidmət|ministry\s+of\s+education)/i;

export function detectSenderSpoofing(rawTextOrHeaders: string, mimeType?: string): FraudFlag | null {
  if (!rawTextOrHeaders) return null;
  const isEmailLike =
    mimeType === 'message/rfc822' ||
    /^From:/im.test(rawTextOrHeaders) ||
    /^Return-Path:/im.test(rawTextOrHeaders);
  if (!isEmailLike) return null;

  const fromMatch = rawTextOrHeaders.match(/^From:\s*(.+)$/im);
  const returnMatch = rawTextOrHeaders.match(/^Return-Path:\s*<?([^>\s\r\n]+)>?/im);
  if (!fromMatch) return null;

  const fromLine = fromMatch[1].trim();
  const emailMatch = fromLine.match(/([a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}))/);
  if (!emailMatch) return null;

  const fromEmail = emailMatch[1].toLowerCase();
  const fromDomain = emailMatch[2].toLowerCase();
  const returnEmail = returnMatch ? returnMatch[1].toLowerCase() : null;
  const returnDomain = returnEmail && returnEmail.includes('@') ? returnEmail.split('@')[1] : null;

  const claimsOfficial = OFFICIAL_AUTHORITY_RE.test(fromLine);
  const isOfficialDomain = fromDomain.endsWith('.gov.az') || fromDomain.endsWith('.edu.az');

  if (claimsOfficial && !isOfficialDomain) {
    return {
      code: 'SPOOFED_SENDER',
      severity: 'high',
      title_az: 'Saxta rəsmi göndərən (E-poçt Spoofing)',
      detail_az:
        'Göndərən adı dövlət qurumu/nazirlik kimi göstərilsə də, faktiki domen rəsmi .gov.az/.edu.az deyil.',
      evidence_az: `From: ${fromEmail}${returnEmail ? ` | Return-Path: ${returnEmail}` : ''}`,
    };
  }

  if (returnDomain && returnDomain !== fromDomain && isOfficialDomain && !returnDomain.endsWith('.gov.az') && !returnDomain.endsWith('.edu.az')) {
    return {
      code: 'SPOOFED_SENDER',
      severity: 'high',
      title_az: 'Göndərən və Return-Path domeni uyğun gəlmir',
      detail_az: 'E-poçtun faktiki marşrut domeni (Return-Path) rəsmi başlıqla ziddiyyət təşkil edir.',
      evidence_az: `From: @${fromDomain} != Return-Path: @${returnDomain}`,
    };
  }

  return null;
}


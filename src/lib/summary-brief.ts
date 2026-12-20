import { formatAzDate, getShortUnitNameAz, getSlaMeta } from './taxonomy';
import { unmaskTextForClerk } from './security-shield';
import type { DocumentRow, PiiVaultItem, SummaryBrief } from './types';

/**
 * Azerbaijani-safe case folding for search queries so 'İ'/'I'/'ı'/'i' match reliably.
 */
export function normalizeAzSearch(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .trim();
}

function extractWhoAz(
  doc: Pick<DocumentRow, 'extracted_text_original' | 'mime_type' | 'source_channel' | 'special_category_m216'>
): string {
  const text = doc.extracted_text_original || '';

  // Email From header
  if (doc.mime_type === 'message/rfc822') {
    const fromMatch = text.match(/^From:\s*"?([^"<\n]+?)"?\s*(?:<([^>\n]+)>)?$/im);
    if (fromMatch) {
      const name = (fromMatch[1] || '').trim();
      const addr = (fromMatch[2] || '').trim();
      if (name && name.length <= 64) return name;
      if (addr) return addr;
    }
  }

  // Common BDU role + faculty phrases before "tərəfindən"
  const rolePatterns: RegExp[] = [
    /([^\n.]{6,90}?(?:fakültəsinin|mərkəzinin|şöbəsinin|universitetinin)[^\n.]{0,50}?(?:tələbəsi|məzunu|əməkdaşı|mütəxəssisi|direktoru|müəllimi|dekanlığı|dekanı))/iu,
    /(Tələbə\s+[^\n.(]{4,45})/u,
    /([A-ZƏÖÜİĞÇŞ][^\n.]{4,70}?\s+(?:fakültəsi|qrup\s+[A-ZƏÖÜİĞÇŞ0-9-]+)[^\n.]{0,30}?tələbəsi)/u,
    /(Azərbaycan\s+Respublikası\s+[^\n.,]{6,70}?(?:Nazirliyi|Agentliyi|Komitəsi))/iu,
    /(University\s+of\s+[A-Za-z\s]{3,40}|Office\s+of\s+[A-Za-z\s]{3,40})/i,
  ];
  for (const re of rolePatterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const cleaned = m[1].replace(/\s+/g, ' ').replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '');
      if (cleaned.length >= 6 && cleaned.length <= 96) {
        return cleaned;
      }
    }
  }

  if (doc.special_category_m216 === 1) {
    return 'BDU tələbəsi / əməkdaşı (Məxfi · M.2.1.6)';
  }
  if (doc.source_channel === 'mobile_scan') {
    return 'Kağız müraciət (Mobil skan)';
  }
  return 'Vətəndaş / BDU müraciətçisi';
}

function extractWhatAz(
  doc: Pick<DocumentRow, 'summary_az' | 'subject_title' | 'extracted_text_original' | 'reason_az'>
): string {
  const summary = (doc.summary_az || '').trim();
  const text = (doc.extracted_text_original || '').trim();

  const isTitleCopy =
    normalizeAzSearch(summary) === normalizeAzSearch(doc.subject_title || '');
  if (summary.length >= 45 && !isTitleCopy) {
    return summary;
  }

  const sentences = text
    .replace(/\r\n/g, '\n')
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 25 && s.length <= 240);

  const requestSentence = sentences.find((s) =>
    /(?:xahiş\s+edir|tələb\s+olun|tələb\s+edir|icazə\s+ver|təmin\s+edil|müraciət\s+edir|təklif\s+edir|request|kindly)/iu.test(s)
  );
  if (requestSentence) {
    return requestSentence;
  }

  const substantiveSentence = sentences.find(
    (s) =>
      s.length >= 35 &&
      !/^(?:ƏRİZƏ|XİDMƏTİ\s+MƏKTUB|XİDMƏTİ\s+TƏQDİMAT|TƏQDİMAT|AKT|MƏKTUB|Bakı\s+Dövlət\s+Universitetinin|Tarix\s*:|İmza\s*:)/iu.test(
        s
      )
  );
  if (substantiveSentence) {
    return substantiveSentence;
  }

  return summary || doc.subject_title || doc.reason_az || 'Rəsmi universitet müraciəti';
}

function buildActionAz(
  doc: Pick<
    DocumentRow,
    'folder' | 'final_unit_id' | 'execution_type' | 'm713_conflict_lock' | 'special_category_m216' | 'signature_status' | 'sla_working_days'
  >
): string {
  if (doc.folder === 'quarantine') {
    return 'Karantin · İcraya göndərməyin';
  }
  if (doc.folder === 'spam' || doc.final_unit_id === 'out-of-scope-spam') {
    return 'Kənar müraciət · AzDOC-a göndərilmir';
  }
  if (doc.m713_conflict_lock === 1) {
    return 'Rektorluq · Məxfi araşdırma (M.7.13)';
  }
  if (doc.special_category_m216 === 1) {
    return `${getShortUnitNameAz(doc.final_unit_id)} · Məxfi lokal icra`;
  }

  const shortUnit = getShortUnitNameAz(doc.final_unit_id);
  const execType = doc.execution_type || 'Cavab hazırlanmalı';
  return `${shortUnit} · ${execType}`;
}

function clipText(val: string, maxLen: number): string {
  const clean = val.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function buildSummaryBrief(
  doc: Pick<
    DocumentRow,
    | 'summary_az'
    | 'subject_title'
    | 'extracted_text_original'
    | 'reason_az'
    | 'mime_type'
    | 'source_channel'
    | 'folder'
    | 'final_unit_id'
    | 'sla_tier'
    | 'sla_working_days'
    | 'sla_law_article'
    | 'due_date_iso'
    | 'execution_type'
    | 'm713_conflict_lock'
    | 'special_category_m216'
    | 'signature_status'
  >,
  storedBrief?: Partial<SummaryBrief> | null,
  piiItems?: PiiVaultItem[] | null
): SummaryBrief {
  const slaMeta = getSlaMeta(doc.sla_tier);
  const workingDays = doc.sla_working_days || slaMeta.working_days;
  const daysText = workingDays <= 1 ? '24 saat' : `${workingDays} iş günü`;
  const dueText = doc.due_date_iso ? `Son: ${formatAzDate(doc.due_date_iso)}` : '';
  const lawShort = (doc.sla_law_article || slaMeta.law_article).replace(/^Maddə\s+/i, 'M.');

  // Always compute crisp statutory SLA deadline for Müddət (never bare submission date!)
  const deterministicWhen =
    doc.folder === 'spam'
      ? 'Müddət tətbiq edilmir'
      : doc.folder === 'quarantine'
        ? `Bloklanıb · ${daysText} (${lawShort})`
        : `${daysText} (${lawShort})${dueText ? ` · ${dueText}` : ''}`;

  const fallbackWhat = unmaskTextForClerk(extractWhatAz(doc), piiItems);
  const cleanSummaryAz = unmaskTextForClerk(doc.summary_az, piiItems);
  const summaryNotTitle =
    cleanSummaryAz &&
    cleanSummaryAz.length >= 40 &&
    normalizeAzSearch(cleanSummaryAz) !== normalizeAzSearch(doc.subject_title || '');

  const storedHeadline = unmaskTextForClerk(storedBrief?.headline_az, piiItems);
  const headline =
    (storedHeadline && storedHeadline.length >= 20 ? storedHeadline : null) ||
    (summaryNotTitle ? cleanSummaryAz : fallbackWhat);

  const storedWho = unmaskTextForClerk(storedBrief?.who_az, piiItems);
  const whoAz = clipText(storedWho || extractWhoAz(doc), 68);

  const storedWhat = unmaskTextForClerk(storedBrief?.what_az, piiItems);
  const whatAz = storedWhat || fallbackWhat;

  // Keep Tələb concise (<= 75 chars) so the inline metadata strip stays tight and balanced
  const storedAction = unmaskTextForClerk(storedBrief?.action_az, piiItems);
  const actionRaw =
    storedAction && storedAction.length <= 75 ? storedAction : buildActionAz(doc);

  return {
    headline_az: headline,
    who_az: whoAz,
    what_az: whatAz,
    when_az: deterministicWhen,
    action_az: clipText(actionRaw, 75),
  };
}

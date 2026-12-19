'use client';

import React from 'react';

export function formatShortTimeAz(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatShortDateAz(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function shortSha256(hash: string | null | undefined): string {
  if (!hash || hash.length < 12) return hash || '—';
  return `${hash.slice(0, 4)}...${hash.slice(-4)}`;
}

export function shortHashMid(hash: string | null | undefined): string {
  if (!hash || hash.length < 12) return hash || '—';
  return `${hash.slice(0, 6)}...${hash.slice(-4)}`;
}

/**
 * Renders text with soft yellow X-Ray highlights on evidence quotes AND
 * crisp emerald ASCII pills for masked tokens like [AD_1], [FIN_1], [TEL_1].
 */
export function renderHighlightedDocumentText(
  text: string,
  evidenceQuotes: string[] = [],
  highlightPiiPills = false
): React.ReactNode {
  if (!text) return null;

  // Build segments splitting by evidence quotes first
  let segments: Array<{ text: string; isQuote: boolean }> = [{ text, isQuote: false }];
  const validQuotes = evidenceQuotes
    .map((q) => q.trim())
    .filter((q) => q.length >= 6);

  for (const quote of validQuotes) {
    const next: Array<{ text: string; isQuote: boolean }> = [];
    const qLower = quote.toLowerCase();
    for (const seg of segments) {
      if (seg.isQuote) {
        next.push(seg);
        continue;
      }
      const lower = seg.text.toLowerCase();
      let cursor = 0;
      let idx = lower.indexOf(qLower, cursor);
      if (idx === -1) {
        next.push(seg);
        continue;
      }
      while (idx !== -1) {
        if (idx > cursor) {
          next.push({ text: seg.text.slice(cursor, idx), isQuote: false });
        }
        next.push({ text: seg.text.slice(idx, idx + quote.length), isQuote: true });
        cursor = idx + quote.length;
        idx = lower.indexOf(qLower, cursor);
      }
      if (cursor < seg.text.length) {
        next.push({ text: seg.text.slice(cursor), isQuote: false });
      }
    }
    segments = next;
  }

  const renderPiiTokens = (chunk: string, keyPrefix: string) => {
    if (!highlightPiiPills) return chunk;
    const tokenRe = /(\[(?:AD|FIN|SV|TEL|EMAIL|BANK|DOGUM|UNVAN)_\d+\])/g;
    const parts = chunk.split(tokenRe);
    return parts.map((part, i) => {
      if (tokenRe.test(part)) {
        tokenRe.lastIndex = 0;
        return (
          <span
            key={`${keyPrefix}-p-${i}`}
            className="inline-flex items-center rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[12px] font-semibold text-emerald-800 border border-emerald-200/80 mx-0.5 align-baseline whitespace-nowrap"
          >
            {part}
          </span>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${i}`}>{part}</React.Fragment>;
    });
  };

  return segments.map((seg, i) =>
    seg.isQuote ? (
      <mark
        key={`q-${i}`}
        className="rounded-sm bg-[#FEF08A]/80 px-0.5 text-[#111827] font-normal"
      >
        {renderPiiTokens(seg.text, `q-${i}`)}
      </mark>
    ) : (
      <React.Fragment key={`n-${i}`}>
        {renderPiiTokens(seg.text, `n-${i}`)}
      </React.Fragment>
    )
  );
}

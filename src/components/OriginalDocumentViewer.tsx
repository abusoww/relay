'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mail,
  Paperclip,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AttachmentFileMeta } from '@/lib/types';

export interface OriginalViewerDoc {
  id: string;
  original_filename: string;
  mime_type?: string | null;
  processing_channel?: 'A' | 'B';
  page_count?: number;
  subject_title?: string;
  extracted_text_original: string;
  attachments?: string[];
  attachment_files?: AttachmentFileMeta[];
  status?: string;
  source_channel?: string;
  is_spoofed_sender?: boolean;
  file_sha256?: string | null;
}

export interface OriginalDocumentViewerProps {
  doc: OriginalViewerDoc;
  theme?: 'light' | 'dark';
  minHeightClass?: string;
  hideToolbar?: boolean;
  zoom?: number;
  onZoomChange?: (nextZoom: number) => void;
}

export class ViewerErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey?: string },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; resetKey?: string }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Görüntüləyici xətası' };
  }

  componentDidUpdate(prevProps: { resetKey?: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center space-y-2 text-amber-950">
          <AlertTriangle size={22} className="mx-auto text-amber-600" />
          <div className="text-[13.5px] font-semibold">Sənəd önizləməsi yüklənmədi</div>
          <p className="text-[12px] text-amber-800">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-[12px] font-medium text-amber-900 hover:bg-amber-100"
          >
            <RefreshCw size={12} />
            <span>Yenidən cəhd et</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function isImageViewerDoc(
  doc: Pick<OriginalViewerDoc, 'mime_type' | 'original_filename'>
): boolean {
  const mime = (doc.mime_type || '').toLowerCase();
  const fn = (doc.original_filename || '').toLowerCase();
  return (
    mime.startsWith('image/') ||
    fn.endsWith('.jpg') ||
    fn.endsWith('.jpeg') ||
    fn.endsWith('.png') ||
    fn.endsWith('.webp') ||
    fn.endsWith('.heic') ||
    fn.endsWith('.heif') ||
    fn.endsWith('.avif')
  );
}

function formatByteSize(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
  let sawAnyHeader = false;
  while (idx < lines.length) {
    const line = lines[idx];
    const trimmed = line.trim();
    if (trimmed === '') {
      if (sawAnyHeader) {
        idx += 1;
        break;
      }
      idx += 1;
      continue;
    }
    if (sawAnyHeader && /^[ \t]+\S/.test(line)) {
      idx += 1;
      continue;
    }
    const m = line.match(/^([A-Za-zƏəÖöÜüİıĞğÇçŞş][A-Za-z0-9-]{1,31})\s*:\s*(.*)$/u);
    if (!m) break;
    sawAnyHeader = true;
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

  let body = sawAnyHeader ? lines.slice(idx).join('\n').trim() : rawText.trim();
  // Strip synthetic attachment/OCR extraction tails from Original Email tab (still visible in X-Ray tab)
  body = body
    .replace(/\n{1,3}---\s*(?:Əlavə:|Skan\s*\/\s*Əlavə\s*OCR)[\s\S]*$/u, '')
    .trim();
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

function parseCsvRows(text: string): string[][] {
  const lines = (text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .slice(0, 120);
  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === ';') && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

function detectViewerKind(doc: OriginalViewerDoc): 'pdf' | 'docx' | 'image' | 'eml' | 'csv' | 'txt' {
  const mime = (doc.mime_type || '').toLowerCase();
  const fn = (doc.original_filename || '').toLowerCase();

  if (
    mime.startsWith('image/') ||
    fn.endsWith('.jpg') ||
    fn.endsWith('.jpeg') ||
    fn.endsWith('.png') ||
    fn.endsWith('.webp') ||
    fn.endsWith('.heic') ||
    fn.endsWith('.heif') ||
    fn.endsWith('.avif')
  ) {
    return 'image';
  }
  if (mime === 'application/pdf' || fn.endsWith('.pdf')) {
    return 'pdf';
  }
  if (mime.includes('wordprocessingml') || fn.endsWith('.docx')) {
    return 'docx';
  }
  if (mime === 'message/rfc822' || fn.endsWith('.eml')) {
    return 'eml';
  }
  if (mime === 'text/csv' || fn.endsWith('.csv')) {
    return 'csv';
  }
  return 'txt';
}

/**
 * Custom offline PDF.js Canvas Renderer — replaces browser native PDF <iframe>
 * to eliminate Brave's stacked/cramped native PDF toolbar completely!
 */
function PdfCanvasViewer({
  docId,
  zoom,
  theme,
  fallbackText,
  onPageCount,
}: {
  docId: string;
  zoom: number;
  theme: 'light' | 'dark';
  fallbackText: string;
  onPageCount?: (n: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pagesHostRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [numPages, setNumPages] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const lastWidthRef = useRef<number>(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const loadingTaskRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeRenderTaskRef = useRef<any>(null);
  const renderRunRef = useRef(0);

  // Measure container width safely (strictly width-only — zero vertical ResizeObserver feedback!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const initialW = Math.round(el.clientWidth);
    if (initialW > 0) {
      lastWidthRef.current = initialW;
      setContainerWidth(initialW);
    }
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const nextW = Math.round(entries[0]?.contentRect.width || 0);
      if (nextW > 0 && Math.abs(nextW - lastWidthRef.current) > 4) {
        lastWidthRef.current = nextW;
        setContainerWidth(nextW);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load PDF document once per docId
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setNumPages(0);
    setTotalPages(0);
    pdfDocRef.current = null;

    (async () => {
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/preview?raw=1`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuffer = await res.arrayBuffer();
        if (cancelled) return;

        // Verify %PDF- header before handing to pdf.js
        const head = new Uint8Array(arrayBuffer.slice(0, 12));
        const headStr = String.fromCharCode(...head);
        if (!headStr.includes('%PDF-')) {
          throw new Error('Fayl etibarlı PDF deyil');
        }

        const pdfjs = await import('pdfjs-dist');
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(arrayBuffer),
          useSystemFonts: true,
          isEvalSupported: false,
        });
        loadingTaskRef.current = loadingTask;
        const pdf = await loadingTask.promise;
        if (cancelled) {
          await pdf.destroy().catch(() => {});
          return;
        }
        pdfDocRef.current = pdf;
        const fullCount = pdf.numPages || 1;
        const count = Math.min(20, fullCount);
        setTotalPages(fullCount);
        setNumPages(count);
        onPageCount?.(fullCount);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task && typeof task.destroy === 'function') {
        task.destroy().catch(() => {});
      }
      const old = pdfDocRef.current;
      pdfDocRef.current = null;
      if (old && typeof old.destroy === 'function') {
        old.destroy().catch(() => {});
      }
    };
  }, [docId, onPageCount]);

  // Render pages onto high-DPI canvases when pdf ready, zoom changes, or container width changes
  useEffect(() => {
    if (status !== 'ready' || !pdfDocRef.current || !pagesHostRef.current || numPages === 0) {
      return;
    }
    const runId = ++renderRunRef.current;
    const pdf = pdfDocRef.current;
    const host = pagesHostRef.current;
    const availWidth = Math.max(280, (containerWidth || 720) - 40);
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

    const releaseCanvases = (root: HTMLElement | null) => {
      if (!root) return;
      root.querySelectorAll('canvas').forEach((c) => {
        c.width = 0;
        c.height = 0;
      });
    };

    (async () => {
      const fragment = document.createDocumentFragment();
      const renderTasks: Array<() => Promise<void>> = [];

      for (let pageNum = 1; pageNum <= numPages; pageNum++) {
        if (runId !== renderRunRef.current) return;
        const page = await pdf.getPage(pageNum);
        if (runId !== renderRunRef.current) return;

        const baseVp = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.35, availWidth / baseVp.width);
        const cssScale = Math.max(0.4, fitScale * (zoom / 100));
        const cssVp = page.getViewport({ scale: cssScale });
        const renderVp = page.getViewport({ scale: cssScale * dpr });

        const sheet = document.createElement('div');
        sheet.className =
          'relative bg-white rounded-[4px] border border-[#D1D5DB] shadow-[0_2px_12px_rgba(15,23,42,0.06)] overflow-hidden shrink-0';
        sheet.style.width = `${Math.round(cssVp.width)}px`;
        sheet.style.height = `${Math.round(cssVp.height)}px`;

        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(renderVp.width);
        canvas.height = Math.ceil(renderVp.height);
        canvas.style.width = `${Math.round(cssVp.width)}px`;
        canvas.style.height = `${Math.round(cssVp.height)}px`;
        canvas.style.display = 'block';
        canvas.setAttribute('data-testid', `pdf-canvas-page-${pageNum}`);
        if (pageNum === 1) {
          canvas.setAttribute('data-pdf-primary', 'true');
        }
        sheet.appendChild(canvas);

        if (totalPages > 1) {
          const badge = document.createElement('div');
          badge.className =
            'absolute bottom-2 right-2.5 px-2 py-0.5 rounded-full bg-slate-900/65 text-white text-[10.5px] font-mono tabular-nums pointer-events-none';
          badge.textContent = `${pageNum} / ${totalPages}`;
          sheet.appendChild(badge);
        }

        fragment.appendChild(sheet);

        renderTasks.push(async () => {
          if (runId !== renderRunRef.current) return;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const rt = page.render({ canvasContext: ctx, viewport: renderVp });
          activeRenderTaskRef.current = rt;
          try {
            await rt.promise;
          } catch (renderErr) {
            const name = (renderErr as { name?: string })?.name;
            if (name !== 'RenderingCancelledException') throw renderErr;
          } finally {
            if (activeRenderTaskRef.current === rt) {
              activeRenderTaskRef.current = null;
            }
          }
        });
      }

      if (runId !== renderRunRef.current) return;
      releaseCanvases(host);
      host.innerHTML = '';
      host.appendChild(fragment);

      for (const task of renderTasks) {
        if (runId !== renderRunRef.current) return;
        await task();
      }
    })().catch(() => {
      if (runId === renderRunRef.current) {
        setStatus('error');
      }
    });

    return () => {
      renderRunRef.current += 1;
      const rt = activeRenderTaskRef.current;
      activeRenderTaskRef.current = null;
      if (rt && typeof rt.cancel === 'function') {
        try {
          rt.cancel();
        } catch {
          // ignore cancel error
        }
      }
      releaseCanvases(host);
    };
  }, [status, numPages, totalPages, zoom, containerWidth]);

  if (status === 'error') {
    return (
      <div className="p-6 bg-amber-50/80 text-amber-950 flex flex-col items-center justify-center gap-2 text-center min-h-[260px]">
        <AlertTriangle size={24} className="text-amber-600" />
        <p className="text-[13.5px] font-semibold">PDF faylı zədələnib və ya oxuna bilmir</p>
        <p className="text-[12.5px] text-amber-900 max-w-md whitespace-pre-wrap">
          {fallbackText || 'Sənəd mətni çıxarılmadı — əl ilə yoxlama tələb olunur.'}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="original-pdf-page"
      className={`w-full min-h-[540px] overflow-x-auto ${
        theme === 'dark' ? 'bg-[#181A20] px-4 py-5' : 'bg-transparent py-1'
      }`}
    >
      {status === 'loading' && (
        <div className="py-20 flex flex-col items-center justify-center gap-2.5 text-[12.5px] text-[#475569]">
          <Loader2 size={22} strokeWidth={1.85} className="animate-spin text-[#2563EB]" />
          <span>PDF sənədi yüklənir...</span>
        </div>
      )}
      <div
        ref={pagesHostRef}
        className={`flex flex-col items-center gap-4 ${zoom > 100 ? 'w-max mx-auto' : 'w-full'}`}
      />
      {status === 'ready' && totalPages > numPages && (
        <div
          className={`mt-4 mx-auto max-w-md rounded-lg px-3.5 py-2 text-center text-[11.5px] border ${
            theme === 'dark'
              ? 'bg-[#1F2330] border-[#333A4D] text-[#CBD5E1]'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          Önbaxış ilk {numPages} səhifəni göstərir (cəmi {totalPages} səhifə). Tam sənədi görmək üçün «Endir» düyməsini istifadə edin.
        </div>
      )}
    </div>
  );
}

/**
 * Upgraded Word (.docx) Renderer — fixes ResizeObserver infinite height loop
 * by gating strictly on width changes (>2px) and measuring unscaled wrapper height!
 */
function DocxLiveRenderer({
  docId,
  zoom,
  fallbackText,
  theme,
}: {
  docId: string;
  zoom: number;
  fallbackText: string;
  theme: 'light' | 'dark';
}) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLDivElement | null>(null);
  const lastWidthRef = useRef<number>(0);
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;
  const naturalDimsRef = useRef<{ width: number; height: number }>({ width: 794, height: 1050 });
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback_text' | 'error'>('loading');
  const [scale, setScale] = useState<number>(1);
  const [scaledHeight, setScaledHeight] = useState<number | null>(null);
  const [scaledWidth, setScaledWidth] = useState<number | null>(null);

  const computeLayout = useCallback(
    (zoomPct: number) => {
      const outer = outerRef.current;
      const content = contentRef.current;
      if (!outer || !content) return;

      const wrapper = content.querySelector('.docx-wrapper') as HTMLElement | null;
      const sections = Array.from(content.querySelectorAll('section.docx')) as HTMLElement[];
      const maxSectionWidth = sections.reduce((m, el) => Math.max(m, el.offsetWidth), 0);
      const natWidth = maxSectionWidth || wrapper?.offsetWidth || naturalDimsRef.current.width || 794;
      const natHeight = wrapper?.offsetHeight || content.offsetHeight || naturalDimsRef.current.height || 1050;
      naturalDimsRef.current = { width: natWidth, height: natHeight };

      const availWidth = Math.max(260, outer.clientWidth - 36);
      const fitScale = natWidth > availWidth ? Math.max(0.42, availWidth / natWidth) : 1;
      const nextScale = Math.max(0.35, Math.min(2.0, fitScale * (zoomPct / 100)));
      setScale(nextScale);
      setScaledWidth(Math.ceil(natWidth * nextScale));
      setScaledHeight(Math.ceil(natHeight * nextScale) + 8);
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setScale(1);
    setScaledHeight(null);
    lastWidthRef.current = 0;

    let ro: ResizeObserver | null = null;

    (async () => {
      try {
        const res = await fetch(
          `/api/documents/${encodeURIComponent(docId)}/preview?raw=1&normalized=1`,
          {
            cache: 'no-store',
          }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuffer = await res.arrayBuffer();
        if (cancelled) return;

        const head = new Uint8Array(arrayBuffer.slice(0, 4));
        const isZip =
          head.length === 4 &&
          head[0] === 0x50 &&
          head[1] === 0x4b &&
          head[2] === 0x03 &&
          head[3] === 0x04;
        if (!isZip) {
          throw new Error('Not a binary DOCX zip archive');
        }

        const docxPreview = await import('docx-preview');
        if (cancelled || !contentRef.current || !styleRef.current) return;

        contentRef.current.innerHTML = '';
        styleRef.current.innerHTML = '';

        await docxPreview.renderAsync(arrayBuffer, contentRef.current, styleRef.current, {
          className: 'docx',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          experimental: false,
          trimXmlDeclaration: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
        });

        if (cancelled) return;

        // Future-proof completeness guard: if docx-preview silently dropped >55% of text
        // from some exotic OOXML construct and rendered no embedded page images,
        // automatically switch to our crisp full-text A4 fallback so NOTHING is ever invisible!
        // NOTE: Use textContent (not innerText) because host wrapper has visibility:hidden while loading!
        const renderedTextLen = (contentRef.current?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim().length;
        const renderedImgCount = contentRef.current?.querySelectorAll('img, image').length ?? 0;
        const expectedTextLen = (fallbackText || '').replace(/\s+/g, ' ').trim().length;
        if (
          renderedImgCount === 0 &&
          expectedTextLen >= 60 &&
          renderedTextLen < Math.floor(expectedTextLen * 0.45)
        ) {
          setStatus('fallback_text');
          return;
        }

        setStatus('ready');

        requestAnimationFrame(() => {
          if (!cancelled) {
            lastWidthRef.current = Math.round(outerRef.current?.clientWidth || 0);
            computeLayout(zoomRef.current);
          }
        });
        window.setTimeout(() => {
          if (!cancelled) computeLayout(zoomRef.current);
        }, 120);

        // CRITICAL FIX: Observe ONLY horizontal width changes (>2px) — NEVER trigger on vertical height changes!
        if (outerRef.current && typeof ResizeObserver !== 'undefined') {
          ro = new ResizeObserver((entries) => {
            const w = Math.round(entries[0]?.contentRect.width || 0);
            if (w > 0 && Math.abs(w - lastWidthRef.current) > 2) {
              lastWidthRef.current = w;
              computeLayout(zoomRef.current);
            }
          });
          ro.observe(outerRef.current);
        }
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [docId, computeLayout]);

  useEffect(() => {
    if (status === 'ready') {
      computeLayout(zoom);
    }
  }, [zoom, status, computeLayout]);

  if (status === 'error' || status === 'fallback_text') {
    return (
      <div
        data-testid="docx-live-canvas"
        className={`flex justify-center ${
          theme === 'dark' ? 'bg-[#111318] p-6' : 'bg-transparent py-1'
        }`}
      >
        <div className="w-full max-w-[740px] min-h-[780px] bg-white rounded-[4px] shadow-[0_2px_12px_rgba(15,23,42,0.06)] border border-[#D1D5DB] px-14 py-12 font-serif text-[15px] leading-[1.7] text-[#111827] whitespace-pre-wrap">
          {status === 'fallback_text' && (
            <div className="mb-5 px-3 py-1.5 rounded-lg bg-[#EDF3F9] border border-[#C5D7EA] font-sans text-[11.5px] font-medium text-[#163A5F]">
              Mürəkkəb Word blokları aşkarlandı — bütün mətn itkisiz bərpa edildi
            </div>
          )}
          {fallbackText}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={outerRef}
      data-testid="docx-live-canvas"
      className={`relative w-full overflow-x-auto flex flex-col items-center ${
        theme === 'dark' ? 'bg-[#181A20] px-4 py-5' : 'bg-transparent py-1'
      }`}
    >
      <div ref={styleRef} className="hidden" />

      {status === 'loading' && (
        <div className="py-20 flex flex-col items-center justify-center gap-2 text-[12.5px] text-[#475569]">
          <Loader2 size={20} strokeWidth={1.85} className="animate-spin text-[#2563EB]" />
          <span>Word sənədi A4 üslubunda yüklənir...</span>
        </div>
      )}

      <div
        className={`overflow-visible ${zoom > 100 ? 'mx-auto flex justify-start' : 'w-full flex justify-center'}`}
        style={{
          width: status === 'ready' && zoom > 100 && scaledWidth ? `${scaledWidth}px` : undefined,
          height: status === 'ready' && scaledHeight ? `${scaledHeight}px` : undefined,
          visibility: status === 'ready' ? 'visible' : 'hidden',
          position: status === 'ready' ? 'relative' : 'absolute',
        }}
      >
        <div
          ref={contentRef}
          className="relay-docx-host"
          style={{
            transform: scale !== 1 ? `scale(${scale})` : undefined,
            transformOrigin: zoom > 100 ? 'top left' : 'top center',
          }}
        />
      </div>
    </div>
  );
}

export function OriginalDocumentViewer({
  doc,
  theme = 'light',
  minHeightClass = 'min-h-[540px]',
  hideToolbar = false,
  zoom,
  onZoomChange,
}: OriginalDocumentViewerProps) {
  const kind = useMemo(() => detectViewerKind(doc), [doc]);
  const [imgError, setImgError] = useState(false);
  const [imgRetrySeq, setImgRetrySeq] = useState(0);
  const [internalZoom, setInternalZoom] = useState(100);
  const [pdfPageCount, setPdfPageCount] = useState<number>(doc.page_count || 1);

  const activeZoom = zoom ?? internalZoom;
  const setActiveZoom = (next: number | ((prev: number) => number)) => {
    const resolved = typeof next === 'function' ? next(activeZoom) : next;
    const clamped = Math.max(50, Math.min(200, resolved));
    if (onZoomChange) {
      onZoomChange(clamped);
    } else {
      setInternalZoom(clamped);
    }
  };

  useEffect(() => {
    setImgError(false);
    setImgRetrySeq(0);
    setPdfPageCount(doc.page_count || 1);
    if (!onZoomChange) {
      setInternalZoom(100);
    }
  }, [doc.id, doc.page_count, onZoomChange]);

  const rawUrl = `/api/documents/${encodeURIComponent(doc.id)}/preview?raw=1`;
  const downloadUrl = `/api/documents/${encodeURIComponent(doc.id)}/preview?raw=1&download=1`;
  const imgParams = new URLSearchParams();
  if (doc.file_sha256) imgParams.set('v', doc.file_sha256.slice(0, 8));
  if (imgRetrySeq > 0) imgParams.set('r', String(imgRetrySeq));
  const imgQuery = imgParams.toString();
  const imgUrl = `/api/documents/${encodeURIComponent(doc.id)}/preview${
    imgQuery ? `?${imgQuery}` : ''
  }`;

  const isCorruptPdf =
    kind === 'pdf' &&
    doc.status === 'needs_manual_review' &&
    /zədələnib|şifrələnib|oxuna bilmədi/i.test(doc.extracted_text_original || '');

  const parsedEml = useMemo(
    () => (kind === 'eml' ? parseEmlContent(doc.extracted_text_original, doc.subject_title || '') : null),
    [kind, doc.extracted_text_original, doc.subject_title]
  );

  const csvRows = useMemo(
    () => (kind === 'csv' ? parseCsvRows(doc.extracted_text_original) : []),
    [kind, doc.extracted_text_original]
  );

  const attachmentEntries = useMemo<AttachmentFileMeta[]>(() => {
    if (Array.isArray(doc.attachment_files) && doc.attachment_files.length > 0) {
      return doc.attachment_files;
    }
    if (Array.isArray(doc.attachments) && doc.attachments.length > 0) {
      return doc.attachments.map((name, index) => ({
        index,
        filename: name,
        mime_type: name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
        size_bytes: 0,
      }));
    }
    return [];
  }, [doc.attachment_files, doc.attachments]);

  const isDark = theme === 'dark';
  const cardCls = isDark
    ? 'bg-[#16181E] border-[#262933] text-[#E5E7EB]'
    : 'bg-white border-[#CBD5E1] text-[#0F172A]';
  const headerCls = isDark
    ? 'border-[#262933] bg-[#141519] text-[#D1D5DB]'
    : 'border-[#CBD5E1] bg-white text-[#334155]';
  const btnCls = isDark
    ? 'bg-[#1B1D23] hover:bg-[#262933] text-[#D1D5DB] border border-[#262933]'
    : 'bg-[#F1F5F9] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#334155] border border-[#CBD5E1]';

  const supportsZoom =
    (kind === 'pdf' && !isCorruptPdf) ||
    kind === 'docx' ||
    (kind === 'image' && !imgError);

  const headerMeta = (() => {
    if (kind === 'pdf') {
      const pages = pdfPageCount > 1 ? ` · ${pdfPageCount} səhifə` : '';
      return {
        icon: <FileText size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />,
        label: `Orijinal PDF Sənədi${pages}`,
      };
    }
    if (kind === 'docx') {
      return {
        icon: <FileText size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />,
        label: 'Orijinal Word Sənədi (.docx)',
      };
    }
    if (kind === 'image') {
      return {
        icon: <ImageIcon size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />,
        label:
          doc.source_channel === 'mobile_scan'
            ? 'Orijinal Mobil Skan · EXIF silinib'
            : 'Orijinal Skan / Foto · EXIF silinib',
      };
    }
    if (kind === 'eml') {
      return {
        icon: <Mail size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />,
        label: 'Orijinal E-poçt Zərfi (RFC-822)',
      };
    }
    if (kind === 'csv') {
      return {
        icon: <FileSpreadsheet size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />,
        label: 'Orijinal Cədvəl (.csv)',
      };
    }
    return {
      icon: <FileText size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />,
      label: 'Orijinal Mətn Sənədi (.txt)',
    };
  })();

  return (
    <ViewerErrorBoundary resetKey={doc.id}>
      <div
        data-testid="original-document-viewer"
        className={
          hideToolbar && !isDark
            ? 'relative w-full flex flex-col'
            : `relative w-full rounded-xl border shadow-[0_2px_10px_rgba(15,23,42,0.06)] overflow-hidden flex flex-col ${cardCls}`
        }
      >
        {/* Optional standalone header bar (used in AzDOC Sandbox dark view) */}
        {!hideToolbar && (
          <div className={`h-10 px-3.5 border-b flex items-center justify-between gap-2 shrink-0 ${headerCls}`}>
            <div className="flex items-center gap-2 min-w-0">
              {headerMeta.icon}
              <span className="text-[12px] font-semibold truncate">{headerMeta.label}</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {supportsZoom && (
                <div
                  className={`inline-flex items-center rounded-md border mr-1 ${
                    isDark ? 'border-[#262933] bg-[#1B1D23]' : 'border-[#CBD5E1] bg-[#F8FAFC]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveZoom((z) => z - 25)}
                    title="Kiçilt"
                    className="p-1 hover:text-[#2563EB] transition-colors"
                  >
                    <ZoomOut size={12} strokeWidth={1.9} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveZoom(100)}
                    title="100% ölçüyə qaytar"
                    className="px-1.5 text-[11px] font-mono tabular-nums"
                  >
                    {activeZoom}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveZoom((z) => z + 25)}
                    title="Böyüt"
                    className="p-1 hover:text-[#2563EB] transition-colors"
                  >
                    <ZoomIn size={12} strokeWidth={1.9} />
                  </button>
                </div>
              )}

              <a
                href={rawUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-original-tab-link"
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${btnCls}`}
              >
                <span>Tam aç</span>
                <ArrowUpRight size={12} strokeWidth={2} />
              </a>
              <a
                href={downloadUrl}
                download={doc.original_filename}
                data-testid="download-original-link"
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${btnCls}`}
              >
                <Download size={12} strokeWidth={1.9} />
                <span>Yüklə</span>
              </a>
            </div>
          </div>
        )}

        {/* Full-Height Sticky Top-Right Document Control Bar (Zero h-0 squashing, zero paper overlap) */}
        {hideToolbar && (
          <div className="sticky top-0 z-20 flex items-center justify-end pb-2.5 pointer-events-none">
            <div
              data-testid="floating-doc-controls"
              className="pointer-events-auto h-9 px-1.5 rounded-lg border border-[#CBD5E1] bg-white shadow-[0_2px_8px_rgba(15,23,42,0.08)] inline-flex items-center gap-0.5 text-[#0F172A]"
            >
              {kind === 'pdf' && !isCorruptPdf && pdfPageCount > 1 && (
                <>
                  <span className="px-2 text-[11.5px] font-mono font-semibold text-[#475569] tabular-nums whitespace-nowrap">
                    {pdfPageCount} səh.
                  </span>
                  <span className="h-4 w-px bg-[#E2E8F0] mx-0.5 shrink-0" aria-hidden="true" />
                </>
              )}

              {supportsZoom && (
                <>
                  <button
                    type="button"
                    data-testid="viewer-zoom-out"
                    onClick={() => setActiveZoom((z) => z - 25)}
                    title="Kiçilt"
                    aria-label="Kiçilt"
                    className="h-7 w-7 shrink-0 rounded-md inline-flex items-center justify-center text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
                  >
                    <ZoomOut size={14} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    data-testid="viewer-zoom-reset"
                    onClick={() => setActiveZoom(100)}
                    title="100% ölçüyə qaytar"
                    className="h-7 px-2 shrink-0 rounded-md inline-flex items-center justify-center text-[11.5px] font-mono font-semibold tabular-nums text-[#0F172A] hover:bg-[#F1F5F9] transition-colors"
                  >
                    {activeZoom}%
                  </button>
                  <button
                    type="button"
                    data-testid="viewer-zoom-in"
                    onClick={() => setActiveZoom((z) => z + 25)}
                    title="Böyüt"
                    aria-label="Böyüt"
                    className="h-7 w-7 shrink-0 rounded-md inline-flex items-center justify-center text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
                  >
                    <ZoomIn size={14} strokeWidth={2} />
                  </button>
                  <span className="h-4 w-px bg-[#E2E8F0] mx-1 shrink-0" aria-hidden="true" />
                </>
              )}

              <a
                href={rawUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-original-tab-link"
                title="Yeni tabda aç"
                aria-label="Orijinal sənədi yeni tabda aç"
                className="h-7 w-7 shrink-0 rounded-md inline-flex items-center justify-center text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
              >
                <ArrowUpRight size={14} strokeWidth={2.1} />
              </a>
              <a
                href={downloadUrl}
                download={doc.original_filename}
                data-testid="download-original-link"
                title="Orijinal faylı yüklə"
                aria-label="Orijinal faylı yüklə"
                className="h-7 w-7 shrink-0 rounded-md inline-flex items-center justify-center text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
              >
                <Download size={14} strokeWidth={2.1} />
              </a>
            </div>
          </div>
        )}

        {/* Body by Real Format */}
        {kind === 'pdf' ? (
          isCorruptPdf ? (
            <div className="p-6 bg-amber-50/80 text-amber-950 flex flex-col items-center justify-center gap-2 text-center min-h-[260px]">
              <AlertTriangle size={24} className="text-amber-600" />
              <p className="text-[13.5px] font-semibold">PDF faylı zədələnib və ya oxuna bilmir</p>
              <p className="text-[12.5px] text-amber-900 max-w-md">{doc.extracted_text_original}</p>
            </div>
          ) : (
            <PdfCanvasViewer
              docId={doc.id}
              zoom={activeZoom}
              theme={theme}
              fallbackText={doc.extracted_text_original}
              onPageCount={setPdfPageCount}
            />
          )
        ) : kind === 'docx' ? (
          <DocxLiveRenderer
            docId={doc.id}
            zoom={activeZoom}
            fallbackText={doc.extracted_text_original}
            theme={theme}
          />
        ) : kind === 'image' ? (
          <div
            className={`overflow-auto ${minHeightClass} ${
              isDark ? 'bg-[#111318] p-5' : 'bg-transparent py-1'
            }`}
          >
            <div className={activeZoom > 100 ? 'inline-block min-w-full text-center' : 'flex items-center justify-center'}>
              {imgError ? (
                <div
                  data-testid="image-preview-fallback"
                  className="w-full max-w-[640px] bg-white rounded-lg shadow-sm border border-[#CBD5E1] overflow-hidden text-[#0F172A]"
                >
                  <div className="px-3.5 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[12px] text-amber-900">
                    <span className="flex items-center gap-2 font-medium">
                      <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                      <span>Şəkil təsviri yüklənmədi — mətn görünüşü göstərilir</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setImgError(false);
                        setImgRetrySeq((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-[11.5px] font-medium"
                    >
                      <RefreshCw size={11} />
                      <span>Yenidən yüklə</span>
                    </button>
                  </div>
                  <div className="p-5 text-[13.5px] leading-relaxed whitespace-pre-wrap">
                    {doc.extracted_text_original || 'Oxunmuş mətn tapılmadı'}
                  </div>
                </div>
              ) : (
                <img
                  key={`${doc.id}-${imgRetrySeq}`}
                  data-testid="original-scan-image"
                  src={imgUrl}
                  alt={doc.original_filename}
                  onError={() => setImgError(true)}
                  style={{ width: `${activeZoom}%`, maxWidth: activeZoom <= 100 ? '700px' : 'none' }}
                  className="inline-block h-auto rounded-lg shadow-[0_2px_12px_rgba(15,23,42,0.08)] border border-[#D1D5DB] object-contain transition-[width] duration-150 bg-white p-1.5"
                />
              )}
            </div>
          </div>
        ) : kind === 'eml' && parsedEml ? (
          <div
            className={
              isDark
                ? 'rounded-xl border border-[#262933] bg-[#16181F] text-[#E5E7EB] overflow-hidden'
                : hideToolbar
                  ? 'rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] shadow-[0_1px_4px_rgba(15,23,42,0.05)] overflow-hidden'
                  : 'bg-white text-[#0F172A]'
            }
          >
            <div
              className={`border-b px-5 py-4 text-[12.5px] space-y-1.5 ${
                isDark ? 'bg-[#1B1D23] border-[#262933]' : 'bg-[#F8FAFC] border-[#CBD5E1]'
              }`}
            >
              <div className="grid grid-cols-[108px_1fr] items-baseline gap-2">
                <span className={isDark ? 'text-[#9CA3AF] font-semibold' : 'text-[#64748B] font-semibold'}>From:</span>
                <span
                  className={`min-w-0 break-all ${
                    doc.is_spoofed_sender
                      ? isDark
                        ? 'rounded bg-red-950/60 border border-red-500/40 px-2 py-0.5 font-mono text-[12px] font-semibold text-red-300'
                        : 'rounded bg-red-50 border border-red-200 px-2 py-0.5 font-mono text-[12px] font-semibold text-red-700'
                      : isDark
                        ? 'font-mono text-[12px] text-[#F3F4F6]'
                        : 'font-mono text-[12px] text-[#0F172A]'
                  }`}
                >
                  {parsedEml.from}
                </span>
              </div>

              {parsedEml.returnPath && (
                <div className="grid grid-cols-[108px_1fr] items-baseline gap-2">
                  <span className={isDark ? 'text-[#9CA3AF] font-semibold' : 'text-[#64748B] font-semibold'}>Return-Path:</span>
                  <span
                    className={`min-w-0 break-all ${
                      doc.is_spoofed_sender
                        ? isDark
                          ? 'rounded bg-red-950/60 border border-red-500/40 px-2 py-0.5 font-mono text-[12px] font-semibold text-red-300'
                          : 'rounded bg-red-50 border border-red-200 px-2 py-0.5 font-mono text-[12px] font-semibold text-red-700'
                        : isDark
                          ? 'font-mono text-[12px] text-[#CBD5E1]'
                          : 'font-mono text-[12px] text-[#334155]'
                    }`}
                  >
                    {parsedEml.returnPath}
                  </span>
                </div>
              )}

              {parsedEml.replyTo && (
                <div className="grid grid-cols-[108px_1fr] items-baseline gap-2">
                  <span className={isDark ? 'text-[#9CA3AF] font-semibold' : 'text-[#64748B] font-semibold'}>Reply-To:</span>
                  <span className={`min-w-0 break-all font-mono text-[12px] ${isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'}`}>
                    {parsedEml.replyTo}
                  </span>
                </div>
              )}

              {parsedEml.to && (
                <div className="grid grid-cols-[108px_1fr] items-baseline gap-2">
                  <span className={isDark ? 'text-[#9CA3AF] font-semibold' : 'text-[#64748B] font-semibold'}>To:</span>
                  <span className={`min-w-0 break-all font-mono text-[12px] ${isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'}`}>
                    {parsedEml.to}
                  </span>
                </div>
              )}

              {parsedEml.date && (
                <div className="grid grid-cols-[108px_1fr] items-baseline gap-2">
                  <span className={isDark ? 'text-[#9CA3AF] font-semibold' : 'text-[#64748B] font-semibold'}>Tarix:</span>
                  <span className={`min-w-0 break-words font-mono text-[12px] ${isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'}`}>
                    {parsedEml.date}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-[108px_1fr] items-baseline gap-2">
                <span className={isDark ? 'text-[#9CA3AF] font-semibold' : 'text-[#64748B] font-semibold'}>Mövzu:</span>
                <span className={`min-w-0 font-semibold ${isDark ? 'text-[#F9FAFB]' : 'text-[#0F172A]'}`}>{parsedEml.subject}</span>
              </div>
            </div>

            {/* Interactive Downloadable & Previewable Email Attachments */}
            {attachmentEntries.length > 0 && (
              <div
                data-testid="eml-attachments-bar"
                className={`px-5 py-3 border-b flex flex-wrap items-center gap-2 ${
                  isDark ? 'border-[#262933] bg-[#13151B]' : 'border-[#E2E8F0] bg-[#FAFBFD]'
                }`}
              >
                {attachmentEntries.map((att) => {
                  const attPreviewUrl = `/api/documents/${encodeURIComponent(doc.id)}/attachments/${att.index}`;
                  const attDownloadUrl = `${attPreviewUrl}?download=1`;
                  const sizeLabel = formatByteSize(att.size_bytes);
                  return (
                    <div
                      key={`${att.filename}-${att.index}`}
                      className={`inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1 rounded-lg border text-[12px] ${
                        isDark
                          ? 'bg-[#1B1D23] border-[#303443] text-[#E5E7EB]'
                          : 'bg-white border-[#CBD5E1] shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
                      }`}
                    >
                      <Paperclip size={13} strokeWidth={2} className={isDark ? 'text-[#72B7EB] shrink-0' : 'text-[#2563EB] shrink-0'} />
                      <span className={`font-medium max-w-[220px] truncate ${isDark ? 'text-[#F3F4F6]' : 'text-[#0F172A]'}`}>
                        {att.filename}
                      </span>
                      {sizeLabel && (
                        <span className={`text-[11px] font-mono ${isDark ? 'text-[#9CA3AF]' : 'text-[#64748B]'}`}>{sizeLabel}</span>
                      )}
                      <div className={`inline-flex items-center gap-0.5 ml-1 pl-1.5 border-l ${isDark ? 'border-[#2D3140]' : 'border-[#E2E8F0]'}`}>
                        <a
                          href={attPreviewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={`eml-attachment-open-${att.index}`}
                          title="Əlavəni yeni tabda aç"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                            isDark ? 'text-[#72B7EB] hover:bg-[#232838]' : 'text-[#2563EB] hover:bg-[#EFF6FF]'
                          }`}
                        >
                          <ExternalLink size={11} strokeWidth={2} />
                          <span>Aç</span>
                        </a>
                        <a
                          href={attDownloadUrl}
                          download={att.filename}
                          data-testid={`eml-attachment-download-${att.index}`}
                          title="Əlavəni yüklə"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                            isDark ? 'text-[#CBD5E1] hover:bg-[#232838] hover:text-white' : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                          }`}
                        >
                          <Download size={11} strokeWidth={2} />
                          <span>Yüklə</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className={`px-7 py-6 text-[14px] leading-relaxed whitespace-pre-wrap ${isDark ? 'text-[#E5E7EB]' : 'text-[#0F172A]'}`}>
              {parsedEml.body || (
                <span className={isDark ? 'text-[#9CA3AF] italic' : 'text-[#64748B] italic'}>
                  Məktubun mətni boşdur — yuxarıdakı əlavə fayllara baxın.
                </span>
              )}
            </div>
          </div>
        ) : kind === 'csv' && csvRows.length > 0 ? (
          <div
            className={
              hideToolbar && !isDark
                ? 'rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] shadow-[0_1px_4px_rgba(15,23,42,0.05)] overflow-x-auto p-4'
                : 'bg-white text-[#0F172A] overflow-x-auto p-5'
            }
          >
            <div className="rounded-lg border border-[#CBD5E1] overflow-hidden">
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#CBD5E1]">
                    {csvRows[0].map((cell, ci) => (
                      <th key={ci} className="px-3.5 py-2.5 font-semibold text-[#1E293B] whitespace-nowrap border-r last:border-r-0 border-[#E2E8F0]">
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {csvRows.slice(1).map((row, ri) => (
                    <tr key={ri} className="hover:bg-[#F8FAFC] transition-colors">
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-3.5 py-2 text-[#1E293B] border-r last:border-r-0 border-[#F1F5F9]">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className={`flex justify-center ${isDark ? 'bg-[#111318] p-5' : 'bg-transparent py-1'}`}>
            <div className="w-full max-w-[740px] min-h-[460px] bg-white rounded-[4px] shadow-[0_2px_12px_rgba(15,23,42,0.06)] border border-[#D1D5DB] px-12 py-10 text-[14px] leading-[1.7] text-[#0F172A] whitespace-pre-wrap">
              {doc.extracted_text_original}
            </div>
          </div>
        )}
      </div>
    </ViewerErrorBoundary>
  );
}

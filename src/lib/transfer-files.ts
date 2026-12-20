'use client';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'message/rfc822': '.eml',
  'text/plain': '.txt',
  'text/csv': '.csv',
};

function makeTimestampStamp(): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export function normalizeDroppedOrPastedFile(file: File, prefix = 'fayl'): File {
  const mime = (file.type || '').toLowerCase().trim();
  const extFromMime = MIME_TO_EXT[mime] || '';
  const hasExt = /\.[a-z0-9]{2,6}$/i.test(file.name || '');

  if (file.name && file.name !== 'blob' && file.name !== 'image' && hasExt) {
    return file;
  }

  const base =
    file.name && file.name !== 'blob' && file.name !== 'image'
      ? file.name.replace(/\.+$/, '')
      : `${prefix}_${makeTimestampStamp()}`;
  const finalName = hasExt ? base : `${base}${extFromMime || '.png'}`;
  try {
    return new File([file], finalName, {
      type: mime || (extFromMime === '.jpg' ? 'image/jpeg' : 'application/octet-stream'),
      lastModified: file.lastModified || Date.now(),
    });
  } catch {
    return file;
  }
}

function dataUrlToFile(dataUrl: string, prefix = 'web_image'): File | null {
  const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const b64 = m[2];
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const ext = MIME_TO_EXT[mime] || '.png';
    return new File([bytes], `${prefix}_${makeTimestampStamp()}${ext}`, { type: mime });
  } catch {
    return null;
  }
}

interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (f: File) => void, error?: () => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebkitEntryLike[]) => void, error?: () => void) => void;
  };
}

function isIgnoredSystemFilename(name: string): boolean {
  const base = (name || '').trim().toLowerCase();
  return (
    !base ||
    base === '.ds_store' ||
    base === 'thumbs.db' ||
    base === 'desktop.ini' ||
    base.startsWith('~$') ||
    base.startsWith('.-lock.')
  );
}

async function readDirectoryEntryRecursive(
  entry: WebkitEntryLike,
  out: File[],
  depth = 0,
  maxFiles = 200
): Promise<void> {
  if (depth > 6 || out.length >= maxFiles) return;
  if (entry.isFile && typeof entry.file === 'function') {
    if (isIgnoredSystemFilename(entry.name)) return;
    await new Promise<void>((resolve) => {
      try {
        entry.file!(
          (f) => {
            if (f && f.size > 0 && out.length < maxFiles) out.push(f);
            resolve();
          },
          () => resolve()
        );
      } catch {
        resolve();
      }
    });
    return;
  }

  if (entry.isDirectory && typeof entry.createReader === 'function') {
    const reader = entry.createReader();
    const children: WebkitEntryLike[] = [];
    // FileSystemDirectoryReader returns entries in batches until empty array
    while (children.length < maxFiles * 2) {
      const batch = await new Promise<WebkitEntryLike[]>((resolve) => {
        try {
          reader.readEntries(
            (entries) => resolve(entries || []),
            () => resolve([])
          );
        } catch {
          resolve([]);
        }
      });
      if (batch.length === 0) break;
      children.push(...batch);
    }
    for (const child of children) {
      if (out.length >= maxFiles) break;
      await readDirectoryEntryRecursive(child, out, depth + 1, maxFiles);
    }
  }
}

export interface ExtractedTransferResult {
  files: File[];
  crossOriginWarning?: string;
}

/**
 * Extracts real File objects from Drag & Drop or Clipboard DataTransfer, including:
 * - Recursively dragged desktop folders (via webkitGetAsEntry)
 * - Native desktop files (dt.files)
 * - DataTransferItem file entries (dt.items where kind === 'file', e.g. screenshots / copied images / unnamed blobs)
 * - Dragged web images via text/html <img src="..."> or text/uri-list (data: URLs & fetchable https: URLs)
 * - Friendly Azerbaijani hint if a cross-origin blob: URL (such as WhatsApp Web) blocks direct browser reading
 */
export async function extractTransferFiles(
  dt: DataTransfer | null | undefined,
  prefix = 'yukleme'
): Promise<ExtractedTransferResult> {
  if (!dt) return { files: [] };

  const collected: File[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (rawFile: File | null | undefined) => {
    if (!rawFile || rawFile.size < 0 || isIgnoredSystemFilename(rawFile.name)) return;
    const f = normalizeDroppedOrPastedFile(rawFile, prefix);
    const key = `${f.name}:${f.size}:${f.type}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      collected.push(f);
    }
  };

  // Support dragging folders directly from Finder / Dolphin / Explorer!
  if (dt.items && dt.items.length > 0) {
    const entries: WebkitEntryLike[] = [];
    let hasDirectory = false;
    for (const item of Array.from(dt.items)) {
      if (item.kind !== 'file') continue;
      const getter = (item as unknown as { webkitGetAsEntry?: () => WebkitEntryLike | null })
        .webkitGetAsEntry;
      if (typeof getter === 'function') {
        const entry = getter.call(item);
        if (entry) {
          if (entry.isDirectory) hasDirectory = true;
          entries.push(entry);
        }
      }
    }
    if (hasDirectory && entries.length > 0) {
      const walked: File[] = [];
      for (const entry of entries) {
        await readDirectoryEntryRecursive(entry, walked);
      }
      for (const f of walked) {
        pushUnique(f);
      }
      if (collected.length > 0) {
        return { files: collected };
      }
    }
  }

  if (dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) {
      pushUnique(f);
    }
  }

  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pushUnique(f);
      }
    }
  }

  if (collected.length > 0) {
    return { files: collected };
  }

  // Fallback for images dragged directly out of browser tabs (WhatsApp Web, Telegram Web, etc.)
  const candidateUrls: string[] = [];
  try {
    const html = dt.getData('text/html');
    if (html && html.includes('<img')) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const imgs = Array.from(doc.querySelectorAll('img'));
      for (const img of imgs) {
        const src = (img.getAttribute('src') || '').trim();
        if (src) candidateUrls.push(src);
      }
    }
  } catch {
    // ignore html parse failure
  }

  try {
    const uriList = dt.getData('text/uri-list');
    if (uriList) {
      for (const line of uriList.split(/\r?\n/)) {
        const t = line.trim();
        if (t && !t.startsWith('#')) candidateUrls.push(t);
      }
    }
  } catch {
    // ignore uri-list failure
  }

  let sawCrossOriginBlob = false;
  for (const src of candidateUrls.slice(0, 4)) {
    if (src.startsWith('data:image/')) {
      const f = dataUrlToFile(src, 'whatsapp_sekil');
      if (f) pushUnique(f);
      continue;
    }

    if (src.startsWith('blob:')) {
      try {
        const res = await fetch(src);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 0) {
            const mime = blob.type || 'image/jpeg';
            const ext = MIME_TO_EXT[mime] || '.jpg';
            pushUnique(new File([blob], `whatsapp_sekil_${makeTimestampStamp()}${ext}`, { type: mime }));
            continue;
          }
        }
        sawCrossOriginBlob = true;
      } catch {
        sawCrossOriginBlob = true;
      }
      continue;
    }

    if (/^https?:\/\//i.test(src)) {
      try {
        const res = await fetch(src, { mode: 'cors' });
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 0 && (blob.type.startsWith('image/') || blob.type === 'application/pdf')) {
            const ext = MIME_TO_EXT[blob.type] || '.jpg';
            pushUnique(new File([blob], `web_sekil_${makeTimestampStamp()}${ext}`, { type: blob.type }));
          }
        }
      } catch {
        sawCrossOriginBlob = true;
      }
    }
  }

  if (collected.length > 0) {
    return { files: collected };
  }

  if (sawCrossOriginBlob || candidateUrls.length > 0) {
    return {
      files: [],
      crossOriginWarning:
        'WhatsApp Web birbaşa sürükləməni məhdudlaşdırır — şəklin üzərində sağ kliklə "Şəkli kopyala" (Copy image) edib bu pəncərədə Ctrl+V basın.',
    };
  }

  return { files: [] };
}

export function dataTransferHasDroppablePayload(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  if (types.includes('Files')) return true;
  if (types.includes('text/uri-list')) return true;
  // Dragging an <img> from another browser tab (e.g. WhatsApp Web) exposes text/html without Files
  if (types.includes('text/html') && !types.includes('text/plain')) return true;
  return false;
}

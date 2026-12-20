import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mammoth from 'mammoth';
import { simpleParser } from 'mailparser';
import { getDataPaths } from './db';
import { extractCleanDocxTextAndImages } from './docx-normalizer';
import type { AttachmentFileMeta, SignatureStatus } from './types';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const EXEC_TIMEOUT_MS = 12000;
const EXEC_MAX_BUFFER = 5 * 1024 * 1024;

export interface IngestedPayload {
  docId: string;
  originalFilename: string;
  storedFilePath: string;
  previewImagePath: string | null;
  mimeType: string;
  processingChannel: 'A' | 'B';
  fileSha256: string;
  fileSizeBytes: number;
  pageCount: number;
  attachments: string[];
  attachmentFiles: AttachmentFileMeta[];
  extractedTextOriginal: string;
  signatureStatus: SignatureStatus;
  signatureIssuer: string | null;
  signatureIsTestCa: boolean;
  visionImagePaths: string[];
  extensionMismatchRepaired: boolean;
  corruptWarningAz: string | null;
}

interface ExecResult {
  stdout: string;
  stderr: string;
}

interface ExecFailure extends Error {
  code?: number | string | null;
  stdout?: string;
  stderr?: string;
}

function runExecFile(bin: string, args: string[]): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: EXEC_TIMEOUT_MS,
        maxBuffer: EXEC_MAX_BUFFER,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const failure = err as ExecFailure;
          failure.stdout = typeof stdout === 'string' ? stdout : '';
          failure.stderr = typeof stderr === 'string' ? stderr : '';
          reject(failure);
          return;
        }
        resolve({
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
        });
      }
    );
  });
}

function sanitizeDocId(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = path.basename(raw).replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeExt(filename: string): string {
  const ext = path.extname(filename || '').toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '';
}

function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type DetectedKind = 'pdf' | 'docx' | 'image' | 'eml' | 'text' | 'unsupported';

interface MagicDetection {
  kind: DetectedKind;
  mimeType: string;
  extensionMismatchRepaired: boolean;
}

function isValidUtf8TextBuffer(buffer: Buffer, ext: string): boolean {
  const sample = buffer.subarray(0, 2048);
  if (sample.includes(0)) return false;

  if (ext === '.txt' || ext === '.csv') {
    return true;
  }

  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    let controlCount = 0;
    const checkLen = Math.min(decoded.length, 4096);
    for (let i = 0; i < checkLen; i++) {
      const code = decoded.charCodeAt(i);
      if (code < 32 && code !== 9 && code !== 10 && code !== 13 && code !== 12) {
        controlCount += 1;
      }
    }
    return controlCount === 0;
  } catch {
    return false;
  }
}

function zipContainsEntry(buffer: Buffer, targetEntry: string): boolean {
  const targetBuf = Buffer.from(targetEntry, 'utf8');

  // Scan ZIP Central Directory File Headers (PK\x01\x02)
  const cdSig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  let pos = 0;
  while ((pos = buffer.indexOf(cdSig, pos)) !== -1) {
    if (pos + 46 <= buffer.length) {
      const nameLen = buffer.readUInt16LE(pos + 28);
      const nameStart = pos + 46;
      if (
        nameLen === targetBuf.length &&
        nameStart + nameLen <= buffer.length &&
        buffer.subarray(nameStart, nameStart + nameLen).equals(targetBuf)
      ) {
        return true;
      }
    }
    pos += 4;
  }

  // Fallback: scan ZIP Local File Headers (PK\x03\x04)
  const lfhSig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  pos = 0;
  while ((pos = buffer.indexOf(lfhSig, pos)) !== -1) {
    if (pos + 30 <= buffer.length) {
      const nameLen = buffer.readUInt16LE(pos + 26);
      const nameStart = pos + 30;
      if (
        nameLen === targetBuf.length &&
        nameStart + nameLen <= buffer.length &&
        buffer.subarray(nameStart, nameStart + nameLen).equals(targetBuf)
      ) {
        return true;
      }
    }
    pos += 4;
  }

  return false;
}

function hasMultipleRfc822HeadersAtStart(headAscii: string): boolean {
  const lines = headAscii.replace(/^\uFEFF/, '').split(/\r?\n/);
  const requiredMatches = new Set<string>();
  let started = false;

  for (const rawLine of lines.slice(0, 200)) {
    const line = rawLine.trimEnd();
    if (line === '') {
      if (started) break;
      continue;
    }
    if (started && /^[ \t]+\S/.test(line)) {
      continue;
    }
    const coreMatch = line.match(/^(From|Subject|To|Date|MIME-Version):/i);
    if (coreMatch) {
      started = true;
      requiredMatches.add(coreMatch[1].toLowerCase());
      continue;
    }
    if (/^[A-Za-z][A-Za-z0-9-]{1,31}:/.test(line)) {
      started = true;
      continue;
    }
    break;
  }

  return requiredMatches.size >= 2;
}

function detectBufferFormat(buffer: Buffer, filename: string, providedMime?: string): MagicDetection {
  void providedMime;
  const ext = path.extname(filename || '').toLowerCase();
  const head12 = buffer.subarray(0, 12);

  if (head12.includes(Buffer.from('%PDF-'))) {
    return {
      kind: 'pdf',
      mimeType: 'application/pdf',
      extensionMismatchRepaired: ext !== '.pdf',
    };
  }

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    if (zipContainsEntry(buffer, 'word/document.xml')) {
      return {
        kind: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        extensionMismatchRepaired: ext !== '.docx',
      };
    }
    return {
      kind: 'unsupported',
      mimeType: 'application/octet-stream',
      extensionMismatchRepaired: false,
    };
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'image', mimeType: 'image/jpeg', extensionMismatchRepaired: false };
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { kind: 'image', mimeType: 'image/png', extensionMismatchRepaired: false };
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { kind: 'image', mimeType: 'image/webp', extensionMismatchRepaired: false };
  }

  // Native ISO-BMFF HEIC / HEIF / AVIF photo detection (iPhone/macOS photos)
  if (
    buffer.length >= 12 &&
    buffer.subarray(4, 8).toString('ascii') === 'ftyp'
  ) {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (
      brand === 'heic' ||
      brand === 'heix' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'heif' ||
      brand === 'mif1' ||
      brand === 'msf1' ||
      brand === 'avif'
    ) {
      return {
        kind: 'image',
        mimeType: brand === 'avif' ? 'image/avif' : 'image/heic',
        extensionMismatchRepaired: false,
      };
    }
  }
  if (ext === '.heic' || ext === '.heif') {
    return { kind: 'image', mimeType: 'image/heic', extensionMismatchRepaired: false };
  }

  const head24k = buffer.subarray(0, 24576);
  const hasNulInHead = head24k.includes(0);
  const headAscii = head24k.toString('latin1');
  if (
    ext === '.eml' ||
    (!hasNulInHead && hasMultipleRfc822HeadersAtStart(headAscii))
  ) {
    return { kind: 'eml', mimeType: 'message/rfc822', extensionMismatchRepaired: false };
  }

  if (isValidUtf8TextBuffer(buffer, ext)) {
    return {
      kind: 'text',
      mimeType: ext === '.csv' ? 'text/csv' : 'text/plain',
      extensionMismatchRepaired: false,
    };
  }

  return {
    kind: 'unsupported',
    mimeType: 'application/octet-stream',
    extensionMismatchRepaired: false,
  };
}

function extractIssuerFromSigBlock(block: string): string | null {
  const cnMatch = block.match(/Signer Certificate Common Name:\s*(.+)/i);
  if (cnMatch && cnMatch[1]) {
    const candidate = cnMatch[1].trim();
    if (candidate && !/^\(Not available\)$/i.test(candidate)) {
      return candidate;
    }
  }
  const dnMatch = block.match(/Signer full Distinguished Name:\s*(.+)/i);
  if (dnMatch && dnMatch[1]) {
    const candidate = dnMatch[1].trim();
    if (candidate && !/^\(Not available\)$/i.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function parsePdfSigOutput(output: string): {
  signatureStatus: SignatureStatus;
  signatureIssuer: string | null;
  signatureIsTestCa: boolean;
} {
  if (/does not contain any signatures/i.test(output) || !/^Signature #\d+:/im.test(output)) {
    return {
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
    };
  }

  const blocks = output.split(/^Signature #\d+:/im).slice(1);
  if (blocks.length === 0) {
    return {
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
    };
  }

  let primaryIssuer: string | null = null;
  let anyTestCa = false;
  let tamperedIssuer: string | null = null;
  let anyTampered = false;
  let detectedValidStatus: SignatureStatus = 'digital_valid';

  for (const block of blocks) {
    const issuer = extractIssuerFromSigBlock(block);
    if (!primaryIssuer && issuer) {
      primaryIssuer = issuer;
    }
    if (issuer && /test/i.test(issuer)) {
      anyTestCa = true;
    }

    const hasValidationLine = /Signature Validation:/i.test(block);
    const isSigValid = /Signature Validation:\s*Signature is Valid\./i.test(block);
    const isTotalSigned =
      /\bTotal document signed\b/i.test(block) &&
      !/\bNot\s+total\s+document\s+signed\b/i.test(block);

    if (!isSigValid || (hasValidationLine && !isTotalSigned) || !isTotalSigned) {
      anyTampered = true;
      if (!tamperedIssuer && issuer) {
        tamperedIssuer = issuer;
      }
      continue;
    }

    if (/s[iıİ]ma/iu.test(issuer ?? '')) {
      detectedValidStatus = 'sima_valid';
    } else if (/asan/iu.test(issuer ?? '') && detectedValidStatus !== 'sima_valid') {
      detectedValidStatus = 'asan_valid';
    }
  }

  if (anyTampered) {
    return {
      signatureStatus: 'sig_tampered_or_partial',
      signatureIssuer: tamperedIssuer ?? primaryIssuer,
      signatureIsTestCa: anyTestCa,
    };
  }

  return {
    signatureStatus: detectedValidStatus,
    signatureIssuer: primaryIssuer,
    signatureIsTestCa: anyTestCa,
  };
}

export async function inspectPdfSignature(pdfPath: string): Promise<{
  signatureStatus: SignatureStatus;
  signatureIssuer: string | null;
  signatureIsTestCa: boolean;
}> {
  try {
    const { stdout, stderr } = await runExecFile('/usr/bin/pdfsig', ['-nocert', pdfPath]);
    return parsePdfSigOutput(`${stdout}\n${stderr}`);
  } catch (err) {
    const failure = err as ExecFailure;
    const combined = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`;
    if (failure.code === 2 || /does not contain any signatures/i.test(combined)) {
      return {
        signatureStatus: 'none_detected',
        signatureIssuer: null,
        signatureIsTestCa: false,
      };
    }
    if (/Signature #\d+/i.test(combined)) {
      return parsePdfSigOutput(combined);
    }
    return {
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
    };
  }
}

async function convertToPreviewJpg(inputPath: string, outputJpgPath: string): Promise<void> {
  try {
    await runExecFile('/usr/bin/magick', [
      inputPath,
      '-auto-orient',
      '-strip',
      '-resize',
      '1600x1600>',
      '-quality',
      '85',
      outputJpgPath,
    ]);
  } catch (magickErr) {
    // Fallback via heif-convert for edge iOS HEIC/HEIF streams
    const lower = inputPath.toLowerCase();
    if (lower.endsWith('.heic') || lower.endsWith('.heif')) {
      const tmpJpg = `${outputJpgPath}.heif.jpg`;
      try {
        await runExecFile('/usr/bin/heif-convert', ['-q', '88', inputPath, tmpJpg]);
        await runExecFile('/usr/bin/magick', [
          tmpJpg,
          '-auto-orient',
          '-strip',
          '-resize',
          '1600x1600>',
          '-quality',
          '85',
          outputJpgPath,
        ]);
        await fs.unlink(tmpJpg).catch(() => {});
        return;
      } catch {
        await fs.unlink(tmpJpg).catch(() => {});
      }
    }
    throw magickErr;
  }
}

interface ExtractedFragment {
  processingChannel: 'A' | 'B';
  pageCount: number;
  extractedTextOriginal: string;
  signatureStatus: SignatureStatus;
  signatureIssuer: string | null;
  signatureIsTestCa: boolean;
  visionImagePaths: string[];
  corruptWarningAz: string | null;
}

function getPreviewOutPath(previewsDir: string, docId: string, imageIndex: number): string {
  const filename = imageIndex === 0 ? `${docId}.jpg` : `${docId}_p${imageIndex + 1}.jpg`;
  return path.join(previewsDir, filename);
}

async function extractPdf(
  pdfPath: string,
  docId: string,
  previewsDir: string,
  tmpDir: string,
  startImageIndex: number,
  maxImages: number
): Promise<ExtractedFragment> {
  try {
    const sig = await inspectPdfSignature(pdfPath);
    const infoRes = await runExecFile('/usr/bin/pdfinfo', [pdfPath]);
    const pagesMatch = infoRes.stdout.match(/Pages:\s*(\d+)/i);
    const pageCount = pagesMatch ? Math.max(1, Number.parseInt(pagesMatch[1], 10)) : 1;

    const textRes = await runExecFile('/usr/bin/pdftotext', ['-enc', 'UTF-8', pdfPath, '-']);
    const trimmedText = textRes.stdout.trim();
    const charsPerPage = trimmedText.length / Math.max(1, pageCount);
    const isScannedOrWatermarked =
      trimmedText.length < 30 || (trimmedText.length < 150 && charsPerPage < 60);

    if (!isScannedOrWatermarked) {
      return {
        processingChannel: 'A',
        pageCount,
        extractedTextOriginal: trimmedText,
        ...sig,
        visionImagePaths: [],
        corruptWarningAz: null,
      };
    }

    const candidatePages = Array.from(
      new Set([1, Math.min(2, pageCount), pageCount].filter((p) => p >= 1 && p <= pageCount))
    ).sort((a, b) => a - b);
    const pagesToRender = maxImages <= 0 ? [] : candidatePages.slice(0, maxImages);

    const visionImagePaths: string[] = [];
    for (let i = 0; i < pagesToRender.length; i++) {
      const pageNum = pagesToRender[i];
      const prefixName = `pdf_${docId}_${startImageIndex + i}_p${pageNum}`;
      const tmpPrefix = path.join(tmpDir, prefixName);

      await runExecFile('/usr/bin/pdftoppm', [
        '-png',
        '-r',
        '150',
        '-f',
        String(pageNum),
        '-l',
        String(pageNum),
        pdfPath,
        tmpPrefix,
      ]);

      const tmpFiles = await fs.readdir(tmpDir);
      const renderedName = tmpFiles.find(
        (f) => f.startsWith(`${prefixName}-`) && f.endsWith('.png')
      );
      if (!renderedName) continue;

      const outPath = getPreviewOutPath(previewsDir, docId, startImageIndex + visionImagePaths.length);
      await convertToPreviewJpg(path.join(tmpDir, renderedName), outPath);
      visionImagePaths.push(outPath);
    }

    return {
      processingChannel: visionImagePaths.length > 0 ? 'B' : 'A',
      pageCount,
      extractedTextOriginal: trimmedText,
      ...sig,
      visionImagePaths,
      corruptWarningAz: null,
    };
  } catch {
    return {
      processingChannel: 'A',
      pageCount: 0,
      extractedTextOriginal: '',
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths: [],
      corruptWarningAz: 'PDF faylı zədələnib və ya şifrələnib — əl ilə yoxlanmalıdır',
    };
  }
}

async function extractDocx(
  docxPath: string,
  docId: string,
  previewsDir: string,
  tmpDir: string,
  startImageIndex: number,
  maxImages: number
): Promise<ExtractedFragment> {
  try {
    let cleanText = '';
    let uniqueMedia: Array<{ entry: string; sizeBytes: number; sha256: string }> = [];
    let hadComplexContainers = false;

    try {
      const cleanRes = await extractCleanDocxTextAndImages(docxPath);
      cleanText = cleanRes.text;
      uniqueMedia = cleanRes.uniqueMediaEntries;
      hadComplexContainers = cleanRes.hadComplexContainers;
    } catch {
      // fall back to mammoth below
    }

    let mammothText = '';
    try {
      const raw = await mammoth.extractRawText({ path: docxPath });
      mammothText = (raw.value ?? '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      mammothText = '';
    }

    // Prefer our normalized visual-order XML text when complex OOXML containers existed
    // (eliminates 25-blank-line voids & mc:Fallback duplication), else pick the richer text!
    const trimmedText =
      hadComplexContainers && cleanText.length >= 20
        ? cleanText
        : cleanText.length >= mammothText.length
          ? cleanText
          : mammothText;

    // Extract SHA-256 deduplicated large embedded images (>=20KB) whenever text is sparse (<240 chars)
    // so scanned applications pasted inside Word documents (e.g. Diplom4.docx, İşə qəbul2.docx)
    // ALWAYS get Vision OCR + preview image!
    const largeMediaEntries = uniqueMedia.filter((m) => m.sizeBytes >= 20 * 1024);
    const shouldExtractImages =
      maxImages > 0 &&
      (trimmedText.length < 30 || (trimmedText.length < 240 && largeMediaEntries.length > 0));

    if (!shouldExtractImages && trimmedText.length >= 30) {
      return {
        processingChannel: 'A',
        pageCount: 1,
        extractedTextOriginal: trimmedText,
        signatureStatus: 'none_detected',
        signatureIssuer: null,
        signatureIsTestCa: false,
        visionImagePaths: [],
        corruptWarningAz: null,
      };
    }

    const visionImagePaths: string[] = [];
    if (shouldExtractImages) {
      let entries: string[] = (
        largeMediaEntries.length > 0 ? largeMediaEntries : uniqueMedia
      )
        .map((m) => m.entry)
        .slice(0, maxImages);

      if (entries.length === 0) {
        try {
          const listRes = await runExecFile('/usr/bin/unzip', ['-Z1', docxPath]);
          entries = listRes.stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(
              (entry) =>
                /^word\/media\/[^/]+\.(png|jpe?g|webp|bmp|tiff?)$/i.test(entry) &&
                !entry.includes('..') &&
                !entry.startsWith('/')
            )
            .slice(0, maxImages);
        } catch {
          entries = [];
        }
      }

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const extractDir = path.join(tmpDir, `docx_${startImageIndex}_${i}`);
        await fs.mkdir(extractDir, { recursive: true, mode: 0o700 });

        await runExecFile('/usr/bin/unzip', ['-j', '-o', '-qq', docxPath, entry, '-d', extractDir]);

        const base = path.basename(entry);
        const extractedPath = path.resolve(extractDir, base);
        if (!extractedPath.startsWith(path.resolve(extractDir) + path.sep)) {
          continue;
        }

        const outPath = getPreviewOutPath(
          previewsDir,
          docId,
          startImageIndex + visionImagePaths.length
        );
        await convertToPreviewJpg(extractedPath, outPath);
        visionImagePaths.push(outPath);
      }
    }

    return {
      processingChannel: visionImagePaths.length > 0 ? 'B' : 'A',
      pageCount: Math.max(1, visionImagePaths.length),
      extractedTextOriginal: trimmedText,
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths,
      corruptWarningAz: null,
    };
  } catch {
    return {
      processingChannel: 'A',
      pageCount: 0,
      extractedTextOriginal: '',
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths: [],
      corruptWarningAz: 'DOCX faylı zədələnib və ya oxuna bilmir — əl ilə yoxlanmalıdır',
    };
  }
}

async function extractImage(
  imgPath: string,
  docId: string,
  previewsDir: string,
  imageIndex: number
): Promise<ExtractedFragment> {
  try {
    const outPath = getPreviewOutPath(previewsDir, docId, imageIndex);
    await convertToPreviewJpg(imgPath, outPath);
    return {
      processingChannel: 'B',
      pageCount: 1,
      extractedTextOriginal: '',
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths: [outPath],
      corruptWarningAz: null,
    };
  } catch {
    return {
      processingChannel: 'B',
      pageCount: 0,
      extractedTextOriginal: '',
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths: [],
      corruptWarningAz: 'Şəkil faylı zədələnib və ya oxuna bilmir — əl ilə yoxlanmalıdır',
    };
  }
}

function shouldPreferSignature(next: SignatureStatus, current: SignatureStatus): boolean {
  if (current === 'sig_tampered_or_partial') return false;
  if (next === 'sig_tampered_or_partial') return true;
  if (current === 'none_detected' && next !== 'none_detected') return true;
  return false;
}

function formatMailHeaderValue(val: unknown): string | null {
  if (val == null) return null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/\r?\n/g, ' ').trim();
    return cleaned || null;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (Array.isArray(val)) {
    const parts = val
      .map((item) => formatMailHeaderValue(item))
      .filter((s): s is string => Boolean(s));
    return parts.length > 0 ? parts.join(', ') : null;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.text === 'string' && obj.text.trim()) {
      return obj.text.replace(/\r?\n/g, ' ').trim();
    }
    if (typeof obj.value === 'string' && obj.value.trim()) {
      return obj.value.replace(/\r?\n/g, ' ').trim();
    }
    if (Array.isArray(obj.value)) {
      const addrParts = obj.value
        .map((entry) => {
          if (entry && typeof entry === 'object') {
            const addr = entry as { name?: string; address?: string };
            if (addr.name && addr.address) return `"${addr.name}" <${addr.address}>`;
            if (addr.address) return addr.address;
          }
          return formatMailHeaderValue(entry);
        })
        .filter((s): s is string => Boolean(s));
      if (addrParts.length > 0) return addrParts.join(', ');
    }
  }
  return null;
}

async function extractEml(
  buffer: Buffer,
  docId: string,
  previewsDir: string,
  attachmentsDir: string,
  tmpDir: string
): Promise<{
  fragment: ExtractedFragment;
  attachments: string[];
  attachmentFiles: AttachmentFileMeta[];
}> {
  const parsed = await simpleParser(buffer);
  const fromHeader =
    formatMailHeaderValue(parsed.from) || formatMailHeaderValue(parsed.headers?.get('from'));
  const returnPathHeader = formatMailHeaderValue(parsed.headers?.get('return-path'));
  const replyToHeader =
    formatMailHeaderValue(parsed.replyTo) ||
    formatMailHeaderValue(parsed.headers?.get('reply-to'));
  const toHeader =
    formatMailHeaderValue(parsed.to) || formatMailHeaderValue(parsed.headers?.get('to'));
  const subjectHeader =
    formatMailHeaderValue(parsed.subject) || formatMailHeaderValue(parsed.headers?.get('subject'));
  const dateHeader =
    (parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.toISOString() : null) ||
    formatMailHeaderValue(parsed.headers?.get('date'));

  const headerLines = [
    fromHeader ? `From: ${fromHeader}` : null,
    returnPathHeader ? `Return-Path: ${returnPathHeader}` : null,
    replyToHeader ? `Reply-To: ${replyToHeader}` : null,
    toHeader ? `To: ${toHeader}` : null,
    `Subject: ${subjectHeader || '(Mövzu yoxdur)'}`,
    dateHeader ? `Date: ${dateHeader}` : null,
  ].filter((l): l is string => Boolean(l));

  const bodyText =
    (parsed.text || '').trim() ||
    stripHtml(typeof parsed.html === 'string' ? parsed.html : '');

  const textSections: string[] = [headerLines.join('\n')];
  if (bodyText) {
    textSections.push(bodyText);
  }

  const allAttachments = parsed.attachments ?? [];
  const attachmentNames: string[] = allAttachments.map(
    (att, idx) => att.filename || `attachment_${idx + 1}`
  );
  const attachmentFiles: AttachmentFileMeta[] = [];

  if (allAttachments.length > 0) {
    const docAttDir = path.join(attachmentsDir, docId);
    await fs.mkdir(docAttDir, { recursive: true });
    for (let i = 0; i < allAttachments.length; i++) {
      const att = allAttachments[i];
      if (!Buffer.isBuffer(att.content) || att.content.length === 0) continue;
      const rawName = (att.filename || `attachment_${i + 1}`).trim();
      const safeBase = path.basename(rawName).replace(/[^a-zA-Z0-9._\-\u00C0-\u024F\u0400-\u04FF ]+/g, '_').slice(0, 120) || `attachment_${i + 1}`;
      const storedPath = path.join(docAttDir, `${i}_${safeBase}`);
      await fs.writeFile(storedPath, att.content);
      const detectedAtt = detectBufferFormat(att.content, rawName, att.contentType);
      attachmentFiles.push({
        index: i,
        filename: rawName,
        mime_type:
          detectedAtt.kind !== 'unsupported'
            ? detectedAtt.mimeType
            : (att.contentType || 'application/octet-stream'),
        size_bytes: att.content.length,
        stored_path: storedPath,
      });
    }
  }

  let signatureStatus: SignatureStatus = 'none_detected';
  let signatureIssuer: string | null = null;
  let signatureIsTestCa = false;
  const visionImagePaths: string[] = [];
  let pageCount = 1;
  let unpackedCount = 0;

  // Prioritize real document attachments (PDF/DOCX -> large/non-inline images & text)
  // so tiny inline signature icons (cid:, <15KB) never starve real petition files!
  const prioritizedCandidates = allAttachments
    .map((att, i) => {
      if (!Buffer.isBuffer(att.content) || att.content.length === 0) return null;
      const attName = att.filename || `attachment_${i + 1}`;
      const detected = detectBufferFormat(att.content, attName, att.contentType);
      if (
        detected.kind !== 'pdf' &&
        detected.kind !== 'docx' &&
        detected.kind !== 'image' &&
        detected.kind !== 'text'
      ) {
        return null;
      }
      const isTinyInlineImg =
        detected.kind === 'image' &&
        att.content.length < 15 * 1024 &&
        Boolean(att.related || att.contentDisposition === 'inline' || att.cid);
      const priority =
        detected.kind === 'pdf' || detected.kind === 'docx'
          ? 0
          : isTinyInlineImg
            ? 2
            : 1;
      return { att, i, attName, detected, priority, isTinyInlineImg };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.priority - b.priority || a.i - b.i);

  for (const candidate of prioritizedCandidates) {
    if (unpackedCount >= 3) break;
    // Skip tiny inline signature logos if we already have email body or higher-priority attachments
    if (candidate.isTinyInlineImg && (bodyText.length >= 20 || unpackedCount > 0)) {
      continue;
    }
    const { att, i, attName, detected } = candidate;

    unpackedCount += 1;
    if (detected.kind === 'text') {
      const attText = att.content.toString('utf8').replace(/^\uFEFF/, '').trim();
      if (attText) {
        textSections.push(`--- Əlavə: ${attName} ---\n${attText}`);
      }
      continue;
    }

    const attExt =
      detected.kind === 'pdf'
        ? '.pdf'
        : detected.kind === 'docx'
          ? '.docx'
          : sanitizeExt(attName) || '.img';
    const attTmpPath = path.join(tmpDir, `eml_att_${i}${attExt}`);
    await fs.writeFile(attTmpPath, att.content);

    const remainingImages = Math.max(0, 3 - visionImagePaths.length);
    let attFrag: ExtractedFragment;

    if (detected.kind === 'pdf') {
      attFrag = await extractPdf(
        attTmpPath,
        docId,
        previewsDir,
        tmpDir,
        visionImagePaths.length,
        remainingImages
      );
    } else if (detected.kind === 'docx') {
      attFrag = await extractDocx(
        attTmpPath,
        docId,
        previewsDir,
        tmpDir,
        visionImagePaths.length,
        remainingImages
      );
    } else {
      attFrag =
        remainingImages > 0
          ? await extractImage(attTmpPath, docId, previewsDir, visionImagePaths.length)
          : {
              processingChannel: 'B',
              pageCount: 1,
              extractedTextOriginal: '',
              signatureStatus: 'none_detected',
              signatureIssuer: null,
              signatureIsTestCa: false,
              visionImagePaths: [],
              corruptWarningAz: null,
            };
    }

    if (attFrag.extractedTextOriginal) {
      textSections.push(`--- Əlavə: ${attName} ---\n${attFrag.extractedTextOriginal}`);
    }
    if (attFrag.corruptWarningAz) {
      textSections.push(`--- Əlavə (${attName}) xəbərdarlığı ---\n${attFrag.corruptWarningAz}`);
    }
    if (attFrag.visionImagePaths.length > 0) {
      visionImagePaths.push(...attFrag.visionImagePaths);
    }
    if (attFrag.pageCount > pageCount) {
      pageCount = attFrag.pageCount;
    }
    if (shouldPreferSignature(attFrag.signatureStatus, signatureStatus)) {
      signatureStatus = attFrag.signatureStatus;
      signatureIssuer = attFrag.signatureIssuer;
      signatureIsTestCa = attFrag.signatureIsTestCa;
    }
  }

  return {
    attachments: attachmentNames,
    attachmentFiles,
    fragment: {
      processingChannel: visionImagePaths.length > 0 ? 'B' : 'A',
      pageCount,
      extractedTextOriginal: textSections.join('\n\n').trim(),
      signatureStatus,
      signatureIssuer,
      signatureIsTestCa,
      visionImagePaths,
      corruptWarningAz: null,
    },
  };
}

export async function extractDocumentFromBuffer(params: {
  buffer: Buffer;
  originalFilename: string;
  mimeType?: string;
  docId?: string;
}): Promise<IngestedPayload> {
  const { buffer, originalFilename } = params;

  if (buffer.length > MAX_FILE_BYTES) {
    throw new Error('Fayl ölçüsü 15 MB limitini aşır');
  }

  const docId = sanitizeDocId(params.docId) ?? `doc_${crypto.randomBytes(4).toString('hex')}`;
  const fileSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const { uploadsDir, previewsDir, attachmentsDir } = getDataPaths();
  await fs.mkdir(uploadsDir, { recursive: true });
  await fs.mkdir(previewsDir, { recursive: true });
  await fs.mkdir(attachmentsDir, { recursive: true });

  const safeExt = sanitizeExt(originalFilename);
  const storedFilePath = path.join(uploadsDir, `${docId}${safeExt}`);
  await fs.writeFile(storedFilePath, buffer);

  if (buffer.length === 0) {
    return {
      docId,
      originalFilename,
      storedFilePath,
      previewImagePath: null,
      mimeType: 'application/octet-stream',
      processingChannel: 'A',
      fileSha256,
      fileSizeBytes: 0,
      pageCount: 0,
      attachments: [],
      attachmentFiles: [],
      extractedTextOriginal: '',
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths: [],
      extensionMismatchRepaired: false,
      corruptWarningAz: 'Fayl boşdur (0 bayt) — əl ilə yoxlanmalıdır',
    };
  }

  const detected = detectBufferFormat(buffer, originalFilename, params.mimeType);
  if (detected.kind === 'unsupported') {
    return {
      docId,
      originalFilename,
      storedFilePath,
      previewImagePath: null,
      mimeType: detected.mimeType,
      processingChannel: 'A',
      fileSha256,
      fileSizeBytes: buffer.length,
      pageCount: 0,
      attachments: [],
      attachmentFiles: [],
      extractedTextOriginal: '',
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
      visionImagePaths: [],
      extensionMismatchRepaired: false,
      corruptWarningAz: 'Fayl formatı dəstəklənmir və ya zədələnib — kargüzar tərəfindən yoxlanmalıdır',
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-ingest-'));
  await fs.chmod(tmpDir, 0o700);

  try {
    let fragment: ExtractedFragment;
    let attachments: string[] = [];
    let attachmentFiles: AttachmentFileMeta[] = [];

    if (detected.kind === 'pdf') {
      fragment = await extractPdf(storedFilePath, docId, previewsDir, tmpDir, 0, 3);
    } else if (detected.kind === 'docx') {
      fragment = await extractDocx(storedFilePath, docId, previewsDir, tmpDir, 0, 3);
    } else if (detected.kind === 'image') {
      fragment = await extractImage(storedFilePath, docId, previewsDir, 0);
    } else if (detected.kind === 'eml') {
      try {
        const emlResult = await extractEml(buffer, docId, previewsDir, attachmentsDir, tmpDir);
        fragment = emlResult.fragment;
        attachments = emlResult.attachments;
        attachmentFiles = emlResult.attachmentFiles;
      } catch {
        fragment = {
          processingChannel: 'A',
          pageCount: 0,
          extractedTextOriginal: '',
          signatureStatus: 'none_detected',
          signatureIssuer: null,
          signatureIsTestCa: false,
          visionImagePaths: [],
          corruptWarningAz: 'EML faylı zədələnib və ya oxuna bilmir — əl ilə yoxlanmalıdır',
        };
      }
    } else {
      const text = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
      fragment = {
        processingChannel: 'A',
        pageCount: 1,
        extractedTextOriginal: text,
        signatureStatus: 'none_detected',
        signatureIssuer: null,
        signatureIsTestCa: false,
        visionImagePaths: [],
        corruptWarningAz: null,
      };
    }

    return {
      docId,
      originalFilename,
      storedFilePath,
      previewImagePath: fragment.visionImagePaths[0] ?? null,
      mimeType: detected.mimeType,
      processingChannel: fragment.processingChannel,
      fileSha256,
      fileSizeBytes: buffer.length,
      pageCount: fragment.pageCount,
      attachments,
      attachmentFiles,
      extractedTextOriginal: fragment.extractedTextOriginal,
      signatureStatus: fragment.signatureStatus,
      signatureIssuer: fragment.signatureIssuer,
      signatureIsTestCa: fragment.signatureIsTestCa,
      visionImagePaths: fragment.visionImagePaths,
      extensionMismatchRepaired: detected.extensionMismatchRepaired,
      corruptWarningAz: fragment.corruptWarningAz,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

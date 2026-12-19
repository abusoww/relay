import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mammoth from 'mammoth';
import { simpleParser } from 'mailparser';
import type { SignatureStatus } from './types';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const EXEC_TIMEOUT_MS = 5000;
const EXEC_MAX_BUFFER = 5 * 1024 * 1024;

export interface IngestedPayload {
  docId: string;
  originalFilename: string;
  storedFilePath: string;
  previewImagePath: string | null;
  mimeType: string;
  processingChannel: 'A' | 'B';
  fileSha256: string;
  pageCount: number;
  attachments: string[];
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

function detectBufferFormat(buffer: Buffer, filename: string, providedMime?: string): MagicDetection {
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
    return {
      kind: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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

  const head1024 = buffer.subarray(0, 1024);
  const hasNulInHead = head1024.includes(0);
  const headAscii = head1024.toString('latin1');
  if (
    ext === '.eml' ||
    (!hasNulInHead &&
      /^(From|Return-Path|Delivered-To|MIME-Version|Subject|Received):/im.test(headAscii))
  ) {
    return { kind: 'eml', mimeType: 'message/rfc822', extensionMismatchRepaired: false };
  }

  if (isValidUtf8TextBuffer(buffer, ext)) {
    return {
      kind: 'text',
      mimeType: ext === '.csv' ? 'text/csv' : providedMime || 'text/plain',
      extensionMismatchRepaired: false,
    };
  }

  return {
    kind: 'unsupported',
    mimeType: providedMime || 'application/octet-stream',
    extensionMismatchRepaired: false,
  };
}

function parsePdfSigOutput(output: string): {
  signatureStatus: SignatureStatus;
  signatureIssuer: string | null;
  signatureIsTestCa: boolean;
} {
  if (/does not contain any signatures/i.test(output) || !/Signature #\d+/i.test(output)) {
    return {
      signatureStatus: 'none_detected',
      signatureIssuer: null,
      signatureIsTestCa: false,
    };
  }

  const cnMatch = output.match(/Signer Certificate Common Name:\s*(.+)/i);
  const dnMatch = output.match(/Signer full Distinguished Name:\s*(.+)/i);

  let issuer: string | null = null;
  if (cnMatch && cnMatch[1]) {
    const candidate = cnMatch[1].trim();
    if (candidate && !/^\(Not available\)$/i.test(candidate)) {
      issuer = candidate;
    }
  }
  if (!issuer && dnMatch && dnMatch[1]) {
    const candidate = dnMatch[1].trim();
    if (candidate && !/^\(Not available\)$/i.test(candidate)) {
      issuer = candidate;
    }
  }

  const signatureIsTestCa = /test/i.test(issuer ?? '');
  const isSigValid = /Signature Validation:\s*Signature is Valid\./i.test(output);
  const isTotalSigned = /Total document signed/i.test(output);

  if (!isSigValid || !isTotalSigned) {
    return {
      signatureStatus: 'sig_tampered_or_partial',
      signatureIssuer: issuer,
      signatureIsTestCa,
    };
  }

  let signatureStatus: SignatureStatus = 'digital_valid';
  if (/s[iıİ]ma/iu.test(issuer ?? '')) {
    signatureStatus = 'sima_valid';
  } else if (/asan/iu.test(issuer ?? '')) {
    signatureStatus = 'asan_valid';
  }

  return {
    signatureStatus,
    signatureIssuer: issuer,
    signatureIsTestCa,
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

    if (trimmedText.length >= 30) {
      return {
        processingChannel: 'A',
        pageCount,
        extractedTextOriginal: trimmedText,
        ...sig,
        visionImagePaths: [],
        corruptWarningAz: null,
      };
    }

    const pagesToRender =
      maxImages <= 0
        ? []
        : pageCount >= 2 && maxImages >= 2
          ? [1, pageCount]
          : [1];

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
    const raw = await mammoth.extractRawText({ path: docxPath });
    const trimmedText = (raw.value ?? '').trim();

    if (trimmedText.length >= 30) {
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
    if (maxImages > 0) {
      let entries: string[] = [];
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

        const outPath = getPreviewOutPath(previewsDir, docId, startImageIndex + visionImagePaths.length);
        await convertToPreviewJpg(extractedPath, outPath);
        visionImagePaths.push(outPath);
      }
    }

    return {
      processingChannel: visionImagePaths.length > 0 ? 'B' : 'A',
      pageCount: 1,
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
  if (current === 'none_detected' && next !== 'none_detected') return true;
  if (
    current === 'sig_tampered_or_partial' &&
    (next === 'sima_valid' || next === 'asan_valid' || next === 'digital_valid')
  ) {
    return true;
  }
  return false;
}

async function extractEml(
  buffer: Buffer,
  docId: string,
  previewsDir: string,
  tmpDir: string
): Promise<{
  fragment: ExtractedFragment;
  attachments: string[];
}> {
  const parsed = await simpleParser(buffer);
  const headerLines = [
    `Mövzu: ${parsed.subject || '(Mövzu yoxdur)'}`,
    `Kimdən: ${parsed.from?.text || '(Naməlum)'}`,
    parsed.date ? `Tarix: ${parsed.date.toISOString()}` : null,
  ].filter(Boolean);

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

  let signatureStatus: SignatureStatus = 'none_detected';
  let signatureIssuer: string | null = null;
  let signatureIsTestCa = false;
  const visionImagePaths: string[] = [];
  let pageCount = 1;
  let unpackedCount = 0;

  for (let i = 0; i < allAttachments.length && unpackedCount < 2; i++) {
    const att = allAttachments[i];
    if (!Buffer.isBuffer(att.content) || att.content.length === 0) continue;

    const attName = att.filename || `attachment_${i + 1}`;
    const detected = detectBufferFormat(att.content, attName, att.contentType);
    if (detected.kind !== 'pdf' && detected.kind !== 'docx' && detected.kind !== 'image') {
      continue;
    }

    unpackedCount += 1;
    const attExt =
      detected.kind === 'pdf'
        ? '.pdf'
        : detected.kind === 'docx'
          ? '.docx'
          : sanitizeExt(attName) || '.img';
    const attTmpPath = path.join(tmpDir, `eml_att_${i}${attExt}`);
    await fs.writeFile(attTmpPath, att.content);

    const remainingImages = Math.max(0, 2 - visionImagePaths.length);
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

  const uploadsDir = path.join(process.cwd(), 'data', 'uploads');
  const previewsDir = path.join(process.cwd(), 'data', 'previews');
  await fs.mkdir(uploadsDir, { recursive: true });
  await fs.mkdir(previewsDir, { recursive: true });

  const safeExt = sanitizeExt(originalFilename);
  const storedFilePath = path.join(uploadsDir, `${docId}${safeExt}`);
  await fs.writeFile(storedFilePath, buffer);

  if (buffer.length === 0) {
    return {
      docId,
      originalFilename,
      storedFilePath,
      previewImagePath: null,
      mimeType: params.mimeType || 'application/octet-stream',
      processingChannel: 'A',
      fileSha256,
      pageCount: 0,
      attachments: [],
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
      pageCount: 0,
      attachments: [],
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

    if (detected.kind === 'pdf') {
      fragment = await extractPdf(storedFilePath, docId, previewsDir, tmpDir, 0, 2);
    } else if (detected.kind === 'docx') {
      fragment = await extractDocx(storedFilePath, docId, previewsDir, tmpDir, 0, 2);
    } else if (detected.kind === 'image') {
      fragment = await extractImage(storedFilePath, docId, previewsDir, 0);
    } else if (detected.kind === 'eml') {
      try {
        const emlResult = await extractEml(buffer, docId, previewsDir, tmpDir);
        fragment = emlResult.fragment;
        attachments = emlResult.attachments;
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
      pageCount: fragment.pageCount,
      attachments,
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

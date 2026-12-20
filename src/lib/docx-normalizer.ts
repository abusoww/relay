import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const NS_WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
const NS_WPG = 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup';
const NS_V = 'urn:schemas-microsoft-com:vml';

const NORMALIZE_TRIGGER_RE =
  /<(?:mc:AlternateContent|wpg:wgp|wps:txbx|w:txbxContent|w:pict|v:textbox|v:imagedata|w:ins|w:del|w:sdt)\b/;

const SAME_LINE_Y_TOLERANCE_EMU = 95000; // ~7.5pt
const MAX_INLINE_IMG_CX = 5943600; // 6.5 inches (fits comfortably inside A4 margins)
const MAX_INLINE_IMG_CY = 8500000; // ~9.3 inches

export interface DocxNormalizationStats {
  alternateContents: number;
  textBoxes: number;
  groupImages: number;
  vmlElements: number;
  trackedChanges: number;
}

export interface DocxNormalizationResult {
  buffer: Buffer;
  normalized: boolean;
  stats: DocxNormalizationStats;
}

interface BBox {
  x: number;
  y: number;
  cx: number;
  cy: number;
}

type ExtractedVisualItem =
  | {
      kind: 'textbox';
      box: BBox;
      blocks: Element[];
      singleLineRuns: Node[] | null;
      text: string;
    }
  | {
      kind: 'divider';
      box: BBox;
      colorHex: string;
    }
  | {
      kind: 'image';
      box: BBox;
      rId: string;
      name: string;
    };

function localNameOf(node: Node | null | undefined): string {
  if (!node || node.nodeType !== 1) return '';
  const el = node as Element;
  if (el.localName) return el.localName;
  const name = el.nodeName || '';
  const colon = name.indexOf(':');
  return colon >= 0 ? name.slice(colon + 1) : name;
}

function fullNameOf(node: Node | null | undefined): string {
  if (!node || node.nodeType !== 1) return '';
  return (node as Element).nodeName || '';
}

function childElements(parent: Node): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const ch = parent.childNodes[i];
    if (ch && ch.nodeType === 1) {
      out.push(ch as Element);
    }
  }
  return out;
}

function findDescendants(root: Node, predicate: (el: Element) => boolean): Element[] {
  const out: Element[] = [];
  const stack: Node[] = [];
  for (let i = root.childNodes.length - 1; i >= 0; i--) {
    stack.push(root.childNodes[i]);
  }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.nodeType === 1) {
      const el = cur as Element;
      if (predicate(el)) {
        out.push(el);
      }
      for (let i = el.childNodes.length - 1; i >= 0; i--) {
        stack.push(el.childNodes[i]);
      }
    }
  }
  return out;
}

function findFirstDescendant(root: Node, predicate: (el: Element) => boolean): Element | null {
  const stack: Node[] = [];
  for (let i = root.childNodes.length - 1; i >= 0; i--) {
    stack.push(root.childNodes[i]);
  }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.nodeType === 1) {
      const el = cur as Element;
      if (predicate(el)) return el;
      for (let i = el.childNodes.length - 1; i >= 0; i--) {
        stack.push(el.childNodes[i]);
      }
    }
  }
  return null;
}

function collectText(node: Node): string {
  let out = '';
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.nodeType === 1) {
      const ln = localNameOf(cur);
      if (ln === 'del' || ln === 'delText' || ln === 'Fallback') continue;
      if (ln === 'tab') {
        out += '\t';
        continue;
      }
      if (ln === 'br' || ln === 'cr') {
        out += '\n';
        continue;
      }
      if (ln === 't') {
        out += cur.textContent || '';
        continue;
      }
      for (let i = cur.childNodes.length - 1; i >= 0; i--) {
        stack.push(cur.childNodes[i]);
      }
    }
  }
  return out;
}

function parseIntSafe(val: string | null | undefined, fallback = 0): number {
  if (!val) return fallback;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseVmlLengthToEmu(raw: string | null | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const s = raw.trim().toLowerCase();
  const num = Number.parseFloat(s);
  if (!Number.isFinite(num)) return fallback;
  if (s.endsWith('pt')) return Math.round(num * 12700);
  if (s.endsWith('in')) return Math.round(num * 914400);
  if (s.endsWith('cm')) return Math.round(num * 360000);
  if (s.endsWith('mm')) return Math.round(num * 36000);
  if (s.endsWith('px')) return Math.round(num * 9525);
  return Math.round(num * 12700);
}

function parseVmlStyleBox(styleStr: string | null | undefined): BBox {
  const box: BBox = { x: 0, y: 0, cx: 4500000, cy: 3000000 };
  if (!styleStr) return box;
  const pairs = styleStr.split(';');
  for (const part of pairs) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key === 'left' || key === 'margin-left') box.x = parseVmlLengthToEmu(val, box.x);
    else if (key === 'top' || key === 'margin-top') box.y = parseVmlLengthToEmu(val, box.y);
    else if (key === 'width') box.cx = parseVmlLengthToEmu(val, box.cx);
    else if (key === 'height') box.cy = parseVmlLengthToEmu(val, box.cy);
  }
  return box;
}

function readXfrmBox(container: Element, offsetX = 0, offsetY = 0): BBox {
  const spPr = childElements(container).find(
    (c) => localNameOf(c) === 'spPr' || localNameOf(c) === 'grpSpPr'
  );
  const xfrm = spPr ? childElements(spPr).find((c) => localNameOf(c) === 'xfrm') : null;
  if (!xfrm) {
    return { x: offsetX, y: offsetY, cx: 0, cy: 0 };
  }
  const off = childElements(xfrm).find((c) => localNameOf(c) === 'off');
  const ext = childElements(xfrm).find((c) => localNameOf(c) === 'ext');
  return {
    x: offsetX + parseIntSafe(off?.getAttribute('x'), 0),
    y: offsetY + parseIntSafe(off?.getAttribute('y'), 0),
    cx: parseIntSafe(ext?.getAttribute('cx'), 0),
    cy: parseIntSafe(ext?.getAttribute('cy'), 0),
  };
}

function readShapeAccentColor(wsp: Element): string | null {
  const spPr = childElements(wsp).find((c) => localNameOf(c) === 'spPr');
  const style = childElements(wsp).find((c) => localNameOf(c) === 'style');

  const checkColorParent = (parent: Element | null | undefined): string | null => {
    if (!parent) return null;
    const srgb = findFirstDescendant(parent, (el) => localNameOf(el) === 'srgbClr');
    if (!srgb) return null;
    const alpha = findFirstDescendant(srgb, (el) => localNameOf(el) === 'alpha');
    if (alpha && alpha.getAttribute('val') === '0') return null;
    const val = (srgb.getAttribute('val') || '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(val)) return val.toUpperCase();
    return null;
  };

  if (spPr) {
    const solidFill = childElements(spPr).find((c) => localNameOf(c) === 'solidFill');
    const c1 = checkColorParent(solidFill);
    if (c1) return c1;
    const ln = childElements(spPr).find((c) => localNameOf(c) === 'ln');
    const c2 = checkColorParent(ln);
    if (c2) return c2;
  }
  if (style) {
    const fillRef = childElements(style).find((c) => localNameOf(c) === 'fillRef');
    const c3 = checkColorParent(fillRef);
    if (c3) return c3;
    const lnRef = childElements(style).find((c) => localNameOf(c) === 'lnRef');
    const c4 = checkColorParent(lnRef);
    if (c4) return c4;
  }
  return null;
}

function getRelAttr(el: Element, attrLocal: 'embed' | 'id'): string {
  return (
    el.getAttributeNS(NS_R, attrLocal) ||
    el.getAttribute(`r:${attrLocal}`) ||
    el.getAttribute(attrLocal) ||
    ''
  ).trim();
}

function hasRenderableContent(node: Node): boolean {
  const found = findFirstDescendant(node, (el) => {
    const ln = localNameOf(el);
    if (ln === 't' && (el.textContent || '').trim().length > 0) return true;
    if (ln === 'blip' && Boolean(getRelAttr(el, 'embed'))) return true;
    if (ln === 'imagedata' && Boolean(getRelAttr(el, 'id'))) return true;
    if (ln === 'tbl') return true;
    return false;
  });
  return Boolean(found);
}

function clampParagraphIndent(p: Element) {
  const pPr = childElements(p).find((c) => localNameOf(c) === 'pPr');
  if (!pPr) return;
  const ind = childElements(pPr).find((c) => localNameOf(c) === 'ind');
  if (ind) {
    const left = parseIntSafe(ind.getAttribute('left') || ind.getAttribute('w:left'), 0);
    const right = parseIntSafe(ind.getAttribute('right') || ind.getAttribute('w:right'), 0);
    if (left < 0) ind.setAttribute('w:left', '0');
    if (right > 4000 || right < 0) ind.setAttribute('w:right', '0');
  }
  const spacing = childElements(pPr).find((c) => localNameOf(c) === 'spacing');
  if (spacing) {
    const after = parseIntSafe(spacing.getAttribute('after') || spacing.getAttribute('w:after'), 0);
    const before = parseIntSafe(
      spacing.getAttribute('before') || spacing.getAttribute('w:before'),
      0
    );
    if (after > 900) spacing.setAttribute('w:after', '160');
    if (before > 900) spacing.setAttribute('w:before', '120');
  }
}

function extractVisualItemsFromContainer(
  root: Element,
  seenRids: Set<string>,
  stats: DocxNormalizationStats,
  offsetX = 0,
  offsetY = 0
): ExtractedVisualItem[] {
  const items: ExtractedVisualItem[] = [];

  const visit = (el: Element, ox: number, oy: number) => {
    const ln = localNameOf(el);

    if (ln === 'AlternateContent') {
      stats.alternateContents += 1;
      const choice = childElements(el).find((c) => localNameOf(c) === 'Choice');
      const fallback = childElements(el).find((c) => localNameOf(c) === 'Fallback');
      const chosen =
        choice && hasRenderableContent(choice)
          ? choice
          : fallback && hasRenderableContent(fallback)
            ? fallback
            : choice || fallback;
      if (chosen) {
        for (const ch of childElements(chosen)) {
          visit(ch, ox, oy);
        }
      }
      return;
    }

    if (ln === 'wgp') {
      const gBox = readXfrmBox(el, ox, oy);
      for (const ch of childElements(el)) {
        const chLn = localNameOf(ch);
        if (chLn === 'cNvGrpSpPr' || chLn === 'grpSpPr') continue;
        visit(ch, gBox.x, gBox.y);
      }
      return;
    }

    if (ln === 'wsp') {
      const box = readXfrmBox(el, ox, oy);
      const txbxContent = findFirstDescendant(el, (d) => localNameOf(d) === 'txbxContent');
      if (txbxContent) {
        const blocks = childElements(txbxContent).filter((b) => {
          const bLn = localNameOf(b);
          return bLn === 'p' || bLn === 'tbl';
        });
        const text = collectText(txbxContent).trim();
        const hasTbl = blocks.some((b) => localNameOf(b) === 'tbl');
        const hasImg = Boolean(
          findFirstDescendant(txbxContent, (d) => localNameOf(d) === 'blip')
        );
        if (text.length > 0 || hasTbl || hasImg) {
          stats.textBoxes += 1;
          const nonEmptyBlocks = blocks.filter((b) => {
            if (localNameOf(b) === 'tbl') return true;
            return (
              collectText(b).trim().length > 0 ||
              Boolean(findFirstDescendant(b, (d) => localNameOf(d) === 'blip'))
            );
          });
          let singleLineRuns: Node[] | null = null;
          if (nonEmptyBlocks.length === 1 && localNameOf(nonEmptyBlocks[0]) === 'p') {
            singleLineRuns = childElements(nonEmptyBlocks[0]).filter((c) => {
              const cLn = localNameOf(c);
              return cLn === 'r' || cLn === 'hyperlink' || cLn === 'fldSimple';
            });
          }
          items.push({
            kind: 'textbox',
            box,
            blocks: nonEmptyBlocks,
            singleLineRuns,
            text,
          });
        }
        return;
      }

      // Check for thin horizontal visual divider shape (e.g. blue underline under BDU header)
      if (box.cx >= 1500000 && box.cy > 0 && box.cy <= 55000) {
        const colorHex = readShapeAccentColor(el);
        if (colorHex && colorHex !== 'FFFFFF') {
          items.push({ kind: 'divider', box, colorHex });
        }
      }
      return;
    }

    if (ln === 'pic') {
      const blip = findFirstDescendant(el, (d) => localNameOf(d) === 'blip');
      const rId = blip ? getRelAttr(blip, 'embed') : '';
      if (rId && !seenRids.has(rId)) {
        seenRids.add(rId);
        stats.groupImages += 1;
        const box = readXfrmBox(el, ox, oy);
        const cNvPr = findFirstDescendant(el, (d) => localNameOf(d) === 'cNvPr');
        items.push({
          kind: 'image',
          box: {
            ...box,
            cx: box.cx > 0 ? box.cx : MAX_INLINE_IMG_CX,
            cy: box.cy > 0 ? box.cy : 4200000,
          },
          rId,
          name: cNvPr?.getAttribute('name') || `Image_${rId}`,
        });
      }
      return;
    }

    if (ln === 'pict') {
      stats.vmlElements += 1;
      // Extract VML images and VML textboxes cleanly
      const vmlShapes = findDescendants(el, (d) => {
        const dLn = localNameOf(d);
        return dLn === 'shape' || dLn === 'rect' || dLn === 'roundrect';
      });
      if (vmlShapes.length === 0) {
        const directImg = findFirstDescendant(el, (d) => localNameOf(d) === 'imagedata');
        const rId = directImg ? getRelAttr(directImg, 'id') : '';
        if (rId && !seenRids.has(rId)) {
          seenRids.add(rId);
          stats.groupImages += 1;
          items.push({
            kind: 'image',
            box: { x: ox, y: oy, cx: MAX_INLINE_IMG_CX, cy: 6500000 },
            rId,
            name: `VmlImage_${rId}`,
          });
        }
        return;
      }
      for (const sh of vmlShapes) {
        const box = parseVmlStyleBox(sh.getAttribute('style'));
        const img = findFirstDescendant(sh, (d) => localNameOf(d) === 'imagedata');
        if (img) {
          const rId = getRelAttr(img, 'id');
          if (rId && !seenRids.has(rId)) {
            seenRids.add(rId);
            stats.groupImages += 1;
            items.push({
              kind: 'image',
              box,
              rId,
              name: sh.getAttribute('id') || `VmlImage_${rId}`,
            });
          }
        }
        const tb = findFirstDescendant(sh, (d) => localNameOf(d) === 'txbxContent');
        if (tb) {
          const text = collectText(tb).trim();
          const blocks = childElements(tb).filter(
            (b) => localNameOf(b) === 'p' || localNameOf(b) === 'tbl'
          );
          if (text.length > 0 || blocks.some((b) => localNameOf(b) === 'tbl')) {
            stats.textBoxes += 1;
            items.push({
              kind: 'textbox',
              box,
              blocks,
              singleLineRuns: null,
              text,
            });
          }
        }
      }
      return;
    }

    for (const ch of childElements(el)) {
      visit(ch, ox, oy);
    }
  };

  visit(root, offsetX, offsetY);
  return items;
}

function buildInlineImageParagraph(
  doc: Document,
  rId: string,
  name: string,
  rawCx: number,
  rawCy: number,
  docPrId: number
): Element {
  let cx = rawCx > 0 ? rawCx : MAX_INLINE_IMG_CX;
  let cy = rawCy > 0 ? rawCy : Math.round(cx * 1.35);

  if (cx > MAX_INLINE_IMG_CX) {
    const ratio = MAX_INLINE_IMG_CX / cx;
    cx = MAX_INLINE_IMG_CX;
    cy = Math.max(100000, Math.round(cy * ratio));
  }
  if (cy > MAX_INLINE_IMG_CY) {
    const ratio = MAX_INLINE_IMG_CY / cy;
    cy = MAX_INLINE_IMG_CY;
    cx = Math.max(100000, Math.round(cx * ratio));
  }

  const safeName = name.replace(/["<>]/g, '').slice(0, 60) || `Picture_${docPrId}`;
  const xmlSnippet =
    `<w:p xmlns:w="${NS_W}" xmlns:wp="${NS_WP}" xmlns:a="${NS_A}" xmlns:pic="${NS_PIC}" xmlns:r="${NS_R}">` +
    `<w:pPr><w:jc w:val="center"/><w:spacing w:before="80" w:after="120"/></w:pPr>` +
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${safeName}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="${NS_PIC}">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r></w:p>`;

  const parsed = new DOMParser().parseFromString(xmlSnippet, 'application/xml');
  return doc.importNode(parsed.documentElement, true) as Element;
}

function buildDividerParagraph(doc: Document, colorHex: string): Element {
  const safeHex = /^[0-9A-F]{6}$/i.test(colorHex) ? colorHex.toUpperCase() : '235789';
  const xmlSnippet =
    `<w:p xmlns:w="${NS_W}">` +
    `<w:pPr><w:spacing w:before="40" w:after="160"/>` +
    `<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="4" w:color="${safeHex}"/></w:pBdr>` +
    `</w:pPr></w:p>`;
  const parsed = new DOMParser().parseFromString(xmlSnippet, 'application/xml');
  return doc.importNode(parsed.documentElement, true) as Element;
}

function buildSpaceRun(doc: Document): Element {
  const xmlSnippet = `<w:r xmlns:w="${NS_W}"><w:t xml:space="preserve"> </w:t></w:r>`;
  const parsed = new DOMParser().parseFromString(xmlSnippet, 'application/xml');
  return doc.importNode(parsed.documentElement, true) as Element;
}

function emitOrderedVisualBlocks(
  doc: Document,
  items: ExtractedVisualItem[],
  nextDocPrId: () => number
): Element[] {
  if (items.length === 0) return [];

  // Sort items top-to-bottom by Y (grouping items within SAME_LINE_Y_TOLERANCE_EMU left-to-right by X)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.box.y - b.box.y) <= SAME_LINE_Y_TOLERANCE_EMU) {
      return a.box.x - b.box.x;
    }
    return a.box.y - b.box.y;
  });

  const emitted: Element[] = [];
  let i = 0;
  while (i < sorted.length) {
    const cur = sorted[i];

    if (cur.kind === 'divider') {
      emitted.push(buildDividerParagraph(doc, cur.colorHex));
      i += 1;
      continue;
    }

    if (cur.kind === 'image') {
      emitted.push(
        buildInlineImageParagraph(doc, cur.rId, cur.name, cur.box.cx, cur.box.cy, nextDocPrId())
      );
      i += 1;
      continue;
    }

    // Textbox item: check if subsequent single-line textboxes share the exact same Y row
    if (cur.singleLineRuns && cur.singleLineRuns.length > 0) {
      const sameRow: Array<Extract<ExtractedVisualItem, { kind: 'textbox' }>> = [cur];
      let j = i + 1;
      while (j < sorted.length) {
        const nxt = sorted[j];
        if (
          nxt.kind === 'textbox' &&
          nxt.singleLineRuns &&
          nxt.singleLineRuns.length > 0 &&
          Math.abs(nxt.box.y - cur.box.y) <= SAME_LINE_Y_TOLERANCE_EMU
        ) {
          sameRow.push(nxt);
          j += 1;
        } else {
          break;
        }
      }

      if (sameRow.length > 1) {
        const mergedP = doc.createElementNS(NS_W, 'w:p');
        const pPr = doc.createElementNS(NS_W, 'w:pPr');
        const spacing = doc.createElementNS(NS_W, 'w:spacing');
        spacing.setAttribute('w:after', '100');
        spacing.setAttribute('w:line', '260');
        spacing.setAttribute('w:lineRule', 'auto');
        pPr.appendChild(spacing);
        mergedP.appendChild(pPr);

        for (let k = 0; k < sameRow.length; k++) {
          const item = sameRow[k];
          if (k > 0) {
            const prevRaw = collectText(sameRow[k - 1].blocks[0]);
            const curRaw = collectText(item.blocks[0]);
            if (prevRaw && curRaw && !/\s$/.test(prevRaw) && !/^\s/.test(curRaw)) {
              mergedP.appendChild(buildSpaceRun(doc));
            }
          }
          for (const run of item.singleLineRuns!) {
            mergedP.appendChild(run.cloneNode(true));
          }
        }
        emitted.push(mergedP);
        i = j;
        continue;
      }
    }

    // Emit all blocks of this textbox preserving original styling
    for (const blk of cur.blocks) {
      const cloned = blk.cloneNode(true) as Element;
      if (localNameOf(cloned) === 'p') {
        clampParagraphIndent(cloned);
      }
      emitted.push(cloned);
    }
    i += 1;
  }

  return emitted;
}

function paragraphNeedsFlattening(p: Element): boolean {
  return Boolean(
    findFirstDescendant(p, (el) => {
      const ln = localNameOf(el);
      return (
        ln === 'AlternateContent' ||
        ln === 'wgp' ||
        ln === 'txbx' ||
        ln === 'txbxContent' ||
        ln === 'pict'
      );
    })
  );
}

function normalizeXmlPart(xmlText: string, stats: DocxNormalizationStats): string {
  if (!NORMALIZE_TRIGGER_RE.test(xmlText)) {
    return xmlText;
  }

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (!doc || !doc.documentElement) {
    return xmlText;
  }

  // Ensure drawing namespaces exist on root element if we inject inline images
  const rootEl = doc.documentElement;
  if (!rootEl.getAttribute('xmlns:wp')) rootEl.setAttribute('xmlns:wp', NS_WP);
  if (!rootEl.getAttribute('xmlns:a')) rootEl.setAttribute('xmlns:a', NS_A);
  if (!rootEl.getAttribute('xmlns:pic')) rootEl.setAttribute('xmlns:pic', NS_PIC);
  if (!rootEl.getAttribute('xmlns:r')) rootEl.setAttribute('xmlns:r', NS_R);
  if (!rootEl.getAttribute('xmlns:mc')) rootEl.setAttribute('xmlns:mc', NS_MC);
  if (!rootEl.getAttribute('xmlns:wps')) rootEl.setAttribute('xmlns:wps', NS_WPS);
  if (!rootEl.getAttribute('xmlns:wpg')) rootEl.setAttribute('xmlns:wpg', NS_WPG);
  if (!rootEl.getAttribute('xmlns:v')) rootEl.setAttribute('xmlns:v', NS_V);

  // Pass 1: Remove tracked deletions (<w:del>) and unwrap tracked insertions (<w:ins>)
  const dels = findDescendants(rootEl, (el) => localNameOf(el) === 'del');
  for (const delEl of dels) {
    if (delEl.parentNode) {
      delEl.parentNode.removeChild(delEl);
      stats.trackedChanges += 1;
    }
  }
  const insList = findDescendants(rootEl, (el) => localNameOf(el) === 'ins');
  for (const insEl of insList) {
    const parent = insEl.parentNode;
    if (!parent) continue;
    while (insEl.firstChild) {
      parent.insertBefore(insEl.firstChild, insEl);
    }
    parent.removeChild(insEl);
    stats.trackedChanges += 1;
  }

  // Pass 2: Unwrap <w:sdt> content controls so docx-preview never drops form control text
  const sdts = findDescendants(rootEl, (el) => localNameOf(el) === 'sdt');
  for (let i = sdts.length - 1; i >= 0; i--) {
    const sdt = sdts[i];
    const parent = sdt.parentNode;
    if (!parent) continue;
    const sdtContent = childElements(sdt).find((c) => localNameOf(c) === 'sdtContent');
    if (sdtContent) {
      while (sdtContent.firstChild) {
        parent.insertBefore(sdtContent.firstChild, sdt);
      }
    }
    parent.removeChild(sdt);
  }

  // Pass 3: Flatten paragraphs containing mc:AlternateContent / wpg:wgp / wps:txbx / w:pict
  let docPrCounter = 9000;
  const nextDocPrId = () => ++docPrCounter;

  const candidateParagraphs = findDescendants(
    rootEl,
    (el) => localNameOf(el) === 'p' && paragraphNeedsFlattening(el)
  );

  for (const p of candidateParagraphs) {
    const parent = p.parentNode;
    if (!parent) continue;
    // Skip paragraphs nested inside another txbxContent that will be processed by its outer paragraph
    let anc: Node | null = parent;
    let nestedInTxbx = false;
    while (anc) {
      if (localNameOf(anc) === 'txbxContent') {
        nestedInTxbx = true;
        break;
      }
      anc = anc.parentNode;
    }
    if (nestedInTxbx) continue;

    // Preserve <w:sectPr> if the paragraph carried section properties
    const origPPr = childElements(p).find((c) => localNameOf(c) === 'pPr');
    const savedSectPr = origPPr
      ? childElements(origPPr).find((c) => localNameOf(c) === 'sectPr')
      : null;

    const seenRids = new Set<string>();
    const extractedBlocks: Element[] = [];
    const residualRuns: Element[] = [];

    for (const ch of childElements(p)) {
      const chLn = localNameOf(ch);
      if (chLn === 'pPr') continue;

      const hasUnsupported =
        chLn === 'AlternateContent' ||
        chLn === 'pict' ||
        Boolean(
          findFirstDescendant(ch, (d) => {
            const dLn = localNameOf(d);
            return (
              dLn === 'AlternateContent' ||
              dLn === 'wgp' ||
              dLn === 'txbx' ||
              dLn === 'txbxContent' ||
              dLn === 'pict'
            );
          })
        );

      if (!hasUnsupported) {
        residualRuns.push(ch);
        continue;
      }

      // If residual normal runs came BEFORE this complex block, flush them as a paragraph first
      if (residualRuns.length > 0) {
        const resP = doc.createElementNS(NS_W, 'w:p');
        if (origPPr) {
          const clonedPPr = origPPr.cloneNode(true) as Element;
          const sp = childElements(clonedPPr).find((c) => localNameOf(c) === 'sectPr');
          if (sp) clonedPPr.removeChild(sp);
          resP.appendChild(clonedPPr);
          clampParagraphIndent(resP);
        }
        for (const r of residualRuns) resP.appendChild(r.cloneNode(true));
        if (
          collectText(resP).trim().length > 0 ||
          Boolean(findFirstDescendant(resP, (d) => localNameOf(d) === 'blip'))
        ) {
          extractedBlocks.push(resP);
        }
        residualRuns.length = 0;
      }

      // Check if this run also carries normal text alongside the complex drawing
      if (chLn === 'r') {
        const directTexts = childElements(ch).filter((c) => localNameOf(c) === 't');
        const directTextStr = directTexts.map((t) => t.textContent || '').join('');
        if (directTextStr.trim().length > 0) {
          const textP = doc.createElementNS(NS_W, 'w:p');
          const cleanR = doc.createElementNS(NS_W, 'w:r');
          const rPr = childElements(ch).find((c) => localNameOf(c) === 'rPr');
          if (rPr) cleanR.appendChild(rPr.cloneNode(true));
          for (const dt of directTexts) cleanR.appendChild(dt.cloneNode(true));
          textP.appendChild(cleanR);
          extractedBlocks.push(textP);
        }
      }

      const items = extractVisualItemsFromContainer(ch, seenRids, stats);
      const emitted = emitOrderedVisualBlocks(doc, items, nextDocPrId);
      extractedBlocks.push(...emitted);
    }

    if (residualRuns.length > 0) {
      const resP = doc.createElementNS(NS_W, 'w:p');
      if (origPPr) {
        const clonedPPr = origPPr.cloneNode(true) as Element;
        const sp = childElements(clonedPPr).find((c) => localNameOf(c) === 'sectPr');
        if (sp) clonedPPr.removeChild(sp);
        resP.appendChild(clonedPPr);
        clampParagraphIndent(resP);
      }
      for (const r of residualRuns) resP.appendChild(r.cloneNode(true));
      if (
        collectText(resP).trim().length > 0 ||
        Boolean(findFirstDescendant(resP, (d) => localNameOf(d) === 'blip'))
      ) {
        extractedBlocks.push(resP);
      }
    }

    if (savedSectPr) {
      const sectP = doc.createElementNS(NS_W, 'w:p');
      const sectPPr = doc.createElementNS(NS_W, 'w:pPr');
      sectPPr.appendChild(savedSectPr.cloneNode(true));
      sectP.appendChild(sectPPr);
      extractedBlocks.push(sectP);
    }

    // OOXML invariant: table cells (<w:tc>) MUST contain at least one <w:p>
    if (localNameOf(parent) === 'tc' && !extractedBlocks.some((b) => localNameOf(b) === 'p')) {
      extractedBlocks.push(doc.createElementNS(NS_W, 'w:p'));
    }

    if (extractedBlocks.length > 0) {
      for (const blk of extractedBlocks) {
        parent.insertBefore(blk, p);
      }
      parent.removeChild(p);
    }
  }

  return new XMLSerializer().serializeToString(doc);
}

/**
 * Normalizes complex Word (.docx) OOXML constructs that client-side `docx-preview` drops:
 * - <mc:AlternateContent> (Choice vs Fallback deduplication)
 * - <wpg:wgp> DrawingML grouped shapes & <wps:txbx><w:txbxContent> text boxes
 * - Embedded images inside groups (<pic:pic><a:blip>) or VML (<w:pict><v:imagedata>)
 * - Horizontal shape dividers (<wps:wsp> accent lines)
 * - Tracked changes (<w:ins> unwrapped, <w:del> hidden) & <w:sdt> content controls
 */
export async function normalizeDocxForPreview(rawBuffer: Buffer): Promise<DocxNormalizationResult> {
  const stats: DocxNormalizationStats = {
    alternateContents: 0,
    textBoxes: 0,
    groupImages: 0,
    vmlElements: 0,
    trackedChanges: 0,
  };

  if (
    rawBuffer.length < 4 ||
    rawBuffer[0] !== 0x50 ||
    rawBuffer[1] !== 0x4b ||
    rawBuffer[2] !== 0x03 ||
    rawBuffer[3] !== 0x04
  ) {
    return { buffer: rawBuffer, normalized: false, stats };
  }

  const zip = await JSZip.loadAsync(rawBuffer);
  const xmlTargets = Object.keys(zip.files).filter(
    (name) =>
      name === 'word/document.xml' ||
      /^word\/(?:header|footer)\d*\.xml$/i.test(name) ||
      name === 'word/footnotes.xml' ||
      name === 'word/endnotes.xml'
  );

  let anyModified = false;
  for (const partName of xmlTargets) {
    const file = zip.file(partName);
    if (!file) continue;
    const xmlText = await file.async('string');
    if (!NORMALIZE_TRIGGER_RE.test(xmlText)) continue;
    const rewritten = normalizeXmlPart(xmlText, stats);
    if (rewritten !== xmlText) {
      zip.file(partName, rewritten);
      anyModified = true;
    }
  }

  if (!anyModified) {
    return { buffer: rawBuffer, normalized: false, stats };
  }

  const outBuf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return { buffer: outBuf, normalized: true, stats };
}

export interface CleanDocxExtraction {
  text: string;
  uniqueMediaEntries: Array<{ entry: string; sizeBytes: number; sha256: string }>;
  hadComplexContainers: boolean;
}

/**
 * Cleanly extracts deduplicated text (including headers, footers, DrawingML/VML text boxes
 * in visual reading order without mc:Fallback double-counting) AND SHA-256 deduplicated
 * embedded media entries for Vision OCR on scanned-inside-DOCX files.
 */
export async function extractCleanDocxTextAndImages(
  docxPath: string
): Promise<CleanDocxExtraction> {
  const rawBuffer = await fs.readFile(docxPath);
  const normalizedRes = await normalizeDocxForPreview(rawBuffer);
  const zip = await JSZip.loadAsync(normalizedRes.buffer);

  const extractPartLines = async (partName: string): Promise<string[]> => {
    const file = zip.file(partName);
    if (!file) return [];
    const xmlText = await file.async('string');
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (!doc || !doc.documentElement) return [];
    const paragraphs = findDescendants(doc.documentElement, (el) => localNameOf(el) === 'p');
    const lines: string[] = [];
    for (const p of paragraphs) {
      const t = collectText(p)
        .replace(/[ \t]+/g, ' ')
        .trim();
      if (t) lines.push(t);
    }
    return lines;
  };

  const partsOrder = [
    ...Object.keys(zip.files)
      .filter((n) => /^word\/header\d*\.xml$/i.test(n))
      .sort(),
    'word/document.xml',
    ...Object.keys(zip.files)
      .filter((n) => /^word\/footer\d*\.xml$/i.test(n))
      .sort(),
  ];

  const allLines: string[] = [];
  for (const part of partsOrder) {
    const partLines = await extractPartLines(part);
    if (partLines.length > 0) {
      allLines.push(...partLines);
    }
  }

  // Deduplicate embedded media files by SHA-256 (eliminating mc:Choice / mc:Fallback image duplicates!)
  const seenHashes = new Set<string>();
  const uniqueMediaEntries: Array<{ entry: string; sizeBytes: number; sha256: string }> = [];
  const mediaNames = Object.keys(zip.files)
    .filter(
      (entry) =>
        /^word\/media\/[^/]+\.(png|jpe?g|webp|bmp|tiff?)$/i.test(entry) &&
        !entry.includes('..') &&
        !entry.startsWith('/')
    )
    .sort();

  for (const entry of mediaNames) {
    const f = zip.file(entry);
    if (!f) continue;
    const buf = await f.async('nodebuffer');
    if (buf.length < 2048) continue; // skip tiny 1px spacers / icons
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    if (seenHashes.has(sha256)) continue;
    seenHashes.add(sha256);
    uniqueMediaEntries.push({ entry, sizeBytes: buf.length, sha256 });
  }

  // Prefer largest images first (full-page scanned documents before small headers/seals)
  uniqueMediaEntries.sort((a, b) => b.sizeBytes - a.sizeBytes);

  return {
    text: allLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    uniqueMediaEntries,
    hadComplexContainers: normalizedRes.normalized,
  };
}

// Keep TypeScript helper referenced cleanly
void fullNameOf;

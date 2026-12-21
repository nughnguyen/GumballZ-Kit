import {
  PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, StandardFonts,
  clip, degrees, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb,
} from 'pdf-lib';
import Papa from 'papaparse';
import { text, number, pick, flag, files, pretty, bytes } from './common.js';

const PDF_MIME = 'application/pdf';
const PAPER_SIZES = {
  Letter: [612, 792],
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
};
const LANDSCAPE_PAPERS = {
  'Letter Landscape': [792, 612],
  'A4 Landscape': [841.89, 595.28],
  'A3 Landscape': [1190.55, 841.89],
};

const stem = (name = 'document.pdf') => name.replace(/\.[^.]+$/, '');

function parsePageRange(input, total) {
  const val = String(input || '').trim();
  if (!val) return Array.from({ length: total }, (_, i) => i);
  const out = [];
  for (const token of val.split(/[\s,;]+/)) {
    const m = /^(\d+)(?:[-–](\d+))?$/.exec(token);
    if (!m) throw new Error(`Invalid page range "${token}". Use e.g. 1, 3-5.`);
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (a < 1 || a > total || b < 1 || b > total) throw new Error(`Page range "${token}" is outside 1–${total}.`);
    const step = a <= b ? 1 : -1;
    for (let p = a; p !== b + step; p += step) out.push(p - 1);
  }
  return [...new Set(out)];
}

async function loadPdfDoc(fl) {
  if (!fl?.length) throw new Error('Choose a local PDF file first.');
  return PDFDocument.load(await fl[0].arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
}

function getSourceBoxAndRotation(srcPage) {
  const box = srcPage.getCropBox?.() || srcPage.getMediaBox();
  const rot = (((srcPage.getRotation?.()?.angle || 0) % 360) + 360) % 360;
  const visW = rot === 90 || rot === 270 ? box.height : box.width;
  const visH = rot === 90 || rot === 270 ? box.width : box.height;
  return { box, rot, visW, visH };
}

async function safeEmbedPageNormalized(outDoc, srcPage) {
  const hasContents = Boolean(srcPage.node.get(PDFName.of('Contents')));
  const { box, rot, visW, visH } = getSourceBoxAndRotation(srcPage);
  if (!hasContents) {
    return { embedded: null, box, rot, visW, visH };
  }
  const embedded = await outDoc.embedPage(srcPage, {
    left: box.x,
    bottom: box.y,
    right: box.x + box.width,
    top: box.y + box.height,
  }, [1, 0, 0, 1, -box.x, -box.y]);
  return { embedded, box, rot, visW, visH };
}

function drawNormalizedPage(targetPage, info, destX, destY, destW, destH, extraCCWDeg = 0) {
  if (!info.embedded) return;
  const { box, rot } = info;
  const totalCCW = (((extraCCWDeg - rot) % 360) + 360) % 360;
  const swapped = totalCCW === 90 || totalCCW === 270;
  const rawDrawW = swapped ? destH : destW;
  const rawDrawH = swapped ? destW : destH;
  let x = destX;
  let y = destY;
  if (totalCCW === 90) { x = destX + destW; y = destY; }
  else if (totalCCW === 180) { x = destX + destW; y = destY + destH; }
  else if (totalCCW === 270) { x = destX; y = destY + destH; }
  targetPage.drawPage(info.embedded, {
    x,
    y,
    width: rawDrawW,
    height: rawDrawH,
    ...(totalCCW ? { rotate: degrees(totalCCW) } : {}),
  });
  void box;
}

function visualRectToPageBox(box, rot, vx, vy, vw, vh) {
  if (rot === 90) {
    return { x: box.x + (box.width - vy - vh), y: box.y + vx, width: vh, height: vw };
  }
  if (rot === 180) {
    return { x: box.x + (box.width - vx - vw), y: box.y + (box.height - vy - vh), width: vw, height: vh };
  }
  if (rot === 270) {
    return { x: box.x + vy, y: box.y + (box.height - vx - vw), width: vh, height: vw };
  }
  return { x: box.x + vx, y: box.y + vy, width: vw, height: vh };
}

function walkPdfDicts(pdfDoc, visitor) {
  const visited = new Set();
  const visit = (node) => {
    if (!node) return;
    if (node instanceof PDFRef) {
      if (visited.has(node)) return;
      visited.add(node);
      const resolved = pdfDoc.context.lookup(node);
      if (resolved) visit(resolved);
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    if (node instanceof PDFDict) {
      visitor(node);
      for (const [, val] of node.entries()) visit(val);
    } else if (node instanceof PDFArray) {
      for (let i = 0; i < node.size(); i++) visit(node.get(i));
    }
  };
  visit(pdfDoc.catalog);
  for (const page of pdfDoc.getPages()) visit(page.node);
  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    visited.add(ref);
    visit(obj);
  }
}

function isJavaScriptActionDict(dict, context) {
  if (!(dict instanceof PDFDict)) return false;
  if (dict.has(PDFName.of('JS')) || dict.has(PDFName.of('JavaScript'))) return true;
  const s = context.lookup(dict.get(PDFName.of('S')));
  return s instanceof PDFName && s.asString() === '/JavaScript';
}

async function extractPdfPagesText(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  let pdfjs;
  if (typeof window !== 'undefined') {
    const [mod, workerMod] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    pdfjs = mod;
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  } else {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  const task = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    useWorkerFetch: false,
    useWasm: false,
    isEvalSupported: false,
  });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const str = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
      pages.push(str);
    }
    return pages;
  } finally {
    await (doc.destroy ? doc.destroy() : task.destroy?.());
  }
}

// ============================================================================
// 1. PDF Poster & Tile Splitter
// ============================================================================
const pdfPosterSplitter = {
  fields: [
    files('files', 'Choose a PDF file', '.pdf,application/pdf'),
    number('cols', 'Columns (tiles wide)', 2, 1, 6, 1),
    number('rows', 'Rows (tiles tall)', 2, 1, 6, 1),
    pick('paper', 'Output tile sheet size', ['Letter', 'A4', 'A3', 'Match source page size']),
    number('overlapMm', 'Glue / alignment overlap (mm)', 10, 0, 50, 1),
    flag('cropMarks', 'Draw corner cut & registration marks + tile labels', true),
    text('pages', 'Pages to tile (blank = all)', ''),
  ],
  action: 'Split into Poster Tiles',
  async run({ files: fl, cols, rows, paper, overlapMm, cropMarks, pages }) {
    const srcDoc = await loadPdfDoc(fl);
    const indices = parsePageRange(pages, srcDoc.getPageCount());
    const outDoc = await PDFDocument.create();
    const font = await outDoc.embedFont(StandardFonts.Helvetica);

    const overlapPt = Math.max(0, Number(overlapMm) || 0) * (72 / 25.4);
    const marginPt = cropMarks ? 20 : 0;
    const cCount = Math.max(1, Math.min(6, Math.round(Number(cols) || 2)));
    const rCount = Math.max(1, Math.min(6, Math.round(Number(rows) || 2)));

    let assembledInfo = null;
    for (const idx of indices) {
      const srcPage = srcDoc.getPage(idx);
      const info = await safeEmbedPageNormalized(outDoc, srcPage);
      const srcW = info.visW;
      const srcH = info.visH;

      let [tileW, tileH] = paper === 'Match source page size' ? [srcW, srcH] : PAPER_SIZES[paper] || PAPER_SIZES.Letter;
      // Match tile orientation to source orientation when sensible
      if (paper !== 'Match source page size' && ((srcW > srcH && tileW < tileH) || (srcH > srcW && tileH < tileW))) {
        [tileW, tileH] = [tileH, tileW];
      }

      const printW = Math.max(18, tileW - marginPt * 2);
      const printH = Math.max(18, tileH - marginPt * 2);
      const minStep = Math.min(36, Math.min(printW, printH) * 0.25);
      if (overlapPt > 0 && (printW - overlapPt < minStep || printH - overlapPt < minStep)) {
        const maxAllowedMm = Math.max(0, Math.floor(((Math.min(printW, printH) - minStep) * 25.4) / 72));
        throw new Error(`Overlap (${overlapMm} mm) exceeds printable tile area; maximum overlap for this sheet size is ${maxAllowedMm} mm.`);
      }
      const stepX = printW - overlapPt;
      const stepY = printH - overlapPt;
      const totalPosterW = stepX * (cCount - 1) + printW;
      const totalPosterH = stepY * (rCount - 1) + printH;
      const scale = Math.min(totalPosterW / srcW, totalPosterH / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const offsetX = (totalPosterW - drawW) / 2;
      const offsetY = (totalPosterH - drawH) / 2;

      if (!assembledInfo) {
        assembledInfo = {
          tileGrid: `${cCount} × ${rCount}`,
          sheetSizePt: `${Math.round(tileW)} × ${Math.round(tileH)}`,
          assembledWidthMm: Math.round((totalPosterW * 25.4) / 72),
          assembledHeightMm: Math.round((totalPosterH * 25.4) / 72),
          overlapMm: Number(overlapMm) || 0,
        };
      }

      for (let r = 0; r < rCount; r++) {
        for (let c = 0; c < cCount; c++) {
          const tile = outDoc.addPage([tileW, tileH]);
          const tileOriginX = c * stepX;
          const tileOriginY = (rCount - 1 - r) * stepY;

          tile.pushOperators(
            pushGraphicsState(),
            rectangle(marginPt, marginPt, printW, printH),
            clip(),
            endPath(),
          );
          drawNormalizedPage(tile, info, marginPt + offsetX - tileOriginX, marginPt + offsetY - tileOriginY, drawW, drawH, 0);
          tile.pushOperators(popGraphicsState());

          if (cropMarks) {
            const markColor = rgb(0.35, 0.35, 0.35);
            const len = 10;
            const corners = [
              [marginPt, marginPt, -1, -1],
              [marginPt + printW, marginPt, 1, -1],
              [marginPt, marginPt + printH, -1, 1],
              [marginPt + printW, marginPt + printH, 1, 1],
            ];
            for (const [cx, cy, dx, dy] of corners) {
              tile.drawLine({ start: { x: cx, y: cy }, end: { x: cx + dx * len, y: cy }, thickness: 0.6, color: markColor });
              tile.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy + dy * len }, thickness: 0.6, color: markColor });
            }
            tile.drawText(`Page ${idx + 1} · Row ${r + 1}/${rCount}, Col ${c + 1}/${cCount}`, {
              x: marginPt,
              y: 6,
              size: 7.5,
              font,
              color: markColor,
            });
          }
        }
      }
    }

    const pdfBytes = await outDoc.save();
    return [{
      name: `${stem(fl[0].name)}-poster-${cCount}x${rCount}.pdf`,
      blob: new Blob([pdfBytes], { type: PDF_MIME }),
      text: pretty({
        sourcePages: indices.length,
        outputTiles: outDoc.getPageCount(),
        ...assembledInfo,
        outputSize: bytes(pdfBytes.length),
      }),
    }];
  },
};

// ============================================================================
// 2. 8-Page Pocket Zine & 16-Page Mini-Zine Imposer
// ============================================================================
const pdfZineImposer = {
  fields: [
    files('files', 'Choose an 8-page (or 16-page) PDF', '.pdf,application/pdf'),
    pick('layout', 'Zine Layout', [
      '8-Page Pocket Zine (1 sheet single-sided)',
      '16-Page Mini-Zine (1 sheet double-sided)',
    ]),
    pick('paper', 'Sheet Size', ['Letter Landscape', 'A4 Landscape', 'A3 Landscape']),
    flag('foldGuides', 'Draw fold & center-slit cut guides', true),
  ],
  action: 'Impose Zine Sheet',
  async run({ files: fl, layout, paper, foldGuides }) {
    const srcDoc = await loadPdfDoc(fl);
    const outDoc = await PDFDocument.create();
    const font = await outDoc.embedFont(StandardFonts.Helvetica);
    const [sheetW, sheetH] = LANDSCAPE_PAPERS[paper] || LANDSCAPE_PAPERS['Letter Landscape'];
    const cellW = sheetW / 4;
    const cellH = sheetH / 2;
    const pad = 6;

    const srcCount = srcDoc.getPageCount();
    const embeddedCache = new Map();
    const getEmbedded = async (pageIdx) => {
      if (pageIdx >= srcCount) return null;
      if (!embeddedCache.has(pageIdx)) {
        embeddedCache.set(pageIdx, await safeEmbedPageNormalized(outDoc, srcDoc.getPage(pageIdx)));
      }
      return embeddedCache.get(pageIdx);
    };

    async function drawSlot(sheet, pageIdx, col, row, rotate180) {
      const info = await getEmbedded(pageIdx);
      if (!info || !info.embedded) return;
      const availW = cellW - pad * 2;
      const availH = cellH - pad * 2;
      const scale = Math.min(availW / info.visW, availH / info.visH);
      const w = info.visW * scale;
      const h = info.visH * scale;
      const cx = col * cellW + cellW / 2;
      const cy = row * cellH + cellH / 2;
      drawNormalizedPage(sheet, info, cx - w / 2, cy - h / 2, w, h, rotate180 ? 180 : 0);
    }

    function drawGuides(sheet, isSingle8) {
      if (!foldGuides) return;
      const guide = rgb(0.6, 0.6, 0.6);
      // Vertical fold lines
      for (let c = 1; c <= 3; c++) {
        sheet.drawLine({ start: { x: c * cellW, y: 0 }, end: { x: c * cellW, y: sheetH }, thickness: 0.4, color: guide, dashArray: [3, 3] });
      }
      // Horizontal fold line
      sheet.drawLine({ start: { x: 0, y: cellH }, end: { x: sheetW, y: cellH }, thickness: 0.4, color: guide, dashArray: [3, 3] });
      if (isSingle8) {
        // Highlight the center cut slit across middle two panels (cols 1..2)
        sheet.drawLine({ start: { x: cellW, y: cellH }, end: { x: cellW * 3, y: cellH }, thickness: 1.1, color: rgb(0.85, 0.2, 0.2) });
        sheet.drawText('CUT SLIT', { x: sheetW / 2 - 18, y: cellH + 3, size: 7, font, color: rgb(0.85, 0.2, 0.2) });
      }
    }

    const is16 = layout.startsWith('16-Page');
    const sigSize = is16 ? 16 : 8;
    const signatures = Math.max(1, Math.ceil(srcCount / sigSize));

    for (let s = 0; s < signatures; s++) {
      const base = s * sigSize;
      if (!is16) {
        // Canonical 8-page single-sheet zine:
        // Top row (row 1, 180°): [p7, p6, p5, p4] -> 0-based [6, 5, 4, 3]
        // Bottom row (row 0, 0°): [p8, p1, p2, p3] -> 0-based [7, 0, 1, 2]
        const sheet = outDoc.addPage([sheetW, sheetH]);
        const top = [6, 5, 4, 3];
        const bot = [7, 0, 1, 2];
        for (let c = 0; c < 4; c++) {
          await drawSlot(sheet, base + top[c], c, 1, true);
          await drawSlot(sheet, base + bot[c], c, 0, false);
        }
        drawGuides(sheet, true);
      } else {
        // 16-page double-sided signature (front + back)
        const front = outDoc.addPage([sheetW, sheetH]);
        const fTop = [4, 11, 8, 7];
        const fBot = [3, 12, 15, 0];
        for (let c = 0; c < 4; c++) {
          await drawSlot(front, base + fTop[c], c, 1, true);
          await drawSlot(front, base + fBot[c], c, 0, false);
        }
        drawGuides(front, false);

        const back = outDoc.addPage([sheetW, sheetH]);
        const bTop = [6, 9, 10, 5];
        const bBot = [1, 14, 13, 2];
        for (let c = 0; c < 4; c++) {
          await drawSlot(back, base + bTop[c], c, 1, true);
          await drawSlot(back, base + bBot[c], c, 0, false);
        }
        drawGuides(back, false);
      }
    }

    const pdfBytes = await outDoc.save();
    return [{
      name: `${stem(fl[0].name)}-zine.pdf`,
      blob: new Blob([pdfBytes], { type: PDF_MIME }),
      text: pretty({
        layout,
        sourcePages: srcCount,
        paddedToPages: signatures * sigSize,
        outputSheets: outDoc.getPageCount(),
        paper,
        foldingNote: is16
          ? 'Print double-sided (flip on short edge), fold in half 3 times, and trim folded edges.'
          : 'Print single-sided, fold lengthwise, cut the red center slit between panels 2 & 3, and collapse into an 8-page pocket zine.',
      }),
    }];
  },
};

// ============================================================================
// 3. Split PDF Pages in Halves (2-Up Spread Cutter)
// ============================================================================
const pdfSplitHalves = {
  fields: [
    files('files', 'Choose a PDF with 2-up spreads', '.pdf,application/pdf'),
    pick('direction', 'Split Direction', ['Vertical (Left / Right pages)', 'Horizontal (Top / Bottom pages)']),
    pick('order', 'Reading Order', ['Left -> Right / Top -> Bottom (LTR)', 'Right -> Left / Bottom -> Top (RTL / Manga)']),
    number('splitPercent', 'Split line position (%)', 50, 20, 80, 1),
    number('gutterOverlapPt', 'Center gutter overlap (pt)', 0, 0, 36, 1),
    flag('skipPortrait', 'Keep single portrait pages unsplit (for vertical mode)', false),
  ],
  action: 'Split Pages in Halves',
  async run({ files: fl, direction, order, splitPercent, gutterOverlapPt, skipPortrait }) {
    const srcDoc = await loadPdfDoc(fl);
    const outDoc = await PDFDocument.create();
    const isVert = direction.startsWith('Vertical');
    const isRtl = order.startsWith('Right');
    const ratio = Math.max(0.2, Math.min(0.8, (Number(splitPercent) || 50) / 100));
    const overlap = Math.max(0, Number(gutterOverlapPt) || 0);

    let splitCount = 0;
    let keptCount = 0;
    const total = srcDoc.getPageCount();

    for (let i = 0; i < total; i++) {
      const srcPage = srcDoc.getPage(i);
      const { box: mb, rot, visW, visH } = getSourceBoxAndRotation(srcPage);
      if (skipPortrait && isVert && visH > visW) {
        const [copy] = await outDoc.copyPages(srcDoc, [i]);
        outDoc.addPage(copy);
        keptCount++;
        continue;
      }

      const [copyA, copyB] = await outDoc.copyPages(srcDoc, [i, i]);
      if (isVert) {
        const splitX = visW * ratio;
        const leftW = Math.min(visW, splitX + overlap);
        const rightX = Math.max(0, splitX - overlap);
        const rightW = visW - rightX;

        const leftBox = visualRectToPageBox(mb, rot, 0, 0, leftW, visH);
        const rightBox = visualRectToPageBox(mb, rot, rightX, 0, rightW, visH);

        const firstPage = copyA;
        const secondPage = copyB;
        const firstBox = isRtl ? rightBox : leftBox;
        const secondBox = isRtl ? leftBox : rightBox;

        firstPage.setMediaBox(firstBox.x, firstBox.y, firstBox.width, firstBox.height);
        firstPage.setCropBox(firstBox.x, firstBox.y, firstBox.width, firstBox.height);
        secondPage.setMediaBox(secondBox.x, secondBox.y, secondBox.width, secondBox.height);
        secondPage.setCropBox(secondBox.x, secondBox.y, secondBox.width, secondBox.height);

        outDoc.addPage(firstPage);
        outDoc.addPage(secondPage);
      } else {
        const splitY = visH * (1 - ratio);
        const topY = Math.max(0, splitY - overlap);
        const topH = visH - topY;
        const botH = Math.min(visH, splitY + overlap);

        const topBox = visualRectToPageBox(mb, rot, 0, topY, visW, topH);
        const botBox = visualRectToPageBox(mb, rot, 0, 0, visW, botH);

        const firstPage = copyA;
        const secondPage = copyB;
        const firstBox = isRtl ? botBox : topBox;
        const secondBox = isRtl ? topBox : botBox;

        firstPage.setMediaBox(firstBox.x, firstBox.y, firstBox.width, firstBox.height);
        firstPage.setCropBox(firstBox.x, firstBox.y, firstBox.width, firstBox.height);
        secondPage.setMediaBox(secondBox.x, secondBox.y, secondBox.width, secondBox.height);
        secondPage.setCropBox(secondBox.x, secondBox.y, secondBox.width, secondBox.height);

        outDoc.addPage(firstPage);
        outDoc.addPage(secondPage);
      }
      splitCount++;
    }

    const pdfBytes = await outDoc.save();
    return [{
      name: `${stem(fl[0].name)}-split-halves.pdf`,
      blob: new Blob([pdfBytes], { type: PDF_MIME }),
      text: pretty({
        sourcePages: total,
        spreadsSplit: splitCount,
        pagesKeptUnsplit: keptCount,
        outputPages: outDoc.getPageCount(),
        direction,
        order,
        outputSize: bytes(pdfBytes.length),
      }),
    }];
  },
};

// ============================================================================
// 4. PDF Security Sanitizer (Strip JS, Actions, Links & Embedded Files)
// ============================================================================
const pdfSanitizer = {
  fields: [
    files('files', 'Choose a PDF to sanitize', '.pdf,application/pdf'),
    flag('stripJavaScript', 'Strip JavaScript (/JS, /JavaScript)', true),
    flag('stripActions', 'Strip OpenAction, AA, Launch & SubmitForm actions', true),
    flag('stripLinks', 'Strip external /URI link annotations', true),
    flag('stripEmbeddedFiles', 'Strip embedded files & file attachments', true),
    flag('stripMetadata', 'Strip document metadata & XMP streams', true),
  ],
  action: 'Sanitize PDF',
  async run({ files: fl, stripJavaScript, stripActions, stripLinks, stripEmbeddedFiles, stripMetadata }) {
    const pdfDoc = await loadPdfDoc(fl);
    const counts = {
      javascriptRemoved: 0,
      actionsRemoved: 0,
      linksRemoved: 0,
      embeddedFilesRemoved: 0,
      metadataCleared: false,
    };

    const catalog = pdfDoc.catalog;
    const namesDict = catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
    if (namesDict) {
      if (stripJavaScript && namesDict.has(PDFName.of('JavaScript'))) {
        namesDict.delete(PDFName.of('JavaScript'));
        counts.javascriptRemoved++;
      }
      if (stripEmbeddedFiles && namesDict.has(PDFName.of('EmbeddedFiles'))) {
        namesDict.delete(PDFName.of('EmbeddedFiles'));
        counts.embeddedFilesRemoved++;
      }
    }

    if (stripActions) {
      if (catalog.has(PDFName.of('OpenAction'))) { catalog.delete(PDFName.of('OpenAction')); counts.actionsRemoved++; }
      if (catalog.has(PDFName.of('AA'))) { catalog.delete(PDFName.of('AA')); counts.actionsRemoved++; }
    }

    // Recursively walk every direct (inline) and indirect PDFDict in the document
    walkPdfDicts(pdfDoc, (obj) => {
      if (stripJavaScript) {
        const actionRefOrDict = obj.get(PDFName.of('A'));
        const actionDict = actionRefOrDict ? pdfDoc.context.lookup(actionRefOrDict) : null;
        if (actionDict instanceof PDFDict && isJavaScriptActionDict(actionDict, pdfDoc.context)) {
          obj.delete(PDFName.of('A'));
          actionDict.delete(PDFName.of('JS'));
          actionDict.delete(PDFName.of('JavaScript'));
          actionDict.delete(PDFName.of('S'));
          counts.javascriptRemoved++;
        }
        const openAct = obj.get(PDFName.of('OpenAction'));
        const openActDict = openAct ? pdfDoc.context.lookup(openAct) : null;
        if (openActDict instanceof PDFDict && isJavaScriptActionDict(openActDict, pdfDoc.context)) {
          obj.delete(PDFName.of('OpenAction'));
          openActDict.delete(PDFName.of('JS'));
          openActDict.delete(PDFName.of('JavaScript'));
          openActDict.delete(PDFName.of('S'));
          counts.javascriptRemoved++;
        }
        let removedJsHere = false;
        if (obj.has(PDFName.of('JS'))) { obj.delete(PDFName.of('JS')); removedJsHere = true; }
        if (obj.has(PDFName.of('JavaScript'))) { obj.delete(PDFName.of('JavaScript')); removedJsHere = true; }
        const s = pdfDoc.context.lookup(obj.get(PDFName.of('S')));
        if (s instanceof PDFName && s.asString() === '/JavaScript') {
          obj.delete(PDFName.of('S'));
          removedJsHere = true;
        }
        if (removedJsHere) counts.javascriptRemoved++;
      }
      if (stripActions) {
        if (obj.has(PDFName.of('AA'))) { obj.delete(PDFName.of('AA')); counts.actionsRemoved++; }
        const s = pdfDoc.context.lookup(obj.get(PDFName.of('S')));
        if (s instanceof PDFName && ['/Launch', '/SubmitForm', '/ImportData', '/GoToR', '/ResetForm'].includes(s.asString())) {
          obj.delete(PDFName.of('S'));
          obj.delete(PDFName.of('F'));
          counts.actionsRemoved++;
        }
      }
      if (stripLinks && obj.has(PDFName.of('URI'))) {
        obj.delete(PDFName.of('URI'));
        counts.linksRemoved++;
      }
    });

    // Filter page annotations for Links / FileAttachments / RichMedia
    for (const page of pdfDoc.getPages()) {
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (!annots) continue;
      for (let i = annots.size() - 1; i >= 0; i--) {
        const annot = annots.lookupMaybe(i, PDFDict);
        if (!annot) continue;
        const subtype = annot.get(PDFName.of('Subtype'));
        const st = subtype instanceof PDFName ? subtype.asString() : '';
        if (stripLinks && st === '/Link') {
          annots.remove(i);
          counts.linksRemoved++;
        } else if (stripEmbeddedFiles && (st === '/FileAttachment' || st === '/RichMedia' || st === '/Sound' || st === '/Movie')) {
          annots.remove(i);
          counts.embeddedFilesRemoved++;
        }
      }
    }

    if (stripMetadata) {
      const infoRef = pdfDoc.context.trailerInfo.Info;
      const infoDict = infoRef ? pdfDoc.context.lookup(infoRef) : null;
      if (infoDict instanceof PDFDict) {
        for (const [k] of [...infoDict.entries()]) infoDict.delete(k);
      }
      delete pdfDoc.context.trailerInfo.Info;
      if (catalog.has(PDFName.of('Metadata'))) catalog.delete(PDFName.of('Metadata'));
      counts.metadataCleared = true;
    }

    const pdfBytes = await pdfDoc.save();
    const totalStripped = counts.javascriptRemoved + counts.actionsRemoved + counts.linksRemoved + counts.embeddedFilesRemoved;
    return [{
      name: `${stem(fl[0].name)}-sanitized.pdf`,
      blob: new Blob([pdfBytes], { type: PDF_MIME }),
      text: pretty({
        file: fl[0].name,
        pages: pdfDoc.getPageCount(),
        totalActiveObjectsRemoved: totalStripped,
        ...counts,
        outputSize: bytes(pdfBytes.length),
      }),
    }];
  },
};

// ============================================================================
// 5. PDF Preflight & Accessibility (PDF/UA) Checker
// ============================================================================
const pdfPreflightAccessibility = {
  fields: [
    files('files', 'Choose a PDF to audit', '.pdf,application/pdf'),
    flag('applyQuickFixes', 'Apply quick accessibility fixes (Title, Language, DisplayDocTitle) and export patched PDF', false),
    text('fixTitle', 'Document Title (for quick-fix export)', ''),
    text('fixLang', 'Document Language BCP-47 tag (for quick-fix export)', 'en-US'),
  ],
  action: 'Run Preflight Audit',
  async run({ files: fl, applyQuickFixes, fixTitle, fixLang }) {
    const pdfDoc = await loadPdfDoc(fl);
    const catalog = pdfDoc.catalog;

    if (applyQuickFixes) {
      if (fixTitle?.trim()) pdfDoc.setTitle(fixTitle.trim());
      if (fixLang?.trim()) catalog.set(PDFName.of('Lang'), PDFString.of(fixLang.trim()));
      let vp = catalog.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
      if (!vp) {
        vp = pdfDoc.context.obj({});
        catalog.set(PDFName.of('ViewerPreferences'), vp);
      }
      vp.set(PDFName.of('DisplayDocTitle'), PDFBool.True);
    }

    const title = pdfDoc.getTitle() || '';
    const langObj = pdfDoc.context.lookup(catalog.get(PDFName.of('Lang')));
    const lang = (langObj instanceof PDFString || langObj instanceof PDFHexString) ? langObj.decodeText() : '';
    const markInfo = catalog.lookupMaybe(PDFName.of('MarkInfo'), PDFDict);
    const isTagged = Boolean(markInfo?.get(PDFName.of('Marked')) === PDFBool.True);
    const hasStructTree = catalog.has(PDFName.of('StructTreeRoot'));
    const hasOutlines = catalog.has(PDFName.of('Outlines'));
    const vp = catalog.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
    const displayDocTitle = Boolean(vp?.get(PDFName.of('DisplayDocTitle')) === PDFBool.True);

    // Inspect page boxes & fonts
    const pageSizes = new Set();
    let trimBoxCount = 0;
    let bleedBoxCount = 0;
    for (const p of pdfDoc.getPages()) {
      const { visW, visH } = getSourceBoxAndRotation(p);
      pageSizes.add(`${Math.round(visW)}×${Math.round(visH)}`);
      if (p.node.has(PDFName.of('TrimBox'))) trimBoxCount++;
      if (p.node.has(PDFName.of('BleedBox'))) bleedBoxCount++;
    }

    let totalFonts = 0;
    let embeddedFonts = 0;
    let unembeddedFonts = [];
    let hasJavaScript = false;
    walkPdfDicts(pdfDoc, (obj) => {
      if (isJavaScriptActionDict(obj, pdfDoc.context)) hasJavaScript = true;
      const type = obj.get(PDFName.of('Type'));
      if (type instanceof PDFName && type.asString() === '/Font') {
        totalFonts++;
        const baseFont = obj.get(PDFName.of('BaseFont'));
        const fontName = baseFont instanceof PDFName ? baseFont.asString().slice(1) : 'Unnamed';
        const fd = obj.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
        const isEmbedded = Boolean(fd && (fd.has(PDFName.of('FontFile')) || fd.has(PDFName.of('FontFile2')) || fd.has(PDFName.of('FontFile3'))));
        if (isEmbedded) embeddedFonts++;
        else if (unembeddedFonts.length < 20) unembeddedFonts.push(fontName);
      }
    });

    const checks = [
      { id: 'title', label: 'Document Title present', status: title ? 'pass' : 'fail', detail: title || 'Missing PDF Title metadata.' },
      { id: 'displayDocTitle', label: 'ViewerPreferences /DisplayDocTitle', status: displayDocTitle ? 'pass' : 'warn', detail: displayDocTitle ? 'Enabled' : 'Screen readers may show filename instead of title.' },
      { id: 'lang', label: 'Document Language (/Lang)', status: lang ? 'pass' : 'fail', detail: lang || 'Missing BCP-47 language tag (e.g. en-US).' },
      { id: 'tagged', label: 'Tagged PDF (/MarkInfo /Marked + /StructTreeRoot)', status: isTagged && hasStructTree ? 'pass' : 'fail', detail: isTagged && hasStructTree ? 'Structure tree detected' : 'Untagged PDF (requires structure tags for PDF/UA).' },
      { id: 'bookmarks', label: 'Document Outline / Bookmarks', status: hasOutlines ? 'pass' : (pdfDoc.getPageCount() > 3 ? 'warn' : 'pass'), detail: hasOutlines ? 'Bookmarks present' : 'No outline bookmarks.' },
      { id: 'fonts', label: 'Embedded Fonts (Print Preflight)', status: unembeddedFonts.length === 0 ? 'pass' : 'warn', detail: `${embeddedFonts}/${totalFonts} embedded` + (unembeddedFonts.length ? ` (unembedded: ${unembeddedFonts.slice(0, 5).join(', ')})` : '') },
      { id: 'pageBoxes', label: 'Page Size Consistency & Print Boxes', status: pageSizes.size === 1 ? 'pass' : 'warn', detail: `${pageSizes.size} unique size(s); TrimBox on ${trimBoxCount}/${pdfDoc.getPageCount()}, BleedBox on ${bleedBoxCount}/${pdfDoc.getPageCount()} pages.` },
      { id: 'security', label: 'Active JavaScript Check', status: hasJavaScript ? 'warn' : 'pass', detail: hasJavaScript ? 'Contains active JavaScript — consider PDF Security Sanitizer.' : 'No JavaScript detected.' },
    ];

    const weights = { pass: 1, warn: 0.5, fail: 0 };
    const score = Math.round((checks.reduce((s, c) => s + weights[c.status], 0) / checks.length) * 100);
    const report = pretty({
      file: fl[0].name,
      pageCount: pdfDoc.getPageCount(),
      accessibilityAndPreflightScore: score,
      summary: {
        pass: checks.filter((c) => c.status === 'pass').length,
        warn: checks.filter((c) => c.status === 'warn').length,
        fail: checks.filter((c) => c.status === 'fail').length,
      },
      checks,
    });

    if (applyQuickFixes) {
      const pdfBytes = await pdfDoc.save();
      return [{
        name: `${stem(fl[0].name)}-accessible.pdf`,
        blob: new Blob([pdfBytes], { type: PDF_MIME }),
        text: report,
      }];
    }
    return report;
  },
};

// ============================================================================
// 6. Multi-PDF Full-Text Search & Indexer
// ============================================================================
const pdfMultiSearch = {
  fields: [
    files('files', 'Choose one or more PDF files to search', '.pdf,application/pdf', true),
    text('query', 'Search phrase or Regular Expression', 'invoice'),
    flag('regex', 'Treat query as Regular Expression', false),
    flag('caseSensitive', 'Case-sensitive match', false),
    pick('exportFormat', 'Output Format', ['Search Report (JSON)', 'CSV Download']),
  ],
  action: 'Search PDFs',
  async run({ files: fl, query, regex, caseSensitive, exportFormat }) {
    if (!fl?.length) throw new Error('Choose one or more local PDF files to search.');
    const q = String(query || '').trim();
    if (!q) throw new Error('Enter a search phrase or regular expression.');

    let pattern;
    try {
      const flags = caseSensitive ? 'g' : 'gi';
      pattern = regex ? new RegExp(q, flags) : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    } catch (e) {
      throw new Error(`Invalid regular expression: ${e.message}`);
    }

    const matches = [];
    const byFile = [];
    let totalPagesScanned = 0;

    for (const file of fl) {
      const pages = await extractPdfPagesText(file);
      totalPagesScanned += pages.length;
      let fileMatches = 0;
      pages.forEach((pageText, idx) => {
        pattern.lastIndex = 0;
        let m;
        while ((m = pattern.exec(pageText)) !== null) {
          if (m[0].length === 0) { pattern.lastIndex++; continue; }
          fileMatches++;
          const start = Math.max(0, m.index - 55);
          const end = Math.min(pageText.length, m.index + m[0].length + 55);
          const snippet = (start > 0 ? '…' : '') + pageText.slice(start, end) + (end < pageText.length ? '…' : '');
          matches.push({ file: file.name, page: idx + 1, match: m[0], snippet });
        }
      });
      byFile.push({ file: file.name, pages: pages.length, matches: fileMatches });
    }

    const totalMatches = byFile.reduce((s, f) => s + f.matches, 0);
    if (exportFormat === 'CSV Download') {
      const csv = Papa.unparse(matches);
      return [{
        name: 'pdf-search-results.csv',
        blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        text: `Searched ${fl.length} PDF(s) (${totalPagesScanned} pages) · Found ${totalMatches} matches (exported ${matches.length} rows).`,
      }];
    }

    return pretty({
      query: q,
      regex,
      caseSensitive,
      filesSearched: fl.length,
      totalPagesScanned,
      totalMatches: byFile.reduce((s, f) => s + f.matches, 0),
      byFile,
      matches: matches.slice(0, 100),
    });
  },
};

export const pdfPrintGroup3 = {
  'pdf-poster-splitter': pdfPosterSplitter,
  'pdf-zine-imposer': pdfZineImposer,
  'pdf-split-halves': pdfSplitHalves,
  'pdf-sanitizer': pdfSanitizer,
  'pdf-preflight-accessibility': pdfPreflightAccessibility,
  'pdf-multi-search': pdfMultiSearch,
};

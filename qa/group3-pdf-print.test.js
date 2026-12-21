import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import { pdfPrintGroup3 } from '../src/engines/pdf-print-group3.js';

const GROUP3_SLUGS = [
  'pdf-poster-splitter', 'pdf-zine-imposer', 'pdf-split-halves',
  'pdf-sanitizer', 'pdf-preflight-accessibility', 'pdf-multi-search',
];

function defaults(engine) {
  return Object.fromEntries(engine.fields.map((f) => [f.name, f.default]));
}

async function makePdf(pagesSpec, name = 'sample.pdf') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const spec of pagesSpec) {
    const p = doc.addPage([spec.w || 612, spec.h || 792]);
    if (spec.text) p.drawText(spec.text, { x: 40, y: (spec.h || 792) - 80, size: 18, font });
  }
  return new File([await doc.save()], name, { type: 'application/pdf' });
}

test('all 6 Group 3 PDF tools are in catalog with required local file fields excluded from WebMCP', () => {
  for (const slug of GROUP3_SLUGS) {
    assert.ok(toolsBySlug[slug], `Missing catalog entry: ${slug}`);
    const eng = pdfPrintGroup3[slug];
    assert.ok(eng, `Missing engine: ${slug}`);
    const reg = engineRegistration(toolsBySlug[slug], eng.fields);
    assert.equal('files' in reg.definition.inputSchema.properties, false);
    const f = eng.fields.find((x) => x.type === 'file');
    assert.equal(f.required, true);
  }
});

test('pdf-poster-splitter tiles 1 page into a 2x3 poster grid with crop marks', async () => {
  const eng = pdfPrintGroup3['pdf-poster-splitter'];
  const file = await makePdf([{ w: 612, h: 792, text: 'BIG POSTER' }], 'poster.pdf');
  const out = await eng.run({ ...defaults(eng), files: [file], cols: 2, rows: 3, paper: 'A4', overlapMm: 10, cropMarks: true });
  const meta = JSON.parse(out[0].text);
  assert.equal(meta.outputTiles, 6);
  const tiled = await PDFDocument.load(await out[0].blob.arrayBuffer());
  assert.equal(tiled.getPageCount(), 6);
});

test('pdf-zine-imposer creates 8-page single-sheet and 16-page double-sided zine layouts', async () => {
  const eng = pdfPrintGroup3['pdf-zine-imposer'];
  const eight = await makePdf(Array.from({ length: 8 }, (_, i) => ({ w: 300, h: 420, text: `Page ${i + 1}` })), 'zine8.pdf');
  const out8 = await eng.run({ ...defaults(eng), files: [eight], layout: '8-Page Pocket Zine (1 sheet single-sided)', paper: 'Letter Landscape', foldGuides: true });
  const doc8 = await PDFDocument.load(await out8[0].blob.arrayBuffer());
  assert.equal(doc8.getPageCount(), 1);
  assert.equal(Math.round(doc8.getPage(0).getSize().width), 792);

  const twelve = await makePdf(Array.from({ length: 12 }, (_, i) => ({ w: 300, h: 420, text: `Page ${i + 1}` })), 'zine12.pdf');
  const out16 = await eng.run({ ...defaults(eng), files: [twelve], layout: '16-Page Mini-Zine (1 sheet double-sided)', paper: 'A4 Landscape', foldGuides: true });
  const doc16 = await PDFDocument.load(await out16[0].blob.arrayBuffer());
  assert.equal(doc16.getPageCount(), 2);
  assert.equal(JSON.parse(out16[0].text).paddedToPages, 16);
});

test('pdf-split-halves splits wide spreads into halves and respects skipPortrait', async () => {
  const eng = pdfPrintGroup3['pdf-split-halves'];
  const mixed = await makePdf([
    { w: 612, h: 792, text: 'Cover' },
    { w: 1200, h: 792, text: 'Spread 2-3' },
  ], 'book.pdf');
  const out = await eng.run({ ...defaults(eng), files: [mixed], skipPortrait: true, splitPercent: 50, gutterOverlapPt: 0 });
  const meta = JSON.parse(out[0].text);
  assert.equal(meta.pagesKeptUnsplit, 1);
  assert.equal(meta.spreadsSplit, 1);
  assert.equal(meta.outputPages, 3);
  const splitDoc = await PDFDocument.load(await out[0].blob.arrayBuffer());
  assert.equal(Math.round(splitDoc.getPage(1).getMediaBox().width), 600);
  assert.equal(Math.round(splitDoc.getPage(2).getMediaBox().width), 600);
});

test('pdf-sanitizer strips JavaScript, OpenAction, URI Link annotations and metadata', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('Secret Draft');
  doc.setAuthor('Alice');
  const page = doc.addPage([400, 400]);

  const jsAction = doc.context.obj({ S: PDFName.of('JavaScript'), JS: PDFString.of('app.alert("xss")') });
  const jsRef = doc.context.register(jsAction);
  doc.catalog.set(PDFName.of('OpenAction'), jsRef);

  const linkAnnot = doc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Link'),
    Rect: [10, 10, 100, 40],
    A: doc.context.obj({ S: PDFName.of('URI'), URI: PDFString.of('https://evil.example') }),
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(linkAnnot)]));

  const dirty = new File([await doc.save()], 'dirty.pdf', { type: 'application/pdf' });
  const eng = pdfPrintGroup3['pdf-sanitizer'];
  const out = await eng.run({ ...defaults(eng), files: [dirty] });
  const rep = JSON.parse(out[0].text);
  assert.ok(rep.javascriptRemoved >= 1);
  assert.ok(rep.actionsRemoved >= 1);
  assert.ok(rep.linksRemoved >= 1);
  assert.equal(rep.metadataCleared, true);

  const cleanDoc = await PDFDocument.load(await out[0].blob.arrayBuffer());
  assert.equal(cleanDoc.catalog.has(PDFName.of('OpenAction')), false);
  assert.equal(cleanDoc.getTitle() || '', '');
  assert.equal(cleanDoc.getAuthor() || '', '');
});

test('pdf-preflight-accessibility audits PDF and applies quick accessibility fixes', async () => {
  const file = await makePdf([{ w: 612, h: 792, text: 'Quarterly Financial Report' }], 'report.pdf');
  const eng = pdfPrintGroup3['pdf-preflight-accessibility'];
  const before = JSON.parse(await eng.run({ ...defaults(eng), files: [file], applyQuickFixes: false }));
  assert.equal(before.checks.find((c) => c.id === 'title').status, 'fail');
  assert.equal(before.checks.find((c) => c.id === 'lang').status, 'fail');

  const fixed = await eng.run({
    ...defaults(eng),
    files: [file],
    applyQuickFixes: true,
    fixTitle: 'Quarterly Financial Report',
    fixLang: 'en-US',
  });
  const patchedFile = new File([await fixed[0].blob.arrayBuffer()], 'patched.pdf', { type: 'application/pdf' });
  const after = JSON.parse(await eng.run({ ...defaults(eng), files: [patchedFile], applyQuickFixes: false }));
  assert.equal(after.checks.find((c) => c.id === 'title').status, 'pass');
  assert.equal(after.checks.find((c) => c.id === 'lang').status, 'pass');
  assert.equal(after.checks.find((c) => c.id === 'displayDocTitle').status, 'pass');
  assert.ok(after.accessibilityAndPreflightScore > before.accessibilityAndPreflightScore);
});

test('pdf-multi-search searches text across multiple PDFs and exports CSV', async () => {
  const pdf1 = await makePdf([
    { text: 'Cover Sheet for Q1' },
    { text: 'Invoice 1042 total amount 500 USD' },
  ], 'q1.pdf');
  const pdf2 = await makePdf([
    { text: 'Invoice 2099 due next week' },
  ], 'q2.pdf');

  const eng = pdfPrintGroup3['pdf-multi-search'];
  const rep = JSON.parse(await eng.run({ ...defaults(eng), files: [pdf1, pdf2], query: 'Invoice\\s+\\d+', regex: true, caseSensitive: false, exportFormat: 'Search Report (JSON)' }));
  assert.equal(rep.filesSearched, 2);
  assert.equal(rep.totalPagesScanned, 3);
  assert.equal(rep.totalMatches, 2);
  assert.equal(rep.matches[0].file, 'q1.pdf');
  assert.equal(rep.matches[0].page, 2);
  assert.equal(rep.matches[1].file, 'q2.pdf');
  assert.equal(rep.matches[1].page, 1);

  const csvOut = await eng.run({ ...defaults(eng), files: [pdf1, pdf2], query: 'invoice', regex: false, caseSensitive: false, exportFormat: 'CSV Download' });
  assert.match(await csvOut[0].blob.text(), /q1\.pdf,2,Invoice/);
});

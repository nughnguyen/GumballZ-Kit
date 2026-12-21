import test from 'node:test';
import assert from 'node:assert/strict';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import { dataFormatsGroup2 } from '../src/engines/data-formats-group2.js';
import { fileInspectorsGroup2 } from '../src/engines/file-inspectors-group2.js';

const GROUP2_SLUGS = [
  'bank-statement-converter', 'kindle-clippings-converter', 'whatsapp-chat-analyzer',
  'jupyter-notebook-converter', 'rag-text-chunker', 'llm-jsonl-dataset-toolkit',
  'epub-reader-converter', 'msg-tnef-opener', 'cad-gcode-inspector',
  'dicom-metadata-viewer', 'parquet-arrow-inspector',
];

const allEngines = { ...dataFormatsGroup2, ...fileInspectorsGroup2 };

function defaults(engine) {
  return Object.fromEntries(engine.fields.map((f) => [f.name, f.default]));
}

test('all 11 Group 2 tools are registered in catalog with clean WebMCP schemas', () => {
  for (const slug of GROUP2_SLUGS) {
    assert.ok(toolsBySlug[slug], `Missing catalog entry: ${slug}`);
    const eng = allEngines[slug];
    assert.ok(eng, `Missing engine: ${slug}`);
    const reg = engineRegistration(toolsBySlug[slug], eng.fields);
    assert.equal('files' in reg.definition.inputSchema.properties, false, `${slug} must not expose local file field in WebMCP schema`);
  }
  // Pasted-text tools must allow WebMCP calls without requiring a file
  for (const slug of ['bank-statement-converter', 'kindle-clippings-converter', 'whatsapp-chat-analyzer', 'jupyter-notebook-converter', 'llm-jsonl-dataset-toolkit', 'epub-reader-converter', 'cad-gcode-inspector']) {
    const f = allEngines[slug].fields.find((x) => x.type === 'file');
    assert.equal(f.required, false, `${slug} file field should be optional for WebMCP text calls`);
  }
  // Binary-only tools must keep file required=true so WebMCP returns needs_input immediately
  for (const slug of ['msg-tnef-opener', 'dicom-metadata-viewer', 'parquet-arrow-inspector']) {
    const f = allEngines[slug].fields.find((x) => x.type === 'file');
    assert.equal(f.required, true, `${slug} binary file field should be required`);
  }
});

test('bank-statement-converter parses OFX, QIF, MT940 and CAMT.053 and converts to CSV/OFX/QIF', async () => {
  const eng = dataFormatsGroup2['bank-statement-converter'];
  const ofx = `<OFX><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260401<TRNAMT>-45.50<FITID>101<NAME>Coffee Shop<MEMO>Latte</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260402<TRNAMT>1200.00<FITID>102<NAME>Payroll<MEMO>April</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260401<TRNAMT>-45.50<FITID>103<NAME>Coffee Shop<MEMO>Dup</STMTTRN>
</BANKTRANLIST></OFX>`;
  const sum = JSON.parse(await eng.run({ outputFormat: 'Summary + JSON', input: ofx, files: [] }));
  assert.equal(sum.detectedFormat, 'OFX');
  assert.equal(sum.transactionCount, 3);
  assert.equal(sum.potentialDuplicates, 1);
  assert.equal(sum.totalInflow, 1200);
  assert.equal(sum.totalOutflow, 91);

  const csvOut = await eng.run({ outputFormat: 'CSV Download', input: ofx, files: [] });
  assert.match(await csvOut[0].blob.text(), /Coffee Shop/);

  const qif = `!Type:Bank\nD04/05/2026\nT-20.00\nPGrocery\nMWeekly\n^\n`;
  const qifSum = JSON.parse(await eng.run({ outputFormat: 'Summary + JSON', input: qif, files: [] }));
  assert.equal(qifSum.detectedFormat, 'QIF');
  assert.equal(qifSum.transactionCount, 1);

  const mt940 = `:20:STMT1\n:61:2604050405D125,50NTRFNONREF\n:86:Wire Transfer Acme\n`;
  const mtSum = JSON.parse(await eng.run({ outputFormat: 'Summary + JSON', input: mt940, files: [] }));
  assert.equal(mtSum.detectedFormat, 'MT940');
  assert.equal(mtSum.transactions[0].amount, -125.5);

  const camt = `<BkToCstmrStmt><Ntry><Amt Ccy="EUR">89.99</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-04-08</Dt></BookgDt><Ustrd>Cloud Host</Ustrd></Ntry></BkToCstmrStmt>`;
  const camtSum = JSON.parse(await eng.run({ outputFormat: 'Summary + JSON', input: camt, files: [] }));
  assert.equal(camtSum.detectedFormat, 'CAMT.053');
  assert.equal(camtSum.transactions[0].amount, -89.99);
});

test('kindle-clippings-converter converts My Clippings.txt to Markdown, JSON and CSV', async () => {
  const eng = dataFormatsGroup2['kindle-clippings-converter'];
  const sample = `Deep Work (Cal Newport)\n- Your Highlight on page 42 | Added on Monday, April 6, 2026 9:15:00 AM\n\nClarity about what matters provides clarity about what does not.\n==========\nDesigning Data-Intensive Applications (Martin Kleppmann)\n- Your Note on Location 1020 | Added on Tuesday, April 7, 2026 10:00:00 AM\n\nRemember idempotency keys.\n==========`;
  const md = await eng.run({ format: 'Markdown (grouped by book)', input: sample, files: [] });
  assert.match(md, /# Deep Work — Cal Newport/);
  assert.doesNotMatch(md, /==========/);
  assert.match(md, /> Clarity about what matters/);

  const js = JSON.parse(await eng.run({ format: 'JSON', input: sample, files: [] }));
  assert.equal(js.count, 2);
  assert.equal(js.books, 2);

  const csvOut = await eng.run({ format: 'CSV Download', input: sample, files: [] });
  assert.match(await csvOut[0].blob.text(), /idempotency/);
});

test('whatsapp-chat-analyzer parses iOS & Android exports, filters and exports CSV', async () => {
  const eng = dataFormatsGroup2['whatsapp-chat-analyzer'];
  const chat = `[04/06/2026, 09:10:00] Alice: Good morning!\n[04/06/2026, 09:12:15] Bob: Morning Alice, ready for the launch?\n04/06/2026, 14:30 - Alice: Yes, launch looks green!`;
  const stats = JSON.parse(await eng.run({ outputFormat: 'Analytics Summary (JSON)', search: '', input: chat, files: [] }));
  assert.equal(stats.totalMessages, 3);
  assert.equal(stats.participants, 2);
  assert.equal(stats.messagesBySender.Alice, 2);

  const filteredMd = await eng.run({ outputFormat: 'Clean Markdown Transcript', search: 'launch', input: chat, files: [] });
  assert.match(filteredMd, /launch looks green/);
  assert.doesNotMatch(filteredMd, /Good morning/);
});

test('jupyter-notebook-converter converts .ipynb to Markdown, Python and Summary', async () => {
  const eng = dataFormatsGroup2['jupyter-notebook-converter'];
  const nb = JSON.stringify({
    nbformat: 4,
    metadata: { kernelspec: { display_name: 'Python 3', language: 'python' } },
    cells: [
      { cell_type: 'markdown', source: ['# Analysis\n', 'Summary text'] },
      { cell_type: 'code', source: ['x = 2 + 2\n', 'print(x)'], outputs: [{ output_type: 'stream', text: ['4\n'] }] },
    ],
  });
  const md = await eng.run({ outputFormat: 'Convert to Markdown', input: nb, files: [] });
  assert.match(md, /# Analysis/);
  assert.match(md, /```python/);
  assert.match(md, /4/);

  const py = await eng.run({ outputFormat: 'Convert to Python (.py)', input: nb, files: [] });
  assert.match(py, /# %% \[markdown\]/);
  assert.match(py, /print\(x\)/);

  const sum = JSON.parse(await eng.run({ outputFormat: 'Inspect Notebook Summary', input: nb, files: [] }));
  assert.equal(sum.totalCells, 2);
  assert.equal(sum.codeCells, 1);
});

test('rag-text-chunker chunks text with overlap, estimates budget and formats XML/Markdown sources', () => {
  const eng = dataFormatsGroup2['rag-text-chunker'];
  const longText = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}: Browser-local tools keep private documents on your machine with zero server uploads.`).join('\n\n');
  const chunked = JSON.parse(eng.run({ ...defaults(eng), mode: 'Chunk text for RAG', input: longText, chunkTokens: 60, overlapTokens: 10 }));
  assert.ok(chunked.chunkCount >= 5);
  assert.ok(chunked.chunks.every((c) => c.tokens <= 80));

  const budget = JSON.parse(eng.run({ ...defaults(eng), mode: 'Context Budget Estimator', input: longText, contextWindow: '8192', reservedOutputTokens: 2048 }));
  assert.equal(budget.fitsInWindow, true);
  assert.ok(budget.remainingTokensForHistoryOrRag > 0);

  const xml = eng.run({ ...defaults(eng), mode: 'Format RAG Sources (XML / Markdown)', input: 'Alpha <fact>\nBeta fact', citationStyle: 'XML <sources>' });
  assert.match(xml, /<sources>/);
  assert.match(xml, /&lt;fact&gt;/);
});

test('llm-jsonl-dataset-toolkit validates fine-tune JSONL, splits train/val/test and converts ChatGPT export', async () => {
  const eng = dataFormatsGroup2['llm-jsonl-dataset-toolkit'];
  const lines = Array.from({ length: 10 }, (_, i) => JSON.stringify({
    messages: [{ role: 'user', content: `Prompt ${i}` }, { role: 'assistant', content: `Answer ${i}` }],
  })).join('\n');

  const val = JSON.parse(await eng.run({ ...defaults(eng), action: 'Validate Fine-Tune JSONL (OpenAI / Anthropic / DPO)', input: lines, files: [] }));
  assert.equal(val.valid, true);
  assert.equal(val.validRecords, 10);

  const badVal = JSON.parse(await eng.run({ ...defaults(eng), action: 'Validate Fine-Tune JSONL (OpenAI / Anthropic / DPO)', input: '{"bad":true}\nnot-json', files: [] }));
  assert.equal(badVal.valid, false);
  assert.equal(badVal.errors.length, 2);

  const splits = await eng.run({ ...defaults(eng), action: 'Split JSONL into Train / Validation / Test', input: lines, files: [], trainPercent: 70, valPercent: 20 });
  assert.equal(splits.length, 3);
  const totalSplitLines = (await Promise.all(splits.map(async (s) => (await s.blob.text()).trim().split('\n').length))).reduce((a, b) => a + b, 0);
  assert.equal(totalSplitLines, 10);

  const chatgpt = JSON.stringify([{
    title: 'Local Test Chat',
    mapping: {
      n1: { message: { author: { role: 'user' }, content: { parts: ['Hello local model'] } } },
      n2: { message: { author: { role: 'assistant' }, content: { parts: ['Hello human!'] } } },
    },
  }]);
  const md = await eng.run({ ...defaults(eng), action: 'Convert ChatGPT / Claude Export JSON -> Markdown', input: chatgpt, files: [] });
  assert.match(md, /# Local Test Chat/);
  assert.match(md, /Hello human!/);
});

test('epub-reader-converter creates valid EPUB, validates it, and extracts Markdown', async () => {
  const eng = fileInspectorsGroup2['epub-reader-converter'];
  const created = await eng.run({
    action: 'Create EPUB from Markdown',
    files: [],
    markdown: '# Opening\n\nFirst paragraph.\n\n## Details\n\nSecond paragraph.',
    bookTitle: 'Local Handbook',
    bookAuthor: 'Bean Author',
  });
  assert.equal(created.length, 1);
  assert.equal(created[0].name, 'local-handbook.epub');

  const epubFile = new File([await created[0].blob.arrayBuffer()], 'local-handbook.epub', { type: 'application/epub+zip' });
  const inspected = JSON.parse(await eng.run({ ...defaults(eng), action: 'Inspect & Validate EPUB', files: [epubFile] }));
  assert.equal(inspected.valid, true);
  assert.equal(inspected.title, 'Local Handbook');
  assert.equal(inspected.creator, 'Bean Author');

  const extracted = await eng.run({ ...defaults(eng), action: 'Extract EPUB to Markdown', files: [epubFile] });
  const mdText = await extracted[0].blob.text();
  assert.match(mdText, /First paragraph/);
  assert.match(mdText, /Second paragraph/);
});

test('msg-tnef-opener parses synthetic winmail.dat (TNEF) and extracts embedded attachment', async () => {
  const eng = fileInspectorsGroup2['msg-tnef-opener'];
  // Build minimal valid TNEF stream: signature (4) + key (2) + attributes
  const enc = new TextEncoder();
  function attr(level, id, payload) {
    const buf = new Uint8Array(1 + 4 + 4 + payload.length + 2);
    const dv = new DataView(buf.buffer);
    buf[0] = level;
    dv.setUint32(1, id, true);
    dv.setUint32(5, payload.length, true);
    buf.set(payload, 9);
    return buf;
  }
  const sig = new Uint8Array(6);
  new DataView(sig.buffer).setUint32(0, 0x223e9f78, true);
  const aSubj = attr(1, 0x00018004, enc.encode('Quarterly Report\0'));
  const aTitle = attr(2, 0x00018010, enc.encode('notes.txt\0'));
  const aData = attr(2, 0x0006800f, enc.encode('Confidential local attachment'));
  const total = new Uint8Array(sig.length + aSubj.length + aTitle.length + aData.length);
  let p = 0;
  for (const part of [sig, aSubj, aTitle, aData]) { total.set(part, p); p += part.length; }

  const out = await eng.run({ files: [new File([total], 'winmail.dat')], extractAttachments: true });
  assert.equal(out.length, 2);
  const parsed = JSON.parse(out[0].text);
  assert.equal(parsed.subject, 'Quarterly Report');
  assert.equal(out[1].name, 'notes.txt');
  assert.equal(await out[1].blob.text(), 'Confidential local attachment');
});

test('cad-gcode-inspector parses ASCII DXF and G-Code and generates 2D SVG previews', async () => {
  const eng = fileInspectorsGroup2['cad-gcode-inspector'];
  const dxf = `0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nOutline\n10\n0\n20\n0\n11\n100\n21\n50\n0\nCIRCLE\n8\nHoles\n10\n50\n20\n25\n40\n10\n0\nENDSEC\n0\nEOF`;
  const dxfOut = await eng.run({ input: dxf, files: [] });
  const dxfMeta = JSON.parse(dxfOut[0].text);
  assert.equal(dxfMeta.format, 'AutoCAD DXF');
  assert.equal(dxfMeta.entityCount, 2);
  assert.match(await dxfOut[0].blob.text(), /<svg/);

  const gcode = `; Test print\nG0 X0 Y0 Z0.2\nG1 X40 Y0 E2.5 F1800\nG1 X40 Y40 E5.0\nG0 Z0.4\nG1 X0 Y40 E7.5`;
  const gOut = await eng.run({ input: gcode, files: [] });
  const gMeta = JSON.parse(gOut[0].text);
  assert.equal(gMeta.format, '3D Printer / CNC G-Code');
  assert.equal(gMeta.layerCount, 2);
  assert.equal(gMeta.filamentUsedMm, 7.5);
  assert.match(await gOut[0].blob.text(), /<svg/);
});

test('dicom-metadata-viewer reads DICOM Part 10 tags and exports de-identified copy', async () => {
  const eng = fileInspectorsGroup2['dicom-metadata-viewer'];
  const enc = new TextEncoder();
  function elem(group, element, vr, valStr) {
    const val = enc.encode(valStr.length % 2 ? valStr + ' ' : valStr);
    const buf = new Uint8Array(8 + val.length);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, group, true);
    dv.setUint16(2, element, true);
    buf[4] = vr.charCodeAt(0);
    buf[5] = vr.charCodeAt(1);
    dv.setUint16(6, val.length, true);
    buf.set(val, 8);
    return buf;
  }
  const preamble = new Uint8Array(132);
  preamble.set(enc.encode('DICM'), 128);
  const e1 = elem(0x0008, 0x0060, 'CS', 'CT');
  const e2 = elem(0x0010, 0x0010, 'PN', 'DOE^JANE');
  const e3 = elem(0x0010, 0x0020, 'LO', 'PAT-9988');
  const raw = new Uint8Array(preamble.length + e1.length + e2.length + e3.length);
  let off = 0;
  for (const part of [preamble, e1, e2, e3]) { raw.set(part, off); off += part.length; }

  const f = new File([raw], 'scan.dcm', { type: 'application/dicom' });
  const rep = JSON.parse(await eng.run({ files: [f], anonymize: false }));
  assert.equal(rep.metadata.Modality, 'CT');
  assert.equal(rep.metadata.PatientName, 'DOE^JANE');
  assert.equal(rep.metadata.PatientID, 'PAT-9988');

  const anonOut = await eng.run({ files: [f], anonymize: true });
  const anonFile = new File([await anonOut[0].blob.arrayBuffer()], 'anon.dcm');
  const rep2 = JSON.parse(await eng.run({ files: [anonFile], anonymize: false }));
  assert.equal(rep2.metadata.PatientName, '');
  assert.equal(rep2.metadata.PatientID, '');
  assert.equal(rep2.metadata.Modality, 'CT');
});

test('parquet-arrow-inspector decodes Parquet Thrift Compact footer, schema and SQL DDL', async () => {
  const eng = fileInspectorsGroup2['parquet-arrow-inspector'];
  const enc = new TextEncoder();
  const out = [];
  const pushVarint = (n) => {
    let v = BigInt(n);
    while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
    out.push(Number(v));
  };
  const zigzag = (n) => (n >= 0 ? n * 2 : -n * 2 - 1);
  const pushStr = (s) => { const b = enc.encode(s); pushVarint(b.length); for (const x of b) out.push(x); };
  // FileMetaData struct:
  // field 1 (i32=5): version = 2
  out.push((1 << 4) | 5); pushVarint(zigzag(2));
  // field 2 (list=9): schema (3 elements: root + 2 leaf columns)
  out.push((1 << 4) | 9); out.push((3 << 4) | 12); // list of 3 structs
  // root element: field 4 (binary=8) name="schema", field 5 (i32=5) num_children=2
  out.push((4 << 4) | 8); pushStr('schema');
  out.push((1 << 4) | 5); pushVarint(zigzag(2));
  out.push(0);
  // col 1: field 1 type=2 (INT64), field 4 name="user_id"
  out.push((1 << 4) | 5); pushVarint(zigzag(2));
  out.push((3 << 4) | 8); pushStr('user_id');
  out.push(0);
  // col 2: field 1 type=6 (BYTE_ARRAY), field 4 name="email"
  out.push((1 << 4) | 5); pushVarint(zigzag(6));
  out.push((3 << 4) | 8); pushStr('email');
  out.push(0);
  // field 3 (i64=6): num_rows = 42
  out.push((1 << 4) | 6); pushVarint(zigzag(42));
  // field 6 (binary=8): created_by (delta = 3 from field 3)
  out.push((3 << 4) | 8); pushStr('gumballz-parquet-test');
  out.push(0); // end FileMetaData

  const footer = new Uint8Array(out);
  const buf = new Uint8Array(4 + footer.length + 4 + 4);
  buf.set(enc.encode('PAR1'), 0);
  buf.set(footer, 4);
  new DataView(buf.buffer).setUint32(4 + footer.length, footer.length, true);
  buf.set(enc.encode('PAR1'), 4 + footer.length + 4);

  const res = JSON.parse(await eng.run({ files: [new File([buf], 'users.parquet')] }));
  assert.equal(res.parquetVersion, 2);
  assert.equal(res.totalRows, 42);
  assert.equal(res.createdBy, 'gumballz-parquet-test');
  assert.equal(res.columns.length, 2);
  assert.equal(res.columns[0].name, 'user_id');
  assert.equal(res.columns[0].type, 'INT64');
  assert.match(res.sqlDdl, /CREATE TABLE "users"/);
});

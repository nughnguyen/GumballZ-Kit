import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { PDFDocument, PDFName, PDFString, PDFHexString, StandardFonts, degrees } from 'pdf-lib';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import { devSecurityGroup1 } from '../src/engines/dev-security-group1.js';
import { devWorkbenchGroup1 } from '../src/engines/dev-workbench-group1.js';
import { dataFormatsGroup2 } from '../src/engines/data-formats-group2.js';
import { fileInspectorsGroup2 } from '../src/engines/file-inspectors-group2.js';
import { pdfPrintGroup3 } from '../src/engines/pdf-print-group3.js';
import { parseId3v2, writeId3v2, measureLoudnessLufs } from '../src/engines/media-audio-group4.js';
import {
  parseCubeLut,
  applyCubeLutToRgba,
  stegoEmbedRgba,
  decodeBlurHash,
} from '../src/engines/image-pro-group4.js';
import { detectPitchAutocorrelation } from '../src/engines/tuner-dsp.js';
import {
  buildResumePdf,
  renderVisualDiagramSvg,
  parseGpxPoints,
  analyzeGeoOrGpx,
} from '../src/engines/productivity-career-group5.js';

function defaults(engine) {
  return Object.fromEntries(engine.fields.map((f) => [f.name, f.default]));
}

// ---------------------------------------------------------------------------
// WebMCP Privacy & Conditional File Gating
// ---------------------------------------------------------------------------
test('WebMCP excludes secret fields on pgp-message-tool, bip39-mnemonic-tool, and env-config-validator', () => {
  const pgpReg = engineRegistration(toolsBySlug['pgp-message-tool'], devSecurityGroup1['pgp-message-tool'].fields);
  assert.equal('keyPem' in pgpReg.definition.inputSchema.properties, false);
  assert.equal('input' in pgpReg.definition.inputSchema.properties, true);

  const bipReg = engineRegistration(toolsBySlug['bip39-mnemonic-tool'], devSecurityGroup1['bip39-mnemonic-tool'].fields);
  assert.equal('mnemonic' in bipReg.definition.inputSchema.properties, false);
  assert.equal('passphrase' in bipReg.definition.inputSchema.properties, false);

  const envReg = engineRegistration(toolsBySlug['env-config-validator'], devWorkbenchGroup1['env-config-validator'].fields);
  assert.equal('input' in envReg.definition.inputSchema.properties, false);
  assert.equal('template' in envReg.definition.inputSchema.properties, false);
  assert.equal(envReg.privateResult, true);
});

test('paste-or-file engines declare needsFile(values) accurately', () => {
  const x509 = devSecurityGroup1['x509-cert-decoder'];
  assert.equal(x509.needsFile({ pem: '-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----', files: [] }), false);
  assert.equal(x509.needsFile({ pem: '', files: [] }), true);

  const har = devWorkbenchGroup1['har-log-analyzer'];
  assert.equal(har.needsFile({ input: '127.0.0.1 - - [01/Jan/2026:00:00:00 +0000] "GET / HTTP/1.1" 200 12', files: [] }), false);
  assert.equal(har.needsFile({ input: '', files: [] }), true);

  const epub = fileInspectorsGroup2['epub-reader-converter'];
  assert.equal(epub.needsFile({ action: 'Create EPUB from Markdown', files: [] }), false);
  assert.equal(epub.needsFile({ action: 'Inspect & Validate EPUB', files: [] }), true);
});

// ---------------------------------------------------------------------------
// Group 1 Regressions
// ---------------------------------------------------------------------------
test('x509-cert-decoder rejects trailing garbage bytes after ASN.1 DER certificate', async () => {
  const eng = devSecurityGroup1['x509-cert-decoder'];
  const b64 = Buffer.from([0x30, 0x00, 0xff]).toString('base64');
  await assert.rejects(
    () => eng.run({ pem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`, files: [] }),
    /trailing|DER|ASN\.1|certificate/i,
  );
});

test('pgp-message-tool rejects truncated OpenPGP armor packets', async () => {
  const eng = devSecurityGroup1['pgp-message-tool'];
  const b64 = Buffer.from([0xc1, 50, 0x01, 0x02]).toString('base64');
  const armor = `-----BEGIN PGP MESSAGE-----\n\n${b64}\n-----END PGP MESSAGE-----`;
  await assert.rejects(
    () => eng.run({ ...defaults(eng), action: 'Inspect OpenPGP armored block', input: armor }),
    /truncat|bounds|invalid|packet/i,
  );
});

test('encoding-recipe-workbench rejects malformed hex, Ascii85, MessagePack, CBOR, Protobuf and detects invalid UTF-8', async () => {
  const eng = devWorkbenchGroup1['encoding-recipe-workbench'];
  await assert.rejects(
    async () => eng.run({ ...defaults(eng), input: 'zzzz', recipe: 'From Hex' }),
    /hex/i,
  );
  await assert.rejects(
    async () => eng.run({ ...defaults(eng), input: 'a', recipe: 'From Base85 (Ascii85)' }),
    /ascii85|base85|tail|length/i,
  );
  await assert.rejects(
    async () => eng.run({ ...defaults(eng), input: 'uuuuu', recipe: 'From Base85 (Ascii85)' }),
    /overflow|ascii85|base85|range/i,
  );
  await assert.rejects(
    async () => eng.run({ ...defaults(eng), input: 'a56162', recipe: 'From Hex\nMessagePack Decode' }),
    /truncat|eof|bounds|messagepack/i,
  );
  await assert.rejects(
    async () => eng.run({ ...defaults(eng), input: '4501', recipe: 'From Hex\nCBOR Decode' }),
    /truncat|eof|bounds|cbor/i,
  );
  await assert.rejects(
    async () => eng.run({ ...defaults(eng), input: '0a0541', recipe: 'From Hex\nProtobuf Raw Decode' }),
    /truncat|eof|bounds|protobuf/i,
  );
  const binOut = await eng.run({ ...defaults(eng), input: 'fffe80', recipe: 'From Hex' });
  assert.match(binOut, /\[Binary 3 bytes .*Hex\]/i);
});

test('docker-run-to-compose preserves empty quoted args and handles long-form compose ports/volumes & null env', async () => {
  const eng = devWorkbenchGroup1['docker-run-to-compose'];
  const yaml = await eng.run({
    direction: 'docker run -> compose.yaml',
    input: 'docker run --name app alpine sh -c ""',
  });
  assert.match(yaml, /command:\s*\n\s*- sh\n\s*- -c\n\s*- ""/);

  const compose = `services:
  web:
    image: nginx:alpine
    ports:
      - target: 53
        published: 5353
        protocol: udp
    volumes:
      - type: bind
        source: ./html
        target: /usr/share/nginx/html
        read_only: true
    environment:
      API_KEY:
      MODE: prod
`;
  const runCmd = await eng.run({ direction: 'compose.yaml -> docker run', input: compose });
  assert.match(runCmd, /-p 5353:53\/udp/);
  assert.match(runCmd, /-v \.\/html:\/usr\/share\/nginx\/html:ro/);
  assert.match(runCmd, /-e API_KEY\b/);
  assert.match(runCmd, /-e MODE=prod/);
});

test('jq-jmespath-playground returns null for add/min/max on empty arrays', async () => {
  const eng = devWorkbenchGroup1['jq-jmespath-playground'];
  for (const query of ['add', 'min', 'max']) {
    const res = await eng.run({ mode: 'jq Pipeline', query, json: '[]' });
    assert.equal(res.trim(), 'null');
  }
});

test('env-config-validator handles quoted hashes, multiline values, and export prefix', async () => {
  const eng = devWorkbenchGroup1['env-config-validator'];
  const envInput = `export COLOR="#ff00aa" # inline comment
MULTILINE="line1
line2"
EMPTY=
`;
  const rep = JSON.parse(await eng.run({ ...defaults(eng), action: 'Validate .env (and diff vs template)', input: envInput }));
  assert.equal(rep.keyCount, 3);
  const asJson = JSON.parse(await eng.run({ ...defaults(eng), action: 'Convert .env -> JSON', input: envInput }));
  assert.equal(asJson.COLOR, '#ff00aa');
  assert.equal(asJson.MULTILINE, 'line1\nline2');
  assert.equal(asJson.EMPTY, '');
});

// ---------------------------------------------------------------------------
// Group 2 Regressions (including Critical DICOM anonymizer)
// ---------------------------------------------------------------------------
test('CRITICAL: dicom-metadata-viewer anonymizes PHI appearing inside and AFTER undefined-length sequences (SQ)', async () => {
  const eng = fileInspectorsGroup2['dicom-metadata-viewer'];
  const enc = new TextEncoder();

  function explicitElem(group, element, vr, valBytes) {
    const padded = valBytes.length % 2 ? new Uint8Array([...valBytes, 0x20]) : valBytes;
    const longVrs = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UN', 'UR', 'UT']);
    if (longVrs.has(vr)) {
      const buf = new Uint8Array(12 + padded.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, group, true);
      dv.setUint16(2, element, true);
      buf[4] = vr.charCodeAt(0);
      buf[5] = vr.charCodeAt(1);
      dv.setUint32(8, padded.length, true);
      buf.set(padded, 12);
      return buf;
    }
    const buf = new Uint8Array(8 + padded.length);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, group, true);
    dv.setUint16(2, element, true);
    buf[4] = vr.charCodeAt(0);
    buf[5] = vr.charCodeAt(1);
    dv.setUint16(6, padded.length, true);
    buf.set(padded, 8);
    return buf;
  }

  function rawTag(group, element, length) {
    const buf = new Uint8Array(8);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, group, true);
    dv.setUint16(2, element, true);
    dv.setUint32(4, length >>> 0, true);
    return buf;
  }

  function undefSq(group, element, innerParts) {
    const hdr = new Uint8Array(12);
    const dv = new DataView(hdr.buffer);
    dv.setUint16(0, group, true);
    dv.setUint16(2, element, true);
    hdr[4] = 0x53; hdr[5] = 0x51; // 'SQ'
    dv.setUint32(8, 0xffffffff, true);
    const seqEnd = rawTag(0xfffe, 0xe0dd, 0);
    const total = hdr.length + innerParts.reduce((s, p) => s + p.length, 0) + seqEnd.length;
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of [hdr, ...innerParts, seqEnd]) { out.set(p, o); o += p.length; }
    return out;
  }

  const preamble = new Uint8Array(132);
  preamble.set(enc.encode('DICM'), 128);
  const ts = explicitElem(0x0002, 0x0010, 'UI', enc.encode('1.2.840.10008.1.2.1\0'));
  const itemStart = rawTag(0xfffe, 0xe000, 0xffffffff);
  const nestedPhi = explicitElem(0x0010, 0x0010, 'PN', enc.encode('NESTED^SECRET'));
  const itemEnd = rawTag(0xfffe, 0xe00d, 0);
  const sq = undefSq(0x0008, 0x1115, [itemStart, nestedPhi, itemEnd]);
  const patName = explicitElem(0x0010, 0x0010, 'PN', enc.encode('SMITH^ALICE'));
  const patId = explicitElem(0x0010, 0x0020, 'LO', enc.encode('MRN-5551234'));
  const modality = explicitElem(0x0008, 0x0060, 'CS', enc.encode('MR'));

  const parts = [preamble, ts, modality, sq, patName, patId];
  const raw = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) { raw.set(p, off); off += p.length; }

  const f = new File([raw], 'seq-phi.dcm', { type: 'application/dicom' });
  const before = JSON.parse(await eng.run({ files: [f], anonymize: false }));
  assert.equal(before.metadata.PatientName, 'SMITH^ALICE');
  assert.equal(before.metadata.PatientID, 'MRN-5551234');

  const anonOut = await eng.run({ files: [f], anonymize: true });
  const anonBytes = new Uint8Array(await anonOut[0].blob.arrayBuffer());
  const anonStr = new TextDecoder('latin1').decode(anonBytes);
  assert.equal(anonStr.includes('SMITH^ALICE'), false, 'Top-level PatientName after SQ must be redacted');
  assert.equal(anonStr.includes('MRN-5551234'), false, 'Top-level PatientID after SQ must be redacted');
  assert.equal(anonStr.includes('NESTED^SECRET'), false, 'Nested PatientName inside SQ must be redacted');
  assert.equal(anonStr.includes('MR'), true, 'Non-PHI Modality should remain intact');

  const truncated = new File([raw.slice(0, raw.length - 5)], 'trunc.dcm');
  await assert.rejects(() => eng.run({ files: [truncated], anonymize: true }), /truncat|incomplete|bounds|anonymiz/i);
});

test('bank-statement-converter handles namespaced CAMT.053, MT940 RC/RD reversal signs, and QIF/OFX normalized dates', async () => {
  const eng = dataFormatsGroup2['bank-statement-converter'];

  const camt = `<?xml version="1.0" encoding="UTF-8"?>
<bk:Document xmlns:bk="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <bk:BkToCstmrStmt>
    <bk:Stmt>
      <bk:Ntry>
        <bk:Amt Ccy="EUR">125.50</bk:Amt>
        <bk:CdtDbtInd>DBIT</bk:CdtDbtInd>
        <bk:BookgDt><bk:Dt>2026-04-02</bk:Dt></bk:BookgDt>
        <bk:NtryDtls><bk:TxDtls><bk:RmtInf><bk:Ustrd>Cloud Hosting</bk:Ustrd></bk:RmtInf></bk:TxDtls></bk:NtryDtls>
      </bk:Ntry>
    </bk:Stmt>
  </bk:BkToCstmrStmt>
</bk:Document>`;
  const camtOut = JSON.parse(await eng.run({ ...defaults(eng), input: camt, outputFormat: 'Summary + JSON' }));
  assert.equal(camtOut.detectedFormat, 'CAMT.053');
  assert.equal(camtOut.transactionCount, 1);
  assert.equal(camtOut.transactions[0].amount, -125.5);
  assert.equal(camtOut.transactions[0].date, '2026-04-02');

  const mt940 = `:20:STMT1
:25:DE123
:61:2604050405RC50,00NTRFNONREF
:86:Reversal of Credit
:61:2604060406RD25,00NTRFNONREF
:86:Reversal of Debit
`;
  const mtOut = JSON.parse(await eng.run({ ...defaults(eng), input: mt940, outputFormat: 'Summary + JSON' }));
  assert.equal(mtOut.transactions[0].amount, -50);
  assert.equal(mtOut.transactions[1].amount, 25);

  const qif = `!Type:Bank\nD04/09/2026\nT-19.99\nPCoffee Shop\n^\n`;
  const ofxOut = await eng.run({ ...defaults(eng), input: qif, outputFormat: 'OFX Download' });
  assert.match(await ofxOut[0].blob.text(), /<DTPOSTED>20260409/);
});

test('whatsapp-chat-analyzer separates timestamped system notices from prior messages', async () => {
  const eng = dataFormatsGroup2['whatsapp-chat-analyzer'];
  const chat = `04/01/2026, 09:00 - Alice: Hello team
04/01/2026, 09:01 - Messages and calls are end-to-end encrypted.
04/01/2026, 09:02 - Bob: Hi Alice`;
  const rep = JSON.parse(await eng.run({ ...defaults(eng), input: chat }));
  assert.equal(rep.totalMessages, 2);
  assert.equal(rep.sampleMessages[0].text, 'Hello team');
  assert.equal(rep.sampleMessages[0].text.includes('encrypted'), false);
});

test('jupyter-notebook-converter renders error outputs (ename, evalue, traceback)', async () => {
  const eng = dataFormatsGroup2['jupyter-notebook-converter'];
  const nb = JSON.stringify({
    nbformat: 4,
    cells: [{
      cell_type: 'code',
      source: ['1 / 0'],
      outputs: [{
        output_type: 'error',
        ename: 'ZeroDivisionError',
        evalue: 'division by zero',
        traceback: ['\u001b[31mZeroDivisionError\u001b[0m: division by zero'],
      }],
    }],
  });
  const md = await eng.run({ ...defaults(eng), input: nb, outputFormat: 'Convert to Markdown' });
  assert.match(md, /ZeroDivisionError/);
  assert.match(md, /division by zero/);
});

test('rag-text-chunker strictly enforces chunkTokens even for oversized single paragraphs and overlap', async () => {
  const eng = dataFormatsGroup2['rag-text-chunker'];
  const longPara = Array.from({ length: 220 }, (_, i) => `tokenword${i}`).join(' ');
  const rep = JSON.parse(await eng.run({
    ...defaults(eng),
    input: longPara,
    chunkTokens: 60,
    overlapTokens: 15,
    outputFormat: 'JSON Chunks + Budget Report',
  }));
  assert.ok(rep.chunks.length >= 4);
  for (const c of rep.chunks) {
    assert.ok(c.tokens <= 60, `Expected chunk tokens <= 60, got ${c.tokens}`);
  }
});

test('llm-jsonl-dataset-toolkit validates schema before splitting, preserves line numbers, and rejects >100% split', async () => {
  const eng = dataFormatsGroup2['llm-jsonl-dataset-toolkit'];
  const mixed = [
    JSON.stringify({ messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }] }),
    JSON.stringify({ prompt: 'missing messages' }),
    JSON.stringify({ messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 123 }] }),
  ].join('\n');

  const val = JSON.parse(await eng.run({ ...defaults(eng), action: 'Validate Fine-Tune JSONL (OpenAI / Anthropic / DPO)', input: mixed }));
  assert.equal(val.validRecords, 1);
  assert.equal(val.errors.length, 2);
  assert.match(val.errors[0], /^Line 2:/);
  assert.match(val.errors[1], /^Line 3:/);

  await assert.rejects(
    () => eng.run({ ...defaults(eng), action: 'Split JSONL into Train / Validation / Test', input: mixed, trainPercent: 80, valPercent: 30 }),
    /100|percent|split/i,
  );
  await assert.rejects(
    () => eng.run({ ...defaults(eng), action: 'Split JSONL into Train / Validation / Test', input: mixed, trainPercent: 80, valPercent: 10 }),
    /invalid record/i,
  );
});

test('epub-reader-converter decodes XML entities and resolves ./ and ../ relative OPF paths', async () => {
  const eng = fileInspectorsGroup2['epub-reader-converter'];
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/sub/content.opf"/></rootfiles></container>');
  zip.file('OEBPS/sub/content.opf', `<package><metadata><dc:title>Tom &amp; Jerry</dc:title><dc:creator>A &lt;B&gt;</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="c1" href="../text/./ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`);
  zip.file('OEBPS/text/ch1.xhtml', '<html><body><h1>Hello &amp; World</h1><p>Content here.</p></body></html>');
  const buf = await zip.generateAsync({ type: 'uint8array' });
  const rep = JSON.parse(await eng.run({ ...defaults(eng), action: 'Inspect & Validate EPUB', files: [new File([buf], 'rel.epub')] }));
  assert.equal(rep.title, 'Tom & Jerry');
  assert.equal(rep.creator, 'A <B>');
  assert.equal(rep.chapterCount, 1);
  assert.ok(rep.totalWords >= 4);
});

test('msg-tnef-opener rejects truncated TNEF attribute payloads', async () => {
  const eng = fileInspectorsGroup2['msg-tnef-opener'];
  const buf = new Uint8Array(4 + 2 + 1 + 4 + 4 + 3);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 0x223e9f78, true);
  dv.setUint16(4, 1, true);
  buf[6] = 1;
  dv.setUint32(7, 0x00018004, true);
  dv.setUint32(11, 500, true);
  await assert.rejects(
    () => eng.run({ files: [new File([buf], 'trunc.dat')], extractAttachments: true }),
    /truncat|bounds|corrupt/i,
  );
});

test('cad-gcode-inspector closes DXF LWPOLYLINE with flag 70=1 and tracks G91/M83/G92 in G-Code', async () => {
  const eng = fileInspectorsGroup2['cad-gcode-inspector'];
  const dxf = `0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nBorder\n70\n1\n10\n0\n20\n0\n10\n10\n20\n0\n10\n10\n20\n10\n0\nENDSEC\n0\nEOF`;
  const dxfOut = await eng.run({ input: dxf, files: [] });
  assert.match(await dxfOut[0].blob.text(), /<polygon/);

  const gcode = `G90\nM83\nG0 X10 Y10 Z0.2\nG1 X20 Y10 E1.5\nG1 X20 Y20 E2.0\nG92 E0\nG1 X10 Y20 E1.0`;
  const gOut = await eng.run({ input: gcode, files: [] });
  const gMeta = JSON.parse(gOut[0].text);
  assert.equal(gMeta.filamentUsedMm, 4.5);
  assert.equal(gMeta.boundsMm.widthX, 10);
  assert.equal(gMeta.boundsMm.depthY, 10);
});

test('parquet-arrow-inspector decodes 64-bit row counts (> 2^31) and nested dotted schema paths', async () => {
  const eng = fileInspectorsGroup2['parquet-arrow-inspector'];
  const enc = new TextEncoder();
  const out = [];
  const pushVarint = (n) => {
    let v = BigInt(n);
    while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
    out.push(Number(v));
  };
  const zigzagBig = (n) => { const b = BigInt(n); return b >= 0n ? b * 2n : -b * 2n - 1n; };
  const pushStr = (s) => { const b = enc.encode(s); pushVarint(b.length); for (const x of b) out.push(x); };

  out.push((1 << 4) | 5); pushVarint(zigzagBig(2));
  out.push((1 << 4) | 9); out.push((4 << 4) | 12);
  out.push((4 << 4) | 8); pushStr('schema');
  out.push((1 << 4) | 5); pushVarint(zigzagBig(1));
  out.push(0);
  out.push((4 << 4) | 8); pushStr('user');
  out.push((1 << 4) | 5); pushVarint(zigzagBig(2));
  out.push(0);
  out.push((1 << 4) | 5); pushVarint(zigzagBig(2));
  out.push((3 << 4) | 8); pushStr('id');
  out.push(0);
  out.push((1 << 4) | 5); pushVarint(zigzagBig(6));
  out.push((3 << 4) | 8); pushStr('name');
  out.push((2 << 4) | 5); pushVarint(zigzagBig(0));
  out.push(0);
  out.push((1 << 4) | 6); pushVarint(zigzagBig(5000000000n));
  out.push(0);

  const footer = new Uint8Array(out);
  const buf = new Uint8Array(4 + footer.length + 4 + 4);
  buf.set(enc.encode('PAR1'), 0);
  buf.set(footer, 4);
  new DataView(buf.buffer).setUint32(4 + footer.length, footer.length, true);
  buf.set(enc.encode('PAR1'), 4 + footer.length + 4);

  const res = JSON.parse(await eng.run({ files: [new File([buf], 'big.parquet')] }));
  assert.equal(res.totalRows, 5000000000);
  assert.deepEqual(res.columns.map((c) => c.name), ['user.id', 'user.name']);
});

// ---------------------------------------------------------------------------
// Group 3 Regressions (PDF)
// ---------------------------------------------------------------------------
test('pdf-sanitizer and pdf-preflight-accessibility detect & strip INLINE JavaScript action dicts and decode PDFHexString /Lang', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 400]);
  page.drawText('Inline JS test', { x: 20, y: 350, size: 12, font });
  doc.setTitle('Has Title');
  doc.setCreationDate(new Date('2025-01-01T00:00:00Z'));
  doc.catalog.set(PDFName.of('Lang'), PDFHexString.fromText('fr-FR'));

  doc.catalog.set(
    PDFName.of('OpenAction'),
    doc.context.obj({ S: PDFName.of('JavaScript'), JS: PDFString.of('app.alert("inline")') }),
  );
  const annot = doc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Widget'),
    Rect: [10, 10, 50, 30],
    A: doc.context.obj({ S: PDFName.of('JavaScript'), JS: PDFString.of('app.alert("annot")') }),
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj([annot]));

  const dirty = new File([await doc.save()], 'inline-js.pdf', { type: 'application/pdf' });

  const pre = pdfPrintGroup3['pdf-preflight-accessibility'];
  const audit = JSON.parse(await pre.run({ ...defaults(pre), files: [dirty], applyQuickFixes: false }));
  assert.equal(audit.checks.find((c) => c.id === 'lang').status, 'pass');
  assert.equal(audit.checks.find((c) => c.id === 'lang').detail, 'fr-FR');
  assert.equal(audit.checks.find((c) => c.id === 'security').status, 'warn');

  const san = pdfPrintGroup3['pdf-sanitizer'];
  const cleaned = await san.run({ ...defaults(san), files: [dirty] });
  const rep = JSON.parse(cleaned[0].text);
  assert.ok(rep.javascriptRemoved >= 1 && rep.actionsRemoved >= 1, `Expected JS & OpenAction removed, got ${cleaned[0].text}`);

  const cleanFile = new File([await cleaned[0].blob.arrayBuffer()], 'clean.pdf', { type: 'application/pdf' });
  const auditAfter = JSON.parse(await pre.run({ ...defaults(pre), files: [cleanFile], applyQuickFixes: false }));
  assert.equal(auditAfter.checks.find((c) => c.id === 'security').status, 'pass');
});

test('pdf-poster-splitter rejects excessive overlap and pdf-split-halves handles rotated landscape spreads', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([600, 1200]);
  p.setRotation(degrees(90));
  p.drawText('Rotated Spread', { x: 40, y: 100, size: 16, font });
  const file = new File([await doc.save()], 'rot.pdf', { type: 'application/pdf' });

  const split = pdfPrintGroup3['pdf-split-halves'];
  const out = await split.run({ ...defaults(split), files: [file], skipPortrait: true, splitPercent: 50, gutterOverlapPt: 0 });
  const meta = JSON.parse(out[0].text);
  assert.equal(meta.spreadsSplit, 1);
  assert.equal(meta.outputPages, 2);

  const poster = pdfPrintGroup3['pdf-poster-splitter'];
  await assert.rejects(
    () => poster.run({ ...defaults(poster), files: [file], cols: 2, rows: 2, paper: 'A4', overlapMm: 200 }),
    /overlap/i,
  );
});

// ---------------------------------------------------------------------------
// Group 4 Regressions (Media, Audio, Image, Tuner)
// ---------------------------------------------------------------------------
test('audio-id3-tag-editor preserves existing APIC cover art and decodes UTF-16 COMM frames', () => {
  const mp3Audio = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4]);
  const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const withCover = writeId3v2(
    mp3Audio,
    { title: 'Original Café', artist: 'Artist', comment: 'Initial note — 日本語' },
    { bytes: coverBytes, mime: 'image/png' },
  );
  const updated = writeId3v2(withCover, { title: 'Updated Café', artist: 'Artist', comment: 'Updated — 日本語' }, null);
  const parsed = parseId3v2(updated);
  assert.equal(parsed.tags.title, 'Updated Café');
  assert.equal(parsed.tags.comment, 'Updated — 日本語');
  assert.equal(parsed.hasCoverArt, true);
  // Audio payload bytes after ID3 header must be identical
  assert.deepEqual(Array.from(updated.subarray(parsed.tagSize)), Array.from(mp3Audio));
});

test('audio-loudness-meter excludes 5.1 LFE channel (weight 0) per ITU-R BS.1770-4', () => {
  const sr = 48000;
  const n = sr * 1;
  const silence = new Float32Array(n);
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  const loudLfe = new Float32Array(n);
  for (let i = 0; i < n; i++) loudLfe[i] = 0.9 * Math.sin((2 * Math.PI * 1000 * i) / sr);

  const withoutLfe = measureLoudnessLufs([tone, tone, silence, silence, silence, silence], sr);
  const withLoudLfe = measureLoudnessLufs([tone, tone, silence, loudLfe, silence, silence], sr);
  assert.ok(Math.abs(withoutLfe.integratedLufs - withLoudLfe.integratedLufs) < 0.05);
});

test('image-lut-applier honors intensity=0 and DOMAIN_MIN/DOMAIN_MAX', () => {
  const cube = `TITLE "DomainTest"
LUT_3D_SIZE 2
DOMAIN_MIN 0.2 0.2 0.2
DOMAIN_MAX 0.8 0.8 0.8
0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
`;
  const lut = parseCubeLut(cube);
  assert.deepEqual(lut.domainMin, [0.2, 0.2, 0.2]);
  assert.deepEqual(lut.domainMax, [0.8, 0.8, 0.8]);

  const rgba = new Uint8ClampedArray([51, 204, 128, 255]);
  const identity = applyCubeLutToRgba(rgba, lut, 0);
  assert.deepEqual(Array.from(identity), [51, 204, 128, 255]);

  const full = applyCubeLutToRgba(rgba, lut, 1);
  assert.equal(full[0], 0);
  assert.equal(full[1], 255);
});

test('image-steganography-blurhash rejects transparent pixels in LSB region and validates BlurHash DC/AC', () => {
  const transparent = new Uint8ClampedArray(64 * 4);
  for (let i = 0; i < 64; i++) transparent[i * 4 + 3] = 128;
  assert.throws(() => stegoEmbedRgba(transparent, 'hi'), /alpha|opaque|transparent/i);
  assert.throws(() => decodeBlurHash('L~~~~~00', 8, 8), /blurhash|range|invalid/i);
});

test('tuner-dsp detects 1,200 Hz upper boundary accurately', () => {
  const sr = 48000;
  const buf = new Float32Array(4096);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.sin((2 * Math.PI * 1200 * i) / sr);
  const hz = detectPitchAutocorrelation(buf, sr);
  assert.ok(typeof hz === 'number' && Math.abs(hz - 1200) < 3, `Expected ~1200 Hz, got ${hz}`);
});

// ---------------------------------------------------------------------------
// Group 5 Regressions
// ---------------------------------------------------------------------------
test('geojson-gpx-map-suite suppresses export on overlapping privacy trim, parses self-closing <wpt/>, and keeps MultiLineString segments separate', () => {
  const selfClosingOnly = `<gpx version="1.1"><wpt lat="37.7749" lon="-122.4194"/></gpx>`;
  assert.equal(parseGpxPoints(selfClosingOnly).length, 1);

  const shortGpx = `<?xml version="1.0"?>
<gpx version="1.1">
  <trk><trkseg>
    <trkpt lat="37.7749" lon="-122.4194"><ele>10</ele></trkpt>
    <trkpt lat="37.7755" lon="-122.4194"><ele>12</ele></trkpt>
    <trkpt lat="37.7762" lon="-122.4194"><ele>15</ele></trkpt>
  </trkseg></trk>
</gpx>`;
  const trimmed = analyzeGeoOrGpx(shortGpx, 100);
  assert.equal(trimmed.summary.privacySuppressed, true);
  assert.equal(trimmed.cleanGpx, null);

  const geo = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [0.001, 0]] } },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[1, 0], [1.001, 0]] } },
    ],
  });
  const geoRes = analyzeGeoOrGpx(geo, 0);
  assert.ok(geoRes.summary.distanceKm < 0.3, `Expected ~0.22 km without cross-feature jump, got ${geoRes.summary.distanceKm}`);
});

test('resume-cover-letter-builder breaks oversized unspaced tokens and handles non-WinAnsi Unicode without throwing', async () => {
  const bytes = await buildResumePdf({
    docType: 'Resume / CV',
    template: 'Modern ATS',
    fullName: 'Renée 日本語',
    headline: 'Engineer',
    contactLine: 'renee@example.com',
    summary: 'https://example.com/' + 'a'.repeat(180),
    experience: 'Acme | Eng | 2024\n- Built ' + 'X'.repeat(160),
    skills: 'TypeScript, 日本語',
  });
  assert.ok(bytes.length > 500);
  const loaded = await PDFDocument.load(bytes);
  assert.ok(loaded.getPageCount() >= 1);
});

test('visual-diagram-builder caps Gantt ticks, reports unresolved ERD foreign keys, and handles tab-indented Mind Maps', () => {
  const gantt = renderVisualDiagramSvg('Gantt Chart', 'Long Project | 0 | 3650 | Core');
  const gridLines = (gantt.svg.match(/<line /g) || []).length;
  assert.ok(gridLines <= 18, `Expected capped Gantt grid lines, got ${gridLines}`);
  assert.equal(gantt.summary.totalSpanDays, 3650);

  const erd = renderVisualDiagramSvg('ERD (Database Schema)', 'orders: id PK, user_id FK->missing_users');
  assert.deepEqual(erd.summary.unresolvedReferences, ['orders.user_id -> missing_users']);

  const mind = renderVisualDiagramSvg('Mind Map', 'Root\n\tChild A\n\t\tLeaf 1');
  assert.equal(mind.summary.maxDepth, 2);
  assert.match(mind.svg, /Child A/);
  assert.match(mind.svg, /Leaf 1/);
});

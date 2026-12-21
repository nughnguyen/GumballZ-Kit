import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import { signPdfDigitally } from '../src/engines/pdf-digital-signer.js';
import { pdfDigitalSignatures } from '../src/engines/pdf-digital-signatures.js';
import { filesSecurity } from '../src/engines/files-security.js';
import { visual } from '../src/engines/visual.js';
import { parseEmailFile } from '../src/engines/email-parser.js';
import { decodeWavBuffer, encodeWavBuffer } from '../src/engines/media-core.js';

const fixtureVideo = fileURLToPath(new URL('./fixtures/test-pattern.mp4', import.meta.url));
const hasFfmpeg = ['ffmpeg', 'ffprobe'].every((bin) => spawnSync(bin, ['-version']).status === 0);

function defaultsFor(engine) {
  return Object.fromEntries(engine.fields.map((f) => [f.name, f.default]));
}

function hashStream(path, selector) {
  return execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', path, '-map', selector, '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'],
    { encoding: 'utf8' },
  ).trim();
}

function makeTarHeader(name, size) {
  const header = new Uint8Array(512);
  const enc = new TextEncoder();
  header.set(enc.encode(name), 0);
  header.set(enc.encode('0000644\0'), 100);
  header.set(enc.encode('0001000\0'), 108);
  header.set(enc.encode('0001000\0'), 116);
  header.set(enc.encode(size.toString(8).padStart(11, '0') + '\0'), 124);
  header.set(enc.encode(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0'), 136);
  header.fill(32, 148, 156);
  header[156] = '0'.charCodeAt(0);
  header.set(enc.encode('ustar\0'), 257);
  header.set(enc.encode('00'), 263);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  header.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return header;
}

function buildTar(entries) {
  const blocks = [];
  const enc = new TextEncoder();
  for (const [name, content] of entries) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    blocks.push(makeTarHeader(name, data.length));
    const paddedLen = Math.ceil(data.length / 512) * 512;
    const body = new Uint8Array(paddedLen);
    body.set(data);
    blocks.push(body);
  }
  blocks.push(new Uint8Array(1024));
  const total = blocks.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const b of blocks) {
    out.set(b, offset);
    offset += b.length;
  }
  return out;
}

test('all 8 new tools are registered in catalog with safe WebMCP schemas', () => {
  for (const slug of [
    'pdf-doc-signer', 'pdf-digital-signer', 'pdf-visual-redactor',
    'document-viewer', 'email-viewer', 'tar-browser',
    'audio-equalizer', 'video-track-extractor',
  ]) {
    assert.ok(toolsBySlug[slug], `Missing catalog entry for ${slug}`);
  }
  for (const [slug, engine] of [
    ['tar-browser', filesSecurity['tar-browser']],
    ['audio-equalizer', visual['audio-equalizer']],
    ['video-track-extractor', visual['video-track-extractor']],
  ]) {
    const { definition } = engineRegistration(toolsBySlug[slug], engine.fields);
    assert.equal(definition.name, slug.replaceAll('-', '_'));
    assert.equal(definition.inputSchema.additionalProperties, false);
    assert.equal('files' in definition.inputSchema.properties, false);
    assert.equal('privateKeyFile' in definition.inputSchema.properties, false);
  }
});

test('pdf-digital-signer creates verified PKCS#7 signatures and detects tampering', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText('Confidential Agreement', { x: 48, y: 760, size: 16 });
  const srcFile = new File([await doc.save()], 'agreement.pdf', { type: 'application/pdf' });

  for (const algorithm of ['ECDSA P-256 (SHA-256)', 'RSA-2048 (SHA-256)']) {
    const outputs = await signPdfDigitally(srcFile, {
      signerName: 'Grace Hopper',
      organization: 'GumballZ Local',
      algorithm,
    });
    assert.equal(outputs.length, 2, 'Should return signed PDF + exported PEM cert');
    assert.ok(outputs[0].name.endsWith('-digitally-signed.pdf'));
    assert.ok(outputs[1].name.endsWith('-signer-cert.pem'));

    const signedBytes = new Uint8Array(await outputs[0].blob.arrayBuffer());
    const signedFile = new File([signedBytes], outputs[0].name, { type: 'application/pdf' });
    const [verifyRes] = await pdfDigitalSignatures(signedFile);
    const report = JSON.parse(await verifyRes.blob.text());
    assert.equal(report.status, 'signatures-found');
    assert.equal(report.signatures[0].integrity, 'verified');
    assert.equal(report.signatures[0].coverage, 'whole-file');

    // Tamper with one byte inside the signed document header area and confirm verifier catches it.
    const tampered = signedBytes.slice();
    tampered[25] ^= 0xff;
    const [tamperRes] = await pdfDigitalSignatures(new File([tampered], 'tampered.pdf', { type: 'application/pdf' }));
    const tamperReport = JSON.parse(await tamperRes.blob.text());
    assert.notEqual(tamperReport.signatures[0]?.integrity, 'verified');
  }
});

test('tar-browser lists, previews, extracts and converts .tar.gz and .gz archives locally', async () => {
  const tarBytes = buildTar([
    ['docs/readme.txt', 'Hello from local TAR archive!'],
    ['docs/data.json', '{"local":true}'],
  ]);
  const tgzFile = new File([gzipSync(tarBytes)], 'bundle.tar.gz', { type: 'application/gzip' });

  const listing = await filesSecurity['tar-browser'].run({
    files: [tgzFile],
    action: 'List contents',
    filter: '',
  });
  assert.match(listing, /docs\/readme\.txt/);
  assert.match(listing, /docs\/data\.json/);

  const preview = await filesSecurity['tar-browser'].run({
    files: [tgzFile],
    action: 'Preview text file',
    filter: 'readme',
  });
  assert.match(preview, /Hello from local TAR archive!/);

  const [zipped] = await filesSecurity['tar-browser'].run({
    files: [tgzFile],
    action: 'Convert archive to ZIP',
    filter: '',
  });
  assert.equal(zipped.name, 'bundle.zip');
  assert.ok(zipped.blob.size > 50);

  // Standalone .gz file
  const gzFile = new File([gzipSync(new TextEncoder().encode('plain gzip body'))], 'note.txt.gz', { type: 'application/gzip' });
  const [extracted] = await filesSecurity['tar-browser'].run({
    files: [gzFile],
    action: 'Extract matching files',
    filter: '',
  });
  assert.equal(extracted.name, 'note.txt');
  assert.equal(await extracted.blob.text(), 'plain gzip body');
});

test('email-parser parses multipart .eml with UTF-8 headers, attachments, auth headers, and .mbox archives', () => {
  const eml = [
    'From: =?UTF-8?B?QWRhIExvdmVsYWNl?= <ada@example.org>',
    'To: team@example.org',
    'Subject: =?UTF-8?Q?Quarterly_Report_=E2=9C=93?=',
    'Date: Sat, 19 Dec 2026 10:00:00 +0000',
    'Authentication-Results: mx.local; spf=pass; dkim=pass; dmarc=pass',
    'Received: from mail.example.org by mx.local',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="BOUND"',
    '',
    '--BOUND',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hello=20world!',
    '--BOUND',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hello <b>HTML</b> <img src="cid:logo1"></p>',
    '--BOUND',
    'Content-Type: image/png; name="logo.png"',
    'Content-ID: <logo1>',
    'Content-Transfer-Encoding: base64',
    '',
    'iVBORw0KGgo=',
    '--BOUND',
    'Content-Type: text/csv; name="metrics.csv"',
    'Content-Disposition: attachment; filename="metrics.csv"',
    'Content-Transfer-Encoding: base64',
    '',
    btoa('k,v\na,1\n'),
    '--BOUND--',
  ].join('\r\n');

  const [parsed] = parseEmailFile(new TextEncoder().encode(eml), 'report.eml');
  assert.equal(parsed.subject, 'Quarterly Report ✓');
  assert.equal(parsed.from, 'Ada Lovelace <ada@example.org>');
  assert.equal(parsed.authFlags.spf, 'pass');
  assert.equal(parsed.authFlags.dkim, 'pass');
  assert.equal(parsed.authFlags.dmarc, 'pass');
  assert.equal(parsed.receivedHops, 1);
  assert.match(parsed.textBody, /Hello world!/);
  assert.match(parsed.htmlBody, /data:image\/png;base64,/);
  const csvAtt = parsed.attachments.find((a) => a.filename === 'metrics.csv');
  assert.ok(csvAtt);
  assert.equal(new TextDecoder().decode(csvAtt.data), 'k,v\na,1\n');

  const mbox = `From a@b Sat Dec 19 10:00:00 2026\nSubject: First\n\nBody 1\nFrom c@d Sat Dec 19 11:00:00 2026\nSubject: Second\n\nBody 2\n`;
  const list = parseEmailFile(new TextEncoder().encode(mbox), 'archive.mbox');
  assert.equal(list.length, 2);
  assert.equal(list[0].subject, 'First');
  assert.equal(list[1].subject, 'Second');
});

test('audio-equalizer attenuates 50 Hz rumble with high-pass and preserves 24-bit 96 kHz WAV', async () => {
  const rate = 96000;
  const frames = Math.round(rate * 0.4);
  const rumble = new Float32Array(frames);
  for (let i = 0; i < frames; i++) rumble[i] = 0.5 * Math.sin((2 * Math.PI * 50 * i) / rate);
  const wavBytes = encodeWavBuffer({ rate, channels: [rumble] }, '24-bit PCM');
  const wavFile = new File([wavBytes], 'rumble.wav', { type: 'audio/wav' });

  const [out] = await visual['audio-equalizer'].run({
    ...defaultsFor(visual['audio-equalizer']),
    files: [wavFile],
    preset: 'Custom',
    highPass: 300,
  });
  assert.ok(out.name.endsWith('.wav'));
  const decoded = decodeWavBuffer(await out.blob.arrayBuffer());
  assert.equal(decoded.rate, 96000);
  assert.equal(decoded.source.bitDepth, 24);
  // Measure RMS of second half (after filter transient settles): must be heavily attenuated.
  const ch = decoded.channels[0];
  let sumSq = 0;
  const half = Math.floor(ch.length / 2);
  for (let i = half; i < ch.length; i++) sumSq += ch[i] * ch[i];
  const rms = Math.sqrt(sumSq / (ch.length - half));
  assert.ok(rms < 0.05, `Expected 50 Hz rumble to be attenuated below 0.05 RMS, got ${rms}`);
});

test('video-track-extractor inspects and losslessly extracts specific tracks from multi-audio MP4', { skip: !hasFfmpeg }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gumballz-tracks-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const altAudioPath = join(dir, 'es.m4a');
  const multiPath = join(dir, 'multi.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=523:duration=1.2', '-c:a', 'aac', '-b:a', '128k', altAudioPath]);
  execFileSync('ffmpeg', [
    '-v', 'error', '-i', fixtureVideo, '-i', altAudioPath,
    '-map', '0:v:0', '-map', '0:a:0', '-map', '1:a:0',
    '-c', 'copy', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=spa',
    multiPath,
  ]);
  const multiFile = new File([await readFile(multiPath)], 'multi.mp4', { type: 'video/mp4' });

  // 1. Inspect tracks
  const [inspected] = await visual['video-track-extractor'].run({
    files: [multiFile],
    action: 'Inspect all tracks',
    trackNumber: 1,
  });
  const report = JSON.parse(await inspected.blob.text());
  assert.equal(report.videoTracks.length, 1);
  assert.equal(report.audioTracks.length, 2);

  // 2. Losslessly extract audio track #2
  const [audio2] = await visual['video-track-extractor'].run({
    files: [multiFile],
    action: 'Extract audio track (lossless)',
    trackNumber: 2,
  });
  assert.ok(audio2.name.endsWith('.m4a'));
  const a2Path = join(dir, audio2.name);
  await writeFile(a2Path, new Uint8Array(await audio2.blob.arrayBuffer()));
  assert.equal(hashStream(a2Path, '0:a:0'), hashStream(multiPath, '0:a:1'));

  // 3. Keep only audio track #2 losslessly
  const [remuxed] = await visual['video-track-extractor'].run({
    files: [multiFile],
    action: 'Keep selected audio track only (lossless remux)',
    trackNumber: 2,
  });
  const remuxPath = join(dir, remuxed.name);
  await writeFile(remuxPath, new Uint8Array(await remuxed.blob.arrayBuffer()));
  assert.equal(hashStream(remuxPath, '0:v:0'), hashStream(multiPath, '0:v:0'));
  assert.equal(hashStream(remuxPath, '0:a:0'), hashStream(multiPath, '0:a:1'));
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', remuxPath]));
  assert.equal(probe.streams.filter((s) => s.codec_type === 'audio').length, 1);
});

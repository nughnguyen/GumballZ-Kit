import { PDFDocument, PDFHexString, PDFName, StandardFonts } from 'pdf-lib';
import { strToU8, unzipSync, zipSync } from 'fflate';
import fontUrl from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import { APP_NAME } from '../src/brand.js';
import { allTools } from '../src/catalog.js';
import { communityCatalog } from '../src/community-catalog.js';
import { loadEngine } from '../src/engine-registry.js';
import { pdf } from '../src/engines/pdf.js';
import { data } from '../src/engines/data.js';
import { visual } from '../src/engines/visual.js';
import { filesSecurity } from '../src/engines/files-security.js';
import { b64 } from '../src/engines/common.js';

export const captureTools = new Set(['screen-recorder', 'webcam-recorder', 'webcam-photo', 'voice-recorder']);
const mime = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', heic: 'image/heic', tiff: 'image/tiff', csv: 'text/csv', json: 'application/json', wav: 'audio/wav', mp4: 'video/mp4' };
export const expansionSlugs = Object.values(communityCatalog).flat().map(({ slug }) => slug);
const fixture = async name => {
  const response = await fetch(new URL('./fixtures/' + name, import.meta.url));
  if (!response.ok) throw new Error('Missing fixture ' + name);
  return new File([await response.blob()], name, { type: mime[name.split('.').at(-1)] });
};
const defaults = engine => Object.fromEntries(engine.fields.map(field => [
  field.name, field.type === 'file' ? [] : field.default ?? (field.type === 'checkbox' ? false : ''),
]));
const run = (engine, values) => engine.run({ ...defaults(engine), ...values });
const assert = (assertion, detail) => { if (!assertion) throw new Error(detail); };
const asFile = ({ blob, name }) => new File([blob], name, { type: blob.type });

function beatFixture() {
  const rate = 44100, frameCount = rate * 12;
  const bytes = new Uint8Array(44 + frameCount * 2);
  const header = new DataView(bytes.buffer);
  for (const [offset, marker] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) bytes.set(strToU8(marker),offset);
  for (const [offset, value] of [[4,bytes.length-8],[16,16],[24,rate],[28,rate*2],[40,frameCount*2]]) header.setUint32(offset,value,true);
  for (const [offset, value] of [[20,1],[22,1],[32,2],[34,16]]) header.setUint16(offset,value,true);
  for (let beat = .23; beat < 11.9; beat += .5) {
    const start = Math.round(beat * rate);
    for (let offset = 0; offset < rate * .09; offset++) {
      const time = offset / rate;
      const pulse = (.91*Math.sin(2*Math.PI*95*time)+.06*Math.sin(2*Math.PI*725*time))*Math.exp(-time*46);
      header.setInt16(44 + (start + offset)*2,Math.round(pulse*32767),true);
    }
  }
  return new File([bytes],'click-120bpm.wav',{type:'audio/wav'});
}

async function documentPhotoFixture() {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 600;
  const context = canvas.getContext('2d');
  context.fillStyle = '#28333c';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#faf4db';
  context.beginPath();
  context.moveTo(92, 63);
  context.lineTo(397, 95);
  context.lineTo(350, 545);
  context.lineTo(52, 503);
  context.closePath();
  context.fill();
  context.fillStyle = '#253139';
  context.font = '32px sans-serif';
  context.fillText('Document scan', 106, 170);
  for (let y = 214; y < 430; y += 28) context.fillRect(110, y, 185, 4);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  return new File([png], 'document-photo.png', { type: 'image/png' });
}

async function archive(name, entries) {
  return new File([zipSync(Object.fromEntries(Object.entries(entries).map(([path, text]) => [path, strToU8(text)])))], name);
}
async function pdfFixtures(png) {
  const marked = await PDFDocument.create();
  const markedPage = marked.addPage();
  for (const Subtype of ['Stamp','Watermark','Text']) {
    markedPage.node.addAnnot(marked.context.register(marked.context.obj({ Type:'Annot', Subtype, Rect:[10,10,70,30] })));
  }
  const extra = await PDFDocument.create();
  const page = extra.addPage();
  const font = await extra.embedFont(StandardFonts.Helvetica);
  const field = extra.getForm().createTextField('testField');
  field.setText('Fixture value');
  field.addToPage(page, { x: 50, y: 50, width: 150, height: 18, font });
  page.drawImage(await extra.embedPng(await png.arrayBuffer()), { x: 75, y: 160, width: 300, height: 200 });
  await extra.attach(strToU8('ok'), 'sample.txt');
  const table = await PDFDocument.create();
  const tableFont = await table.embedFont(StandardFonts.Helvetica);
  const pages = Array.from({length:3}, () => table.addPage());
  for (const [index,p] of pages.entries()) {
    [['Item','Quantity'],['Page ' + (index + 1),String(index + 4)]].forEach((row, i) =>
      row.forEach((value,j) => p.drawText(value,{font:tableFont,size:14,x:40+j*210,y:650-i*30})));
  }
  const outlines = table.context.obj({Type:'Outlines',Count:2});
  const root = table.context.register(outlines);
  const first = table.context.obj({Title:PDFHexString.fromText('Opening'),Parent:root,Dest:[pages[0].ref,'Fit']});
  const second = table.context.obj({Title:PDFHexString.fromText('Last page'),Parent:root,Dest:[pages[2].ref,'Fit']});
  const firstRef = table.context.register(first), secondRef = table.context.register(second);
  first.set(PDFName.of('Next'),secondRef);
  second.set(PDFName.of('Prev'),firstRef);
  outlines.set(PDFName.of('First'),firstRef);
  outlines.set(PDFName.of('Last'),secondRef);
  table.catalog.set(PDFName.of('Outlines'),root);
  const layer = table.context.register(table.context.obj({ Type:'OCG', Name:PDFHexString.fromText('Workshop overlay') }));
  table.catalog.set(PDFName.of('OCProperties'), table.context.obj({ OCGs:[layer], D:{ Order:[layer], OFF:[layer] } }));
  return {
    marked: new File([await marked.save()], 'marked.pdf', { type: 'application/pdf' }),
    attached: new File([await extra.save()], 'form.pdf', { type: 'application/pdf' }),
    tables: new File([await table.save()],'bookmarked-tables.pdf',{type:'application/pdf'}),
    docx: await archive('workshop.docx', {
      '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word fixture text.</w:t></w:r></w:p></w:body></w:document>',
    }),
    pptx: await archive('workshop.pptx', {
      'ppt/presentation.xml': '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>',
      'ppt/slides/slide1.xml': '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>PowerPoint fixture text.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    }),
  };
}

export async function makeBrowserFixtures() {
  const [png, jpg, workshop, appendix, json, csv, wav, mp4, heic, ocrImage, ocrPdf, tiff, signedPdf, portrait] = await Promise.all([
    'rgba-grid.png', 'color-chart.jpg', 'workshop.pdf', 'appendix.pdf', 'project.json', 'inventory.csv', 'tone.wav', 'test-pattern.mp4',
    'color-grid.heic', 'gumballz-ocr.png', 'scanned-ocr.pdf', 'two-page.tiff', 'signed-rsa.pdf', 'portrait-qa.jpg',
  ].map(fixture));
  const images = [png, jpg], documents = [workshop, appendix];
  const pngFrames = [png, new File([png], 'second-frame.png', { type:'image/png' })];
  const [font, generated, gif, zip, apng] = await Promise.all([
    fetch(fontUrl).then(async response => new File([await response.blob()], 'inter.woff2')),
    pdfFixtures(png),
    run(visual['gif-maker'], { files: images, side: 160 }).then(([output]) => asFile(output)),
    run(filesSecurity['zip-create'], { files: [png, workshop, json, csv] }).then(([output]) => asFile(output)),
    run(visual['apng-maker'], { files: pngFrames, delays:'100 240', plays:2 }).then(([output]) => asFile(output)),
  ]);
  const password = 'browser-smoke-fixture';
  const [encryptedText, encryptedFile, jwt, protectedPdf] = await Promise.all([
    run(filesSecurity['encrypt-text'], { password }),
    run(filesSecurity['encrypt-file'], { files: [png], password }).then(([output]) => asFile(output)),
    run(filesSecurity['jwt-generator'], { password }),
    run(pdf['pdf-protect'], { files: [workshop], newPassword: password }).then(([output]) => asFile(output)),
  ]);
  const { attached, tables, docx, pptx } = generated;
  const [[workbook], databaseOutputs] = await Promise.all([
    run(data['csv-to-xlsx'], { files: [csv] }),
    run(data['sqlite-playground'], { exportDatabase: true }),
  ]);
  const database = asFile(databaseOutputs.find(item => item.name.endsWith('.sqlite')));
  const overrides = {
    'apng-maker': { files: pngFrames },
    'apng-extract-frames': { files: [apng] },
    'audio-bpm-detector': { files: [beatFixture()] },
    'base64': { files: [json] },
    'base64-to-pdf': { input: b64(await workshop.arrayBuffer()) },
    'batch-rename': { files: [png, jpg] },
    'cbz-to-pdf': { files: [new File([zipSync({
      'chapter/page-10.jpg': new Uint8Array(await jpg.arrayBuffer()),
      'chapter/page-2.png': new Uint8Array(await png.arrayBuffer()),
    })], 'comic.cbz', { type:'application/vnd.comicbook+zip' })] },
    'csv-chart': { files: [csv], label: 'item', value: 'quantity' },
    'csv-studio': { files: [csv] },
    'decrypt-file': { files: [encryptedFile], password },
    'decrypt-text': { input: encryptedText, password },
    'docx-to-pdf': { files: [docx] },
    'document-scanner': { files: [await documentPhotoFixture()] },
    'duplicate-files': { files: [png, new File([png], 'duplicate.png', { type: png.type }), jpg] },
    'encrypt-file': { files: [png], password },
    'encrypt-text': { password },
    'file-compare': { first: [png], second: [jpg] },
    'font-inspector': { files: [font] },
    'gif-frames': { files: [gif] },
    'html-to-pdf': { text: '<h1>Heading</h1><p>HTML content</p>' },
    'heic-converter': { files: [heic] },
    'http-client': { url: new URL('./fixtures/project.json', import.meta.url).href, send: true },
    'images-to-pdf': { files: images },
    'image-ocr': { files: [ocrImage] },
    'jwt-decoder': { input: jwt, secret: password },
    'jwt-generator': { password },
    'jwt-inspect': { input: jwt, secret: password },
    'markdown-to-pdf': { text: '# Heading\n\n- Markdown content' },
    'pdf-watermark-remover': { files: [generated.marked], remove: '1:2' },
    'pdf-annotate': { message: 'A workshop note' },
    'pdf-attach-files': { attachments: [json] },
    'pdf-attachments': { files: [attached] },
    'pdf-change-password': { files: [protectedPdf], password, newPassword: 'new-smoke-password' },
    'pdf-compare': { other: [appendix], mode: 'Difference', pages: '1' },
    'pdf-crop': { left: 10, right: 10 },
    'pdf-delete-blank': { pages: '2' },
    'pdf-delete-pages': { pages: '2' },
    'pdf-duplicate': { pages: '2' },
    'pdf-bookmarks-export': { files: [tables] },
    'pdf-form-filler': { files: [attached], mode:'Fill fields', fieldValues:'{"testField":"Filled value"}' },
    'pdf-layers': { files: [tables] },
    'pdf-verify-signatures': { files: [signedPdf] },
    'person-background-remover': { files: [portrait] },
    'pdf-split-by-bookmark': { files: [tables] },
    'pdf-to-csv': { files: [tables], pages:'2' },
    'pdf-to-xlsx': { files: [tables] },
    'pdf-extract': { pages: '3,1' },
    'pdf-flatten': { files: [attached] },
    'pdf-images': { files: [attached] },
    'pdf-interleave': { other: [appendix] },
    'pdf-margins': { left: 10, right: 10 },
    'pdf-merge': { files: documents },
    'pdf-ocr-to-text': { files: [ocrPdf], pages: '2' },
    'pdf-ocr-searchable': { files: [ocrPdf], pages: '2' },
    'pdf-protect': { newPassword: password },
    'pdf-redact': { search: 'WORKSHOP' },
    'pdf-reorder': { pages: '3,1-2' },
    'pdf-sign': { signature: 'Community Tester' },
    'pdf-unlock': { files: [protectedPdf], password },
    'pdf-watermark': { message: 'Workshop' },
    'png-lossless-optimizer': { files: [png] },
    'pptx-to-pdf': { files: [pptx] },
    'sqlite-viewer': { files: [database] },
    'text-to-pdf': { text: 'Plain unicode 漢字 demo' },
    'tiff-converter': { files: [tiff], page: 2 },
    'tiff-to-pdf': { files: [tiff], paper:'Fit using pixels' },
    'video-burn-subtitles': { subtitleText:'1\n00:00:00,100 --> 00:00:01,900\nBrowser captions' },
    'video-joiner': { files:[mp4,new File([mp4],'second-clip.mp4',{type:mp4.type})] },
    'video-replace-audio': { soundtrack:[wav] },
    'webcam-photo': { delay: 0 },
    'xlsx-split-sheets': { files: [asFile(workbook)] },
    'xlsx-to-csv': { files: [asFile(workbook)] },
    'xlsx-to-pdf': { files: [asFile(workbook)] },
    'zip-browser': { files: [zip], entry: json.name },
    'zip-tool': { files: [zip], entry: json.name },
  };
  return { png, jpg, workshop, appendix, json, csv, wav, mp4, images, documents, overrides };
}

function fileValues(field, fixtures) {
  const formats = field.accept || '';
  if (field.required === false) return [];
  let sources;
  if (formats.includes('.pdf') || formats.includes('application/pdf')) sources = fixtures.documents;
  else if (formats.includes('video/') && !formats.includes('audio/')) sources = [fixtures.mp4];
  else if (formats.includes('audio/')) sources = [fixtures.wav, fixtures.wav];
  else if (formats.includes('text/csv')) sources = [fixtures.csv];
  else if (formats.includes('image/svg+xml') && !formats.includes('image/*')) return [];
  else if (/optional/i.test(field.label || '') || field.name !== 'files') return [];
  else sources = fixtures.images;
  return field.multiple ? sources : sources.slice(0, 1);
}

export function browserInputs(slug, engine, fixtures) {
  const localFiles = Object.fromEntries(engine.fields.filter(field => field.type === 'file').map(field => [field.name, fileValues(field, fixtures)]));
  const capture = captureTools.has(slug) && slug !== 'webcam-photo' ? { duration: .6, audio: false, wav: slug === 'voice-recorder' } : {};
  return { ...defaults(engine), ...localFiles, ...fixtures.overrides[slug], ...capture };
}

export async function withSyntheticCapture(run) {
  const devices = navigator.mediaDevices;
  const originalUser = devices.getUserMedia, originalDisplay = devices.getDisplayMedia;
  const acquired = [];
  let audio, draw;
  function videoTrack() {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 100;
    const context = canvas.getContext('2d');
    let hue = 0;
    const frame = () => {
      context.fillStyle = `hsl(${hue++ * 35 % 360} 80% 56%)`;
      context.fillRect(0, 0, canvas.width, canvas.height);
    };
    frame();
    draw = setInterval(frame, 70);
    return canvas.captureStream(15).getVideoTracks()[0];
  }
  async function audioTrack() {
    audio = new AudioContext();
    const tone = audio.createOscillator(), destination = audio.createMediaStreamDestination();
    tone.frequency.value = 440; tone.connect(destination); tone.start();
    await audio.resume();
    return destination.stream.getAudioTracks()[0];
  }
  async function source({ video, audio } = {}) {
    const tracks = [];
    if (video) tracks.push(videoTrack());
    if (audio) tracks.push(await audioTrack());
    acquired.push(...tracks);
    return new MediaStream(tracks);
  }
  try {
    devices.getUserMedia = source;
    devices.getDisplayMedia = source;
    return await run();
  } finally {
    devices.getUserMedia = originalUser;
    if (originalDisplay) devices.getDisplayMedia = originalDisplay;
    else delete devices.getDisplayMedia;
    acquired.forEach(track => track.stop());
    clearInterval(draw);
    await audio?.close();
  }
}

export async function verifyBrowserResult(slug, result, fixtures) {
  if (typeof result === 'string') {
    if (slug === 'audio-bpm-detector') assert(result.startsWith('Estimated BPM: 120\n'), 'Tempo differs from fixture BPM');
    if (slug === 'decrypt-text') assert(result === 'Local text', 'Plaintext did not round-trip');
    if (['jwt-decoder','jwt-inspect'].includes(slug)) assert(result.includes('Valid HMAC'), 'HMAC signature mismatch');
    if (slug === 'http-client') assert(result.startsWith('HTTP 200') && result.includes(APP_NAME), 'HTTP request did not return the same-origin fixture');
    if (slug === 'html-decode') assert(result === '<span>' + APP_NAME + ' & friends</span>', 'Decoded text mismatch');
    return;
  }
  assert(Array.isArray(result) && result.length > 0, 'No result');
  for (const item of result) {
    assert(item.blob?.size || typeof item.html === 'string' || typeof item.text === 'string', 'Empty result ' + (item.name || ''));
    if (item.blob?.type === 'application/pdf' && !['pdf-protect','pdf-change-password','pdf-restrict'].includes(slug)) {
      const parsed = await PDFDocument.load(await item.blob.arrayBuffer());
      assert(parsed.getPageCount() >= 1, 'PDF has no pages');
      if (slug === 'pdf-watermark-remover') {
        const annotations = parsed.getPage(0).node.Annots();
        const types = annotations.asArray().map((_,i) => annotations.lookup(i).get(PDFName.of('Subtype')).toString());
        assert(types.join(',') === '/Stamp,/Text', 'Removal must preserve the other annotations.');
      }
      if (slug === 'pdf-merge') assert(parsed.getPageCount() === 4, 'Merged page count mismatch');
      if (slug === 'pdf-unlock') assert(parsed.getPageCount() === 3, 'Unlocked page count mismatch');
      if (slug === 'cbz-to-pdf') assert(parsed.getPageCount() === 2 && parsed.getPage(0).getWidth() === 480 &&
        parsed.getPage(1).getWidth() === 640, 'CBZ import lost the natural page order');
      if (slug === 'tiff-to-pdf') assert(parsed.getPageCount() === 2 && parsed.getPage(0).getWidth() === 16 &&
        parsed.getPage(1).getWidth() === 12, 'TIFF import lost a page or changed its dimensions');
    }
    if (slug === 'pdf-split') assert(Object.keys(unzipSync(new Uint8Array(await item.blob.arrayBuffer()))).length === 3, 'Wrong count in split archive');
    if (slug === 'pdf-split-by-bookmark') assert(Object.keys(unzipSync(new Uint8Array(await item.blob.arrayBuffer()))).length === 2, 'Wrong count in bookmark split');
    if (slug === 'pdf-layers') {
      const { groups } = JSON.parse(await item.blob.text());
      assert(groups.length === 1 && groups[0].name === 'Workshop overlay' && groups[0].defaultVisible === false,
        'The PDF layer report did not match the fixture');
    }
    if (slug === 'person-background-remover') {
      const bitmap = await createImageBitmap(item.blob);
      try {
        assert(bitmap.width === 339 && bitmap.height === 512, 'Person cutout changed the input dimensions');
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
        assert(alpha(170, 142) > 245 && alpha(15, 15) < 20, 'Expected visible face and transparent background in the cutout');
      } finally { bitmap.close(); }
    }
    if (slug === 'json-canonicalize') assert(await item.blob.text() === '{"10":"ten","2":"two","a":{"a":0,"b":2},"z":3}',
      'RFC 8785 bytes do not match the sorted fixture');
    if (slug === 'pdf-to-cbz') assert(Object.keys(unzipSync(new Uint8Array(await item.blob.arrayBuffer()))).join() ===
      'page-0001.jpg,page-0002.jpg,page-0003.jpg', 'The comic archive page entries are incomplete or out of order');
    if (slug === 'pdf-verify-signatures') {
      const report = JSON.parse(await item.blob.text());
      assert(report.signatureCount === 1 && report.signatures[0].integrity === 'verified' &&
        report.signatures[0].coverage === 'whole-file' && report.signatures[0].certificateTrust === 'not-evaluated',
      'Signed PDF verification report differs from the fixture');
    }
    if (slug === 'apng-extract-frames' && item.name === 'apng-frames.json') {
      const { plays, frames } = JSON.parse(await item.blob.text());
      assert(plays === 2 && frames.length === 2 && frames[0].delayMs === 100 && frames[1].delayMs === 240,
        'APNG timing values did not survive the round trip');
    }
    if (slug === 'pdf-to-csv') assert((await item.blob.text()).includes('Page 2,5'), 'Extracted table cells were moved or lost');
    if (slug === 'pdf-attachments' && item.name === 'sample.txt') assert(await item.blob.text() === 'ok', 'Attached file bytes changed');
    if (slug === 'decrypt-file') {
      const observed = new Uint8Array(await item.blob.arrayBuffer());
      const original = new Uint8Array(await fixtures.png.arrayBuffer());
      assert(observed.length === original.length && observed.every((byte, i) => byte === original[i]), 'Decrypted file differs');
    }
    if (['zip-browser','zip-tool'].includes(slug)) assert(await item.blob.text() === await fixtures.json.text(), 'Extracted file differs');
  }
}

export async function runBrowserSmoke({ categories, slugs } = {}) {
  const fixtures = await makeBrowserFixtures();
  const results = [];
  const selected = allTools.filter(tool => (!categories || categories.includes(tool.category)) && (!slugs || slugs.includes(tool.slug)));
  assert(!slugs || selected.length === new Set(slugs).size, 'Unknown or excluded tool in the requested selection.');
  for (const tool of selected) {
    const { slug } = tool;
    try {
      const engine = await loadEngine(tool);
      assert(engine, 'Tool route could not load an implementation');
      const runner = engine.run ? engine : pdf[slug] || data[slug];
      if (!runner) {
        assert(typeof engine.Component === 'function', 'Missing interactive workspace');
        results.push({ slug, status: 'interactive' });
        continue;
      }
      const values = browserInputs(slug, runner, fixtures);
      const execute = () => runner.run(values);
      const result = await (captureTools.has(slug) ? withSyntheticCapture(execute) : execute());
      await verifyBrowserResult(slug, result, fixtures);
      results.push({ slug, status: 'pass' });
    } catch (error) {
      results.push({ slug, status: 'fail', error: error.message });
    }
  }
  return results;
}

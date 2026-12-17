import { PDFDocument } from 'pdf-lib';
import { unzipSync } from 'fflate';
import QRCode from 'qrcode';
import { allTools } from '../src/catalog.js';
import { loadEngine } from '../src/engine-registry.js';
import { pdf } from '../src/engines/pdf.js';
import { browserInputs, captureTools, makeBrowserFixtures, verifyBrowserResult, withSyntheticCapture } from './browser-smoke.js';

const assert = (condition, detail) => { if (!condition) throw new Error(detail); };
const requestBanner = '[aria-label="Browser agent request"]';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const main = () => document.querySelector('main');
const query = selector => main().querySelector(selector);
const read = selector => query(selector)?.textContent;
const button = name => [...main().querySelectorAll('button')].find(item => item.textContent.trim() === name);
const toolName = slug => slug.replaceAll('-', '_');

async function waitFor(get, detail, timeout = 10000) {
  const end = performance.now() + timeout;
  do {
    const value = get();
    if (value) return value;
    await sleep(20);
  } while (performance.now() < end);
  throw new Error(detail);
}

function getField(name) {
  const input = query('#field-' + CSS.escape(name));
  assert(input, 'Workspace is missing the ' + name + ' control.');
  return input;
}
function setControls(input, value) {
  if (input.type === 'file') {
    const transfer = new DataTransfer();
    value.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (input.type === 'checkbox') {
    if (input.checked !== value) input.click();
  } else {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
function argumentsFor(schema, engine, values) {
  const fields = new Map(engine.fields.map(field => [field.name, field]));
  return Object.fromEntries(Object.entries(schema.properties).flatMap(([name, property]) => {
    const value = values[name];
    if (value == null || (value === '' && property.type !== 'string')) return [];
    return [[name, fields.get(name)?.type === 'select' ? String(value) : value]];
  }));
}
function assertStatus(reply, status = 'ok') {
  assert(reply?.status === status, 'Expected ' + status + ', received ' + JSON.stringify(reply));
}

async function nativeCall(context, tool, args, beforeResult) {
  const controller = new AbortController();
  const outcome = context.executeTool(tool, args, { signal: controller.signal }).then(
    value => ({ value: typeof value === 'string' ? JSON.parse(value) : value }),
    error => ({ error }),
  );
  const timeout = setTimeout(() => controller.abort(new Error('WebMCP execution timed out.')), 25000);
  try {
    let report;
    if (beforeResult) {
      const first = await Promise.race([
        outcome.then(value => ({ report: value })),
        beforeResult().then(() => ({})),
      ]);
      report = first.report;
      assert(report?.value?.status !== 'ok', 'The tool completed before the required workspace interaction.');
    }
    const result = report ?? await outcome;
    if (result.error) throw result.error;
    return result.value;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    await outcome;
  }
}

async function readDownloads(controls) {
  const original = HTMLAnchorElement.prototype.click;
  const links = [];
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && this.href.startsWith('blob:')) {
      links.push({ name: this.download, url: this.href });
      return;
    }
    original.call(this);
  };
  try { controls.forEach(control => control.click()); }
  finally { HTMLAnchorElement.prototype.click = original; }
  assert(controls.length === links.length, 'A download control did not produce a local file.');
  return Promise.all(links.map(async ({ name, url }) => {
    try {
      const response = await fetch(url);
      assert(response.ok, 'Could not open the generated file.');
      const blob = await response.blob();
      assert(blob.size > 0, 'Generated file is empty: ' + name);
      return { name, blob };
    } finally { URL.revokeObjectURL(url); }
  }));
}

async function verifyDownload({ name, blob }) {
  if (/^image\/(?:png|jpeg|webp|gif|avif|bmp)$/.test(blob.type)) {
    const bitmap = await createImageBitmap(blob);
    try { assert(bitmap.width > 0 && bitmap.height > 0, 'Generated image has invalid dimensions.'); }
    finally { bitmap.close(); }
  } else if (blob.type === 'image/svg+xml') {
    const document = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
    assert(document.documentElement.localName === 'svg' && !document.querySelector('parsererror'), 'Generated SVG is invalid.');
  } else if (blob.type === 'application/zip') {
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    assert(Object.keys(entries).length > 0, 'Generated ZIP has no entries.');
  } else if (blob.type === 'application/json' || blob.type === 'application/geo+json') {
    JSON.parse(await blob.text());
  } else if (blob.type.startsWith('video/') || blob.type.startsWith('audio/')) {
    const isVideo = blob.type.startsWith('video/');
    const media = document.createElement(isVideo ? 'video' : 'audio');
    const url = URL.createObjectURL(blob);
    try {
      media.preload = 'metadata';
      media.src = url;
      await waitFor(() => {
        if (media.error) throw new Error('Chrome could not open ' + name);
        return media.readyState >= 1;
      }, 'Media metadata did not load for ' + name);
      assert(Number.isFinite(media.duration) && media.duration > 0, 'Generated media has an invalid duration.');
      if (isVideo) assert(media.videoWidth > 0 && media.videoHeight > 0, 'Generated video has invalid dimensions.');
    } finally {
      media.removeAttribute('src');
      media.load();
      URL.revokeObjectURL(url);
    }
  }
}

async function verifyPdfText(slug, downloads) {
  const marker = { 'html-to-pdf': 'HTML content', 'pdf-sign': 'Community Tester' }[slug];
  if (!marker) return;
  const { name, blob } = downloads[0];
  const files = [new File([blob], name, { type: blob.type })];
  const [result] = await pdf['pdf-to-text'].run({ files, pages: '', password: '' });
  assert(result?.text?.includes(marker), 'Generated PDF lost the text supplied through WebMCP.');
}

async function checkForm(context, native, catalogTool, engine, fixtures) {
  const { slug } = catalogTool;
  const values = browserInputs(slug, engine, fixtures);
  const schema = native.inputSchema;
  const args = argumentsFor(schema, engine, values);
  const supplied = engine.fields.filter(field => field.type === 'file' && values[field.name]?.length);
  for (const field of supplied) setControls(getField(field.name), values[field.name]);
  // React commits the file selections before the agent calls the tool.
  if (supplied.length) await waitFor(() => queryAll('.file-list li').length === supplied.reduce((total, field) => total + values[field.name].length, 0), 'The workspace did not accept the test files.');

  const mustReview = native.annotations.consequentialHint;
  const execute = () => nativeCall(context, native, args, mustReview ? async () => {
    await waitFor(() => query(requestBanner), 'Expected the tool to wait for user review.');
    for (const field of engine.fields) {
      if (field.type !== 'file' && !Object.hasOwn(schema.properties, field.name) && values[field.name] != null) {
        setControls(getField(field.name), values[field.name]);
      }
    }
    if (slug === 'http-client') {
      const send = getField('send');
      assert(!send.checked, 'The agent preapproved an HTTP request.');
      query('button[type="submit"]').click();
      await waitFor(() => read('.result-panel [role="alert"]')?.includes('enable sending'), 'HTTP review did not enforce explicit permission.');
      assert(query(requestBanner), 'An unapproved HTTP request completed.');
      send.click();
    }
    await sleep(25);
    query('button[type="submit"]').click();
  } : null);
  const reply = await (captureTools.has(slug) ? withSyntheticCapture(execute) : execute());
  if (reply?.status !== 'ok') throw new Error(read('.result-panel [role="alert"]') || JSON.stringify(reply));

  const panel = await waitFor(() => query('.result-panel .output, .result-panel > .text-result') && query('.result-panel'), 'The tool reported success without rendering a result.');
  const controls = [...panel.querySelectorAll('.output > button')];
  const downloads = await readDownloads(controls);
  assert(downloads.length === (reply.downloads ?? 0), 'WebMCP download count differs from the workspace.');

  const blocks = [...panel.querySelectorAll('.text-result > pre')].map(pre => pre.textContent === '(empty result)' ? '' : pre.textContent);
  const text = blocks.join('\n');
  if (supplied.length || mustReview || catalogTool.category === 'security') {
    assert(!Object.hasOwn(reply, 'text'), 'A private result was returned in the WebMCP response.');
  } else if (Object.hasOwn(reply, 'text')) {
    assert(text.startsWith(reply.text), 'The WebMCP response differs from the displayed result.');
  }
  if (downloads.length) {
    for (const file of downloads) await verifyDownload(file);
    await verifyBrowserResult(slug, downloads, fixtures);
    await verifyPdfText(slug, downloads);
    if (slug === 'pdf-attachments') {
      const attachment = downloads.find(file => file.name === 'sample.txt');
      assert(attachment && await attachment.blob.text() === 'ok', 'PDF attachment bytes differ.');
    }
  } else if (blocks.length) {
    await verifyBrowserResult(slug, text, fixtures);
  } else {
    assert(panel.querySelector('iframe.safe-preview'), 'Missing visible output.');
  }
  return { kind: 'engine', downloads: downloads.length };
}

const queryAll = selector => [...main().querySelectorAll(selector)];

async function checkJson(call) {
  const input = '{"b":10,"a":1}';
  const reply = await call({ json: input, sort_keys: true });
  assertStatus(reply);
  assert(reply.text === '{\n  "a": 1,\n  "b": 10\n}', 'The formatter produced incorrect output.');
  await waitFor(() => query('.json-studio textarea')?.value === reply.text, 'JSON output did not appear in the editor.');
  const invalid = await call({ json: '{invalid' });
  assertStatus(invalid, 'error');
}

async function checkCsv(call) {
  const reply = await call({ csv: 'name,quantity\nA,2\nB,4', operation: 'profile' });
  assertStatus(reply);
  assert(reply.rows === 2 && reply.columns === 2, 'CSV profile has the wrong shape.');
  await waitFor(() => read('.csv-studio table')?.includes('Missing'), 'CSV profile did not render.');
  const chart = await call({ operation: 'chart', label_column: 'name', value_column: 'quantity' });
  assertStatus(chart);
  const image = await waitFor(() => query('.csv-chart img')?.complete && query('.csv-chart img'), 'CSV chart did not render.');
  assert(image.naturalWidth === 800, 'CSV chart has unexpected dimensions.');
}

async function checkPdf(slug, call, fixtures) {
  const organizer = slug === 'pdf-organizer' || slug === 'pdf-reorder';
  assertStatus(await call({}), 'needs_file');
  setControls(query('.pdf-workspace input[type="file"]'), [fixtures.workshop]);
  if (organizer) {
    await waitFor(() => queryAll('.pdf-page-tile').length === 3, 'PDF organizer did not load the document.');
    assertStatus(await call({ pages: [3, 1, 2], rotation: 90 }));
    await waitFor(() => read('.pdf-page-tile strong') === 'Page 3', 'PDF organizer did not stage the new order.');
    const save = button('Save PDF');
    // Saving is asynchronous. Keep the download interception installed until it finishes.
    const original = HTMLAnchorElement.prototype.click;
    let download;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href.startsWith('blob:')) download = this.href;
      else original.call(this);
    };
    try {
      save.click();
      await waitFor(() => download, 'PDF organizer did not produce a download.');
      const doc = await PDFDocument.load(await (await fetch(download)).arrayBuffer());
      assert(doc.getPageCount() === 3, 'Organized PDF lost a page.');
      assert(doc.getPage(0).getWidth() === 540 && doc.getPage(0).getRotation().angle === 90, 'PDF page order or rotation differs from the preview.');
    } finally {
      HTMLAnchorElement.prototype.click = original;
      if (download) URL.revokeObjectURL(download);
    }
    return;
  }
  await waitFor(() => query('.pdf-stage canvas[width]'), 'PDF viewer did not render the document.');
  assertStatus(await call({ page: 2, zoom: 100 }));
  await waitFor(() => query('.pdf-stage canvas[aria-label="PDF page 2"]'), 'PDF view did not change page.');
  assertStatus(await call({ search: 'portrait' }, async () => {
    await waitFor(() => query(requestBanner), 'PDF search did not wait for review.');
    button('Search').click();
  }));
  await waitFor(() => read('.pdf-workspace')?.includes('Found on 1 page'), 'PDF search did not report the expected match.');
}

async function checkQr(call) {
  const text = 'GumballZ browser fixture';
  const image = await QRCode.toDataURL(text);
  const file = new File([await (await fetch(image)).blob()], 'community-qa.png', { type: 'image/png' });
  const reply = await call({ source: 'image' }, async () => {
    await waitFor(() => query(requestBanner), 'QR scanner did not ask for a file.');
    setControls(query('input[type="file"]'), [file]);
  });
  assertStatus(reply);
  assert(!JSON.stringify(reply).includes(text), 'QR scanner exposed the decoded result to the agent.');
  await waitFor(() => read('pre') === text, 'QR payload did not round-trip.');
}

async function checkKeys(call) {
  const reply = await call({}, async () => {
    await waitFor(() => query(requestBanner), 'Keyboard Tester did not ask for user input.');
    const panel = query('.keyboard-test-area');
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true }));
    panel.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: 'KeyA', bubbles: true }));
    const share = await waitFor(() => !button('Share key codes')?.disabled && button('Share key codes'), 'No key events to confirm.');
    share.click();
  });
  assertStatus(reply);
  assert(reply.events.some(item => item.code === 'KeyA' && item.event === 'down'), 'Expected key code was missing.');
}

async function checkClock(slug, call) {
  if (slug === 'world-clock') {
    const reply = await call({ zone: 'UTC' });
    assertStatus(reply);
    assert(reply.times[0]?.zone === 'UTC' && reply.times[0]?.time, 'World Clock did not return UTC.');
    assert(queryAll('dt').length > 1, 'World Clock did not render its time zones.');
    return;
  }
  if (slug === 'countdown-timer') {
    const target = '2038-01-19T03:14';
    const reply = await call({ target });
    assertStatus(reply);
    assert(reply.target === target && reply.secondsToTarget > 0, 'Countdown returned an incorrect target.');
    await waitFor(() => query('input[type="datetime-local"]')?.value === target, 'Countdown target did not appear in the workspace.');
    return;
  }
  if (slug === 'timer') assertStatus(await call({ minutes: 0, seconds: 5 }));
  if (slug === 'pomodoro-timer') assertStatus(await call({ minutes: 1, short_break: 1 }));
  assertStatus(await call({ action: 'start' }));
  await waitFor(() => button('Pause'), 'Timer did not start in the workspace.');
  assert((await call({})).running, 'Timer did not report its running state.');
  if (slug === 'stopwatch') {
    assertStatus(await call({ action: 'lap' }));
    await waitFor(() => read('ol li')?.includes('split'), 'Stopwatch did not record the lap.');
  }
  assertStatus(await call({ action: 'pause' }));
  await waitFor(() => !button('Pause'), 'Timer did not pause.');
  if (slug === 'pomodoro-timer') {
    assertStatus(await call({ action: 'next_phase' }));
    await waitFor(() => main().textContent.includes('Short break'), 'Pomodoro phase did not update.');
  }
  assertStatus(await call({ action: 'reset' }));
}

async function checkLayers(call, fixtures) {
  assertStatus(await call({}), 'needs_input');
  setControls(query('.layer-workspace input[aria-label="Select layer images"]'), fixtures.images);
  await waitFor(() => queryAll('.layer-list li').length === 2, 'The image layer workspace did not open both fixtures.');
  const opened = await call({});
  assertStatus(opened);
  assert(opened.layers[0].name === 'color-chart' && opened.layers[1].name === 'rgba-grid', 'Images did not load back to front.');
  assertStatus(await call({ operation: 'edit', layer: 1, position: 2, name: 'Moved layer', x: -12, opacity: 60, blend: 'multiply' }));
  const edited = await call({});
  const layer = edited.layers[1];
  assert(layer.name === 'Moved layer' && layer.x === -12 && layer.opacity === 60 && layer.blend === 'multiply', 'Layer edit did not match the workspace.');
  assertStatus(await call({ operation: 'export', format: 'PSD' }));
  const save = await waitFor(() => button('Download layered-image.psd'), 'PSD download did not appear.');
  const [file] = await readDownloads([save]);
  const { readLayerPsd } = await import('../src/engines/image-layers.js');
  const reopened = await readLayerPsd(new File([file.blob], file.name, { type: file.blob.type }));
  assert(reopened.layers.length === 2 && reopened.layers[0].name === 'Moved layer' &&
    reopened.layers[0].x === -12 && reopened.layers[0].blend === 'multiply', 'PSD lost layer edit data.');
  return { downloads: 1 };
}

async function checkModel(call) {
  assertStatus(await call({}), 'needs_input');
  const obj = 'o sample\nv -2 -1 0\nv 2 -1 0\nv 2 1 0\nv -2 1 0\nf 1 2 3 4\n';
  const select = query('.model-workspace input[aria-label="Select 3D model"]');
  setControls(select, [new File([obj], 'rectangle.obj', { type:'model/obj' })]);
  await waitFor(() => query('.model-details'), 'The local model did not open.');
  const report = await call({});
  assertStatus(report);
  assert(report.meshCount === 1 && report.triangleCount === 2 && report.bounds.size.join() === '4,2,0',
    'Model geometry statistics differ from the fixture.');
  if (!report.previewAvailable) {
    assert(read('.model-viewport')?.includes('WebGL 2'), 'The unavailable preview diagnostic is missing.');
    return { downloads: 0 };
  }
  assertStatus(await call({ operation: 'view', view: 'Front', shading: 'Wireframe' }));
  await waitFor(() => button('Front')?.getAttribute('aria-pressed') === 'true', 'The camera view did not change.');
  assertStatus(await call({ operation: 'export' }));
  const save = await waitFor(() => button('Download rectangle-preview.png'), 'The 3D preview download did not appear.');
  const [file] = await readDownloads([save]);
  await verifyDownload(file);
  return { downloads: 1 };
}

async function checkWorkspace(context, native, { slug }, fixtures) {
  const call = (args, review) => nativeCall(context, native, args, review);
  if (slug === 'json-formatter' || slug === 'json-studio') await checkJson(call);
  else if (slug === 'flashcard-studio') {
    assertStatus(await call({action:'Start', input:'Question one | Answer one'}));
    await waitFor(() => read('h2') === 'Question one', 'Flashcard did not appear.');
    assertStatus(await call({action:'Reveal'}));
    await waitFor(() => main().innerText.includes('Answer one'), 'Answer did not appear.');
    assertStatus(await call({action:'Remembered'}));
    await waitFor(() => main().innerText.includes('All caught up'), 'Review was not scheduled.');
  } else if (slug === 'image-object-remover') {
    assertStatus(await call({brush:12}), 'needs_input');
    setControls(query('input[type="file"]'), [fixtures.png]);
    const canvas = await waitFor(() => query('canvas[aria-label]')?.clientWidth && query('canvas[aria-label]'), 'Photo did not load.');
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent('pointerdown', {pointerId:1, bubbles:true, clientX:rect.left+rect.width/2, clientY:rect.top+rect.height/2}));
    await waitFor(() => !button('Fill selection').disabled, 'Brush did not paint.');
    assertStatus(await call({action:'Fill'}));
    await waitFor(() => read('[role="status"]')?.includes('Selection filled'), 'Photo was not updated.');
  }
  else if (slug === 'csv-studio') await checkCsv(call);
  else if (slug.startsWith('pdf-')) await checkPdf(slug, call, fixtures);
  else if (slug === 'qr-scanner') await checkQr(call);
  else if (slug === 'keyboard-tester') await checkKeys(call);
  else if (slug === 'image-layer-editor') return { kind: 'workspace', ...await checkLayers(call, fixtures) };
  else if (slug === '3d-model-viewer') return { kind: 'workspace', ...await checkModel(call) };
  else if (['world-clock', 'countdown-timer', 'timer', 'stopwatch', 'pomodoro-timer'].includes(slug)) await checkClock(slug, call);
  else throw new Error('No interaction test for ' + slug);
  return { kind: 'workspace' };
}

export async function runWebMcpExecution({ slugs, onResult = () => {} } = {}) {
  const context = document.modelContext;
  assert(context?.getTools && context?.executeTool, 'Enable the WebMCP testing flag in Chrome before running this check.');
  const fixtures = await makeBrowserFixtures();
  const route = (await context.getTools()).find(tool => tool.name === 'open_tool');
  assert(route, 'Missing the native catalog navigation tool.');
  const routes = slugs ? allTools.filter(tool => slugs.includes(tool.slug)) : allTools;
  assert(!slugs || routes.length === new Set(slugs).size, 'Unknown tool in the requested test selection.');
  const results = [];
  for (const tool of routes) {
    let outcome;
    try {
      const opened = await nativeCall(context, route, { slug: tool.slug });
      assert(opened?.ready, 'The workspace did not register or become ready.');
      const native = (await context.getTools()).find(entry => entry.name === toolName(tool.slug));
      const engine = await loadEngine(tool);
      assert(native && engine, 'Missing the native registration or implementation.');
      const check = engine.run ? checkForm(context, native, tool, engine, fixtures) : checkWorkspace(context, native, tool, fixtures);
      outcome = { slug: tool.slug, category: tool.category, status: 'pass', ...await check };
    } catch (error) {
      outcome = { slug: tool.slug, category: tool.category, status: 'fail', error: error.message };
    }
    results.push(outcome);
    onResult(outcome, results.length, routes.length);
  }
  return results;
}

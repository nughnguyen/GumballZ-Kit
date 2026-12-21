import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import {
  productivityCareerGroup5, renderVisualDiagramSvg, analyzeGeoOrGpx,
} from '../src/engines/productivity-career-group5.js';

const GROUP5_SLUGS = [
  'resume-cover-letter-builder', 'email-signature-generator', 'visual-diagram-builder', 'geojson-gpx-map-suite',
  'local-whiteboard', 'kanban-board', 'habit-tracker', 'typing-speed-test',
  'teleprompter', 'mic-camera-tester', 'barcode-qr-scanner',
];

function defaults(engine) {
  return Object.fromEntries(engine.fields.map((f) => [f.name, f.default]));
}

test('all 11 Group 5 productivity/diagram/career tools are in catalog with clean WebMCP schemas', () => {
  for (const slug of GROUP5_SLUGS) {
    assert.ok(toolsBySlug[slug], `Missing catalog entry: ${slug}`);
  }
  for (const [slug, eng] of Object.entries(productivityCareerGroup5)) {
    const reg = engineRegistration(toolsBySlug[slug], eng.fields);
    assert.equal('files' in reg.definition.inputSchema.properties, false);
  }
});

test('resume-cover-letter-builder generates valid ATS PDF and escaped HTML for both Resume and Cover Letter', async () => {
  const eng = productivityCareerGroup5['resume-cover-letter-builder'];
  const resOut = await eng.run({ ...defaults(eng), mode: 'ATS Resume (PDF + HTML)', fullName: 'Ada <Lovelace>' });
  assert.equal(resOut.length, 2);
  const pdf = await PDFDocument.load(await resOut[0].blob.arrayBuffer());
  assert.ok(pdf.getPageCount() >= 1);
  const html = await resOut[1].blob.text();
  assert.match(html, /Ada &lt;Lovelace&gt;/);
  assert.doesNotMatch(html, /<Lovelace>/);

  const clOut = await eng.run({ ...defaults(eng), mode: 'Cover Letter (PDF + HTML)' });
  const clPdf = await PDFDocument.load(await clOut[0].blob.arrayBuffer());
  assert.ok(clPdf.getPageCount() >= 1);
});

test('email-signature-generator escapes HTML and builds all 3 signature templates', async () => {
  const eng = productivityCareerGroup5['email-signature-generator'];
  for (const template of ['Accent Left Bar', 'Classic Horizontal', 'Minimal Compact']) {
    const out = eng.run({ ...defaults(eng), template, fullName: 'Sam <script>alert(1)</script>', website: 'javascript:alert(1)' });
    const html = await out[0].blob.text();
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /javascript:alert/);
    assert.match(html, /<table/);
  }
});

test('visual-diagram-builder renders Flowchart, Mind Map, ERD and Gantt SVGs', () => {
  const flow = renderVisualDiagramSvg('Flowchart', 'A(Start) -> B{OK?} -> C[Done]');
  assert.match(flow.svg, /<svg/);
  assert.equal(flow.summary.nodeCount, 3);
  assert.equal(flow.summary.edgeCount, 2);

  const mind = renderVisualDiagramSvg('Mind Map', 'Product\n  Privacy\n    Local\n  Speed');
  assert.match(mind.svg, /<path/);
  assert.equal(mind.summary.nodeCount, 4);

  const erd = renderVisualDiagramSvg('ERD (Database Schema)', 'users: id PK, email\norders: id PK, user_id FK->users, total');
  assert.equal(erd.summary.tableCount, 2);
  assert.equal(erd.summary.relationshipCount, 1);

  const gantt = renderVisualDiagramSvg('Gantt Chart', 'Design | 0 | 3 | UX\nBuild | 3 | 5 | Eng\nShip | 8 | 2 | Ops');
  assert.equal(gantt.summary.taskCount, 3);
  assert.equal(gantt.summary.totalSpanDays, 10);
});

test('geojson-gpx-map-suite calculates Haversine distance, elevation gain and trims GPX privacy zones', async () => {
  const gpx = `<?xml version="1.0"?>
<gpx version="1.1"><trk><trkseg>
  <trkpt lat="37.7700" lon="-122.4200"><ele>10</ele></trkpt>
  <trkpt lat="37.7720" lon="-122.4200"><ele>25</ele></trkpt>
  <trkpt lat="37.7750" lon="-122.4200"><ele>50</ele></trkpt>
  <trkpt lat="37.7780" lon="-122.4200"><ele>40</ele></trkpt>
  <trkpt lat="37.7810" lon="-122.4200"><ele>60</ele></trkpt>
</trkseg></trk></gpx>`;
  const full = analyzeGeoOrGpx(gpx, 0);
  assert.equal(full.summary.format, 'GPX');
  assert.equal(full.summary.originalPoints, 5);
  assert.ok(full.summary.distanceKm > 1.1 && full.summary.distanceKm < 1.4);
  assert.equal(full.summary.elevationGainM, 60);
  assert.equal(full.summary.elevationLossM, 10);
  assert.match(full.svg, /Elevation Profile/);

  const trimmed = analyzeGeoOrGpx(gpx, 250);
  assert.ok(trimmed.summary.trimmedStartPoints >= 1);
  assert.ok(trimmed.summary.trimmedEndPoints >= 1);
  assert.ok(trimmed.summary.keptPoints < 5);
  assert.match(trimmed.cleanGpx, /<gpx/);
});

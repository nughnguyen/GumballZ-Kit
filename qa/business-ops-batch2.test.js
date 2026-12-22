import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { businessOpsBatch2 } from '../src/engines/business-ops-batch2.js';
import { toolsBySlug } from '../src/catalog.js';
import { loadEngine } from '../src/engine-registry.js';
import { engineRegistration, validateArgs } from '../src/webmcp.js';

const BATCH2_SLUGS = [
  'sales-pipeline-forecast',
  'ab-test-planner',
  'pricing-tier-margin-modeler',
  'inventory-reorder-planner',
  'landed-cost-calculator',
  'vendor-rfp-scoring-matrix',
  'utilization-capacity-planner',
  'sla-uptime-calculator',
  'nps-csat-calculator',
  'aba-routing-validator',
  'commercial-invoice-generator',
];

function defaultsFor(engine) {
  return Object.fromEntries(
    engine.fields.map(f => [f.name, f.type === 'file' ? [] : f.default ?? (f.type === 'checkbox' ? false : '')]),
  );
}

async function readDownloadText(result, ext = '') {
  const fileItem = result.find(item => item.blob && (!ext || item.name?.endsWith(ext)));
  assert.ok(fileItem, `Expected downloadable blob${ext ? ' ending with ' + ext : ''}`);
  return await fileItem.blob.text();
}

test('all 11 Batch 2 tools are registered in catalog, engine-registry, and valid WebMCP schemas', async () => {
  for (const slug of BATCH2_SLUGS) {
    const tool = toolsBySlug[slug];
    assert.ok(tool, `Missing catalog entry for ${slug}`);
    assert.equal(tool.category, 'business', `${slug} should be in business category`);
    const loaded = await loadEngine(tool);
    assert.ok(loaded && typeof loaded.run === 'function', `Engine failed to load for ${slug}`);
    const reg = engineRegistration(tool, loaded.fields);
    assert.equal(reg.definition.name, slug.replaceAll('-', '_'));
    assert.equal(reg.definition.inputSchema.additionalProperties, false);
    assert.equal(reg.definition.annotations.untrustedContentHint, true);
    assert.deepEqual(validateArgs({}, reg.definition.inputSchema), {});
    assert.throws(() => validateArgs({ __unknown__: 1 }, reg.definition.inputSchema), /Unknown input/);
  }
});

test('1. sales-pipeline-forecast computes weighted forecast, quota coverage, and needsFile gating', async () => {
  const engine = businessOpsBatch2['sales-pipeline-forecast'];
  assert.equal(engine.needsFile({ dealsCsv: '', file: [] }), true);
  assert.equal(engine.needsFile({ dealsCsv: 'Deal,Amount,ProbabilityPct\nA,1000,50', file: [] }), false);

  const res = await engine.run({
    quota: 100_000,
    dealsCsv: 'Deal,Owner,Stage,Amount,ProbabilityPct,CloseMonth\nAlpha,A,Commit,80000,75,2027-01\nBeta,B,Proposal,60000,50,2027-02',
    file: [],
  });
  // Unweighted = 140,000, Weighted = 60,000 + 30,000 = 90,000
  assert.match(res[0].text, /Unweighted Pipeline: \$140,000\.00 \| Weighted Forecast: \$90,000\.00/);
  assert.match(res[0].text, /Weighted Attainment: 90\.00%/);
  assert.match(res[0].text, /Gap to Quota: \$10,000\.00 shortfall/);

  await assert.rejects(() => engine.run({ quota: 1000, dealsCsv: 'Deal,Amount,ProbabilityPct\nA,1000,150', file: [] }), /between 0 and 100/);
});

test('2. ab-test-planner evaluates statistical significance and plans sample size', async () => {
  const engine = businessOpsBatch2['ab-test-planner'];
  const evalRes = engine.run({
    ...defaultsFor(engine),
    mode: 'Evaluate Results (Significance)',
    confidence: '95%',
    controlVisitors: 5000,
    controlConversions: 250,
    variantVisitors: 5000,
    variantConversions: 310,
  });
  const evalJson = JSON.parse(await readDownloadText(evalRes));
  assert.equal(evalJson.controlRatePct, 5);
  assert.equal(evalJson.variantRatePct, 6.2);
  assert.equal(evalJson.significant, true);
  assert.ok(evalJson.pValue < 0.05);

  const planRes = engine.run({
    ...defaultsFor(engine),
    mode: 'Plan Sample Size',
    confidence: '95%',
    power: '80%',
    baselineRatePct: 5,
    mdeRelativePct: 20,
    dailyTraffic: 1000,
  });
  const planJson = JSON.parse(await readDownloadText(planRes));
  assert.ok(planJson.samplePerVariant > 7000 && planJson.samplePerVariant < 9000);
  assert.equal(planJson.totalSampleSize, planJson.samplePerVariant * 2);

  assert.throws(() => engine.run({ ...defaultsFor(engine), controlVisitors: 100, controlConversions: 120 }), /between/);
});

test('3. pricing-tier-margin-modeler calculates blended ARPU, margins, and break-even customers', async () => {
  const engine = businessOpsBatch2['pricing-tier-margin-modeler'];
  const res = engine.run(defaultsFor(engine));
  assert.match(res[0].text, /Blended ARPU:/);
  assert.match(res[0].text, /Break-Even Customers:/);
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 3);
  assert.ok(Number(rows[0].GrossMarginPct) > 65);
});

test('4. inventory-reorder-planner computes exact EOQ, safety stock, ROP, and reorder status', async () => {
  const engine = businessOpsBatch2['inventory-reorder-planner'];
  const res = engine.run({
    skuName: 'PART-99',
    dailyDemand: 10,
    demandStdDev: 2,
    leadTimeDays: 10,
    leadTimeStdDev: 0,
    serviceLevel: '95%',
    orderCost: 100,
    holdingCostPerUnitYear: 2,
    onHandQty: 90,
  });
  const json = JSON.parse(await readDownloadText(res));
  // EOQ = sqrt(2 * 3650 * 100 / 2) = sqrt(365000) ≈ 604
  assert.equal(json.eoq, 604);
  assert.equal(json.leadTimeDemand, 100);
  assert.ok(json.safetyStock >= 10 && json.safetyStock <= 12);
  assert.equal(json.reorderStatus, 'REORDER_NOW');
});

test('5. landed-cost-calculator allocates shared costs by value, weight, and quantity with needsFile', async () => {
  const engine = businessOpsBatch2['landed-cost-calculator'];
  assert.equal(engine.needsFile({ skusCsv: '', file: [] }), true);

  for (const allocationMethod of ['By Value (FOB)', 'By Weight (kg)', 'By Quantity']) {
    const res = await engine.run({ ...defaultsFor(engine), allocationMethod });
    const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
    assert.equal(rows.length, 3);
    const totalShared = rows.reduce((s, r) => s + Number(r.AllocatedSharedCosts), 0);
    // 1450 + 180 + 420 + 250 = 2300
    assert.ok(Math.abs(totalShared - 2300) < 0.05, `${allocationMethod} allocated ${totalShared}`);
  }
});

test('6. vendor-rfp-scoring-matrix normalizes weights, ranks vendors, and validates bounds', async () => {
  const engine = businessOpsBatch2['vendor-rfp-scoring-matrix'];
  const res = engine.run(defaultsFor(engine));
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 3);
  assert.equal(Number(rows[0].Rank), 1);
  assert.equal(Number(rows[0].GapToFirst), 0);
  assert.ok(Number(rows[0].WeightedScore) >= Number(rows[1].WeightedScore));

  assert.throws(() => engine.run({ ...defaultsFor(engine), maxScale: 5 }), /between 0 and 5/);
});

test('7. utilization-capacity-planner computes utilization, realization, margin, and needsFile', async () => {
  const engine = businessOpsBatch2['utilization-capacity-planner'];
  assert.equal(engine.needsFile({ teamCsv: '', file: [] }), true);

  const res = await engine.run({
    teamCsv: 'Member,Role,CapacityHours,BillableHours,BilledHours,BillRate,CostRate\nAlex,Dev,100,80,72,200,80',
    targetUtilizationPct: 75,
    file: [],
  });
  assert.match(res[0].text, /Utilization 80\.00% \(target 75%\) \| Realization 90\.00%/);
  // Revenue = 72 * 200 = 14400; Cost = 100 * 80 = 8000; GP = 6400
  assert.match(res[0].text, /Revenue: \$14,400\.00 \| Delivery Cost: \$8,000\.00 \| Gross Profit: \$6,400\.00/);
});

test('8. sla-uptime-calculator computes error budget and SLA met/breached status', async () => {
  const engine = businessOpsBatch2['sla-uptime-calculator'];
  // 99.9% over 30 days = 43.2 minutes budget
  const metRes = engine.run({ slaTargetPct: 99.9, window: 'Month (30 days)', customDays: 30, outageMinutes: 21.6 });
  const metJson = JSON.parse(await readDownloadText(metRes));
  assert.equal(metJson.errorBudgetMinutes, 43.2);
  assert.equal(metJson.budgetConsumedPct, 50);
  assert.equal(metJson.slaMet, true);

  const breachRes = engine.run({ slaTargetPct: 99.9, window: 'Month (30 days)', customDays: 30, outageMinutes: 60 });
  const breachJson = JSON.parse(await readDownloadText(breachRes));
  assert.equal(breachJson.slaMet, false);
  assert.ok(breachJson.remainingBudgetMinutes < 0);
});

test('9. nps-csat-calculator computes NPS from counts and from raw 0–10 scores', async () => {
  const engine = businessOpsBatch2['nps-csat-calculator'];
  const res = engine.run(defaultsFor(engine));
  const json = JSON.parse(await readDownloadText(res));
  assert.equal(json.nps, 47); // 62% - 15% = +47
  assert.equal(json.csatPct, 84);

  const rawRes = engine.run({ ...defaultsFor(engine), rawScores: '10, 9, 8, 6, 10' });
  const rawJson = JSON.parse(await readDownloadText(rawRes));
  // 3 promoters (60%), 1 passive (20%), 1 detractor (20%) => NPS = +40
  assert.equal(rawJson.nps, 40);
  assert.equal(rawJson.averageScore, 8.6);

  assert.throws(() => engine.run({ ...defaultsFor(engine), rawScores: '11, 9' }), /integer from 0 to 10/);
});

test('10. aba-routing-validator verifies Federal Reserve checksums and Fed districts', async () => {
  const engine = businessOpsBatch2['aba-routing-validator'];
  const res = engine.run({ routingNumbers: '021000021\n121000358\n021000022\n991000021' });
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows[0].Valid, 'YES');
  assert.equal(rows[0].FedDistrict, '02 New York');
  assert.equal(rows[1].Valid, 'YES');
  assert.equal(rows[1].FedDistrict, '12 San Francisco');
  assert.equal(rows[2].Valid, 'NO'); // bad checksum
  assert.equal(rows[3].Valid, 'NO'); // invalid prefix 99
});

test('11. commercial-invoice-generator outputs a valid PDF and line-item CSV', async () => {
  const engine = businessOpsBatch2['commercial-invoice-generator'];
  const res = await engine.run(defaultsFor(engine));
  assert.match(res[0].text, /Commercial Invoice CI-2026-1042/);
  // Subtotal = 200*14.5 + 200*2.25 + 100*4.8 = 2900 + 450 + 480 = 3830; + 320 + 45 = 4195
  assert.match(res[0].text, /Declared Total: USD 4195\.00/);

  const pdfItem = res.find(item => item.name === 'commercial-invoice.pdf');
  assert.ok(pdfItem && pdfItem.blob);
  const bytes = new Uint8Array(await pdfItem.blob.arrayBuffer());
  const header = new TextDecoder().decode(bytes.slice(0, 5));
  assert.equal(header, '%PDF-');

  const csvRows = Papa.parse(await readDownloadText(res, '.csv'), { header: true, skipEmptyLines: true }).data;
  assert.equal(csvRows.length, 3);
  await assert.rejects(() => engine.run({ ...defaultsFor(engine), exporterName: '' }), /required/);
});

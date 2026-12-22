import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { businessFinanceBatch1 } from '../src/engines/business-finance-batch1.js';
import { toolsBySlug } from '../src/catalog.js';
import { loadEngine } from '../src/engine-registry.js';
import { engineRegistration, validateArgs } from '../src/webmcp.js';

const BATCH1_SLUGS = [
  'cap-table-simulator',
  'cash-flow-runway-planner',
  'saas-unit-economics',
  'mrr-waterfall',
  'npv-irr-calculator',
  'asset-depreciation-schedule',
  'financial-ratio-analyzer',
  'ar-aging-report',
  'bank-reconciliation',
  'budget-variance-analyzer',
  'three-way-invoice-match',
];

function defaultsFor(engine) {
  return Object.fromEntries(
    engine.fields.map(f => [f.name, f.type === 'file' ? [] : f.default ?? (f.type === 'checkbox' ? false : '')]),
  );
}

async function readDownloadText(result) {
  const fileItem = result.find(item => item.blob);
  assert.ok(fileItem, 'Expected a downloadable blob in tool output');
  return await fileItem.blob.text();
}

test('all 11 Batch 1 tools are registered in catalog, engine-registry, and valid WebMCP schemas', async () => {
  for (const slug of BATCH1_SLUGS) {
    const tool = toolsBySlug[slug];
    assert.ok(tool, `Missing catalog entry for ${slug}`);
    assert.equal(tool.category, 'business', `${slug} should be in business category`);
    const loaded = await loadEngine(tool);
    assert.ok(loaded && typeof loaded.run === 'function', `Engine failed to load for ${slug}`);
    const reg = engineRegistration(tool, loaded.fields);
    assert.equal(reg.definition.name, slug.replaceAll('-', '_'));
    assert.equal(reg.definition.inputSchema.additionalProperties, false);
    assert.equal(reg.definition.annotations.untrustedContentHint, true);
    // Validate empty args pass schema validation (all fields have defaults or are optional)
    assert.deepEqual(validateArgs({}, reg.definition.inputSchema), {});
    assert.throws(() => validateArgs({ __unknown__: 1 }, reg.definition.inputSchema), /Unknown input/);
  }
});

test('1. cap-table-simulator models SAFE conversion, option pool, dilution, and exit proceeds', async () => {
  const engine = businessFinanceBatch1['cap-table-simulator'];
  const res = engine.run(defaultsFor(engine));
  assert.match(res[0].text, /Post-Money Valuation: \$15,000,000\.00/);
  assert.match(res[0].text, /SAFE Conversion:/);
  const csv = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  const totalPct = csv.reduce((s, r) => s + Number(r.PostOwnershipPct), 0);
  assert.ok(Math.abs(totalPct - 100) < 0.05, `Expected ~100% ownership, got ${totalPct}`);
  const investor = csv.find(r => r.Name === 'New Round Investors');
  assert.ok(investor && Math.abs(Number(investor.PostOwnershipPct) - 20) < 0.05);
  const pool = csv.find(r => r.Name === 'Unallocated Option Pool');
  assert.ok(pool && Math.abs(Number(pool.PostOwnershipPct) - 10) < 0.05);

  // Invalid: investor + pool >= 100%
  assert.throws(() => engine.run({ ...defaultsFor(engine), preMoney: 1000, investment: 9000, optionPoolPercent: 15 }), /below 100%/);
});

test('2. cash-flow-runway-planner calculates weekly cash balances, shortfall, and one-offs', async () => {
  const engine = businessFinanceBatch1['cash-flow-runway-planner'];
  const res = engine.run(defaultsFor(engine));
  assert.match(res[0].text, /Starting Cash: \$250,000\.00/);
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 13);
  assert.equal(Number(rows[3].OneOffs), -8500);
  assert.equal(Number(rows[7].OneOffs), 25000);

  // Shortfall scenario
  const shortRes = engine.run({
    startingCash: 20_000,
    monthlyRevenue: 5_000,
    monthlyGrowthPct: 0,
    monthlyBurn: 25_000,
    burnGrowthPct: 0,
    horizonWeeks: 13,
    oneOffItems: '',
  });
  assert.match(shortRes[0].text, /Cash runs out in Week 5/);
});

test('3. saas-unit-economics computes exact LTV, CAC payback, NRR, GRR, Magic Number, and Rule of 40', async () => {
  const engine = businessFinanceBatch1['saas-unit-economics'];
  const res = engine.run({
    arpu: 200,
    grossMarginPct: 80,
    monthlyChurnPct: 2,
    monthlyExpansionPct: 3,
    cac: 1600,
    sAndMSpend: 100_000,
    netNewArr: 120_000,
    arrGrowthPct: 50,
    ebitdaMarginPct: -5,
  });
  const json = JSON.parse(await readDownloadText(res));
  assert.equal(json.monthlyContribution, 160);
  assert.equal(json.averageLifetimeMonths, 50);
  assert.equal(json.ltv, 8000);
  assert.equal(json.ltvToCac, 5);
  assert.equal(json.cacPaybackMonths, 10);
  assert.equal(json.saasMagicNumber, 1.2);
  assert.equal(json.ruleOf40Pct, 45);
  assert.ok(json.annualizedNrrPct > 110);
  assert.ok(json.annualizedGrrPct < 80);

  assert.throws(() => engine.run({ ...defaultsFor(engine), monthlyChurnPct: 0 }), /between/);
});

test('4. mrr-waterfall reconciles MRR movements, ARR, Quick Ratio, and needsFile gating', async () => {
  const engine = businessFinanceBatch1['mrr-waterfall'];
  assert.equal(engine.needsFile({ movementsCsv: '', file: [] }), true);
  assert.equal(engine.needsFile({ movementsCsv: 'Month,New\n2026-01,1000', file: [] }), false);

  const res = await engine.run({
    startingMrr: 10_000,
    movementsCsv: 'Month,New,Expansion,Contraction,Churn,Reactivation\n2026-01,2000,500,200,300,100\n2026-02,3000,600,100,400,0',
    file: [],
  });
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 2);
  assert.equal(Number(rows[0].EndingMRR), 12100);
  assert.equal(Number(rows[1].EndingMRR), 15200);
  assert.equal(Number(rows[1].EndingARR), 182400);
  assert.match(res[0].text, /Ending MRR: \$15,200\.00/);
});

test('5. npv-irr-calculator computes NPV, IRR, MIRR, and simple/discounted payback', async () => {
  const engine = businessFinanceBatch1['npv-irr-calculator'];
  const res = engine.run({
    discountRatePct: 10,
    cashFlows: '-1000, 600, 600',
    reinvestRatePct: 10,
  });
  // NPV = -1000 + 600/1.1 + 600/1.21 = 41.3223...
  assert.match(res[0].text, /NPV @ 10\.00%: \$41\.32/);
  // IRR: 600/(1+r) + 600/(1+r)^2 = 1000 -> r ≈ 13.0662%
  assert.match(res[0].text, /IRR: 13\.07%/);

  assert.throws(() => engine.run({ discountRatePct: 10, cashFlows: '-1000', reinvestRatePct: 10 }), /at least 2/);
});

test('6. asset-depreciation-schedule supports all 4 methods and lands cleanly on salvage value', async () => {
  const engine = businessFinanceBatch1['asset-depreciation-schedule'];
  for (const method of ['Straight-Line', 'Double Declining Balance', "Sum-of-the-Years'-Digits", 'Units of Production']) {
    const res = engine.run({ ...defaultsFor(engine), method });
    const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
    assert.equal(rows.length, 5, `${method} should have 5 rows`);
    assert.equal(Number(rows[rows.length - 1].EndingBookValue), 5000, `${method} should end at salvage value`);
    const totalDep = rows.reduce((s, r) => s + Number(r.DepreciationExpense), 0);
    assert.ok(Math.abs(totalDep - 45_000) < 0.05, `${method} total depreciation should be 45,000`);
  }
  assert.throws(() => engine.run({ ...defaultsFor(engine), cost: 5000, salvageValue: 5000 }), /less than asset cost/);
});

test('7. financial-ratio-analyzer computes ratios and handles zero denominators safely', async () => {
  const engine = businessFinanceBatch1['financial-ratio-analyzer'];
  const res = engine.run(defaultsFor(engine));
  const json = JSON.parse(await readDownloadText(res));
  assert.equal(json.profitability.grossMarginPct, 60);
  assert.equal(json.liquidity.currentRatio, 2);
  assert.equal(json.liquidity.workingCapital, 210_000);

  // Zero denominators should not throw or produce NaN/Infinity
  const zeroRes = engine.run({
    revenue: 0, cogs: 0, operatingIncome: 0, netIncome: 0,
    totalAssets: 0, currentAssets: 0, cash: 0, inventory: 0,
    accountsReceivable: 0, totalLiabilities: 0, currentLiabilities: 0,
    accountsPayable: 0, shareholdersEquity: 0,
  });
  assert.match(zeroRes[0].text, /N\/A/);
});

test('8. ar-aging-report buckets open invoices accurately and respects includePaid & needsFile', async () => {
  const engine = businessFinanceBatch1['ar-aging-report'];
  assert.equal(engine.needsFile({ invoicesCsv: '', file: [] }), true);

  const res = await engine.run(defaultsFor(engine));
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 5); // Paid invoice excluded by default
  const byInv = Object.fromEntries(rows.map(r => [r.Invoice, r.Bucket]));
  assert.equal(byInv['INV-1001'], 'Current');
  assert.equal(byInv['INV-1002'], '1-30');
  assert.equal(byInv['INV-1003'], '31-60');
  assert.equal(byInv['INV-1004'], '61-90');
  assert.equal(byInv['INV-1005'], '90+');

  const resWithPaid = await engine.run({ ...defaultsFor(engine), includePaid: true });
  const rowsWithPaid = Papa.parse(await readDownloadText(resWithPaid), { header: true, skipEmptyLines: true }).data;
  assert.equal(rowsWithPaid.length, 6);

  await assert.rejects(() => engine.run({ ...defaultsFor(engine), asOfDate: '21-12-2026' }), /YYYY-MM-DD/);
});

test('9. bank-reconciliation matches references/dates and isolates bank-only and ledger-only items', async () => {
  const engine = businessFinanceBatch1['bank-reconciliation'];
  assert.equal(engine.needsFile({ bankCsv: '', ledgerCsv: 'Date,Amount\n2026-12-01,10', bankFile: [], ledgerFile: [] }), true);
  assert.equal(engine.needsFile({ bankCsv: 'a', ledgerCsv: 'b', bankFile: [], ledgerFile: [] }), false);

  const res = await engine.run(defaultsFor(engine));
  assert.match(res[0].text, /Matched: 3 \| Bank-Only \(unrecorded\): 1 \(-\$35\.00\) \| Ledger-Only \(outstanding\): 1 \(-\$620\.00\)/);
  assert.match(res[0].text, /Unexplained residual: \$0\.00/);
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.filter(r => r.Status === 'MATCHED').length, 3);
  assert.equal(rows.filter(r => r.Status === 'BANK_ONLY').length, 1);
  assert.equal(rows.filter(r => r.Status === 'LEDGER_ONLY').length, 1);
});

test('10. budget-variance-analyzer applies Revenue vs Expense favorability and materiality threshold', async () => {
  const engine = businessFinanceBatch1['budget-variance-analyzer'];
  assert.equal(engine.needsFile({ budgetCsv: '', file: [] }), true);

  const res = await engine.run(defaultsFor(engine));
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  const subs = rows.find(r => r.Category === 'Subscriptions');
  assert.equal(subs.Status, 'Favorable');
  assert.equal(subs.Material, 'YES');
  const cloud = rows.find(r => r.Category === 'Cloud Hosting');
  assert.equal(cloud.Status, 'Unfavorable');
  assert.equal(cloud.Material, 'YES');
  const ads = rows.find(r => r.Category === 'Paid Ads');
  assert.equal(ads.Status, 'Favorable');
  assert.equal(ads.Material, 'YES');
  const salaries = rows.find(r => r.Category === 'Salaries');
  assert.equal(salaries.Status, 'On Budget');
  assert.equal(salaries.Material, 'No');
});

test('11. three-way-invoice-match catches quantity overbilling and unit price variances', async () => {
  const engine = businessFinanceBatch1['three-way-invoice-match'];
  const res = engine.run(defaultsFor(engine));
  assert.match(res[0].text, /Lines Checked: 3 \| Matched: 1 \| Exceptions: 2/);
  const rows = Papa.parse(await readDownloadText(res), { header: true, skipEmptyLines: true }).data;
  const bySku = Object.fromEntries(rows.map(r => [r.SKU, r]));
  assert.equal(bySku['WIDGET-A'].Status, 'MATCHED'); // 12.10 vs 12.00 = 0.83% <= 2%
  assert.match(bySku['BOLT-B'].Status, /QTY_OVERBILLED/); // billed 500 vs received 460 -> $20 exposure
  assert.equal(Number(bySku['BOLT-B'].Exposure), 20);
  assert.match(bySku['MOTOR-C'].Status, /PRICE_VARIANCE/); // 265 vs 240 = 10.4% > 2% -> $250 exposure
  assert.equal(Number(bySku['MOTOR-C'].Exposure), 250);
});

import Papa from 'papaparse';
import { area, files, number, output, pick, text } from './common.js';

const money = (value, symbol = '$') => {
  const n = Object.is(value, -0) || Math.abs(value) < 1e-9 ? 0 : value;
  const sign = n < 0 ? '-' : '';
  return `${sign}${symbol}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const pct = (value, digits = 2) => `${(Object.is(value, -0) ? 0 : value).toFixed(digits)}%`;
const num = (value, digits = 2) => {
  const n = Object.is(value, -0) || Math.abs(value) < 1e-9 ? 0 : value;
  return Number(n.toFixed(digits)).toLocaleString('en-US', { maximumFractionDigits: digits });
};

function requireFinite(value, label, { min = -Infinity, max = Infinity } = {}) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[$,%\s,]/g, ''));
  if (!Number.isFinite(n)) throw new Error(`${label} must be a valid number.`);
  if (n < min || n > max) throw new Error(`${label} must be between ${min} and ${max}.`);
  return n;
}

function parseNumCell(raw, label) {
  const cleaned = String(raw ?? '').trim().replace(/[$,%\s,]/g, '');
  if (!cleaned) throw new Error(`Missing numeric value for ${label}.`);
  const n = Number(cleaned);
  if (!Number.isFinite(n)) throw new Error(`Invalid number "${raw}" for ${label}.`);
  return n;
}

function parseCsvRows(raw, label = 'CSV') {
  const source = String(raw ?? '').trim();
  if (!source) throw new Error(`Provide ${label} data.`);
  const parsed = Papa.parse(source, { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.trim() });
  if (parsed.errors?.length && !parsed.data?.length) {
    throw new Error(`${label} parse error: ${parsed.errors[0].message}`);
  }
  const rows = parsed.data.filter(row => Object.values(row).some(v => String(v ?? '').trim() !== ''));
  if (!rows.length) throw new Error(`${label} must include a header row and at least one data row.`);
  return rows;
}

function pickField(row, candidates) {
  const map = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase().replace(/[^a-z0-9]/g, ''), v]));
  for (const key of candidates) {
    const hit = map.get(key.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (hit !== undefined && String(hit).trim() !== '') return String(hit).trim();
  }
  return '';
}

async function resolveCsvInput(pasted, fileList, label) {
  if (fileList?.length) return await fileList[0].text();
  if (String(pasted ?? '').trim()) return pasted;
  throw new Error(`Paste ${label} CSV or select a local CSV file.`);
}

function csvReport(filename, summaryLines, rows) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, Papa.unparse(rows) + '\n', 'text/csv'),
  ];
}

function jsonReport(filename, summaryLines, data) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, JSON.stringify(data, null, 2) + '\n', 'application/json'),
  ];
}

// Accurate Abramowitz & Stegun 7.1.26 error function & normal CDF
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}
const normalCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));

const Z_BY_CONFIDENCE = { '90%': 1.6448536, '95%': 1.959964, '99%': 2.5758293 };
const Z_BY_POWER = { '80%': 0.8416212, '85%': 1.0364334, '90%': 1.2815516, '95%': 1.6448536 };
const Z_BY_SERVICE = { '90%': 1.2815516, '95%': 1.6448536, '98%': 2.0537489, '99%': 2.3263479, '99.5%': 2.5758293 };

// 1. Weighted Sales Pipeline & Quota Coverage Forecaster
const SAMPLE_PIPELINE_CSV = `Deal,Owner,Stage,Amount,ProbabilityPct,CloseMonth
Acme Enterprise,Maya,Negotiation,85000,75,2027-01
Northwind Expansion,Maya,Proposal,42000,50,2027-01
Globex Platform,Devon,Discovery,120000,20,2027-02
Initech Renewal,Priya,Commit,55000,90,2027-01
Umbrella Global,Devon,Proposal,68000,45,2027-02
Soylent Starter,Priya,Qualification,24000,15,2027-03`;

const salesPipelineForecast = {
  action: 'Forecast Pipeline',
  fields: [
    number('quota', 'Target sales quota ($)', 200_000, 1, 1e12),
    area('dealsCsv', 'Opportunities (CSV: Deal,Owner,Stage,Amount,ProbabilityPct,CloseMonth)', SAMPLE_PIPELINE_CSV),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.dealsCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const quota = requireFinite(values.quota, 'Target sales quota', { min: 1 });
    const rawCsv = await resolveCsvInput(values.dealsCsv, values.file, 'Sales pipeline');
    const rows = parseCsvRows(rawCsv, 'Sales pipeline CSV');

    let totalUnweighted = 0;
    let totalWeighted = 0;
    const byMonth = new Map();
    const byStage = new Map();

    const out = rows.map((row, idx) => {
      const deal = pickField(row, ['deal', 'opportunity', 'name', 'account']) || `Deal ${idx + 1}`;
      const owner = pickField(row, ['owner', 'rep', 'ae']) || 'Unassigned';
      const stage = pickField(row, ['stage', 'status']) || 'Open';
      const amount = parseNumCell(pickField(row, ['amount', 'value', 'arr', 'acv']), `${deal} Amount`);
      if (amount < 0) throw new Error(`Amount for "${deal}" cannot be negative.`);
      const prob = parseNumCell(pickField(row, ['probabilitypct', 'probability', 'prob', 'winrate']), `${deal} ProbabilityPct`);
      if (prob < 0 || prob > 100) throw new Error(`Probability for "${deal}" must be between 0 and 100.`);
      const closeMonth = pickField(row, ['closemonth', 'month', 'closedate']) || 'Unspecified';

      const weighted = amount * (prob / 100);
      totalUnweighted += amount;
      totalWeighted += weighted;

      const m = byMonth.get(closeMonth) ?? { unweighted: 0, weighted: 0, count: 0 };
      m.unweighted += amount; m.weighted += weighted; m.count += 1;
      byMonth.set(closeMonth, m);

      const s = byStage.get(stage) ?? { unweighted: 0, weighted: 0, count: 0 };
      s.unweighted += amount; s.weighted += weighted; s.count += 1;
      byStage.set(stage, s);

      return {
        Deal: deal,
        Owner: owner,
        Stage: stage,
        CloseMonth: closeMonth,
        Amount: amount.toFixed(2),
        ProbabilityPct: prob.toFixed(1),
        WeightedAmount: weighted.toFixed(2),
      };
    });

    const rawCoverage = totalUnweighted / quota;
    const weightedAttainment = (totalWeighted / quota) * 100;
    const gap = quota - totalWeighted;
    const monthLines = [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([m, v]) => `  ${m}: ${money(v.weighted)} weighted (${money(v.unweighted)} raw, ${v.count} deal${v.count === 1 ? '' : 's'})`);

    const summary = [
      `Deals: ${out.length} | Unweighted Pipeline: ${money(totalUnweighted)} | Weighted Forecast: ${money(totalWeighted)}`,
      `Quota: ${money(quota)} | Raw Coverage: ${rawCoverage.toFixed(2)}x | Weighted Attainment: ${pct(weightedAttainment)}`,
      gap > 0 ? `Gap to Quota: ${money(gap)} shortfall` : `Quota Surplus: ${money(-gap)} above target`,
      'Forecast by Month:',
      ...monthLines,
    ];
    return csvReport('sales-pipeline-forecast.csv', summary, out);
  },
};

// 2. A/B Test Sample Size & Statistical Significance Calculator
const abTestPlanner = {
  action: 'Analyze A/B Test',
  fields: [
    pick('mode', 'Mode', ['Evaluate Results (Significance)', 'Plan Sample Size']),
    pick('confidence', 'Confidence level', ['95%', '90%', '99%']),
    number('controlVisitors', 'Control visitors (Evaluate mode)', 5000, 1, 1e9, 1),
    number('controlConversions', 'Control conversions (Evaluate mode)', 250, 0, 1e9, 1),
    number('variantVisitors', 'Variant visitors (Evaluate mode)', 5000, 1, 1e9, 1),
    number('variantConversions', 'Variant conversions (Evaluate mode)', 295, 0, 1e9, 1),
    number('baselineRatePct', 'Baseline conversion rate % (Plan mode)', 5, 0.01, 99.99),
    number('mdeRelativePct', 'Minimum detectable relative lift % (Plan mode)', 15, 0.5, 500),
    pick('power', 'Statistical power (Plan mode)', ['80%', '85%', '90%', '95%']),
    number('dailyTraffic', 'Daily total traffic across both variants (Plan mode)', 2000, 1, 1e9, 1),
  ],
  run(values) {
    const mode = values.mode || 'Evaluate Results (Significance)';
    const confidence = values.confidence || '95%';
    const zAlpha = Z_BY_CONFIDENCE[confidence];
    if (!zAlpha) throw new Error('Unsupported confidence level.');

    if (mode === 'Plan Sample Size') {
      const p1 = requireFinite(values.baselineRatePct, 'Baseline conversion rate %', { min: 0.01, max: 99.99 }) / 100;
      const mdeRel = requireFinite(values.mdeRelativePct, 'Minimum detectable lift %', { min: 0.5, max: 500 }) / 100;
      const p2 = p1 * (1 + mdeRel);
      if (p2 >= 1) throw new Error('Target variant conversion rate exceeds 100%. Reduce baseline rate or MDE.');
      const zBeta = Z_BY_POWER[values.power || '80%'];
      const dailyTraffic = Math.round(requireFinite(values.dailyTraffic, 'Daily traffic', { min: 1 }));

      const pBar = (p1 + p2) / 2;
      const numTerm = zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) + zBeta * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
      const perVariant = Math.ceil((numTerm * numTerm) / Math.pow(p2 - p1, 2));
      const totalSample = perVariant * 2;
      const estDays = Math.ceil(totalSample / dailyTraffic);

      const data = {
        mode: 'sample_size',
        confidence,
        power: values.power || '80%',
        baselineRatePct: Number((p1 * 100).toFixed(3)),
        targetRatePct: Number((p2 * 100).toFixed(3)),
        mdeRelativePct: Number((mdeRel * 100).toFixed(2)),
        samplePerVariant: perVariant,
        totalSampleSize: totalSample,
        estimatedDays: estDays,
      };
      const summary = [
        `Required Sample Size: ${num(perVariant, 0)} per variant (${num(totalSample, 0)} total)`,
        `Baseline: ${pct(p1 * 100)} → Target: ${pct(p2 * 100)} (+${pct(mdeRel * 100)} relative MDE)`,
        `Confidence: ${confidence} | Power: ${values.power || '80%'} | Est. Duration: ${estDays} day(s) @ ${num(dailyTraffic, 0)}/day`,
      ];
      return jsonReport('ab-test-plan.json', summary, data);
    }

    const n1 = Math.round(requireFinite(values.controlVisitors, 'Control visitors', { min: 1 }));
    const c1 = Math.round(requireFinite(values.controlConversions, 'Control conversions', { min: 0, max: n1 }));
    const n2 = Math.round(requireFinite(values.variantVisitors, 'Variant visitors', { min: 1 }));
    const c2 = Math.round(requireFinite(values.variantConversions, 'Variant conversions', { min: 0, max: n2 }));

    const p1 = c1 / n1;
    const p2 = c2 / n2;
    const diff = p2 - p1;
    const relLift = p1 > 0 ? (diff / p1) * 100 : null;
    const pooled = (c1 + c2) / (n1 + n2);
    const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
    const seUnpooled = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2);
    const zScore = sePooled > 0 ? diff / sePooled : 0;
    const pValue = sePooled > 0 ? Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(zScore))))) : 1;
    const alpha = 1 - Number(confidence.replace('%', '')) / 100;
    const significant = pValue < alpha;
    const ciLow = (diff - zAlpha * seUnpooled) * 100;
    const ciHigh = (diff + zAlpha * seUnpooled) * 100;

    const data = {
      mode: 'evaluate',
      confidence,
      controlRatePct: Number((p1 * 100).toFixed(3)),
      variantRatePct: Number((p2 * 100).toFixed(3)),
      absoluteLiftPp: Number((diff * 100).toFixed(3)),
      relativeLiftPct: relLift === null ? null : Number(relLift.toFixed(2)),
      zScore: Number(zScore.toFixed(4)),
      pValue: Number(pValue.toFixed(6)),
      significant,
      confidenceIntervalPp: [Number(ciLow.toFixed(3)), Number(ciHigh.toFixed(3))],
    };
    const summary = [
      `Control: ${pct(p1 * 100)} (${c1}/${n1}) | Variant: ${pct(p2 * 100)} (${c2}/${n2})`,
      `Lift: ${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(2)} pp (${relLift === null ? 'N/A' : (relLift >= 0 ? '+' : '') + relLift.toFixed(2) + '% relative'})`,
      `z = ${zScore.toFixed(3)} | Two-tailed p = ${pValue.toFixed(5)} | ${confidence} CI: [${ciLow.toFixed(2)} pp, ${ciHigh.toFixed(2)} pp]`,
      `Result: ${significant ? `Statistically significant at ${confidence} (${diff > 0 ? 'Variant wins' : 'Control wins'})` : `Not statistically significant at ${confidence}`}`,
    ];
    return jsonReport('ab-test-results.json', summary, data);
  },
};

// 3. SaaS & Product Pricing Tier Margin Modeler
const SAMPLE_TIERS_CSV = `Tier,MonthlyPrice,MixPct,UnitCost,PaymentFeePct,SupportCost
Starter,29,55,4.50,2.9,3.00
Growth,99,35,12.00,2.9,8.50
Scale,299,10,32.00,2.9,22.00`;

const pricingTierMarginModeler = {
  action: 'Model Pricing Tiers',
  fields: [
    number('totalCustomers', 'Total paying customers', 400, 1, 1e9, 1),
    number('fixedMonthlyCost', 'Fixed monthly operating overhead ($)', 18_000, 0, 1e12),
    area('tiersCsv', 'Pricing tiers (CSV: Tier,MonthlyPrice,MixPct,UnitCost,PaymentFeePct,SupportCost)', SAMPLE_TIERS_CSV),
  ],
  run(values) {
    const totalCust = Math.round(requireFinite(values.totalCustomers, 'Total customers', { min: 1 }));
    const fixedCost = requireFinite(values.fixedMonthlyCost, 'Fixed monthly overhead', { min: 0 });
    const rows = parseCsvRows(values.tiersCsv, 'Pricing tiers CSV');

    const parsed = rows.map((row, idx) => {
      const tier = pickField(row, ['tier', 'plan', 'name']) || `Tier ${idx + 1}`;
      const price = parseNumCell(pickField(row, ['monthlyprice', 'price', 'arpu']), `${tier} MonthlyPrice`);
      const mix = parseNumCell(pickField(row, ['mixpct', 'userspct', 'sharepct', 'mix']), `${tier} MixPct`);
      const unitCost = parseNumCell(pickField(row, ['unitcost', 'cogs', 'infracost']) || '0', `${tier} UnitCost`);
      const feePct = parseNumCell(pickField(row, ['paymentfeepct', 'feepct', 'stripefee']) || '0', `${tier} PaymentFeePct`);
      const support = parseNumCell(pickField(row, ['supportcost', 'support']) || '0', `${tier} SupportCost`);
      if (price < 0 || mix < 0 || unitCost < 0 || feePct < 0 || feePct > 100 || support < 0) {
        throw new Error(`Invalid negative or out-of-range values in tier "${tier}".`);
      }
      return { tier, price, mix, unitCost, feePct, support };
    });

    const mixSum = parsed.reduce((s, r) => s + r.mix, 0);
    if (mixSum <= 0) throw new Error('Tier MixPct values must sum to a positive number.');

    let totalMrr = 0, totalVarCost = 0;
    const out = parsed.map(r => {
      const normShare = r.mix / mixSum;
      const customers = totalCust * normShare;
      const paymentFee = r.price * (r.feePct / 100);
      const varPerCust = r.unitCost + paymentFee + r.support;
      const contribPerCust = r.price - varPerCust;
      const marginPct = r.price > 0 ? (contribPerCust / r.price) * 100 : 0;
      const mrr = customers * r.price;
      const varTotal = customers * varPerCust;
      totalMrr += mrr;
      totalVarCost += varTotal;
      return {
        Tier: r.tier,
        NormalizedMixPct: (normShare * 100).toFixed(1),
        Customers: customers.toFixed(1),
        MonthlyPrice: r.price.toFixed(2),
        VariableCostPerCust: varPerCust.toFixed(2),
        ContributionPerCust: contribPerCust.toFixed(2),
        GrossMarginPct: marginPct.toFixed(2),
        TierMRR: mrr.toFixed(2),
        TierGrossProfit: (mrr - varTotal).toFixed(2),
      };
    });

    const grossProfit = totalMrr - totalVarCost;
    const blendedGrossMargin = totalMrr > 0 ? (grossProfit / totalMrr) * 100 : 0;
    const blendedArpu = totalMrr / totalCust;
    const blendedContribPerCust = grossProfit / totalCust;
    const netProfit = grossProfit - fixedCost;
    const breakEvenCust = blendedContribPerCust > 0 ? Math.ceil(fixedCost / blendedContribPerCust) : null;

    const summary = [
      `Blended ARPU: ${money(blendedArpu)} | Total MRR: ${money(totalMrr)} | ARR: ${money(totalMrr * 12)}`,
      `Gross Profit: ${money(grossProfit)} (${pct(blendedGrossMargin)} blended margin) | Variable Costs: ${money(totalVarCost)}`,
      `Net Operating Profit (after ${money(fixedCost)} fixed): ${money(netProfit)} (${pct(totalMrr > 0 ? (netProfit / totalMrr) * 100 : 0)})`,
      `Break-Even Customers: ${breakEvenCust === null ? 'Not achievable (negative unit contribution)' : num(breakEvenCust, 0)}`,
    ];
    return csvReport('pricing-tier-model.csv', summary, out);
  },
};

// 4. Inventory Reorder Point, Safety Stock & EOQ Planner
const inventoryReorderPlanner = {
  action: 'Plan Reorder & EOQ',
  fields: [
    text('skuName', 'SKU / Product name', 'WIDGET-PRO-100'),
    number('dailyDemand', 'Average daily demand (units/day)', 45, 0.01, 1e8),
    number('demandStdDev', 'Daily demand std. deviation (units/day)', 12, 0, 1e8),
    number('leadTimeDays', 'Supplier lead time (days)', 14, 0.1, 365),
    number('leadTimeStdDev', 'Lead time std. deviation (days)', 2, 0, 180),
    pick('serviceLevel', 'Target cycle service level', ['95%', '90%', '98%', '99%', '99.5%']),
    number('orderCost', 'Fixed cost per purchase order ($)', 150, 0.01, 1e9),
    number('holdingCostPerUnitYear', 'Annual holding cost per unit ($/unit/yr)', 6.5, 0.01, 1e9),
    number('onHandQty', 'Current on-hand inventory (units, optional)', 820, 0, 1e9, 1),
  ],
  run(values) {
    const sku = String(values.skuName || 'SKU').trim();
    const d = requireFinite(values.dailyDemand, 'Daily demand', { min: 0.01 });
    const sdD = requireFinite(values.demandStdDev ?? 0, 'Demand std. dev.', { min: 0 });
    const L = requireFinite(values.leadTimeDays, 'Lead time (days)', { min: 0.1, max: 365 });
    const sdL = requireFinite(values.leadTimeStdDev ?? 0, 'Lead time std. dev.', { min: 0, max: 180 });
    const z = Z_BY_SERVICE[values.serviceLevel || '95%'];
    const S = requireFinite(values.orderCost, 'Order cost', { min: 0.01 });
    const H = requireFinite(values.holdingCostPerUnitYear, 'Annual holding cost', { min: 0.01 });
    const onHand = requireFinite(values.onHandQty ?? 0, 'Current on-hand qty', { min: 0 });

    const annualDemand = d * 365;
    const eoq = Math.sqrt((2 * annualDemand * S) / H);
    const leadTimeDemand = d * L;
    const safetyStock = z * Math.sqrt(L * sdD * sdD + d * d * sdL * sdL);
    const rop = leadTimeDemand + safetyStock;
    const ordersPerYear = annualDemand / eoq;
    const daysBetweenOrders = 365 / ordersPerYear;
    const annualOrderCost = ordersPerYear * S;
    const annualHoldCost = (eoq / 2 + safetyStock) * H;
    const daysOfCover = onHand / d;
    const orderNow = onHand <= rop;

    const data = {
      sku,
      serviceLevel: values.serviceLevel || '95%',
      annualDemand: Math.round(annualDemand),
      eoq: Math.round(eoq),
      safetyStock: Math.ceil(safetyStock),
      reorderPoint: Math.ceil(rop),
      leadTimeDemand: Math.ceil(leadTimeDemand),
      ordersPerYear: Number(ordersPerYear.toFixed(2)),
      daysBetweenOrders: Number(daysBetweenOrders.toFixed(1)),
      annualOrderingCost: Number(annualOrderCost.toFixed(2)),
      annualHoldingCost: Number(annualHoldCost.toFixed(2)),
      onHandQty: onHand,
      daysOfCover: Number(daysOfCover.toFixed(1)),
      reorderStatus: orderNow ? 'REORDER_NOW' : 'OK',
    };

    const summary = [
      `SKU: ${sku} | Reorder Point (ROP): ${num(Math.ceil(rop), 0)} units | Safety Stock: ${num(Math.ceil(safetyStock), 0)} units (${values.serviceLevel || '95%'} SL)`,
      `EOQ: ${num(Math.round(eoq), 0)} units/order (~${ordersPerYear.toFixed(1)} orders/yr, every ${daysBetweenOrders.toFixed(1)} days)`,
      `Annual Costs — Ordering: ${money(annualOrderCost)} | Holding (cycle + safety): ${money(annualHoldCost)} | Total: ${money(annualOrderCost + annualHoldCost)}`,
      `On-Hand: ${num(onHand, 0)} units (${daysOfCover.toFixed(1)} days of cover) → ${orderNow ? 'ACTION: Below ROP — place replenishment order now' : `Healthy (${num(Math.floor(onHand - rop), 0)} units above ROP)`}`,
    ];
    return jsonReport('inventory-reorder-plan.json', summary, data);
  },
};

// 5. Landed Cost & Import Duty / Fee Allocator
const SAMPLE_LANDED_CSV = `SKU,Description,Quantity,UnitFOB,WeightKg,DutyRatePct
SKU-101,Ceramic Mug,500,3.20,0.35,8.5
SKU-102,Travel Tumbler,300,6.50,0.45,6.0
SKU-103,French Press,150,14.00,0.90,4.5`;

const landedCostCalculator = {
  action: 'Allocate Landed Cost',
  fields: [
    area('skusCsv', 'Shipment SKUs (CSV: SKU,Description,Quantity,UnitFOB,WeightKg,DutyRatePct)', SAMPLE_LANDED_CSV),
    pick('allocationMethod', 'Shared cost allocation basis', ['By Value (FOB)', 'By Weight (kg)', 'By Quantity']),
    number('freightCost', 'Freight / shipping ($)', 1450, 0, 1e12),
    number('insuranceCost', 'Cargo insurance ($)', 180, 0, 1e12),
    number('brokerageFees', 'Customs brokerage & port fees ($)', 420, 0, 1e12),
    number('handlingFees', 'Drayage / warehouse handling ($)', 250, 0, 1e12),
    number('targetMarginPct', 'Optional target gross margin % for suggested price', 55, 0, 95),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.skusCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const rawCsv = await resolveCsvInput(values.skusCsv, values.file, 'Shipment SKUs');
    const rows = parseCsvRows(rawCsv, 'Shipment SKUs CSV');
    const freight = requireFinite(values.freightCost ?? 0, 'Freight cost', { min: 0 });
    const insurance = requireFinite(values.insuranceCost ?? 0, 'Insurance cost', { min: 0 });
    const brokerage = requireFinite(values.brokerageFees ?? 0, 'Brokerage fees', { min: 0 });
    const handling = requireFinite(values.handlingFees ?? 0, 'Handling fees', { min: 0 });
    const targetMargin = requireFinite(values.targetMarginPct ?? 0, 'Target margin %', { min: 0, max: 95 });
    const sharedCosts = freight + insurance + brokerage + handling;
    const method = values.allocationMethod || 'By Value (FOB)';

    const items = rows.map((row, idx) => {
      const sku = pickField(row, ['sku', 'code', 'id']) || `SKU-${idx + 1}`;
      const desc = pickField(row, ['description', 'name', 'item']) || sku;
      const qty = parseNumCell(pickField(row, ['quantity', 'qty', 'units']), `${sku} Quantity`);
      const fob = parseNumCell(pickField(row, ['unitfob', 'fob', 'unitcost', 'price']), `${sku} UnitFOB`);
      const wt = parseNumCell(pickField(row, ['weightkg', 'weight', 'unitweight']) || '0', `${sku} WeightKg`);
      const dutyPct = parseNumCell(pickField(row, ['dutyratepct', 'duty', 'tariffpct']) || '0', `${sku} DutyRatePct`);
      if (qty <= 0 || fob < 0 || wt < 0 || dutyPct < 0 || dutyPct > 200) {
        throw new Error(`Invalid values for SKU "${sku}".`);
      }
      return { sku, desc, qty, fob, wt, dutyPct, totalFob: qty * fob, totalWt: qty * wt };
    });

    const totalFob = items.reduce((s, i) => s + i.totalFob, 0);
    const totalWt = items.reduce((s, i) => s + i.totalWt, 0);
    const totalQty = items.reduce((s, i) => s + i.qty, 0);
    const basisTotal = method === 'By Weight (kg)' ? totalWt : method === 'By Quantity' ? totalQty : totalFob;
    if (basisTotal <= 0) throw new Error(`Total allocation basis for "${method}" must be greater than zero.`);

    let totalDuty = 0, totalLanded = 0;
    const out = items.map(item => {
      const basis = method === 'By Weight (kg)' ? item.totalWt : method === 'By Quantity' ? item.qty : item.totalFob;
      const share = basis / basisTotal;
      const allocatedShared = sharedCosts * share;
      const duty = item.totalFob * (item.dutyPct / 100);
      const landedTotal = item.totalFob + duty + allocatedShared;
      const landedUnit = landedTotal / item.qty;
      const upliftPct = item.fob > 0 ? ((landedUnit - item.fob) / item.fob) * 100 : 0;
      const suggestedPrice = targetMargin > 0 ? landedUnit / (1 - targetMargin / 100) : 0;
      totalDuty += duty;
      totalLanded += landedTotal;
      return {
        SKU: item.sku,
        Description: item.desc,
        Quantity: item.qty,
        UnitFOB: item.fob.toFixed(2),
        LineFOB: item.totalFob.toFixed(2),
        DutyAmount: duty.toFixed(2),
        AllocatedSharedCosts: allocatedShared.toFixed(2),
        TotalLandedCost: landedTotal.toFixed(2),
        LandedUnitCost: landedUnit.toFixed(2),
        UpliftPct: upliftPct.toFixed(2),
        ...(targetMargin > 0 ? { SuggestedRetailPrice: suggestedPrice.toFixed(2) } : {}),
      };
    });

    const summary = [
      `SKUs: ${out.length} | Allocation Basis: ${method}`,
      `Total FOB: ${money(totalFob)} | Duties: ${money(totalDuty)} | Shared Costs: ${money(sharedCosts)}`,
      `Total Landed Cost: ${money(totalLanded)} (Avg Uplift: +${pct(totalFob > 0 ? ((totalLanded - totalFob) / totalFob) * 100 : 0)})`,
    ];
    return csvReport('landed-cost-breakdown.csv', summary, out);
  },
};

// 6. Vendor & RFP Weighted Scoring Matrix
const SAMPLE_CRITERIA_CSV = `Criterion,Weight
Security,30
Features,25
Pricing,25
Support,20`;

const SAMPLE_VENDORS_CSV = `Vendor,Security,Features,Pricing,Support
Acme Cloud,9.0,8.5,7.0,8.0
Northwind SaaS,8.0,9.2,8.5,7.5
Globex Enterprise,9.5,7.5,6.0,9.0`;

const vendorRfpScoringMatrix = {
  action: 'Score Vendors',
  fields: [
    area('criteriaCsv', 'Criteria & Weights (CSV: Criterion,Weight)', SAMPLE_CRITERIA_CSV),
    area('vendorsCsv', 'Vendor Scores (CSV: Vendor,<Criterion1>,<Criterion2>,...)', SAMPLE_VENDORS_CSV),
    number('maxScale', 'Maximum score per criterion', 10, 1, 1000),
  ],
  run(values) {
    const maxScale = requireFinite(values.maxScale ?? 10, 'Maximum score', { min: 1, max: 1000 });
    const critRows = parseCsvRows(values.criteriaCsv, 'Criteria CSV');
    const criteria = critRows.map((row, idx) => {
      const name = pickField(row, ['criterion', 'criteria', 'name', 'factor']) || `Criterion ${idx + 1}`;
      const weight = parseNumCell(pickField(row, ['weight', 'pct', 'importance']), `${name} Weight`);
      if (weight <= 0) throw new Error(`Weight for "${name}" must be positive.`);
      return { name, weight };
    });
    const weightSum = criteria.reduce((s, c) => s + c.weight, 0);

    const vendorRows = parseCsvRows(values.vendorsCsv, 'Vendor Scores CSV');
    const scored = vendorRows.map((row, idx) => {
      const vendor = pickField(row, ['vendor', 'supplier', 'bidder', 'name']) || `Vendor ${idx + 1}`;
      let weightedSum = 0;
      const details = {};
      for (const c of criteria) {
        const rawVal = pickField(row, [c.name]);
        if (!rawVal) throw new Error(`Missing score for vendor "${vendor}" on criterion "${c.name}".`);
        const score = parseNumCell(rawVal, `${vendor} / ${c.name}`);
        if (score < 0 || score > maxScale) {
          throw new Error(`Score for "${vendor}" on "${c.name}" must be between 0 and ${maxScale}.`);
        }
        const normWeight = c.weight / weightSum;
        weightedSum += score * normWeight;
        details[c.name] = score;
      }
      return { vendor, weightedScore: weightedSum, pctOfMax: (weightedSum / maxScale) * 100, details };
    });

    scored.sort((a, b) => b.weightedScore - a.weightedScore);
    const topScore = scored[0].weightedScore;
    const out = scored.map((v, i) => ({
      Rank: i + 1,
      Vendor: v.vendor,
      WeightedScore: v.weightedScore.toFixed(3),
      PercentOfMax: v.pctOfMax.toFixed(2),
      GapToFirst: (topScore - v.weightedScore).toFixed(3),
      ...v.details,
    }));

    const summary = [
      `Evaluated ${out.length} vendor(s) across ${criteria.length} weighted criteria (scale 0–${maxScale})`,
      ...out.map(r => `  #${r.Rank} ${r.Vendor}: ${r.WeightedScore}/${maxScale} (${r.PercentOfMax}%)${r.Rank > 1 ? ` [−${r.GapToFirst}]` : ' ★ Winner'}`),
    ];
    return csvReport('vendor-rfp-scores.csv', summary, out);
  },
};

// 7. Agency Utilization, Realization & Team Capacity Planner
const SAMPLE_TEAM_CSV = `Member,Role,CapacityHours,BillableHours,BilledHours,BillRate,CostRate
Elena,Principal,160,118,112,210,95
Marcus,Senior Dev,160,136,130,175,78
Priya,Designer,160,128,124,155,65
Jordan,Analyst,160,104,96,125,52`;

const utilizationCapacityPlanner = {
  action: 'Calculate Utilization',
  fields: [
    area('teamCsv', 'Team Hours (CSV: Member,Role,CapacityHours,BillableHours,BilledHours,BillRate,CostRate)', SAMPLE_TEAM_CSV),
    number('targetUtilizationPct', 'Target billable utilization (%)', 75, 1, 100),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.teamCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const targetUtil = requireFinite(values.targetUtilizationPct ?? 75, 'Target utilization %', { min: 1, max: 100 });
    const rawCsv = await resolveCsvInput(values.teamCsv, values.file, 'Team capacity');
    const rows = parseCsvRows(rawCsv, 'Team capacity CSV');

    let totCap = 0, totBillable = 0, totBilled = 0, totRev = 0, totCost = 0;
    const out = rows.map((row, idx) => {
      const member = pickField(row, ['member', 'name', 'employee']) || `Member ${idx + 1}`;
      const role = pickField(row, ['role', 'title']) || 'Team';
      const cap = parseNumCell(pickField(row, ['capacityhours', 'capacity', 'availablehours', 'weeklyhours']), `${member} CapacityHours`);
      const billable = parseNumCell(pickField(row, ['billablehours', 'workedbillable']), `${member} BillableHours`);
      const billed = parseNumCell(pickField(row, ['billedhours', 'invoicedhours']) || String(billable), `${member} BilledHours`);
      const billRate = parseNumCell(pickField(row, ['billrate', 'rate', 'hourlyrate']), `${member} BillRate`);
      const costRate = parseNumCell(pickField(row, ['costrate', 'cost', 'internalrate']), `${member} CostRate`);
      if (cap <= 0 || billable < 0 || billed < 0 || billRate < 0 || costRate < 0) {
        throw new Error(`Invalid hours or rates for "${member}".`);
      }

      const utilPct = (billable / cap) * 100;
      const realPct = billable > 0 ? (billed / billable) * 100 : 100;
      const rev = billed * billRate;
      const cost = cap * costRate;
      const gp = rev - cost;
      const marginPct = rev > 0 ? (gp / rev) * 100 : 0;
      const effRate = billable > 0 ? rev / billable : 0;
      const spareHours = Math.max(0, cap * (targetUtil / 100) - billable);

      totCap += cap; totBillable += billable; totBilled += billed; totRev += rev; totCost += cost;
      return {
        Member: member,
        Role: role,
        CapacityHours: cap.toFixed(1),
        BillableHours: billable.toFixed(1),
        BilledHours: billed.toFixed(1),
        UtilizationPct: utilPct.toFixed(1),
        RealizationPct: realPct.toFixed(1),
        EffectiveBillRate: effRate.toFixed(2),
        Revenue: rev.toFixed(2),
        DeliveryCost: cost.toFixed(2),
        GrossProfit: gp.toFixed(2),
        GrossMarginPct: marginPct.toFixed(1),
        SpareTargetHours: spareHours.toFixed(1),
      };
    });

    const teamUtil = (totBillable / totCap) * 100;
    const teamReal = totBillable > 0 ? (totBilled / totBillable) * 100 : 100;
    const teamGp = totRev - totCost;
    const teamMargin = totRev > 0 ? (teamGp / totRev) * 100 : 0;
    const summary = [
      `Team (${out.length}): Utilization ${pct(teamUtil)} (target ${targetUtil}%) | Realization ${pct(teamReal)}`,
      `Hours — Capacity: ${num(totCap, 1)}h | Billable: ${num(totBillable, 1)}h | Billed: ${num(totBilled, 1)}h`,
      `Financials — Revenue: ${money(totRev)} | Delivery Cost: ${money(totCost)} | Gross Profit: ${money(teamGp)} (${pct(teamMargin)})`,
    ];
    return csvReport('utilization-capacity-report.csv', summary, out);
  },
};

// 8. SLA Uptime & Error Budget Calculator
function formatDurationMinutes(minutes) {
  const sec = Math.round(minutes * 60);
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

const slaUptimeCalculator = {
  action: 'Calculate SLA Budget',
  fields: [
    number('slaTargetPct', 'SLA uptime target (%)', 99.9, 50, 99.99999),
    pick('window', 'Evaluation window', ['Month (30 days)', 'Quarter (90 days)', 'Year (365 days)', 'Week (7 days)', 'Custom Days']),
    number('customDays', 'Custom window length (days, Custom mode only)', 30, 1, 3650, 1),
    number('outageMinutes', 'Actual outage / downtime in window (minutes)', 18, 0, 1e7),
  ],
  run(values) {
    const target = requireFinite(values.slaTargetPct, 'SLA target %', { min: 50, max: 99.99999 });
    const windowLabel = values.window || 'Month (30 days)';
    const days = windowLabel.startsWith('Week') ? 7
      : windowLabel.startsWith('Month') ? 30
      : windowLabel.startsWith('Quarter') ? 90
      : windowLabel.startsWith('Year') ? 365
      : Math.round(requireFinite(values.customDays, 'Custom days', { min: 1, max: 3650 }));
    const outageMin = requireFinite(values.outageMinutes ?? 0, 'Outage minutes', { min: 0 });

    const windowMinutes = days * 1440;
    const errorFraction = (100 - target) / 100;
    const budgetMin = windowMinutes * errorFraction;
    const remainingMin = budgetMin - outageMin;
    const consumedPct = budgetMin > 0 ? (outageMin / budgetMin) * 100 : (outageMin > 0 ? Infinity : 0);
    const actualUptime = Math.max(0, (1 - outageMin / windowMinutes) * 100);
    const met = outageMin <= budgetMin + 1e-9;

    const allowed = {
      perDayMinutes: Number((1440 * errorFraction).toFixed(3)),
      perWeekMinutes: Number((7 * 1440 * errorFraction).toFixed(3)),
      perMonth30dMinutes: Number((30 * 1440 * errorFraction).toFixed(3)),
      perYear365dMinutes: Number((365 * 1440 * errorFraction).toFixed(3)),
    };
    const data = {
      slaTargetPct: target,
      windowDays: days,
      errorBudgetMinutes: Number(budgetMin.toFixed(3)),
      actualOutageMinutes: outageMin,
      remainingBudgetMinutes: Number(remainingMin.toFixed(3)),
      budgetConsumedPct: Number(consumedPct.toFixed(2)),
      achievedUptimePct: Number(actualUptime.toFixed(5)),
      slaMet: met,
      allowedDowntime: allowed,
    };

    const summary = [
      `SLA Target: ${target}% over ${days}d → Error Budget: ${budgetMin.toFixed(2)} min (${formatDurationMinutes(budgetMin)})`,
      `Actual Outage: ${outageMin.toFixed(2)} min | Achieved Uptime: ${actualUptime.toFixed(4)}% | Status: ${met ? 'MET' : 'BREACHED'}`,
      `Budget Consumed: ${pct(consumedPct)} | ${remainingMin >= 0 ? `Remaining: ${remainingMin.toFixed(2)} min (${formatDurationMinutes(remainingMin)})` : `Over Budget by: ${(-remainingMin).toFixed(2)} min`}`,
      `Allowed Downtime — Daily: ${formatDurationMinutes(allowed.perDayMinutes)} | Monthly (30d): ${formatDurationMinutes(allowed.perMonth30dMinutes)} | Yearly (365d): ${formatDurationMinutes(allowed.perYear365dMinutes)}`,
    ];
    return jsonReport('sla-uptime-report.json', summary, data);
  },
};

// 9. NPS & CSAT Survey Calculator
const npsCsatCalculator = {
  action: 'Calculate NPS & CSAT',
  fields: [
    area('rawScores', 'Optional raw 0–10 NPS scores (comma/newline separated; overrides counts below)', ''),
    number('promoters', 'Promoters (9–10 count)', 62, 0, 1e9, 1),
    number('passives', 'Passives (7–8 count)', 23, 0, 1e9, 1),
    number('detractors', 'Detractors (0–6 count)', 15, 0, 1e9, 1),
    number('csatPositive', 'CSAT positive responses (4–5 on 5-pt scale, optional)', 84, 0, 1e9, 1),
    number('csatTotal', 'CSAT total responses (optional)', 100, 0, 1e9, 1),
  ],
  run(values) {
    let promoters = 0, passives = 0, detractors = 0, avgScore = null;
    const raw = String(values.rawScores ?? '').trim();
    if (raw) {
      const scores = raw.split(/[\s,;]+/).filter(Boolean).map((tok, i) => {
        const s = parseNumCell(tok, `Score #${i + 1}`);
        if (!Number.isInteger(s) || s < 0 || s > 10) throw new Error(`NPS score "${tok}" must be an integer from 0 to 10.`);
        return s;
      });
      if (!scores.length) throw new Error('Enter at least one NPS score.');
      for (const s of scores) {
        if (s >= 9) promoters++;
        else if (s >= 7) passives++;
        else detractors++;
      }
      avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;
    } else {
      promoters = Math.round(requireFinite(values.promoters ?? 0, 'Promoters', { min: 0 }));
      passives = Math.round(requireFinite(values.passives ?? 0, 'Passives', { min: 0 }));
      detractors = Math.round(requireFinite(values.detractors ?? 0, 'Detractors', { min: 0 }));
    }

    const total = promoters + passives + detractors;
    if (total <= 0) throw new Error('Total NPS responses must be greater than zero.');

    const pProm = promoters / total;
    const pPass = passives / total;
    const pDet = detractors / total;
    const nps = (pProm - pDet) * 100;
    // Standard error of NPS = 100 * sqrt(((1 - nps/100)^2 * pProm + (0 - nps/100)^2 * pPass + (-1 - nps/100)^2 * pDet) / N)
    const mean = pProm - pDet;
    const variance = pProm * Math.pow(1 - mean, 2) + pPass * Math.pow(-mean, 2) + pDet * Math.pow(-1 - mean, 2);
    const moe95 = 1.959964 * Math.sqrt(variance / total) * 100;

    const csatTotal = Math.round(requireFinite(values.csatTotal ?? 0, 'CSAT total', { min: 0 }));
    const csatPos = Math.round(requireFinite(values.csatPositive ?? 0, 'CSAT positive', { min: 0 }));
    if (csatPos > csatTotal) throw new Error('CSAT positive responses cannot exceed CSAT total responses.');
    const csatPct = csatTotal > 0 ? (csatPos / csatTotal) * 100 : null;

    const band = nps >= 70 ? 'World-class' : nps >= 50 ? 'Excellent' : nps >= 30 ? 'Great' : nps >= 0 ? 'Good' : 'Needs improvement';
    const data = {
      totalResponses: total,
      promoters, passives, detractors,
      promoterPct: Number((pProm * 100).toFixed(2)),
      passivePct: Number((pPass * 100).toFixed(2)),
      detractorPct: Number((pDet * 100).toFixed(2)),
      nps: Number(nps.toFixed(2)),
      marginOfError95: Number(moe95.toFixed(2)),
      band,
      ...(avgScore !== null ? { averageScore: Number(avgScore.toFixed(2)) } : {}),
      ...(csatPct !== null ? { csatPct: Number(csatPct.toFixed(2)), csatPositive: csatPos, csatTotal } : {}),
    };

    const summary = [
      `NPS: ${nps >= 0 ? '+' : ''}${nps.toFixed(1)} (±${moe95.toFixed(1)} @ 95% CI) — ${band}`,
      `Responses: ${num(total, 0)} | Promoters: ${promoters} (${pct(pProm * 100)}) | Passives: ${passives} (${pct(pPass * 100)}) | Detractors: ${detractors} (${pct(pDet * 100)})`,
      ...(avgScore !== null ? [`Mean 0–10 Score: ${avgScore.toFixed(2)}`] : []),
      ...(csatPct !== null ? [`CSAT: ${pct(csatPct)} (${csatPos}/${csatTotal})`] : []),
    ];
    return jsonReport('nps-csat-report.json', summary, data);
  },
};

// 10. US ABA Routing Number Validator
const FED_DISTRICTS = {
  1: '01 Boston', 2: '02 New York', 3: '03 Philadelphia', 4: '04 Cleveland',
  5: '05 Richmond', 6: '06 Atlanta', 7: '07 Chicago', 8: '08 St. Louis',
  9: '09 Minneapolis', 10: '10 Kansas City', 11: '11 Dallas', 12: '12 San Francisco',
};

function validateSingleAba(raw) {
  const digits = String(raw ?? '').replace(/[\s-]/g, '');
  if (!/^\d{9}$/.test(digits)) {
    return { Input: raw, Normalized: digits, Valid: 'NO', Reason: 'Must be exactly 9 digits', Type: '', FedDistrict: '', CheckDigit: '' };
  }
  const d = digits.split('').map(Number);
  const checksum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  const prefix = Number(digits.slice(0, 2));
  let type = '';
  let districtNum = 0;
  if (prefix >= 1 && prefix <= 12) { type = 'Primary (Federal Reserve)'; districtNum = prefix; }
  else if (prefix === 0) { type = 'US Government'; }
  else if (prefix >= 21 && prefix <= 32) { type = 'Thrift Institution'; districtNum = prefix - 20; }
  else if (prefix >= 61 && prefix <= 72) { type = 'Electronic (ACH)'; districtNum = prefix - 60; }
  else if (prefix === 80) { type = "Traveler's Check"; }

  const reasons = [];
  if (!type) reasons.push(`Invalid routing prefix "${digits.slice(0, 2)}"`);
  if (checksum % 10 !== 0) reasons.push(`Checksum failed (sum ${checksum} mod 10 != 0)`);
  const valid = reasons.length === 0;
  return {
    Input: raw,
    Normalized: digits,
    Valid: valid ? 'YES' : 'NO',
    Reason: valid ? 'OK' : reasons.join('; '),
    Type: type || 'Unknown',
    FedDistrict: districtNum ? FED_DISTRICTS[districtNum] : (prefix === 0 ? 'US Treasury' : 'N/A'),
    CheckDigit: String(d[8]),
  };
}

const abaRoutingValidator = {
  action: 'Validate Routing Numbers',
  fields: [
    area('routingNumbers', 'US ABA routing number(s) (one per line or comma-separated)', '021000021\n121000358\n021000022'),
  ],
  run(values) {
    const tokens = String(values.routingNumbers ?? '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
    if (!tokens.length) throw new Error('Enter at least one 9-digit US ABA routing number.');
    const results = tokens.map(validateSingleAba);
    const validCount = results.filter(r => r.Valid === 'YES').length;
    const summary = [
      `Checked: ${results.length} | Valid: ${validCount} | Invalid: ${results.length - validCount}`,
      ...results.map(r => `  ${r.Normalized || r.Input}: ${r.Valid === 'YES' ? `VALID (${r.Type}, ${r.FedDistrict})` : `INVALID — ${r.Reason}`}`),
    ];
    return csvReport('aba-routing-validation.csv', summary, results);
  },
};

// 11. Customs Commercial Invoice Generator (PDF + CSV)
const SAMPLE_COMM_LINES = `Description,HSCode,Origin,Quantity,UnitValue,NetWeightKg
Stainless Steel Insulated Bottle 500ml,9617.00.10,US,200,14.50,0.32
Silicone Replacement Lid Set,3923.50.00,US,200,2.25,0.05
Canvas Carry Sleeve,4202.92.15,US,100,4.80,0.08`;

const asciiSafe = str => String(str ?? '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();

const commercialInvoiceGenerator = {
  action: 'Generate Commercial Invoice',
  fields: [
    text('invoiceNumber', 'Commercial Invoice #', 'CI-2026-1042'),
    text('invoiceDate', 'Invoice date (YYYY-MM-DD)', '2026-12-21'),
    pick('incoterms', 'Incoterms 2020', ['FOB', 'CIF', 'EXW', 'FCA', 'DAP', 'DDP', 'CFR']),
    pick('currency', 'Currency', ['USD', 'EUR', 'GBP', 'CAD', 'AUD']),
    text('exporterName', 'Exporter / Shipper (Name & Address)', 'GumballZ Supply Co., 120 Market St, Austin, TX 78701, USA'),
    text('consigneeName', 'Consignee / Importer (Name & Address)', 'Nordic Retail AB, Sveavagen 44, 111 34 Stockholm, Sweden'),
    text('reasonForExport', 'Reason for export', 'Commercial Sale'),
    number('shippingCost', 'Freight / Shipping cost', 320, 0, 1e12),
    number('insuranceCost', 'Insurance cost', 45, 0, 1e12),
    area('linesCsv', 'Line items (CSV: Description,HSCode,Origin,Quantity,UnitValue,NetWeightKg)', SAMPLE_COMM_LINES),
  ],
  async run(values) {
    const invNo = asciiSafe(values.invoiceNumber);
    if (!invNo) throw new Error('Commercial Invoice # is required.');
    const invDate = asciiSafe(values.invoiceDate || '2026-12-21');
    const incoterms = asciiSafe(values.incoterms || 'FOB');
    const currency = asciiSafe(values.currency || 'USD');
    const exporter = asciiSafe(values.exporterName);
    const consignee = asciiSafe(values.consigneeName);
    if (!exporter || !consignee) throw new Error('Both Exporter and Consignee details are required.');
    const reason = asciiSafe(values.reasonForExport || 'Commercial Sale');
    const shipping = requireFinite(values.shippingCost ?? 0, 'Shipping cost', { min: 0 });
    const insurance = requireFinite(values.insuranceCost ?? 0, 'Insurance cost', { min: 0 });

    const rows = parseCsvRows(values.linesCsv, 'Invoice lines CSV');
    let subtotal = 0, totalWeight = 0, totalQty = 0;
    const lines = rows.map((row, idx) => {
      const desc = asciiSafe(pickField(row, ['description', 'item', 'goods']) || `Item ${idx + 1}`);
      const hs = asciiSafe(pickField(row, ['hscode', 'hs', 'tariff', 'hts']) || 'N/A');
      const origin = asciiSafe(pickField(row, ['origin', 'countryoforigin', 'coo']) || 'US').toUpperCase();
      const qty = parseNumCell(pickField(row, ['quantity', 'qty', 'units']), `${desc} Quantity`);
      const unitVal = parseNumCell(pickField(row, ['unitvalue', 'unitprice', 'price', 'value']), `${desc} UnitValue`);
      const unitWt = parseNumCell(pickField(row, ['netweightkg', 'weightkg', 'weight']) || '0', `${desc} NetWeightKg`);
      if (qty <= 0 || unitVal < 0 || unitWt < 0) throw new Error(`Invalid values on line "${desc}".`);
      const lineTotal = qty * unitVal;
      const lineWeight = qty * unitWt;
      subtotal += lineTotal;
      totalWeight += lineWeight;
      totalQty += qty;
      return {
        Description: desc, HSCode: hs, Origin: origin, Quantity: qty,
        UnitValue: unitVal.toFixed(2), NetWeightKg: lineWeight.toFixed(2), LineTotal: lineTotal.toFixed(2),
      };
    });

    const grandTotal = subtotal + shipping + insurance;
    const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([612, 792]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.1, 0.12, 0.16);
    const muted = rgb(0.38, 0.42, 0.48);
    const lineColor = rgb(0.82, 0.85, 0.89);

    let y = 748;
    const draw = (txt, x, yy, size = 9.5, f = font, color = ink) => page.drawText(asciiSafe(txt), { x, y: yy, size, font: f, color });
    draw('COMMERCIAL INVOICE', 44, y, 18, bold);
    draw(`Invoice #: ${invNo}`, 400, y + 4, 10, bold);
    draw(`Date: ${invDate} | Incoterms: ${incoterms} (${currency})`, 400, y - 10, 8.5, font, muted);
    y -= 28;
    page.drawLine({ start: { x: 44, y }, end: { x: 568, y }, thickness: 1, color: lineColor });
    y -= 18;
    draw('EXPORTER / SHIPPER:', 44, y, 8, bold, muted);
    draw('CONSIGNEE / IMPORTER:', 310, y, 8, bold, muted);
    y -= 13;
    draw(exporter.slice(0, 48), 44, y, 9);
    draw(consignee.slice(0, 48), 310, y, 9);
    if (exporter.length > 48 || consignee.length > 48) {
      y -= 12;
      if (exporter.length > 48) draw(exporter.slice(48, 96), 44, y, 9);
      if (consignee.length > 48) draw(consignee.slice(48, 96), 310, y, 9);
    }
    y -= 18;
    draw(`Reason for Export: ${reason}`, 44, y, 8.5, font, muted);
    draw(`Total Units: ${num(totalQty, 0)} | Total Net Weight: ${totalWeight.toFixed(2)} kg`, 310, y, 8.5, font, muted);
    y -= 20;

    // Table header
    page.drawRectangle({ x: 44, y: y - 4, width: 524, height: 18, color: rgb(0.95, 0.96, 0.98) });
    draw('Description', 48, y + 1, 8.5, bold);
    draw('HS Code', 238, y + 1, 8.5, bold);
    draw('COO', 312, y + 1, 8.5, bold);
    draw('Qty', 352, y + 1, 8.5, bold);
    draw('Unit Val', 392, y + 1, 8.5, bold);
    draw('Wt (kg)', 452, y + 1, 8.5, bold);
    draw('Total', 512, y + 1, 8.5, bold);
    y -= 18;

    for (const ln of lines.slice(0, 24)) {
      draw(ln.Description.slice(0, 36), 48, y, 8.5);
      draw(ln.HSCode.slice(0, 12), 238, y, 8.5);
      draw(ln.Origin.slice(0, 4), 312, y, 8.5);
      draw(String(ln.Quantity), 352, y, 8.5);
      draw(ln.UnitValue, 392, y, 8.5);
      draw(ln.NetWeightKg, 452, y, 8.5);
      draw(ln.LineTotal, 512, y, 8.5);
      y -= 15;
    }

    y -= 8;
    page.drawLine({ start: { x: 350, y }, end: { x: 568, y }, thickness: 0.75, color: lineColor });
    y -= 16;
    draw(`Subtotal (${currency}):`, 370, y, 9, font, muted); draw(subtotal.toFixed(2), 510, y, 9, bold);
    y -= 14;
    draw(`Shipping (${currency}):`, 370, y, 9, font, muted); draw(shipping.toFixed(2), 510, y, 9);
    y -= 14;
    draw(`Insurance (${currency}):`, 370, y, 9, font, muted); draw(insurance.toFixed(2), 510, y, 9);
    y -= 18;
    draw(`TOTAL DECLARED VALUE (${currency}):`, 350, y, 10, bold); draw(grandTotal.toFixed(2), 510, y, 10, bold);

    y = Math.max(88, y - 42);
    draw('I declare that all information contained in this invoice is true and correct.', 44, y, 8.5, font, muted);
    y -= 24;
    page.drawLine({ start: { x: 44, y }, end: { x: 240, y }, thickness: 0.75, color: muted });
    draw('Authorized Signature & Date', 44, y - 12, 8, font, muted);

    const pdfBytes = await pdf.save();
    const summary = [
      `Commercial Invoice ${invNo} (${invDate}) | Incoterms: ${incoterms} | Currency: ${currency}`,
      `Lines: ${lines.length} | Total Units: ${num(totalQty, 0)} | Net Weight: ${totalWeight.toFixed(2)} kg`,
      `Subtotal: ${currency} ${subtotal.toFixed(2)} | Shipping: ${shipping.toFixed(2)} | Insurance: ${insurance.toFixed(2)} | Declared Total: ${currency} ${grandTotal.toFixed(2)}`,
    ];
    return [
      { text: summary.join('\n') },
      ...output('commercial-invoice.pdf', pdfBytes, 'application/pdf'),
      ...output('commercial-invoice-lines.csv', Papa.unparse(lines) + '\n', 'text/csv'),
    ];
  },
};

export const businessOpsBatch2 = {
  'sales-pipeline-forecast': salesPipelineForecast,
  'ab-test-planner': abTestPlanner,
  'pricing-tier-margin-modeler': pricingTierMarginModeler,
  'inventory-reorder-planner': inventoryReorderPlanner,
  'landed-cost-calculator': landedCostCalculator,
  'vendor-rfp-scoring-matrix': vendorRfpScoringMatrix,
  'utilization-capacity-planner': utilizationCapacityPlanner,
  'sla-uptime-calculator': slaUptimeCalculator,
  'nps-csat-calculator': npsCsatCalculator,
  'aba-routing-validator': abaRoutingValidator,
  'commercial-invoice-generator': commercialInvoiceGenerator,
};

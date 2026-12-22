import Papa from 'papaparse';
import { area, files, flag, number, output, pick, text } from './common.js';

const money = value => {
  const n = Object.is(value, -0) || Math.abs(value) < 1e-9 ? 0 : value;
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

function parseMoneyCell(raw, label) {
  const cleaned = String(raw ?? '').trim().replace(/[$,\s]/g, '');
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

function parseIsoDate(raw, label) {
  const value = String(raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${label} must use YYYY-MM-DD format (got "${value}").`);
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error(`${label} is not a valid calendar date ("${value}").`);
  }
  return dt;
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

async function resolveCsvInput(pasted, fileList, label) {
  if (fileList?.length) return await fileList[0].text();
  if (String(pasted ?? '').trim()) return pasted;
  throw new Error(`Paste ${label} CSV or select a local CSV file.`);
}

function csvReport(filename, summaryLines, rows) {
  const csv = Papa.unparse(rows) + '\n';
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, csv, 'text/csv'),
  ];
}

function jsonReport(filename, summaryLines, data) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, JSON.stringify(data, null, 2) + '\n', 'application/json'),
  ];
}

// 1. Cap Table & Equity Dilution Simulator
const SAMPLE_CAP_TABLE = `Name,Role,Shares
Alex Rivera,Founder,5000000
Samira Patel,Founder,4000000
Early Advisors,Advisor,1000000`;

const capTableSimulator = {
  action: 'Simulate Cap Table',
  fields: [
    area('holdersCsv', 'Existing holders (CSV: Name,Role,Shares)', SAMPLE_CAP_TABLE),
    number('preMoney', 'Pre-money valuation ($)', 12_000_000, 1, 1e12),
    number('investment', 'New round investment ($)', 3_000_000, 0, 1e12),
    number('optionPoolPercent', 'Target post-money option pool (%)', 10, 0, 50),
    number('safeAmount', 'Converting SAFE principal ($, optional)', 500_000, 0, 1e12),
    number('safeCap', 'SAFE valuation cap ($, 0 = uncapped)', 8_000_000, 0, 1e12),
    number('safeDiscount', 'SAFE discount (%)', 20, 0, 50),
    number('exitValuation', 'Exit valuation scenario ($, optional)', 50_000_000, 0, 1e13),
  ],
  run(values) {
    const preMoney = requireFinite(values.preMoney, 'Pre-money valuation', { min: 1 });
    const investment = requireFinite(values.investment, 'New round investment', { min: 0 });
    const optionPoolPct = requireFinite(values.optionPoolPercent, 'Option pool %', { min: 0, max: 50 });
    const safeAmount = requireFinite(values.safeAmount ?? 0, 'SAFE principal', { min: 0 });
    const safeCap = requireFinite(values.safeCap ?? 0, 'SAFE valuation cap', { min: 0 });
    const safeDiscount = requireFinite(values.safeDiscount ?? 0, 'SAFE discount %', { min: 0, max: 50 });
    const exitValuation = requireFinite(values.exitValuation ?? 0, 'Exit valuation', { min: 0 });

    const rows = parseCsvRows(values.holdersCsv, 'Holders CSV');
    const holders = rows.map((row, idx) => {
      const name = pickField(row, ['name', 'holder', 'shareholder']) || `Holder ${idx + 1}`;
      const role = pickField(row, ['role', 'class', 'type']) || 'Common';
      const shares = parseMoneyCell(pickField(row, ['shares', 'units', 'count']), `${name} shares`);
      if (shares <= 0) throw new Error(`Shares for "${name}" must be positive.`);
      return { name, role, preShares: shares };
    });

    const preShares = holders.reduce((sum, h) => sum + h.preShares, 0);
    const postMoney = preMoney + investment;
    const investorPct = investment / postMoney;
    const poolFrac = optionPoolPct / 100;
    if (investorPct + poolFrac >= 0.9999) {
      throw new Error('Investor ownership plus target option pool must stay below 100% of post-money.');
    }

    // Solve effective price per share accounting for SAFE conversion and post-money option pool top-up
    const baseRoundPrice = preMoney / preShares;
    let safeShares = 0;
    let safePrice = 0;
    if (safeAmount > 0) {
      const discountedPrice = baseRoundPrice * (1 - safeDiscount / 100);
      const capPrice = safeCap > 0 ? safeCap / preShares : Infinity;
      safePrice = Math.min(discountedPrice, capPrice);
      safeShares = Math.round(safeAmount / safePrice);
    }

    const prePlusSafe = preShares + safeShares;
    // Post-money total shares so new investor gets investorPct and new option pool gets poolFrac
    const existingFrac = 1 - investorPct - poolFrac;
    const postTotalShares = Math.round(prePlusSafe / existingFrac);
    const poolShares = Math.round(postTotalShares * poolFrac);
    const investorShares = Math.max(0, postTotalShares - prePlusSafe - poolShares);
    const sharePrice = investorShares > 0 ? investment / investorShares : baseRoundPrice;

    const finalHolders = [
      ...holders.map(h => ({ name: h.name, role: h.role, preShares: h.preShares, postShares: h.preShares })),
      ...(safeShares > 0 ? [{ name: 'SAFE Investors', role: 'Preferred (SAFE)', preShares: 0, postShares: safeShares }] : []),
      ...(poolShares > 0 ? [{ name: 'Unallocated Option Pool', role: 'Options', preShares: 0, postShares: poolShares }] : []),
      ...(investorShares > 0 ? [{ name: 'New Round Investors', role: 'Preferred', preShares: 0, postShares: investorShares }] : []),
    ];

    const tableRows = finalHolders.map(h => {
      const prePct = (h.preShares / preShares) * 100;
      const postPct = (h.postShares / postTotalShares) * 100;
      const dilutionPct = h.preShares > 0 ? ((prePct - postPct) / prePct) * 100 : 0;
      const exitProceeds = exitValuation > 0 ? exitValuation * (postPct / 100) : 0;
      return {
        Name: h.name,
        Role: h.role,
        PreShares: h.preShares,
        PreOwnershipPct: prePct.toFixed(2),
        PostShares: h.postShares,
        PostOwnershipPct: postPct.toFixed(2),
        DilutionPct: dilutionPct.toFixed(2),
        ...(exitValuation > 0 ? { ExitProceeds: exitProceeds.toFixed(2) } : {}),
      };
    });

    const summary = [
      `Post-Money Valuation: ${money(postMoney)} (Pre-Money ${money(preMoney)} + Investment ${money(investment)})`,
      `Round Share Price: ${money(sharePrice)} | Post-Money Total Shares: ${num(postTotalShares, 0)}`,
      ...(safeShares > 0 ? [`SAFE Conversion: ${money(safeAmount)} @ ${money(safePrice)}/sh → ${num(safeShares, 0)} shares`] : []),
      `Option Pool: ${num(poolShares, 0)} shares (${pct((poolShares / postTotalShares) * 100)})`,
      '',
      ...tableRows.map(r =>
        `${r.Name} (${r.Role}): ${r.PreOwnershipPct}% → ${r.PostOwnershipPct}% (${num(r.PostShares, 0)} sh${exitValuation > 0 ? `, Exit ${money(Number(r.ExitProceeds))}` : ''})`
      ),
    ];
    return csvReport('cap-table.csv', summary, tableRows);
  },
};

// 2. 13-Week Cash Flow & Startup Runway Planner
const SAMPLE_ONEOFFS = `Week,Label,Amount
4,Annual software renewals,-8500
8,Enterprise upfront contract,25000
11,Quarterly tax estimate,-12000`;

const cashFlowRunwayPlanner = {
  action: 'Forecast Cash Flow',
  fields: [
    number('startingCash', 'Starting cash balance ($)', 250_000, 0, 1e12),
    number('monthlyRevenue', 'Starting monthly revenue ($)', 35_000, 0, 1e12),
    number('monthlyGrowthPct', 'Monthly revenue growth (%)', 8, -50, 200),
    number('monthlyBurn', 'Starting monthly expenses ($)', 65_000, 0, 1e12),
    number('burnGrowthPct', 'Monthly expense growth (%)', 2, -50, 100),
    number('horizonWeeks', 'Forecast horizon (weeks)', 13, 4, 52, 1),
    area('oneOffItems', 'Optional one-off inflows/outflows (CSV: Week,Label,Amount)', SAMPLE_ONEOFFS),
  ],
  run(values) {
    const startingCash = requireFinite(values.startingCash, 'Starting cash', { min: 0 });
    const monthlyRevenue = requireFinite(values.monthlyRevenue, 'Monthly revenue', { min: 0 });
    const monthlyGrowth = requireFinite(values.monthlyGrowthPct, 'Monthly revenue growth %', { min: -50, max: 200 }) / 100;
    const monthlyBurn = requireFinite(values.monthlyBurn, 'Monthly expenses', { min: 0 });
    const burnGrowth = requireFinite(values.burnGrowthPct, 'Monthly expense growth %', { min: -50, max: 100 }) / 100;
    const horizonWeeks = Math.round(requireFinite(values.horizonWeeks, 'Forecast horizon (weeks)', { min: 4, max: 52 }));

    const oneOffByWeek = new Map();
    if (String(values.oneOffItems ?? '').trim()) {
      const items = parseCsvRows(values.oneOffItems, 'One-off items CSV');
      for (const row of items) {
        const week = Math.round(requireFinite(pickField(row, ['week', 'period']), 'One-off week', { min: 1, max: 52 }));
        const amount = parseMoneyCell(pickField(row, ['amount', 'value']), `Week ${week} amount`);
        const label = pickField(row, ['label', 'description', 'note']) || 'One-off';
        const list = oneOffByWeek.get(week) ?? [];
        list.push({ label, amount });
        oneOffByWeek.set(week, list);
      }
    }

    const weeksPerMonth = 52 / 12;
    let cash = startingCash;
    let lowestCash = startingCash;
    let lowestWeek = 0;
    let shortfallWeek = null;
    let breakevenWeek = null;
    const schedule = [];

    for (let w = 1; w <= horizonWeeks; w++) {
      const monthIndex = (w - 1) / weeksPerMonth;
      const weeklyInflow = (monthlyRevenue * Math.pow(1 + monthlyGrowth, monthIndex)) / weeksPerMonth;
      const weeklyOutflow = (monthlyBurn * Math.pow(1 + burnGrowth, monthIndex)) / weeksPerMonth;
      const oneOffs = oneOffByWeek.get(w) ?? [];
      const oneOffTotal = oneOffs.reduce((s, item) => s + item.amount, 0);
      const net = weeklyInflow - weeklyOutflow + oneOffTotal;
      const opening = cash;
      cash = opening + net;
      if (cash < lowestCash) { lowestCash = cash; lowestWeek = w; }
      if (shortfallWeek === null && cash < 0) shortfallWeek = w;
      if (breakevenWeek === null && weeklyInflow >= weeklyOutflow && monthlyBurn > 0) breakevenWeek = w;
      schedule.push({
        Week: w,
        OpeningCash: opening.toFixed(2),
        RecurringInflow: weeklyInflow.toFixed(2),
        RecurringOutflow: weeklyOutflow.toFixed(2),
        OneOffs: oneOffTotal.toFixed(2),
        NetCashFlow: net.toFixed(2),
        ClosingCash: cash.toFixed(2),
        Notes: oneOffs.map(i => `${i.label} (${money(i.amount)})`).join('; '),
      });
    }

    const initialNetBurn = monthlyBurn - monthlyRevenue;
    const simpleRunwayMonths = initialNetBurn <= 0 ? Infinity : startingCash / initialNetBurn;
    const runwayText = shortfallWeek !== null
      ? `Cash runs out in Week ${shortfallWeek} (~${(shortfallWeek / weeksPerMonth).toFixed(1)} months)`
      : initialNetBurn <= 0
        ? 'Cash-flow positive from Week 1'
        : `> ${horizonWeeks} weeks (static net-burn runway: ${simpleRunwayMonths.toFixed(1)} months)`;

    const summary = [
      `Starting Cash: ${money(startingCash)} | Ending Cash (Week ${horizonWeeks}): ${money(cash)}`,
      `Initial Gross Burn: ${money(monthlyBurn)}/mo | Initial Net Burn: ${money(initialNetBurn)}/mo`,
      `Runway: ${runwayText}`,
      `Lowest Cash Balance: ${money(lowestCash)} (Week ${lowestWeek})${breakevenWeek ? ` | Recurring Breakeven: Week ${breakevenWeek}` : ''}`,
    ];
    return csvReport('cash-flow-forecast.csv', summary, schedule);
  },
};

// 3. SaaS Unit Economics Calculator
const saasUnitEconomics = {
  action: 'Calculate Unit Economics',
  fields: [
    number('arpu', 'Monthly ARPU ($)', 199, 0.01, 1e9),
    number('grossMarginPct', 'Gross margin (%)', 80, 1, 100),
    number('monthlyChurnPct', 'Monthly revenue churn (%)', 2.5, 0.01, 100),
    number('monthlyExpansionPct', 'Monthly expansion MRR (%)', 1.5, 0, 50),
    number('cac', 'Customer Acquisition Cost — CAC ($)', 1200, 0.01, 1e9),
    number('sAndMSpend', 'Quarterly Sales & Marketing spend ($, optional)', 150_000, 0, 1e12),
    number('netNewArr', 'Quarterly Net New ARR ($, optional)', 140_000, -1e12, 1e12),
    number('arrGrowthPct', 'Annual ARR growth % (for Rule of 40)', 45, -100, 1000),
    number('ebitdaMarginPct', 'EBITDA / FCF margin % (for Rule of 40)', -5, -200, 100),
  ],
  run(values) {
    const arpu = requireFinite(values.arpu, 'Monthly ARPU', { min: 0.01 });
    const gm = requireFinite(values.grossMarginPct, 'Gross margin %', { min: 1, max: 100 }) / 100;
    const churn = requireFinite(values.monthlyChurnPct, 'Monthly churn %', { min: 0.01, max: 100 }) / 100;
    const expansion = requireFinite(values.monthlyExpansionPct ?? 0, 'Monthly expansion %', { min: 0, max: 50 }) / 100;
    const cac = requireFinite(values.cac, 'CAC', { min: 0.01 });
    const sAndM = requireFinite(values.sAndMSpend ?? 0, 'S&M spend', { min: 0 });
    const netNewArr = requireFinite(values.netNewArr ?? 0, 'Net New ARR');
    const arrGrowth = requireFinite(values.arrGrowthPct ?? 0, 'ARR growth %', { min: -100, max: 1000 });
    const ebitdaMargin = requireFinite(values.ebitdaMarginPct ?? 0, 'EBITDA margin %', { min: -200, max: 100 });

    const monthlyContribution = arpu * gm;
    const avgLifetimeMonths = 1 / churn;
    const ltv = monthlyContribution * avgLifetimeMonths;
    const ltvToCac = ltv / cac;
    const cacPaybackMonths = cac / monthlyContribution;
    const annualizedGrr = Math.pow(Math.max(0, 1 - churn), 12) * 100;
    const annualizedNrr = Math.pow(Math.max(0, 1 - churn + expansion), 12) * 100;
    const magicNumber = sAndM > 0 ? netNewArr / sAndM : null;
    const ruleOf40 = arrGrowth + ebitdaMargin;

    const ltvHealth = ltvToCac >= 3 ? 'Healthy (>= 3.0x)' : ltvToCac >= 1.5 ? 'Borderline (1.5x–3.0x)' : 'Unhealthy (< 1.5x)';
    const paybackHealth = cacPaybackMonths <= 12 ? 'Strong (<= 12 mo)' : cacPaybackMonths <= 18 ? 'Acceptable (12–18 mo)' : 'Slow (> 18 mo)';

    const data = {
      monthlyContribution: Number(monthlyContribution.toFixed(2)),
      averageLifetimeMonths: Number(avgLifetimeMonths.toFixed(2)),
      ltv: Number(ltv.toFixed(2)),
      cac: Number(cac.toFixed(2)),
      ltvToCac: Number(ltvToCac.toFixed(2)),
      cacPaybackMonths: Number(cacPaybackMonths.toFixed(2)),
      annualizedGrrPct: Number(annualizedGrr.toFixed(2)),
      annualizedNrrPct: Number(annualizedNrr.toFixed(2)),
      ...(magicNumber !== null ? { saasMagicNumber: Number(magicNumber.toFixed(2)) } : {}),
      ruleOf40Pct: Number(ruleOf40.toFixed(2)),
    };

    const summary = [
      `LTV: ${money(ltv)} | CAC: ${money(cac)} | LTV:CAC: ${ltvToCac.toFixed(2)}x (${ltvHealth})`,
      `CAC Payback: ${cacPaybackMonths.toFixed(1)} months (${paybackHealth}) | Monthly Gross Margin/Cust: ${money(monthlyContribution)}`,
      `Avg Customer Lifetime: ${avgLifetimeMonths.toFixed(1)} months`,
      `Annualized GRR: ${pct(annualizedGrr)} | Annualized NRR: ${pct(annualizedNrr)}`,
      ...(magicNumber !== null ? [`SaaS Magic Number: ${magicNumber.toFixed(2)} (${magicNumber >= 0.75 ? 'Efficient' : 'Needs improvement'})`] : []),
      `Rule of 40: ${pct(ruleOf40)} (${ruleOf40 >= 40 ? 'Meets Rule of 40' : 'Below 40% target'})`,
    ];
    return jsonReport('saas-unit-economics.json', summary, data);
  },
};

// 4. MRR & ARR Movement Waterfall
const SAMPLE_MRR_CSV = `Month,New,Expansion,Contraction,Churn,Reactivation
2026-07,8500,2200,600,1900,400
2026-08,9200,2600,500,2100,300
2026-09,10500,3100,700,1800,500
2026-10,11800,3400,800,2400,600
2026-11,12400,4100,650,2200,450
2026-12,14000,4800,900,2500,700`;

const mrrWaterfall = {
  action: 'Build MRR Waterfall',
  fields: [
    number('startingMrr', 'Starting MRR ($)', 50_000, 0, 1e12),
    area('movementsCsv', 'Monthly movements (CSV: Month,New,Expansion,Contraction,Churn,Reactivation)', SAMPLE_MRR_CSV),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.movementsCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const start0 = requireFinite(values.startingMrr, 'Starting MRR', { min: 0 });
    const rawCsv = await resolveCsvInput(values.movementsCsv, values.file, 'MRR movements');
    const rows = parseCsvRows(rawCsv, 'MRR movements CSV');

    let current = start0;
    let totalNew = 0, totalExp = 0, totalCon = 0, totalChurn = 0, totalReact = 0;
    const out = rows.map((row, idx) => {
      const month = pickField(row, ['month', 'period', 'date']) || `Period ${idx + 1}`;
      const added = Math.max(0, parseMoneyCell(pickField(row, ['new', 'newmrr']) || '0', `${month} New`));
      const exp = Math.max(0, parseMoneyCell(pickField(row, ['expansion', 'upgrade', 'expansionmrr']) || '0', `${month} Expansion`));
      const con = Math.max(0, parseMoneyCell(pickField(row, ['contraction', 'downgrade', 'contractionmrr']) || '0', `${month} Contraction`));
      const churn = Math.max(0, parseMoneyCell(pickField(row, ['churn', 'churned', 'churnmrr']) || '0', `${month} Churn`));
      const react = Math.max(0, parseMoneyCell(pickField(row, ['reactivation', 'reactivated']) || '0', `${month} Reactivation`));

      const opening = current;
      const netNew = added + exp + react - con - churn;
      const ending = Math.max(0, opening + netNew);
      const grr = opening > 0 ? ((opening - con - churn) / opening) * 100 : 100;
      const nrr = opening > 0 ? ((opening + exp + react - con - churn) / opening) * 100 : 100;
      const loss = con + churn;
      const quickRatio = loss > 0 ? (added + exp + react) / loss : null;

      totalNew += added; totalExp += exp; totalCon += con; totalChurn += churn; totalReact += react;
      current = ending;
      return {
        Month: month,
        StartingMRR: opening.toFixed(2),
        NewMRR: added.toFixed(2),
        ExpansionMRR: exp.toFixed(2),
        ReactivationMRR: react.toFixed(2),
        ContractionMRR: (-con).toFixed(2),
        ChurnMRR: (-churn).toFixed(2),
        NetNewMRR: netNew.toFixed(2),
        EndingMRR: ending.toFixed(2),
        EndingARR: (ending * 12).toFixed(2),
        MonthlyGRRPct: grr.toFixed(2),
        MonthlyNRRPct: nrr.toFixed(2),
        QuickRatio: quickRatio === null ? 'Inf' : quickRatio.toFixed(2),
      };
    });

    const netTotal = current - start0;
    const totalLoss = totalCon + totalChurn;
    const overallQr = totalLoss > 0 ? (totalNew + totalExp + totalReact) / totalLoss : null;
    const summary = [
      `Starting MRR: ${money(start0)} → Ending MRR: ${money(current)} (Net ${money(netTotal)})`,
      `Ending ARR: ${money(current * 12)} across ${out.length} period(s)`,
      `Totals — New: ${money(totalNew)} | Expansion: ${money(totalExp)} | Reactivation: ${money(totalReact)} | Contraction: -${money(totalCon)} | Churn: -${money(totalChurn)}`,
      `Overall SaaS Quick Ratio: ${overallQr === null ? '∞ (zero churn/contraction)' : overallQr.toFixed(2) + 'x'}`,
    ];
    return csvReport('mrr-waterfall.csv', summary, out);
  },
};

// 5. NPV, IRR & Discounted Payback Calculator
function computeNpv(flows, rate) {
  let total = 0;
  for (let t = 0; t < flows.length; t++) total += flows[t] / Math.pow(1 + rate, t);
  return total;
}

function solveIrr(flows) {
  const hasPos = flows.some(v => v > 0);
  const hasNeg = flows.some(v => v < 0);
  if (!hasPos || !hasNeg) return null;

  // Bracket a root on (-0.99, 100]
  const grid = [-0.95, -0.8, -0.5, -0.25, -0.1, 0, 0.05, 0.1, 0.2, 0.4, 0.8, 1.5, 3, 10, 50, 100];
  let lo = null, hi = null;
  for (let i = 0; i < grid.length - 1; i++) {
    const f1 = computeNpv(flows, grid[i]);
    const f2 = computeNpv(flows, grid[i + 1]);
    if (Math.abs(f1) < 1e-9) return grid[i];
    if (f1 * f2 < 0) { lo = grid[i]; hi = grid[i + 1]; break; }
  }
  if (lo === null) return null;
  let fLo = computeNpv(flows, lo);
  for (let iter = 0; iter < 120; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = computeNpv(flows, mid);
    if (Math.abs(fMid) < 1e-9 || Math.abs(hi - lo) < 1e-10) return mid;
    if (fLo * fMid <= 0) hi = mid;
    else { lo = mid; fLo = fMid; }
  }
  return (lo + hi) / 2;
}

const npvIrrCalculator = {
  action: 'Calculate NPV & IRR',
  fields: [
    number('discountRatePct', 'Discount / hurdle rate (%)', 10, -50, 200),
    area('cashFlows', 'Periodic cash flows (Period 0 first, comma or newline separated)', '-100000, 32000, 38000, 42000, 46000'),
    number('reinvestRatePct', 'Reinvestment rate for MIRR (%)', 10, -50, 200),
  ],
  run(values) {
    const r = requireFinite(values.discountRatePct, 'Discount rate %', { min: -50, max: 200 }) / 100;
    const reinvest = requireFinite(values.reinvestRatePct ?? values.discountRatePct, 'Reinvestment rate %', { min: -50, max: 200 }) / 100;
    const tokens = String(values.cashFlows ?? '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
    if (tokens.length < 2) throw new Error('Enter at least 2 periodic cash flows (starting with Period 0).');
    const flows = tokens.map((tok, i) => parseMoneyCell(tok, `Period ${i} cash flow`));

    const npv = computeNpv(flows, r);
    const irr = solveIrr(flows);
    const n = flows.length - 1;

    // MIRR
    let pvNeg = 0, fvPos = 0;
    for (let t = 0; t < flows.length; t++) {
      if (flows[t] < 0) pvNeg += Math.abs(flows[t]) / Math.pow(1 + r, t);
      else if (flows[t] > 0) fvPos += flows[t] * Math.pow(1 + reinvest, n - t);
    }
    const mirr = pvNeg > 0 && fvPos > 0 ? Math.pow(fvPos / pvNeg, 1 / n) - 1 : null;
    const pi = pvNeg > 0 ? (npv + pvNeg) / pvNeg : null;

    let cum = 0, cumDisc = 0;
    let simplePayback = null, discPayback = null;
    const schedule = flows.map((cf, t) => {
      const pv = cf / Math.pow(1 + r, t);
      const prevCum = cum;
      const prevDisc = cumDisc;
      cum += cf;
      cumDisc += pv;
      if (t > 0 && simplePayback === null && prevCum < 0 && cum >= 0 && cf > 0) {
        simplePayback = (t - 1) + (-prevCum / cf);
      }
      if (t > 0 && discPayback === null && prevDisc < 0 && cumDisc >= 0 && pv > 0) {
        discPayback = (t - 1) + (-prevDisc / pv);
      }
      return {
        Period: t,
        CashFlow: cf.toFixed(2),
        PresentValue: pv.toFixed(2),
        CumulativeCashFlow: cum.toFixed(2),
        CumulativeDiscounted: cumDisc.toFixed(2),
      };
    });

    const summary = [
      `NPV @ ${pct(r * 100)}: ${money(npv)} (${npv >= 0 ? 'Value-creating' : 'Below hurdle rate'})`,
      `IRR: ${irr === null ? 'No real IRR' : pct(irr * 100)} | MIRR: ${mirr === null ? 'N/A' : pct(mirr * 100)}`,
      `Profitability Index: ${pi === null ? 'N/A' : pi.toFixed(3)}`,
      `Simple Payback: ${simplePayback === null ? 'Not recovered' : simplePayback.toFixed(2) + ' periods'} | Discounted Payback: ${discPayback === null ? 'Not recovered' : discPayback.toFixed(2) + ' periods'}`,
    ];
    return csvReport('npv-irr-schedule.csv', summary, schedule);
  },
};

// 6. Fixed Asset Depreciation Schedule
const assetDepreciationSchedule = {
  action: 'Generate Schedule',
  fields: [
    text('assetName', 'Asset name', 'CNC Milling Machine'),
    number('cost', 'Asset purchase cost ($)', 50_000, 1, 1e12),
    number('salvageValue', 'Salvage / residual value ($)', 5_000, 0, 1e12),
    number('usefulLifeYears', 'Useful life (years)', 5, 1, 50, 1),
    pick('method', 'Depreciation method', ['Straight-Line', 'Double Declining Balance', "Sum-of-the-Years'-Digits", 'Units of Production']),
    text('unitsPerYear', 'Units per year (comma-separated, Units of Production only)', '12000, 15000, 14000, 10000, 9000'),
  ],
  run(values) {
    const assetName = String(values.assetName || 'Fixed Asset').trim();
    const cost = requireFinite(values.cost, 'Asset cost', { min: 1 });
    const salvage = requireFinite(values.salvageValue, 'Salvage value', { min: 0 });
    if (salvage >= cost) throw new Error('Salvage value must be less than asset cost.');
    const life = Math.round(requireFinite(values.usefulLifeYears, 'Useful life (years)', { min: 1, max: 50 }));
    const method = values.method || 'Straight-Line';
    const depreciableBase = cost - salvage;

    let units = [];
    if (method === 'Units of Production') {
      units = String(values.unitsPerYear ?? '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean).map((tok, i) => {
        const u = parseMoneyCell(tok, `Year ${i + 1} units`);
        if (u < 0) throw new Error('Units per year cannot be negative.');
        return u;
      });
      if (!units.length || units.reduce((a, b) => a + b, 0) <= 0) {
        throw new Error('Provide positive units per year for Units of Production.');
      }
    }

    const totalUnits = units.reduce((a, b) => a + b, 0);
    const sydDenom = (life * (life + 1)) / 2;
    const periods = method === 'Units of Production' ? units.length : life;
    let book = cost;
    let accum = 0;
    const schedule = [];

    for (let y = 1; y <= periods; y++) {
      let expense = 0;
      if (method === 'Straight-Line') {
        expense = depreciableBase / life;
      } else if (method === 'Double Declining Balance') {
        const remainingYears = life - y + 1;
        const ddb = book * (2 / life);
        const slSwitch = (book - salvage) / remainingYears;
        expense = Math.max(ddb, slSwitch);
      } else if (method === "Sum-of-the-Years'-Digits") {
        expense = depreciableBase * ((life - y + 1) / sydDenom);
      } else {
        expense = depreciableBase * (units[y - 1] / totalUnits);
      }
      expense = Math.min(expense, Math.max(0, book - salvage));
      if (y === periods) expense = Math.max(0, book - salvage);
      const beg = book;
      accum += expense;
      book = Math.max(salvage, beg - expense);
      schedule.push({
        Year: y,
        BeginningBookValue: beg.toFixed(2),
        DepreciationExpense: expense.toFixed(2),
        AccumulatedDepreciation: accum.toFixed(2),
        EndingBookValue: book.toFixed(2),
      });
    }

    const summary = [
      `Asset: ${assetName} | Method: ${method}`,
      `Cost: ${money(cost)} | Salvage: ${money(salvage)} | Depreciable Base: ${money(depreciableBase)} over ${periods} yr(s)`,
      `Year 1 Depreciation: ${money(Number(schedule[0].DepreciationExpense))} | Final Book Value: ${money(book)}`,
    ];
    return csvReport('depreciation-schedule.csv', summary, schedule);
  },
};

// 7. Financial Statement Ratio Analyzer
const financialRatioAnalyzer = {
  action: 'Analyze Ratios',
  fields: [
    number('revenue', 'Annual revenue ($)', 1_200_000, 0, 1e13),
    number('cogs', 'Cost of goods sold — COGS ($)', 480_000, 0, 1e13),
    number('operatingIncome', 'Operating income / EBIT ($)', 240_000, -1e13, 1e13),
    number('netIncome', 'Net income ($)', 180_000, -1e13, 1e13),
    number('totalAssets', 'Total assets ($)', 950_000, 0, 1e13),
    number('currentAssets', 'Current assets ($)', 420_000, 0, 1e13),
    number('cash', 'Cash & equivalents ($)', 190_000, 0, 1e13),
    number('inventory', 'Inventory ($)', 90_000, 0, 1e13),
    number('accountsReceivable', 'Accounts receivable ($)', 140_000, 0, 1e13),
    number('totalLiabilities', 'Total liabilities ($)', 380_000, 0, 1e13),
    number('currentLiabilities', 'Current liabilities ($)', 210_000, 0, 1e13),
    number('accountsPayable', 'Accounts payable ($)', 75_000, 0, 1e13),
    number('shareholdersEquity', 'Shareholders equity ($)', 570_000, -1e13, 1e13),
  ],
  run(values) {
    const rev = requireFinite(values.revenue, 'Revenue', { min: 0 });
    const cogs = requireFinite(values.cogs, 'COGS', { min: 0 });
    const ebit = requireFinite(values.operatingIncome, 'Operating income');
    const net = requireFinite(values.netIncome, 'Net income');
    const assets = requireFinite(values.totalAssets, 'Total assets', { min: 0 });
    const curAssets = requireFinite(values.currentAssets, 'Current assets', { min: 0 });
    const cash = requireFinite(values.cash, 'Cash', { min: 0 });
    const inv = requireFinite(values.inventory, 'Inventory', { min: 0 });
    const ar = requireFinite(values.accountsReceivable, 'Accounts receivable', { min: 0 });
    const liab = requireFinite(values.totalLiabilities, 'Total liabilities', { min: 0 });
    const curLiab = requireFinite(values.currentLiabilities, 'Current liabilities', { min: 0 });
    const ap = requireFinite(values.accountsPayable, 'Accounts payable', { min: 0 });
    const eq = requireFinite(values.shareholdersEquity, 'Shareholders equity');

    const safeDiv = (a, b) => (Math.abs(b) > 1e-12 ? a / b : null);
    const fmtRatio = (v, suffix = 'x') => (v === null ? 'N/A' : `${v.toFixed(2)}${suffix}`);
    const fmtPct = v => (v === null ? 'N/A' : pct(v * 100));

    const grossProfit = rev - cogs;
    const grossMargin = safeDiv(grossProfit, rev);
    const operatingMargin = safeDiv(ebit, rev);
    const netMargin = safeDiv(net, rev);
    const roa = safeDiv(net, assets);
    const roe = eq > 0 ? safeDiv(net, eq) : null;

    const workingCapital = curAssets - curLiab;
    const currentRatio = safeDiv(curAssets, curLiab);
    const quickRatio = safeDiv(curAssets - inv, curLiab);
    const cashRatio = safeDiv(cash, curLiab);

    const debtToEquity = eq > 0 ? safeDiv(liab, eq) : null;
    const debtToAssets = safeDiv(liab, assets);

    const dso = rev > 0 ? (ar / rev) * 365 : null;
    const dio = cogs > 0 ? (inv / cogs) * 365 : null;
    const dpo = cogs > 0 ? (ap / cogs) * 365 : null;
    const ccc = dso !== null && dio !== null && dpo !== null ? dso + dio - dpo : null;

    const data = {
      profitability: { grossMarginPct: grossMargin && Number((grossMargin * 100).toFixed(2)), operatingMarginPct: operatingMargin && Number((operatingMargin * 100).toFixed(2)), netMarginPct: netMargin && Number((netMargin * 100).toFixed(2)), roaPct: roa && Number((roa * 100).toFixed(2)), roePct: roe && Number((roe * 100).toFixed(2)) },
      liquidity: { workingCapital: Number(workingCapital.toFixed(2)), currentRatio: currentRatio && Number(currentRatio.toFixed(2)), quickRatio: quickRatio && Number(quickRatio.toFixed(2)), cashRatio: cashRatio && Number(cashRatio.toFixed(2)) },
      leverage: { debtToEquity: debtToEquity && Number(debtToEquity.toFixed(2)), debtToAssetsPct: debtToAssets && Number((debtToAssets * 100).toFixed(2)) },
      efficiency: { dsoDays: dso && Number(dso.toFixed(1)), dioDays: dio && Number(dio.toFixed(1)), dpoDays: dpo && Number(dpo.toFixed(1)), cashConversionCycleDays: ccc && Number(ccc.toFixed(1)) },
    };

    const summary = [
      `Profitability — Gross: ${fmtPct(grossMargin)} | Operating: ${fmtPct(operatingMargin)} | Net: ${fmtPct(netMargin)} | ROA: ${fmtPct(roa)} | ROE: ${fmtPct(roe)}`,
      `Liquidity — Working Capital: ${money(workingCapital)} | Current: ${fmtRatio(currentRatio)} | Quick: ${fmtRatio(quickRatio)} | Cash: ${fmtRatio(cashRatio)}`,
      `Leverage — Debt/Equity: ${fmtRatio(debtToEquity)} | Debt/Assets: ${fmtPct(debtToAssets)}`,
      `Cash Conversion — DSO: ${fmtRatio(dso, 'd')} | DIO: ${fmtRatio(dio, 'd')} | DPO: ${fmtRatio(dpo, 'd')} | CCC: ${fmtRatio(ccc, 'd')}`,
    ];
    return jsonReport('financial-ratios.json', summary, data);
  },
};

// 8. Accounts Receivable (AR) Aging & DSO Report
const SAMPLE_AR_CSV = `Invoice,Customer,DueDate,Amount,Status
INV-1001,Acme Corp,2026-12-28,4500,Open
INV-1002,Northwind LLC,2026-12-05,3200,Open
INV-1003,Globex Inc,2026-11-10,7800,Open
INV-1004,Initech,2026-10-01,2900,Open
INV-1005,Umbrella Co,2026-08-15,5400,Open
INV-1006,Acme Corp,2026-11-25,1800,Paid`;

const arAgingReport = {
  action: 'Generate Aging Report',
  fields: [
    text('asOfDate', 'As-of date (YYYY-MM-DD)', '2026-12-21'),
    area('invoicesCsv', 'Invoices (CSV: Invoice,Customer,DueDate,Amount,Status)', SAMPLE_AR_CSV),
    flag('includePaid', 'Include rows marked Paid', false),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.invoicesCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const asOf = parseIsoDate(values.asOfDate || '2026-12-21', 'As-of date');
    const rawCsv = await resolveCsvInput(values.invoicesCsv, values.file, 'AR invoices');
    const rows = parseCsvRows(rawCsv, 'AR invoices CSV');

    const buckets = { Current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    const counts = { Current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    const byCustomer = new Map();
    const detailRows = [];
    let totalOpen = 0, totalOverdue = 0, weightedDays = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const status = (pickField(row, ['status', 'state']) || 'Open').toLowerCase();
      if (!values.includePaid && (status === 'paid' || status === 'void' || status === 'cancelled')) continue;

      const invoice = pickField(row, ['invoice', 'id', 'number', 'invoicenumber']) || `INV-${i + 1}`;
      const customer = pickField(row, ['customer', 'client', 'account']) || 'Unknown';
      const dueRaw = pickField(row, ['duedate', 'due', 'date']);
      const due = parseIsoDate(dueRaw, `${invoice} DueDate`);
      const amount = parseMoneyCell(pickField(row, ['amount', 'balance', 'total', 'dueamount']), `${invoice} Amount`);
      if (amount < 0) throw new Error(`Amount for ${invoice} cannot be negative.`);

      const daysOverdue = daysBetween(due, asOf);
      const bucket = daysOverdue <= 0 ? 'Current' : daysOverdue <= 30 ? '1-30' : daysOverdue <= 60 ? '31-60' : daysOverdue <= 90 ? '61-90' : '90+';
      buckets[bucket] += amount;
      counts[bucket] += 1;
      totalOpen += amount;
      if (daysOverdue > 0) {
        totalOverdue += amount;
        weightedDays += daysOverdue * amount;
      }

      const cust = byCustomer.get(customer) ?? { Customer: customer, Current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0, Total: 0 };
      cust[bucket] += amount;
      cust.Total += amount;
      byCustomer.set(customer, cust);

      detailRows.push({
        Invoice: invoice,
        Customer: customer,
        DueDate: dueRaw,
        DaysOverdue: Math.max(0, daysOverdue),
        Bucket: bucket,
        Amount: amount.toFixed(2),
      });
    }

    if (!detailRows.length) throw new Error('No open invoices found to age.');
    const avgDaysPastDue = totalOverdue > 0 ? weightedDays / totalOverdue : 0;
    const customerLines = [...byCustomer.values()]
      .sort((a, b) => b.Total - a.Total)
      .slice(0, 5)
      .map(c => `  ${c.Customer}: ${money(c.Total)} (90+d: ${money(c['90+'])})`);

    const summary = [
      `AR Aging as of ${values.asOfDate} — ${detailRows.length} open invoice(s) | Total Open: ${money(totalOpen)}`,
      `Overdue: ${money(totalOverdue)} (${pct((totalOverdue / totalOpen) * 100)}) | Weighted Avg Days Past Due: ${avgDaysPastDue.toFixed(1)}d`,
      `Buckets — Current: ${money(buckets.Current)} (${counts.Current}) | 1–30d: ${money(buckets['1-30'])} (${counts['1-30']}) | 31–60d: ${money(buckets['31-60'])} (${counts['31-60']}) | 61–90d: ${money(buckets['61-90'])} (${counts['61-90']}) | 90+d: ${money(buckets['90+'])} (${counts['90+']})`,
      'Top Customers:',
      ...customerLines,
    ];
    return csvReport('ar-aging-report.csv', summary, detailRows);
  },
};

// 9. Bank-to-Ledger Reconciliation Matcher
const SAMPLE_BANK_CSV = `Date,Reference,Description,Amount
2026-12-02,ACH-101,Stripe Payout,4200.00
2026-12-05,CHK-442,Office Rent,-1850.00
2026-12-09,FEE-01,Monthly Wire Fee,-35.00
2026-12-14,ACH-109,Client Retainer,3100.00`;

const SAMPLE_LEDGER_CSV = `Date,Reference,Description,Amount
2026-12-01,ACH-101,Stripe Payout,4200.00
2026-12-04,CHK-442,Office Rent,-1850.00
2026-12-14,ACH-109,Client Retainer,3100.00
2026-12-18,CHK-449,Vendor Hosting (Outstanding),-620.00`;

const bankReconciliation = {
  action: 'Reconcile Bank & Ledger',
  fields: [
    area('bankCsv', 'Bank statement (CSV: Date,Reference,Description,Amount)', SAMPLE_BANK_CSV),
    area('ledgerCsv', 'Book ledger (CSV: Date,Reference,Description,Amount)', SAMPLE_LEDGER_CSV),
    number('dateToleranceDays', 'Date tolerance (days)', 3, 0, 30, 1),
    number('amountTolerance', 'Amount tolerance ($)', 0.01, 0, 100),
    files('bankFile', 'Or choose local Bank CSV', '.csv,text/csv', false, false),
    files('ledgerFile', 'Or choose local Ledger CSV', '.csv,text/csv', false, false),
  ],
  needsFile: values => (!String(values.bankCsv ?? '').trim() && !values.bankFile?.length) || (!String(values.ledgerCsv ?? '').trim() && !values.ledgerFile?.length),
  async run(values) {
    const dateTol = Math.round(requireFinite(values.dateToleranceDays ?? 3, 'Date tolerance (days)', { min: 0, max: 30 }));
    const amtTol = requireFinite(values.amountTolerance ?? 0.01, 'Amount tolerance ($)', { min: 0, max: 100 });
    const bankRaw = await resolveCsvInput(values.bankCsv, values.bankFile, 'Bank');
    const ledgerRaw = await resolveCsvInput(values.ledgerCsv, values.ledgerFile, 'Ledger');

    const parseEntries = (raw, label) => parseCsvRows(raw, label).map((row, idx) => {
      const dateStr = pickField(row, ['date', 'txndate', 'posteddate']);
      const date = parseIsoDate(dateStr, `${label} row ${idx + 1} Date`);
      const ref = pickField(row, ['reference', 'ref', 'id', 'checkno']).toUpperCase();
      const desc = pickField(row, ['description', 'memo', 'payee']) || `${label} #${idx + 1}`;
      const amount = parseMoneyCell(pickField(row, ['amount', 'value', 'net']), `${label} row ${idx + 1} Amount`);
      return { id: idx + 1, dateStr, date, ref, desc, amount, matched: false };
    });

    const bank = parseEntries(bankRaw, 'Bank CSV');
    const ledger = parseEntries(ledgerRaw, 'Ledger CSV');
    const results = [];
    let matchedCount = 0;

    // Pass 1: exact reference + amount within tolerance; Pass 2: amount + date within tolerance
    for (const pass of [1, 2]) {
      for (const b of bank) {
        if (b.matched) continue;
        let bestIdx = -1;
        let bestScore = Infinity;
        for (let j = 0; j < ledger.length; j++) {
          const l = ledger[j];
          if (l.matched) continue;
          const amtDiff = Math.abs(b.amount - l.amount);
          const dayDiff = Math.abs(daysBetween(b.date, l.date));
          if (amtDiff > amtTol) continue;
          if (pass === 1 && (!b.ref || b.ref !== l.ref)) continue;
          if (pass === 2 && dayDiff > dateTol) continue;
          const score = amtDiff * 1000 + dayDiff;
          if (score < bestScore) { bestScore = score; bestIdx = j; }
        }
        if (bestIdx !== -1) {
          const l = ledger[bestIdx];
          b.matched = true; l.matched = true; matchedCount++;
          results.push({
            Status: 'MATCHED',
            MatchType: pass === 1 ? 'Reference+Amount' : 'Amount+Date',
            BankDate: b.dateStr, BankRef: b.ref, BankDesc: b.desc, BankAmount: b.amount.toFixed(2),
            LedgerDate: l.dateStr, LedgerRef: l.ref, LedgerDesc: l.desc, LedgerAmount: l.amount.toFixed(2),
            Difference: (b.amount - l.amount).toFixed(2),
          });
        }
      }
    }

    const bankOnly = bank.filter(b => !b.matched);
    const ledgerOnly = ledger.filter(l => !l.matched);
    for (const b of bankOnly) {
      results.push({
        Status: 'BANK_ONLY', MatchType: 'Unmatched',
        BankDate: b.dateStr, BankRef: b.ref, BankDesc: b.desc, BankAmount: b.amount.toFixed(2),
        LedgerDate: '', LedgerRef: '', LedgerDesc: '', LedgerAmount: '', Difference: b.amount.toFixed(2),
      });
    }
    for (const l of ledgerOnly) {
      results.push({
        Status: 'LEDGER_ONLY', MatchType: 'Outstanding',
        BankDate: '', BankRef: '', BankDesc: '', BankAmount: '',
        LedgerDate: l.dateStr, LedgerRef: l.ref, LedgerDesc: l.desc, LedgerAmount: l.amount.toFixed(2), Difference: (-l.amount).toFixed(2),
      });
    }

    const bankTotal = bank.reduce((s, b) => s + b.amount, 0);
    const ledgerTotal = ledger.reduce((s, l) => s + l.amount, 0);
    const bankOnlyTotal = bankOnly.reduce((s, b) => s + b.amount, 0);
    const ledgerOnlyTotal = ledgerOnly.reduce((s, l) => s + l.amount, 0);
    const reconciledDiff = (bankTotal + ledgerOnlyTotal) - (ledgerTotal + bankOnlyTotal);

    const summary = [
      `Matched: ${matchedCount} | Bank-Only (unrecorded): ${bankOnly.length} (${money(bankOnlyTotal)}) | Ledger-Only (outstanding): ${ledgerOnly.length} (${money(ledgerOnlyTotal)})`,
      `Bank Total: ${money(bankTotal)} | Ledger Total: ${money(ledgerTotal)} | Raw Diff: ${money(bankTotal - ledgerTotal)}`,
      `Adjusted Reconciled Balance: ${money(bankTotal + ledgerOnlyTotal)} (Unexplained residual: ${money(reconciledDiff)})`,
    ];
    return csvReport('bank-reconciliation.csv', summary, results);
  },
};

// 10. Budget vs. Actual Variance Analyzer
const SAMPLE_BUDGET_CSV = `Department,Category,Type,Budget,Actual
Sales,Subscriptions,Revenue,120000,134500
Sales,Services,Revenue,25000,21000
Engineering,Cloud Hosting,Expense,18000,22400
Engineering,Salaries,Expense,65000,65000
Marketing,Paid Ads,Expense,22000,19200
Operations,Software,Expense,6000,7400`;

const budgetVarianceAnalyzer = {
  action: 'Analyze Variance',
  fields: [
    area('budgetCsv', 'Budget vs Actual (CSV: Department,Category,Type,Budget,Actual)', SAMPLE_BUDGET_CSV),
    number('materialityPct', 'Material variance alert threshold (%)', 10, 0, 100),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.budgetCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const threshold = requireFinite(values.materialityPct ?? 10, 'Materiality threshold %', { min: 0, max: 100 });
    const rawCsv = await resolveCsvInput(values.budgetCsv, values.file, 'Budget vs Actual');
    const rows = parseCsvRows(rawCsv, 'Budget CSV');

    let revBudget = 0, revActual = 0, expBudget = 0, expActual = 0;
    let materialCount = 0;
    const out = rows.map((row, idx) => {
      const dept = pickField(row, ['department', 'dept', 'team']) || 'General';
      const cat = pickField(row, ['category', 'account', 'line', 'item']) || `Line ${idx + 1}`;
      const rawType = (pickField(row, ['type', 'kind']) || 'Expense').toLowerCase();
      const isRev = rawType.startsWith('rev') || rawType.startsWith('inc');
      const budget = parseMoneyCell(pickField(row, ['budget', 'planned', 'plan']), `${cat} Budget`);
      const actual = parseMoneyCell(pickField(row, ['actual', 'spent', 'realized']), `${cat} Actual`);
      const diff = actual - budget;
      const pctVar = Math.abs(budget) > 1e-9 ? (diff / Math.abs(budget)) * 100 : (Math.abs(diff) > 1e-9 ? 100 : 0);
      const favorable = isRev ? diff >= 0 : diff <= 0;
      const isMaterial = Math.abs(pctVar) >= threshold && Math.abs(diff) > 0;
      if (isMaterial) materialCount++;
      if (isRev) { revBudget += budget; revActual += actual; }
      else { expBudget += budget; expActual += actual; }

      return {
        Department: dept,
        Category: cat,
        Type: isRev ? 'Revenue' : 'Expense',
        Budget: budget.toFixed(2),
        Actual: actual.toFixed(2),
        Variance: diff.toFixed(2),
        VariancePct: pctVar.toFixed(2),
        Status: diff === 0 ? 'On Budget' : favorable ? 'Favorable' : 'Unfavorable',
        Material: isMaterial ? 'YES' : 'No',
      };
    });

    const netBudget = revBudget - expBudget;
    const netActual = revActual - expActual;
    const netDiff = netActual - netBudget;
    const summary = [
      `Revenue — Budget: ${money(revBudget)} | Actual: ${money(revActual)} | Var: ${money(revActual - revBudget)}`,
      `Expense — Budget: ${money(expBudget)} | Actual: ${money(expActual)} | Var: ${money(expActual - expBudget)}`,
      `Net Profit — Budget: ${money(netBudget)} | Actual: ${money(netActual)} | Var: ${money(netDiff)} (${netDiff >= 0 ? 'Favorable' : 'Unfavorable'})`,
      `Material Variances (>= ${threshold}%): ${materialCount} of ${out.length} line(s)`,
    ];
    return csvReport('budget-variance.csv', summary, out);
  },
};

// 11. Three-Way Invoice Matcher (PO, Receipt & Supplier Invoice)
const SAMPLE_PO_CSV = `PO,SKU,Quantity,UnitPrice
PO-501,WIDGET-A,100,12.00
PO-501,BOLT-B,500,0.50
PO-502,MOTOR-C,10,240.00`;

const SAMPLE_RECEIPT_CSV = `PO,SKU,ReceivedQty
PO-501,WIDGET-A,100
PO-501,BOLT-B,460
PO-502,MOTOR-C,10`;

const SAMPLE_INV_CSV = `Invoice,PO,SKU,BilledQty,BilledPrice
V-9001,PO-501,WIDGET-A,100,12.10
V-9001,PO-501,BOLT-B,500,0.50
V-9002,PO-502,MOTOR-C,10,265.00`;

const threeWayInvoiceMatch = {
  action: 'Run Three-Way Match',
  fields: [
    area('poCsv', 'Purchase Orders (CSV: PO,SKU,Quantity,UnitPrice)', SAMPLE_PO_CSV),
    area('receiptCsv', 'Goods Receipts (CSV: PO,SKU,ReceivedQty)', SAMPLE_RECEIPT_CSV),
    area('invoiceCsv', 'Supplier Invoices (CSV: Invoice,PO,SKU,BilledQty,BilledPrice)', SAMPLE_INV_CSV),
    number('priceTolerancePct', 'Unit price tolerance (%)', 2, 0, 25),
    number('qtyTolerance', 'Quantity tolerance (units)', 0, 0, 1000),
  ],
  run(values) {
    const priceTol = requireFinite(values.priceTolerancePct ?? 2, 'Price tolerance %', { min: 0, max: 25 });
    const qtyTol = requireFinite(values.qtyTolerance ?? 0, 'Quantity tolerance', { min: 0, max: 1000 });

    const poMap = new Map();
    for (const row of parseCsvRows(values.poCsv, 'PO CSV')) {
      const po = pickField(row, ['po', 'ponumber', 'order']).toUpperCase();
      const sku = pickField(row, ['sku', 'item', 'code']).toUpperCase();
      const qty = parseMoneyCell(pickField(row, ['quantity', 'qty', 'orderedqty']), `${po}/${sku} PO Qty`);
      const price = parseMoneyCell(pickField(row, ['unitprice', 'price', 'rate']), `${po}/${sku} PO Price`);
      poMap.set(`${po}::${sku}`, { po, sku, qty, price });
    }

    const recMap = new Map();
    for (const row of parseCsvRows(values.receiptCsv, 'Goods Receipt CSV')) {
      const po = pickField(row, ['po', 'ponumber', 'order']).toUpperCase();
      const sku = pickField(row, ['sku', 'item', 'code']).toUpperCase();
      const qty = parseMoneyCell(pickField(row, ['receivedqty', 'qty', 'quantity']), `${po}/${sku} Received Qty`);
      const key = `${po}::${sku}`;
      recMap.set(key, (recMap.get(key) ?? 0) + qty);
    }

    let matched = 0, exceptions = 0, totalBilled = 0, totalApproved = 0, totalOverbill = 0;
    const out = parseCsvRows(values.invoiceCsv, 'Supplier Invoice CSV').map((row, idx) => {
      const inv = pickField(row, ['invoice', 'invoicenumber', 'id']) || `INV-${idx + 1}`;
      const po = pickField(row, ['po', 'ponumber', 'order']).toUpperCase();
      const sku = pickField(row, ['sku', 'item', 'code']).toUpperCase();
      const billedQty = parseMoneyCell(pickField(row, ['billedqty', 'qty', 'quantity']), `${inv} BilledQty`);
      const billedPrice = parseMoneyCell(pickField(row, ['billedprice', 'unitprice', 'price']), `${inv} BilledPrice`);
      const billedTotal = billedQty * billedPrice;
      totalBilled += billedTotal;

      const key = `${po}::${sku}`;
      const poLine = poMap.get(key);
      const recQty = recMap.has(key) ? recMap.get(key) : null;
      const flags = [];
      if (!poLine) flags.push('MISSING_PO');
      if (recQty === null) flags.push('MISSING_RECEIPT');
      if (recQty !== null && billedQty - recQty > qtyTol) flags.push('QTY_OVERBILLED');
      else if (poLine && Math.abs(billedQty - poLine.qty) > qtyTol) flags.push('PO_QTY_MISMATCH');
      if (poLine && poLine.price > 0) {
        const diffPct = Math.abs((billedPrice - poLine.price) / poLine.price) * 100;
        if (diffPct > priceTol) flags.push('PRICE_VARIANCE');
      }

      const ok = flags.length === 0;
      const expectedTotal = poLine && recQty !== null ? Math.min(billedQty, recQty) * poLine.price : 0;
      const exposure = ok ? 0 : Math.max(0, billedTotal - expectedTotal);
      if (ok) { matched++; totalApproved += billedTotal; }
      else { exceptions++; totalOverbill += exposure; }

      return {
        Invoice: inv, PO: po, SKU: sku,
        POQty: poLine ? poLine.qty : '', ReceivedQty: recQty ?? '', BilledQty: billedQty,
        POPrice: poLine ? poLine.price.toFixed(2) : '', BilledPrice: billedPrice.toFixed(2),
        BilledTotal: billedTotal.toFixed(2),
        Status: ok ? 'MATCHED' : flags.join(' | '),
        Exposure: exposure.toFixed(2),
      };
    });

    const summary = [
      `Lines Checked: ${out.length} | Matched: ${matched} | Exceptions: ${exceptions}`,
      `Total Billed: ${money(totalBilled)} | Auto-Approved: ${money(totalApproved)} | Overbill / Exception Exposure: ${money(totalOverbill)}`,
      ...out.filter(r => r.Status !== 'MATCHED').map(r => `  [!] ${r.Invoice} (${r.PO}/${r.SKU}): ${r.Status} — Exposure ${money(Number(r.Exposure))}`),
    ];
    return csvReport('three-way-match-exceptions.csv', summary, out);
  },
};

export const businessFinanceBatch1 = {
  'cap-table-simulator': capTableSimulator,
  'cash-flow-runway-planner': cashFlowRunwayPlanner,
  'saas-unit-economics': saasUnitEconomics,
  'mrr-waterfall': mrrWaterfall,
  'npv-irr-calculator': npvIrrCalculator,
  'asset-depreciation-schedule': assetDepreciationSchedule,
  'financial-ratio-analyzer': financialRatioAnalyzer,
  'ar-aging-report': arAgingReport,
  'bank-reconciliation': bankReconciliation,
  'budget-variance-analyzer': budgetVarianceAnalyzer,
  'three-way-invoice-match': threeWayInvoiceMatch,
};

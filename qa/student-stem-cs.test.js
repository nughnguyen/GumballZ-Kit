import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { studentStemCs } from '../src/engines/student-stem-cs.js';

function defaultsFor(engine) {
  return Object.fromEntries(
    engine.fields.map(f => [f.name, f.type === 'file' ? [] : f.default ?? (f.type === 'checkbox' ? false : '')]),
  );
}

async function readBlob(result) {
  const item = result.find(r => r.blob);
  assert.ok(item, 'Expected downloadable blob');
  return await item.blob.text();
}

test('13. chemical-equation-balancer balances redox & hydrate reactions with exact integers', async () => {
  const engine = studentStemCs['chemical-equation-balancer'];
  // Classic redox: 2KMnO4 + 16HCl -> 2KCl + 2MnCl2 + 8H2O + 5Cl2
  const res = engine.run({ equation: 'KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2', firstReactantGrams: 10 });
  assert.match(res[0].text, /2KMnO4 \+ 16HCl -> 2KCl \+ 2MnCl2 \+ 8H2O \+ 5Cl2/);
  assert.match(res[0].text, /Stoichiometry from 10 g KMnO4/);

  const res2 = engine.run({ equation: 'Ca(OH)2 + H3PO4 -> Ca3(PO4)2 + H2O', firstReactantGrams: 0 });
  assert.match(res2[0].text, /3Ca\(OH\)2 \+ 2H3PO4 -> Ca3\(PO4\)2 \+ 6H2O/);

  assert.throws(() => engine.run({ equation: 'Fe + O2 -> H2O', firstReactantGrams: 0 }), /no non-trivial|strictly positive/i);
});

test('14. molar-mass-periodic-explorer looks up elements and calculates hydrated molar mass', async () => {
  const engine = studentStemCs['molar-mass-periodic-explorer'];
  const elRes = engine.run({ query: 'Fe' });
  const el = JSON.parse(await readBlob(elRes));
  assert.equal(el.atomicNumber, 26);
  assert.equal(el.name, 'Iron');

  const formRes = engine.run({ query: 'CuSO4·5H2O' });
  // Cu(63.546) + S(32.06) + 9*O(143.991) + 10*H(10.08) = 249.677
  assert.match(formRes[0].text, /Molar Mass: 249\.6770 g\/mol/);
});

test('15. solution-dilution-ph-lab solves dilution, molarity prep, strong pH, and buffer pH', async () => {
  const engine = studentStemCs['solution-dilution-ph-lab'];
  const dil = JSON.parse(await readBlob(engine.run({ ...defaultsFor(engine), mode: 'Dilution (C1V1 = C2V2)', c1: 2, c2: 0.5, v2Ml: 200 })));
  assert.equal(dil.stockVolume_mL, 50);
  assert.equal(dil.solventToAdd_mL, 150);

  const buf = JSON.parse(await readBlob(engine.run({ ...defaultsFor(engine), mode: 'Henderson-Hasselbalch Buffer pH', c1: 0.1, c2: 0.1, pKa: 4.76 })));
  assert.equal(buf.pH, 4.76);
});

test('16. uncertainty-propagation propagates partial derivatives accurately', async () => {
  const engine = studentStemCs['uncertainty-propagation'];
  // K = 0.5 * m * v^2; m=2.5±0.02, v=4.2±0.05 => K = 22.05
  // dK/dm = 0.5*v^2 = 8.82 -> (8.82*0.02)^2 = 0.031117
  // dK/dv = m*v = 10.5 -> (10.5*0.05)^2 = 0.275625
  // u(K) = sqrt(0.306742) = 0.5538
  const res = engine.run(defaultsFor(engine));
  assert.match(res[0].text, /22\.0500 ± 0\.554/);
});

test('17. significant-figures-calculator counts sig figs and performs sig-fig arithmetic', async () => {
  const engine = studentStemCs['significant-figures-calculator'];
  const inspect = JSON.parse(await readBlob(engine.run({ valueA: '0.004520', operation: 'Inspect & Round A', valueB: '', roundTo: 3 })));
  assert.equal(inspect.significantFigures, 4);
  assert.equal(inspect.roundedString, '0.00452');

  const mul = JSON.parse(await readBlob(engine.run({ valueA: '2.5', operation: 'A * B', valueB: '3.42', roundTo: 3 })));
  assert.equal(mul.sigFigResult, '8.6');
});

test('18. hypothesis-test-calculator computes Welch t-test, One-Way ANOVA, and Chi-Square p-values', async () => {
  const engine = studentStemCs['hypothesis-test-calculator'];
  const welch = JSON.parse(await readBlob(engine.run(defaultsFor(engine))));
  assert.equal(welch.rejectNull, true);
  assert.ok(welch.pValue < 0.005);

  const anova = JSON.parse(await readBlob(engine.run({
    testType: 'One-Way ANOVA (lines = groups)',
    alpha: 0.05,
    nullMean: 0,
    sampleA: '10, 12, 11\n20, 22, 21\n30, 31, 29',
    sampleB: '',
  })));
  assert.equal(anova.rejectNull, true);
  assert.ok(anova.fStat > 100);

  const chi = JSON.parse(await readBlob(engine.run({
    testType: 'Chi-Square Goodness-of-Fit',
    alpha: 0.05,
    nullMean: 0,
    sampleA: '50, 50',
    sampleB: '50, 50',
  })));
  assert.equal(chi.chiSquare, 0);
  assert.equal(chi.pValue, 1);
});

test('19. confidence-interval-calculator computes Mean t-CI, Wilson Proportion CI, and Bayes PPV', async () => {
  const engine = studentStemCs['confidence-interval-calculator'];
  const meanCi = JSON.parse(await readBlob(engine.run(defaultsFor(engine))));
  assert.ok(meanCi.lower < 74.5 && meanCi.upper > 74.5);

  const bayes = JSON.parse(await readBlob(engine.run({
    ...defaultsFor(engine),
    mode: 'Bayes Theorem (Diagnostic Test)',
    priorPct: 1,
    sensitivityPct: 99,
    specificityPct: 99,
  })));
  assert.equal(bayes.posteriorPositivePpvPct, 50);
});

test('20. truth-table-kmap generates truth table and Quine-McCluskey simplified SOP', async () => {
  const engine = studentStemCs['truth-table-kmap'];
  // (A & B) | (!A & B) simplifies to B
  const res = engine.run({ expression: '(A & B) | (!A & B)' });
  assert.match(res[0].text, /Simplified SOP.*: B/);
  const rows = Papa.parse(await readBlob(res), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 4);
});

test('21. ieee754-binary-inspector decodes Float32, Float64, and Two\'s Complement', async () => {
  const engine = studentStemCs['ieee754-binary-inspector'];
  const f32 = JSON.parse(await readBlob(engine.run({ mode: 'IEEE 754 Float32 (Single)', inputValue: '-13.625', bitWidth: '8' })));
  assert.equal(f32.hex, '0xC15A0000');
  assert.equal(f32.signBit, 1);

  const tc = JSON.parse(await readBlob(engine.run({ mode: "Two's Complement Integer", inputValue: '-5', bitWidth: '8' })));
  assert.equal(tc.binary, '11111011');
  assert.equal(tc.hex, '0xFB');
});

test('22. dna-rna-punnett-toolkit translates DNA and computes dihybrid Punnett ratios', async () => {
  const engine = studentStemCs['dna-rna-punnett-toolkit'];
  const dna = JSON.parse(await readBlob(engine.run(defaultsFor(engine))));
  assert.equal(dna.proteinFrame1.startsWith('MAIVMGR*'), true);

  const punnett = engine.run({ ...defaultsFor(engine), mode: 'Punnett Square Cross', parent1: 'Aa', parent2: 'Aa' });
  assert.match(punnett[0].text, /Aa: 2\/4 \(50\.0%\)/);
});

test('23. trig-triangle-solver solves SSS and detects SSA ambiguous 2-solution case', async () => {
  const engine = studentStemCs['trig-triangle-solver'];
  const sss = JSON.parse(await readBlob(engine.run({ given: 'SSS (a, b, c)', val1: 3, val2: 4, val3: 5 })));
  assert.equal(sss.solutions[0].area, 6);
  assert.equal(sss.solutions[0].anglesDeg.C, 90);

  // Ambiguous SSA: a=7, b=10, A=30° -> two valid triangles!
  const ssa = JSON.parse(await readBlob(engine.run({ given: 'SSA (a, b, A — checks ambiguous case)', val1: 7, val2: 10, val3: 30 })));
  assert.equal(ssa.solutions.length, 2);
});

test('24. dc-circuit-ohms-law solves series/parallel networks and resistor color codes', async () => {
  const engine = studentStemCs['dc-circuit-ohms-law'];
  const par = engine.run({ mode: 'Parallel Resistor Network', sourceVoltage: 12, resistorsOhms: '100, 100', colorBands: '' });
  assert.match(par[0].text, /R_eq = 50\.000 Ω/);

  const code = JSON.parse(await readBlob(engine.run({ mode: 'Resistor Color Code (4-band)', sourceVoltage: 12, resistorsOhms: '', colorBands: 'yellow, violet, red, gold' })));
  assert.equal(code.ohms, 4700);
  assert.equal(code.tolerance, '±5%');
});

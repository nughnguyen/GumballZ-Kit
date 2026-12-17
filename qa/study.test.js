import test from 'node:test';
import assert from 'node:assert/strict';
import { study } from '../src/engines/study.js';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration, validateArgs } from '../src/webmcp.js';

function run(slug, input) {
  const { fields, run } = study[slug];
  const { definition } = engineRegistration(toolsBySlug[slug], fields);
  const defaults = Object.fromEntries(fields.map((f) => [f.name, f.default]));
  return run({ ...defaults, ...validateArgs(input, definition.inputSchema) });
}

test('matrix analysis handles pivot swaps, singular matrices and vector order', () => {
  const calculate = (input) => run('matrix-vector-calculator', input);
  assert.match(calculate({ matrix: '0 2\n3 0' }), /Determinant: -6\nInverse:\n0\t0.3333333333\n0.5\t0/);
  assert.match(calculate({ matrix: '1 2\n2 4' }), /Rank: 1[\s\S]*No inverse/);
  assert.match(
    calculate({ operation: 'Vector products', matrix: '1 0 0', other: '0 1 0' }),
    /Cross product: 0, 0, 1/,
  );
  assert.throws(() => calculate({ matrix: '1 2\n3' }));
});

test('regression and distribution boundaries', async () => {
  assert.match(run('regression-calculator', { points: '1,2\n2,4\n3,6' }), /y = 2x \+ 0\nR\^2 = 1/);
  assert.throws(() => run('regression-calculator', { points: '1,2\n1,4' }));
  const dist = (input) => run('probability-distributions', input);
  assert.match(await dist({ value: 0 }), /0.5/);
  assert.match(await dist({ operation: 'Quantile', value: 0.975 }), /1.95996/);
  await assert.rejects(dist({ operation: 'Quantile', value: 1 }));
  assert.throws(() => dist({ df: 0 }));
});

test('stay counter deduplicates dates, includes both endpoints and drops day 181', () => {
  const count = (visits, asof) => run('visa-days-counter', { visits, asof });
  assert.match(count('2026-01-01,2026-03-31\n2026-02-01,2026-02-02', '2026-03-31'), /90 days used, 0 remaining/);
  assert.match(count('2026-01-01,2026-04-01', '2026-04-01'), /First day over the limit: 2026-04-01/);
  assert.match(count('2026-01-01,2026-03-31', '2026-06-30'), /89 days used/);
  assert.throws(() => count('2026-02-29,2026-03-01', '2026-03-01'));
});

test('debt schedules include interest and use the final partial payment', async () => {
  const results = run('debt-payoff-planner', { debts: 'Loan,100,12,10', budget: 60 });
  assert.equal(await results[1].blob.text(), 'month,interest,payment,remaining\n1,1,60,41\n2,0.41,41.41,0');
  assert.throws(() => run('debt-payoff-planner', { budget: 5 }));
});

test('print and SVG exports escape markup, and expressions cannot call arbitrary functions', async () => {
  const label = '<script>alert(1)</script>';
  assert.ok(!run('quiz-maker', { questions: label + ' | text' })[0].html.includes('<script>'));
  assert.ok(!run('svg-motion-generator', { label })[0].text.includes('<script>'));
  await assert.rejects(run('function-plotter', { functions: 'import(x)' }), /Use x/);
  assert.match((await run('graphql-formatter', { input: 'query A{a}' }))[0].text, /query A \{\n  a/);
});

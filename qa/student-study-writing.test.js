import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { studentStudyWriting } from '../src/engines/student-study-writing.js';
import { toolsBySlug } from '../src/catalog.js';
import { loadEngine } from '../src/engine-registry.js';
import { engineRegistration, validateArgs } from '../src/webmcp.js';

const ALL_24_STUDENT_SLUGS = [
  'final-grade-gpa-planner','class-attendance-calculator','exam-study-planner','exam-pacing-planner',
  'reading-load-planner','blank-page-recall','cloze-flashcard-generator','weekly-class-timetable',
  'bibtex-ris-toolkit','latex-table-generator','academic-style-checker','literature-review-matrix',
  'chemical-equation-balancer','molar-mass-periodic-explorer','solution-dilution-ph-lab','uncertainty-propagation',
  'significant-figures-calculator','hypothesis-test-calculator','confidence-interval-calculator','truth-table-kmap',
  'ieee754-binary-inspector','dna-rna-punnett-toolkit','trig-triangle-solver','dc-circuit-ohms-law',
];

test('all 24 student tools are registered in catalog, engine-registry, and valid WebMCP schemas', async () => {
  for (const slug of ALL_24_STUDENT_SLUGS) {
    const tool = toolsBySlug[slug];
    assert.ok(tool, `Missing catalog entry for ${slug}`);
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

function defaultsFor(engine) {
  return Object.fromEntries(
    engine.fields.map(f => [f.name, f.type === 'file' ? [] : f.default ?? (f.type === 'checkbox' ? false : '')]),
  );
}

async function readBlob(result, ext = '') {
  const item = result.find(r => r.blob && (!ext || r.name?.endsWith(ext)));
  assert.ok(item, `Expected blob${ext ? ' ending with ' + ext : ''}`);
  return await item.blob.text();
}

test('1. final-grade-gpa-planner solves final exam score and target cumulative GPA', async () => {
  const engine = studentStudyWriting['final-grade-gpa-planner'];
  // Current 86, weight 20%, target 88 => (88 - 86*0.8)/0.2 = 96
  const res = engine.run({ ...defaultsFor(engine), mode: 'Final Exam Needed Score', currentGradePct: 86, targetGradePct: 88, finalWeightPct: 20 });
  const json = JSON.parse(await readBlob(res));
  assert.equal(json.neededFinalScorePct, 96);
  assert.equal(json.achievableWithoutExtraCredit, true);

  // Current 3.4 over 60 credits, target 3.6 over +30 credits => (3.6*90 - 3.4*60)/30 = 4.0
  const gpaRes = engine.run({ ...defaultsFor(engine), mode: 'Target Cumulative GPA', currentGpa: 3.4, completedCredits: 60, targetGpa: 3.6, plannedCredits: 30, maxGpaScale: 4.0 });
  const gpaJson = JSON.parse(await readBlob(gpaRes));
  assert.equal(gpaJson.requiredUpcomingGpa, 4);
  assert.equal(gpaJson.feasible, true);
});

test('2. class-attendance-calculator computes safe skips and recovery classes', async () => {
  const engine = studentStudyWriting['class-attendance-calculator'];
  // 24/30 = 80%, target 75% => safe skips right now = floor(24/0.75 - 30) = 2
  const res = engine.run({ attended: 24, held: 30, targetPct: 75, remainingClasses: 10 });
  const json = JSON.parse(await readBlob(res));
  assert.equal(json.eligibleNow, true);
  assert.equal(json.safeSkipsRightNow, 2);
  assert.equal(json.mustAttendOfRemaining, 6); // 0.75 * 40 = 30 -> 30 - 24 = 6
  assert.equal(json.canSkipOfRemaining, 4);

  // Below minimum: 20/30 = 66.67%, target 75% => ceil((22.5 - 20)/0.25) = 10 consecutive
  const lowRes = engine.run({ attended: 20, held: 30, targetPct: 75, remainingClasses: 5 });
  const lowJson = JSON.parse(await readBlob(lowRes));
  assert.equal(lowJson.eligibleNow, false);
  assert.equal(lowJson.consecutiveClassesToRecover, 10);
  assert.equal(lowJson.termEligiblePossible, false);
});

test('3. exam-study-planner schedules revision blocks and exports CSV + ICS', async () => {
  const engine = studentStudyWriting['exam-study-planner'];
  const res = engine.run(defaultsFor(engine));
  assert.match(res[0].text, /All topics fully covered/);
  const csv = Papa.parse(await readBlob(res, '.csv'), { header: true, skipEmptyLines: true }).data;
  assert.ok(csv.length >= 6);
  const ics = await readBlob(res, '.ics');
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /BEGIN:VEVENT/);
});

test('4. exam-pacing-planner allocates section time plus review buffer', async () => {
  const engine = studentStudyWriting['exam-pacing-planner'];
  const res = engine.run(defaultsFor(engine));
  const rows = Papa.parse(await readBlob(res, '.csv'), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 4); // 3 sections + review buffer
  const totalMin = rows.reduce((s, r) => s + Number(r.AllocatedMinutes), 0);
  assert.ok(Math.abs(totalMin - 120) < 0.2);
});

test('5. reading-load-planner computes daily pages and overload detection', async () => {
  const engine = studentStudyWriting['reading-load-planner'];
  const res = engine.run(defaultsFor(engine));
  const rows = Papa.parse(await readBlob(res, '.csv'), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.length, 3);
  assert.equal(Number(rows[0].Pages), 118);
});

test('6. blank-page-recall grades exact, alias, and missed concepts', async () => {
  const engine = studentStudyWriting['blank-page-recall'];
  const res = engine.run(defaultsFor(engine));
  const rows = Papa.parse(await readBlob(res, '.csv'), { header: true, skipEmptyLines: true }).data;
  assert.equal(rows.find(r => r.Concept === 'Krebs Cycle').Status, 'MATCHED'); // via alias Citric Acid Cycle
  assert.equal(rows.find(r => r.Concept === 'Oxidative Phosphorylation').Status, 'MISSED');
  assert.match(res[0].text, /Matched: 5\/6/);
});

test('7. cloze-flashcard-generator creates CSV and Anki TSV cards', async () => {
  const engine = studentStudyWriting['cloze-flashcard-generator'];
  const res = engine.run(defaultsFor(engine));
  const csv = Papa.parse(await readBlob(res, '.csv'), { header: true, skipEmptyLines: true }).data;
  assert.equal(csv.length, 6);
  const tsv = await readBlob(res, '.tsv');
  assert.match(tsv, /\{\{c1::mitochondria\}\}/);
  assert.match(tsv, /\{\{c2::ATP\}\}/);
});

test('8. weekly-class-timetable detects conflicts and exports ICS', async () => {
  const engine = studentStudyWriting['weekly-class-timetable'];
  const okRes = engine.run(defaultsFor(engine));
  assert.match(okRes[0].text, /conflict-free/);
  assert.match(await readBlob(okRes, '.ics'), /RRULE:FREQ=WEEKLY/);

  const conflictRes = engine.run({
    ...defaultsFor(engine),
    classesCsv: 'Course,Days,Start,End,Room,Credits\nCS 101,Mon,09:00,10:30,A,3\nMATH 101,Mon,10:00,11:00,B,3',
  });
  assert.match(conflictRes[0].text, /CONFLICTS FOUND \(1\)/);
});

test('9. bibtex-ris-toolkit parses, deduplicates, converts BibTeX/RIS/CSL-JSON, and gates needsFile', async () => {
  const engine = studentStudyWriting['bibtex-ris-toolkit'];
  assert.equal(engine.needsFile({ referencesText: '', file: [] }), true);

  const cslRes = await engine.run({ ...defaultsFor(engine), outputFormat: 'CSL-JSON' });
  const csl = JSON.parse(await readBlob(cslRes, '.json'));
  assert.equal(csl.length, 2);
  assert.equal(csl[0].id, 'vaswani2017attention');

  const risRes = await engine.run({ ...defaultsFor(engine), outputFormat: 'RIS' });
  const risText = await readBlob(risRes, '.ris');
  assert.match(risText, /TY  - JOUR/);
  // Round-trip RIS back to IEEE
  const ieeeRes = await engine.run({ referencesText: risText, outputFormat: 'IEEE Formatted', deduplicate: true, file: [] });
  assert.match(ieeeRes[0].text, /Attention Is All You Need/);
});

test('10. latex-table-generator escapes LaTeX, auto-aligns numeric columns, and gates needsFile', async () => {
  const engine = studentStudyWriting['latex-table-generator'];
  assert.equal(engine.needsFile({ tableCsv: '', file: [] }), true);

  const res = await engine.run(defaultsFor(engine));
  const tex = await readBlob(res, '.tex');
  assert.match(tex, /\\begin\{tabular\}\{lrrr\}/);
  assert.match(tex, /\\toprule/);
  assert.match(tex, /Accuracy \(\\%\)/);
});

test('11. academic-style-checker flags passive voice, hedging, fillers, and contractions', async () => {
  const engine = studentStudyWriting['academic-style-checker'];
  const res = engine.run(defaultsFor(engine));
  const json = JSON.parse(await readBlob(res, '.json'));
  assert.ok(json.passiveVoiceCount >= 2);
  assert.ok(json.hedgingCount >= 2);
  assert.ok(json.fillerWordinessCount >= 3);
  assert.ok(json.contractionsCount >= 1);
});

test('12. literature-review-matrix outputs CSV + Markdown synthesis table and gates needsFile', async () => {
  const engine = studentStudyWriting['literature-review-matrix'];
  assert.equal(engine.needsFile({ papersCsv: '', file: [] }), true);

  const res = await engine.run(defaultsFor(engine));
  const md = await readBlob(res, '.md');
  assert.match(md, /\| Citation \| Year \| Theme \|/);
  assert.match(res[0].text, /Years: 2023–2025/);
});

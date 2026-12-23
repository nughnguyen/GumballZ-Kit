import Papa from 'papaparse';
import { area, files, flag, number, output, pick, text } from './common.js';

const pct = (v, d = 2) => `${(Object.is(v, -0) ? 0 : v).toFixed(d)}%`;
const num = (v, d = 2) => {
  const n = Object.is(v, -0) || Math.abs(v) < 1e-9 ? 0 : v;
  return Number(n.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });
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

function fmtDate(dt) {
  return dt.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

async function resolveTextInput(pasted, fileList, label) {
  if (fileList?.length) return await fileList[0].text();
  if (String(pasted ?? '').trim()) return pasted;
  throw new Error(`Paste ${label} or select a local file.`);
}

function csvReport(filename, summaryLines, rows, extra = []) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, Papa.unparse(rows) + '\n', 'text/csv'),
    ...extra,
  ];
}

function jsonReport(filename, summaryLines, data) {
  return [
    { text: summaryLines.join('\n') },
    ...output(filename, JSON.stringify(data, null, 2) + '\n', 'application/json'),
  ];
}

// 1. Final Exam Grade Needed & Target GPA Forecaster
const finalGradeGpaPlanner = {
  action: 'Calculate Target Score & GPA',
  fields: [
    pick('mode', 'Calculation mode', ['Final Exam Needed Score', 'Target Cumulative GPA']),
    number('currentGradePct', 'Current course grade % (Final Exam mode)', 86.5, 0, 150),
    number('targetGradePct', 'Desired final course grade % (Final Exam mode)', 90, 0, 150),
    number('finalWeightPct', 'Final exam weight % (Final Exam mode)', 30, 1, 100),
    number('currentGpa', 'Current cumulative GPA (GPA mode)', 3.45, 0, 5),
    number('completedCredits', 'Completed credits so far (GPA mode)', 60, 0, 400),
    number('targetGpa', 'Target cumulative GPA (GPA mode)', 3.6, 0, 5),
    number('plannedCredits', 'Upcoming / remaining credits (GPA mode)', 30, 1, 200),
    number('maxGpaScale', 'Max GPA scale (GPA mode)', 4.0, 1, 5),
  ],
  run(values) {
    const mode = values.mode || 'Final Exam Needed Score';
    if (mode === 'Target Cumulative GPA') {
      const curGpa = requireFinite(values.currentGpa, 'Current GPA', { min: 0, max: 5 });
      const scale = requireFinite(values.maxGpaScale ?? 4.0, 'Max GPA scale', { min: 1, max: 5 });
      if (curGpa > scale) throw new Error('Current GPA cannot exceed the max GPA scale.');
      const done = requireFinite(values.completedCredits, 'Completed credits', { min: 0, max: 400 });
      const target = requireFinite(values.targetGpa, 'Target GPA', { min: 0, max: scale });
      const planned = requireFinite(values.plannedCredits, 'Planned credits', { min: 1, max: 200 });

      const totalCredits = done + planned;
      const neededPoints = target * totalCredits - curGpa * done;
      const requiredTermGpa = neededPoints / planned;
      const maxPossibleGpa = (curGpa * done + scale * planned) / totalCredits;
      const minPossibleGpa = (curGpa * done) / totalCredits;
      const feasible = requiredTermGpa <= scale + 1e-9 && requiredTermGpa >= -1e-9;

      const data = {
        mode: 'target_gpa',
        currentGpa: curGpa,
        completedCredits: done,
        plannedCredits: planned,
        targetGpa: target,
        requiredUpcomingGpa: Number(requiredTermGpa.toFixed(3)),
        maxPossibleGpa: Number(maxPossibleGpa.toFixed(3)),
        minPossibleGpa: Number(minPossibleGpa.toFixed(3)),
        feasible,
      };
      const summary = [
        `Required Upcoming GPA: ${requiredTermGpa.toFixed(3)} / ${scale.toFixed(1)} across ${planned} credits`,
        `Status: ${requiredTermGpa <= 0 ? 'Already secured regardless of upcoming grades' : feasible ? 'Achievable' : `Not reachable this term (max possible cumulative GPA is ${maxPossibleGpa.toFixed(3)})`}`,
        `Cumulative GPA Range After Term: ${minPossibleGpa.toFixed(3)} (0.0 term) to ${maxPossibleGpa.toFixed(3)} (${scale.toFixed(1)} term)`,
      ];
      return jsonReport('gpa-forecast.json', summary, data);
    }

    const current = requireFinite(values.currentGradePct, 'Current grade %', { min: 0, max: 150 });
    const target = requireFinite(values.targetGradePct, 'Target grade %', { min: 0, max: 150 });
    const weight = requireFinite(values.finalWeightPct, 'Final exam weight %', { min: 1, max: 100 }) / 100;
    const needed = (target - current * (1 - weight)) / weight;
    const maxGrade = current * (1 - weight) + 100 * weight;
    const minGrade = current * (1 - weight);
    const status = needed <= 0 ? 'Already guaranteed (even with 0% on the final)'
      : needed <= 100 ? 'Achievable without extra credit'
      : 'Requires extra credit (> 100% needed)';

    const data = {
      mode: 'final_exam',
      currentGradePct: current,
      targetGradePct: target,
      finalWeightPct: Number((weight * 100).toFixed(2)),
      neededFinalScorePct: Number(needed.toFixed(2)),
      maxPossibleCourseGradePct: Number(maxGrade.toFixed(2)),
      minPossibleCourseGradePct: Number(minGrade.toFixed(2)),
      achievableWithoutExtraCredit: needed <= 100,
    };
    const summary = [
      `Score Needed on Final (${pct(weight * 100)} weight): ${pct(needed)}`,
      `Status: ${status}`,
      `Course Grade Range: ${pct(minGrade)} (if 0% on final) to ${pct(maxGrade)} (if 100% on final)`,
    ];
    return jsonReport('final-grade-needed.json', summary, data);
  },
};

// 2. Class Attendance & Minimum Eligibility Forecaster
const classAttendanceCalculator = {
  action: 'Check Attendance',
  fields: [
    number('attended', 'Classes attended so far', 24, 0, 10_000, 1),
    number('held', 'Total classes held so far', 30, 1, 10_000, 1),
    number('targetPct', 'Required minimum attendance (%)', 75, 1, 100),
    number('remainingClasses', 'Remaining classes in term (optional)', 15, 0, 10_000, 1),
  ],
  run(values) {
    const attended = Math.round(requireFinite(values.attended, 'Classes attended', { min: 0 }));
    const held = Math.round(requireFinite(values.held, 'Total classes held', { min: 1 }));
    if (attended > held) throw new Error('Attended classes cannot exceed total classes held.');
    const targetPct = requireFinite(values.targetPct, 'Required attendance %', { min: 1, max: 100 });
    const remaining = Math.round(requireFinite(values.remainingClasses ?? 0, 'Remaining classes', { min: 0 }));
    const t = targetPct / 100;

    const currentPct = (attended / held) * 100;
    const totalTerm = held + remaining;
    const maxFinalPct = ((attended + remaining) / totalTerm) * 100;
    const minNeededForTerm = Math.max(0, Math.ceil(t * totalTerm - attended));
    const safeSkipsTerm = Math.max(0, remaining - minNeededForTerm);

    let consecNeededNow = 0;
    if (currentPct < targetPct) {
      if (t >= 1) consecNeededNow = Infinity;
      else consecNeededNow = Math.max(0, Math.ceil((t * held - attended) / (1 - t)));
    }
    const safeSkipsNow = currentPct >= targetPct ? Math.floor(attended / t - held) : 0;

    const data = {
      attended,
      held,
      currentAttendancePct: Number(currentPct.toFixed(2)),
      targetPct,
      eligibleNow: currentPct + 1e-9 >= targetPct,
      safeSkipsRightNow: safeSkipsNow,
      consecutiveClassesToRecover: Number.isFinite(consecNeededNow) ? consecNeededNow : null,
      remainingClasses: remaining,
      maxPossibleEndOfTermPct: Number(maxFinalPct.toFixed(2)),
      mustAttendOfRemaining: minNeededForTerm,
      canSkipOfRemaining: safeSkipsTerm,
      termEligiblePossible: maxFinalPct + 1e-9 >= targetPct,
    };

    const summary = [
      `Current Attendance: ${attended}/${held} (${pct(currentPct)}) vs. ${pct(targetPct)} minimum`,
      currentPct + 1e-9 >= targetPct
        ? `Status: ELIGIBLE — you can miss up to ${safeSkipsNow} consecutive class(es) right now and stay >= ${targetPct}%.`
        : `Status: BELOW MINIMUM — attend the next ${Number.isFinite(consecNeededNow) ? consecNeededNow : 'all'} consecutive class(es) to reach ${targetPct}%.`,
      ...(remaining > 0 ? [
        `With ${remaining} classes left (term total ${totalTerm}): max possible is ${pct(maxFinalPct)}.`,
        maxFinalPct + 1e-9 >= targetPct
          ? `Term Plan: Attend at least ${minNeededForTerm}/${remaining} remaining classes (up to ${safeSkipsTerm} skip(s) allowed).`
          : `Warning: Even 100% attendance on remaining classes caps at ${pct(maxFinalPct)} (< ${targetPct}%).`,
      ] : []),
    ];
    return jsonReport('attendance-forecast.json', summary, data);
  },
};

// 3. Exam Revision & Spaced Study Schedule Planner
const SAMPLE_EXAMS_CSV = `Subject,Topic,ExamDate,HoursNeeded,Confidence
Calculus,Integration by Parts,2026-12-30,4,2
Calculus,Series Convergence,2026-12-30,5,1
Organic Chem,Reaction Mechanisms,2027-01-03,6,2
History,Post-War Treaties,2027-01-05,3,4`;

const examStudyPlanner = {
  action: 'Build Study Plan',
  fields: [
    text('startDate', 'Start date (YYYY-MM-DD)', '2026-12-22'),
    number('dailyHours', 'Max study hours per day', 4, 0.5, 16),
    area('topicsCsv', 'Exams & Topics (CSV: Subject,Topic,ExamDate,HoursNeeded,Confidence 1-5)', SAMPLE_EXAMS_CSV),
  ],
  run(values) {
    const startDt = parseIsoDate(values.startDate || '2026-12-22', 'Start date');
    const dailyCap = requireFinite(values.dailyHours, 'Max study hours per day', { min: 0.5, max: 16 });
    const rows = parseCsvRows(values.topicsCsv, 'Exams & Topics CSV');

    const tasks = rows.map((row, idx) => {
      const subject = pickField(row, ['subject', 'course']) || `Course ${idx + 1}`;
      const topic = pickField(row, ['topic', 'chapter', 'unit']) || `Topic ${idx + 1}`;
      const examDateStr = pickField(row, ['examdate', 'date', 'deadline']);
      const examDt = parseIsoDate(examDateStr, `${topic} ExamDate`);
      const hours = parseNumCell(pickField(row, ['hoursneeded', 'hours', 'effort']), `${topic} HoursNeeded`);
      const conf = parseNumCell(pickField(row, ['confidence', 'rating']) || '3', `${topic} Confidence`);
      if (hours <= 0) throw new Error(`HoursNeeded for "${topic}" must be positive.`);
      if (conf < 1 || conf > 5) throw new Error(`Confidence for "${topic}" must be between 1 and 5.`);
      const daysUntil = daysBetween(startDt, examDt);
      if (daysUntil < 1) throw new Error(`ExamDate for "${topic}" (${examDateStr}) must be after start date.`);
      return { subject, topic, examDt, examDateStr, remaining: hours, total: hours, conf };
    });

    const maxExamDt = new Date(Math.max(...tasks.map(t => t.examDt.getTime())));
    const totalDays = Math.min(180, daysBetween(startDt, maxExamDt));
    const schedule = [];
    const icsEvents = [];

    for (let d = 0; d < totalDays; d++) {
      const curDt = new Date(startDt.getTime() + d * 86_400_000);
      const dateStr = fmtDate(curDt);
      let capLeft = dailyCap;

      // Prioritize topics with earliest exam date and lowest confidence (urgency * weakness)
      const eligible = tasks
        .filter(t => t.remaining > 1e-6 && curDt.getTime() < t.examDt.getTime())
        .sort((a, b) => {
          const daysA = Math.max(1, daysBetween(curDt, a.examDt));
          const daysB = Math.max(1, daysBetween(curDt, b.examDt));
          const scoreA = (a.remaining / daysA) * (6 - a.conf);
          const scoreB = (b.remaining / daysB) * (6 - b.conf);
          return scoreB - scoreA;
        });

      for (const t of eligible) {
        if (capLeft <= 1e-6) break;
        const chunk = Math.min(capLeft, t.remaining, Math.max(1, dailyCap / 2));
        t.remaining = Math.max(0, t.remaining - chunk);
        capLeft -= chunk;
        schedule.push({
          Date: dateStr,
          Subject: t.subject,
          Topic: t.topic,
          Hours: chunk.toFixed(2),
          ExamDate: t.examDateStr,
          Confidence: t.conf,
        });
        const ymd = dateStr.replaceAll('-', '');
        icsEvents.push([
          'BEGIN:VEVENT',
          `UID:study-${ymd}-${schedule.length}@gumballz`,
          `DTSTART;VALUE=DATE:${ymd}`,
          `SUMMARY:Study ${t.subject}: ${t.topic} (${chunk.toFixed(1)}h)`,
          `DESCRIPTION:Exam on ${t.examDateStr}. Confidence ${t.conf}/5.`,
          'END:VEVENT',
        ].join('\r\n'));
      }
    }

    const uncovered = tasks.filter(t => t.remaining > 0.01);
    const totalPlanned = schedule.reduce((s, r) => s + Number(r.Hours), 0);
    const totalNeeded = tasks.reduce((s, t) => s + t.total, 0);
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GumballZ//Exam Study Planner//EN',
      ...icsEvents, 'END:VCALENDAR', '',
    ].join('\r\n');

    const summary = [
      `Scheduled ${totalPlanned.toFixed(1)}h of ${totalNeeded.toFixed(1)}h across ${new Set(schedule.map(r => r.Date)).size} study day(s) (cap ${dailyCap}h/day)`,
      uncovered.length === 0
        ? 'Status: All topics fully covered before their exam dates!'
        : `Warning: ${uncovered.length} topic(s) have unscheduled hours: ${uncovered.map(u => `${u.topic} (${u.remaining.toFixed(1)}h short)`).join(', ')}`,
    ];
    return csvReport('exam-study-plan.csv', summary, schedule, output('exam-study-plan.ics', ics, 'text/calendar'));
  },
};

// 4. Exam Time Allocation & Checkpoint Pacing Planner
const SAMPLE_SECTIONS_CSV = `Section,Marks,Difficulty
Part A: Multiple Choice,25,1
Part B: Short Problems,35,2
Part C: Long Essay,40,3`;

const examPacingPlanner = {
  action: 'Plan Exam Pacing',
  fields: [
    number('totalMinutes', 'Total exam duration (minutes)', 120, 10, 600, 1),
    number('reviewBufferMinutes', 'Final review / check buffer (minutes)', 10, 0, 120, 1),
    area('sectionsCsv', 'Exam sections (CSV: Section,Marks,Difficulty 1-3)', SAMPLE_SECTIONS_CSV),
  ],
  run(values) {
    const totalMin = Math.round(requireFinite(values.totalMinutes, 'Total duration', { min: 10, max: 600 }));
    const buffer = Math.round(requireFinite(values.reviewBufferMinutes ?? 10, 'Review buffer', { min: 0, max: totalMin - 5 }));
    const usable = totalMin - buffer;
    const rows = parseCsvRows(values.sectionsCsv, 'Sections CSV');

    const sections = rows.map((row, idx) => {
      const name = pickField(row, ['section', 'part', 'name']) || `Section ${idx + 1}`;
      const marks = parseNumCell(pickField(row, ['marks', 'points', 'weight']), `${name} Marks`);
      const diff = parseNumCell(pickField(row, ['difficulty', 'factor']) || '1', `${name} Difficulty`);
      if (marks <= 0) throw new Error(`Marks for "${name}" must be positive.`);
      if (diff < 0.5 || diff > 5) throw new Error(`Difficulty for "${name}" must be between 0.5 and 5.`);
      // Mild difficulty boost: weight = marks * (0.85 + 0.15 * diff)
      const weight = marks * (0.85 + 0.15 * diff);
      return { name, marks, diff, weight };
    });

    const totalWeight = sections.reduce((s, x) => s + x.weight, 0);
    const totalMarks = sections.reduce((s, x) => s + x.marks, 0);
    let cursor = 0;
    const out = sections.map(s => {
      const alloc = (s.weight / totalWeight) * usable;
      const start = cursor;
      cursor += alloc;
      return {
        Section: s.name,
        Marks: s.marks,
        ShareOfMarksPct: ((s.marks / totalMarks) * 100).toFixed(1),
        Difficulty: s.diff,
        AllocatedMinutes: alloc.toFixed(1),
        MinutesPerMark: (alloc / s.marks).toFixed(2),
        StartMinute: start.toFixed(1),
        CheckpointMinute: cursor.toFixed(1),
      };
    });

    if (buffer > 0) {
      out.push({
        Section: 'Final Review Buffer',
        Marks: 0,
        ShareOfMarksPct: '0.0',
        Difficulty: 0,
        AllocatedMinutes: buffer.toFixed(1),
        MinutesPerMark: '0.00',
        StartMinute: cursor.toFixed(1),
        CheckpointMinute: totalMin.toFixed(1),
      });
    }

    const summary = [
      `Exam Duration: ${totalMin} min (${usable} min working + ${buffer} min review buffer) | Total Marks: ${totalMarks}`,
      ...out.map(r => `  ${r.Section}: ${r.AllocatedMinutes} min (min ${r.StartMinute} → ${r.CheckpointMinute})`),
    ];
    return csvReport('exam-pacing-plan.csv', summary, out);
  },
};

// 5. Reading Load & Daily Page Target Planner
const SAMPLE_READINGS_CSV = `Title,StartPage,EndPage,DueDate
Constitutional Law Ch. 1-3,1,118,2026-12-28
Modern Macroeconomics,45,195,2027-01-02
Research Methods Reader,10,82,2027-01-05`;

const readingLoadPlanner = {
  action: 'Plan Reading Load',
  fields: [
    text('startDate', 'Start date (YYYY-MM-DD)', '2026-12-22'),
    number('pagesPerHour', 'Reading speed (pages/hour)', 22, 1, 200),
    number('maxHoursPerDay', 'Comfortable daily reading cap (hours/day)', 2.5, 0.25, 16),
    area('readingsCsv', 'Assigned readings (CSV: Title,StartPage,EndPage,DueDate)', SAMPLE_READINGS_CSV),
  ],
  run(values) {
    const startDt = parseIsoDate(values.startDate || '2026-12-22', 'Start date');
    const pph = requireFinite(values.pagesPerHour, 'Reading speed (pages/hour)', { min: 1, max: 200 });
    const maxHrs = requireFinite(values.maxHoursPerDay, 'Daily reading cap', { min: 0.25, max: 16 });
    const rows = parseCsvRows(values.readingsCsv, 'Readings CSV');

    let totalPages = 0;
    let totalHours = 0;
    let peakDailyPages = 0;
    const out = rows.map((row, idx) => {
      const title = pickField(row, ['title', 'book', 'reading', 'name']) || `Reading ${idx + 1}`;
      const startP = Math.round(parseNumCell(pickField(row, ['startpage', 'from', 'start']) || '1', `${title} StartPage`));
      const endP = Math.round(parseNumCell(pickField(row, ['endpage', 'to', 'pages', 'end']), `${title} EndPage`));
      if (endP < startP) throw new Error(`EndPage must be >= StartPage for "${title}".`);
      const pages = endP - startP + 1;
      const dueStr = pickField(row, ['duedate', 'due', 'deadline']);
      const dueDt = parseIsoDate(dueStr, `${title} DueDate`);
      const days = Math.max(1, daysBetween(startDt, dueDt));
      const hours = pages / pph;
      const pagesPerDay = pages / days;
      const hoursPerDay = hours / days;
      totalPages += pages;
      totalHours += hours;
      peakDailyPages += pagesPerDay;
      return {
        Title: title,
        Pages: pages,
        DueDate: dueStr,
        DaysAvailable: days,
        EstHoursTotal: hours.toFixed(2),
        DailyPagesTarget: Math.ceil(pagesPerDay),
        DailyHoursTarget: hoursPerDay.toFixed(2),
        Status: hoursPerDay > maxHrs ? 'OVERLOAD' : 'Manageable',
      };
    });

    const combinedDailyHrs = peakDailyPages / pph;
    const summary = [
      `Total Reading: ${num(totalPages, 0)} pages (~${totalHours.toFixed(1)}h @ ${pph} pages/hr) across ${out.length} assignment(s)`,
      `Combined Concurrent Pace: ~${Math.ceil(peakDailyPages)} pages/day (${combinedDailyHrs.toFixed(2)}h/day vs. ${maxHrs}h cap) → ${combinedDailyHrs > maxHrs ? 'OVERLOAD WARNING' : 'On Track'}`,
      ...out.map(r => `  ${r.Title}: ${r.DailyPagesTarget} pg/day (${r.DailyHoursTarget}h/day) due ${r.DueDate}`),
    ];
    return csvReport('reading-load-plan.csv', summary, out);
  },
};

// 6. Blank Page Recall ("Blurting") Active Recall Grader
const blankPageRecall = {
  action: 'Grade Recall',
  fields: [
    area('concepts', 'Reference concepts (one per line; optional aliases after "|", e.g. ATP | adenosine triphosphate)', 'Mitochondria | powerhouse\nGlycolysis\nKrebs Cycle | Citric Acid Cycle\nOxidative Phosphorylation\nATP Synthase\nElectron Transport Chain'),
    area('recallText', 'Your blank-page recall ("blurt") text', 'Cellular respiration starts with glycolysis in the cytoplasm, then enters the mitochondria for the citric acid cycle. Next the electron transport chain builds a proton gradient so ATP synthase produces ATP.'),
  ],
  run(values) {
    const conceptLines = String(values.concepts ?? '').split(/\n+/).map(s => s.trim()).filter(Boolean);
    if (!conceptLines.length) throw new Error('Enter at least one reference concept.');
    const recallRaw = String(values.recallText ?? '').trim();
    if (!recallRaw) throw new Error('Enter your recall text to grade.');

    const norm = s => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const recallNorm = ` ${norm(recallRaw)} `;
    const recallWords = new Set(recallNorm.trim().split(' ').filter(w => w.length > 2));

    let matched = 0, partial = 0, missed = 0;
    const rows = conceptLines.map(line => {
      const variants = line.split('|').map(s => s.trim()).filter(Boolean);
      const primary = variants[0];
      let status = 'MISSED';
      let matchedTerm = '';
      for (const v of variants) {
        const nv = norm(v);
        if (nv && recallNorm.includes(` ${nv} `)) {
          status = 'MATCHED';
          matchedTerm = v;
          break;
        }
      }
      if (status === 'MISSED') {
        // Check partial multi-word overlap
        for (const v of variants) {
          const toks = norm(v).split(' ').filter(w => w.length > 2);
          const hits = toks.filter(w => recallWords.has(w));
          if (toks.length >= 2 && hits.length >= Math.ceil(toks.length / 2)) {
            status = 'PARTIAL';
            matchedTerm = hits.join(', ');
            break;
          }
        }
      }
      if (status === 'MATCHED') matched++;
      else if (status === 'PARTIAL') partial++;
      else missed++;
      return { Concept: primary, Status: status, MatchedVia: matchedTerm };
    });

    const total = rows.length;
    const scorePct = ((matched + 0.5 * partial) / total) * 100;
    const missedList = rows.filter(r => r.Status === 'MISSED').map(r => r.Concept);
    const summary = [
      `Recall Score: ${pct(scorePct)} — Matched: ${matched}/${total} | Partial: ${partial} | Missed: ${missed}`,
      missedList.length ? `Review Next (Missed): ${missedList.join(', ')}` : 'Perfect coverage — every concept recalled!',
    ];
    return csvReport('blank-page-recall.csv', summary, rows);
  },
};

// 7. Cloze Deletion Flashcard Generator (Anki / CSV)
const SAMPLE_CLOZE_NOTES = `The {{mitochondria}} generates most of the cell's supply of {{ATP}}.
In economics, {{opportunity cost}} is the value of the next-best alternative forgone.
Newton's second law states that [[force]] equals [[mass]] times [[acceleration]].`;

const clozeFlashcardGenerator = {
  action: 'Generate Cloze Cards',
  fields: [
    area('notes', 'Study notes (wrap target terms in {{term}} or [[term]])', SAMPLE_CLOZE_NOTES),
    pick('grouping', 'Cloze card mode', ['One card per cloze (c1, c2...)', 'Single card per sentence (all c1)']),
    text('tags', 'Optional Anki tags (space-separated)', 'biology exam-prep'),
  ],
  run(values) {
    const raw = String(values.notes ?? '').trim();
    if (!raw) throw new Error('Provide study notes with {{term}} or [[term]] cloze markers.');
    const lines = raw.split(/\n+/).map(s => s.trim()).filter(Boolean);
    const single = (values.grouping || '').includes('Single card');
    const tags = String(values.tags ?? '').trim();

    const cards = [];
    const ankiLines = [];
    for (const line of lines) {
      let idx = 0;
      const answers = [];
      const ankiText = line.replace(/\{\{([^{}]+)\}\}|\[\[([^\[\]]+)\]\]/g, (_, a, b) => {
        const term = (a ?? b).trim();
        idx += 1;
        answers.push(term);
        const cNum = single ? 1 : idx;
        return `{{c${cNum}::${term}}}`;
      });
      if (!answers.length) continue;

      if (single) {
        const prompt = line.replace(/\{\{([^{}]+)\}\}|\[\[([^\[\]]+)\]\]/g, '[...]');
        cards.push({ Prompt: prompt, Answer: answers.join(' | '), AnkiCloze: ankiText, Tags: tags });
      } else {
        answers.forEach((ans, i) => {
          let cur = 0;
          const prompt = line.replace(/\{\{([^{}]+)\}\}|\[\[([^\[\]]+)\]\]/g, (_, a, b) => {
            const term = (a ?? b).trim();
            return cur++ === i ? '[...]' : term;
          });
          cards.push({ Prompt: prompt, Answer: ans, AnkiCloze: ankiText, Tags: tags });
        });
      }
      ankiLines.push(`${ankiText}\t${tags}`);
    }

    if (!cards.length) throw new Error('No {{term}} or [[term]] markers found in your notes.');
    const summary = [
      `Generated ${cards.length} cloze flashcard(s) from ${ankiLines.length} note(s)`,
      `Exports: cloze-cards.csv (review table) + anki-cloze-import.tsv (tab-separated Anki Cloze import)`,
      ...cards.slice(0, 4).map((c, i) => `  ${i + 1}. ${c.Prompt}  →  ${c.Answer}`),
    ];
    return csvReport('cloze-cards.csv', summary, cards, output('anki-cloze-import.tsv', ankiLines.join('\n') + '\n', 'text/tab-separated-values'));
  },
};

// 8. Conflict-Free Weekly Class Timetable Builder
const SAMPLE_TIMETABLE_CSV = `Course,Days,Start,End,Room,Credits
CS 201 Data Structures,Mon/Wed/Fri,09:00,10:15,Gates 104,4
MATH 220 Linear Algebra,Tue/Thu,10:30,11:50,Hilbert 210,3
PHYS 150 Mechanics,Mon/Wed/Fri,11:00,12:15,Newton 12,4
HIST 110 World History,Tue/Thu,13:30,14:45,Hall 305,3`;

const DAY_MAP = {
  mon: 'MO', monday: 'MO', m: 'MO',
  tue: 'TU', tues: 'TU', tuesday: 'TU', t: 'TU',
  wed: 'WE', wednesday: 'WE', w: 'WE',
  thu: 'TH', thur: 'TH', thurs: 'TH', thursday: 'TH', r: 'TH',
  fri: 'FR', friday: 'FR', f: 'FR',
  sat: 'SA', saturday: 'SA',
  sun: 'SU', sunday: 'SU',
};
const DAY_OFFSET = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };

function parseTimeMin(raw, label) {
  const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) throw new Error(`${label} must use HH:MM 24-hour format (got "${raw}").`);
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh > 23 || mm > 59) throw new Error(`Invalid time "${raw}" for ${label}.`);
  return hh * 60 + mm;
}

const weeklyClassTimetable = {
  action: 'Build Timetable',
  fields: [
    text('termStartMonday', 'Term start Monday (YYYY-MM-DD, for .ics)', '2027-01-11'),
    number('termWeeks', 'Term length (weeks, for .ics)', 15, 1, 52, 1),
    area('classesCsv', 'Classes (CSV: Course,Days,Start,End,Room,Credits)', SAMPLE_TIMETABLE_CSV),
  ],
  run(values) {
    const startMon = parseIsoDate(values.termStartMonday || '2027-01-11', 'Term start Monday');
    const weeks = Math.round(requireFinite(values.termWeeks ?? 15, 'Term weeks', { min: 1, max: 52 }));
    const rows = parseCsvRows(values.classesCsv, 'Classes CSV');

    const blocks = [];
    let totalCredits = 0;
    let totalWeeklyMin = 0;
    const icsEvents = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const course = pickField(row, ['course', 'class', 'name', 'title']) || `Course ${i + 1}`;
      const daysRaw = pickField(row, ['days', 'day']);
      const startStr = pickField(row, ['start', 'starttime']);
      const endStr = pickField(row, ['end', 'endtime']);
      const room = pickField(row, ['room', 'location']) || 'TBD';
      const credits = parseNumCell(pickField(row, ['credits', 'units']) || '0', `${course} Credits`);

      const startMin = parseTimeMin(startStr, `${course} Start`);
      const endMin = parseTimeMin(endStr, `${course} End`);
      if (endMin <= startMin) throw new Error(`${course} End time must be after Start time.`);

      const dayCodes = daysRaw.split(/[/,\s]+/).map(d => DAY_MAP[d.toLowerCase()]).filter(Boolean);
      if (!dayCodes.length) throw new Error(`No valid days found for "${course}" ("${daysRaw}").`);

      totalCredits += credits;
      for (const code of dayCodes) {
        totalWeeklyMin += endMin - startMin;
        blocks.push({ Day: code, Course: course, Start: startStr, End: endStr, StartMin: startMin, EndMin: endMin, Room: room, Credits: credits });
        const dt = new Date(startMon.getTime() + DAY_OFFSET[code] * 86_400_000);
        const ymd = fmtDate(dt).replaceAll('-', '');
        const hhmm = s => s.replace(':', '').padStart(4, '0') + '00';
        icsEvents.push([
          'BEGIN:VEVENT',
          `UID:class-${i}-${code}@gumballz`,
          `DTSTART:${ymd}T${hhmm(startStr)}`,
          `DTEND:${ymd}T${hhmm(endStr)}`,
          `RRULE:FREQ=WEEKLY;COUNT=${weeks}`,
          `SUMMARY:${course}`,
          `LOCATION:${room}`,
          'END:VEVENT',
        ].join('\r\n'));
      }
    }

    // Conflict detection
    const conflicts = [];
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const a = blocks[i], b = blocks[j];
        if (a.Day === b.Day && a.StartMin < b.EndMin && b.StartMin < a.EndMin) {
          conflicts.push(`${a.Day}: ${a.Course} (${a.Start}-${a.End}) overlaps ${b.Course} (${b.Start}-${b.End})`);
        }
      }
    }

    blocks.sort((a, b) => DAY_OFFSET[a.Day] - DAY_OFFSET[b.Day] || a.StartMin - b.StartMin);
    const out = blocks.map(({ Day, Course, Start, End, Room, Credits }) => ({ Day, Course, Start, End, Room, Credits }));
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GumballZ//Weekly Timetable//EN',
      ...icsEvents, 'END:VCALENDAR', '',
    ].join('\r\n');

    const summary = [
      `Courses: ${rows.length} | Credits: ${num(totalCredits, 1)} | Weekly Class Time: ${(totalWeeklyMin / 60).toFixed(1)}h across ${blocks.length} sessions`,
      conflicts.length === 0
        ? 'Conflicts: None — conflict-free schedule!'
        : `CONFLICTS FOUND (${conflicts.length}): ${conflicts.join(' ; ')}`,
    ];
    return csvReport('weekly-timetable.csv', summary, out, output('weekly-timetable.ics', ics, 'text/calendar'));
  },
};

// 9. BibTeX / RIS / CSL-JSON Reference Manager & Converter
const SAMPLE_BIBTEX = `@article{vaswani2017attention,
  author = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki},
  title = {Attention Is All You Need},
  journal = {Advances in Neural Information Processing Systems},
  year = {2017},
  volume = {30},
  doi = {10.48550/arXiv.1706.03762}
}

@book{knuth1997art,
  author = {Knuth, Donald E.},
  title = {The Art of Computer Programming, Volume 1},
  publisher = {Addison-Wesley},
  year = {1997}
}`;

function parseBibtex(raw) {
  const entries = [];
  const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)\n\}/g;
  let m;
  while ((m = re.exec(raw + '\n')) !== null) {
    const type = m[1].toLowerCase();
    const key = m[2].trim();
    const body = m[3];
    const fields = {};
    const fieldRe = /(\w+)\s*=\s*(?:\{([^{}]*)\}|"([^"]*)"|(\d+))/g;
    let fm;
    while ((fm = fieldRe.exec(body)) !== null) {
      fields[fm[1].toLowerCase()] = (fm[2] ?? fm[3] ?? fm[4] ?? '').replace(/\s+/g, ' ').trim();
    }
    entries.push({ type, key, ...fields });
  }
  return entries;
}

function parseRis(raw) {
  const blocks = raw.split(/\nER\s*-/).map(b => b.trim()).filter(Boolean);
  const entries = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split(/\r?\n/);
    const authors = [];
    const e = { type: 'article', key: `ref${i + 1}` };
    for (const ln of lines) {
      const m = ln.match(/^([A-Z0-9]{2})\s*-\s*(.*)$/);
      if (!m) continue;
      const [, tag, val] = m;
      const v = val.trim();
      if (tag === 'TY') e.type = v === 'BOOK' ? 'book' : v === 'CONF' ? 'inproceedings' : 'article';
      else if (tag === 'AU' || tag === 'A1') authors.push(v);
      else if (tag === 'TI' || tag === 'T1') e.title = v;
      else if (tag === 'JO' || tag === 'JF' || tag === 'T2') e.journal = v;
      else if (tag === 'PB') e.publisher = v;
      else if (tag === 'PY' || tag === 'Y1') e.year = v.slice(0, 4);
      else if (tag === 'VL') e.volume = v;
      else if (tag === 'DO') e.doi = v;
      else if (tag === 'ID') e.key = v;
    }
    if (authors.length) e.author = authors.join(' and ');
    if (e.title || e.author) entries.push(e);
  }
  return entries;
}

const bibtexRisToolkit = {
  action: 'Convert & Audit References',
  fields: [
    area('referencesText', 'BibTeX or RIS entries', SAMPLE_BIBTEX),
    pick('outputFormat', 'Output format', ['IEEE Formatted', 'APA 7 Formatted', 'Vancouver Formatted', 'RIS', 'CSL-JSON', 'BibTeX']),
    flag('deduplicate', 'Deduplicate by DOI / normalized title', true),
    files('file', 'Or choose a local .bib / .ris file', '.bib,.ris,.txt,text/plain', false, false),
  ],
  needsFile: values => !String(values.referencesText ?? '').trim() && !values.file?.length,
  async run(values) {
    const raw = await resolveTextInput(values.referencesText, values.file, 'BibTeX or RIS');
    const isRis = /^\s*TY\s*-/m.test(raw);
    let entries = isRis ? parseRis(raw) : parseBibtex(raw);
    if (!entries.length) throw new Error('Could not parse any BibTeX (@type{key,...}) or RIS (TY  - ...) entries.');

    const warnings = [];
    const seen = new Set();
    const deduped = [];
    for (const e of entries) {
      if (!e.title) warnings.push(`${e.key}: missing title`);
      if (!e.author) warnings.push(`${e.key}: missing author`);
      if (!e.year) warnings.push(`${e.key}: missing year`);
      const sig = (e.doi ? `doi:${e.doi.toLowerCase()}` : `t:${(e.title || e.key).toLowerCase().replace(/[^a-z0-9]/g, '')}`);
      if (values.deduplicate && seen.has(sig)) continue;
      seen.add(sig);
      deduped.push(e);
    }

    const fmt = values.outputFormat || 'IEEE Formatted';
    let outText = '';
    let fname = 'references.txt';
    let mime = 'text/plain';

    if (fmt === 'CSL-JSON') {
      const csl = deduped.map(e => ({
        id: e.key,
        type: e.type === 'book' ? 'book' : 'article-journal',
        title: e.title || '',
        author: (e.author || '').split(/\s+and\s+/i).filter(Boolean).map(a => {
          const parts = a.split(',').map(s => s.trim());
          return parts.length === 2 ? { family: parts[0], given: parts[1] } : { literal: a };
        }),
        issued: e.year ? { 'date-parts': [[Number(e.year) || e.year]] } : undefined,
        'container-title': e.journal,
        publisher: e.publisher,
        volume: e.volume,
        DOI: e.doi,
      }));
      outText = JSON.stringify(csl, null, 2) + '\n';
      fname = 'references.csl.json'; mime = 'application/json';
    } else if (fmt === 'RIS') {
      outText = deduped.map(e => [
        `TY  - ${e.type === 'book' ? 'BOOK' : 'JOUR'}`,
        `ID  - ${e.key}`,
        ...(e.author ? e.author.split(/\s+and\s+/i).map(a => `AU  - ${a.trim()}`) : []),
        ...(e.title ? [`TI  - ${e.title}`] : []),
        ...(e.journal ? [`JO  - ${e.journal}`] : []),
        ...(e.publisher ? [`PB  - ${e.publisher}`] : []),
        ...(e.year ? [`PY  - ${e.year}`] : []),
        ...(e.volume ? [`VL  - ${e.volume}`] : []),
        ...(e.doi ? [`DO  - ${e.doi}`] : []),
        'ER  -',
      ].join('\n')).join('\n\n') + '\n';
      fname = 'references.ris';
    } else if (fmt === 'BibTeX') {
      outText = deduped.map(e => {
        const kv = Object.entries(e).filter(([k]) => k !== 'type' && k !== 'key').map(([k, v]) => `  ${k} = {${v}}`);
        return `@${e.type}{${e.key},\n${kv.join(',\n')}\n}`;
      }).join('\n\n') + '\n';
      fname = 'references.bib';
    } else if (fmt === 'IEEE Formatted') {
      outText = deduped.map((e, i) => `[${i + 1}] ${e.author || 'Unknown'}, "${e.title || 'Untitled'}," ${e.journal || e.publisher || ''}${e.volume ? `, vol. ${e.volume}` : ''}${e.year ? `, ${e.year}` : ''}.${e.doi ? ` doi: ${e.doi}.` : ''}`).join('\n') + '\n';
    } else if (fmt === 'APA 7 Formatted') {
      outText = deduped.map(e => `${e.author || 'Unknown'} (${e.year || 'n.d.'}). ${e.title || 'Untitled'}. ${e.journal || e.publisher || ''}${e.volume ? `, ${e.volume}` : ''}.${e.doi ? ` https://doi.org/${e.doi}` : ''}`).join('\n') + '\n';
    } else {
      outText = deduped.map((e, i) => `${i + 1}. ${e.author || 'Unknown'}. ${e.title || 'Untitled'}. ${e.journal || e.publisher || ''}. ${e.year || ''}${e.volume ? `;${e.volume}` : ''}.${e.doi ? ` doi:${e.doi}` : ''}`).join('\n') + '\n';
    }

    const summary = [
      `Parsed ${entries.length} ${isRis ? 'RIS' : 'BibTeX'} entry(s) → ${deduped.length} unique (${entries.length - deduped.length} duplicate(s) removed) | Format: ${fmt}`,
      ...(warnings.length ? [`Validation warnings (${warnings.length}): ${warnings.slice(0, 5).join('; ')}`] : ['Validation: All entries have author, title, and year.']),
      '',
      outText.trim(),
    ];
    return [{ text: summary.join('\n') }, ...output(fname, outText, mime)];
  },
};

// 10. CSV to LaTeX booktabs & Markdown Table Generator
const SAMPLE_LATEX_CSV = `Model,Accuracy (%),F1 Score,Latency (ms)
Baseline,84.2,0.821,12.4
CNN-Small,89.6,0.884,18.9
Transformer,93.1,0.927,31.2`;

const escapeLatex = s => String(s ?? '')
  .replace(/\\/g, '\\textbackslash{}')
  .replace(/([&%$#_{}])/g, '\\$1')
  .replace(/~/g, '\\textasciitilde{}')
  .replace(/\^/g, '\\textasciicircum{}');

const latexTableGenerator = {
  action: 'Generate LaTeX Table',
  fields: [
    area('tableCsv', 'Table data (CSV)', SAMPLE_LATEX_CSV),
    text('caption', 'Table caption', 'Model Evaluation Results'),
    text('label', 'LaTeX label', 'tab:results'),
    flag('booktabs', 'Use booktabs (\\toprule, \\midrule, \\bottomrule)', true),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.tableCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const raw = await resolveTextInput(values.tableCsv, values.file, 'CSV table');
    const parsed = Papa.parse(raw.trim(), { skipEmptyLines: 'greedy' });
    const rows = parsed.data.filter(r => r.some(c => String(c ?? '').trim() !== ''));
    if (rows.length < 2) throw new Error('CSV must include a header row and at least one data row.');

    const header = rows[0].map(c => String(c ?? '').trim());
    const body = rows.slice(1);
    const colAlign = header.map((_, ci) => {
      const numeric = body.every(r => /^-?[\d,.]+%?$/.test(String(r[ci] ?? '').trim()));
      return numeric ? 'r' : 'l';
    }).join('');

    const useBook = values.booktabs !== false;
    const hRuleTop = useBook ? '\\toprule' : '\\hline';
    const hRuleMid = useBook ? '\\midrule' : '\\hline';
    const hRuleBot = useBook ? '\\bottomrule' : '\\hline';

    const lines = [
      '\\begin{table}[htbp]',
      '  \\centering',
      ...(values.caption ? [`  \\caption{${escapeLatex(values.caption)}}`] : []),
      ...(values.label ? [`  \\label{${values.label.trim()}}`] : []),
      `  \\begin{tabular}{${colAlign}}`,
      `    ${hRuleTop}`,
      `    ${header.map(escapeLatex).join(' & ')} \\\\`,
      `    ${hRuleMid}`,
      ...body.map(r => `    ${header.map((_, ci) => escapeLatex(String(r[ci] ?? '').trim())).join(' & ')} \\\\`),
      `    ${hRuleBot}`,
      '  \\end{tabular}',
      '\\end{table}',
    ];
    const tex = lines.join('\n') + '\n';
    return [{ text: tex.trim() }, ...output('table.tex', tex, 'application/x-tex')];
  },
};

// 11. Academic Writing Style, Passive Voice & Hedging Auditor
const SAMPLE_ESSAY = `In this paper, it was observed that the results might perhaps suggest a very interesting trend. We think the experiment was conducted carefully, and the samples were analyzed by the lab team. Obviously, this doesn't prove everything, and in order to evaluate the hypothesis, basically more data should be collected in the future.`;

const academicStyleChecker = {
  action: 'Audit Academic Prose',
  fields: [
    area('prose', 'Paste essay or paper draft', SAMPLE_ESSAY),
    number('maxSentenceWords', 'Long sentence alert threshold (words)', 30, 12, 80, 1),
  ],
  run(values) {
    const prose = String(values.prose ?? '').trim();
    if (!prose) throw new Error('Paste text to audit.');
    const maxLen = Math.round(requireFinite(values.maxSentenceWords ?? 30, 'Max sentence words', { min: 12, max: 80 }));

    const words = prose.match(/[A-Za-z0-9'-]+/g) || [];
    if (!words.length) throw new Error('No words found in input.');
    const sentences = prose.split(/(?<=[.!?])\s+/).filter(Boolean);

    const passiveMatches = prose.match(/\b(?:am|is|are|was|were|be|been|being)\s+[a-z]+(?:ed|en|wn|nt)\b/gi) || [];
    const hedgeMatches = prose.match(/\b(?:might|perhaps|maybe|possibly|seem(?:s|ed)?|appear(?:s|ed)?|somewhat|relatively|arguably|tend(?:s|ed)?\s+to)\b/gi) || [];
    const fillerMatches = prose.match(/\b(?:very|really|basically|actually|obviously|literally|in order to|due to the fact that|a lot of)\b/gi) || [];
    const contractionMatches = prose.match(/\b[A-Za-z]+n't\b|\b(?:it's|that's|there's|we're|they're|you're|I'm|I've|don't|can't|won't)\b/gi) || [];
    const firstPerson = prose.match(/\b(?:I|me|my|mine|we|us|our|ours)\b/g) || [];
    const longSentences = sentences.filter(s => (s.match(/[A-Za-z0-9'-]+/g) || []).length > maxLen);

    const uniqueWords = new Set(words.map(w => w.toLowerCase()));
    const ttr = (uniqueWords.size / words.length) * 100;
    const avgSentenceLen = words.length / Math.max(1, sentences.length);

    const report = {
      wordCount: words.length,
      sentenceCount: sentences.length,
      avgSentenceWords: Number(avgSentenceLen.toFixed(1)),
      lexicalDiversityPct: Number(ttr.toFixed(1)),
      passiveVoiceCount: passiveMatches.length,
      passiveExamples: passiveMatches.slice(0, 10),
      hedgingCount: hedgeMatches.length,
      hedgingExamples: hedgeMatches.slice(0, 10),
      fillerWordinessCount: fillerMatches.length,
      fillerExamples: fillerMatches.slice(0, 10),
      contractionsCount: contractionMatches.length,
      contractions: contractionMatches.slice(0, 10),
      firstPersonCount: firstPerson.length,
      longSentencesCount: longSentences.length,
    };

    const summary = [
      `Words: ${words.length} | Sentences: ${sentences.length} | Avg Length: ${avgSentenceLen.toFixed(1)} words | Lexical Diversity: ${pct(ttr, 1)}`,
      `Passive Voice (${passiveMatches.length}): ${passiveMatches.slice(0, 5).join(', ') || 'None'}`,
      `Hedging (${hedgeMatches.length}): ${hedgeMatches.slice(0, 5).join(', ') || 'None'}`,
      `Filler / Wordiness (${fillerMatches.length}): ${fillerMatches.slice(0, 5).join(', ') || 'None'}`,
      `Contractions (${contractionMatches.length}): ${contractionMatches.slice(0, 5).join(', ') || 'None'} | First-Person Pronouns: ${firstPerson.length} | Long Sentences (>${maxLen}w): ${longSentences.length}`,
    ];
    return jsonReport('academic-style-audit.json', summary, report);
  },
};

// 12. Literature Review Synthesis Matrix (CSV / Markdown)
const SAMPLE_LIT_CSV = `Citation,Year,Theme,Method,SampleSize,KeyFinding,Limitation
Smith et al. (2023),2023,Spaced Repetition,RCT,240,18% higher retention at 30 days,Single university cohort
Lee & Patel (2024),2024,Active Recall,Quasi-experimental,185,Blurting outperformed rereading by 0.6 SD,Short 2-week follow-up
Garcia (2025),2025,Spaced Repetition,Meta-analysis,4200,Optimal gap scales with retention interval,Heterogeneous subject domains`;

const literatureReviewMatrix = {
  action: 'Build Synthesis Matrix',
  fields: [
    area('papersCsv', 'Papers (CSV: Citation,Year,Theme,Method,SampleSize,KeyFinding,Limitation)', SAMPLE_LIT_CSV),
    files('file', 'Or choose a local CSV file', '.csv,text/csv', false, false),
  ],
  needsFile: values => !String(values.papersCsv ?? '').trim() && !values.file?.length,
  async run(values) {
    const raw = await resolveTextInput(values.papersCsv, values.file, 'Literature CSV');
    const rows = parseCsvRows(raw, 'Literature CSV');

    const byTheme = new Map();
    const byMethod = new Map();
    const years = [];
    const normalized = rows.map((row, i) => {
      const citation = pickField(row, ['citation', 'paper', 'author', 'source']) || `Paper ${i + 1}`;
      const year = pickField(row, ['year', 'date']) || 'n.d.';
      const theme = pickField(row, ['theme', 'topic', 'category']) || 'General';
      const method = pickField(row, ['method', 'design', 'methodology']) || 'Unspecified';
      const sample = pickField(row, ['samplesize', 'sample', 'n']) || 'N/A';
      const finding = pickField(row, ['keyfinding', 'finding', 'findings', 'result']) || '';
      const limitation = pickField(row, ['limitation', 'limitations', 'gap']) || '';
      if (/^\d{4}$/.test(year)) years.push(Number(year));
      byTheme.set(theme, (byTheme.get(theme) ?? 0) + 1);
      byMethod.set(method, (byMethod.get(method) ?? 0) + 1);
      return { Citation: citation, Year: year, Theme: theme, Method: method, SampleSize: sample, KeyFinding: finding, Limitation: limitation };
    });

    const cols = ['Citation', 'Year', 'Theme', 'Method', 'SampleSize', 'KeyFinding', 'Limitation'];
    const escMd = s => String(s ?? '').replace(/\|/g, '\\|');
    const md = [
      `| ${cols.join(' | ')} |`,
      `| ${cols.map(() => '---').join(' | ')} |`,
      ...normalized.map(r => `| ${cols.map(c => escMd(r[c])).join(' | ')} |`),
      '',
    ].join('\n');

    const yearSpan = years.length ? `${Math.min(...years)}–${Math.max(...years)}` : 'N/A';
    const summary = [
      `Literature Matrix: ${normalized.length} paper(s) | Years: ${yearSpan}`,
      `Themes: ${[...byTheme.entries()].map(([k, v]) => `${k} (${v})`).join(', ')}`,
      `Methods: ${[...byMethod.entries()].map(([k, v]) => `${k} (${v})`).join(', ')}`,
    ];
    return csvReport('literature-review-matrix.csv', summary, normalized, output('literature-review-matrix.md', md, 'text/markdown'));
  },
};

export const studentStudyWriting = {
  'final-grade-gpa-planner': finalGradeGpaPlanner,
  'class-attendance-calculator': classAttendanceCalculator,
  'exam-study-planner': examStudyPlanner,
  'exam-pacing-planner': examPacingPlanner,
  'reading-load-planner': readingLoadPlanner,
  'blank-page-recall': blankPageRecall,
  'cloze-flashcard-generator': clozeFlashcardGenerator,
  'weekly-class-timetable': weeklyClassTimetable,
  'bibtex-ris-toolkit': bibtexRisToolkit,
  'latex-table-generator': latexTableGenerator,
  'academic-style-checker': academicStyleChecker,
  'literature-review-matrix': literatureReviewMatrix,
};

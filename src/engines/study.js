import { area, number, pick, text, output, escapeHtml } from './common.js';
import { mathTools } from './study-math.js';
import { planning } from './planning.js';

function printable(name, rows) {
  const html =
    '<!doctype html><meta charset="utf-8"><title>' +
    name +
    '</title><style>body{font:18px/1.6 system-ui;margin:2em;overflow-wrap:anywhere}li{margin-bottom:2em;break-inside:avoid}h2{break-before:page}</style><h1>' +
    name +
    '</h1>Name ____________________<ol>' +
    rows.map(([q]) => '<li>' + escapeHtml(q) + '<br>________________________</li>').join('') +
    '</ol><h2>Answer key</h2><ol>' +
    rows.map(([, a]) => '<li>' + escapeHtml(a) + '</li>').join('') +
    '</ol>';
  return [
    {
      name: name + '.html',
      html,
      blob: new Blob([html], { type: 'text/html' }),
      text: 'Download and open the HTML file to print. The answer key starts on a new page.',
    },
  ];
}

function quiz({ questions }) {
  const rows = questions
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split('|').map((s) => s.trim()));
  if (rows.length > 200 || rows.some((row) => row.length !== 2 || row.some((s) => !s)))
    throw new Error('Enter up to 200 lines of question | answer.');
  return printable('Quiz', rows);
}

function worksheet({ count, maximum, operation }) {
  if (!count || !maximum) throw new Error('Choose a positive count and maximum.');
  const random = () => Math.floor(Math.random() * maximum) + 1;
  return printable(
    'Worksheet',
    Array.from({ length: count }, () => {
      const a = random(),
        b = random();
      switch (operation) {
        case 'Subtract':
          return [Math.max(a, b) + ' − ' + Math.min(a, b), String(Math.abs(a - b))];
        case 'Multiply':
          return [a + ' × ' + b, String(a * b)];
        case 'Divide':
          return [a * b + ' ÷ ' + a, String(b)];
        default:
          return [a + ' + ' + b, String(a + b)];
      }
    }),
  );
}

function bibliography({ sources, style }) {
  const bib = [];
  const citations = sources
    .trim()
    .split(/\r?\n/)
    .map((line, i) => {
      const [last, first, year, title, publisher, url = '', extra] = line.split('|').map((s) => s.trim());
      if (
        !last ||
        !first ||
        !/^\d{4}$/.test(year) ||
        !title ||
        !publisher ||
        extra !== undefined ||
        /[{}\\]/.test(line)
      )
        throw new Error(
          'Use surname | given names | year | title | publisher | optional URL. Omit braces and backslashes.',
        );
      const fields = { author: last + ', ' + first, year, title, publisher, ...(url ? { url } : {}) };
      bib.push(
        '@book{source' +
          (i + 1) +
          ',\n' +
          Object.entries(fields)
            .map(([k, v]) => '  ' + k + ' = {' + v.replace(/[&%$#_]/g, (c) => '\\' + c) + '}')
            .join(',\n') +
          '\n}',
      );
      const initials = first
        .split(/\s+/)
        .map((s) => Array.from(s)[0] + '.')
        .join(' ');
      const author = last + ', ' + first;
      const tail = url ? ' ' + url : '';
      if (style === 'APA')
        return last + ', ' + initials + ' (' + year + '). ' + title + '. ' + publisher + '.' + tail;
      if (style === 'Chicago') return author + '. ' + year + '. ' + title + '. ' + publisher + '.' + tail;
      return author + '. ' + title + '. ' + publisher + ', ' + year + '.' + tail;
    });
  return [
    ...output('bibliography.txt', citations.sort((a, b) => a.localeCompare(b)).join('\n\n')),
    ...output('sources.bib', bib.join('\n\n'), 'application/x-bibtex'),
  ];
}

async function wordCloud({ input, exclude }) {
  const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const stop = new Set(words(exclude)),
    counts = new Map();
  for (const word of words(input))
    if (!stop.has(word) && word.length <= 60) counts.set(word, (counts.get(word) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 80);
  if (!top.length) throw new Error('Enter words up to 60 characters long or adjust the exclusions.');
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 800;
  const ctx = canvas.getContext('2d'),
    boxes = [];
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1200, 800);
  ctx.textBaseline = 'middle';
  for (const [word, count] of top) {
    const h = Math.round(18 + 88 * Math.sqrt(count / top[0][1]));
    ctx.font = 'bold ' + h + 'px system-ui';
    const w = Math.min(1100, ctx.measureText(word).width) + 12;
    for (let i = 0; i < 2000; i++) {
      const t = i * 0.18,
        x = 600 - w / 2 + 1.9 * t * Math.cos(t),
        y = 400 - h / 2 + t * Math.sin(t);
      if (
        x < 0 ||
        y < 0 ||
        x + w > 1200 ||
        y + h > 800 ||
        boxes.some((b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y)
      )
        continue;
      ctx.fillStyle = ['#3053bd', '#994173', '#127568', '#91560f'][boxes.length % 4];
      ctx.fillText(word, x + 6, y + h / 2, w - 12);
      boxes.push({ x, y, w, h });
      break;
    }
  }
  return [
    {
      name: 'cloud.png',
      blob: await new Promise((resolve) => canvas.toBlob(resolve)),
      text: top.map(([w, n]) => w + ' — ' + n).join('\n'),
    },
  ];
}

function motion({ shape, label, seconds, effect }) {
  if (!seconds || label.length > 32) throw new Error('Choose a duration and use at most 32 characters.');
  const shapes = {
    Circle: '<circle r="80"/>',
    Square: '<rect x="-70" y="-70" width="140" height="140" rx="14"/>',
    Diamond: '<path d="M0 -95L95 0 0 95 -95 0Z"/>',
  };
  const animation = {
    Spin: ['rotate', '0;360'],
    Pulse: ['scale', '0.75;1.1;0.75'],
    Bounce: ['translate', '0 25;0 -25;0 25'],
  }[effect];
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260" width="400" height="260"><g transform="translate(200 130)"><g fill="#3758bf"><animateTransform attributeName="transform" type="' +
    animation[0] +
    '" values="' +
    animation[1] +
    '" dur="' +
    seconds +
    's" repeatCount="indefinite"/>' +
    shapes[shape] +
    '<text text-anchor="middle" y="6" fill="white" font-family="sans-serif" font-size="' +
    Math.min(22, 180 / Math.max(1, label.length)) +
    '">' +
    escapeHtml(label) +
    '</text></g></g></svg>';
  return output('motion.svg', svg, 'image/svg+xml');
}

export const study = {
  ...mathTools,
  ...planning,
  'quiz-maker': {
    fields: [area('questions', 'Question | answer per line', 'Capital of Italy? | Rome\nWhat is 6 × 7? | 42')],
    run: quiz,
  },
  'worksheet-generator': {
    fields: [
      pick('operation', 'Operation', ['Add', 'Subtract', 'Multiply', 'Divide']),
      number('count', 'Problems', 15, 1, 200, 1),
      number('maximum', 'Largest operand (factor for division)', 12, 1, 10000, 1),
    ],
    run: worksheet,
  },
  'citation-generator': {
    fields: [
      area(
        'sources',
        'Books, one per line: surname | given names | year | title | publisher | optional URL',
        'Austen | Jane | 1813 | Pride and Prejudice | T. Egerton',
      ),
      pick('style', 'Plain text style', ['APA', 'MLA', 'Chicago']),
    ],
    run: bibliography,
  },
  'word-cloud': {
    fields: [
      area('input', 'Source text', 'coffee cocoa coffee tea coffee beans tea chocolate milk coffee espresso tea'),
      text('exclude', 'Words to exclude', 'the a and of to is in'),
    ],
    run: wordCloud,
  },
  'svg-motion-generator': {
    fields: [
      pick('shape', 'Shape', ['Square', 'Circle', 'Diamond']),
      text('label', 'Label (up to 32 characters)', 'Hello'),
      pick('effect', 'Motion', ['Pulse', 'Spin', 'Bounce']),
      number('seconds', 'Loop duration in seconds', 2, 0.1, 120),
    ],
    run: motion,
  },
  'graphql-formatter': {
    fields: [area('input', 'GraphQL document', 'query Books {books{id title author{name}}}')],
    async run({ input }) {
      if (!input.trim()) throw new Error('Enter a GraphQL document.');
      const [{ format }, plugin] = await Promise.all([
        import('prettier/standalone'),
        import('prettier/plugins/graphql'),
      ]);
      return output('formatted.graphql', await format(input, { parser: 'graphql', plugins: [plugin] }));
    },
  },
};

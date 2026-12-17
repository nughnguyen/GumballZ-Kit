import { area, number, pick, text, output } from './common.js';

function rows(input, limit) {
  const values = input
    .trim()
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .split(/\s*,\s*|\s+/)
        .map((item) => (item ? Number(item) : NaN)),
    );
  if (
    values.length > limit ||
    values.some((row) => row.length !== values[0].length || !row.every(Number.isFinite))
  )
    throw new Error('Use equal-length rows of numbers, up to ' + limit + ' rows.');
  return values;
}
function fmt(n) {
  if (!Number.isFinite(n)) throw new Error('Result outside numeric range.');
  return String(Number(n.toPrecision(10)));
}
const table = (matrix) => matrix.map((row) => row.map(fmt).join('\t')).join('\n');
function matrixResult({ matrix, operation, other }) {
  const a = rows(matrix, 50),
    n = a.length,
    m = a[0].length;
  if (m > 50) throw new Error('Use at most 50 columns.');
  if (operation === 'Vector products') {
    const u = a.flat(),
      v = rows(other, 50).flat();
    if (u.length !== v.length || (n > 1 && m > 1)) throw new Error('Enter two vectors of equal length.');
    const dot = u.reduce((sum, x, i) => sum + x * v[i], 0);
    const cross = u.map((_, i) => u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]);
    return 'Dot product: ' + fmt(dot) + (u.length === 3 ? '\nCross product: ' + cross.map(fmt).join(', ') : '');
  }

  // Reduce [A | I] with partial pivoting, accumulating the signed pivot product.
  const b = a.map((row, i) => row.concat(a.map((_, j) => Number(i === j))));
  let rank = 0,
    determinant = 1;
  for (let col = 0; col < m && rank < n; col++) {
    let pivot = rank;
    for (let i = rank + 1; i < n; i++) if (Math.abs(b[i][col]) > Math.abs(b[pivot][col])) pivot = i;
    const divisor = b[pivot][col];
    if (Math.abs(divisor) <= Number.EPSILON * n * Math.max(...a.map((row) => Math.abs(row[col])))) continue;
    determinant *= (pivot === rank ? 1 : -1) * divisor;
    [b[rank], b[pivot]] = [b[pivot], b[rank]];
    b[rank] = b[rank].map((x) => x / divisor);
    for (let i = 0; i < n; i++)
      if (i !== rank) {
        const factor = b[i][col];
        b[i] = b[i].map((x, j) => x - factor * b[rank][j]);
      }
    rank++;
  }
  let result = 'Rank: ' + rank + '\nRREF:\n' + table(b.map((row) => row.slice(0, m)));
  if (n === m)
    result +=
      rank === n
        ? '\nDeterminant: ' + fmt(determinant) + '\nInverse:\n' + table(b.map((row) => row.slice(m)))
        : '\nDeterminant: 0\nNo inverse (singular).';
  return result;
}

function regression({ points }) {
  const pairs = rows(points, 10000);
  if (pairs.length < 2 || pairs[0].length !== 2) throw new Error('Provide at least two x,y pairs.');
  const mean = (col) => pairs.reduce((sum, row) => sum + row[col], 0) / pairs.length;
  const x0 = mean(0),
    y0 = mean(1);
  const xx = pairs.reduce((s, [x]) => s + (x - x0) ** 2, 0);
  if (!xx) throw new Error('Use distinct x values.');
  const slope = pairs.reduce((s, [x, y]) => s + (x - x0) * (y - y0), 0) / xx;
  const intercept = y0 - slope * x0;
  let error = 0,
    total = 0;
  const fitted = pairs.map(([x, y]) => {
    const predicted = slope * x + intercept;
    error += (y - predicted) ** 2;
    total += (y - y0) ** 2;
    return [x, y, predicted, y - predicted];
  });
  return (
    'y = ' +
    fmt(slope) +
    'x ' +
    (intercept < 0 ? '− ' : '+ ') +
    fmt(Math.abs(intercept)) +
    '\nR^2 = ' +
    (total ? fmt(1 - error / total) : 'undefined (constant y)') +
    '\nx\ty\tfit\tresidual\n' +
    table(fitted)
  );
}

async function distribution({ family, operation, value, mean, scale, df }) {
  const { default: stats } = await import('jstat');
  if (!(scale > 0 && df > 0) || !Number.isFinite(value) || !Number.isFinite(mean))
    throw new Error('Check parameters and enter a numeric value.');
  const dist = {
    Normal: stats.normal(mean, scale),
    'Student t': stats.studentt(df),
    'Chi-square': stats.chisquare(df),
    Exponential: stats.exponential(1 / scale),
  }[family];
  if (operation === 'Quantile') {
    if (!(value > 0 && value < 1)) throw new Error('Enter a probability strictly between 0 and 1.');
    return 'Quantile: ' + fmt(dist.inv(value));
  }
  const p = dist.cdf(value);
  return 'P(X ≤ x) = ' + fmt(p) + '\nP(X > x) = ' + fmt(1 - p);
}

// Translate a small arithmetic grammar to numeric closures. No scope or arbitrary function calls.
function expression(node) {
  if (node.isParenthesisNode) return expression(node.content);
  if (node.isConstantNode && Number.isFinite(node.value)) return () => node.value;
  if (node.isSymbolNode && ['x', 'pi', 'e'].includes(node.name))
    return (x) => (node.name === 'x' ? x : node.name === 'pi' ? Math.PI : Math.E);
  if (
    node.isFunctionNode &&
    node.fn.isSymbolNode &&
    node.args.length === 1 &&
    ['sin', 'cos', 'tan', 'sqrt', 'abs', 'log', 'exp', 'asin', 'acos', 'atan', 'floor', 'ceil'].includes(node.name)
  ) {
    const f = expression(node.args[0]);
    return (x) => Math[node.name](f(x));
  }
  if (node.isOperatorNode) {
    const [a, b] = node.args.map(expression);
    switch (node.op) {
      case '+':
        return b ? (x) => a(x) + b(x) : a;
      case '-':
        return b ? (x) => a(x) - b(x) : (x) => -a(x);
      case '*':
        return (x) => a(x) * b(x);
      case '/':
        return (x) => a(x) / b(x);
      case '^':
        return (x) => a(x) ** b(x);
    }
  }
  throw new Error('Use x, numbers, pi, e, arithmetic and single-argument math functions.');
}
async function plot({ functions, xmin, xmax, ymin, ymax }) {
  const lines = functions.trim().split(/\r?\n/);
  if (
    lines.length > 4 ||
    functions.length > 500 ||
    ![xmin, xmax, ymin, ymax].every(Number.isFinite) ||
    xmin >= xmax ||
    ymin >= ymax
  )
    throw new Error('Use increasing bounds and up to four functions (500 characters total).');
  const { parse } = await import('mathjs/number');
  const curves = lines.map((line) => expression(parse(line)));
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 730;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1000, 730);
  ctx.font = '16px system-ui';
  for (let i = 0; i <= 10; i++) {
    const x = 90 + i * 86,
      y = 30 + i * 54;
    ctx.fillStyle = '#d7dce4';
    ctx.fillRect(x, 30, 1, 540);
    ctx.fillRect(90, y, 860, 1);
    ctx.fillStyle = '#17203a';
    ctx.fillText(fmt(xmin + ((xmax - xmin) * i) / 10), x - 14, 596, 78);
    ctx.fillText(fmt(ymax - ((ymax - ymin) * i) / 10), 8, y + 5, 76);
  }
  const samples = ['x,' + lines.map((_, i) => 'y' + (i + 1)).join(',')];
  let visible = false;
  curves.forEach((f, i) => {
    ctx.fillStyle = ctx.strokeStyle = ['#264ddd', '#b52962', '#067a56', '#a64a00'][i];
    ctx.fillText('y' + (i + 1) + ' = ' + lines[i], 90, 624 + i * 26, 850);
    ctx.beginPath();
    ctx.lineWidth = 3;
    let last;
    for (let j = 0; j <= 1720; j++) {
      const y = f(xmin + ((xmax - xmin) * j) / 1720);
      if (!Number.isFinite(y) || y < ymin || y > ymax) {
        last = undefined;
        continue;
      }
      const py = 30 + (540 * (ymax - y)) / (ymax - ymin);
      ctx[last == null || Math.abs(last - py) > 270 ? 'moveTo' : 'lineTo'](90 + j / 2, py);
      last = py;
      visible = true;
    }
    ctx.stroke();
  });
  if (!visible) throw new Error('No visible points. Adjust the plot bounds.');
  for (let i = 0; i <= 20; i++) {
    const x = xmin + ((xmax - xmin) * i) / 20;
    samples.push([x, ...curves.map((f) => f(x))].map((y) => (Number.isFinite(y) ? fmt(y) : '')).join(','));
  }
  return [
    { name: 'plot.png', blob: await new Promise((resolve) => canvas.toBlob(resolve)) },
    ...output('values.csv', samples.join('\n'), 'text/csv'),
  ];
}

export const mathTools = {
  'function-plotter': {
    fields: [
      area('functions', 'One expression per line, e.g. x^2, sin(x), sqrt(x)', 'sin(x)\ncos(x)'),
      ...['xmin', 'xmax', 'ymin', 'ymax'].map((key, i) =>
        number(key, key[0] + ' ' + key.slice(1), [-6, 6, -2, 2][i], -1e9, 1e9),
      ),
    ],
    run: plot,
  },
  'matrix-vector-calculator': {
    fields: [
      pick('operation', 'Operation', ['Matrix analysis', 'Vector products']),
      area('matrix', 'Matrix or first vector (one row per line)', '1 2\n3 4'),
      text('other', 'Second vector for products', '4 5 6'),
    ],
    run: matrixResult,
  },
  'regression-calculator': {
    fields: [area('points', 'One x,y pair per line', '1,2\n2,3\n3,6\n4,7')],
    run: regression,
  },
  'probability-distributions': {
    fields: [
      pick('family', 'Distribution', ['Normal', 'Student t', 'Chi-square', 'Exponential']),
      pick('operation', 'Calculation', ['Probability', 'Quantile']),
      number('value', 'x or cumulative probability', 0.5),
      number('mean', 'Normal mean', 0),
      number('scale', 'Normal standard deviation or exponential mean', 1, 0.000001),
      number('df', 'Degrees of freedom for t or chi-square', 5, 1, 100000, 1),
    ],
    run: distribution,
  },
};

import React, { useRef, useState } from 'react';
import { Copy, Delete, Equal, History, Trash2 } from 'lucide-react';
import { copyText } from './main.jsx';
import { choiceInput, numberInput, textInput, textResult, useWorkspaceWebMcp } from './webmcp.js';

const ANGLE_UNITS = ['rad', 'deg', 'grad'];
const ACTIONS = ['evaluate', 'memory_store', 'memory_add', 'memory_subtract', 'memory_recall', 'memory_clear', 'clear_history'];
const ANGLE_FACTOR = { rad: 1, deg: Math.PI / 180, grad: Math.PI / 200 };

const webMcpInputs = {
  expression: textInput('Mathematical expression (supports sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, ln, log10, log2, sqrt, cbrt, ^, !, nCr(n,r), nPr(n,r), pi, e, phi, ans, mem).'),
  angle_unit: choiceInput('Angle unit for trig functions (rad, deg, or grad).', ANGLE_UNITS),
  precision: numberInput('Significant digits for formatted result (1 to 15).', 1, 15, true),
  action: choiceInput('Operation to perform, defaults to evaluate.', ACTIONS),
};

const webMcpOptions = {
  description: 'Evaluate scientific math expressions with DEG/RAD/GRAD trig, logs, powers, roots, factorials, nCr, nPr, memory, and history. Shows the result in the workspace.',
};

function formatNumber(value, precision) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Result is not a finite number.');
  }
  const normalized = Object.is(value, -0) || Math.abs(value) < 1e-15 ? 0 : value;
  if (precision != null) return Number(normalized.toPrecision(precision)).toString();
  const rounded = Number(normalized.toPrecision(12));
  return String(rounded);
}

async function evaluateMath(expression, angleUnit, ans, memory) {
  const source = String(expression ?? '').trim();
  if (!source) throw new Error('Enter a mathematical expression.');
  const { evaluate, combinations, permutations, factorial } = await import('mathjs/number');
  const k = ANGLE_FACTOR[angleUnit] ?? 1;
  const scope = {
    pi: Math.PI,
    e: Math.E,
    phi: (1 + Math.sqrt(5)) / 2,
    ans,
    Ans: ans,
    mem: memory,
    M: memory,
    sin: x => Math.sin(x * k),
    cos: x => Math.cos(x * k),
    tan: x => Math.tan(x * k),
    asin: x => Math.asin(x) / k,
    acos: x => Math.acos(x) / k,
    atan: x => Math.atan(x) / k,
    sinh: x => Math.sinh(x),
    cosh: x => Math.cosh(x),
    tanh: x => Math.tanh(x),
    ln: x => Math.log(x),
    log: (x, base) => base == null ? Math.log10(x) : Math.log(x) / Math.log(base),
    log10: x => Math.log10(x),
    log2: x => Math.log2(x),
    sqrt: x => Math.sqrt(x),
    cbrt: x => Math.cbrt(x),
    abs: x => Math.abs(x),
    exp: x => Math.exp(x),
    fact: n => factorial(n),
    nCr: (n, r) => combinations(n, r),
    nPr: (n, r) => permutations(n, r),
    combinations: (n, r) => combinations(n, r),
    permutations: (n, r) => permutations(n, r),
  };
  const normalized = source
    .replaceAll('×', '*')
    .replaceAll('÷', '/')
    .replaceAll('−', '-')
    .replaceAll('π', 'pi')
    .replaceAll('√(', 'sqrt(')
    .replaceAll('∛(', 'cbrt(');
  const raw = evaluate(normalized, scope);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error('Expression did not evaluate to a finite number.');
  }
  return Object.is(raw, -0) || Math.abs(raw) < 1e-15 ? 0 : raw;
}

const KEY_ROWS = [
  [
    { label: 'sin', insert: 'sin(' }, { label: 'cos', insert: 'cos(' }, { label: 'tan', insert: 'tan(' },
    { label: 'ln', insert: 'ln(' }, { label: 'log₁₀', insert: 'log10(' }, { label: 'log₂', insert: 'log2(' },
  ],
  [
    { label: 'asin', insert: 'asin(' }, { label: 'acos', insert: 'acos(' }, { label: 'atan', insert: 'atan(' },
    { label: 'x²', insert: '^2' }, { label: 'xʸ', insert: '^' }, { label: '√', insert: 'sqrt(' },
  ],
  [
    { label: '∛', insert: 'cbrt(' }, { label: 'n!', insert: '!' }, { label: 'nCr', insert: 'nCr(' },
    { label: 'nPr', insert: 'nPr(' }, { label: 'eˣ', insert: 'exp(' }, { label: '10ˣ', insert: '10^' },
  ],
  [
    { label: '(', insert: '(' }, { label: ')', insert: ')' }, { label: ',', insert: ', ' },
    { label: 'π', insert: 'pi' }, { label: 'e', insert: 'e' }, { label: 'Ans', insert: 'ans' },
  ],
  [
    { label: '7', insert: '7', num: true }, { label: '8', insert: '8', num: true }, { label: '9', insert: '9', num: true },
    { label: '÷', insert: ' / ' }, { label: '|x|', insert: 'abs(' }, { label: '1/x', insert: '1/(' },
  ],
  [
    { label: '4', insert: '4', num: true }, { label: '5', insert: '5', num: true }, { label: '6', insert: '6', num: true },
    { label: '×', insert: ' * ' }, { label: 'sinh', insert: 'sinh(' }, { label: 'cosh', insert: 'cosh(' },
  ],
  [
    { label: '1', insert: '1', num: true }, { label: '2', insert: '2', num: true }, { label: '3', insert: '3', num: true },
    { label: '−', insert: ' - ' }, { label: 'tanh', insert: 'tanh(' }, { label: 'φ', insert: 'phi' },
  ],
  [
    { label: '0', insert: '0', num: true }, { label: '.', insert: '.', num: true }, { label: '%', insert: ' / 100' },
    { label: '+', insert: ' + ' },
  ],
];

export function ScientificCalculatorPro({ tool, notify }) {
  const [expression, setExpression] = useState('sin(pi / 6) + nCr(10, 3) + 5!');
  const [angleUnit, setAngleUnit] = useState('rad');
  const [result, setResult] = useState(null);
  const [formatted, setFormatted] = useState('');
  const [memory, setMemory] = useState(0);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const stateRef = useRef({ expression, angleUnit, result: 0, memory: 0, history: [] });
  stateRef.current = { expression, angleUnit, result: result ?? 0, memory, history };

  async function runEvaluation(expr, unit, precision) {
    const value = await evaluateMath(expr, unit, stateRef.current.result, stateRef.current.memory);
    const display = formatNumber(value, precision);
    const nextHistory = [{ expression: expr.trim(), result: value, formatted: display, angleUnit: unit }, ...stateRef.current.history].slice(0, 50);
    setExpression(expr);
    setAngleUnit(unit);
    setResult(value);
    setFormatted(display);
    setHistory(nextHistory);
    setError('');
    stateRef.current = { expression: expr, angleUnit: unit, result: value, memory: stateRef.current.memory, history: nextHistory };
    return { value, display, historyCount: nextHistory.length };
  }

  async function handleSubmit(event) {
    event?.preventDefault();
    try {
      await runEvaluation(expression, angleUnit);
    } catch (err) {
      setError(err?.message || String(err));
    }
  }

  async function applyMemory(op) {
    setError('');
    if (op === 'memory_clear') {
      setMemory(0);
      return 0;
    }
    if (op === 'memory_recall') {
      setExpression(current => (current ? current + String(memory) : String(memory)));
      return memory;
    }
    let currentVal = result;
    if (currentVal == null && expression.trim()) {
      try {
        currentVal = (await runEvaluation(expression, angleUnit)).value;
      } catch (err) {
        setError(err?.message || String(err));
        return memory;
      }
    }
    const target = currentVal ?? 0;
    const next = op === 'memory_store' ? target : op === 'memory_add' ? memory + target : memory - target;
    setMemory(next);
    return next;
  }

  useWorkspaceWebMcp(tool, webMcpInputs, webMcpOptions, async args => {
    const unit = args.angle_unit ?? stateRef.current.angleUnit;
    const action = args.action ?? 'evaluate';
    if (args.angle_unit) setAngleUnit(unit);

    if (action === 'clear_history') {
      setHistory([]);
      return { status: 'ok', action, angleUnit: unit, memory: stateRef.current.memory, historyCount: 0, text: 'History cleared.' };
    }
    if (action === 'memory_clear') {
      setMemory(0);
      return { status: 'ok', action, angleUnit: unit, memory: 0, historyCount: stateRef.current.history.length, text: 'Memory cleared (0).' };
    }
    if (action === 'memory_recall') {
      const mem = stateRef.current.memory;
      const display = formatNumber(mem, args.precision);
      return { status: 'ok', action, result: mem, formatted: display, angleUnit: unit, memory: mem, historyCount: stateRef.current.history.length, ...textResult(`Memory: ${display}`) };
    }

    const expr = args.expression ?? stateRef.current.expression;
    if (action === 'evaluate') {
      const { value, display, historyCount } = await runEvaluation(expr, unit, args.precision);
      return {
        status: 'ok',
        action,
        expression: expr.trim(),
        result: value,
        formatted: display,
        angleUnit: unit,
        memory: stateRef.current.memory,
        historyCount,
        ...textResult(`${expr.trim()} = ${display} (${unit.toUpperCase()})`),
      };
    }

    // memory_store / memory_add / memory_subtract: evaluate expression if supplied, else use last result
    let value = stateRef.current.result;
    if (args.expression != null && args.expression.trim()) {
      value = (await runEvaluation(args.expression, unit, args.precision)).value;
    }
    const nextMemory = action === 'memory_store'
      ? value
      : action === 'memory_add'
        ? stateRef.current.memory + value
        : stateRef.current.memory - value;
    setMemory(nextMemory);
    const display = formatNumber(nextMemory, args.precision);
    return {
      status: 'ok',
      action,
      result: value,
      memory: nextMemory,
      formatted: display,
      angleUnit: unit,
      historyCount: stateRef.current.history.length,
      ...textResult(`Memory updated: ${display}`),
    };
  });

  return <div className="workspace-grid">
    <form className="panel stack" onSubmit={handleSubmit}>
      <div className="section-title">
        <h2>Calculator</h2>
        <div className="calc-pro-modes" role="group" aria-label="Angle unit">
          {ANGLE_UNITS.map(unit => (
            <button key={unit} type="button" className={'btn calc-pro-mode' + (angleUnit === unit ? ' accent' : '')} onClick={() => setAngleUnit(unit)}>
              {unit.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="calc-pro-display">
        <label className="sr-only" htmlFor="calc-pro-expr">Mathematical expression</label>
        <input
          id="calc-pro-expr"
          className="calc-pro-input"
          type="text"
          spellCheck={false}
          value={expression}
          placeholder="Enter expression, e.g. sin(30) or nCr(10, 3)"
          onChange={event => setExpression(event.target.value)}
        />
        <div className="calc-pro-readout" aria-live="polite">
          <span>{formatted ? `= ${formatted}` : 'Press Evaluate or Enter'}</span>
          {formatted && <button type="button" className="quiet" onClick={() => copyText(formatted, notify)}><Copy size={14}/> Copy</button>}
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="calc-pro-memory" role="group" aria-label="Memory controls">
        <span className="calc-pro-mem-badge">M = {formatNumber(memory)}</span>
        <button type="button" className="btn" onClick={() => void applyMemory('memory_clear')}>MC</button>
        <button type="button" className="btn" onClick={() => void applyMemory('memory_recall')}>MR</button>
        <button type="button" className="btn" onClick={() => void applyMemory('memory_add')}>M+</button>
        <button type="button" className="btn" onClick={() => void applyMemory('memory_subtract')}>M−</button>
        <button type="button" className="btn" onClick={() => void applyMemory('memory_store')}>MS</button>
      </div>

      <div className="calc-pro-keypad">
        {KEY_ROWS.flat().map(key => (
          <button
            key={key.label}
            type="button"
            className={'btn calc-pro-key' + (key.num ? ' calc-pro-num' : '')}
            onClick={() => setExpression(current => current + key.insert)}
          >
            {key.label}
          </button>
        ))}
        <button type="button" className="btn calc-pro-key" aria-label="Backspace" onClick={() => setExpression(current => current.slice(0, -1))}>
          <Delete size={15}/>
        </button>
        <button type="button" className="btn calc-pro-key" onClick={() => { setExpression(''); setFormatted(''); setError(''); }}>
          AC
        </button>
      </div>

      <div className="form-actions">
        <button type="submit" className="btn accent"><Equal size={16}/> Evaluate</button>
      </div>
    </form>

    <section className="panel stack result-panel" aria-live="polite">
      <div className="section-title">
        <h2><History size={16}/> History</h2>
        {history.length > 0 && <button type="button" className="quiet" onClick={() => setHistory([])}><Trash2 size={14}/> Clear</button>}
      </div>
      {history.length === 0 ? (
        <p className="muted">Evaluated expressions appear here. Click any entry to reuse it.</p>
      ) : (
        <ul className="calc-pro-history">
          {history.map((item, idx) => (
            <li key={idx}>
              <button type="button" className="calc-pro-history-item" onClick={() => { setExpression(item.expression); setAngleUnit(item.angleUnit); setFormatted(item.formatted); setResult(item.result); setError(''); }}>
                <span className="calc-pro-history-expr">{item.expression}</span>
                <span className="calc-pro-history-meta">{item.angleUnit.toUpperCase()}</span>
                <strong>= {item.formatted}</strong>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  </div>;
}

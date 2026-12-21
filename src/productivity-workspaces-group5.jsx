import { useEffect, useMemo, useRef, useState } from 'react';
import { choiceInput, numberInput, textInput, textResult, useWorkspaceWebMcp } from './webmcp.js';

function readJson(key, fallback, validate) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (v == null) return fallback;
    if (validate) {
      const sanitized = validate(v);
      return sanitized ?? fallback;
    }
    return v;
  } catch { return fallback; }
}
function writeJson(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}
function downloadBlob(name, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 1. Local Whiteboard & Sketchpad
// ============================================================================
export function LocalWhiteboard({ tool }) {
  const canvasRef = useRef(null);
  const [drawTool, setDrawTool] = useState('pen');
  const [color, setColor] = useState('#2563eb');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [showGrid, setShowGrid] = useState(true);
  const [strokes, setStrokes] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const activeRef = useRef(null);

  const redraw = (list) => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    if (showGrid) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      for (let x = 24; x < c.width; x += 24) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, c.height); ctx.stroke(); }
      for (let y = 24; y < c.height; y += 24) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(c.width, y); ctx.stroke(); }
    }
    for (const s of list) {
      ctx.save();
      ctx.strokeStyle = s.tool === 'eraser' ? '#ffffff' : s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.tool === 'pen' || s.tool === 'eraser') {
        if (s.points.length < 2) {
          ctx.beginPath(); ctx.arc(s.points[0].x, s.points[0].y, s.width / 2, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(s.points[0].x, s.points[0].y);
          for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i].x, s.points[i].y);
          ctx.stroke();
        }
      } else if (s.tool === 'rect') {
        const [a, b] = s.points;
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      } else if (s.tool === 'line' || s.tool === 'arrow') {
        const [a, b] = s.points;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        if (s.tool === 'arrow') {
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const head = Math.max(10, s.width * 3.5);
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - head * Math.cos(ang - 0.45), b.y - head * Math.sin(ang - 0.45));
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - head * Math.cos(ang + 0.45), b.y - head * Math.sin(ang + 0.45));
          ctx.stroke();
        }
      } else if (s.tool === 'note') {
        ctx.font = `600 ${Math.max(14, s.width * 4)}px sans-serif`;
        ctx.fillText(s.text || '', s.points[0].x, s.points[0].y);
      }
      ctx.restore();
    }
  };

  useEffect(() => { redraw(strokes); }, [strokes, showGrid]);

  const getPt = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const scaleX = canvasRef.current.width / r.width;
    const scaleY = canvasRef.current.height / r.height;
    return { x: (e.clientX - r.left) * scaleX, y: (e.clientY - r.top) * scaleY };
  };

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const pt = getPt(e);
    activeRef.current = { tool: drawTool, color, width: drawTool === 'eraser' ? strokeWidth * 5 : strokeWidth, points: [pt, pt] };
    redraw([...strokes, activeRef.current]);
  };
  const onPointerMove = (e) => {
    if (!activeRef.current) return;
    const pt = getPt(e);
    if (drawTool === 'pen' || drawTool === 'eraser') activeRef.current.points.push(pt);
    else activeRef.current.points[1] = pt;
    redraw([...strokes, activeRef.current]);
  };
  const onPointerUp = () => {
    if (!activeRef.current) return;
    const finished = activeRef.current;
    activeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
    setRedoStack([]);
  };

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Whiteboard action', ['get_status', 'add_note', 'add_rect', 'clear']),
      text: textInput('Note text (for add_note)'),
      x: numberInput('X coordinate (0–960)', 0, 960, true),
      y: numberInput('Y coordinate (0–540)', 0, 540, true),
      width: numberInput('Rectangle width', 10, 900, true),
      height: numberInput('Rectangle height', 10, 500, true),
    },
    { required: ['action'], readOnly: false },
    ({ action, text: noteText = 'Note', x = 80, y = 80, width = 180, height = 90 }) => {
      if (action === 'clear') {
        setStrokes([]); setRedoStack([]);
        return { status: 'ok', strokeCount: 0, message: 'Whiteboard cleared.' };
      }
      if (action === 'add_note') {
        setStrokes((prev) => [...prev, { tool: 'note', color, width: 4, text: noteText, points: [{ x, y }] }]);
        return { status: 'ok', added: 'note', ...textResult(String(noteText)), x, y };
      }
      if (action === 'add_rect') {
        setStrokes((prev) => [...prev, { tool: 'rect', color, width: 3, points: [{ x, y }, { x: x + width, y: y + height }] }]);
        return { status: 'ok', added: 'rect', x, y, width, height };
      }
      return { status: 'ok', strokeCount: strokes.length, activeTool: drawTool, color, showGrid };
    },
  );

  return (
    <div className="panel stack">
      <div className="form-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
        {['pen', 'line', 'arrow', 'rect', 'eraser'].map((t) => (
          <button key={t} type="button" className={drawTool === t ? 'btn accent' : 'btn'} onClick={() => setDrawTool(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Stroke color" style={{ width: 38, height: 34 }} />
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          Size <input type="range" min="1" max="14" value={strokeWidth} onChange={(e) => setStrokeWidth(Number(e.target.value))} style={{ width: 80 }} />
        </label>
        <button type="button" className="btn" onClick={() => setShowGrid((g) => !g)}>{showGrid ? 'Hide Grid' : 'Show Grid'}</button>
        <button type="button" className="btn" disabled={!strokes.length} onClick={() => {
          setRedoStack((r) => [strokes[strokes.length - 1], ...r]);
          setStrokes((s) => s.slice(0, -1));
        }}>Undo</button>
        <button type="button" className="btn" disabled={!redoStack.length} onClick={() => {
          setStrokes((s) => [...s, redoStack[0]]);
          setRedoStack((r) => r.slice(1));
        }}>Redo</button>
        <button type="button" className="btn" onClick={() => { setStrokes([]); setRedoStack([]); }}>Clear</button>
        <button type="button" className="btn accent" onClick={() => canvasRef.current?.toBlob((b) => b && downloadBlob('whiteboard.png', b, 'image/png'))}>
          Export PNG
        </button>
      </div>
      <canvas
        ref={canvasRef}
        width={960}
        height={540}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ width: '100%', height: 'auto', border: '1px solid var(--rule)', borderRadius: 10, touchAction: 'none', cursor: 'crosshair', background: '#ffffff' }}
      />
    </div>
  );
}

// ============================================================================
// 2. Local Kanban Board
// ============================================================================
const KANBAN_KEY = 'gumballz-kanban-v1';
const KANBAN_COLS = ['Backlog', 'In Progress', 'Review', 'Done'];
const DEFAULT_CARDS = [
  { id: 'c1', title: 'Draft launch checklist', column: 'Backlog', priority: 'Medium' },
  { id: 'c2', title: 'Audit browser-local privacy', column: 'In Progress', priority: 'High' },
  { id: 'c3', title: 'Verify WebMCP schemas', column: 'Done', priority: 'Low' },
];

function normalizeKanbanCards(raw) {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((c) => c && typeof c === 'object' && typeof c.id === 'string' && typeof c.title === 'string')
    .map((c) => ({
      id: c.id,
      title: c.title,
      column: KANBAN_COLS.includes(c.column) ? c.column : 'Backlog',
      priority: ['High', 'Medium', 'Low'].includes(c.priority) ? c.priority : 'Medium',
    }));
}

export function KanbanBoard({ tool }) {
  const [cards, setCards] = useState(() => readJson(KANBAN_KEY, DEFAULT_CARDS, normalizeKanbanCards));
  const [title, setTitle] = useState('');
  const [column, setColumn] = useState('Backlog');
  const [priority, setPriority] = useState('Medium');
  const [filter, setFilter] = useState('');

  useEffect(() => { writeJson(KANBAN_KEY, cards); }, [cards]);

  const addCard = (t, col = column, prio = priority) => {
    const clean = String(t || '').trim();
    if (!clean) return null;
    const item = { id: `k_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, title: clean, column: KANBAN_COLS.includes(col) ? col : 'Backlog', priority: prio };
    setCards((prev) => [...prev, item]);
    return item;
  };

  const toMarkdown = (list) => KANBAN_COLS.map((c) => {
    const rows = list.filter((x) => x.column === c).map((x) => `- [${c === 'Done' ? 'x' : ' '}] (${x.priority}) ${x.title}`);
    return `## ${c}\n${rows.length ? rows.join('\n') : '_Empty_'}`;
  }).join('\n\n');

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Kanban action', ['list_cards', 'add_card', 'move_card', 'delete_card', 'export_markdown']),
      title: textInput('Card title (for add_card)'),
      cardId: textInput('Card ID (for move_card / delete_card)'),
      column: choiceInput('Target column', KANBAN_COLS),
      priority: choiceInput('Priority', ['High', 'Medium', 'Low']),
    },
    { required: ['action'], readOnly: false },
    ({ action, title: t, cardId, column: col = 'Backlog', priority: prio = 'Medium' }) => {
      if (action === 'add_card') {
        const added = addCard(t, col, prio);
        if (!added) throw new Error('Provide a non-empty card title.');
        return { status: 'ok', card: added };
      }
      if (action === 'move_card') {
        if (!cards.some((c) => c.id === cardId)) throw new Error(`Card "${cardId}" not found.`);
        setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, column: col } : c)));
        return { status: 'ok', cardId, column: col };
      }
      if (action === 'delete_card') {
        setCards((prev) => prev.filter((c) => c.id !== cardId));
        return { status: 'ok', deleted: cardId };
      }
      if (action === 'export_markdown') {
        return { status: 'ok', ...textResult(toMarkdown(cards)) };
      }
      return { status: 'ok', count: cards.length, cards: cards.slice(0, 40) };
    },
  );

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? cards.filter((c) => c.title.toLowerCase().includes(q) || c.priority.toLowerCase().includes(q)) : cards;
  }, [cards, filter]);

  return (
    <div className="stack">
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New task title…" style={{ flex: '1 1 220px' }} />
        <select value={column} onChange={(e) => setColumn(e.target.value)}>
          {KANBAN_COLS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
          {['High', 'Medium', 'Low'].map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <button type="button" className="btn accent" onClick={() => { if (addCard(title)) setTitle(''); }}>Add Card</button>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…" style={{ width: 140 }} />
        <button type="button" className="btn" onClick={() => downloadBlob('kanban-board.md', toMarkdown(cards), 'text/markdown')}>Export MD</button>
        <button type="button" className="btn" onClick={() => downloadBlob('kanban-board.json', JSON.stringify(cards, null, 2), 'application/json')}>Export JSON</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        {KANBAN_COLS.map((col, colIdx) => {
          const colCards = visible.filter((c) => c.column === col);
          return (
            <div key={col} className="panel stack" style={{ gap: 8 }}>
              <div className="section-title"><h2>{col}</h2><span>{colCards.length}</span></div>
              {colCards.map((c) => (
                <div key={c.id} style={{ padding: 10, border: '1px solid var(--rule)', borderRadius: 8, background: 'var(--input)' }}>
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>{c.title}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <span style={{ opacity: 0.75 }}>{c.priority}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {colIdx > 0 && <button type="button" className="quiet" onClick={() => setCards((p) => p.map((x) => (x.id === c.id ? { ...x, column: KANBAN_COLS[colIdx - 1] } : x)))}>←</button>}
                      {colIdx < KANBAN_COLS.length - 1 && <button type="button" className="quiet" onClick={() => setCards((p) => p.map((x) => (x.id === c.id ? { ...x, column: KANBAN_COLS[colIdx + 1] } : x)))}>→</button>}
                      <button type="button" className="quiet" onClick={() => setCards((p) => p.filter((x) => x.id !== c.id))}>✕</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// 3. Local Habit & Streak Tracker
// ============================================================================
const HABIT_KEY = 'gumballz-habits-v1';
const isoDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
function calcStreak(doneMap) {
  const safeMap = doneMap && typeof doneMap === 'object' ? doneMap : {};
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    if (safeMap[isoDay(-i)]) streak++;
    else if (i > 0) break;
  }
  return streak;
}
function normalizeHabits(raw) {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((h) => h && typeof h === 'object' && typeof h.id === 'string' && typeof h.name === 'string')
    .map((h) => ({
      id: h.id,
      name: h.name,
      days: h.days && typeof h.days === 'object' && !Array.isArray(h.days) ? h.days : {},
    }));
}

export function HabitTracker({ tool }) {
  const [habits, setHabits] = useState(() => readJson(HABIT_KEY, [
    { id: 'h1', name: 'Read 20 minutes', days: { [isoDay(0)]: true } },
    { id: 'h2', name: 'Walk 8,000 steps', days: {} },
  ], normalizeHabits));
  const [newName, setNewName] = useState('');
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => isoDay(i - 13)), []);

  useEffect(() => { writeJson(HABIT_KEY, habits); }, [habits]);

  const toggleDay = (id, day) => {
    setHabits((prev) => prev.map((h) => (h.id === id ? { ...h, days: { ...h.days, [day]: !h.days[day] } } : h)));
  };

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Habit action', ['summary', 'add_habit', 'toggle_today']),
      name: textInput('Habit name'),
    },
    { required: ['action'], readOnly: false },
    ({ action, name }) => {
      if (action === 'add_habit') {
        if (!name?.trim()) throw new Error('Enter a habit name.');
        const h = { id: `h_${Date.now()}`, name: name.trim(), days: {} };
        setHabits((prev) => [...prev, h]);
        return { status: 'ok', habit: h };
      }
      if (action === 'toggle_today') {
        const today = isoDay(0);
        const match = habits.find((h) => h.name.toLowerCase() === (name || '').trim().toLowerCase()) || habits[0];
        if (!match) throw new Error('No habits found.');
        toggleDay(match.id, today);
        return { status: 'ok', habit: match.name, date: today, completed: !match.days[today] };
      }
      return {
        status: 'ok',
        date: isoDay(0),
        habits: habits.map((h) => ({
          name: h.name,
          currentStreak: calcStreak(h.days),
          completedLast14Days: days.filter((d) => h.days[d]).length,
          doneToday: Boolean(h.days[isoDay(0)]),
        })),
      };
    },
  );

  return (
    <div className="panel stack">
      <div className="form-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add a daily habit…" style={{ flex: '1 1 220px' }} />
        <button type="button" className="btn accent" onClick={() => {
          if (!newName.trim()) return;
          setHabits((p) => [...p, { id: `h_${Date.now()}`, name: newName.trim(), days: {} }]);
          setNewName('');
        }}>Add Habit</button>
        <button type="button" className="btn" onClick={() => downloadBlob('habits-backup.json', JSON.stringify(habits, null, 2), 'application/json')}>Export JSON</button>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: 6 }}>Habit</th>
              <th style={{ padding: 6 }}>Streak</th>
              {days.map((d) => <th key={d} style={{ padding: 4, fontSize: 11, fontFamily: 'var(--mono)' }}>{d.slice(5)}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {habits.map((h) => (
              <tr key={h.id} style={{ borderTop: '1px solid var(--rule)' }}>
                <td style={{ padding: 8, fontWeight: 600 }}>{h.name}</td>
                <td style={{ padding: 8, textAlign: 'center', fontFamily: 'var(--mono)' }}>{calcStreak(h.days)}d</td>
                {days.map((d) => (
                  <td key={d} style={{ padding: 3, textAlign: 'center' }}>
                    <button
                      type="button"
                      onClick={() => toggleDay(h.id, d)}
                      aria-label={`${h.name} on ${d}`}
                      style={{
                        width: 24, height: 24, borderRadius: 6, border: '1px solid var(--rule)', cursor: 'pointer',
                        background: h.days[d] ? '#22c55e' : 'var(--input)', color: h.days[d] ? '#fff' : 'transparent',
                      }}
                    >✓</button>
                  </td>
                ))}
                <td><button type="button" className="quiet" onClick={() => setHabits((p) => p.filter((x) => x.id !== h.id))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================
// 4. Typing Speed & Accuracy Test (WPM)
// ============================================================================
const TYPING_PACKS = {
  Prose: 'Privacy-first software keeps your documents on your own computer. When every calculation runs locally inside the browser, there are no upload queues, no accounts, and no servers storing copies of your personal work.',
  Code: 'export async function hashBytes(data) { const digest = await crypto.subtle.digest("SHA-256", data); return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""); }',
  Numbers: 'Order 48291 shipped 2026-04-12 with 14.75 kg weight, subtotal $1,289.50, tax 8.25%, total $1,395.88, tracking 9400-1118-9956.',
};

export function TypingSpeedTest({ tool }) {
  const [pack, setPack] = useState('Prose');
  const [prompt, setPrompt] = useState(TYPING_PACKS.Prose);
  const [typed, setTyped] = useState('');
  const [startedAt, setStartedAt] = useState(null);
  const [finishedAt, setFinishedAt] = useState(null);

  const stats = useMemo(() => {
    let correct = 0;
    for (let i = 0; i < typed.length; i++) if (typed[i] === prompt[i]) correct++;
    const elapsedMin = startedAt ? Math.max(0.01, ((finishedAt || Date.now()) - startedAt) / 60000) : 0;
    const wpm = startedAt ? Math.round((correct / 5) / elapsedMin) : 0;
    const accuracy = typed.length ? Math.round((correct / typed.length) * 100) : 100;
    return { wpm, accuracy, correctChars: correct, totalTyped: typed.length, complete: typed.length >= prompt.length };
  }, [typed, prompt, startedAt, finishedAt]);

  const reset = (nextPrompt = prompt) => {
    setPrompt(nextPrompt);
    setTyped('');
    setStartedAt(null);
    setFinishedAt(null);
  };

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Typing test action', ['get_stats', 'set_prompt', 'reset']),
      pack: choiceInput('Built-in prompt pack', Object.keys(TYPING_PACKS)),
      customPrompt: textInput('Custom typing prompt text'),
    },
    { required: ['action'], readOnly: false },
    ({ action, pack: nextPack, customPrompt }) => {
      if (action === 'set_prompt') {
        const p = customPrompt?.trim() || TYPING_PACKS[nextPack] || TYPING_PACKS.Prose;
        if (nextPack && TYPING_PACKS[nextPack]) setPack(nextPack);
        reset(p);
        return { status: 'ok', promptLength: p.length, message: 'Prompt loaded in Typing Speed Test.' };
      }
      if (action === 'reset') {
        reset();
        return { status: 'ok', message: 'Typing test reset.' };
      }
      return { status: 'ok', pack, ...stats };
    },
  );

  return (
    <div className="panel stack">
      <div className="form-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8 }}>
          {Object.keys(TYPING_PACKS).map((k) => (
            <button key={k} type="button" className={pack === k ? 'btn accent' : 'btn'} onClick={() => { setPack(k); reset(TYPING_PACKS[k]); }}>{k}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 16, fontFamily: 'var(--mono)', fontWeight: 600 }}>
          <span>WPM: {stats.wpm}</span>
          <span>Accuracy: {stats.accuracy}%</span>
          <button type="button" className="btn" onClick={() => reset()}>Reset</button>
        </div>
      </div>

      <div style={{ padding: 16, borderRadius: 10, border: '1px solid var(--rule)', background: 'var(--input)', fontFamily: 'var(--mono)', fontSize: 16, lineHeight: 1.7, userSelect: 'none' }}>
        {prompt.split('').map((ch, i) => {
          let color = 'var(--ink)';
          let bg = 'transparent';
          if (i < typed.length) {
            color = typed[i] === ch ? '#16a34a' : '#dc2626';
            if (typed[i] !== ch) bg = 'rgba(220,38,38,0.16)';
          } else if (i === typed.length) {
            bg = 'rgba(37,99,235,0.22)';
          }
          return <span key={i} style={{ color, background: bg }}>{ch}</span>;
        })}
      </div>

      <textarea
        rows={4}
        value={typed}
        placeholder="Start typing the prompt above…"
        onChange={(e) => {
          const val = e.target.value;
          if (!startedAt && val.length > 0) setStartedAt(Date.now());
          setTyped(val);
          if (val.length >= prompt.length && !finishedAt) setFinishedAt(Date.now());
        }}
      />
    </div>
  );
}

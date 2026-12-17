import React, { useEffect, useState } from 'react';
import { choiceInput, textInput, useWorkspaceWebMcp } from './webmcp.js';

const sample = 'Capital of Italy | Rome\nCapital of Japan | Tokyo\nCapital of Peru | Lima';
function deck(source) {
  const rows = source
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split('|').map((s) => s.trim()));
  if (rows.length > 500 || source.length > 200000 || rows.some((r) => r.length !== 2 || !r[0] || !r[1]))
    throw new Error('Enter up to 500 cards, one front | back pair per line.');
  return rows.map(([front, back]) => ({ front, back, days: 0, due: 0 }));
}

export function FlashcardStudio({ tool, incoming, remember }) {
  const [source, setSource] = useState(sample);
  const [cards, setCards] = useState(() => deck(sample));
  const [answer, setAnswer] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const due = cards.filter((card) => card.due <= now);
  const current = due[0];
  const next = Math.min(...cards.map((c) => c.due));
  useEffect(() => {
    if (next <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(86400000, Math.max(1, next - Date.now())));
    return () => clearTimeout(timer);
  }, [next, now]);

  function load(list) {
    setCards(list);
    setAnswer(false);
    setNow(Date.now());
    setError('');
  }
  async function restore(file) {
    try {
      if (file.size > 2000000) throw new Error();
      const list = JSON.parse(await file.text());
      if (
        !Array.isArray(list) ||
        !list.length ||
        list.length > 500 ||
        list.some(
          (c) =>
            typeof c?.front !== 'string' ||
            typeof c.back !== 'string' ||
            /[|\r\n]/.test(c.front + c.back) ||
            !Number.isInteger(c.days) ||
            c.days < 0 ||
            c.days > 365 ||
            !Number.isSafeInteger(c.due) ||
            c.due < 0 ||
            c.due > 8640000000000000,
        )
      )
        throw new Error();
      const input = list.map((c) => c.front + ' | ' + c.back).join('\n');
      load(deck(input).map((card, i) => ({ ...card, days: list[i].days, due: list[i].due })));
      setSource(input);
    } catch {
      setError('Choose a valid exported .cards.json deck.');
    }
  }
  useEffect(() => {
    if (incoming.length) void restore(incoming[0]);
  }, [incoming]);
  function execute({ action = 'Start', input }) {
    setError('');
    if (action === 'Start') {
      const list = deck(input ?? source);
      setSource(input ?? source);
      load(list);
      return { status: 'ok', count: list.length };
    }
    if (!current) throw new Error('No cards due.');
    if (action === 'Reveal') setAnswer(true);
    else {
      if (!answer) throw new Error('Reveal the answer before rating it.');
      const days = action === 'Again' ? 0 : Math.min(365, Math.max(1, current.days * 2));
      load(cards.map((c) => (c === current ? { ...c, days, due: Date.now() + (days * 86400000 || 60000) } : c)));
    }
    return { status: 'ok', message: 'Deck updated in the workspace.' };
  }
  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Start a deck, reveal, or rate the visible card', [
        'Start',
        'Reveal',
        'Again',
        'Remembered',
      ]),
      input: textInput('For Start only, one front | back pair per line. Omit to use the editor.'),
    },
    {},
    execute,
  );
  function run(action) {
    try {
      execute({ action });
    } catch (e) {
      setError(e.message);
    }
  }
  function save() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(cards)], { type: 'application/json' }));
    link.download = 'deck.cards.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return (
    <section className="shell tool-workspace">
      <h1>{tool.name}</h1>
      <p className="muted">{tool.description}</p>
      <div className="workspace-grid">
        <div className="panel stack">
          <label className="field">
            Front | back, one per line
            <textarea rows={8} value={source} onChange={(e) => setSource(e.target.value)} />
          </label>
          <button className="btn accent" onClick={() => run('Start')}>
            Start deck and reset progress
          </button>
          <label className="field">
            Restore saved deck
            <input
              type="file"
              accept=".json"
              onChange={(e) => {
                const file = e.target.files[0];
                if (file) {
                  remember([file]);
                  void restore(file);
                }
                e.target.value = '';
              }}
            />
          </label>
          <p>Export the active deck to keep your progress between visits.</p>
          <div className="form-actions">
            <button className="btn" onClick={save}>
              Export deck
            </button>
            <button className="btn" onClick={() => window.print()}>
              Print cards
            </button>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
        <div className="panel stack" aria-live="polite" style={{ overflowWrap: 'anywhere' }}>
          <span className="muted">
            {due.length} due · {cards.length} cards
          </span>
          {current ? (
            <>
              <h2>{current.front}</h2>
              {answer ? (
                <>
                  <p>{current.back}</p>
                  <div className="form-actions">
                    <button className="btn" onClick={() => run('Again')}>
                      Again · 1 min
                    </button>
                    <button className="btn accent" onClick={() => run('Remembered')}>
                      Remembered · {Math.min(365, current.days * 2 || 1)} d
                    </button>
                  </div>
                </>
              ) : (
                <button className="btn" onClick={() => run('Reveal')}>
                  Reveal answer
                </button>
              )}
            </>
          ) : (
            <p>All caught up. Next review {new Date(next).toLocaleString()}.</p>
          )}
        </div>
      </div>
      <div className="deck-print">
        {cards.map((c, i) => (
          <div key={i}>
            <strong>{c.front}</strong>
            <span>{c.back}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

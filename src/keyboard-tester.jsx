import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, RotateCcw } from 'lucide-react';
import { useWebMcpReview, useWorkspaceWebMcp, WebMcpReview } from './webmcp.js';

export function KeyboardTester({ tool }) {
  const panel = useRef(null);
  const [pressed, setPressed] = useState([]);
  const [events, setEvents] = useState([]);
  const review = useWebMcpReview();
  useWorkspaceWebMcp(tool, {}, { description: 'Ask the user to test physical keyboard keys in the active workspace and share their recorded results.', review: true },
    (_, signal) => review.begin(signal, () => { setEvents([]); setPressed([]); panel.current?.focus(); }));
  useEffect(() => {
    const clear = () => setPressed([]);
    window.addEventListener('blur', clear);
    return () => window.removeEventListener('blur', clear);
  }, []);
  const track = (event, down) => {
    if (event.key === 'Tab' || event.key === 'Escape' || event.metaKey || event.ctrlKey) return;
    if ([' ', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) event.preventDefault();
    const code = event.code || event.key;
    setPressed(current => down ? [...new Set([...current, code])] : current.filter(value => value !== code));
    setEvents(current => [{ key: event.key === ' ' ? 'Space' : event.key, code, event: down ? (event.repeat ? 'repeat' : 'down') : 'up', at: performance.now() }, ...current].slice(0, 25));
  };
  return <section className="shell">
    <div className="tool-heading"><Keyboard size={31}/><div><h1>Keyboard Tester</h1><p className="muted">Focus the test area, then press keys to see their physical codes.</p></div></div>
    <div className="panel stack">
      <div className="section-title"><h2>Input history</h2><button className="btn" onClick={() => { setEvents([]); setPressed([]); panel.current.focus(); }}><RotateCcw size={14}/> Reset</button></div>
      {review.pending && <WebMcpReview onCancel={() => review.finish({ status: 'cancelled' })}>
        <p>Press the keys you want to test, then share their codes with the agent.</p>
        <button type="button" className="btn" disabled={!events.length} onClick={() => review.finish({
          status: 'ok', events: events.slice(0, 15).map(({ code, event }) => ({ code, event })),
        })}>Share key codes</button>
      </WebMcpReview>}
      <div className="keyboard-test-area" role="region" aria-label="Keyboard test area" tabIndex={0} ref={panel} onBlur={() => setPressed([])} onKeyDown={event => track(event, true)} onKeyUp={event => track(event, false)}>
        <strong>{pressed.length ? pressed.join(' + ') : 'Press a key here'}</strong>
      </div>
      <div className="json-table"><table><thead><tr><th>Key</th><th>Physical code</th><th>Event</th></tr></thead><tbody>
        {events.map(({ key, code, event, at }, index) => <tr key={at + '-' + index}><td>{key}</td><td>{code}</td><td>{event}</td></tr>)}
      </tbody></table></div>
    </div>
  </section>;
}

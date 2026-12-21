import { useEffect, useMemo, useState } from 'react';
import { choiceInput, useWorkspaceWebMcp } from './webmcp.js';

function collectDeviceSnapshot() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const scr = typeof screen !== 'undefined' ? screen : {};
  const win = typeof window !== 'undefined' ? window : {};
  return {
    userAgent: nav.userAgent || 'unknown',
    platform: nav.userAgentData?.platform || nav.platform || 'unknown',
    languages: nav.languages || [nav.language || 'en'],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    viewport: `${win.innerWidth || 0} x ${win.innerHeight || 0}`,
    screen: `${scr.width || 0} x ${scr.height || 0} (avail ${scr.availWidth || 0} x ${scr.availHeight || 0})`,
    devicePixelRatio: win.devicePixelRatio || 1,
    colorDepth: scr.colorDepth || 24,
    cpuCores: nav.hardwareConcurrency || 'unknown',
    deviceMemoryGb: nav.deviceMemory || 'unknown',
    touchPoints: nav.maxTouchPoints ?? 0,
    cookiesEnabled: Boolean(nav.cookieEnabled),
    onLine: Boolean(nav.onLine),
    prefersDark: Boolean(win.matchMedia?.('(prefers-color-scheme: dark)').matches),
    prefersReducedMotion: Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    capabilities: {
      webCrypto: Boolean(globalThis.crypto?.subtle),
      webAssembly: typeof WebAssembly === 'object',
      webCodecs: typeof globalThis.VideoEncoder === 'function',
      webGPU: Boolean(nav.gpu),
      webMCP: Boolean(typeof document !== 'undefined' && (document.modelContext || nav.modelContext)),
      serviceWorker: Boolean(nav.serviceWorker),
      clipboard: Boolean(nav.clipboard),
    },
  };
}

export function DeviceKeycodeInspector({ tool }) {
  const [lastKey, setLastKey] = useState(null);
  const [history, setHistory] = useState([]);
  const [tick, setTick] = useState(0);

  const info = useMemo(() => collectDeviceSnapshot(), [tick]);

  useEffect(() => {
    const onResize = () => setTick((n) => n + 1);
    const onKeyDown = (e) => {
      const entry = {
        key: e.key,
        code: e.code,
        keyCode: e.keyCode,
        which: e.which,
        location: e.location,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        repeat: e.repeat,
        timestamp: new Date().toLocaleTimeString(),
      };
      setLastKey(entry);
      setHistory((prev) => [entry, ...prev].slice(0, 15));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Inspector action', ['device_info', 'last_key', 'clear_history']),
    },
    { description: 'Inspect local browser/device capabilities or recent keyboard events in the Device & Keycode Inspector.', readOnly: true },
    async (args) => {
      const action = args.action || 'device_info';
      if (action === 'clear_history') {
        setLastKey(null);
        setHistory([]);
        return { status: 'ok', cleared: true };
      }
      if (action === 'last_key') {
        return { status: 'ok', lastKey, historyCount: history.length };
      }
      return { status: 'ok', device: collectDeviceSnapshot() };
    },
  );

  return (
    <section className="shell stack">
      <div className="workspace-grid">
        <div className="panel stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong>Keyboard Event Inspector (Keycode Info)</strong>
            <button type="button" className="btn" onClick={() => { setLastKey(null); setHistory([]); }}>
              Clear
            </button>
          </div>
          <p className="muted" style={{ margin: 0 }}>Press any key anywhere on this page to inspect its DOM KeyboardEvent properties in real time.</p>
          {lastKey ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
              <div className="panel" style={{ padding: 10 }}><div className="muted">event.key</div><strong style={{ fontSize: '1.25rem' }}>{lastKey.key === ' ' ? 'Space (" ")' : lastKey.key}</strong></div>
              <div className="panel" style={{ padding: 10 }}><div className="muted">event.code</div><strong style={{ fontSize: '1.1rem' }}>{lastKey.code}</strong></div>
              <div className="panel" style={{ padding: 10 }}><div className="muted">keyCode / which</div><strong style={{ fontSize: '1.25rem' }}>{lastKey.keyCode}</strong></div>
              <div className="panel" style={{ padding: 10 }}><div className="muted">location</div><strong style={{ fontSize: '1.1rem' }}>{lastKey.location}</strong></div>
            </div>
          ) : (
            <div className="panel" style={{ padding: 24, textAlign: 'center' }}>
              <span className="muted">Waiting for a key press...</span>
            </div>
          )}
          {lastKey && (
            <div className="muted" style={{ fontSize: '.85rem' }}>
              Modifiers: {[lastKey.ctrlKey && 'Ctrl', lastKey.shiftKey && 'Shift', lastKey.altKey && 'Alt', lastKey.metaKey && 'Meta'].filter(Boolean).join(' + ') || 'None'} · Repeat: {String(lastKey.repeat)}
            </div>
          )}
          {history.length > 0 && (
            <div style={{ maxHeight: 200, overflow: 'auto', fontSize: '.82rem' }}>
              {history.map((h, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--rule)' }}>
                  <span><strong>{h.key === ' ' ? 'Space' : h.key}</strong> ({h.code})</span>
                  <span className="muted">keyCode={h.keyCode} · {h.timestamp}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong>Local Browser &amp; Device Information</strong>
            <button type="button" className="btn" onClick={() => setTick((n) => n + 1)}>Refresh</button>
          </div>
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '.82rem', background: 'var(--input)', padding: 12, borderRadius: 8 }}>
            {JSON.stringify(info, null, 2)}
          </pre>
        </div>
      </div>
    </section>
  );
}

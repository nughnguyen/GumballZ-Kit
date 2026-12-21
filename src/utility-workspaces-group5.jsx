import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { choiceInput, numberInput, textInput, useWorkspaceWebMcp } from './webmcp.js';

// ============================================================================
// 5. Browser Teleprompter Studio
// ============================================================================
export function TeleprompterStudio({ tool }) {
  const [script, setScript] = useState(
    'Welcome to your private browser teleprompter.\n\nPress Play or Space to scroll smoothly at your reading pace.\n\nUse Mirror Flip when recording through a beam-splitter glass rig, and adjust font size or speed any time.',
  );
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(45); // pixels per second
  const [fontSize, setFontSize] = useState(36);
  const [mirrorX, setMirrorX] = useState(false);
  const boxRef = useRef(null);
  const rafRef = useRef(0);
  const lastRef = useRef(0);

  useEffect(() => {
    if (!playing) return;
    lastRef.current = performance.now();
    const step = (now) => {
      const dt = (now - lastRef.current) / 1000;
      lastRef.current = now;
      if (boxRef.current) {
        boxRef.current.scrollTop += speed * dt;
        if (boxRef.current.scrollTop + boxRef.current.clientHeight >= boxRef.current.scrollHeight - 2) {
          setPlaying(false);
          return;
        }
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, speed]);

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Teleprompter action', ['load_script', 'configure', 'get_state']),
      script: textInput('Script text'),
      speed: numberInput('Scroll speed (px/sec)', 10, 200, true),
      fontSize: numberInput('Font size (px)', 18, 96, true),
      mirrorX: { type: 'boolean', description: 'Horizontal mirror flip for teleprompter glass' },
    },
    { required: ['action'], readOnly: false },
    ({ action, script: s, speed: sp, fontSize: fs, mirrorX: mx }) => {
      if (action === 'load_script' && typeof s === 'string') {
        setScript(s);
        if (boxRef.current) boxRef.current.scrollTop = 0;
      }
      if (sp != null) setSpeed(Number(sp));
      if (fs != null) setFontSize(Number(fs));
      if (typeof mx === 'boolean') setMirrorX(mx);
      return {
        status: 'ok',
        playing,
        speed: sp ?? speed,
        fontSize: fs ?? fontSize,
        mirrorX: typeof mx === 'boolean' ? mx : mirrorX,
        words: (s ?? script).trim().split(/\s+/).filter(Boolean).length,
      };
    },
  );

  return (
    <div className="workspace-grid">
      <div className="panel stack">
        <div className="section-title"><h2>Script & Controls</h2></div>
        <textarea rows={8} value={script} onChange={(e) => setScript(e.target.value)} />
        <label className="field"><span>Scroll Speed ({speed} px/s)</span><input type="range" min="10" max="200" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} /></label>
        <label className="field"><span>Font Size ({fontSize} px)</span><input type="range" min="18" max="84" value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))} /></label>
        <div className="form-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn accent" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
          <button type="button" className="btn" onClick={() => { setPlaying(false); if (boxRef.current) boxRef.current.scrollTop = 0; }}>Reset Top</button>
          <button type="button" className={mirrorX ? 'btn accent' : 'btn'} onClick={() => setMirrorX((m) => !m)}>Mirror Flip</button>
        </div>
      </div>

      <div className="panel" style={{ position: 'relative', padding: 0, overflow: 'hidden', background: '#090d16', color: '#f8fafc', minHeight: 360 }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: '34%', height: 2, background: 'rgba(239,68,68,0.65)', pointerEvents: 'none', zIndex: 2 }} />
        <div
          ref={boxRef}
          style={{
            height: 420,
            overflowY: 'auto',
            padding: '120px 28px 260px',
            fontSize,
            lineHeight: 1.5,
            whiteSpace: 'pre-wrap',
            transform: mirrorX ? 'scaleX(-1)' : 'none',
          }}
        >
          {script}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 6. Microphone & Webcam Hardware Tester
// ============================================================================
export function MicCameraTester({ tool }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const [devices, setDevices] = useState([]);
  const [active, setActive] = useState(false);
  const [levelPct, setLevelPct] = useState(0);
  const [videoInfo, setVideoInfo] = useState('');
  const [error, setError] = useState('');

  async function refreshDevices() {
    try {
      const list = await navigator.mediaDevices?.enumerateDevices?.();
      if (list) setDevices(list.map((d) => ({ kind: d.kind, label: d.label || `${d.kind} (permission needed for label)`, deviceId: d.deviceId.slice(0, 8) })));
    } catch {}
  }

  useEffect(() => {
    void refreshDevices();
    return () => stop();
  }, []);

  function stop() {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
    setLevelPct(0);
  }

  async function start(wantVideo, wantAudio) {
    stop();
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: wantVideo, audio: wantAudio });
      streamRef.current = stream;
      setActive(true);
      await refreshDevices();

      if (wantVideo && videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        const track = stream.getVideoTracks()[0];
        const s = track?.getSettings?.();
        if (s) setVideoInfo(`${s.width || '?'}×${s.height || '?'} @ ${Math.round(s.frameRate || 0)} fps (${track.label || 'Camera'})`);
      }
      if (wantAudio) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        const tick = () => {
          if (!streamRef.current) { void ctx.close(); return; }
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.sqrt(sum / buf.length);
          setLevelPct(Math.min(100, Math.round(rms * 320)));
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    } catch (e) {
      setError(e?.message || 'Could not access microphone/camera.');
    }
  }

  useWorkspaceWebMcp(
    tool,
    { action: choiceInput('Action', ['inspect_capabilities', 'stop']) },
    { required: ['action'], readOnly: true },
    async ({ action }) => {
      if (action === 'stop') { stop(); return { status: 'ok', message: 'Streams stopped.' }; }
      await refreshDevices();
      return {
        status: 'ok',
        hasMediaDevices: Boolean(navigator.mediaDevices?.getUserMedia),
        active,
        videoInfo,
        detectedDevices: devices.length,
        devices: devices.slice(0, 12),
      };
    },
  );

  return (
    <div className="workspace-grid">
      <div className="panel stack">
        <div className="section-title"><h2>Hardware Test Controls</h2></div>
        <div className="form-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn accent" onClick={() => start(true, true)}>Test Camera + Mic</button>
          <button type="button" className="btn" onClick={() => start(false, true)}>Mic Only</button>
          <button type="button" className="btn" onClick={() => start(true, false)}>Camera Only</button>
          <button type="button" className="btn" disabled={!active} onClick={stop}>Stop</button>
        </div>
        {error && <p style={{ color: 'var(--danger, #ef4444)' }}>{error}</p>}
        <div>
          <div style={{ fontSize: 13, marginBottom: 4 }}>Microphone Input Level ({levelPct}%)</div>
          <div style={{ height: 14, borderRadius: 999, background: 'var(--input)', border: '1px solid var(--rule)', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${levelPct}%`, background: levelPct > 80 ? '#ef4444' : '#22c55e', transition: 'width 60ms linear' }} />
          </div>
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <strong style={{ fontSize: 13 }}>Detected Media Devices ({devices.length})</strong>
          {devices.map((d, i) => <div key={i} style={{ fontSize: 12, fontFamily: 'var(--mono)', opacity: 0.85 }}>{d.kind}: {d.label}</div>)}
        </div>
      </div>

      <div className="panel stack">
        <div className="section-title"><h2>Camera Preview</h2><span style={{ fontSize: 12 }}>{videoInfo}</span></div>
        <video ref={videoRef} muted playsInline style={{ width: '100%', borderRadius: 10, background: '#090d16', minHeight: 240 }} />
      </div>
    </div>
  );
}

// ============================================================================
// 7. Local Barcode & QR Code Scanner (jsQR + native BarcodeDetector)
// ============================================================================
export function BarcodeQrScanner({ tool }) {
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const [formats, setFormats] = useState(['qr_code']);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      window.BarcodeDetector.getSupportedFormats?.().then((f) => {
        if (Array.isArray(f) && f.length) setFormats(f);
      }).catch(() => {});
    }
  }, []);

  async function scanFile(file) {
    setError('');
    try {
      const bmp = await createImageBitmap(file);
      const found = [];
      if ('BarcodeDetector' in window) {
        try {
          const detector = new window.BarcodeDetector();
          const detected = await detector.detect(bmp);
          for (const d of detected) found.push({ format: d.format, value: d.rawValue, source: file.name });
        } catch {}
      }
      if (!found.length) {
        const c = document.createElement('canvas');
        c.width = bmp.width; c.height = bmp.height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const qr = jsQR(img.data, c.width, c.height);
        if (qr?.data) found.push({ format: 'qr_code', value: qr.data, source: file.name });
      }
      bmp.close?.();
      if (!found.length) {
        setError('No QR code or barcode detected in that image.');
      } else {
        setHistory((prev) => [...found, ...prev].slice(0, 50));
      }
    } catch (e) {
      setError(e?.message || 'Failed to decode image.');
    }
  }

  useWorkspaceWebMcp(
    tool,
    { action: choiceInput('Scanner action', ['get_supported_formats', 'get_history', 'clear_history']) },
    { required: ['action'], readOnly: false },
    ({ action }) => {
      if (action === 'clear_history') { setHistory([]); return { status: 'ok', message: 'Scan history cleared.' }; }
      if (action === 'get_history') {
        return {
          status: 'ok',
          count: history.length,
          formats: [...new Set(history.map((h) => h.format))],
          message: 'Decoded barcode values and filenames stay local in the workspace.',
        };
      }
      return {
        status: 'ok',
        nativeBarcodeDetector: typeof window !== 'undefined' && 'BarcodeDetector' in window,
        jsQrFallback: true,
        supportedFormats: formats,
      };
    },
  );

  return (
    <div className="workspace-grid">
      <div className="panel stack">
        <div className="section-title"><h2>Scan Barcode or QR Image</h2></div>
        <label className="field">
          <span>Choose a local image containing a QR code, EAN, UPC, Code 128 or PDF417 barcode</span>
          <input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void scanFile(f); }} />
        </label>
        {error && <p style={{ color: 'var(--danger, #ef4444)' }}>{error}</p>}
        <div style={{ fontSize: 12, opacity: 0.75 }}>
          Supported formats in this browser: {formats.join(', ')} (offline jsQR fallback always enabled).
        </div>
      </div>

      <div className="panel stack">
        <div className="section-title">
          <h2>Decoded Results ({history.length})</h2>
          {history.length > 0 && <button type="button" className="quiet" onClick={() => setHistory([])}>Clear</button>}
        </div>
        {history.length === 0 ? (
          <p style={{ opacity: 0.7 }}>Upload an image to decode barcodes or QR codes locally.</p>
        ) : history.map((item, i) => (
          <div key={i} style={{ padding: 10, border: '1px solid var(--rule)', borderRadius: 8, background: 'var(--input)' }}>
            <div style={{ fontSize: 11, opacity: 0.7, fontFamily: 'var(--mono)' }}>{item.format} · {item.source}</div>
            <div style={{ fontFamily: 'var(--mono)', wordBreak: 'break-all', marginTop: 4 }}>{item.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

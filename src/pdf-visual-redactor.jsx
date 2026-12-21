import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  EyeOff,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { choiceInput, numberInput, textInput, useWorkspaceWebMcp } from './webmcp.js';

const ZOOMS = [75, 100, 125, 150, 200];
const PII_PATTERNS = {
  emails: /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,
  phones: /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/g,
  ssn: /\b\d{3}-\d{2}-\d{4}\b/g,
  cards: /\b(?:\d[ -]*?){13,19}\b/g,
};

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function detectTextBoxesOnPage(pdfDoc, pageIndex, regex) {
  const page = await pdfDoc.getPage(pageIndex);
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();
  const found = [];

  for (const item of textContent.items) {
    const str = item.str || '';
    if (!str.trim()) continue;
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(str)) !== null) {
      if (!match[0].length) {
        regex.lastIndex++;
        continue;
      }
      const [a, b, , , tx, ty] = item.transform;
      const fontH = Math.hypot(a, b) || Math.abs(item.height) || 12;
      const fullW = Math.max(1, item.width || str.length * fontH * 0.55);
      const startFrac = match.index / str.length;
      const lenFrac = match[0].length / str.length;
      const xPts = tx + fullW * startFrac;
      const wPts = Math.max(8, fullW * lenFrac);
      const topPts = viewport.height - ty - fontH * 0.95;
      const hPts = fontH * 1.28;
      found.push({
        page: pageIndex,
        x: Math.max(0, (xPts - 2) / viewport.width),
        y: Math.max(0, (topPts - 1) / viewport.height),
        w: Math.min(1, (wPts + 4) / viewport.width),
        h: Math.min(1, (hPts + 2) / viewport.height),
        matched: match[0],
      });
    }
  }
  return found;
}

export function PdfVisualRedactor({ tool, incoming, remember }) {
  const [file, setFile] = useState(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [pageSize, setPageSize] = useState({ width: 0, height: 0 });

  const [boxes, setBoxes] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [draftBox, setDraftBox] = useState(null);
  const [boxColor, setBoxColor] = useState('#000000');
  const [boxLabel, setBoxLabel] = useState('');
  const [dpi, setDpi] = useState(180);
  const [searchPhrase, setSearchPhrase] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busyExport, setBusyExport] = useState(false);
  const [lastExportUrl, setLastExportUrl] = useState('');
  const [lastExportName, setLastExportName] = useState('');

  const filePicker = useRef(null);
  const canvasRef = useRef(null);
  const overlayRef = useRef(null);
  const nextId = useRef(1);

  useEffect(() => {
    if (incoming?.length) {
      setFile(incoming[0]);
      setBoxes([]);
      setSelectedId(null);
      setStatusMsg('');
    }
  }, [incoming]);

  useEffect(() => () => { if (lastExportUrl) URL.revokeObjectURL(lastExportUrl); }, [lastExportUrl]);

  useEffect(() => {
    let active = true;
    let task;
    setError('');
    setPdfDoc(null);
    if (!file) return;
    setLoading(true);
    void (async () => {
      try {
        const [pdfjs, bytes] = await Promise.all([import('pdfjs-dist'), file.arrayBuffer()]);
        if (!active) return;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        task = pdfjs.getDocument({
          data: new Uint8Array(bytes),
          useSystemFonts: true,
          useWorkerFetch: false,
          useWasm: false,
        });
        const loaded = await task.promise;
        if (!active) return;
        setPdfDoc(loaded);
        setPageNum(1);
      } catch (err) {
        if (active) setError(err?.message || 'Could not open this PDF.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; task?.destroy?.().catch(() => {}); };
  }, [file]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let active = true;
    let renderTask;
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (!active) return;
        const viewport = page.getViewport({ scale: zoom / 100 });
        const surface = document.createElement('canvas');
        surface.width = Math.ceil(viewport.width);
        surface.height = Math.ceil(viewport.height);
        renderTask = page.render({ canvasContext: surface.getContext('2d'), viewport });
        await renderTask.promise;
        if (!active || !canvasRef.current) return;
        canvasRef.current.width = surface.width;
        canvasRef.current.height = surface.height;
        canvasRef.current.getContext('2d').drawImage(surface, 0, 0);
        setPageSize({ width: surface.width, height: surface.height });
      } catch { /* ignore cancelled renders */ }
    })();
    return () => { active = false; renderTask?.cancel?.(); };
  }, [pdfDoc, pageNum, zoom]);

  function startDrawBox(e) {
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const sx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const sy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setSelectedId(null);
    let current = { x: sx, y: sy, w: 0, h: 0 };
    setDraftBox(current);

    const onMove = (ev) => {
      const cx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const cy = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      current = { x: Math.min(sx, cx), y: Math.min(sy, cy), w: Math.abs(cx - sx), h: Math.abs(cy - sy) };
      setDraftBox(current);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDraftBox(null);
      if (current.w > 0.01 && current.h > 0.008) {
        const id = nextId.current++;
        setBoxes((prev) => [...prev, { id, page: pageNum, ...current }]);
        setSelectedId(id);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  async function autoDetect(kind, phrase = '') {
    if (!pdfDoc) return 0;
    setError('');
    let regex;
    if (kind === 'phrase') {
      const clean = phrase.trim();
      if (!clean) {
        setError('Enter a word or phrase to auto-mark for redaction.');
        return 0;
      }
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      regex = new RegExp(escaped, 'gi');
    } else {
      const base = PII_PATTERNS[kind];
      if (!base) return 0;
      regex = new RegExp(base.source, base.flags);
    }

    const added = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const matches = await detectTextBoxesOnPage(pdfDoc, p, regex);
      for (const m of matches) {
        added.push({ id: nextId.current++, ...m });
      }
    }
    if (added.length) {
      setBoxes((prev) => [...prev, ...added]);
      setStatusMsg(`Marked ${added.length} match${added.length === 1 ? '' : 'es'} across ${pdfDoc.numPages} page(s). Review before burning.`);
    } else {
      setStatusMsg('No matching selectable text found.');
    }
    return added.length;
  }

  async function burnAndExport(triggerDownload = true, currentBoxes = boxes) {
    if (!file || !pdfDoc) throw new Error('Open a local PDF first.');
    if (!currentBoxes.length) throw new Error('Draw or auto-detect at least one redaction box first.');
    setBusyExport(true);
    setError('');
    try {
      const { PDFDocument } = await import('pdf-lib');
      const srcDoc = await PDFDocument.load(await file.arrayBuffer());
      const outDoc = await PDFDocument.create();
      const boxesByPage = new Map();
      for (const b of currentBoxes) {
        if (!boxesByPage.has(b.page)) boxesByPage.set(b.page, []);
        boxesByPage.get(b.page).push(b);
      }

      const scale = dpi / 72;
      for (let p = 1; p <= pdfDoc.numPages; p++) {
        const pageBoxes = boxesByPage.get(p);
        if (!pageBoxes?.length) {
          const [copied] = await outDoc.copyPages(srcDoc, [p - 1]);
          outDoc.addPage(copied);
          continue;
        }
        // Rasterize redacted page so underlying text & vectors are permanently destroyed.
        const pdfPage = await pdfDoc.getPage(p);
        const origViewport = pdfPage.getViewport({ scale: 1 });
        const hiViewport = pdfPage.getViewport({ scale });
        const surface = document.createElement('canvas');
        surface.width = Math.ceil(hiViewport.width);
        surface.height = Math.ceil(hiViewport.height);
        const ctx = surface.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, surface.width, surface.height);
        await pdfPage.render({ canvasContext: ctx, viewport: hiViewport }).promise;

        for (const box of pageBoxes) {
          const bx = box.x * surface.width;
          const by = box.y * surface.height;
          const bw = box.w * surface.width;
          const bh = box.h * surface.height;
          ctx.fillStyle = boxColor;
          ctx.fillRect(bx, by, bw, bh);
          if (boxLabel.trim()) {
            ctx.fillStyle = boxColor === '#ffffff' ? '#000000' : '#ffffff';
            const fontPx = Math.max(8, Math.min(28, bh * 0.55));
            ctx.font = `700 ${fontPx}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(boxLabel.trim(), bx + bw / 2, by + bh / 2, bw - 4);
          }
        }

        const pngDataUrl = surface.toDataURL('image/png');
        const pngBytes = await fetch(pngDataUrl).then((r) => r.arrayBuffer());
        const embedded = await outDoc.embedPng(pngBytes);
        const newPage = outDoc.addPage([origViewport.width, origViewport.height]);
        newPage.drawImage(embedded, { x: 0, y: 0, width: origViewport.width, height: origViewport.height });
      }

      const saved = await outDoc.save();
      const blob = new Blob([saved], { type: 'application/pdf' });
      const outName = file.name.replace(/\.pdf$/i, '') + '-redacted.pdf';
      const url = URL.createObjectURL(blob);
      setLastExportUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return url; });
      setLastExportName(outName);
      setStatusMsg(`Burned ${currentBoxes.length} redaction box(es) across ${boxesByPage.size} flattened page(s) at ${dpi} DPI · ${(blob.size / 1024).toFixed(1)} KB.`);
      if (triggerDownload) downloadBlob(outName, blob);
      return { name: outName, bytes: blob.size, boxesBurned: currentBoxes.length, pagesFlattened: boxesByPage.size };
    } finally {
      setBusyExport(false);
    }
  }

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Workspace action', ['status', 'set_page', 'auto_detect', 'add_box', 'clear_boxes', 'export']),
      page: numberInput('1-based page number', 1, 9999, true),
      pattern: choiceInput('Pattern for auto_detect', ['emails', 'phones', 'ssn', 'cards', 'phrase']),
      phrase: textInput('Custom text phrase when pattern is phrase', 200),
      x: numberInput('Normalized left (0..0.95)', 0, 0.95, false),
      y: numberInput('Normalized top (0..0.95)', 0, 0.95, false),
      w: numberInput('Normalized width (0.02..1)', 0.02, 1, false),
      h: numberInput('Normalized height (0.01..1)', 0.01, 1, false),
    },
    { description: 'Detect, place, or inspect visual redaction boxes on the local PDF in the Visual PDF Redactor.' },
    async (args) => {
      if (!pdfDoc) {
        return { status: 'needs_file', message: 'Choose a local PDF in the Visual PDF Redactor workspace first.' };
      }
      const action = args.action || 'status';
      if (action === 'status') {
        return { status: 'ok', file: file.name, page: pageNum, totalPages: pdfDoc.numPages, boxesCount: boxes.length };
      }
      if (action === 'set_page') {
        const target = Math.min(pdfDoc.numPages, Math.max(1, args.page || 1));
        setPageNum(target);
        return { status: 'ok', page: target };
      }
      if (action === 'clear_boxes') {
        setBoxes([]);
        setSelectedId(null);
        return { status: 'ok', boxesCount: 0 };
      }
      if (action === 'auto_detect') {
        const count = await autoDetect(args.pattern || 'emails', args.phrase || '');
        return { status: 'ok', matchedCount: count, boxesCount: boxes.length + count };
      }
      if (action === 'add_box') {
        const item = {
          id: nextId.current++,
          page: Math.min(pdfDoc.numPages, Math.max(1, args.page || pageNum)),
          x: args.x ?? 0.1,
          y: args.y ?? 0.1,
          w: args.w ?? 0.25,
          h: args.h ?? 0.05,
        };
        setBoxes((prev) => [...prev, item]);
        return { status: 'ok', added: item, boxesCount: boxes.length + 1 };
      }
      if (action === 'export') {
        const res = await burnAndExport(false);
        return { status: 'ok', ...res, message: 'Redacted PDF is ready to download in the workspace.' };
      }
      return { status: 'error', message: 'Unknown action.' };
    },
  );

  const pageBoxes = boxes.filter((b) => b.page === pageNum);

  return (
    <section className="shell pdf-workspace">
      <div className="tool-heading">
        <EyeOff size={33} />
        <div>
          <h1>{tool.name}</h1>
          <p className="muted">{tool.description}</p>
        </div>
      </div>

      <div className="workspace-grid">
        <div className="panel stack">
          <div className="pdf-controls">
            <input
              type="file"
              accept=".pdf,application/pdf"
              hidden
              ref={filePicker}
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                if (!picked) return;
                setFile(picked);
                setBoxes([]);
                setSelectedId(null);
                setStatusMsg('');
                remember([picked]);
              }}
            />
            <button type="button" className="btn accent" onClick={() => filePicker.current.click()}>
              <Upload size={15} /> Open PDF
            </button>
            <button
              type="button"
              className="btn"
              disabled={!pdfDoc || !boxes.length || busyExport}
              onClick={() => void burnAndExport(true)}
            >
              <ArrowDownToLine size={15} /> {busyExport ? 'Burning…' : 'Burn & Export PDF'}
            </button>
          </div>

          {file && (
            <p className="muted pdf-filename">
              {file.name}
              {pdfDoc ? ` · ${pdfDoc.numPages} pages · ${boxes.length} box${boxes.length === 1 ? '' : 'es'}` : ''}
            </p>
          )}
          {error && <p role="alert" className="error">{error}</p>}
          {statusMsg && (
            <div className="panel" style={{ padding: 10 }}>
              <p style={{ margin: 0, fontSize: '.84rem' }}>{statusMsg}</p>
              {lastExportUrl && (
                <a className="btn" style={{ marginTop: 8, display: 'inline-flex' }} href={lastExportUrl} download={lastExportName}>
                  <ArrowDownToLine size={14} /> Download {lastExportName}
                </a>
              )}
            </div>
          )}

          <div className="stack" style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>
            <strong style={{ fontSize: '.9rem' }}>Auto-detect sensitive text</strong>
            <div className="pdf-controls">
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => void autoDetect('emails')}>Emails</button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => void autoDetect('phones')}>Phones</button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => void autoDetect('ssn')}>SSNs</button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => void autoDetect('cards')}>Cards</button>
            </div>
            <div className="pdf-controls">
              <input
                type="text"
                placeholder="Mark custom word or phrase…"
                value={searchPhrase}
                onChange={(e) => setSearchPhrase(e.target.value)}
                style={{ flex: 1 }}
              />
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => void autoDetect('phrase', searchPhrase)}>
                <Search size={14} /> Mark
              </button>
            </div>
          </div>

          <div className="stack" style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>
            <strong style={{ fontSize: '.9rem' }}>Redaction style &amp; burn settings</strong>
            <div className="pdf-controls">
              <label style={{ fontSize: '.82rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                Fill
                <select value={boxColor} onChange={(e) => setBoxColor(e.target.value)}>
                  <option value="#000000">Solid Black</option>
                  <option value="#ffffff">Solid White</option>
                </select>
              </label>
              <label style={{ fontSize: '.82rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                Flatten DPI
                <select value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                  <option value={150}>150 DPI</option>
                  <option value={180}>180 DPI</option>
                  <option value={240}>240 DPI</option>
                  <option value={300}>300 DPI</option>
                </select>
              </label>
            </div>
            <input
              type="text"
              placeholder="Optional stamp label (e.g. REDACTED)"
              value={boxLabel}
              onChange={(e) => setBoxLabel(e.target.value)}
            />
            {boxes.length > 0 && (
              <div className="pdf-controls">
                {selectedId && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setBoxes((cur) => cur.filter((b) => b.id !== selectedId));
                      setSelectedId(null);
                    }}
                  >
                    <Trash2 size={14} /> Remove selected
                  </button>
                )}
                <button type="button" className="btn" onClick={() => { setBoxes([]); setSelectedId(null); }}>
                  Clear all ({boxes.length})
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="panel stack">
          {pdfDoc && (
            <div className="pdf-controls">
              <button type="button" className="btn" disabled={pageNum <= 1} onClick={() => setPageNum((p) => Math.max(1, p - 1))}>
                <ArrowLeft size={14} />
              </button>
              <span style={{ fontSize: '.84rem' }}>Page {pageNum} / {pdfDoc.numPages}</span>
              <button type="button" className="btn" disabled={pageNum >= pdfDoc.numPages} onClick={() => setPageNum((p) => Math.min(pdfDoc.numPages, p + 1))}>
                <ArrowRight size={14} />
              </button>
              <select aria-label="Zoom" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
                {ZOOMS.map((z) => <option key={z} value={z}>{z}%</option>)}
              </select>
              <span className="muted" style={{ fontSize: '.78rem' }}>Click and drag on page to draw redaction boxes</span>
            </div>
          )}

          {loading && <p role="status">Opening PDF…</p>}
          {!file && (
            <div className="empty">
              <EyeOff size={26} />
              <strong>Open a local PDF to redact visually</strong>
              <p>Drag boxes directly over sensitive regions or auto-mark PII. Redacted pages are flattened so hidden text is permanently destroyed.</p>
            </div>
          )}

          {pdfDoc && (
            <div className="pdf-stage">
              <div
                ref={overlayRef}
                onPointerDown={startDrawBox}
                style={{
                  position: 'relative',
                  width: pageSize.width || 'auto',
                  height: pageSize.height || 'auto',
                  cursor: 'crosshair',
                  userSelect: 'none',
                  touchAction: 'none',
                }}
              >
                <canvas ref={canvasRef} className="pdf-page-canvas" style={{ display: 'block', pointerEvents: 'none' }} />
                {pageBoxes.map((b) => (
                  <div
                    key={b.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedId(b.id);
                    }}
                    style={{
                      position: 'absolute',
                      left: `${b.x * 100}%`,
                      top: `${b.y * 100}%`,
                      width: `${b.w * 100}%`,
                      height: `${b.h * 100}%`,
                      background: boxColor === '#ffffff' ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.86)',
                      border: b.id === selectedId ? '2px solid #ef4444' : '1px solid #ef4444',
                      color: boxColor === '#ffffff' ? '#000' : '#fff',
                      fontSize: 10,
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                      boxSizing: 'border-box',
                      cursor: 'pointer',
                    }}
                  >
                    {boxLabel.trim()}
                  </div>
                ))}
                {draftBox && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${draftBox.x * 100}%`,
                      top: `${draftBox.y * 100}%`,
                      width: `${draftBox.w * 100}%`,
                      height: `${draftBox.h * 100}%`,
                      background: 'rgba(239, 68, 68, 0.28)',
                      border: '2px dashed #ef4444',
                      pointerEvents: 'none',
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, Circle, Download, FileText, Highlighter, Image as ImageIcon,
  Pencil, PenLine, Plus, RotateCw, Save, Square, Trash2, Type, Undo2, Redo2, ZoomIn, ZoomOut,
} from 'lucide-react';
import { PageCanvas, usePdf } from './pdf-workspace.jsx';
import { drawEdits, pdfColor } from './engines/pdf.js';
import { choiceInput, numberInput, useWorkspaceWebMcp } from './webmcp.js';

const pdfZooms = [50, 75, 100, 125, 150, 200, 300];
const textSizes = [10, 12, 14, 16, 18, 24, 32];
const needsPdf = { status: 'needs_file', message: 'Choose or unlock a PDF in the current workspace.' };
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const stem = (name = 'document.pdf') => name.replace(/\.pdf$/i, '');
const snap = (annotations, pages) => JSON.parse(JSON.stringify({ annotations, pages }));
const kindLabel = ann => ({
  text: 'Text', sign: 'Signature', highlight: 'Highlight', rect: 'Rectangle',
  ellipse: 'Ellipse', line: 'Line', draw: 'Drawing', image: 'Image',
}[ann.kind] || ann.kind);
const annLabel = ann => {
  const text = (ann.text || '').trim();
  if (ann.kind === 'image') return `Image · ${ann.name || 'image'}`;
  if (text) return `${kindLabel(ann)} · ${text.length > 28 ? text.slice(0, 28) + '…' : text}`;
  return kindLabel(ann);
};

function saveFile(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const draftKey = file => `gumballz-pdf-draft:${file.name}:${file.size}`;
function readDraft(file) {
  if (!file) return null;
  try {
    const raw = localStorage.getItem(draftKey(file));
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (!Array.isArray(draft?.annotations) || !Array.isArray(draft?.pages) || !draft.pages.length) return null;
    return draft;
  } catch { return null; }
}

export function PdfEditor({ tool, incoming, remember, notify }) {
  const state = usePdf(incoming, remember);
  const [pages, setPages] = useState([]);
  const [annotations, setAnnotations] = useState([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [mode, setMode] = useState('select');
  const [shapeKind, setShapeKind] = useState('rect');
  const [textSize, setTextSize] = useState(14);
  const [textColor, setTextColor] = useState('#153357');
  const [signText, setSignText] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState('Pages');
  const [status, setStatus] = useState('No changes yet');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const [vp, setVp] = useState(null);
  const [histTick, setHistTick] = useState(0);
  const stageRef = useRef(null);
  const imagePicker = useRef(null);
  const gesture = useRef(null);
  const undoStack = useRef([]);
  const redoStack = useRef([]);

  const entry = pages[pageIdx] || null;
  const count = pages.length;
  const page = Math.min(count || 1, Math.max(1, pageIdx + 1));
  const selected = annotations.find(a => a.id === selectedId) || null;
  const pageAnns = annotations.filter(a => a.page === pageIdx);
  const canUndo = undoStack.current.length > 0;
  const canRedo = redoStack.current.length > 0;
  void histTick;

  // Load pages + restore a saved draft for the same file when a PDF opens.
  useEffect(() => {
    if (!state.doc) { setPages([]); setAnnotations([]); setPageIdx(0); setSelectedId(null); setVp(null); undoStack.current = []; redoStack.current = []; return; }
    let active = true;
    void (async () => {
      const doc = state.doc;
      const sizes = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i);
        const v = p.getViewport({ scale: 1 });
        sizes.push({ width: v.width, height: v.height });
      }
      if (!active) return;
      const fresh = sizes.map((s, i) => ({ orig: i, rotation: 0, ...s }));
      const saved = readDraft(state.file);
      if (saved) {
        setPages(saved.pages); setAnnotations(saved.annotations); setStatus('Draft restored');
      } else {
        setPages(fresh); setAnnotations([]); setStatus('No changes yet');
      }
      setPageIdx(0); setSelectedId(null); setError(''); undoStack.current = []; redoStack.current = [];
    })();
    return () => { active = false; };
  }, [state.doc]);

  // Viewport (display size + PDF/display coordinate conversion) for the current page.
  useEffect(() => {
    if (!state.doc || !entry) { setVp(null); return; }
    let active = true;
    void (async () => {
      const factor = zoom / 100;
      if (entry.orig != null) {
        const pdfPage = await state.doc.getPage(entry.orig + 1);
        if (!active) return;
        const viewport = pdfPage.getViewport({ scale: factor, rotation: (pdfPage.rotate + entry.rotation) % 360 });
        setVp({
          width: viewport.width, height: viewport.height,
          rotation: (pdfPage.rotate + entry.rotation) % 360,
          toDisplay: (x, y) => viewport.convertToViewportPoint(x, y),
          toPdf: (dx, dy) => viewport.convertToPdfPoint(dx, dy),
        });
      } else {
        const r = entry.rotation % 360;
        const rotated = r % 180 !== 0;
        const w = entry.width, h = entry.height;
        setVp({
          width: (rotated ? h : w) * factor, height: (rotated ? w : h) * factor, rotation: r,
          toDisplay: (x, y) => {
            if (r === 90) return [y * factor, x * factor];
            if (r === 180) return [(w - x) * factor, y * factor];
            if (r === 270) return [(h - y) * factor, (w - x) * factor];
            return [x * factor, (h - y) * factor];
          },
          toPdf: (dx, dy) => {
            const px = dx / factor, py = dy / factor;
            if (r === 90) return [py, px];
            if (r === 180) return [w - px, py];
            if (r === 270) return [w - py, h - px];
            return [px, h - py];
          },
        });
      }
    })();
    return () => { active = false; };
  }, [state.doc, entry, pageIdx, zoom]);

  useWorkspaceWebMcp(tool, {
    page: numberInput('Page number, starting at 1.', 1),
    zoom: choiceInput('Zoom percentage.', pdfZooms),
  }, { description: 'Navigate the PDF Editor workspace. Set the page or zoom for the PDF already open in this workspace.' }, args => {
    if (!state.doc) return needsPdf;
    if (args.page != null) {
      if (args.page > count) throw new Error('That page is outside the current document.');
      setPageIdx(args.page - 1);
    }
    if (args.zoom != null) setZoom(args.zoom);
    return { status: 'ok', message: 'PDF Editor view updated.' };
  });

  function checkpoint() {
    undoStack.current.push(snap(annotations, pages));
    if (undoStack.current.length > 50) undoStack.current.shift();
    redoStack.current = [];
    setHistTick(t => t + 1);
  }
  function commit(nextAnns, nextPages) {
    checkpoint();
    setAnnotations(nextAnns);
    if (nextPages) setPages(nextPages);
    setStatus('Unsaved changes');
  }
  function undo() {
    if (!undoStack.current.length) return;
    redoStack.current.push(snap(annotations, pages));
    const prev = undoStack.current.pop();
    setAnnotations(prev.annotations); setPages(prev.pages);
    setPageIdx(i => Math.min(i, Math.max(0, prev.pages.length - 1)));
    setSelectedId(null); setStatus('Unsaved changes'); setHistTick(t => t + 1);
  }
  function redo() {
    if (!redoStack.current.length) return;
    undoStack.current.push(snap(annotations, pages));
    const next = redoStack.current.pop();
    setAnnotations(next.annotations); setPages(next.pages);
    setPageIdx(i => Math.min(i, Math.max(0, next.pages.length - 1)));
    setSelectedId(null); setStatus('Unsaved changes'); setHistTick(t => t + 1);
  }

  function toPdfPoint(event) {
    const rect = stageRef.current.getBoundingClientRect();
    const [x, y] = vp.toPdf(event.clientX - rect.left, event.clientY - rect.top);
    return [Math.max(0, x), Math.max(0, y)];
  }
  function rectOf(ann) {
    const [x1, y1] = vp.toDisplay(ann.x, ann.y + ann.h);
    const [x2, y2] = vp.toDisplay(ann.x + ann.w, ann.y);
    return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  }

  function onStagePointerDown(event) {
    if (!vp || !state.doc || event.button !== 0) return;
    if (event.target !== event.currentTarget && event.target.closest('.pdf-annot')) return;
    const [x, y] = toPdfPoint(event);
    if (mode === 'select' || mode === 'image') { setSelectedId(null); return; }
    if (mode === 'text' || mode === 'sign') {
      const text = mode === 'sign' ? (signText.trim() || 'Signature') : 'Add text';
      const ann = { id: uid(), page: pageIdx, kind: mode, x, y, w: 220, h: 24, text, size: textSize, color: textColor };
      commit([...annotations, ann], pages);
      setSelectedId(ann.id); setMode('select'); setTab(mode === 'sign' ? 'Sign' : 'Text');
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind: mode === 'draw' ? 'draw' : 'box', shape: mode, start: [x, y], current: [x, y], points: [[x, y]] };
    setDraft({ ...gesture.current });
  }
  function onStagePointerMove(event) {
    if (!gesture.current || !vp) return;
    const [x, y] = toPdfPoint(event);
    const g = gesture.current;
    if (g.kind === 'draw') {
      const last = g.points[g.points.length - 1];
      if (Math.hypot(x - last[0], y - last[1]) > 2) { g.points.push([x, y]); setDraft({ ...g, points: [...g.points] }); }
    } else {
      g.current = [x, y];
      setDraft({ ...g });
    }
  }
  function onStagePointerUp() {
    if (!gesture.current) return;
    const g = gesture.current;
    gesture.current = null;
    setDraft(null);
    if (g.kind === 'draw') {
      if (g.points.length < 2) return;
      commit([...annotations, { id: uid(), page: pageIdx, kind: 'draw', x: 0, y: 0, w: 0, h: 0, text: '', size: 2, color: textColor, points: g.points }], pages);
    } else {
      const [x1, y1] = g.start;
      const [x2, y2] = g.current;
      const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
      if (w < 4 || h < 4) {
        const ann = { id: uid(), page: pageIdx, kind: g.shape, x: x1, y: y1, w: 160, h: 24, text: '', size: textSize, color: textColor };
        commit([...annotations, ann], pages);
        setSelectedId(ann.id);
      } else {
        const ann = { id: uid(), page: pageIdx, kind: g.shape, x: Math.min(x1, x2), y: Math.min(y1, y2), w, h, text: '', size: textSize, color: textColor };
        commit([...annotations, ann], pages);
        setSelectedId(ann.id);
      }
    }
    setMode('select');
  }
  function onAnnotPointerDown(event, ann) {
    if (mode !== 'select' || event.button !== 0) return;
    event.stopPropagation();
    setSelectedId(ann.id);
    checkpoint();
    const [startX, startY] = toPdfPoint(event);
    const orig = { ...ann, points: ann.points?.map(p => [...p]) };
    const move = ev => {
      const [x, y] = toPdfPoint(ev);
      const dx = x - startX, dy = y - startY;
      setAnnotations(cur => cur.map(a => {
        if (a.id !== ann.id) return a;
        if (a.kind === 'draw') return { ...a, points: orig.points.map(([px, py]) => [px + dx, py + dy]) };
        return { ...a, x: orig.x + dx, y: orig.y + dy };
      }));
      setStatus('Unsaved changes');
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function updateSelected(patch) {
    if (!selected) return;
    setAnnotations(cur => cur.map(a => a.id === selected.id ? { ...a, ...patch } : a));
    setStatus('Unsaved changes');
  }
  function deleteAnnotation(id) {
    commit(annotations.filter(a => a.id !== id), pages);
    if (selectedId === id) setSelectedId(null);
  }
  function rotatePage() {
    if (!entry) return;
    commit(annotations, pages.map((p, i) => i === pageIdx ? { ...p, rotation: (p.rotation + 90) % 360 } : p));
  }
  function addPage() {
    const size = entry || { width: 595, height: 842 };
    const nextPages = [...pages, { orig: null, rotation: 0, width: size.width, height: size.height }];
    commit(annotations, nextPages);
    setPageIdx(nextPages.length - 1);
  }
  function deletePage() {
    if (pages.length <= 1) { setError('A PDF needs at least one page.'); return; }
    const removed = pageIdx;
    const nextPages = pages.filter((_, i) => i !== removed);
    const nextAnns = annotations.filter(a => a.page !== removed).map(a => a.page > removed ? { ...a, page: a.page - 1 } : a);
    commit(nextAnns, nextPages);
    setPageIdx(Math.max(0, Math.min(removed, nextPages.length - 1)));
    setSelectedId(null);
  }
  function onImageFile(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !entry) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 240 / img.naturalWidth);
        const w = Math.max(10, img.naturalWidth * scale), h = Math.max(10, img.naturalHeight * scale);
        const ann = {
          id: uid(), page: pageIdx, kind: 'image', x: Math.max(0, (entry.width - w) / 2),
          y: Math.max(0, (entry.height - h) / 2), w, h, text: '', size: 14, color: textColor,
          src: String(reader.result), name: file.name,
        };
        commit([...annotations, ann], pages);
        setSelectedId(ann.id); setMode('select'); setTab('Images');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }
  function saveDraft() {
    if (!state.file) return;
    try {
      localStorage.setItem(draftKey(state.file), JSON.stringify({ annotations, pages }));
      setStatus('Draft saved'); notify?.('Draft saved in this browser.');
    } catch { setError('Could not save the draft in this browser.'); }
  }
  function downloadOriginal() {
    if (!state.file) return;
    saveFile(state.file.name, state.file);
  }
  async function exportPdf() {
    if (!state.doc || !state.file) return;
    setError(''); setBusy(true); setStatus('Exporting…');
    try {
      const { PDFDocument, degrees } = await import('pdf-lib');
      const bytes = await state.file.arrayBuffer();
      let source;
      try {
        source = await PDFDocument.load(bytes, { updateMetadata: false, password: state.password || undefined });
      } catch (originalError) {
        try {
          const { pdf } = await import('./engines/pdf.js');
          const [unlocked] = await pdf['pdf-unlock'].run({ files: [state.file], password: state.password });
          source = await PDFDocument.load(await unlocked.blob.arrayBuffer(), { updateMetadata: false });
        } catch { throw originalError; }
      }
      const out = await PDFDocument.create();
      const outPages = [];
      for (const p of pages) {
        if (p.orig != null) {
          const [copied] = await out.copyPages(source, [p.orig]);
          copied.setRotation(degrees((source.getPage(p.orig).getRotation().angle + p.rotation) % 360));
          out.addPage(copied);
          outPages.push(copied);
        } else {
          const blank = out.addPage([p.width, p.height]);
          if (p.rotation) blank.setRotation(degrees(p.rotation));
          outPages.push(blank);
        }
      }
      for (const ann of annotations) {
        const page = outPages[ann.page];
        if (!page) continue;
        const vals = { pages: String(ann.page + 1), x: ann.x, y: ann.y, width: ann.w, height: ann.h, size: ann.size, color: ann.color, form: '', order: '' };
        if (ann.kind === 'text') await drawEdits(out, { ...vals, style: 'Text', message: ann.text });
        else if (ann.kind === 'sign') await drawEdits(out, { ...vals, style: 'Text', signature: ann.text });
        else if (ann.kind === 'highlight') await drawEdits(out, { ...vals, style: 'Highlight' });
        else if (ann.kind === 'rect') await drawEdits(out, { ...vals, style: 'Rectangle' });
        else if (ann.kind === 'line') await drawEdits(out, { ...vals, style: 'Line' });
        else if (ann.kind === 'ellipse') {
          page.drawEllipse({ x: ann.x + ann.w / 2, y: ann.y + ann.h / 2, xScale: ann.w / 2, yScale: ann.h / 2, borderColor: pdfColor(ann.color), borderWidth: 2 });
        } else if (ann.kind === 'draw') {
          const color = pdfColor(ann.color);
          for (let i = 1; i < ann.points.length; i++) page.drawLine({ start: { x: ann.points[i - 1][0], y: ann.points[i - 1][1] }, end: { x: ann.points[i][0], y: ann.points[i][1] }, thickness: 2, color });
        } else if (ann.kind === 'image') {
          const blob = await (await fetch(ann.src)).blob();
          const file = new File([blob], ann.name || 'image.png', { type: blob.type });
          await drawEdits(out, { ...vals, style: 'Text', image: [file] });
        }
      }
      saveFile(`${stem(state.file.name)}-edited.pdf`, new Blob([await out.save()], { type: 'application/pdf' }));
      setStatus('No changes yet'); notify?.('Edited PDF downloaded.');
    } catch (e) { setError(e.message); setStatus('Unsaved changes'); }
    finally { setBusy(false); }
  }

  const toolBtn = (label, active, onClick, icon, title) => (
    <button key={label} type="button" className={'btn' + (active ? ' accent' : '')} aria-label={title || label} title={title || label} onClick={onClick}>{icon}{label}</button>
  );
  const factor = zoom / 100;

  return <section className="shell pdf-workspace">
    <div className="tool-heading"><FileText size={33}/><div><h1>{tool.name}</h1><p className="muted">{tool.description}</p></div></div>
    <div className="panel stack">
      <div className="pdf-controls">
        {state.open}
        {state.file && <p className="muted pdf-filename">{state.file.name}{count ? ` · ${count} pages` : ''}</p>}
        {state.doc && <span className="eyebrow" role="status">{status}</span>}
        {state.doc && <>
          <button className="btn" onClick={saveDraft}><Save size={15}/> Save draft</button>
          <button className="btn" onClick={downloadOriginal}><Download size={15}/> Download original</button>
          <button className="btn accent" disabled={busy} onClick={exportPdf}><ArrowDownToLine size={16}/> {busy ? 'Exporting…' : 'Export PDF'}</button>
        </>}
      </div>
      {state.loading && <p role="status">Opening PDF…</p>}
      {state.error && <p role="alert" className="error">{state.error}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {state.prompt}
      {!state.file && <div className="empty"><FileText size={24}/><strong>Choose or drop a PDF</strong><p>Pick a tool from the Open-with list after dropping a file, or open a PDF here.</p></div>}
      {state.doc && entry && vp && <>
        <div className="pdf-controls pdf-editor-toolbar" role="toolbar" aria-label="PDF editing tools">
          {toolBtn('Add text', mode === 'text', () => setMode(mode === 'text' ? 'select' : 'text'), <Type size={15}/>)}
          <label className="pdf-number">Size <select aria-label="Text size" value={textSize} onChange={e => setTextSize(Number(e.target.value))}>{textSizes.map(v => <option key={v} value={v}>{v}</option>)}</select></label>
          <label className="pdf-number">Color <input type="color" aria-label="Text color" value={textColor} onChange={e => setTextColor(e.target.value)}/></label>
          <button className="icon boxed" aria-label="Undo" disabled={!canUndo} onClick={undo}><Undo2 size={16}/></button>
          <button className="icon boxed" aria-label="Redo" disabled={!canRedo} onClick={redo}><Redo2 size={16}/></button>
          {toolBtn('Highlight', mode === 'highlight', () => setMode(mode === 'highlight' ? 'select' : 'highlight'), <Highlighter size={15}/>)}
          {toolBtn('Draw', mode === 'draw', () => setMode(mode === 'draw' ? 'select' : 'draw'), <Pencil size={15}/>)}
          <label className="pdf-number">Shape <select aria-label="Shape" value={shapeKind} onChange={e => { setShapeKind(e.target.value); setMode(e.target.value); }}>{['rect', 'ellipse', 'line'].map(kind => <option key={kind} value={kind}>{kind === 'rect' ? 'Rectangle' : kind === 'ellipse' ? 'Ellipse' : 'Line'}</option>)}</select></label>
          {toolBtn('Add signature', mode === 'sign', () => setMode(mode === 'sign' ? 'select' : 'sign'), <PenLine size={15}/>, 'Add signature: click on the page to place your typed signature')}
          <input type="file" accept="image/*,.avif" hidden ref={imagePicker} onChange={onImageFile}/>
          {toolBtn('Add image', false, () => imagePicker.current.click(), <ImageIcon size={15}/>)}
          <button className="btn" onClick={rotatePage}><RotateCw size={15}/> Rotate page</button>
          <button className="btn" onClick={addPage}><Plus size={15}/> Add page</button>
          <button className="btn" disabled={count <= 1} onClick={deletePage}><Trash2 size={15}/> Delete page</button>
          <button className="icon boxed" aria-label="Zoom out" disabled={zoom <= pdfZooms[0]} onClick={() => setZoom(pdfZooms[Math.max(0, pdfZooms.indexOf(zoom) - 1)])}><ZoomOut size={16}/></button>
          <label className="pdf-number"><select aria-label="Zoom" value={zoom} onChange={e => setZoom(Number(e.target.value))}>{pdfZooms.map(v => <option key={v} value={v}>{v}%</option>)}</select></label>
          <button className="icon boxed" aria-label="Zoom in" disabled={zoom >= pdfZooms.at(-1)} onClick={() => setZoom(pdfZooms[Math.min(pdfZooms.length - 1, pdfZooms.indexOf(zoom) + 1)])}><ZoomIn size={16}/></button>
        </div>
        {mode !== 'select' && <p className="muted" role="status">{mode === 'text' ? 'Click on the page to add text.' : mode === 'sign' ? 'Click on the page to place your signature.' : mode === 'draw' ? 'Drag on the page to draw.' : 'Drag on the page to place the shape.'}</p>}
        <div className="pdf-editor-layout">
          <aside className="pdf-editor-side" aria-label="Pages and annotations">
            <div className="pdf-editor-tabs" role="tablist">
              {['Pages', 'Annotations', 'Text', 'Shapes', 'Images', 'Sign'].map(name =>
                <button key={name} type="button" role="tab" aria-selected={tab === name} className={tab === name ? 'current' : ''} onClick={() => setTab(name)}>{name}</button>)}
            </div>
            {tab === 'Pages' && <div className="pdf-page-grid pdf-editor-thumbs">
              {pages.map((p, i) => <button key={i} type="button" className={'pdf-thumb' + (i === pageIdx ? ' current' : '')} onClick={() => setPageIdx(i)}>
                {p.orig != null
                  ? <PageCanvas doc={state.doc} number={p.orig + 1} factor={0.16} rotation={p.rotation}/>
                  : <span className="pdf-blank-thumb" style={{ width: 96, height: 96 * (p.height / p.width) }}>Blank page</span>}
                <strong>Page {i + 1}{p.rotation ? ` · ${p.rotation}°` : ''}</strong>
              </button>)}
            </div>}
            {tab === 'Annotations' && <div className="stack">
              {annotations.length === 0 && <p className="muted">No annotations yet</p>}
              {annotations.map(a => <div key={a.id} className="pdf-annot-row">
                <button type="button" className={selectedId === a.id ? 'current' : ''} onClick={() => { setSelectedId(a.id); setPageIdx(a.page); }}>Page {a.page + 1} · {annLabel(a)}</button>
                <button type="button" className="icon bare" aria-label="Delete annotation" onClick={() => deleteAnnotation(a.id)}><Trash2 size={14}/></button>
              </div>)}
            </div>}
            {tab === 'Text' && <div className="stack">
              {selected && (selected.kind === 'text' || selected.kind === 'sign')
                ? <>
                  <label className="field"><span>{selected.kind === 'sign' ? 'Signature text' : 'Text'}</span>
                    <textarea rows={3} value={selected.text} onFocus={checkpoint} onChange={e => updateSelected({ text: e.target.value })}/></label>
                  <label className="field"><span>Size</span><input type="number" min="4" max="240" value={selected.size} onFocus={checkpoint} onChange={e => updateSelected({ size: Number(e.target.value) || 14 })}/></label>
                  <label className="field"><span>Color</span><input type="color" value={selected.color} onFocus={checkpoint} onChange={e => updateSelected({ color: e.target.value })}/></label>
                  <button className="btn" onClick={() => deleteAnnotation(selected.id)}><Trash2 size={15}/> Delete</button>
                </>
                : <><p className="muted">Select a text annotation on the page, or add one.</p>
                  <button className="btn" onClick={() => setMode('text')}><Type size={15}/> Add text</button></>}
            </div>}
            {tab === 'Shapes' && <div className="stack">
              <p className="muted">Choose a shape, then drag on the page to place it.</p>
              <div className="pdf-controls">
                <button className="btn" onClick={() => { setShapeKind('rect'); setMode('rect'); }}><Square size={15}/> Rectangle</button>
                <button className="btn" onClick={() => { setShapeKind('ellipse'); setMode('ellipse'); }}><Circle size={15}/> Ellipse</button>
                <button className="btn" onClick={() => { setShapeKind('line'); setMode('line'); }}><PenLine size={15}/> Line</button>
                <button className="btn" onClick={() => setMode('highlight')}><Highlighter size={15}/> Highlight</button>
              </div>
              <label className="field"><span>Color</span><input type="color" value={textColor} onChange={e => setTextColor(e.target.value)}/></label>
            </div>}
            {tab === 'Images' && <div className="stack">
              <button className="btn" onClick={() => imagePicker.current.click()}><ImageIcon size={15}/> Add image</button>
              {annotations.filter(a => a.kind === 'image').map(a => <div key={a.id} className="pdf-annot-row">
                <button type="button" onClick={() => { setSelectedId(a.id); setPageIdx(a.page); }}>{annLabel(a)}</button>
                <button type="button" className="icon bare" aria-label="Delete image" onClick={() => deleteAnnotation(a.id)}><Trash2 size={14}/></button>
              </div>)}
            </div>}
            {tab === 'Sign' && <div className="stack">
              <label className="field"><span>Your signature</span>
                <input type="text" placeholder="Type your signature" value={signText} onChange={e => setSignText(e.target.value)}/></label>
              <button className="btn" onClick={() => setMode('sign')}><PenLine size={15}/> Add signature</button>
              <p className="muted">Click on the page to place it. Drag it in Select mode to move it.</p>
            </div>}
          </aside>
          <div className="pdf-stage" aria-label={`PDF page ${page} of ${count}`}>
            <div ref={stageRef} className="pdf-editor-page" style={{ width: vp.width, height: vp.height }}
              onPointerDown={onStagePointerDown} onPointerMove={onStagePointerMove} onPointerUp={onStagePointerUp}>
              {entry.orig != null
                ? <PageCanvas doc={state.doc} number={entry.orig + 1} factor={factor} rotation={entry.rotation}/>
                : <div className="pdf-blank-page" style={{ width: vp.width, height: vp.height }} />}
              <svg className="pdf-annot-svg" width={vp.width} height={vp.height} aria-hidden="true">
                {pageAnns.filter(a => a.kind === 'line').map(a => {
                  const [x1, y1] = vp.toDisplay(a.x, a.y);
                  const [x2, y2] = vp.toDisplay(a.x + a.w, a.y + a.h);
                  return <line key={a.id} x1={x1} y1={y1} x2={x2} y2={y2} stroke={a.color} strokeWidth="2"/>;
                })}
                {pageAnns.filter(a => a.kind === 'draw').map(a =>
                  <polyline key={a.id} points={a.points.map(([x, y]) => vp.toDisplay(x, y).join(',')).join(' ')} fill="none" stroke={a.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>)}
                {draft?.kind === 'draw' && <polyline points={draft.points.map(([x, y]) => vp.toDisplay(x, y).join(',')).join(' ')} fill="none" stroke={textColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>}
                {draft?.kind === 'box' && (() => {
                  const r = rectOf({ x: Math.min(draft.start[0], draft.current[0]), y: Math.min(draft.start[1], draft.current[1]), w: Math.abs(draft.current[0] - draft.start[0]), h: Math.abs(draft.current[1] - draft.start[1]) });
                  return <rect x={r.left} y={r.top} width={r.width} height={r.height} fill={draft.shape === 'highlight' ? textColor : 'none'} fillOpacity="0.3" stroke={textColor} strokeWidth="2" rx={draft.shape === 'ellipse' ? r.width / 2 : 0}/>;
                })()}
              </svg>
              {pageAnns.filter(a => a.kind !== 'line' && a.kind !== 'draw').map(a => {
                if (a.kind === 'text' || a.kind === 'sign') {
                  const [dx, dy] = vp.toDisplay(a.x, a.y);
                  const fs = a.size * factor;
                  return <div key={a.id} className={'pdf-annot pdf-annot-text' + (selectedId === a.id ? ' selected' : '')}
                    style={{ left: dx, top: dy - fs, fontSize: fs, color: a.color, width: Math.max(24, a.w * factor), fontFamily: a.kind === 'sign' ? "'Times New Roman', serif" : undefined, fontStyle: a.kind === 'sign' ? 'italic' : undefined, transform: `rotate(${vp.rotation}deg)`, transformOrigin: 'left bottom' }}
                    onPointerDown={e => onAnnotPointerDown(e, a)}>{a.text}</div>;
                }
                const r = rectOf(a);
                if (a.kind === 'image') {
                  return <img key={a.id} src={a.src} alt={a.name || 'Placed image'} className={'pdf-annot' + (selectedId === a.id ? ' selected' : '')}
                    style={{ left: r.left, top: r.top, width: r.width, height: r.height, transform: `rotate(${vp.rotation}deg)`, transformOrigin: 'center' }}
                    onPointerDown={e => onAnnotPointerDown(e, a)} draggable={false}/>;
                }
                return <div key={a.id} className={'pdf-annot' + (selectedId === a.id ? ' selected' : '')}
                  style={{ left: r.left, top: r.top, width: r.width, height: r.height, background: a.kind === 'highlight' ? a.color : 'transparent', opacity: a.kind === 'highlight' ? 0.35 : 1, border: a.kind === 'highlight' ? 'none' : `2px solid ${a.color}`, borderRadius: a.kind === 'ellipse' ? '50%' : 0 }}
                  onPointerDown={e => onAnnotPointerDown(e, a)} />;
              })}
            </div>
          </div>
        </div>
        <div className="pdf-controls">
          <button className="icon boxed" aria-label="Previous page" disabled={page <= 1} onClick={() => setPageIdx(page - 2)}><ArrowLeft size={17}/></button>
          <label className="pdf-number">Page <input type="number" min="1" max={count} value={page} onChange={e => { if (e.target.value) setPageIdx(Math.min(count, Math.max(1, Number(e.target.value))) - 1); }}/><span> / {count}</span></label>
          <button className="icon boxed" aria-label="Next page" disabled={page >= count} onClick={() => setPageIdx(page)}><ArrowRight size={17}/></button>
          <span className="muted">Your file never leaves this device — everything runs locally in your browser.</span>
        </div>
      </>}
    </div>
  </section>;
}

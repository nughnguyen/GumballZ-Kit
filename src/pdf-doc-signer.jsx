import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Eraser,
  FileSignature,
  PenTool,
  Plus,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { choiceInput, numberInput, textInput, useWorkspaceWebMcp } from './webmcp.js';

const ZOOMS = [75, 100, 125, 150, 200];
const PEN_COLORS = [
  { label: 'Ink Black', value: '#0f172a' },
  { label: 'Royal Blue', value: '#1d4ed8' },
  { label: 'Crimson', value: '#991b1b' },
];
const TYPE_STYLES = [
  { label: 'Cursive Script', font: 'italic 46px Georgia, "Times New Roman", serif' },
  { label: 'Classic Serif', font: '600 42px Georgia, serif' },
  { label: 'Clean Sans', font: '600 40px Inter, system-ui, sans-serif' },
];

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function trimTransparentCanvas(source) {
  const ctx = source.getContext('2d');
  const { width, height } = source;
  const { data } = ctx.getImageData(0, 0, width, height);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const pad = 8;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);
  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  out.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return out.toDataURL('image/png');
}

function renderTypedSignatureDataUrl(text, styleIndex, color) {
  const clean = (text || '').trim();
  if (!clean) return null;
  const style = TYPE_STYLES[styleIndex] || TYPE_STYLES[0];
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = style.font;
  const tw = Math.ceil(measure.measureText(clean).width);
  const c = document.createElement('canvas');
  c.width = Math.max(120, tw + 36);
  c.height = 84;
  const ctx = c.getContext('2d');
  ctx.font = style.font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, 18, 44);
  return trimTransparentCanvas(c) || c.toDataURL('image/png');
}

async function cleanUploadedSignature(file, removeWhite) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not decode signature image.'));
      img.src = url;
    });
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, c.width, c.height);
    if (removeWhite) {
      const imgData = ctx.getImageData(0, 0, c.width, c.height);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum > 230) d[i + 3] = 0;
        else if (lum > 185) d[i + 3] = Math.round(((230 - lum) / 45) * d[i + 3]);
      }
      ctx.putImageData(imgData, 0, 0);
    }
    return trimTransparentCanvas(c) || c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PdfDocSigner({ tool, incoming, remember }) {
  const [file, setFile] = useState(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [pageSize, setPageSize] = useState({ width: 0, height: 0 });

  // Signature creator state
  const [sigTab, setSigTab] = useState('draw');
  const [penColor, setPenColor] = useState('#0f172a');
  const [typedText, setTypedText] = useState('');
  const [typeStyle, setTypeStyle] = useState(0);
  const [removeWhite, setRemoveWhite] = useState(true);
  const [savedSigUrl, setSavedSigUrl] = useState('');

  // Placed fields across all pages
  const [fields, setFields] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [busyExport, setBusyExport] = useState(false);
  const [exportInfo, setExportInfo] = useState('');
  const [lastExportUrl, setLastExportUrl] = useState('');
  const [lastExportName, setLastExportName] = useState('');

  const filePicker = useRef(null);
  const sigUploadPicker = useRef(null);
  const pdfCanvasRef = useRef(null);
  const overlayRef = useRef(null);
  const drawCanvasRef = useRef(null);
  const drawingRef = useRef(false);
  const dragRef = useRef(null);
  const nextId = useRef(1);

  useEffect(() => {
    if (incoming?.length) {
      setFile(incoming[0]);
      setFields([]);
      setSelectedId(null);
      setExportInfo('');
    }
  }, [incoming]);

  useEffect(() => {
    return () => {
      if (lastExportUrl) URL.revokeObjectURL(lastExportUrl);
    };
  }, [lastExportUrl]);

  // Load PDF document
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
    return () => {
      active = false;
      task?.destroy?.().catch(() => {});
    };
  }, [file]);

  // Render active PDF page
  useEffect(() => {
    if (!pdfDoc || !pdfCanvasRef.current) return;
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
        if (!active || !pdfCanvasRef.current) return;
        pdfCanvasRef.current.width = surface.width;
        pdfCanvasRef.current.height = surface.height;
        pdfCanvasRef.current.getContext('2d').drawImage(surface, 0, 0);
        setPageSize({ width: surface.width, height: surface.height });
      } catch {
        // Ignore cancelled renders on rapid zoom/page switch.
      }
    })();
    return () => {
      active = false;
      renderTask?.cancel?.();
    };
  }, [pdfDoc, pageNum, zoom]);

  // Drawing pad pointer handlers
  function getPadCoords(e) {
    const c = drawCanvasRef.current;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  }
  function startPadStroke(e) {
    const c = drawCanvasRef.current;
    if (!c) return;
    c.setPointerCapture?.(e.pointerId);
    drawingRef.current = true;
    const ctx = c.getContext('2d');
    const pt = getPadCoords(e);
    ctx.strokeStyle = penColor;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  }
  function movePadStroke(e) {
    if (!drawingRef.current || !drawCanvasRef.current) return;
    const ctx = drawCanvasRef.current.getContext('2d');
    const pt = getPadCoords(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  }
  function endPadStroke() {
    if (!drawingRef.current || !drawCanvasRef.current) return;
    drawingRef.current = false;
    const trimmed = trimTransparentCanvas(drawCanvasRef.current);
    if (trimmed) setSavedSigUrl(trimmed);
  }
  function clearPad() {
    const c = drawCanvasRef.current;
    if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
    setSavedSigUrl('');
  }

  function addField(kind, overrides = {}) {
    if (!pdfDoc) {
      setError('Open a local PDF first.');
      return null;
    }
    setError('');
    let dataUrl = overrides.dataUrl || null;
    let text = overrides.text ?? '';
    let w = overrides.w ?? 0.24;
    let h = overrides.h ?? 0.08;

    if (kind === 'signature') {
      if (!dataUrl) {
        if (sigTab === 'type') {
          dataUrl = renderTypedSignatureDataUrl(typedText || 'Signature', typeStyle, penColor);
        } else {
          dataUrl = savedSigUrl || (drawCanvasRef.current ? trimTransparentCanvas(drawCanvasRef.current) : null);
        }
      }
      if (!dataUrl) {
        setError('Draw, type, or upload a signature first.');
        return null;
      }
      w = overrides.w ?? 0.26;
      h = overrides.h ?? 0.085;
    } else if (kind === 'initials') {
      text = overrides.text || (typedText ? typedText.split(/\s+/).map((s) => s[0]).join('').toUpperCase().slice(0, 4) : 'AB');
      dataUrl = renderTypedSignatureDataUrl(text, typeStyle, penColor);
      w = overrides.w ?? 0.11;
      h = overrides.h ?? 0.06;
    } else if (kind === 'date') {
      text = overrides.text || new Date().toISOString().slice(0, 10);
      w = overrides.w ?? 0.16;
      h = overrides.h ?? 0.04;
    } else if (kind === 'checkmark') {
      text = '✓';
      w = overrides.w ?? 0.045;
      h = overrides.h ?? 0.045;
    } else {
      text = overrides.text || 'Text note';
      w = overrides.w ?? 0.22;
      h = overrides.h ?? 0.045;
    }

    const id = nextId.current++;
    const item = {
      id,
      kind,
      page: overrides.page ?? pageNum,
      x: overrides.x ?? 0.36,
      y: overrides.y ?? 0.72,
      w,
      h,
      text,
      dataUrl,
      color: overrides.color || penColor,
    };
    setFields((cur) => [...cur, item]);
    setSelectedId(id);
    return item;
  }

  function startFieldDrag(e, item, mode) {
    e.stopPropagation();
    setSelectedId(item.id);
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      id: item.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: item.x,
      origY: item.y,
      origW: item.w,
      origH: item.h,
      rectW: rect.width,
      rectH: rect.height,
    };
    const onMove = (ev) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (ev.clientX - d.startClientX) / d.rectW;
      const dy = (ev.clientY - d.startClientY) / d.rectH;
      setFields((cur) =>
        cur.map((f) => {
          if (f.id !== d.id) return f;
          if (d.mode === 'move') {
            return {
              ...f,
              x: Math.max(0, Math.min(1 - f.w, d.origX + dx)),
              y: Math.max(0, Math.min(1 - f.h, d.origY + dy)),
            };
          }
          return {
            ...f,
            w: Math.max(0.03, Math.min(1 - f.x, d.origW + dx)),
            h: Math.max(0.025, Math.min(1 - f.y, d.origH + dy)),
          };
        }),
      );
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  async function exportSignedPdf(triggerDownload = true, currentFields = fields) {
    if (!file || !pdfDoc) throw new Error('Open a local PDF first.');
    if (!currentFields.length) throw new Error('Place at least one signature, date, text, or checkmark field on the PDF.');
    setBusyExport(true);
    setError('');
    try {
      const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
      const doc = await PDFDocument.load(await file.arrayBuffer());
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      const pages = doc.getPages();
      const hexToRgb = (hexColor) => {
        const clean = (hexColor || '#0f172a').replace('#', '');
        const r = Number.parseInt(clean.slice(0, 2), 16) / 255 || 0;
        const g = Number.parseInt(clean.slice(2, 4), 16) / 255 || 0;
        const b = Number.parseInt(clean.slice(4, 6), 16) / 255 || 0;
        return rgb(r, g, b);
      };

      for (const item of currentFields) {
        const target = pages[item.page - 1];
        if (!target) continue;
        const { width: pw, height: ph } = target.getSize();
        const x = item.x * pw;
        const w = item.w * pw;
        const h = item.h * ph;
        const y = ph - (item.y + item.h) * ph;

        if (item.dataUrl) {
          const pngBytes = await fetch(item.dataUrl).then((r) => r.arrayBuffer());
          const img = await doc.embedPng(pngBytes);
          const scale = Math.min(w / img.width, h / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          target.drawImage(img, {
            x: x + (w - drawW) / 2,
            y: y + (h - drawH) / 2,
            width: drawW,
            height: drawH,
          });
        } else {
          const label = item.kind === 'checkmark' ? 'X' : item.text || '';
          const fontSize = Math.max(8, Math.min(28, h * 0.65));
          target.drawText(label, {
            x: x + 2,
            y: y + (h - fontSize) / 2 + fontSize * 0.15,
            size: fontSize,
            font,
            color: hexToRgb(item.color),
          });
        }
      }

      const savedBytes = await doc.save();
      const blob = new Blob([savedBytes], { type: 'application/pdf' });
      const outName = file.name.replace(/\.pdf$/i, '') + '-signed.pdf';
      const url = URL.createObjectURL(blob);
      setLastExportUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setLastExportName(outName);
      setExportInfo(`Signed PDF ready: ${outName} (${currentFields.length} field${currentFields.length === 1 ? '' : 's'} placed · ${(blob.size / 1024).toFixed(1)} KB)`);
      if (triggerDownload) downloadBlob(outName, blob);
      return { name: outName, bytes: blob.size, fieldsPlaced: currentFields.length };
    } finally {
      setBusyExport(false);
    }
  }

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Workspace action', ['status', 'set_page', 'add_field', 'clear_fields', 'export']),
      page: numberInput('1-based page number', 1, 9999, true),
      kind: choiceInput('Field type when adding a field', ['signature', 'initials', 'date', 'text', 'checkmark']),
      text: textInput('Text or typed signature label', 200),
      x: numberInput('Horizontal position (0 to 0.95)', 0, 0.95, false),
      y: numberInput('Vertical position (0 to 0.95)', 0, 0.95, false),
    },
    { description: 'Place or inspect signature, initials, date, text, and checkmark fields on the local PDF in the Interactive Doc Signer.' },
    async (args) => {
      if (!pdfDoc) {
        return { status: 'needs_file', message: 'Choose a local PDF in the Interactive Doc Signer workspace first.' };
      }
      const action = args.action || 'status';
      if (action === 'status') {
        return { status: 'ok', file: file.name, page: pageNum, totalPages: pdfDoc.numPages, fieldsCount: fields.length };
      }
      if (action === 'set_page') {
        const target = Math.min(pdfDoc.numPages, Math.max(1, args.page || 1));
        setPageNum(target);
        return { status: 'ok', page: target, totalPages: pdfDoc.numPages };
      }
      if (action === 'clear_fields') {
        setFields([]);
        setSelectedId(null);
        return { status: 'ok', fieldsCount: 0 };
      }
      if (action === 'add_field') {
        const kind = args.kind || 'signature';
        const dataUrl =
          kind === 'signature'
            ? renderTypedSignatureDataUrl(args.text || typedText || 'Signed', typeStyle, penColor)
            : undefined;
        const placed = addField(kind, {
          page: Math.min(pdfDoc.numPages, Math.max(1, args.page || pageNum)),
          text: args.text,
          dataUrl,
          x: args.x ?? 0.36,
          y: args.y ?? 0.72,
        });
        if (!placed) return { status: 'error', message: 'Could not place field.' };
        return { status: 'ok', placed: { id: placed.id, kind: placed.kind, page: placed.page }, fieldsCount: fields.length + 1 };
      }
      if (action === 'export') {
        const info = await exportSignedPdf(false);
        return { status: 'ok', ...info, message: 'Signed PDF ready to download in the workspace.' };
      }
      return { status: 'error', message: 'Unknown action.' };
    },
  );

  const pageFields = fields.filter((f) => f.page === pageNum);
  const selectedField = fields.find((f) => f.id === selectedId) || null;

  return (
    <section className="shell pdf-workspace">
      <div className="tool-heading">
        <FileSignature size={33} />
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
                setFields([]);
                setSelectedId(null);
                setExportInfo('');
                remember([picked]);
              }}
            />
            <button type="button" className="btn accent" onClick={() => filePicker.current.click()}>
              <Upload size={15} /> Open PDF
            </button>
            <button
              type="button"
              className="btn"
              disabled={!pdfDoc || !fields.length || busyExport}
              onClick={() => void exportSignedPdf(true)}
            >
              <ArrowDownToLine size={15} /> {busyExport ? 'Signing…' : 'Export Signed PDF'}
            </button>
          </div>

          {file && (
            <p className="muted pdf-filename">
              {file.name}
              {pdfDoc ? ` · ${pdfDoc.numPages} pages · ${fields.length} field${fields.length === 1 ? '' : 's'} placed` : ''}
            </p>
          )}
          {error && <p role="alert" className="error">{error}</p>}
          {exportInfo && (
            <div className="panel" style={{ padding: 10 }}>
              <p style={{ margin: 0, fontSize: '.85rem' }}>{exportInfo}</p>
              {lastExportUrl && (
                <a className="btn" style={{ marginTop: 8, display: 'inline-flex' }} href={lastExportUrl} download={lastExportName}>
                  <ArrowDownToLine size={14} /> Download {lastExportName}
                </a>
              )}
            </div>
          )}

          <div className="stack" style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>
            <strong style={{ fontSize: '.9rem' }}>1. Create your signature</strong>
            <div className="pdf-controls">
              <button type="button" className={`btn${sigTab === 'draw' ? ' accent' : ''}`} onClick={() => setSigTab('draw')}>
                <PenTool size={14} /> Draw
              </button>
              <button type="button" className={`btn${sigTab === 'type' ? ' accent' : ''}`} onClick={() => setSigTab('type')}>
                <Type size={14} /> Type
              </button>
              <button type="button" className={`btn${sigTab === 'upload' ? ' accent' : ''}`} onClick={() => setSigTab('upload')}>
                <Upload size={14} /> Upload
              </button>
              <select aria-label="Ink color" value={penColor} onChange={(e) => setPenColor(e.target.value)}>
                {PEN_COLORS.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>

            {sigTab === 'draw' && (
              <div className="stack" style={{ gap: 6 }}>
                <canvas
                  ref={drawCanvasRef}
                  width={420}
                  height={130}
                  style={{
                    width: '100%',
                    height: 120,
                    background: '#ffffff',
                    border: '1px solid var(--rule)',
                    borderRadius: 6,
                    touchAction: 'none',
                    cursor: 'crosshair',
                  }}
                  onPointerDown={startPadStroke}
                  onPointerMove={movePadStroke}
                  onPointerUp={endPadStroke}
                  onPointerCancel={endPadStroke}
                />
                <div className="pdf-controls">
                  <button type="button" className="btn" onClick={clearPad}><Eraser size={14} /> Clear pad</button>
                </div>
              </div>
            )}

            {sigTab === 'type' && (
              <div className="stack" style={{ gap: 8 }}>
                <input
                  type="text"
                  placeholder="Type your full name"
                  value={typedText}
                  onChange={(e) => setTypedText(e.target.value)}
                />
                <div className="pdf-controls">
                  {TYPE_STYLES.map((st, idx) => (
                    <button
                      key={st.label}
                      type="button"
                      className={`btn${typeStyle === idx ? ' accent' : ''}`}
                      onClick={() => setTypeStyle(idx)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sigTab === 'upload' && (
              <div className="stack" style={{ gap: 8 }}>
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  ref={sigUploadPicker}
                  onChange={async (e) => {
                    const imgFile = e.target.files?.[0];
                    e.target.value = '';
                    if (!imgFile) return;
                    try {
                      setSavedSigUrl(await cleanUploadedSignature(imgFile, removeWhite));
                    } catch (err) {
                      setError(err.message);
                    }
                  }}
                />
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '.84rem' }}>
                  <input type="checkbox" checked={removeWhite} onChange={(e) => setRemoveWhite(e.target.checked)} />
                  Remove white paper background automatically
                </label>
                <button type="button" className="btn" onClick={() => sigUploadPicker.current.click()}>
                  <Upload size={14} /> Choose signature image
                </button>
                {savedSigUrl && (
                  <img
                    src={savedSigUrl}
                    alt="Uploaded signature preview"
                    style={{ maxHeight: 70, background: '#fff', padding: 6, borderRadius: 4, border: '1px solid var(--rule)', objectFit: 'contain' }}
                  />
                )}
              </div>
            )}
          </div>

          <div className="stack" style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>
            <strong style={{ fontSize: '.9rem' }}>2. Place fields on page {pageNum}</strong>
            <div className="pdf-controls">
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => addField('signature')}>
                <Plus size={14} /> Signature
              </button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => addField('initials')}>
                <Plus size={14} /> Initials
              </button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => addField('date')}>
                <Calendar size={14} /> Date
              </button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => addField('text')}>
                <Type size={14} /> Text
              </button>
              <button type="button" className="btn" disabled={!pdfDoc} onClick={() => addField('checkmark')}>
                <Check size={14} /> Checkmark
              </button>
            </div>
            {selectedField && (
              <div className="stack" style={{ background: 'var(--input)', padding: 10, borderRadius: 6, border: '1px solid var(--rule)', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '.82rem' }}>Selected: {selectedField.kind} (page {selectedField.page})</strong>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setFields((cur) => cur.filter((f) => f.id !== selectedField.id));
                      setSelectedId(null);
                    }}
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
                {!selectedField.dataUrl && selectedField.kind !== 'checkmark' && (
                  <input
                    type="text"
                    aria-label="Field text"
                    value={selectedField.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFields((cur) => cur.map((f) => (f.id === selectedField.id ? { ...f, text: val } : f)));
                    }}
                  />
                )}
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
            </div>
          )}

          {loading && <p role="status">Opening PDF…</p>}
          {!file && (
            <div className="empty">
              <FileSignature size={26} />
              <strong>Open a local PDF to sign</strong>
              <p>Draw, type, or upload a signature and drag fields directly onto any page. Nothing leaves your browser.</p>
            </div>
          )}

          {pdfDoc && (
            <div className="pdf-stage">
              <div
                ref={overlayRef}
                style={{
                  position: 'relative',
                  width: pageSize.width || 'auto',
                  height: pageSize.height || 'auto',
                  userSelect: 'none',
                }}
                onPointerDown={() => setSelectedId(null)}
              >
                <canvas ref={pdfCanvasRef} className="pdf-page-canvas" style={{ display: 'block' }} />
                {pageFields.map((item) => {
                  const isSel = item.id === selectedId;
                  return (
                    <div
                      key={item.id}
                      onPointerDown={(e) => startFieldDrag(e, item, 'move')}
                      style={{
                        position: 'absolute',
                        left: `${item.x * 100}%`,
                        top: `${item.y * 100}%`,
                        width: `${item.w * 100}%`,
                        height: `${item.h * 100}%`,
                        border: isSel ? '2px solid var(--accent, #6883ff)' : '1px dashed #475569',
                        background: isSel ? 'rgba(104, 131, 255, 0.12)' : 'rgba(255,255,255,0.45)',
                        cursor: 'move',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxSizing: 'border-box',
                        touchAction: 'none',
                      }}
                    >
                      {item.dataUrl ? (
                        <img src={item.dataUrl} alt={item.kind} draggable={false} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', pointerEvents: 'none' }} />
                      ) : (
                        <span style={{ color: item.color, fontWeight: 700, fontSize: Math.max(10, (pageSize.height || 600) * item.h * 0.6), pointerEvents: 'none', whiteSpace: 'nowrap' }}>
                          {item.text}
                        </span>
                      )}
                      {isSel && (
                        <div
                          onPointerDown={(e) => startFieldDrag(e, item, 'resize')}
                          title="Drag to resize"
                          style={{
                            position: 'absolute',
                            right: -5,
                            bottom: -5,
                            width: 12,
                            height: 12,
                            borderRadius: 3,
                            background: 'var(--accent, #6883ff)',
                            cursor: 'nwse-resize',
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

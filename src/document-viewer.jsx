import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Printer,
  Search,
  Upload,
} from 'lucide-react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { choiceInput, numberInput, textInput, textResult, useWorkspaceWebMcp } from './webmcp.js';

const ACCEPT = '.pdf,.docx,.xlsx,.pptx,.md,.markdown,.csv,.tsv,.txt,.html,.htm,.log,.json,.xml';

function downloadText(name, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function buildSandboxedDoc(cleanHtml) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"><style>
body{margin:20px;font:15px/1.6 system-ui,-apple-system,sans-serif;color:#111827;background:#ffffff;word-break:break-word;}
img{max-width:100%;height:auto;}table{border-collapse:collapse;width:100%;margin:12px 0;}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;}pre,code{font-family:ui-monospace,monospace;background:#f1f5f9;padding:2px 4px;border-radius:4px;}pre{padding:10px;overflow:auto;}
</style></head><body>${cleanHtml}</body></html>`;
}

async function parsePptxSlides(arrayBuffer) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(arrayBuffer);
  const slideFiles = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => Number(/\d+/.exec(a)[0]) - Number(/\d+/.exec(b)[0]));

  const parser = new DOMParser();
  const slides = [];
  for (const path of slideFiles) {
    const num = Number(/\d+/.exec(path)[0]);
    const xml = await zip.file(path).async('text');
    const doc = parser.parseFromString(xml, 'application/xml');
    const paragraphs = [...doc.getElementsByTagNameNS('*', 'p')]
      .map((p) => [...p.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join(''))
      .map((line) => line.trim())
      .filter(Boolean);

    let notes = '';
    const notesPath = `ppt/notesSlides/notesSlide${num}.xml`;
    if (zip.file(notesPath)) {
      const nXml = await zip.file(notesPath).async('text');
      const nDoc = parser.parseFromString(nXml, 'application/xml');
      notes = [...nDoc.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join(' ').trim();
    }
    slides.push({
      number: num,
      title: paragraphs[0] || `Slide ${num}`,
      lines: paragraphs,
      notes,
    });
  }
  return slides;
}

export function DocumentViewer({ tool, incoming, remember }) {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [docState, setDocState] = useState(null);
  const [search, setSearch] = useState('');

  // Sub-navigation state
  const [activeSheet, setActiveSheet] = useState(0);
  const [activeSlide, setActiveSlide] = useState(0);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfZoom, setPdfZoom] = useState(110);

  const filePicker = useRef(null);
  const pdfCanvasRef = useRef(null);
  const pdfTaskRef = useRef(null);

  useEffect(() => {
    if (incoming?.length) setFile(incoming[0]);
  }, [incoming]);

  useEffect(() => {
    let active = true;
    setError('');
    setDocState(null);
    setActiveSheet(0);
    setActiveSlide(0);
    setPdfPage(1);
    if (!file) return;

    setLoading(true);
    void (async () => {
      try {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        if (ext === 'pdf' || file.type === 'application/pdf') {
          const [pdfjs, bytes] = await Promise.all([import('pdfjs-dist'), file.arrayBuffer()]);
          if (!active) return;
          pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
          const task = pdfjs.getDocument({
            data: new Uint8Array(bytes),
            useSystemFonts: true,
            useWorkerFetch: false,
            useWasm: false,
          });
          pdfTaskRef.current = task;
          const pdf = await task.promise;
          if (!active) return;
          let extracted = '';
          const maxExtract = Math.min(pdf.numPages, 30);
          for (let i = 1; i <= maxExtract; i++) {
            const pg = await pdf.getPage(i);
            const tc = await pg.getTextContent();
            extracted += `\n--- Page ${i} ---\n` + tc.items.map((it) => it.str).join(' ');
          }
          setDocState({ kind: 'pdf', pdf, numPages: pdf.numPages, plainText: extracted.trim() });
        } else if (ext === 'docx') {
          const [mammoth, DOMPurify, buf] = await Promise.all([
            import('mammoth'),
            import('dompurify'),
            file.arrayBuffer(),
          ]);
          if (!active) return;
          const [htmlRes, rawRes] = await Promise.all([
            mammoth.convertToHtml({ arrayBuffer: buf }),
            mammoth.extractRawText({ arrayBuffer: buf }),
          ]);
          const clean = DOMPurify.default.sanitize(htmlRes.value);
          setDocState({
            kind: 'html',
            formatLabel: 'Word Document (DOCX)',
            srcDoc: buildSandboxedDoc(clean),
            plainText: rawRes.value.trim(),
            warnings: htmlRes.messages?.length || 0,
          });
        } else if (ext === 'xlsx') {
          const { default: readWorkbook } = await import('read-excel-file/browser');
          const sheets = await readWorkbook(file, { trim: false });
          if (!active) return;
          const normalized = sheets.map((s) => ({
            name: s.sheet,
            rows: s.data.map((row) =>
              row.map((cell) => (cell instanceof Date ? cell.toISOString().slice(0, 10) : cell == null ? '' : String(cell))),
            ),
          }));
          const plain = normalized
            .map((s) => `[${s.name}]\n` + s.rows.slice(0, 200).map((r) => r.join('\t')).join('\n'))
            .join('\n\n');
          setDocState({ kind: 'xlsx', formatLabel: 'Excel Workbook (XLSX)', sheets: normalized, plainText: plain });
        } else if (ext === 'pptx') {
          const slides = await parsePptxSlides(await file.arrayBuffer());
          if (!active) return;
          if (!slides.length) throw new Error('No slides found inside this PPTX file.');
          const plain = slides.map((s) => `Slide ${s.number}: ${s.lines.join('\n')}${s.notes ? `\nNotes: ${s.notes}` : ''}`).join('\n\n');
          setDocState({ kind: 'pptx', formatLabel: 'PowerPoint Presentation (PPTX)', slides, plainText: plain });
        } else if (ext === 'md' || ext === 'markdown') {
          const [{ marked }, DOMPurify, raw] = await Promise.all([
            import('marked'),
            import('dompurify'),
            file.text(),
          ]);
          if (!active) return;
          const clean = DOMPurify.default.sanitize(await marked.parse(raw));
          setDocState({ kind: 'html', formatLabel: 'Markdown Document', srcDoc: buildSandboxedDoc(clean), plainText: raw });
        } else if (ext === 'html' || ext === 'htm') {
          const [DOMPurify, raw] = await Promise.all([import('dompurify'), file.text()]);
          if (!active) return;
          const clean = DOMPurify.default.sanitize(raw);
          setDocState({ kind: 'html', formatLabel: 'HTML Document (Sandboxed)', srcDoc: buildSandboxedDoc(clean), plainText: raw });
        } else if (ext === 'csv' || ext === 'tsv') {
          const [{ default: Papa }, raw] = await Promise.all([import('papaparse'), file.text()]);
          if (!active) return;
          const parsed = Papa.parse(raw, { delimiter: ext === 'tsv' ? '\t' : undefined });
          setDocState({
            kind: 'xlsx',
            formatLabel: ext.toUpperCase() + ' Table',
            sheets: [{ name: file.name, rows: parsed.data.map((r) => r.map((c) => (c == null ? '' : String(c)))) }],
            plainText: raw,
          });
        } else {
          const raw = await file.text();
          if (!active) return;
          setDocState({ kind: 'text', formatLabel: 'Plain Text Document', plainText: raw });
        }
      } catch (err) {
        if (active) setError(err?.message || 'Could not open this document.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      pdfTaskRef.current?.destroy?.().catch(() => {});
      pdfTaskRef.current = null;
    };
  }, [file]);

  // Render active PDF page when kind === 'pdf'
  useEffect(() => {
    if (docState?.kind !== 'pdf' || !pdfCanvasRef.current) return;
    let active = true;
    let renderTask;
    void (async () => {
      try {
        const page = await docState.pdf.getPage(pdfPage);
        if (!active) return;
        const viewport = page.getViewport({ scale: pdfZoom / 100 });
        const surface = document.createElement('canvas');
        surface.width = Math.ceil(viewport.width);
        surface.height = Math.ceil(viewport.height);
        renderTask = page.render({ canvasContext: surface.getContext('2d'), viewport });
        await renderTask.promise;
        if (!active || !pdfCanvasRef.current) return;
        pdfCanvasRef.current.width = surface.width;
        pdfCanvasRef.current.height = surface.height;
        pdfCanvasRef.current.getContext('2d').drawImage(surface, 0, 0);
      } catch { /* ignore cancelled render */ }
    })();
    return () => { active = false; renderTask?.cancel?.(); };
  }, [docState, pdfPage, pdfZoom]);

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !docState?.plainText) return [];
    const lines = docState.plainText.split(/\r?\n/);
    const hits = [];
    for (let i = 0; i < lines.length && hits.length < 40; i++) {
      if (lines[i].toLowerCase().includes(q)) hits.push({ line: i + 1, text: lines[i].trim().slice(0, 180) });
    }
    return hits;
  }, [search, docState]);

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Viewer action', ['status', 'search', 'select_index', 'extract_text']),
      query: textInput('Search query for search action', 200),
      index: numberInput('1-based sheet, slide, or page index', 1, 9999, true),
    },
    { description: 'Inspect, search, or navigate the loaded DOCX, XLSX, PPTX, PDF, Markdown, CSV, or text file in the local Document Viewer.', readOnly: true },
    async (args) => {
      if (!docState) {
        return { status: 'needs_file', message: 'Open a local DOCX, XLSX, PPTX, PDF, Markdown, CSV, or text file in the Document Viewer first.' };
      }
      const action = args.action || 'status';
      if (action === 'status') {
        return {
          status: 'ok',
          file: file.name,
          kind: docState.kind,
          format: docState.formatLabel || 'PDF',
          ...(docState.kind === 'xlsx' ? { sheets: docState.sheets.map((s) => s.name), activeSheet: activeSheet + 1 } : {}),
          ...(docState.kind === 'pptx' ? { totalSlides: docState.slides.length, activeSlide: activeSlide + 1 } : {}),
          ...(docState.kind === 'pdf' ? { totalPages: docState.numPages, activePage: pdfPage } : {}),
        };
      }
      if (action === 'search') {
        const q = (args.query || '').trim();
        setSearch(q);
        if (!q) return { status: 'ok', matches: 0, text: '' };
        const hits = docState.plainText
          .split(/\r?\n/)
          .filter((l) => l.toLowerCase().includes(q.toLowerCase()))
          .slice(0, 20);
        return { status: 'ok', matches: hits.length, ...textResult(hits.join('\n')) };
      }
      if (action === 'select_index') {
        const idx = Math.max(1, args.index || 1);
        if (docState.kind === 'xlsx') setActiveSheet(Math.min(docState.sheets.length - 1, idx - 1));
        else if (docState.kind === 'pptx') setActiveSlide(Math.min(docState.slides.length - 1, idx - 1));
        else if (docState.kind === 'pdf') setPdfPage(Math.min(docState.numPages, idx));
        return { status: 'ok', selected: idx };
      }
      if (action === 'extract_text') {
        return { status: 'ok', ...textResult(docState.plainText || '') };
      }
      return { status: 'error', message: 'Unknown action.' };
    },
  );

  const currentSheet = docState?.kind === 'xlsx' ? docState.sheets[activeSheet] : null;
  const currentSlide = docState?.kind === 'pptx' ? docState.slides[activeSlide] : null;

  return (
    <section className="shell pdf-workspace">
      <div className="tool-heading">
        <BookOpen size={33} />
        <div>
          <h1>{tool.name}</h1>
          <p className="muted">{tool.description}</p>
        </div>
      </div>

      <div className="panel stack">
        <div className="pdf-controls">
          <input
            type="file"
            accept={ACCEPT}
            hidden
            ref={filePicker}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              if (!picked) return;
              setFile(picked);
              setSearch('');
              remember([picked]);
            }}
          />
          <button type="button" className="btn accent" onClick={() => filePicker.current.click()}>
            <Upload size={15} /> Open Document
          </button>
          {docState && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 200px', maxWidth: 320 }}>
                <Search size={14} />
                <input
                  type="search"
                  placeholder="Search inside document…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ flex: 1 }}
                />
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => downloadText(file.name.replace(/\.[^.]+$/, '') + '.txt', docState.plainText || '')}
              >
                <ArrowDownToLine size={14} /> Export Text
              </button>
              <button type="button" className="btn" onClick={() => window.print()}>
                <Printer size={14} /> Print
              </button>
            </>
          )}
        </div>

        {file && (
          <p className="muted pdf-filename">
            {file.name} · {(file.size / 1024).toFixed(1)} KB
            {docState?.formatLabel ? ` · ${docState.formatLabel}` : ''}
          </p>
        )}
        {loading && <p role="status">Reading document locally…</p>}
        {error && <p role="alert" className="error">{error}</p>}

        {!file && (
          <div className="empty">
            <BookOpen size={26} />
            <strong>Open any local document</strong>
            <p>Supports DOCX, XLSX, PPTX, PDF, Markdown, CSV, HTML, and plain text. Everything renders strictly inside your browser.</p>
          </div>
        )}

        {search.trim() && docState && (
          <div className="panel stack" style={{ padding: 10, maxHeight: 170, overflow: 'auto' }}>
            <strong style={{ fontSize: '.82rem' }}>Search matches ({searchMatches.length})</strong>
            {searchMatches.length ? (
              searchMatches.map((m, i) => (
                <div key={i} style={{ fontSize: '.8rem', fontFamily: 'var(--mono)' }}>
                  L{m.line}: {m.text}
                </div>
              ))
            ) : (
              <p className="muted" style={{ margin: 0, fontSize: '.8rem' }}>No matching text found.</p>
            )}
          </div>
        )}

        {docState?.kind === 'html' && (
          <iframe
            title="Sandboxed document preview"
            sandbox=""
            srcDoc={docState.srcDoc}
            style={{ width: '100%', minHeight: 540, border: '1px solid var(--rule)', borderRadius: 6, background: '#ffffff' }}
          />
        )}

        {docState?.kind === 'text' && (
          <pre style={{ margin: 0, padding: 14, background: 'var(--input)', border: '1px solid var(--rule)', borderRadius: 6, maxHeight: '68dvh', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: '.86rem' }}>
            {docState.plainText}
          </pre>
        )}

        {currentSheet && (
          <div className="stack">
            <div className="pdf-controls">
              {docState.sheets.map((s, idx) => (
                <button
                  key={s.name + idx}
                  type="button"
                  className={`btn${idx === activeSheet ? ' accent' : ''}`}
                  onClick={() => setActiveSheet(idx)}
                >
                  {s.name} ({s.rows.length})
                </button>
              ))}
            </div>
            <div style={{ overflow: 'auto', maxHeight: '64dvh', border: '1px solid var(--rule)', borderRadius: 6 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.82rem' }}>
                <tbody>
                  {currentSheet.rows
                    .filter((row) => !search.trim() || row.some((c) => c.toLowerCase().includes(search.trim().toLowerCase())))
                    .slice(0, 500)
                    .map((row, rIdx) => (
                      <tr key={rIdx} style={{ background: rIdx === 0 ? 'var(--input)' : 'transparent' }}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} style={{ border: '1px solid var(--rule)', padding: '6px 8px', fontWeight: rIdx === 0 ? 700 : 400, whiteSpace: 'nowrap' }}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {currentSlide && (
          <div className="stack">
            <div className="pdf-controls">
              <button type="button" className="btn" disabled={activeSlide <= 0} onClick={() => setActiveSlide((s) => Math.max(0, s - 1))}>
                <ArrowLeft size={14} /> Prev
              </button>
              <span style={{ fontSize: '.85rem' }}>Slide {currentSlide.number} / {docState.slides.length}</span>
              <button type="button" className="btn" disabled={activeSlide >= docState.slides.length - 1} onClick={() => setActiveSlide((s) => Math.min(docState.slides.length - 1, s + 1))}>
                Next <ArrowRight size={14} />
              </button>
            </div>
            <div className="panel stack" style={{ background: '#ffffff', color: '#0f172a', minHeight: 320, padding: 28 }}>
              <h2 style={{ margin: 0, color: '#0f172a' }}>{currentSlide.title}</h2>
              <ul style={{ margin: '8px 0 0', paddingLeft: 20, lineHeight: 1.7 }}>
                {currentSlide.lines.slice(1).map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </div>
            {currentSlide.notes && (
              <div className="panel" style={{ padding: 12 }}>
                <strong style={{ fontSize: '.82rem' }}>Speaker Notes</strong>
                <p style={{ margin: '6px 0 0', fontSize: '.84rem' }}>{currentSlide.notes}</p>
              </div>
            )}
          </div>
        )}

        {docState?.kind === 'pdf' && (
          <div className="stack">
            <div className="pdf-controls">
              <button type="button" className="btn" disabled={pdfPage <= 1} onClick={() => setPdfPage((p) => Math.max(1, p - 1))}>
                <ArrowLeft size={14} />
              </button>
              <span style={{ fontSize: '.84rem' }}>Page {pdfPage} / {docState.numPages}</span>
              <button type="button" className="btn" disabled={pdfPage >= docState.numPages} onClick={() => setPdfPage((p) => Math.min(docState.numPages, p + 1))}>
                <ArrowRight size={14} />
              </button>
              <select aria-label="Zoom" value={pdfZoom} onChange={(e) => setPdfZoom(Number(e.target.value))}>
                {[75, 100, 110, 125, 150, 200].map((z) => <option key={z} value={z}>{z}%</option>)}
              </select>
            </div>
            <div className="pdf-stage">
              <canvas ref={pdfCanvasRef} className="pdf-page-canvas" />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ArrowRight, FileText, Maximize, RotateCw, Search, Trash2, Upload } from 'lucide-react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { choiceInput, numberInput, textInput, useWebMcpReview, useWorkspaceWebMcp, WebMcpReview } from './webmcp.js';

const pdfZooms = [50, 75, 100, 125, 150, 200, 300];
const pdfRotations = [0, 90, 180, 270];
const needsPdf = { status: 'needs_file', message: 'Choose or unlock a PDF in the current workspace.' };

export function usePdf(incoming, remember) {
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState('');
  const [state, setState] = useState({});
  const picker = useRef(null);
  useEffect(() => {
    if (!incoming?.length) return;
    setFile(incoming[0]); setPassword(''); setSecret('');
  }, [incoming]);
  useEffect(() => {
    let active = true;
    let task;
    setState(file ? { loading: true } : {});
    if (file) void (async () => {
      try {
        const [pdfjs, bytes] = await Promise.all([import('pdfjs-dist'), file.arrayBuffer()]);
        if (!active) return;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        task = pdfjs.getDocument({ data: new Uint8Array(bytes), password: password || undefined, useSystemFonts: true, useWorkerFetch: false, useWasm: false, enableHWA: true });
        const doc = await task.promise;
        if (active) setState({ doc });
      } catch (e) {
        if (active) setState({ error: e.message, locked: e.name === 'PasswordException' });
      }
    })();
    return () => { active = false; if (task) task.destroy().catch(() => {}); };
  }, [file, password]);
  function choose(event) {
    const picked = event.target.files[0];
    event.target.value = '';
    if (!picked) return;
    setFile(picked); setPassword(''); setSecret(''); remember([picked]);
  }
  return {
    ...state, file, password,
    open: <><input type="file" accept=".pdf,application/pdf" hidden ref={picker} onChange={choose}/><button className="btn accent" onClick={() => picker.current.click()}><Upload size={15}/> Open PDF</button></>,
    prompt: state.locked && <form className="form-actions" onSubmit={event => {
      event.preventDefault(); setPassword(secret);
    }}><input type="password" aria-label="PDF password" placeholder="PDF password" value={secret} onChange={event => setSecret(event.target.value)} required/><button className="btn" type="submit">Unlock for this session</button></form>,
  };
}
function save(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function PageCanvas({ doc, number, factor, rotation = 0 }) {
  const visible = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    let render;
    setFailed(false);
    void (async () => {
      try {
        const page = await doc.getPage(number);
        if (!mounted) return;
        const viewport = page.getViewport({ scale: factor, rotation: (page.rotate + rotation) % 360 });
        const surface = document.createElement('canvas');
        surface.width = Math.ceil(viewport.width); surface.height = Math.ceil(viewport.height);
        if (surface.width > 14000 || surface.height > 14000 || surface.width * surface.height > 64000000) throw new Error('Try a lower zoom level for this page.');
        render = page.render({ canvas: surface, canvasContext: surface.getContext('2d'), viewport });
        await render.promise;
        if (!mounted) return;
        const canvas = visible.current;
        canvas.width = surface.width; canvas.height = surface.height;
        canvas.getContext('2d').drawImage(surface, 0, 0);
      } catch { if (mounted) setFailed(true); }
    })();
    return () => { mounted = false; render?.cancel(); };
  }, [doc, number, factor, rotation]);
  if (failed) return <p className="error">This page could not be rendered.</p>;
  return <canvas className="pdf-page-canvas" ref={visible} role="img" aria-label={'PDF page ' + number}/>;
}
function PDFShell({ tool, state, actions, children }) {
  return <section className="shell pdf-workspace">
    <div className="tool-heading"><FileText size={33}/><div><h1>{tool.name}</h1><p className="muted">{tool.description}</p></div></div>
    <div className="panel stack">
      <div className="pdf-controls">{state.open}{actions}</div>
      {state.file && <p className="muted pdf-filename">{state.file.name}{state.doc ? ` · ${state.doc.numPages} pages` : ''}</p>}
      {state.loading && <p role="status">Opening PDF…</p>}
      {state.error && <p role="alert" className="error">{state.error}</p>}
      {state.prompt}
      {!state.file && <div className="empty"><FileText size={24}/><strong>Choose or drop a PDF</strong></div>}
      {state.doc && children}
    </div>
  </section>;
}
export function PdfReader({ tool, incoming, remember }) {
  const state = usePdf(incoming, remember);
  const stage = useRef(null);
  const searchVersion = useRef(0);
  const review = useWebMcpReview();
  const [number, openPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [rotation, rotate] = useState(0);
  const [query, setSearch] = useState('');
  const [found, setMatches] = useState([]);
  const [status, setStatus] = useState('');
  const [findBusy, setFindBusy] = useState(false);
  useEffect(() => {
    searchVersion.current++; openPage(1); setMatches([]); setStatus(''); setFindBusy(false);
  }, [state.doc]);
  const count = state.doc?.numPages || 0;
  const page = Math.min(count || 1, Math.max(1, number));
  const next = delta => openPage(Math.min(count, Math.max(1, page + delta)));
  async function find(text, signal) {
    const needle = text.trim().toLocaleLowerCase();
    if (!needle) { setMatches([]); setStatus(''); return; }
    const version = ++searchVersion.current;
    setFindBusy(true); setStatus('Searching…'); setMatches([]);
    const matches = [];
    try {
      for (let i=1;i<=count;i++) {
        const pdfPage = await state.doc.getPage(i);
        const { items } = await pdfPage.getTextContent();
        if (searchVersion.current !== version || signal?.aborted) return { status: 'cancelled' };
        if (items.map(value => value.str ?? '').join(' ').toLocaleLowerCase().includes(needle)) matches.push(i);
      }
      setMatches(matches); setStatus(matches.length ? `Found on ${matches.length} page${matches.length === 1 ? '' : 's'}.` : 'No matches in selectable text.');
      if (matches.length) openPage(matches[0]);
      return { status: 'ok', message: 'Search results displayed in the workspace.' };
    } catch (error) {
      if (searchVersion.current === version && !signal?.aborted) setStatus(error.message);
      return { status: 'error', message: 'The PDF search failed. See the workspace for details.' };
    } finally {
      if (searchVersion.current === version) {
        setFindBusy(false);
        if (signal?.aborted) setStatus('Search cancelled.');
      }
    }
  }

  useWorkspaceWebMcp(tool, {
    page: numberInput('Page number, starting at 1.', 1),
    zoom: choiceInput('Zoom percentage.', pdfZooms),
    rotation: choiceInput('Clockwise rotation in degrees.', pdfRotations),
    search: textInput('Optional text to search for in the PDF, after the user runs the search.', 500),
  }, { description: 'Navigate a PDF already open in this workspace. Set the page, zoom, rotation or prepare a text search for the user.' }, (args, signal) => {
    if (!state.doc) return needsPdf;
    if (args.page > count) throw new Error('That page is outside the current document.');
    if (args.page != null) openPage(args.page);
    if (args.zoom != null) setZoom(args.zoom);
    if (args.rotation != null) rotate(args.rotation);
    if (args.search?.trim()) return review.begin(signal, () => setSearch(args.search));
    return { status: 'ok', message: 'PDF view updated in the workspace.' };
  });

  function submitSearch(event) {
    event.preventDefault();
    if (findBusy) return;
    const pending = review.take();
    if (!query.trim()) {
      setMatches([]); setStatus('');
      pending?.resolve({ status: 'cancelled' });
      return;
    }
    void find(query, pending?.signal).then(report => pending?.resolve(report));
  }

  return <PDFShell state={state} tool={tool} actions={state.doc && <>
    <button className="icon boxed" aria-label="Previous page" disabled={page === 1} onClick={() => next(-1)}><ArrowLeft size={17}/></button>
    <label className="pdf-number">Page <input type="number" min="1" max={count} value={page} onChange={event => { if (event.target.value) openPage(Number(event.target.value)); }}/><span> / {count}</span></label>
    <button className="icon boxed" aria-label="Next page" disabled={page === count} onClick={() => next(1)}><ArrowRight size={17}/></button>
    <label className="pdf-number">Zoom <select value={zoom} onChange={event => setZoom(Number(event.target.value))}>{pdfZooms.map(value => <option key={value} value={value}>{value}%</option>)}</select></label>
    <button className="icon boxed" aria-label="Rotate view" onClick={() => rotate((rotation + 90) % 360)}><RotateCw size={17}/></button>
    {document.fullscreenEnabled && <button className="icon boxed" aria-label="Present full screen" onClick={() => stage.current.requestFullscreen().then(() => stage.current?.focus()).catch(error => setStatus(error.message))}><Maximize size={17}/></button>}
  </>}>
    {review.pending && <WebMcpReview onCancel={() => review.finish({ status: 'cancelled' })}><p>Review the search term and select Search to continue.</p></WebMcpReview>}
    <form className="pdf-controls" onSubmit={submitSearch}><input type="search" aria-label="Search PDF text" placeholder="Search PDF text" value={query} onChange={event => setSearch(event.target.value)}/><button className="btn" disabled={findBusy}><Search size={15}/> Search</button>{found.map(match => <button type="button" className="btn" key={match} onClick={() => openPage(match)}>{match}</button>)}<span role="status">{status}</span></form>
    <div ref={stage} className="pdf-stage" aria-label="PDF preview. Use arrow keys to turn pages." tabIndex={0} onKeyDown={event => {
      if (['ArrowLeft','ArrowUp','ArrowRight','ArrowDown',' '].includes(event.key)) { event.preventDefault(); next(['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : 1); }
    }}><PageCanvas doc={state.doc} number={page} factor={zoom / 100} rotation={rotation}/></div>
  </PDFShell>;
}
const chunkSize = 24;
export function PdfOrganizer({ tool, incoming, remember }) {
  const state = usePdf(incoming, remember);
  const [tiles, setTiles] = useState([]);
  const [chunk, setChunk] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dragged = useRef(null);
  useEffect(() => {
    setTiles(Array.from({ length: state.doc?.numPages ?? 0 }, (_, index) => ({ index, rotation: 0 })));
    setError(''); setChunk(0); dragged.current = null;
  }, [state.doc]);
  useWorkspaceWebMcp(tool, {
    pages: { type: 'array', minItems: 1, maxItems: 10000, uniqueItems: true, items: numberInput('Original page number.', 1), description: 'Page numbers in the desired order. Omitted pages are left out of the draft.' },
    rotation: choiceInput('Optional clockwise rotation in degrees for the selected pages.', pdfRotations),
    reverse: { type: 'boolean', description: 'Reverse the prepared page order.' },
  }, { description: 'Prepare a PDF page order or rotation using the chosen PDF. The user can review and save the draft in the workspace.' }, args => {
    if (!state.doc) return needsPdf;
    if (busy) return { status: 'busy', message: 'A PDF is being saved in this workspace.' };
    if (args.pages?.some(page => page > state.doc.numPages)) throw new Error('A page is outside the current document.');
    const rotations = new Map(tiles.map(tile => [tile.index, tile.rotation]));
    const pages = args.pages?.map(page => page - 1) ?? tiles.map(tile => tile.index);
    if (args.reverse) pages.reverse();
    setTiles(pages.map(index => ({ index, rotation: args.rotation ?? rotations.get(index) ?? 0 })));
    setChunk(0); setError('');
    return { status: 'ok', message: 'PDF draft updated. Review the pages and select Save PDF to download it.' };
  });
  const maxChunk = Math.max(0, Math.ceil(tiles.length / chunkSize) - 1);
  const actualChunk = Math.min(chunk, maxChunk);
  function move(from, to) {
    setTiles(current => {
      if (from === to || from < 0 || to < 0 || from >= current.length || to >= current.length) return current;
      const next = [...current]; next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  }
  async function exportPdf() {
    setError(''); setBusy(true);
    try {
      const { PDFDocument, degrees } = await import('pdf-lib');
      const bytes = await state.file.arrayBuffer();
      let source;
      try {
        source = await PDFDocument.load(bytes, { updateMetadata: false });
      } catch (originalError) {
        try {
          const { pdf } = await import('./engines/pdf.js');
          const [unlocked] = await pdf['pdf-unlock'].run({ files: [state.file], password: state.password });
          source = await PDFDocument.load(await unlocked.blob.arrayBuffer(), { updateMetadata: false });
        } catch { throw originalError; }
      }
      const result = await PDFDocument.create();
      const pages = await result.copyPages(source, tiles.map(tile => tile.index));
      pages.forEach((page,i) => {
        if (tiles[i].rotation) page.setRotation(degrees((page.getRotation().angle + tiles[i].rotation) % 360));
        result.addPage(page);
      });
      save(state.file.name.replace(/\.pdf$/i, '') + '-organized.pdf', new Blob([await result.save()], { type: 'application/pdf' }));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <PDFShell state={state} tool={tool} actions={state.doc && <>
    <button className="btn" onClick={() => setTiles(current => [...current].reverse())}>Reverse order</button>
    <button className="btn accent" disabled={busy || !tiles.length} onClick={exportPdf}><ArrowDownToLine size={16}/> {busy ? 'Saving…' : 'Save PDF'}</button>
  </>}>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="pdf-page-grid">{tiles.slice(actualChunk * chunkSize, (actualChunk + 1) * chunkSize).map((tile, localIndex) => {
      const position = actualChunk * chunkSize + localIndex;
      return <article className="pdf-page-tile" key={tile.index} draggable onDragStart={event => {
        dragged.current = position; event.dataTransfer.setData('text/plain', String(position)); event.dataTransfer.effectAllowed = 'move';
      }} onDragEnd={() => { dragged.current = null; }} onDragOver={event => { if (dragged.current != null) event.preventDefault(); }} onDrop={event => {
        if (dragged.current == null) return;
        event.preventDefault(); event.stopPropagation(); move(dragged.current, position); dragged.current = null;
      }}>
        <PageCanvas doc={state.doc} number={tile.index + 1} factor={0.28} rotation={tile.rotation}/>
        <strong>Page {tile.index + 1}</strong>
        <div className="pdf-tile-actions">
          <button className="icon bare" aria-label={`Move page ${tile.index + 1} earlier`} disabled={position === 0} onClick={() => move(position, position - 1)}><ArrowLeft size={15}/></button>
          <button className="icon bare" aria-label={`Rotate page ${tile.index + 1}`} onClick={() => setTiles(current => current.map(item => item.index === tile.index ? { ...item, rotation: (item.rotation + 90) % 360 } : item))}><RotateCw size={15}/></button>
          <button className="icon bare" aria-label={`Remove page ${tile.index + 1}`} disabled={tiles.length <= 1} onClick={() => setTiles(current => current.filter(item => item.index !== tile.index))}><Trash2 size={15}/></button>
          <button className="icon bare" aria-label={`Move page ${tile.index + 1} later`} disabled={position === tiles.length - 1} onClick={() => move(position, position + 1)}><ArrowRight size={15}/></button>
        </div>
      </article>;
    })}</div>
    {maxChunk > 0 && <div className="pdf-controls"><button className="btn" disabled={actualChunk === 0} onClick={() => setChunk(actualChunk - 1)}>Previous group</button><span>Group {actualChunk + 1} / {maxChunk + 1}</span><button className="btn" disabled={actualChunk === maxChunk} onClick={() => setChunk(actualChunk + 1)}>Next group</button></div>}
  </PDFShell>;
}

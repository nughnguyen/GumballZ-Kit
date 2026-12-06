import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Copy, FileJson, Upload, WandSparkles } from 'lucide-react';
import { APP_NAME, APP_SLUG } from './brand.js';
import { bytes } from './engines/common.js';
import { choiceInput, textInput, textResult, useWorkspaceWebMcp } from './webmcp.js';

const sample = { project: APP_NAME, local: true, files: 3, tools: ['Images', 'PDF', 'Data'], items: [{ name: 'Picture', format: 'png' }, { name: 'Document', format: 'pdf' }] };
export function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortJson(value[key])]));
  return value;
}
export function inferSchema(value) {
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    const alternatives = [...new Map(value.map(item => { const schema = inferSchema(item); return [JSON.stringify(schema), schema]; })).values()];
    return { type: 'array', ...(alternatives.length ? { items: alternatives.length > 1 ? { anyOf: alternatives } : alternatives[0] } : {}) };
  }
  if (typeof value === 'object') {
    return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inferSchema(item)])), required: Object.keys(value) };
  }
  return { type: typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value };
}
function asRows(value) {
  if (Array.isArray(value)) return value.map(entry => entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : { value: entry });
  if (value && typeof value === 'object') return Object.entries(value).map(([key, entry]) => ({ key, value: entry }));
  return [{ value }];
}
const asCell = value => value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);

function parseJson(raw, jsonl) {
  if (!raw.trim()) throw new Error('Enter JSON.');
  if (!jsonl) return JSON.parse(raw);
  return raw.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line)]; }
    catch (error) { throw new Error(`Line ${index + 1}: ${error.message}`); }
  });
}

function formatJson(value, indentation, ordered, jsonl) {
  const document = ordered ? sortJson(value) : value;
  return jsonl ? document.map(item => JSON.stringify(item)).join('\n') : JSON.stringify(document, null, indentation);
}

const webMcpInputs = {
  json: textInput('JSON text to process.'),
  operation: choiceInput('Operation, defaults to format.', ['format', 'minify', 'validate', 'tree', 'table', 'schema', 'yaml', 'csv']),
  indentation: choiceInput('Indentation, defaults to two spaces.', ['2', '4', 'tab']),
  sort_keys: { type: 'boolean', description: 'Sort object keys alphabetically.' },
  json_lines: { type: 'boolean', description: 'Treat each nonempty line as an independent JSON value.' },
};
const webMcpOptions = {
  required: ['json'],
  description: 'Format, validate, explore, or convert the supplied JSON. Shows the result in the current editor.',
};

export function JsonStudio({ tool, incoming, remember, notify }) {
  const [raw, setRaw] = useState('');
  const [tab, setTab] = useState('Raw');
  const [indent, setIndent] = useState('2');
  const [ordered, setOrdered] = useState(false);
  const [jsonl, setJsonl] = useState(false);
  const [fileError, setFileError] = useState('');
  const [converted, setConverted] = useState('');
  const file = useRef(null);
  const editor = useRef(null);
  const gutter = useRef(null);
  const tabs = ['Raw', 'Tree', 'Table', 'Schema', 'YAML', 'CSV'];

  useEffect(() => {
    if (!incoming?.length) return;
    let active = true;
    incoming[0].text().then(value => {
      if (!active) return;
      setRaw(value.replace(/^\ufeff/, '')); setTab('Raw'); setJsonl(/\.(jsonl|ndjson)$/i.test(incoming[0].name)); setFileError('');
    }).catch(error => { if (active) setFileError(error.message); });
    return () => { active = false; };
  }, [incoming]);
  const parsed = useMemo(() => {
    if (!raw.trim()) return { empty: true };
    try {
      return { value: parseJson(raw, jsonl) };
    } catch (error) { return { error: error.message }; }
  }, [raw, jsonl]);
  const ready = !parsed.empty && !parsed.error;
  const rows = useMemo(() => ready ? asRows(parsed.value) : [], [ready, parsed]);
  const headers = useMemo(() => [...new Set(rows.flatMap(row => Object.keys(row)))], [rows]);
  const spaces = indent === 'tab' ? '\t' : Number(indent);
  const formatted = (minify = false) => formatJson(parsed.value, minify ? 0 : spaces, ordered, jsonl);
  useWorkspaceWebMcp(tool, webMcpInputs, webMcpOptions, async (args, signal) => {
    const { json, operation = 'format', indentation = '2', sort_keys = false, json_lines = false } = args;
    const source = json.replace(/^\ufeff/, '');
    const parsed = parseJson(source, json_lines);
    const value = sort_keys ? sortJson(parsed) : parsed;
    const display = { tree: 'Tree', table: 'Table', schema: 'Schema', yaml: 'YAML', csv: 'CSV' }[operation] || 'Raw';
    const spacing = indentation === 'tab' ? '\t' : Number(indentation);
    const raw = operation === 'format' || operation === 'minify'
      ? formatJson(value, operation === 'minify' ? 0 : spacing, false, json_lines)
      : source;
    let text = raw;
    if (operation === 'validate') text = 'Valid JSON.';
    if (operation === 'schema') text = JSON.stringify(inferSchema(value), null, 2);
    if (operation === 'yaml') text = (await import('yaml')).stringify(value);
    if (operation === 'csv') {
      const rows = asRows(value);
      const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
      const { default: Papa } = await import('papaparse');
      text = Papa.unparse({ fields: headers, data: rows.map(row => headers.map(key => asCell(row[key]))) });
    }
    if (signal.aborted) return { status: 'cancelled' };
    setRaw(display === 'Raw' ? raw : formatJson(value, spacing, false, json_lines));
    setTab(display); setIndent(indentation); setOrdered(sort_keys); setJsonl(json_lines); setFileError('');
    return { status: 'ok', view: display, ...textResult(text) };
  });

  useEffect(() => {
    let active = true;
    setConverted('');
    if (ready && tab === 'YAML') import('yaml').then(({ stringify }) => {
      if (active) setConverted(stringify(parsed.value));
    }).catch(error => { if (active) setFileError(error.message); });
    if (ready && tab === 'CSV') import('papaparse').then(({ default: Papa }) => {
      if (active) setConverted(Papa.unparse({ fields: headers, data: rows.map(row => headers.map(key => asCell(row[key]))) }));
    }).catch(error => { if (active) setFileError(error.message); });
    return () => { active = false; };
  }, [tab, ready, parsed, rows, headers]);
  const previewText = tab === 'YAML' || tab === 'CSV' ? converted : tab === 'Schema' ? JSON.stringify(inferSchema(parsed.value), null, 2) : raw;
  function download() {
    const ext = ({ YAML: 'yaml', CSV: 'csv' })[tab] || (tab === 'Raw' && jsonl ? 'jsonl' : 'json');
    const blob = new Blob([previewText], { type: ext === 'json' ? 'application/json' : 'text/plain' });
    const handle = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = handle; link.download = (tab === 'Schema' ? 'schema' : APP_SLUG + '-data') + '.' + ext;
    link.click(); setTimeout(() => URL.revokeObjectURL(handle), 30000);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(previewText); notify('Copied to clipboard.'); }
    catch { notify('Clipboard access is unavailable. Select the text to copy it.'); }
  }
  const lineCount = raw.split('\n').length;
  return <section className="json-studio" aria-label="JSON document editor">
    <div className="json-toolbar">
      <div className="json-tabs" aria-label="Document view">{tabs.map(name => <button key={name} type="button" className={tab === name ? 'active' : ''} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
      <div className="json-actions">
        <input ref={file} type="file" accept=".json,.jsonl,.ndjson,application/json,application/x-ndjson,text/plain" hidden onChange={async event => {
          const selected = event.target.files[0]; event.target.value = '';
          if (!selected) return;
          try { setRaw((await selected.text()).replace(/^\ufeff/, '')); setTab('Raw'); setJsonl(/\.(jsonl|ndjson)$/i.test(selected.name)); remember([selected]); setFileError(''); }
          catch (error) { setFileError(error.message); }
        }}/>
        <button className="quiet" onClick={() => file.current.click()}><Upload size={15}/> Open</button>
        <button className="quiet" onClick={() => { setTab('Raw'); setJsonl(false); setRaw(JSON.stringify(sample)); setFileError(''); }}><WandSparkles size={15}/> Sample</button>
        <button className="btn" disabled={!ready} onClick={copy}><Copy size={15}/> Copy</button>
        <button className="btn accent" disabled={!ready} onClick={download}><ArrowDownToLine size={15}/> Export</button>
      </div>
    </div>
    <div className="json-layout">
      <div className="json-body">
        {tab === 'Raw' ? <div className="json-editor"><div className="line-gutter" ref={gutter} aria-hidden="true">{Array.from({ length: Math.min(lineCount, 20000) }, (_, index) => <div key={index}>{index + 1}</div>)}</div>
          <textarea ref={editor} spellCheck={false} aria-label="JSON input" placeholder="Paste JSON here, drop a .json file, or choose Open" value={raw}
            onChange={event => { setRaw(event.target.value); setFileError(''); }} onScroll={event => { if (gutter.current) gutter.current.scrollTop = event.target.scrollTop; }}/></div>
          : !ready ? <div className="json-no-doc"><FileJson size={28}/><p>{parsed.error ? 'Fix the JSON to preview this view.' : 'Open or paste a JSON document.'}</p></div>
          : tab === 'Tree' ? <div className="json-tree"><Tree item={parsed.value} label="root" depth={0}/></div>
          : tab === 'Table' ? <div className="json-table"><table><thead><tr>{headers.map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{rows.slice(0, 1000).map((row, i) => <tr key={i}>{headers.map(key => <td key={key}>{asCell(row[key])}</td>)}</tr>)}</tbody></table>{rows.length > 1000 && <p>Showing the first 1,000 rows.</p>}</div>
          : <pre className="json-code">{previewText}</pre>}
      </div>
      <aside className="json-options">
        <section><h2 className="eyebrow">Document</h2>{ready ? <dl><dt>Size</dt><dd>{bytes(new Blob([raw]).size)}</dd><dt>Lines</dt><dd>{lineCount}</dd><dt>Root type</dt><dd>{Array.isArray(parsed.value) ? 'array' : parsed.value === null ? 'null' : typeof parsed.value}</dd></dl> : <p className="muted">{parsed.empty ? 'No document yet.' : 'Invalid JSON'}</p>}</section>
        <section className="stack">
          <h2 className="eyebrow">Formatting</h2>
          <div className="field"><span>Indentation</span><div className="segmented">{[['2','2 spaces'],['4','4 spaces'],['tab','Tab']].map(([value,label]) => <button key={value} aria-pressed={indent === value} onClick={() => setIndent(value)}>{label}</button>)}</div></div>
          <label className="check"><input type="checkbox" checked={ordered} onChange={event => setOrdered(event.target.checked)}/> Sort keys alphabetically</label>
          <label className="check"><input type="checkbox" checked={jsonl} onChange={event => setJsonl(event.target.checked)}/> JSON Lines (one value per line)</label>
          <div className="format-actions"><button className="btn" disabled={!ready} onClick={() => { setRaw(formatted()); setTab('Raw'); }}>Beautify</button><button className="btn" disabled={!ready} onClick={() => { setRaw(formatted(true)); setTab('Raw'); }}>Minify</button></div>
        </section>
      </aside>
    </div>
    <div className={'json-footer' + (parsed.error || fileError ? ' invalid' : '')} role="status"><span><i/> {fileError || (parsed.error ? 'Invalid JSON: ' + parsed.error : ready ? 'Valid JSON' : 'Paste, type or open JSON')}</span><span>Runs in this browser</span></div>
  </section>;
}
function Tree({ item, label, depth }) {
  if (item === null || typeof item !== 'object') return <div className="tree-leaf">{label}: <span>{JSON.stringify(item)}</span></div>;
  const entries = Object.entries(item);
  if (depth >= 25) return <div className="tree-leaf">{label}: {Array.isArray(item) ? 'array' : 'object'} ({entries.length})</div>;
  return <details open={depth < 2}><summary>{label}: {Array.isArray(item) ? 'array' : 'object'} ({entries.length})</summary>
    {entries.slice(0, 1000).map(([key, value]) => <Tree key={key} item={value} label={key} depth={depth + 1}/>)}
    {entries.length > 1000 && <div>Showing the first 1,000 entries.</div>}
  </details>;
}

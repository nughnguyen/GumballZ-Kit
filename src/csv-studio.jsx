import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, FileSpreadsheet, ScanSearch, Upload, WandSparkles } from 'lucide-react';
import Papa from 'papaparse';
import { data } from './engines/data.js';
import { choiceInput, textInput, useWorkspaceWebMcp } from './webmcp.js';
import { APP_NAME } from './brand.js';

const example = 'id,name,quantity\n1,Ada,12\n2,Lin,8\n3,Mo,21';
const delimiters = { Auto: '', Comma: ',', Tab: '\t', Semicolon: ';', Pipe: '|' };
function save(name, value, type) {
  const blob = value instanceof Blob ? value : new Blob([value], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function CsvStudio({ tool, incoming, remember }) {
  const [raw, setRaw] = useState('');
  const [view, setView] = useState('Table');
  const [delimiter, setDelimiter] = useState('Auto');
  const [query, setQuery] = useState('');
  const [sortKey, setSort] = useState(null);
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [label, setLabel] = useState('');
  const [numeric, setNumeric] = useState('');
  const [chart, setChart] = useState(null);
  const chartVersion = useRef(0);
  const file = useRef(null);

  function load(value) {
    setRaw(value.replace(/^\ufeff/, '')); setQuery(''); setSort(null); setPage(0);
    setChart(null); setError(''); setLabel(''); setNumeric(''); setView('Table');
    chartVersion.current++;
  }
  useEffect(() => {
    if (!incoming?.length) return;
    let active = true;
    incoming[0].text().then(value => { if (active) load(value); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [incoming]);
  useEffect(() => () => { if (chart?.url) URL.revokeObjectURL(chart.url); }, [chart]);
  const parsed = useMemo(() => Papa.parse(raw, { delimiter: delimiters[delimiter], skipEmptyLines: 'greedy' }), [raw, delimiter]);
  const columns = parsed.data[0] || [];
  const allRows = useMemo(() => parsed.data.slice(1), [parsed]);
  const visible = useMemo(() => {
    const term = query.toLowerCase();
    const rows = term ? allRows.filter(row => row.some(cell => cell.toLowerCase().includes(term))) : [...allRows];
    if (sortKey) rows.sort((a,b) => sortKey.direction * (a[sortKey.index] || '').localeCompare(b[sortKey.index] || '', undefined, { numeric: true }));
    return rows;
  }, [allRows, query, sortKey]);
  const issues = parsed.errors.filter(issue => issue.code !== 'UndetectableDelimiter');
  const active = Boolean(columns.length && !issues.length);
  const count = 40;
  const maxPage = Math.max(0, Math.ceil(visible.length / count) - 1);
  const currentPage = Math.min(page, maxPage);
  const viewed = visible.slice(currentPage * count, (currentPage + 1) * count);

  function exportRows(format) {
    if (format === 'CSV') {
      save('table.csv', Papa.unparse([columns, ...visible], { escapeFormulae: true }), 'text/csv');
      return;
    }
    const names = new Set();
    const unique = columns.map((header, i) => {
      const base = header || 'Column ' + (i + 1);
      let label = base, n = 2;
      while (names.has(label)) label = base + ' (' + n++ + ')';
      names.add(label);
      return label;
    });
    save('table.json', JSON.stringify(visible.map(row => Object.fromEntries(unique.map((key,i) => [key, row[i] ?? '']))), null, 2), 'application/json');
  }
  function cleanTable(columns, rows, delimiter) {
    const tidy = rows.map(row => row.map(cell => cell.trim())).filter(row => row.some(Boolean));
    const unique = [...new Map(tidy.map(row => [JSON.stringify(row), row])).values()];
    return Papa.unparse([columns.map(cell => cell.trim()), ...unique], { delimiter: delimiter || ',' });
  }
  async function plotTable(columns, rows, label, numeric, signal) {
    const version = ++chartVersion.current;
    try {
      const csv = Papa.unparse([columns, ...rows]);
      const result = await data['csv-chart'].run({ files: [], input: csv, label, value: numeric });
      if (chartVersion.current !== version || signal?.aborted) return { status: 'cancelled' };
      setChart({ blob: result[0].blob, url: URL.createObjectURL(result[0].blob) });
      return { status: 'ok', message: `Chart displayed in ${APP_NAME}.`, downloads: 1 };
    } catch (e) {
      if (chartVersion.current !== version || signal?.aborted) return { status: 'cancelled' };
      setError(e.message);
      return { status: 'error', message: 'Chart could not be generated. See the workspace for details.' };
    }
  }
  function clean() { load(cleanTable(columns, allRows, parsed.meta.delimiter)); }
  function plot() {
    setError('');
    void plotTable(columns, visible, label || columns[0], numeric || columns.at(-1));
  }

  useWorkspaceWebMcp(tool, {
    csv: textInput('Optional CSV or TSV text. Omit to use the table opened in the workspace.'),
    operation: choiceInput('View or operation, defaults to table.', ['table', 'source', 'profile', 'clean', 'chart']),
    delimiter: choiceInput('Input delimiter, defaults to Auto for new text.', Object.keys(delimiters)),
    filter: textInput('Optional case-insensitive row filter.', 200),
    label_column: textInput('Column containing chart labels.', 150),
    value_column: textInput('Numeric chart column.', 150),
  }, { description: `Display, profile, clean, or chart a CSV or TSV table in ${APP_NAME}. The current table remains in the workspace.` }, async (args, signal) => {
    const { csv, operation = 'table', delimiter: separator = csv == null ? delimiter : 'Auto', filter = '', label_column, value_column } = args;
    const source = csv ?? raw;
    if (!source.trim()) return { status: 'needs_input', message: 'Provide CSV text or open a table in the workspace.' };
    const table = Papa.parse(source.replace(/^\ufeff/, ''), { delimiter: delimiters[separator], skipEmptyLines: 'greedy' });
    const [names, ...rows] = table.data;
    const problem = table.errors.find(issue => issue.code !== 'UndetectableDelimiter');
    if (!names || problem) throw new Error(csv == null ? 'Fix the table source in the workspace.' : problem?.message ?? 'No table found.');
    const filtered = filter ? rows.filter(row => row.some(cell => cell.toLowerCase().includes(filter.toLowerCase()))) : rows;
    if (signal.aborted) return { status: 'cancelled' };
    if (operation === 'clean') {
      load(cleanTable(names, rows, table.meta.delimiter));
      setDelimiter(separator);
      return { status: 'ok', message: 'The cleaned table is open in the workspace.' };
    }
    if (csv != null) load(source);
    setDelimiter(separator); setQuery(filter); setPage(0); setView(operation[0].toUpperCase() + operation.slice(1));
    setError('');
    if (operation === 'chart') {
      const x = label_column || names[0], y = value_column || names.at(-1);
      setLabel(x); setNumeric(y);
      return plotTable(names, filtered, x, y, signal);
    }
    return { status: 'ok', rows: filtered.length, columns: names.length };
  });
  const metrics = useMemo(() => (parsed.data[0] || []).map((key,i) => {
    const values = allRows.map(row => row[i] ?? '').filter(value => value.trim());
    const nums = values.map(Number).filter(Number.isFinite);
    return { key, empty: allRows.length - values.length, unique: new Set(values).size, mean: nums.length && nums.length === values.length ? nums.reduce((a,b) => a+b, 0) / nums.length : null };
  }), [parsed, allRows]);

  return <section className="json-studio csv-studio" aria-label="CSV workspace">
    <div className="json-toolbar">
      <div className="json-tabs" aria-label="CSV view">{['Table','Source','Profile','Chart'].map(name =>
        <button key={name} type="button" className={view === name ? 'active' : ''} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}</div>
      <div className="json-actions">
        <input ref={file} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values,text/plain" hidden onChange={async event => {
          const selected = event.target.files[0]; event.target.value = '';
          if (!selected) return;
          try { setDelimiter('Auto'); load(await selected.text()); remember([selected]); }
          catch (e) { setError(e.message); }
        }}/>
        <button className="quiet" onClick={() => file.current.click()}><Upload size={15}/> Open</button>
        <button className="quiet" onClick={() => { setDelimiter('Auto'); load(example); }}><WandSparkles size={15}/> Sample</button>
        <button className="btn accent" disabled={!active} onClick={() => exportRows('CSV')}><ArrowDownToLine size={15}/> CSV</button>
        <button className="btn" disabled={!active} onClick={() => exportRows('JSON')}><ArrowDownToLine size={15}/> JSON</button>
      </div>
    </div>
    <div className="json-layout">
      <div className="json-body">
        {view === 'Source' ? <textarea aria-label="CSV source" className="csv-source" spellCheck={false} value={raw} onChange={event => {
          setRaw(event.target.value); setPage(0); setChart(null); chartVersion.current++;
        }} placeholder="Paste comma-separated or tab-separated data here."/> : !active ?
          <div className="json-no-doc"><FileSpreadsheet size={28}/><p>{issues.length ? 'Fix the source to display the table.' : 'Open a CSV or TSV file, or paste your data in Source.'}</p></div> :
          view === 'Table' ? <>
            <div className="json-table"><table><thead><tr>{columns.map((key,i) => <th key={i} scope="col" aria-sort={sortKey?.index === i ? sortKey.direction > 0 ? 'ascending' : 'descending' : 'none'}>
              <button className="quiet" onClick={() => { setPage(0); setSort({ index: i, direction: sortKey?.index === i ? -sortKey.direction : 1 }); }}>{key || 'Column ' + (i + 1)}{sortKey?.index === i ? sortKey.direction > 0 ? ' ↑' : ' ↓' : ''}</button>
            </th>)}</tr></thead><tbody>{viewed.map((row,i) => <tr key={i}>{columns.map((_,j) => <td key={j}>{row[j] ?? ''}</td>)}</tr>)}</tbody></table></div>
            <div className="csv-pagination"><button className="btn" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button><span>Page {currentPage + 1} of {maxPage + 1}</span><button className="btn" disabled={currentPage === maxPage} onClick={() => setPage(currentPage + 1)}>Next</button></div>
          </> : view === 'Profile' ? <div className="json-table"><table><thead><tr><th>Column</th><th>Missing</th><th>Distinct</th><th>Mean</th></tr></thead><tbody>
            {metrics.map((metric,i) => <tr key={i}><td>{metric.key || 'Column ' + (i + 1)}</td><td>{metric.empty}</td><td>{metric.unique}</td><td>{metric.mean === null ? '—' : metric.mean.toLocaleString()}</td></tr>)}
          </tbody></table></div> : <div className="csv-chart">
            <div className="form-actions"><label className="field"><span>Labels</span><select value={label || columns[0]} onChange={event => setLabel(event.target.value)}>{columns.map((name,i) => <option key={i}>{name}</option>)}</select></label>
              <label className="field"><span>Values</span><select value={numeric || columns.at(-1)} onChange={event => setNumeric(event.target.value)}>{columns.map((name,i) => <option key={i}>{name}</option>)}</select></label>
              <button className="btn accent" onClick={plot}>Draw chart</button></div>
            {chart && <div className="output"><img className="output-preview" src={chart.url} alt="Bar chart from CSV data"/><button className="btn" onClick={() => save('chart.png', chart.blob)}><ArrowDownToLine size={16}/> Download PNG</button></div>}
          </div>}
      </div>
      <aside className="json-options">
        <section className="stack"><h2 className="eyebrow">Document</h2><p>{allRows.length.toLocaleString()} rows · {columns.length.toLocaleString()} columns</p>
          <label className="field"><span>Delimiter</span><select value={delimiter} onChange={event => { setDelimiter(event.target.value); setSort(null); setLabel(''); setNumeric(''); setChart(null); }}>{Object.keys(delimiters).map(option => <option key={option}>{option}</option>)}</select></label>
          <label className="field"><span><ScanSearch size={14}/> Filter rows</span><input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}/></label>
        </section>
        <section className="stack"><h2 className="eyebrow">Clean table</h2><button className="btn" disabled={!active} onClick={clean}>Trim and remove duplicates</button></section>
      </aside>
    </div>
    <div className={'json-footer' + (error || issues.length ? ' invalid' : '')} role="status"><span><i/> {error || issues[0]?.message || (active ? visible.length.toLocaleString() + ' matching rows' : 'No document yet')}</span><span>Runs in this browser</span></div>
  </section>;
}

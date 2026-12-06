import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { addImageLayers, composeLayerDocument, createLayerDocument, exportLayerDocument, layerBlendModes, readLayerPsd, setLayerMask, validateLayerDocument } from './engines/image-layers.js';
import { saveDownload } from './main.jsx';
import { choiceInput, numberInput, textInput, useWorkspaceWebMcp } from './webmcp.js';
import './image-layer-workspace.css';

const rasterFiles = '.png,.jpg,.jpeg,.webp,.avif,.gif,.bmp,.heic,.heif,.tiff,.tif,.qoi,.jxl';
const psdFile = file => /\.psd$/i.test(file.name);
const historyLimit = 12;

function EditValue({ label, value, onSave, ...props }) {
  const [draft, setDraft] = useState(null);
  return <label className="field"><span>{label}</span>
    <input {...props} value={draft ?? value} onChange={event => setDraft(event.currentTarget.value)}
      onBlur={event => {
        const next = props.type === 'number' ? event.currentTarget.valueAsNumber : event.currentTarget.value;
        if (event.currentTarget.validity.valid && (typeof next !== 'number' || Number.isFinite(next)) && next !== value) onSave(next);
        setDraft(null);
      }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/>
  </label>;
}

function layerEdit(project, layer, changes, topPosition) {
  const layers = project.layers.slice();
  const index = layers.findIndex(item => item.id === layer.id);
  layers[index] = { ...layer, ...changes };
  if (topPosition != null) {
    if (topPosition < 1 || topPosition > layers.length) throw new Error('Choose a position within the layer stack.');
    layers.splice(layers.length - topPosition, 0, ...layers.splice(index, 1));
  }
  return { ...project, layers };
}

export function ImageLayerWorkspace({ tool, incoming, remember }) {
  const [history, setHistory] = useState({ past: [], current: null, future: [] });
  const [active, setActive] = useState('');
  const [download, setDownload] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useRef(false);
  const canvas = useRef(null);
  const pickImages = useRef(null);
  const pickPsd = useRef(null);
  const pickMask = useRef(null);
  const project = history.current;
  const layers = project ? [...project.layers].reverse() : [];
  const layer = layers.find(item => item.id === active) ?? layers[0];
  const selectedPosition = layer ? layers.indexOf(layer) + 1 : 0;

  function commit(next, reset = false) {
    validateLayerDocument(next);
    setDownload(null);
    setError('');
    setHistory(({ past, current }) => ({
      past: reset || !current ? [] : [...past, current].slice(-historyLimit),
      current: next,
      future: [],
    }));
  }

  function undo(redo = false) {
    if (job.current) return;
    setDownload(null);
    setError('');
    setHistory(state => {
      const { past, current, future } = state;
      if (redo) return future.length ? { past: [...past, current], current: future[0], future: future.slice(1) } : state;
      return past.length ? { past: past.slice(0, -1), current: past.at(-1), future: [current, ...future] } : state;
    });
  }

  async function run(task) {
    if (job.current) return { status: 'busy', message: 'A layer operation is already in progress.' };
    job.current = true;
    setBusy(true);
    setError('');
    try { return await task(); }
    catch (issue) {
      setError(issue.message);
      return { status: 'error', message: 'See the layer workspace for details.' };
    } finally {
      job.current = false;
      setBusy(false);
    }
  }

  function openFiles(selected, append = false) {
    if (!selected.length) return;
    void run(async () => {
      const psds = selected.filter(psdFile);
      if (psds.length && selected.length !== 1) throw new Error('Open one PSD at a time.');
      const next = psds.length
        ? await readLayerPsd(psds[0])
        : await (append && project ? addImageLayers(project, selected) : createLayerDocument(selected));
      commit(next, !append || Boolean(psds.length));
      setActive(next.layers.at(-1)?.id);
      remember(selected);
    });
  }
  function selectedFiles(event) {
    const selected = Array.from(event.currentTarget.files);
    event.currentTarget.value = '';
    return selected;
  }

  useEffect(() => {
    if (incoming.length) openFiles(incoming);
  }, [incoming]);

  useEffect(() => {
    if (!project || !canvas.current) return;
    try {
      const preview = composeLayerDocument(project);
      const view = canvas.current;
      view.width = preview.width;
      view.height = preview.height;
      view.getContext('2d').drawImage(preview, 0, 0);
    } catch (issue) {
      setError(issue.message);
    }
  }, [project]);

  async function exportImage(format, signal) {
    const result = await exportLayerDocument(project, format);
    if (signal?.aborted) return { status: 'cancelled' };
    setDownload(result);
    return { status: 'ok', message: 'The download is ready in the workspace.', downloads: 1, formats: [result.blob.type] };
  }

  function resize(width, height) {
    try { commit({ ...project, width, height }); }
    catch (issue) { setError(issue.message); }
  }

  useWorkspaceWebMcp(tool, {
    operation: choiceInput('Inspect, edit, resize, remove or export layers from the open workspace. Defaults to inspect.', ['inspect', 'edit', 'resize', 'remove', 'export']),
    layer: numberInput('Layer number counting from the front of the stack. Defaults to the selected layer.', 1, 64),
    position: numberInput('New position counting from the front of the stack.', 1, 64),
    name: textInput('New layer name.', 255),
    x: numberInput('Horizontal offset in pixels.', -1000000, 1000000),
    y: numberInput('Vertical offset in pixels.', -1000000, 1000000),
    visible: { type: 'boolean', description: 'Show or hide the layer.' },
    opacity: numberInput('Layer opacity in percent.', 0, 100, false),
    blend: choiceInput('Layer blend mode.', layerBlendModes),
    remove_mask: { type: 'boolean', description: 'Remove the existing bitmap mask during a layer edit.' },
    width: numberInput('New canvas width in pixels for resize.', 1, 8192),
    height: numberInput('New canvas height in pixels for resize.', 1, 8192),
    format: choiceInput('Export format. Defaults to PNG.', ['PNG', 'PSD']),
  }, { description: 'Inspect, edit or export layers in a local image workspace. Ask the user to open their PSD or add images using the file controls.' },
  async ({ operation = 'inspect', layer: number, position, format = 'PNG', width, height, remove_mask, ...changes }, signal) => {
    if (signal.aborted) return { status: 'cancelled' };
    if (job.current) return { status: 'busy', message: 'A layer operation is already in progress.' };
    if (!project) return { status: 'needs_input', message: 'Open a PSD or add images in the workspace.' };
    if (operation === 'inspect') return { status: 'ok', width: project.width, height: project.height,
      layers: layers.map(({ name, x, y, visible, opacity, blend, mask }, index) =>
        ({ number: index + 1, name, x, y, visible, opacity: Math.round(opacity * 100) / 100, blend, masked: Boolean(mask) })),
    };
    if (operation === 'export') return run(() => exportImage(format, signal));
    if (operation === 'resize') {
      commit({ ...project, width: width ?? project.width, height: height ?? project.height });
      return { status: 'ok', message: 'The canvas size was updated.' };
    }
    const target = number == null ? layer : layers[number - 1];
    if (!target) return { status: 'error', message: 'Choose a layer within the current stack.' };
    if (operation === 'remove') commit({ ...project, layers: project.layers.filter(item => item.id !== target.id) });
    else {
      commit(layerEdit(project, target, remove_mask ? { ...changes, mask: undefined } : changes, position));
      setActive(target.id);
    }
    return { status: 'ok', message: 'The layer stack was updated.' };
  });

  function update(changes, position) {
    try { commit(layerEdit(project, layer, changes, position)); }
    catch (issue) { setError(issue.message); }
  }

  return <section className="shell layer-workspace" aria-labelledby="layer-workspace-title">
    <header className="layer-workspace-header">
      <div><h1 id="layer-workspace-title">{tool.name}</h1><p className="muted">{tool.description}</p></div>
      {project && <span className="layer-size">{project.width} × {project.height} px</span>}
    </header>
    <div className="layer-toolbar">
      <input ref={pickPsd} type="file" accept=".psd,image/vnd.adobe.photoshop" aria-label="Select PSD" hidden onChange={event => openFiles(selectedFiles(event))}/>
      <input ref={pickImages} type="file" accept={rasterFiles} aria-label="Select layer images" multiple hidden onChange={event => openFiles(selectedFiles(event), Boolean(project))}/>
      <button className="btn accent" type="button" disabled={busy} onClick={() => pickImages.current.click()}><ImagePlus size={16}/> Add images</button>
      <button className="btn" type="button" disabled={busy} onClick={() => pickPsd.current.click()}>Open PSD</button>
      <div className="layer-history" aria-label="Edit history">
        <button className="icon bare" type="button" aria-label="Undo" disabled={busy || !history.past.length} onClick={() => undo()}><Undo2 size={17}/></button>
        <button className="icon bare" type="button" aria-label="Redo" disabled={busy || !history.future.length} onClick={() => undo(true)}><Redo2 size={17}/></button>
      </div>
      <div className="layer-export" aria-label="Export">
        {['PNG', 'PSD'].map(format => <button key={format} className="btn" type="button" disabled={busy || !project || (format === 'PSD' && !layers.length)} onClick={() => void run(() => exportImage(format))}>Export {format}</button>)}
      </div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="layer-layout">
      <div className="layer-stage">
        {project
          ? <canvas ref={canvas} aria-label="Layered image preview" role="img"/>
          : <p>Choose image files to start a layer stack, or open a raster PSD.</p>}
      </div>
      <aside className="layer-sidebar" aria-label="Layer controls">
        <h2>Layers {layers.length > 0 && <span>{layers.length}</span>}</h2>
        {layers.length > 0 && <ol className="layer-list">
          {layers.map(item => <li key={item.id}>
            <button type="button" className="layer-select" aria-pressed={item === layer} onClick={() => setActive(item.id)}>
              {item.visible ? <Eye size={16} aria-hidden="true"/> : <EyeOff size={16} aria-hidden="true"/>}
              <span>{item.name || 'Unnamed layer'}</span>
            </button>
          </li>)}
        </ol>}
        {layer && <fieldset className="layer-details" disabled={busy} key={layer.id}>
          <EditValue label="Layer name" value={layer.name} maxLength={255} onSave={name => update({ name })}/>
          <div className="layer-offsets">
            {['x', 'y'].map(axis => <EditValue key={axis} label={axis.toUpperCase() + ' (px)'} type="number" value={layer[axis]}
              min={-1000000} max={1000000} step="1" onSave={value => update({ [axis]: value })}/>)}
          </div>
          <EditValue label="Opacity (%)" type="number" value={Math.round(layer.opacity * 100) / 100} min="0" max="100" step="any" onSave={opacity => update({ opacity })}/>
          <label className="field"><span>Blend mode</span><select value={layer.blend} onChange={event => update({ blend: event.currentTarget.value })}>
            {layerBlendModes.map(mode => <option key={mode} value={mode}>{mode.replaceAll('-', ' ')}</option>)}
          </select></label>
          <label className="check"><input type="checkbox" checked={layer.visible} onChange={event => update({ visible: event.currentTarget.checked })}/> Visible</label>
          <div className="layer-row">
            <input ref={pickMask} type="file" accept={rasterFiles} aria-label="Select raster mask" hidden onChange={event => {
              const [file] = selectedFiles(event);
              if (file) void run(async () => { commit(layerEdit(project, layer, await setLayerMask(layer, file))); remember([file]); });
            }}/>
            <button className="btn" type="button" onClick={() => pickMask.current.click()}>{layer.mask ? 'Replace mask' : 'Add mask'}</button>
            {layer.mask && <button className="btn" type="button" onClick={() => update({ mask: undefined })}>Remove mask</button>}
          </div>
          <p className="muted layer-help">White reveals and black hides.</p>
          <div className="layer-row">
            <button className="icon bare" type="button" aria-label="Raise layer" disabled={selectedPosition <= 1} onClick={() => update({}, selectedPosition - 1)}><ArrowUp size={17}/></button>
            <button className="icon bare" type="button" aria-label="Lower layer" disabled={selectedPosition >= layers.length} onClick={() => update({}, selectedPosition + 1)}><ArrowDown size={17}/></button>
            <button className="icon bare" type="button" aria-label="Delete layer" onClick={() => commit({ ...project, layers: project.layers.filter(item => item.id !== layer.id) })}><Trash2 size={17}/></button>
          </div>
        </fieldset>}
        {project && <details className="layer-canvas-settings">
          <summary>Canvas size</summary>
          <fieldset className="layer-details layer-offsets" disabled={busy}>
            <EditValue label="Width (px)" type="number" value={project.width} min="1" max="8192" step="1" onSave={width => resize(width, project.height)}/>
            <EditValue label="Height (px)" type="number" value={project.height} min="1" max="8192" step="1" onSave={height => resize(project.width, height)}/>
          </fieldset>
        </details>}
      </aside>
    </div>
    {busy && <p className="muted" role="status">Processing in the browser…</p>}
    {download && <div className="layer-download" role="status"><button type="button" className="btn accent" onClick={() => saveDownload(download.name, download.blob)}>Download {download.name}</button></div>}
  </section>;
}

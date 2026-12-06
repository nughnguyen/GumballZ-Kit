import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, FolderOpen } from 'lucide-react';
import { Color, DirectionalLight, Group, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadModelPreview } from './engines/model-preview.js';
import { bytes } from './engines/common.js';
import { saveDownload } from './main.jsx';
import { choiceInput, useWorkspaceWebMcp } from './webmcp.js';
import './model-workspace.css';

const views = {
  Perspective: [1, .7, 1],
  Front: [0, 0, 1],
  Top: [0, 1, .0001],
  Right: [1, 0, 0],
};
const accept = '.glb,.obj,.stl,model/gltf-binary,model/obj,model/stl';
const compact = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });

function createViewport(canvas, model) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false });
  const viewport = canvas.parentElement;
  const scene = new Scene();
  scene.background = new Color('#20252c');
  scene.add(new HemisphereLight(0xfff9ef, 0x7d8fa8, 2.45));
  const sun = new DirectionalLight(0xfff4e3, 2.7);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const camera = new PerspectiveCamera(38, 1, .005, 60);
  const controls = new OrbitControls(camera, canvas);
  controls.minDistance = .45;
  controls.maxDistance = 25;
  controls.listenToKeyEvents(canvas);

  const { center, size } = model.stats.bounds;
  const normalization = 2 / (Math.hypot(...size) || 1);
  const display = new Group();
  display.scale.setScalar(normalization);
  display.position.set(...center).multiplyScalar(-normalization);
  display.add(model.object);
  scene.add(display);
  const materials = new Map();
  display.traverse(item => {
    if (!item.isMesh) return;
    for (const material of Array.isArray(item.material) ? item.material : [item.material]) {
      if (material && 'wireframe' in material) materials.set(material, material.wireframe);
    }
  });

  const render = () => renderer.render(scene, camera);
  function resize() {
    const { clientWidth, clientHeight } = viewport;
    if (!clientWidth || !clientHeight) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    render();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  controls.addEventListener('change', render);
  resize();
  function setView(view) {
    const vertical = camera.fov * Math.PI / 360;
    const spread = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
    const distance = Math.min(24, 1.18 / Math.sin(spread));
    controls.target.set(0, 0, 0);
    camera.position.copy(new Vector3(...views[view]).setLength(distance));
    controls.update();
    render();
  }
  function setShading(shading) {
    for (const [material, original] of materials) material.wireframe = shading === 'Wireframe' || original;
    render();
  }
  return {
    setView,
    setShading,
    snapshot() {
      render();
      return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      for (const [material, original] of materials) material.wireframe = original;
      display.remove(model.object);
      renderer.dispose();
    },
  };
}

export function ModelWorkspace({ tool, incoming, remember }) {
  const [model, setModel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('Perspective');
  const [shading, setShading] = useState('Solid');
  const [error, setError] = useState('');
  const [renderError, setRenderError] = useState('');
  const [download, setDownload] = useState(null);
  const task = useRef(null);
  const viewport = useRef(null);
  const canvas = useRef(null);
  const fileInput = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => () => task.current?.abort(), []);

  async function open(file) {
    if (!file) return;
    task.current?.abort();
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError('');
    try {
      const next = await loadModelPreview(file, { signal: controller.signal });
      if (controller.signal.aborted) {
        next.dispose();
        return;
      }
      setModel({ ...next, name: file.name });
      setView('Perspective');
      setShading('Solid');
      setDownload(null);
      remember([file]);
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => { if (incoming.length) void open(incoming[0]); }, [incoming]);
  useEffect(() => {
    if (!model) return;
    setRenderError('');
    setReady(false);
    try {
      viewport.current = createViewport(canvas.current, model);
      viewport.current.setView('Perspective');
      setReady(true);
    } catch {
      setRenderError('3D preview needs WebGL 2. Model details are available below.');
    }
    return () => {
      viewport.current?.dispose();
      viewport.current = null;
      model.dispose();
    };
  }, [model]);
  function changeView(next) {
    viewport.current?.setView(next);
    setView(next);
  }

  function changeShading(next) {
    viewport.current?.setShading(next);
    setShading(next);
  }

  async function snapshot(signal) {
    const current = viewport.current;
    if (!current) return { status: 'error', message: 'A WebGL 2 preview is needed to export an image.' };
    const blob = await current.snapshot();
    if (signal?.aborted || current !== viewport.current) return { status: 'cancelled' };
    if (!blob) return { status: 'error', message: 'The browser could not capture the 3D preview.' };
    setDownload({ blob, name: model.name.replace(/\.[^.]+$/, '') + '-preview.png' });
    return { status: 'ok', message: 'The PNG is ready to download in the workspace.', downloads: 1, formats: [blob.type] };
  }

  useWorkspaceWebMcp(tool, {
    operation: choiceInput('Inspect the opened model, change the view, or prepare a PNG preview.', ['inspect', 'view', 'export']),
    view: choiceInput('Camera position.', Object.keys(views)),
    shading: choiceInput('Surface display.', ['Solid', 'Wireframe']),
  }, { description: 'Inspect a local 3D model or set its camera view. Ask the user to open a GLB, OBJ, or STL file in the workspace first.' },
  async ({ operation = 'inspect', view: nextView, shading: nextShading }, signal) => {
    if (signal.aborted) return { status: 'cancelled' };
    if (busy) return { status: 'busy', message: 'The model is loading.' };
    if (!model) return { status: 'needs_input', message: 'Choose a local GLB, OBJ, or STL model in the workspace.' };
    if (operation === 'inspect') return { status: 'ok', ...model.stats, previewAvailable: ready };
    if (operation === 'export') return snapshot(signal);
    if (!viewport.current) return { status: 'error', message: 'This action needs a WebGL 2 preview.' };
    if (nextView != null) changeView(nextView);
    if (nextShading != null) changeShading(nextShading);
    return { status: 'ok', view: nextView ?? view, shading: nextShading ?? shading };
  });

  const stats = model?.stats;
  return <section className="shell model-workspace" aria-labelledby="model-title">
    <header><h1 id="model-title">{tool.name}</h1><p className="muted">{tool.description}</p></header>
    <div className="model-toolbar">
      <input ref={fileInput} type="file" accept={accept} aria-label="Select 3D model" hidden onChange={event => {
        const [file] = event.currentTarget.files;
        event.currentTarget.value = '';
        void open(file);
      }}/>
      <button className="btn accent" type="button" onClick={() => fileInput.current.click()}><FolderOpen size={16}/> Open model</button>
      <div className="model-views" aria-label="Camera view">
        {Object.keys(views).map(name => <button key={name} type="button" className="btn"
          disabled={!ready || busy} aria-pressed={name === view} onClick={() => changeView(name)}>{name}</button>)}
      </div>
      <label className="check"><input type="checkbox" disabled={!ready || busy} checked={shading === 'Wireframe'} onChange={event => changeShading(event.currentTarget.checked ? 'Wireframe' : 'Solid')}/> Wireframe</label>
      <button type="button" className="btn model-export" disabled={!ready || busy} onClick={async () => {
        const result = await snapshot();
        if (result.status === 'error') setError(result.message);
      }}><ArrowDownToLine size={16}/> Export PNG</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {busy && <p className="muted" role="status">Reading the local model…</p>}
    <div className="model-layout">
      <div className="model-viewport">
        {model && <canvas ref={canvas} hidden={Boolean(renderError)} tabIndex={0} role="img" aria-label="Interactive 3D model" aria-describedby={ready ? 'model-controls-help' : undefined}/>}
        {ready && <span className="model-controls-help" id="model-controls-help">Drag to orbit. Scroll or pinch to zoom.</span>}
        {(!model || renderError) && <p>{renderError || 'Open a GLB, OBJ, or STL file to inspect it.'}</p>}
      </div>
      {stats && <aside className="model-details" aria-label="Model details">
        <h2>{model.name}</h2>
        <dl>
          <div><dt>File</dt><dd>{stats.format} · {bytes(stats.fileBytes)}</dd></div>
          <div><dt>Meshes</dt><dd>{stats.meshCount.toLocaleString()}</dd></div>
          <div><dt>Vertices</dt><dd>{stats.vertexCount.toLocaleString()}</dd></div>
          <div><dt>Triangles</dt><dd>{stats.triangleCount.toLocaleString()}</dd></div>
          <div><dt>Size (X × Y × Z)</dt><dd>{stats.bounds.size.map(value => compact.format(value)).join(' × ')}{stats.units === 'meters' ? ' m' : ''}</dd></div>
        </dl>
        {!!stats.warnings?.length && <ul className="model-notes">{stats.warnings.map(note => <li key={note}>{note}</li>)}</ul>}
      </aside>}
    </div>
    {download && <div role="status"><button type="button" className="btn accent" onClick={() => saveDownload(download.name, download.blob)}>Download {download.name}</button></div>}
  </section>;
}

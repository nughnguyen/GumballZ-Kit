import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { inject } from '@vercel/analytics';
import {
  Archive, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, BriefcaseBusiness, Calculator, ChevronRight,
  Clipboard, Clock3, Code2, Database, File, FileText, House, Image, Menu, Moon, Palette, Plus,
  Search, Settings, Shield, Star, Sun, Tv, Type, X, MessageCircle, PanelLeftClose, FolderOpen,
  Coffee, Copy, Mail, PackageOpen, Layers3, Trash2, Lightbulb, ArrowUpRight,
} from 'lucide-react';
import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import './style.css';
import { allTools, byCategory, categories, quickActions, suggestions, toolsBySlug, toolUrl } from './catalog.js';
import { changelog } from './changelog.js';
import { bytes } from './engines/common.js';
import { loadEngine } from './engine-registry.js';
import { APP_NAME, APP_SLUG, APP_TAGLINE, SITE_URL, SOURCE_URL } from './brand.js';
import { engineRegistration, engineResult, textResult, useCatalogWebMcp, useWebMcpTool, WebMcpReview } from './webmcp.js';

const icons = { images: Image, pdf: FileText, data: Database, developer: Code2, text: Type, design: Palette, files: Archive, utilities: Calculator, business: BriefcaseBusiness, social: MessageCircle, security: Shield, media: Tv };
const labels = { '/': 'Dashboard', '/recent/': 'Recent files', '/favorites/': 'Favorites', '/privacy/': 'Privacy', '/settings/': 'Settings', '/donate/': 'Donate', '/about/': 'About this project' };
const preferred = ['screenshot-studio', 'pdf-studio', 'json-studio', 'regex-tester', 'diff-checker', 'qr-generator', 'uuid-generator', 'timestamp-converter'];
const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const normalizeRoute = path => path.replace(/\/?$/, '/');
const routePath = () => normalizeRoute(base && location.pathname.startsWith(base + '/') ? location.pathname.slice(base.length) : location.pathname === base ? '/' : location.pathname);
const storageKey = key => APP_SLUG + '-' + key;
// New installs store settings under `gumballz-<key>` (APP_SLUG). Keep the old
// prefixes readable so favorites/theme/recent data from Bean Yourself and
// JellyKit installs migrates instead of being lost. NOTE: do NOT add
// 'gumballz-' here — useStored() deletes every legacy key after migrating,
// which would wipe the just-saved GumballZ key.
const legacyPrefixes = ['bean-yourself-', 'jellykit-community-', 'jellykit-'];
function readStored(key, fallback) {
  for (const candidate of [storageKey(key), ...legacyPrefixes.map(prefix => prefix + key)]) {
    try {
      const value = JSON.parse(localStorage.getItem(candidate));
      if (value !== null) return value;
    } catch { /* Try the next saved value. */ }
  }
  return fallback;
}
function useStored(key, fallback) {
  const [value, set] = useState(() => readStored(key, fallback));
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(key), JSON.stringify(value));
      for (const prefix of legacyPrefixes) localStorage.removeItem(prefix + key);
    } catch { /* Storage is optional. */ }
  }, [key, value]);
  return [value, set];
}

function CategoryIcon({ name, className = '' }) {
  const Icon = icons[name] || File;
  return <span className={'category-icon ' + className} style={{ '--accent': categories[name]?.[2] }}><Icon /></span>;
}
function Hotkey({ code }) {
  return <span className="hotkey"><kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}</kbd><kbd>{code}</kbd></span>;
}
function Link({ to, nav, children, ...props }) {
  return <a href={base + to} {...props} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    nav(to);
    props.onClick?.(event);
  }}>{children}</a>;
}
const coffeeTimeKey = 'coffee-visible-time';
const coffeeTimeLimit = 60_000;
function readCoffeeTime() {
  const saved = readStored(coffeeTimeKey, 0);
  return Number.isFinite(saved) ? Math.min(coffeeTimeLimit, Math.max(0, saved)) : 0;
}
function CoffeeSupportLink({ nav }) {
  const [visible, setVisible] = useState(() => readCoffeeTime() >= coffeeTimeLimit);
  useEffect(() => {
    if (visible) return;
    const key = storageKey(coffeeTimeKey);
    let total = readCoffeeTime();
    let startedAt;
    let timer;

    function updateTimer(keepCounting) {
      clearTimeout(timer);
      const now = performance.now();
      const elapsed = startedAt === undefined ? 0 : now - startedAt;
      startedAt = undefined;
      total = Math.min(coffeeTimeLimit, Math.max(total, readCoffeeTime()) + elapsed);
      if (elapsed > 0) {
        try { localStorage.setItem(key, JSON.stringify(total)); } catch { /* Storage is optional. */ }
      }
      if (total >= coffeeTimeLimit) {
        setVisible(true);
      } else if (keepCounting) {
        startedAt = now;
        timer = setTimeout(syncTimer, Math.min(5_000, coffeeTimeLimit - total));
      }
    }

    const syncTimer = () => updateTimer(!document.hidden);
    const pauseTimer = () => updateTimer(false);
    function onStorage(event) {
      if (event.key === key && readCoffeeTime() >= coffeeTimeLimit) syncTimer();
    }

    document.addEventListener('visibilitychange', syncTimer);
    window.addEventListener('pagehide', pauseTimer);
    window.addEventListener('pageshow', syncTimer);
    window.addEventListener('storage', onStorage);
    syncTimer();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncTimer);
      window.removeEventListener('pagehide', pauseTimer);
      window.removeEventListener('pageshow', syncTimer);
      window.removeEventListener('storage', onStorage);
    };
  }, [visible]);

  return visible && <Link nav={nav} to="/donate/" className="btn coffee-support-link" aria-label="Ủng hộ GumballZ" title="Ủng hộ GumballZ">
    <Coffee size={16} aria-hidden="true"/><span>Ủng hộ GumballZ</span>
  </Link>;
}

function App() {
  const [path, setPath] = useState(routePath);
  const [favorites, setFavorites] = useStored('favorites', []);
  const [history, setHistory] = useStored('recent', []);
  const [theme, setTheme] = useStored('theme', 'light');
  const [collapsed, setCollapsed] = useStored('sidebar-collapsed', false);
  const [recentEnabled, setRecentEnabled] = useStored('recent-enabled', true);
  const [keepCopies, setKeepCopies] = useStored('keep-copies', false);
  const [recentTools, setRecentTools] = useStored('recent-tools', []);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const [request, setRequest] = useState(null);
  function requestTool(query = '') {
    setSearch(false);
    setMobileMenu(false);
    setRequest({ kind: 'tool_request', title: query.trim().slice(0, 100) });
  }
  const [pending, setPending] = useState([]);
  const [input, setInput] = useState([]);
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(null);
  const [dragging, setDragging] = useState(false);
  const dropDepth = useRef(0);
  const picker = useRef(null);
  const scroll = useRef(null);
  const parts = path.split('/');
  const tool = parts[1] === 'tools' ? toolsBySlug[parts[2]] : null;
  const category = tool?.category || (categories[parts[1]] ? parts[1] : '');
  const displayName = tool?.name || (category ? categories[category][0] + ' tools' : labels[path] || 'Page not found');
  const engine = tool && loaded?.slug === tool.slug ? loaded.engine : null;
  const engineError = tool && loaded?.slug === tool.slug ? loaded.error : '';
  useEffect(() => {
    if (!tool) return;
    let active = true;
    loadEngine(tool).then(engine => {
      if (active) setLoaded({ slug: tool.slug, engine, error: engine ? '' : 'This tool could not be found in the build.' });
    }).catch(() => {
      if (active) setLoaded({ slug: tool.slug, error: 'Could not load this tool. Refresh the page to try again.' });
    });
    return () => { active = false; };
  }, [tool]);
  useEffect(() => {
    if (!tool) return;
    setRecentTools(current => [tool.slug, ...current.filter(slug => slug !== tool.slug)].slice(0, 10));
  }, [tool?.slug]);

  useCatalogWebMcp(base, path, nav, draft => {
    if (request || pending.length || search) return false;
    setMobileMenu(false);
    setRequest(draft);
    return true;
  }, Boolean(request));

  function nav(to, files = []) {
    const next = normalizeRoute(to);
    if (path !== next) window.history.pushState(null, '', base + next);
    setPath(next);
    setRequest(null);
    setInput(files);
    setPending([]);
    setSearch(false);
    setMobileMenu(false);
    scroll.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    const onPop = () => { setPath(routePath()); setRequest(null); setInput([]); setSearch(false); setPending([]); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    document.title = path === '/' ? APP_NAME + ' · Browser-local tools' : displayName + ' · ' + APP_NAME;
  }, [path, displayName]);
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: light)');
    const update = () => { document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'light' : 'dark') : theme; };
    update();
    system.addEventListener('change', update);
    return () => system.removeEventListener('change', update);
  }, [theme]);
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(''), 3500);
    return () => clearTimeout(id);
  }, [message]);

  function remember(files) {
    const items = files.map(file => ({ name: file.name, size: file.size, type: file.type, lastOpened: Date.now() }));
    setHistory(current => [...items, ...current.filter(x => !items.some(y => x.name === y.name && x.size === y.size))].slice(0, 25));
  }
  function receive(files, keepTool = false) {
    const items = Array.from(files ?? []);
    if (!items.length || request !== null) return;
    remember(items);
    if (keepTool && engine && (engine.fields?.some(field => field.type === 'file' || field.type === 'textarea') || engine.Component)) setInput(items);
    else setPending(items);
  }
  function extractEventClipboardFiles(event) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const fromItems = items
      .filter(item => item.kind === 'file')
      .map((item, index) => {
        const file = item.getAsFile();
        if (!file) return null;
        if (file.name) return file;
        const ext = file.type?.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
        return new File([file], `clipboard-${index + 1}.${ext}`, { type: file.type || 'application/octet-stream' });
      })
      .filter(Boolean);
    if (fromItems.length) return fromItems;
    return Array.from(event.clipboardData?.files ?? []);
  }
  async function readClipboardFiles(accept = '') {
    const imageOnly = typeof accept === 'string' && accept.trim() !== '' && accept.split(',').every(t => t.trim().startsWith('image/') || /^\.(png|jpe?g|webp|gif|bmp|avif|svg|heic|heif|tiff?)$/i.test(t.trim()));
    if (navigator.clipboard?.read) {
      const items = await navigator.clipboard.read();
      const files = [];
      for (const [index, item] of items.entries()) {
        const type = item.types.find(value => value.startsWith('image/'))
          || (!imageOnly && item.types.find(value => value === 'application/pdf' || value === 'text/plain'));
        if (type) {
          const blob = await item.getType(type);
          const ext = type.startsWith('image/') ? type.slice(6).replace(/\+.*$/, '')
            : type === 'application/pdf' ? 'pdf'
            : (/^\s*[\[{]/.test(await blob.text()) ? 'json' : 'txt');
          files.push(new File([blob], `clipboard-${index + 1}.${ext}`, { type }));
        }
      }
      if (files.length) return files;
    }
    if (!imageOnly && navigator.clipboard?.readText) {
      const value = await navigator.clipboard.readText();
      if (value) return [pastedFile(value)];
    }
    return [];
  }
  async function paste() {
    try {
      const files = await readClipboardFiles();
      if (files.length) receive(files, true);
      else setMessage('Clipboard is empty.');
    } catch { setMessage('Press Ctrl+V / Cmd+V to paste, or drag and drop the file here.'); }
  }
  function pastedFile(value) {
    const isJson = /^\s*[\[{]/.test(value);
    return new File([value], isJson ? 'clipboard.json' : 'clipboard.txt', { type: isJson ? 'application/json' : 'text/plain' });
  }
  useEffect(() => {
    function shortcuts(event) {
      if (event.key === 'Escape') { setRequest(null); setSearch(false); setPending([]); setMobileMenu(false); }
      if (request !== null) return;
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.key.toLowerCase() === 'k') { event.preventDefault(); setSearch(open => !open); }
      if (event.key.toLowerCase() === 'o') { event.preventDefault(); picker.current?.click(); }
    }
    function onPaste(event) {
      if (request !== null) return;
      const files = extractEventClipboardFiles(event);
      if (files.length) {
        event.preventDefault();
        receive(files, true);
        return;
      }
      if (event.target.closest?.('textarea,input,[contenteditable="true"]')) return;
      const value = event.clipboardData?.getData('text/plain');
      if (value) receive([pastedFile(value)], true);
    }
    window.addEventListener('keydown', shortcuts);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', shortcuts); window.removeEventListener('paste', onPaste); };
  });
  const isFavorite = slug => favorites.includes(slug);
  const toggle = slug => setFavorites(current => current.includes(slug) ? current.filter(item => item !== slug) : [...current, slug]);
  const cardProps = { nav, isFavorite, toggle };
  const enabled = allTools.length;

  return <div className={'app' + (collapsed ? ' collapsed' : '')}
    onDragEnter={event => { if (!Array.from(event.dataTransfer.types).includes('Files')) return; event.preventDefault(); dropDepth.current++; setDragging(true); }}
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDragLeave={() => { if (dropDepth.current > 0) dropDepth.current--; if (!dropDepth.current) setDragging(false); }}
    onDrop={event => { event.preventDefault(); dropDepth.current = 0; setDragging(false); if (!event.nativeEvent?.__fieldHandled) receive(event.dataTransfer.files, true); }}>
    <a className="skip" href="#main">Skip to content</a>
    <input ref={picker} type="file" multiple hidden onChange={event => { receive(event.target.files, true); event.target.value = ''; }} />
    <aside className={'sidebar' + (mobileMenu ? ' mobile-open' : '')} aria-label="Sidebar">
      <div className="sidebar-brand">
        <Link nav={nav} to="/" className="brand" aria-label={APP_NAME}><img src={base + '/gumballz-mark.svg'} alt="" width="32" height="32"/><span>{APP_NAME}</span></Link>
        <button className="icon bare collapse" aria-label="Toggle sidebar" onClick={() => setCollapsed(!collapsed)}><PanelLeftClose size={17} /></button>
        <button className="icon bare mobile-close" aria-label="Close menu" onClick={() => setMobileMenu(false)}><X size={20} /></button>
      </div>
      <div className="sidebar-body">
        <button className="btn side-search" aria-label="Search everything" title="Search everything" onClick={() => setSearch(true)}><Search size={16}/><span>Search everything</span><Hotkey code="K"/></button>
        <nav className="primary-nav">
          {[['/', House, 'Home'], ['/recent/', Clock3, 'Recent'], ['/favorites/', Star, 'Favorites']].map(([to, Icon, name]) =>
            <Link key={to} to={to} nav={nav} title={name} className={'nav-link' + (path === to ? ' current' : '')} aria-current={path === to ? 'page' : undefined}><Icon size={17}/><span>{name}</span></Link>)}
        </nav>
        <p className="eyebrow side-label">Tools</p>
        <nav className="category-nav">
          {Object.entries(categories).map(([id, [name, , color]]) =>
            <div key={id} style={{ '--accent': color }}>
              <Link to={'/' + id + '/'} nav={nav} title={name} className={'nav-link' + (category === id ? ' category-current' : '')}><CategoryIcon name={id} /><span>{name}</span><small>{byCategory[id].length}</small><ChevronRight size={13} className="chevron"/></Link>
              {category === id && !collapsed && <div className="nav-sub">{byCategory[id].slice(0, 2).map(item =>
                <Link key={item.slug} nav={nav} to={toolUrl(item.slug)}>{item.name}</Link>)}
                {tool && <Link nav={nav} to={'/' + id + '/'}>Browse all {byCategory[id].length} →</Link>}</div>}
            </div>)}
        </nav>
      </div>
      <nav className="sidebar-footer">
        <button className="nav-link" title="Request a tool" aria-label="Request a tool" onClick={() => requestTool()}><Lightbulb size={17}/><span>Request a tool</span></button>
        <Link nav={nav} to="/donate/" title="Support GumballZ" className="btn accent sidebar-support"><Coffee size={16}/><span>Ủng hộ GumballZ</span></Link>
        {[['/privacy/', Shield, 'Privacy'], ['/settings/', Settings, 'Settings']].map(([to, Icon, name]) =>
          <Link nav={nav} to={to} title={name} key={to} className={'nav-link' + (path === to ? ' current' : '')}><Icon size={17}/><span>{name}</span></Link>)}
      </nav>
    </aside>
    <div className="content">
      <header className="bar">
        <button className="icon bare mobile-close" aria-label="Open menu" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={21}/></button>
        {tool ? <>
          <CategoryIcon name={category} className="header-category"/>
          <div className="bar-title"><Link nav={nav} to={'/' + category + '/'} className="eyebrow">{categories[category][0]}</Link><strong>{tool.name}</strong></div>
          <button className={'icon bare favorite' + (isFavorite(tool.slug) ? ' saved' : '')} aria-pressed={isFavorite(tool.slug)} aria-label={isFavorite(tool.slug) ? 'Remove favorite' : 'Add favorite'} onClick={() => toggle(tool.slug)}><Star size={18}/></button>
        </> : <>
          <span className="eyebrow">{displayName}</span>
          {path === '/' && <div className="top-shortcuts">
            <button onClick={() => setSearch(true)}><Hotkey code="K"/> search</button>
            <button onClick={() => picker.current?.click()}><Hotkey code="O"/> open a file</button>
            <button onClick={paste}><Hotkey code="V"/> paste</button>
          </div>}
        </>}
        <div className="bar-actions">
          <CoffeeSupportLink nav={nav}/>
          <span className="local badge"><i /> Local</span>
          <button className="icon boxed" aria-label="Toggle light or dark theme" onClick={() => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')}>{document.documentElement.dataset.theme === 'light' ? <Moon size={16}/> : <Sun size={16}/>}</button>
          <Link nav={nav} to="/settings/" className="icon boxed settings-icon" aria-label="Settings"><Settings size={16}/></Link>
        </div>
      </header>
      <main id="main" ref={scroll} tabIndex={-1}>
        {path === '/' ? <Dashboard {...cardProps} enabled={enabled} history={history} favorites={favorites} picker={picker} paste={paste}/>
          : tool ? <ToolPage key={tool.slug} tool={tool} engine={engine} error={engineError} incoming={input} remember={remember} notify={setMessage} {...cardProps}/>
          : category ? <CategoryPage requestTool={requestTool} key={category} name={category} {...cardProps}/>
          : path === '/favorites/' ? <div className="shell"><h1>Favorites</h1>{favorites.length ? <div className="tool-grid">{favorites.map(slug => toolsBySlug[slug] && <ToolCard key={slug} item={toolsBySlug[slug]} {...cardProps}/>)}</div> : <Empty icon={Star} title="Pin your favorite tools" copy="Use a tool’s star button to save it here."/>}</div>
          : path === '/recent/' ? <div className="shell"><div className="section-title"><h1>Recent files</h1>{history.length > 0 && <button className="btn" onClick={() => setHistory([])}>Clear history</button>}</div><Recents history={history} onOpen={reopenCopy} /></div>
          : path === '/settings/' ? <SettingsPage nav={nav} theme={theme} setTheme={setTheme} collapsed={collapsed} setCollapsed={setCollapsed} recentEnabled={recentEnabled} setRecentEnabled={setRecentEnabled} keepCopies={keepCopies} setKeepCopies={setKeepCopies} history={history} setHistory={setHistory} favorites={favorites} setFavorites={setFavorites} recentTools={recentTools} setRecentTools={setRecentTools} onErase={eraseLocalData} notify={setMessage}/>
          : path === '/privacy/' ? <PrivacyPage nav={nav} onErase={eraseLocalData} notify={setMessage}/>
          : path === '/donate/' ? <DonatePage notify={setMessage}/>
          : path === '/about/' ? <div className="shell narrow prose"><h1>{APP_NAME}</h1><p>An independent, MIT-licensed toolbox with {enabled} browser-local tools.</p><p><a href={SOURCE_URL} rel="noreferrer">Source and issue tracker</a></p>{import.meta.env.PROD && <p><a href={base + '/llms.txt'}>Guide for AI agents (llms.txt)</a> · <a href={base + '/llms-full.txt'}>Full catalog (llms-full.txt)</a> · <a href={base + '/tools.json'}>JSON catalog</a></p>}</div>
          : <div className="shell"><h1>Page not found</h1><Link className="btn" nav={nav} to="/"><ArrowLeft size={16}/> Return home</Link></div>}
      </main>
    </div>
    {dragging && <div className="drag-shade"><PackageOpen size={52}/> Drop files to open</div>}
    {request !== null && <IssueDraft draft={request} close={() => setRequest(null)}/>}
    {search && <SearchDialog requestTool={requestTool} close={() => setSearch(false)} nav={nav}/>}
    {pending.length > 0 && <Dialog close={() => setPending([])} title={pending.length === 1 ? pending[0].name : pending.length + ' files'}>
      <p className="muted">Choose what to do with {pending.length === 1 ? `this ${bytes(pending[0].size)} file` : 'these files'}.</p>
      <div className="option-list">{suggestions(pending[0]).filter(slug => toolsBySlug[slug]).concat('file-inspector').filter((slug, index, list) => list.indexOf(slug) === index && toolsBySlug[slug]).map(slug => (
        <button key={slug} onClick={() => nav(toolUrl(slug), pending)}><CategoryIcon name={toolsBySlug[slug].category}/><span>{toolsBySlug[slug].name}<small>{toolsBySlug[slug].description}</small></span><ArrowRight size={16}/></button>
      ))}</div>
    </Dialog>}
    {message && <div className="toast" role="status">{message}</div>}
  </div>;
}

function Dashboard({ nav, enabled, history, favorites, picker, paste, ...cards }) {
  const props = { nav, ...cards };
  return <div className="shell dashboard">
    <div className="hero-grid">
      <section>
        <div className="hero-brand">
          <h1>{APP_NAME}</h1>
          <img className="hero-mascot" src={base + '/gumballz-mark.svg'} alt="" width="128" height="128"/>
        </div>
        <p className="intro"><strong>{APP_TAGLINE}</strong><br/>Edit images and PDFs, format data, and work with local files.</p>
        <section className="drop-card" aria-labelledby="drop-title">
          <div className="drop-plus"><Plus size={36} strokeWidth={3}/></div>
          <h2 id="drop-title">Drop a file</h2><p>Pick a tool after you open it.</p>
          <div className="drop-actions"><button className="btn primary" onClick={() => picker.current?.click()}>Choose file</button><button className="btn pale" onClick={paste}><Clipboard size={16}/> Paste <Hotkey code="V"/></button></div>
          <p className="eyebrow drop-caption"><i/> Processing stays on this device</p>
        </section>
        <div className="stats">
          <div><small>Available tools</small><strong>{enabled}</strong></div>
          <div><small>Categories</small><strong>{Object.keys(categories).length}</strong></div>
          <div><small>Uploads</small><strong>0</strong></div>
        </div>
      </section>
      <div>
        <section className="featured">
          <h2>Featured tools</h2>
          <div className="featured-grid">{preferred.map(slug => toolsBySlug[slug] && <ToolCard key={slug} item={toolsBySlug[slug]} compact {...props}/>)}</div>
        </section>
        <section className="sponsor-section" aria-labelledby="sponsors-title">
          <h2 id="sponsors-title">Sponsors</h2><p>Coming soon</p>
        </section>
      </div>
    </div>
    <section className="home-section">
      <h2>Quick actions</h2><div className="quick-grid">{quickActions.map(slug => <Link key={slug} nav={nav} to={toolUrl(slug)} className="btn"><CategoryIcon name={toolsBySlug[slug]?.category}/>{toolsBySlug[slug]?.name}</Link>)}</div>
    </section>
    <div className="split-section">
      <section className="home-section"><div className="section-title"><h2>Recent files</h2><Link nav={nav} to="/recent/" className="eyebrow">All →</Link></div><Recents history={history.slice(0, 3)}/></section>
      <section className="home-section"><h2>Your tools</h2>{favorites.length ? <div className="quick-grid">{favorites.slice(0, 6).map(slug => <Link className="btn" nav={nav} to={toolUrl(slug)} key={slug}>{toolsBySlug[slug]?.name}</Link>)}</div> : <Empty icon={Star} title="Pin your favorites" copy="Tap the star on any tool to keep it here."/>}</section>
    </div>
    <section className="home-section">
      <h2>Browse categories</h2>
      <div className="category-grid">{Object.entries(categories).map(([id, [name,,color]]) => <Link key={id} to={'/' + id + '/'} nav={nav} className="category-tile" style={{ '--accent':color }}><CategoryIcon name={id}/><strong>{name}</strong><ArrowRight size={16}/></Link>)}</div>
    </section>
    {Object.entries(categories).map(([id, [name, desc, color]]) => <section key={id} className="home-section category-section" style={{'--accent':color}}>
      <div className="section-title"><div><h2>{name} tools</h2><p className="muted">{desc}</p></div><Link to={'/' + id + '/'} nav={nav} className="btn">Browse {name} <ArrowRight size={15}/></Link></div>
      <div className="tool-grid">{byCategory[id].slice(0, 6).map(item => <ToolCard key={item.slug} item={item} {...props}/>)}</div>
    </section>)}
    <footer><Link nav={nav} to="/privacy/">Privacy</Link><Link nav={nav} to="/donate/">Donate</Link><Link nav={nav} to="/about/">About {APP_NAME}</Link><span>Works locally in your browser.</span></footer>
  </div>;
}

function useStorageEstimate() {
  const [estimate, setEstimate] = useState(null);
  useEffect(() => {
    let active = true;
    if (!navigator.storage?.estimate) { setEstimate({ unsupported: true }); return; }
    navigator.storage.estimate().then(value => { if (active) setEstimate(value); }).catch(() => { if (active) setEstimate({ unsupported: true }); });
    return () => { active = false; };
  }, []);
  return estimate;
}
function useCopyCount() {
  const [count, setCount] = useState(null);
  const refresh = () => {
    try {
      const request = indexedDB.open('gumballz-file-copies', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('copies', { keyPath: 'key' }); };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('copies', 'readonly');
        const countRequest = tx.objectStore('copies').count();
        countRequest.onsuccess = () => setCount(countRequest.result);
        tx.oncomplete = () => db.close();
      };
      request.onerror = () => setCount(0);
    } catch { setCount(0); }
  };
  useEffect(refresh, []);
  const clear = () => { try { indexedDB.deleteDatabase('gumballz-file-copies'); } catch { /* ignore */ } setCount(0); };
  return { count, refresh, clear };
}
function detectCapabilities() {
  const encodes = format => {
    try { return document.createElement('canvas').toDataURL(format).startsWith('data:' + format); } catch { return false; }
  };
  return [
    { name: 'Web Workers', ok: typeof Worker !== 'undefined', note: 'Heavy work runs off the main thread.' },
    { name: 'OffscreenCanvas', ok: typeof OffscreenCanvas !== 'undefined', note: 'Image and PDF rendering can run in a worker.' },
    { name: 'Web Crypto', ok: !!(window.crypto && window.crypto.subtle), note: 'Used for local hashing, signing and encryption.' },
    { name: 'WebP encoding', ok: encodes('image/webp'), note: 'Needed to export images as WebP.' },
    { name: 'AVIF encoding', ok: encodes('image/avif'), note: 'Needed to export images as AVIF.' },
    { name: 'File System Access', ok: typeof window.showOpenFilePicker === 'function', note: 'Lets a tool save straight back to a file on disk.' },
  ];
}

const releaseDate = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' });

function Changelog({ nav }) {
  const added = changelog.reduce((count, entry) => count + (entry.tools?.length ?? 0), 0);
  return <section className="panel changelog" aria-labelledby="changelog-title">
    <div className="section-title">
      <h2 id="changelog-title">Changelog</h2>
      <span className="badge">{allTools.length} tools</span>
    </div>
    <p className="muted">From {allTools.length - added} tools at launch to {allTools.length} today.</p>
    {changelog.map(({ date, title, notes, tools = [] }) =>
      <article key={date}>
        <time className="eyebrow" dateTime={date}>{releaseDate.format(new Date(date))}</time>
        <h3>{title}</h3>
        {notes.map(note => <p key={note}>{note}</p>)}
        {tools.length === 1 && <Link className="btn" nav={nav} to={toolUrl(tools[0])}>
          {toolsBySlug[tools[0]].name} <ArrowRight size={15}/>
        </Link>}
        {tools.length > 1 && <details>
          <summary>Explore {tools.length} new tools</summary>
          <ul>{tools.map(slug => <li key={slug}>
            <Link nav={nav} to={toolUrl(slug)}>{toolsBySlug[slug].name}</Link>
          </li>)}</ul>
        </details>}
      </article>
    )}
  </section>;
}

function SettingsPage({ nav, theme, setTheme, collapsed, setCollapsed, recentEnabled, setRecentEnabled, keepCopies, setKeepCopies, history, setHistory, favorites, setFavorites, recentTools, setRecentTools, onErase, notify }) {
  const estimate = useStorageEstimate();
  const copies = useCopyCount();
  const themeOptions = [
    { id: 'light', name: 'Light', note: 'Light is the default.', preview: ['tp-light', 'tp-light'] },
    { id: 'dark', name: 'Dark', note: 'Dark keeps the same bold borders and colors.', preview: ['tp-dark', 'tp-dark'] },
    { id: 'system', name: 'System', note: 'System follows your device.', preview: ['tp-light', 'tp-dark'] },
  ];
  return <div className="shell narrow">
    <p className="eyebrow">Settings</p>
    <h1>Settings</h1>
    <p className="muted">Everything here is stored in this browser only. Nothing is synced or sent anywhere. Changes apply immediately — there is no Save button.</p>
    <section className="panel stack setting-section">
      <p className="eyebrow">1 · Theme</p>
      <div className="theme-cards">
        {themeOptions.map(option => <button key={option.id} type="button" className="theme-card" aria-pressed={theme === option.id} onClick={() => setTheme(option.id)}>
          <span className="theme-preview"><span className={option.preview[0]}/><span className={option.preview[1]}/></span>
          <span>{option.name}</span><small>{option.note}</small>
        </button>)}
      </div>
    </section>
    <section className="panel stack setting-section">
      <p className="eyebrow">2 · Recent files</p>
      <div className="setting-row">
        <div><strong>Keep a list of recent files</strong><p className="muted">When on, files you open appear under Recent. Turn it off to stop recording them.</p></div>
        <label className="check"><input type="checkbox" checked={recentEnabled} onChange={event => setRecentEnabled(event.target.checked)}/>{recentEnabled ? 'On' : 'Off'}</label>
      </div>
      <div className="form-actions"><button type="button" className="btn" disabled={!history.length} onClick={() => { setHistory([]); notify?.('Recent files cleared.'); }}>Clear {history.length} recent {history.length === 1 ? 'file' : 'files'}</button></div>
    </section>
    <section className="panel stack setting-section">
      <p className="eyebrow">3 · Keep copies of recent files</p>
      <div className="setting-row">
        <div><strong>Store a copy of each recent file</strong><p className="muted">Store a copy of each recent file (up to 25 MB) in this browser so it reopens in one click from Recent. Off by default. Copies never leave this device.</p></div>
        <label className="check"><input type="checkbox" checked={keepCopies} onChange={event => setKeepCopies(event.target.checked)}/>{keepCopies ? 'On' : 'Off'}</label>
      </div>
      <div className="setting-row"><span className="muted">{copies.count === null ? 'Counting saved copies…' : copies.count + (copies.count === 1 ? ' copy stored' : ' copies stored')}</span><button type="button" className="btn" disabled={!copies.count} onClick={() => { copies.clear(); notify?.('Saved copies cleared.'); }}>Clear copies</button></div>
    </section>
    <section className="panel stack setting-section">
      <p className="eyebrow">4 · Sidebar</p>
      <div className="setting-row">
        <div><strong>Collapse sidebar</strong><p className="muted">Collapse the sidebar to icons only. Expand it again from the sidebar button.</p></div>
        <label className="check"><input type="checkbox" checked={collapsed} onChange={event => setCollapsed(event.target.checked)}/>{collapsed ? 'Collapsed' : 'Expanded'}</label>
      </div>
    </section>
    <section className="panel stack setting-section">
      <p className="eyebrow">5 · Recently used tools</p>
      <div className="setting-row">
        <div><strong>Tool history</strong><p className="muted">{recentTools.length ? recentTools.length + (recentTools.length === 1 ? ' tool' : ' tools') + ' used recently.' : 'No tools used yet in this browser.'}</p></div>
        <button type="button" className="btn" disabled={!recentTools.length} onClick={() => { setRecentTools([]); notify?.('Tool history cleared.'); }}>Clear tool history</button>
      </div>
    </section>
    <section className="panel stack setting-section">
      <p className="eyebrow">6 · Local data</p>
      <p className="muted">Favorites, recent files, saved copies and preferences live only in this browser. <Link nav={nav} to="/privacy/">How your data is handled →</Link></p>
      <div className="storage-box"><span>{estimate === null ? 'Measuring storage…' : estimate.unsupported || estimate.usage == null ? 'Storage use could not be measured in this browser.' : bytes(estimate.usage) + ' used' + (estimate.quota ? ' of ' + bytes(estimate.quota) + ' available' : '')}</span><span className="muted">{favorites.length} favorites · {history.length} recent files</span></div>
      <div className="form-actions"><button type="button" className="btn danger" onClick={() => onErase()}><Trash2 size={16}/> Erase all local data</button></div>
    </section>
    <section className="panel stack setting-section">
      <p className="eyebrow">7 · Support</p>
      <p className="muted">GumballZ is free, with no accounts, no uploads and no ads. If it saves you time, your support keeps it running.</p>
      <div className="form-actions"><Link nav={nav} to="/donate/" className="btn accent"><Coffee size={16}/> Ủng hộ GumballZ</Link></div>
    </section>
    <Changelog nav={nav}/>
  </div>;
}

function PrivacyPage({ nav, onErase, notify }) {
  const estimate = useStorageEstimate();
  const [capabilities] = useState(detectCapabilities);
  return <div className="shell narrow prose">
    <p className="eyebrow">Privacy Center</p>
    <h1>YOUR FILES STAY HERE.</h1>
    <p>GumballZ runs entirely in your browser. There is no account, no sign-in and no server that ever sees your files. This page explains, in plain language, what happens to your files, what the network is used for, and what is stored on this device.</p>
    <h2>What happens to your files</h2>
    <p>When you open a file, the app reads it in this tab only, using the browser's own file APIs. The contents are held as an ArrayBuffer or Blob in memory and processed with JavaScript, WebAssembly, Canvas or Web Workers — all on this device.</p>
    <p>Results are created as local files in your browser and handed to you through a normal download. There are no API routes, no server functions and no third-party trackers involved in processing a file.</p>
    <p>Heavy jobs such as image, audio and PDF work run in Web Workers, so the page stays responsive while your file is being processed. Nothing is sent anywhere while that happens.</p>
    <h2>What the network is used for</h2>
    <p>The network is only used to fetch this app's own code and styles the first time you visit, and to cache them so the site works offline afterwards. Untrusted markup is sanitised before it is shown: scripts and external references are stripped from SVG files, and Markdown previews block remote images unless you allow them.</p>
    <p>The one exception is the HTTP Client tool: it contacts the address you type in, only when you enable sending and press send. Nothing else in the app makes network requests with your data.</p>
    <p>When you choose Continue to GitHub in a tool request or issue draft, your draft is sent to GitHub in the link address. It becomes public when you submit the issue there. Keep private details out of the form.</p>
    <h2>What is stored on this device</h2>
    <p>Only small pieces of data are kept in this browser, and you can remove all of them from <Link nav={nav} to="/settings/">Settings</Link>:</p>
    <ul>
      <li>Favorite and recently used tools.</li>
      <li>Recent files: name, size, type and a small thumbnail — never the file itself, unless “Keep copies of recent files” is turned on in Settings.</li>
      <li>Preferences such as theme, sidebar state and recent-files settings, saved in local storage.</li>
      <li>Up to one minute of visible use, saved only to remember when to show the support link in the header.</li>
      <li>Projects you explicitly save.</li>
    </ul>
    <p>Clearing this site's data in your browser removes all of it.</p>
    <div className="storage-box"><span>{estimate === null ? 'Measuring storage…' : estimate.unsupported || estimate.usage == null ? 'Storage use could not be measured in this browser.' : bytes(estimate.usage) + ' used' + (estimate.quota ? ' of ' + bytes(estimate.quota) + ' available' : '')}</span><button type="button" className="btn danger" onClick={() => { onErase(); notify?.('Local data erased.'); }}><Trash2 size={16}/> Erase local data</button></div>
    <h2>Offline</h2>
    <p>After your first visit, the app's files are cached in the background, so the tools keep working with no connection. Your files were never uploaded in the first place, so working offline changes nothing about privacy.</p>
    <h2>Browser capabilities</h2>
    <p>Some tools need features that not every browser has. This table is detected live in your browser right now:</p>
    <table className="cap-table">
      <thead><tr><th>Capability</th><th>What it is used for</th><th>Status</th></tr></thead>
      <tbody>{capabilities.map(cap => <tr key={cap.name}><td><strong>{cap.name}</strong></td><td>{cap.note}</td><td>{cap.ok ? 'Supported' : 'Not supported'}</td></tr>)}</tbody>
    </table>
    <h2>Limitations</h2>
    <p>Everything runs inside one browser tab, so very large files are limited by the tab's memory — a desktop app can handle bigger files. Some operations are also less powerful here than on the desktop: PDF compression, for example, is lighter than a dedicated desktop tool. Password tools verify signatures with HMAC only; they do not do full server-side verification.</p>
    <h2>Visit counts</h2>
    <p>GumballZ measures page views with <a href="https://vercel.com/docs/analytics/privacy-policy">Vercel Web Analytics</a>. It does not use cookies, and query strings and fragments are stripped from reported page URLs. Tool inputs, outputs and file contents are never sent to analytics.</p>
    <p>When you use a browser agent, WebMCP shares tool responses with that agent. File contents, credentials and generated secrets stay in the workspace.</p>
    <h2>Support</h2>
    <p>GumballZ is free, with no accounts and no third-party tracking. If it saves you time, you can support its development on the <Link nav={nav} to="/donate/">Donate page</Link>.</p>
    <h2>Questions</h2>
    <p>Questions about privacy? Contact the developer on GitHub at <a href="https://github.com/nughnguyen">nughnguyen</a> or by email at <a href="mailto:hungnq.august@gmail.com">hungnq.august@gmail.com</a>.</p>
  </div>;
}

function DonatePage({ notify }) {
  return <div className="shell narrow prose">
    <p className="eyebrow">Ủng hộ</p>
    <h1>Ủng hộ GumballZ</h1>
    <p>GumballZ là bộ công cụ miễn phí, chạy hoàn toàn trong trình duyệt của bạn: không tài khoản, không tải file lên máy chủ, không quảng cáo. Sự ủng hộ của bạn giúp duy trì và phát triển thêm công cụ mới.</p>
    <p>Mọi khoản ủng hộ đều là tự nguyện. Bạn vẫn dùng đầy đủ mọi công cụ dù có ủng hộ hay không.</p>
    {/* TODO: VietQR QR code needs the OCB account number, which has not been
        supplied yet. Do NOT invent an account number — generate the QR only
        after the user provides it. */}
    <div className="qr-placeholder">
      <div>
        <strong>Mã VietQR — đang chờ bổ sung</strong>
        <p className="muted">Quét mã để ủng hộ qua VietQR (OCB · NGUYEN QUOC HUNG). Mã QR sẽ hiện ở đây sau khi có số tài khoản.</p>
      </div>
    </div>
    <h2>Liên hệ &amp; ủng hộ</h2>
    <p>Bạn có thể ủng hộ hoặc liên hệ với nhà phát triển qua các kênh sau:</p>
    <div className="donate-channels">
      <a className="btn" href="https://zypage.com/gumballz" target="_blank" rel="noreferrer"><Coffee size={16}/> Trang ủng hộ — zypage.com/gumballz</a>
      <button type="button" className="btn" onClick={() => copyText('0388205003', notify)}><MessageCircle size={16}/> Zalo Admin — 0388205003 (bấm để sao chép số)</button>
      <a className="btn" href="mailto:hungnq.august@gmail.com"><Mail size={16}/> Email — hungnq.august@gmail.com</a>
      <a className="btn" href="https://github.com/nughnguyen" target="_blank" rel="noreferrer"><Code2 size={16}/> GitHub — nughnguyen</a>
    </div>
    <p className="muted">Cảm ơn bạn đã dùng GumballZ.</p>
  </div>;
}

function Recents({ history, onOpen }) {
  if (!history.length) return <Empty icon={Clock3} title="Nothing here yet" copy="Filenames appear here when you open local files." />;
  return <ul className="recents">{history.map(item => <li key={item.name + item.size}><File size={18}/><span>{item.name}</span><small>{bytes(item.size)}</small>{onOpen && <button type="button" className="btn" onClick={() => onOpen(item)}>Open</button>}</li>)}</ul>;
}
function Empty({ icon: Icon, title, copy }) {
  return <div className="empty"><Icon size={24}/><strong>{title}</strong><p>{copy}</p></div>;
}
function ToolCard({ item, nav, isFavorite, toggle, compact }) {
  return <article className={'tool-card' + (compact ? ' compact' : '')}>
    <Link nav={nav} to={toolUrl(item.slug)} className="tool-link">
      <CategoryIcon name={item.category}/><div><h3>{item.name}</h3><p>{item.description}</p></div><ArrowRight size={16} className="card-arrow"/>
    </Link>
    {!compact && <button className={'favorite icon bare' + (isFavorite(item.slug) ? ' saved' : '')} aria-label={(isFavorite(item.slug) ? 'Remove favorite ' : 'Add favorite ') + item.name} aria-pressed={isFavorite(item.slug)} onClick={() => toggle(item.slug)}><Star size={16}/></button>}
  </article>;
}
function CategoryPage({ name, requestTool, ...props }) {
  const [query, setQuery] = useState('');
  const [label, desc, color] = categories[name];
  const items = byCategory[name].filter(item => matches(item, query));
  return <div className="shell category-page" style={{ '--accent': color }}>
    <div className="category-hero"><CategoryIcon name={name}/><h1>{label} tools</h1><p>{desc}</p></div>
    <div className="filters"><label className="search-field"><Search size={18}/><input aria-label={`Search ${label} tools`} placeholder={`Search ${label} tools`} type="search" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <span className="eyebrow">{items.length} tools</span></div>
    <div className="tool-grid">{items.map(item => <ToolCard key={item.slug} item={item} {...props}/>)}</div>
    {!items.length && <NoMatches query={query} requestTool={requestTool}/>}
  </div>;
}
function matches(item, query) {
  const hay = (item.name + ' ' + item.description + ' ' + item.slug + ' ' + (categories[item.category]?.[0] || '')).toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => hay.includes(word));
}

function Dialog({ title, children, close }) {
  const box = useRef(null);
  const before = useRef(document.activeElement);
  useEffect(() => {
    const node = box.current;
    const first = node?.querySelector('[data-autofocus]') ?? node?.querySelector('button');
    first?.focus();
    return () => before.current?.focus();
  }, []);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal panel" role="dialog" aria-modal="true" aria-label={title} ref={box} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key !== 'Tab') return;
      const focus = [...box.current.querySelectorAll('button:not(:disabled), input:not([type=hidden]):not(:disabled), textarea:not(:disabled), a[href], select:not(:disabled)')];
      const index = focus.indexOf(document.activeElement);
      if (event.shiftKey && index === 0) { event.preventDefault(); focus.at(-1)?.focus(); }
      if (!event.shiftKey && index === focus.length - 1) { event.preventDefault(); focus[0]?.focus(); }
    }}>
      <div className="section-title"><h2>{title}</h2><button className="icon boxed" aria-label="Close dialog" onClick={close}><X size={19}/></button></div>
      {children}
    </section>
  </div>;
}
function NoMatches({ query, requestTool }) {
  return <div className="empty">
    <strong>No matching tools</strong>
    <p>Try another search or tell us what you need.</p>
    <button className="btn" onClick={() => requestTool(query)}><Lightbulb size={16}/> Request a tool</button>
  </div>;
}

function IssueDraft({ draft, close }) {
  const [name, setName] = useState(draft.title);
  const [task, setTask] = useState(draft.description ?? '');
  const [reference, setReference] = useState(draft.reference ?? '');
  const toolRequest = draft.kind === 'tool_request';
  const bug = draft.kind === 'bug';
  const issues = SOURCE_URL + '/issues';
  const body = (toolRequest ? '### What should it do?\n\n' : '') + task.trim() +
    (reference ? '\n\n### Reference URL\n\n' + reference.trim() : '');
  const prefix = toolRequest ? '[Tool request] ' : bug ? '[Bug] ' : '';
  return <Dialog title={toolRequest ? 'Request a tool' : bug ? 'Report a bug' : 'Draft an issue'} close={close}>
    <p className="muted">{toolRequest ? 'Describe a task you’d like to do in your browser.' : 'Review your issue for the ' + APP_NAME + ' repository.'}</p>
    <form className="tool-request stack" action={issues + '/new'} method="get" target="_blank" rel="noopener noreferrer">
      {draft.agent && <WebMcpReview onCancel={close}><p>Check this draft before sharing it. Nothing has been sent.</p></WebMcpReview>}
      {toolRequest && <input type="hidden" name="template" value="tool-request.md"/>}
      {bug && <input type="hidden" name="labels" value="bug"/>}
      <input type="hidden" name="title" value={prefix + name.trim()}/>
      <input type="hidden" name="body" value={body}/>
      <label className="field">{toolRequest ? 'Tool name' : 'Issue title'}
        <input data-autofocus required maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder={toolRequest ? 'PDF to Markdown' : 'Summarize the issue'}/>
      </label>
      <label className="field">{toolRequest ? 'What should it do?' : 'Description'}
        <textarea required rows={4} maxLength={1000} value={task} onChange={e => setTask(e.target.value)} placeholder={toolRequest ? 'Describe the input and the result you want.' : 'Describe the issue.'}/>
      </label>
      <label className="field">Reference URL (optional)
        <input type="url" pattern="https?://.+" title="Enter an http or https URL" maxLength={500} value={reference} onChange={e => setReference(e.target.value)} placeholder="https://example.com"/>
      </label>
      <p className="muted">Continue to GitHub to review and submit a public issue. A GitHub account is required. Leave out private information.</p>
      <div className="form-actions">
        <button className="btn accent" disabled={!name.trim() || !task.trim()}>Continue to GitHub <ArrowUpRight size={16}/></button>
        <a className="btn" href={toolRequest ? issues + '?q=is%3Aissue+label%3Atool-request' : issues} target="_blank" rel="noopener noreferrer">{toolRequest ? 'View existing requests' : 'View issues'}</a>
      </div>
    </form>
  </Dialog>;
}

function SearchDialog({ close, nav, requestTool }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const options = (query.trim() ? allTools.filter(item => matches(item, query)).sort((a,b) => {
    const score = item => (item.name.toLowerCase().startsWith(query.toLowerCase()) ? 2 : 0);
    return score(b) - score(a);
  }).slice(0, 30) : quickActions.map(slug => toolsBySlug[slug])).filter(Boolean);
  return <Dialog title="Search everything" close={close}>
    <label className="search-field"><Search size={20}/><input data-autofocus type="search" placeholder="Search by tool, file type or task" aria-label="Search all tools" value={query} onChange={event => { setQuery(event.target.value); setActive(0); }}
      onKeyDown={event => {
        if (event.key === 'Enter' && options[active]) { event.preventDefault(); nav(toolUrl(options[active].slug)); }
        if (['ArrowDown','ArrowUp'].includes(event.key)) { event.preventDefault(); const next = Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))); setActive(next); document.getElementById('search-result-' + next)?.scrollIntoView({ block: 'nearest' }); }
      }}/></label>
    {options.length ? <div className="option-list">{options.map((item, index) => <Link id={'search-result-' + index} className={index === active ? 'highlighted' : ''} key={item.slug} nav={nav} to={toolUrl(item.slug)}>
      <CategoryIcon name={item.category}/><span>{item.name}<small>{item.description}</small></span><ArrowRight size={15}/>
    </Link>)}</div> : <NoMatches query={query} requestTool={requestTool}/>}
  </Dialog>;
}

function ToolPage({ tool, engine, error, incoming, remember, notify, ...cards }) {
  const related = byCategory[tool.category]?.filter(item => item.slug !== tool.slug).slice(0, 5) || [];
  const [showRelated, setShowRelated] = useState(false);
  const Component = engine?.Component;
  return <div className={Component ? 'custom-workspace' : 'shell tool-workspace'} style={{ '--accent': categories[tool.category]?.[2] }}>
    {Component ? <Component tool={tool} incoming={incoming} remember={remember} notify={notify}/> :
      <>
        <div className="tool-heading"><CategoryIcon name={tool.category}/><div><h1>{tool.name}</h1><p className="muted">{tool.description}</p></div></div>
        {engine ? <EngineForm tool={tool} engine={engine} incoming={incoming} remember={remember} notify={notify}/> :
          error ? <p className="error" role="alert">{error}</p> : <div className="panel" role="status">Loading tool…</div>}
      </>}
    {related.length > 0 && <section className="related shell">
      <button className="btn" aria-expanded={showRelated} onClick={() => setShowRelated(!showRelated)}><Layers3 size={15}/> Related tools</button>
      {showRelated && <div className="tool-grid">{related.map(item => <ToolCard key={item.slug} item={item} {...cards}/>)}</div>}
    </section>}
  </div>;
}

const defaults = fields => Object.fromEntries(fields.map(field => [field.name, field.type === 'file' ? [] : field.default ?? (field.type === 'checkbox' ? false : '')]));
// Stable signature of a values object, so the auto-run effect can tell a real
// input change apart from a re-render / a WebMCP setValues with identical data.
// Files are reduced to name+size+lastModified; random-output tools (UUID,
// password generators) still re-run from the manual button, which bypasses it.
const valueSignature = input => {
  try {
    return JSON.stringify(input, (key, value) => value instanceof File ? `file:${value.name}:${value.size}:${value.lastModified}` : value instanceof Blob ? `blob:${value.size}:${value.type}` : value);
  } catch { return ''; }
};
function EngineForm({ tool, engine, incoming, remember, notify }) {
  const [values, setValues] = useState(() => defaults(engine.fields));
  const [result, setResult] = useState(null);
  const [deferredPreview, setDeferredPreview] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewNotice, setReviewNotice] = useState(false);
  const job = useRef(false);
  // Auto-run bookkeeping (jellykit-style: result updates itself, no Run press).
  // runToken guards against stale runs overwriting newer results; abortRef
  // cancels the previous auto run; lastRunSig stops re-running identical
  // inputs (e.g. a WebMCP setValues); lastChangeKind picks the debounce.
  const runToken = useRef(0);
  const abortRef = useRef(null);
  const lastRunSig = useRef('');
  const lastChangeKind = useRef('immediate');
  const valuesRef = useRef(values);
  const registration = useMemo(() => engineRegistration(tool, engine.fields), [tool, engine]);
  const fileField = engine.fields.find(field => field.type === 'file');
  const textField = engine.fields.find(field => field.type === 'textarea');
  // Auto-run is off for tools that must stay user-confirmed: http-client
  // (sends a real request) and anything WebMCP marks as review-only.
  const autoEnabled = tool.slug !== 'http-client' && !registration.alwaysReview;
  useEffect(() => { valuesRef.current = values; });
  useEffect(() => {
    if (!incoming.length) return;
    lastChangeKind.current = 'immediate';
    if (fileField) setValues(current => ({ ...current, [fileField.name]: fileField.multiple ? incoming : incoming.slice(0, 1) }));
    else if (textField) {
      let active = true;
      incoming[0].text().then(value => { if (active) { lastChangeKind.current = 'immediate'; setValues(current => ({ ...current, [textField.name]: value })); } }).catch(e => { if (active) setError(e.message); });
      return () => { active = false; };
    }
  }, [incoming, fileField, textField]);

  // True only when an automatic run can produce something useful. Missing
  // required files / required text, or a tool with no input at all yet, stay
  // manual so the result panel shows a hint instead of an error loop.
  function readyToRun(input) {
    if (!autoEnabled || reviewNotice) return false;
    for (const field of engine.fields) {
      const value = input[field.name];
      if (field.type === 'file') {
        if (field.required !== false && !value?.length) return false;
      } else if (field.required && (value == null || String(value).trim() === '')) return false;
    }
    const hasFile = engine.fields.some(field => field.type === 'file' && input[field.name]?.length);
    const hasText = engine.fields.some(field => (field.type === 'text' || field.type === 'textarea') && String(input[field.name] ?? '').trim() !== '');
    const hasFreeInput = engine.fields.some(field => field.type === 'file' || field.type === 'text' || field.type === 'textarea');
    return hasFile || hasText || !hasFreeInput;
  }
  function autoRun(input) {
    if (!readyToRun(input)) return;
    const sig = valueSignature(input);
    if (sig && sig === lastRunSig.current) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    void process(input, controller.signal);
  }
  const autoRunRef = useRef(null);
  useEffect(() => { autoRunRef.current = autoRun; });
  useEffect(() => {
    if (!autoEnabled) return undefined;
    const delay = lastChangeKind.current === 'immediate' ? 0 : 400;
    const timer = setTimeout(() => autoRunRef.current?.(valuesRef.current), delay);
    return () => clearTimeout(timer);
  }, [values, autoEnabled]);
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  async function process(input, signal) {
    if (signal?.aborted) return { status: 'cancelled' };
    // Every run takes a token; only the newest run may publish its result
    // or clear the busy state, so a superseded (debounced/aborted) run can
    // never overwrite a newer result.
    const token = ++runToken.current;
    const isCurrent = () => token === runToken.current;
    lastRunSig.current = valueSignature(input);
    const privateResult = registration.privateResult || registration.localFields.some(field => field.type === 'file' && input[field.name]?.length);
    job.current = true;
    setError(''); setBusy(true); setResult(null);
    try {
      const processed = await engine.run(input, { signal });
      if (signal?.aborted || !isCurrent()) return { status: 'cancelled' };
      setDeferredPreview(Boolean(signal));
      setResult(processed ?? '');
      return engineResult(processed, privateResult);
    } catch (e) {
      if (signal?.aborted || !isCurrent()) return { status: 'cancelled' };
      const message = e?.message || String(e);
      setError(message);
      return { status: 'error', ...textResult(privateResult ? 'Processing failed. See the tool workspace for details.' : message) };
    } finally {
      if (isCurrent()) { job.current = false; setBusy(false); }
    }
  }

  function run(event) {
    event.preventDefault();
    if (reviewNotice && tool.slug === 'http-client' && !values.send) {
      setError('Review the request and enable sending before continuing.');
      return;
    }
    // Manual run supersedes any auto run in flight and always runs, even
    // for identical inputs (matters for random-output tools like UUID).
    abortRef.current?.abort();
    lastRunSig.current = '';
    setReviewNotice(false);
    void process(values);
  }

  useWebMcpTool(registration.definition, (input, signal) => {
    if (job.current) return { status: 'busy', message: 'A request is already in progress in this workspace.' };
    const local = Object.fromEntries(registration.localFields.map(field => [field.name, values[field.name]]));
    const next = { ...defaults(engine.fields), ...input, ...local };
    if (tool.slug === 'http-client') next.send = false;
    const missingFile = typeof engine.needsFile === 'function'
      ? Boolean(engine.needsFile(next))
      : registration.localFields.some(field =>
          field.type === 'file' && field.required !== false && !next[field.name]?.length);
    if (registration.alwaysReview || missingFile) {
      setValues(next);
      setError('');
      setResult(null);
      setReviewNotice(true);
      if (tool.slug === 'http-client') {
        return { status: 'needs_review', message: 'Request staged in the workspace with sending disabled. Ask the user to review the inputs, enable sending, and run the tool.' };
      }
      return missingFile
        ? { status: 'needs_input', message: 'Inputs staged in the workspace. Ask the user to select the required local files and run the tool.' }
        : { status: 'needs_review', message: 'Inputs staged in the workspace. Ask the user to review the inputs, enter any credentials if needed, and run the tool.' };
    }
    setReviewNotice(false);
    setValues(next);
    return process(next, signal);
  });

  const action = engine.action || (/^(image-convert|audio-converter|video-converter|universal-audio-converter|universal-video-converter)$/.test(tool.slug) ? 'Convert' : tool.slug === 'pdf-merge' ? 'Merge PDF' : tool.slug === 'pdf-split' ? 'Split PDF' : tool.slug === 'pdf-compress' || tool.slug === 'image-compress' ? 'Compress' : /generator|zip-create/.test(tool.slug) ? 'Generate' : 'Run again');

  return <div className="workspace-grid">
    <form className="panel stack" onSubmit={run}>
      <div className="section-title"><h2>Input</h2><button type="button" className="quiet" onClick={() => { abortRef.current?.abort(); lastRunSig.current = ''; setReviewNotice(false); setValues(defaults(engine.fields)); setResult(null); setError(''); }}>Reset</button></div>
      {reviewNotice && <WebMcpReview onCancel={() => setReviewNotice(false)}><p>Review the inputs, select any required files, then use the run button below.</p></WebMcpReview>}
      {engine.fields.map(field => <Field key={field.name} field={field} value={values[field.name]} notify={notify}
        change={value => { lastChangeKind.current = field.type === 'file' || field.type === 'select' || field.type === 'checkbox' || field.type === 'color' ? 'immediate' : 'debounced'; setValues(current => ({ ...current, [field.name]: value })); if (field.type === 'file' && value.length) remember(value); }}/>
      )}
      <div className="form-actions" style={{ flexWrap: 'wrap' }}>
        <button type="submit" className="btn accent" disabled={busy}>{busy ? 'Working…' : action} <ArrowRight size={16}/></button>
        {engine.preset && <button type="button" className="btn" disabled={busy} onClick={() => {
          if (job.current) return;
          const next = { ...values, ...engine.preset.values };
          abortRef.current?.abort();
          lastRunSig.current = '';
          setValues(next);
          setReviewNotice(false);
          void process(next);
        }}>{engine.preset.label}</button>}
      </div>
      {autoEnabled && <p className="muted auto-hint">Results update automatically as you edit — use the button to run again.</p>}
    </form>
    <section className="panel stack result-panel" aria-live="polite">
      <div className="section-title"><h2>Result</h2><span className="eyebrow"><i/> Browser-local</span></div>
      {error && <p className="error" role="alert">{error}</p>}
      {busy && <p className="muted">Processing on this device…</p>}
      {!busy && result === null && !error && <Empty icon={PackageOpen} title="Results appear here" copy={autoEnabled ? 'Choose a file or enter text — the result updates automatically.' : 'Enter your input, then use the button below.'}/>}
      {result !== null && (Array.isArray(result)
        ? tool.slug === 'image-viewer' && result.length > 0
          ? <ImageViewerResults files={result} notify={notify}/>
          : result.map((file, index) => <ResultFile key={file.name + index} file={file} deferredPreview={deferredPreview} notify={notify}/>)
        : <ResultText value={typeof result === 'string' ? result : JSON.stringify(result, null, 2)} notify={notify}/>)}
    </section>
  </div>;
}

function ImageViewerResults({ files, notify }) {
  const [position, setPosition] = useState(0);
  useEffect(() => setPosition(0), [files]);
  const index = Math.min(position, files.length - 1);
  function move(delta) {
    setPosition(value => Math.min(files.length - 1, Math.max(0, value + delta)));
  }
  return <section className="image-viewer-results" aria-label="Image preview" onKeyDown={event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (files.length < 2) return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  }}>
    {files.length > 1 && <div className="image-viewer-navigation">
      <button className="icon boxed" type="button" aria-label="Previous image" disabled={index === 0} onClick={() => move(-1)}><ArrowLeft size={16}/></button>
      <span>{index + 1} / {files.length}</span>
      <button className="icon boxed" type="button" aria-label="Next image" disabled={index === files.length - 1} onClick={() => move(1)}><ArrowRight size={16}/></button>
    </div>}
    <ResultFile file={files[index]} notify={notify} scrollPreview/>
  </section>;
}

function Field({ field, value, change, notify }) {
  const [dragOver, setDragOver] = useState(false);
  function reorder(from, to) {
    const next = [...value];
    [next[from], next[to]] = [next[to], next[from]];
    change(next);
  }
  async function pasteIntoField(event) {
    event.preventDefault();
    event.stopPropagation();
    const imageOnly = typeof field.accept === 'string' && field.accept.trim() !== '' && field.accept.split(',').every(t => t.trim().startsWith('image/') || /^\.(png|jpe?g|webp|gif|bmp|avif|svg|heic|heif|tiff?)$/i.test(t.trim()));
    try {
      const files = [];
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const [index, item] of items.entries()) {
          const type = item.types.find(v => v.startsWith('image/'))
            || (!imageOnly && item.types.find(v => v === 'application/pdf' || v === 'text/plain'));
          if (type) {
            const blob = await item.getType(type);
            const ext = type.startsWith('image/') ? type.slice(6).replace(/\+.*$/, '')
              : type === 'application/pdf' ? 'pdf'
              : (/^\s*[\[{]/.test(await blob.text()) ? 'json' : 'txt');
            files.push(new File([blob], `clipboard-${index + 1}.${ext}`, { type }));
          }
        }
      }
      if (!files.length && !imageOnly && navigator.clipboard?.readText) {
        const txt = await navigator.clipboard.readText();
        if (txt) {
          const isJson = /^\s*[\[{]/.test(txt);
          files.push(new File([txt], isJson ? 'clipboard.json' : 'clipboard.txt', { type: isJson ? 'application/json' : 'text/plain' }));
        }
      }
      if (files.length) {
        change(field.multiple ? [...(value || []), ...files] : files.slice(0, 1));
        notify?.(`Pasted ${files.length === 1 ? files[0].name : files.length + ' files'} from clipboard.`);
      } else {
        notify?.(imageOnly ? 'No image found in clipboard. Copy an image first or press Ctrl+V / Cmd+V.' : 'Clipboard is empty.');
      }
    } catch {
      notify?.('Press Ctrl+V / Cmd+V to paste, or drag and drop a file here.');
    }
  }
  const props = { name: field.name, id: 'field-' + field.name, required: field.required };
  if (field.type === 'file') return <div className="field">
    <div
      className={'file-picker' + (dragOver ? ' drag-over' : '')}
      onDragEnter={event => { if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return; event.preventDefault(); setDragOver(true); }}
      onDragOver={event => { if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return; event.preventDefault(); setDragOver(true); }}
      onDragLeave={event => { if (event.currentTarget.contains(event.relatedTarget)) return; setDragOver(false); }}
      onDrop={event => {
        event.preventDefault();
        if (event.nativeEvent) event.nativeEvent.__fieldHandled = true;
        setDragOver(false);
        const dropped = Array.from(event.dataTransfer?.files ?? []);
        if (!dropped.length) return;
        change(field.multiple ? [...(value || []), ...dropped] : dropped.slice(0, 1));
      }}>
      <label className="file-picker-trigger" htmlFor={props.id}>
        <FolderOpen size={22}/>
        <span>{field.label}</span>
        <small>{dragOver ? 'Drop to attach' : field.multiple ? 'Drop files, click to browse, or paste (Ctrl/Cmd+V)' : 'Drop a file, click to browse, or paste (Ctrl/Cmd+V)'}</small>
        <input {...props} required={false} type="file" accept={field.accept} multiple={field.multiple} webkitdirectory={field.directory ? '' : undefined} onChange={event => { change(Array.from(event.target.files)); event.target.value = ''; }}/>
      </label>
      <button type="button" className="btn file-paste-btn" onClick={pasteIntoField}><Clipboard size={14}/> Paste from clipboard</button>
    </div>
    {value?.length > 0 && <ul className="file-list">{value.map((file, index) => <li key={file.name + index}><File size={15}/><span>{file.name}</span><small>{bytes(file.size)}</small>
      {value.length > 1 && <div className="file-order">
        <button type="button" className="icon bare" disabled={index === 0} title="Move up" aria-label={'Move ' + file.name + ' up'} onClick={() => reorder(index, index - 1)}><ArrowUp size={14}/></button>
        <button type="button" className="icon bare" disabled={index === value.length - 1} title="Move down" aria-label={'Move ' + file.name + ' down'} onClick={() => reorder(index, index + 1)}><ArrowDown size={14}/></button>
      </div>}<button type="button" className="icon bare" aria-label={'Remove ' + file.name} onClick={() => change(value.filter((_, position) => position !== index))}><X size={15}/></button></li>)}</ul>}
  </div>;
  if (field.type === 'checkbox') return <label className="check"><input {...props} type="checkbox" checked={Boolean(value)} onChange={event => change(event.target.checked)}/>{field.label}</label>;
  return <label className="field" htmlFor={props.id}><span>{field.label}</span>
    {field.type === 'textarea' ? <textarea {...props} value={value} rows={field.rows || 7} spellCheck={false} placeholder={field.placeholder} onChange={event => change(event.target.value)}/>
      : field.type === 'select' ? <select {...props} value={value} onChange={event => change(event.target.value)}>{field.options.map(option => typeof option === 'string' || typeof option === 'number' ? <option key={option}>{option}</option> : <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      : <input {...props} type={field.type} value={value} min={field.min} max={field.max} step={field.type === 'number' ? field.step || 'any' : undefined} placeholder={field.placeholder} onChange={event => change(field.type === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value)}/>}
  </label>;
}

export function saveDownload(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function copyText(value, notify) {
  try { await navigator.clipboard.writeText(value); notify?.('Copied to clipboard.'); }
  catch { notify?.('Clipboard access is unavailable. Select the result to copy it.'); }
}
function ResultFile({ file, deferredPreview, notify, scrollPreview = false }) {
  const [url, setUrl] = useState('');
  const [readyPreview, setReadyPreview] = useState(null);
  const imageViewport = useRef(null);
  const type = file.blob?.type || '';
  const srcdoc = file.html == null ? '' : '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; script-src ' +
    (file.scripts ? "\'unsafe-inline\'" : "\'none\'") + '; base-uri \'none\'; form-action \'none\'">' +
    String(file.html).replace(/<meta\b[^>]*>/gi, '');
  useEffect(() => {
    if (!srcdoc || !deferredPreview) return;
    // Let Chrome deliver the WebMCP response before navigating the sandboxed iframe.
    const timer = setTimeout(() => setReadyPreview(file), 50);
    return () => clearTimeout(timer);
  }, [srcdoc, deferredPreview, file]);
  useEffect(() => {
    imageViewport.current?.scrollTo(0, 0);
    setUrl('');
    if (!file.blob || !(type.startsWith('image/') || type.startsWith('video/') || type.startsWith('audio/') || type === 'application/pdf')) return;
    const url = URL.createObjectURL(file.blob);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file.blob, type]);
  const preview = typeof file.preview === 'string' && /^(data:image\/|blob:)/.test(file.preview) ? file.preview : '';
  const image = (preview || (url && file.preview !== false && type.startsWith('image/'))) &&
    <img className="output-preview" src={preview || url} alt={file.name || 'Result preview'}/>;
  return <div className="output">
    {srcdoc && (!deferredPreview || readyPreview === file) && <iframe className="safe-preview" title={file.name || 'Preview'} sandbox={file.scripts ? 'allow-scripts' : ''} srcDoc={srcdoc}/>}
    {image && (scrollPreview ? <div className="image-viewer-viewport" tabIndex={0} aria-label="Scrollable image" ref={imageViewport}>{image}</div> : image)}
    {url && type.startsWith('audio/') && <audio src={url} controls/>}
    {url && type.startsWith('video/') && <video src={url} controls/>}
    {url && type === 'application/pdf' && <object data={url} type={type} className="pdf-preview" aria-label={file.name}/>}
    {file.text != null && <ResultText value={String(file.text)} notify={notify}/>}
    {file.blob && <button type="button" className="btn" onClick={() => saveDownload(file.name || 'result', file.blob)}><ArrowDownToLine size={17}/> {file.name || 'Download'} <small>{bytes(file.blob.size)}</small></button>}
  </div>;
}
function ResultText({ value, notify }) {
  return <div className="text-result"><pre>{value === '' ? '(empty result)' : value}</pre>
    <button className="btn" type="button" onClick={() => copyText(value, notify)}><Copy size={14}/> Copy</button></div>;
}

if (import.meta.env.PROD && location.origin === new URL(SITE_URL).origin) {
  inject({
    beforeSend(event) {
      const { origin, pathname } = new URL(event.url, location.origin);
      return { ...event, url: origin + pathname };
    },
  }, import.meta.env.VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG);
}

createRoot(document.getElementById('root')).render(<App/>);

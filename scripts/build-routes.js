import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { APP_NAME, APP_TAGLINE, SITE_URL, SOURCE_URL } from '../src/brand.js';
import { allTools, byCategory, categories, toolsBySlug, toolUrl } from '../src/catalog.js';

const dist = new URL('../dist/', import.meta.url);
const template = await readFile(new URL('index.html', dist), 'utf8');
const site = new URL((process.env.GUMBALLZ_SITE_URL || SITE_URL).replace(/\/?$/, '/'));
const base = (process.env.GUMBALLZ_ASSET_BASE || '/').replace(/\/$/, '');
const preview = process.env.VERCEL_ENV === 'preview';
const urlFor = path => new URL(path.slice(1), site).href;
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const describe = value => /[.!?]$/.test(value) ? value : value + '.';
const card = urlFor('/gumballz-share-card.png');
const home = {
  path: '/',
  name: APP_NAME,
  title: APP_NAME + ' · Browser-local tools',
  description: 'Open-source browser tools for images, PDFs, audio, video, data, text and development. Process files locally on your device.',
};
const categoryPages = Object.entries(categories).map(([id, [name, description]]) => ({
  path: '/' + id + '/',
  name: name + ' tools',
  description,
  links: [...new Set(byCategory[id].map(tool => tool.slug))].map(slug => ({
    name: toolsBySlug[slug].name,
    path: toolUrl(slug),
  })),
}));
const toolPages = allTools.map(tool => ({
  path: toolUrl(tool.slug),
  name: tool.name,
  description: describe(tool.description),
  tool,
}));
const info = [
  { path: '/privacy/', name: 'Privacy', description: 'How GumballZ processes tool inputs, stores browser settings and measures website traffic.' },
  { path: '/donate/', name: 'Donate', description: 'Support GumballZ — keep the free, browser-local tools running.' },
  { path: '/about/', name: 'About this project', description: 'Learn about GumballZ, an independent open-source toolbox with local processing and optional WebMCP support.' },
];
const localPages = [
  { path: '/recent/', name: 'Recent files', description: 'View your recent files on this device.', noindex: true },
  { path: '/favorites/', name: 'Favorites', description: 'Open the tools you have saved on this device.', noindex: true },
  { path: '/settings/', name: 'Settings', description: 'Manage appearance and locally saved browser data.', noindex: true },
];
const notFound = { name: 'Page not found', description: 'Browse the GumballZ toolbox to find a page or tool.', noindex: true };
const publicPages = [home, ...categoryPages, ...toolPages, ...info];
const htmlLink = ({ name, path }) => '<a href="' + escape(base + path) + '">' + escape(name) + '</a>';

function pageHtml(page) {
  const { path, name, description, tool } = page;
  const title = page.title || name + ' · ' + APP_NAME;
  const canonical = path && urlFor(path);
  const links = page === home ? categoryPages : page.links;
  const summary = page === home
    ? '<p>Browse the tools below or read the ' + htmlLink({ name: 'guide for AI agents', path: '/llms.txt' }) + '.</p>'
    : tool ? '<p>' + escape(APP_TAGLINE) + '</p>' : '';
  const fallback = '<main class="shell"><h1>' + escape(name) + '</h1><p>' + escape(description) + '</p>' + summary +
    (links ? '<ul>' + links.map(link => '<li>' + htmlLink(link) + '</li>').join('') + '</ul>' : '<p>' + htmlLink(home) + '</p>') +
    '</main>';
  const data = { '@type': page === home ? 'WebSite' : 'WebPage', name, url: canonical, description, image: card };
  const tags = [
    ...(canonical ? [
      '<link rel="canonical" href="' + escape(canonical) + '" />',
      '<meta property="og:url" content="' + escape(canonical) + '" />',
    ] : []),
    '<meta property="og:type" content="website" />',
    '<meta name="twitter:title" content="' + escape(title) + '" />',
    '<meta name="twitter:description" content="' + escape(description) + '" />',
    '<meta name="twitter:image" content="' + escape(card) + '" />',
    '<meta name="twitter:image:alt" content="The GumballZ mascot waving" />',
    ...(page.noindex || preview ? ['<meta name="robots" content="noindex" />'] : []),
    ...(page.noindex ? [] : ['<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', ...data }).replaceAll('<', '\\u003c') + '</script>']),
  ];
  return template
    .replace(/<title>.*?<\/title>/, () => '<title>' + escape(title) + '</title>')
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*/g, (_, prefix) => prefix + escape(description))
    .replace(/(<meta property="og:title" content=")[^"]*/, (_, prefix) => prefix + escape(title))
    .replace(/(<meta property="og:image" content=")[^"]*/, (_, prefix) => prefix + escape(card))
    .replace('</head>', () => '  ' + tags.join('\n    ') + '\n  </head>')
    .replace('<div id="root"></div>', () => '<div id="root">' + fallback + '</div>');
}

const recommended = ['image-compress', 'pdf-merge', 'json-formatter', 'csv-studio', 'word-counter'];
const markdownLink = page => '- [' + page.name + '](' + urlFor(page.path) + '): ' + page.description;
const llms = [
  '# ' + APP_NAME,
  '',
  '> ' + home.description,
  '',
  'GumballZ is an MIT-licensed web app. Its file tools read inputs and download outputs in the browser. The opt-in HTTP Client can send requests to a destination supplied by the user.',
  '',
  'To use a tool, open its workspace in a browser. On the public site, Chrome 149–162 enables native WebMCP (`document.modelContext`) automatically via Chrome’s WebMCP Origin Trial—no Chrome flags needed. External agents (such as OpenCode, Claude Code, Codex, or Cursor) can connect using `chrome-devtools-mcp@latest` with `--categoryExperimentalWebmcp` (plus `--autoConnect` and `chrome://inspect/#remote-debugging` to attach to an already-open Chrome; add `--enable-features=WebMCP` only on browsers outside the Origin Trial), or Playwright MCP launched with `--enable-features=WebMCP`.',
  '',
  'In a WebMCP-capable session, use the connector’s native WebMCP commands (`list_webmcp_tools` and `execute_webmcp_tool`, or exposed `webmcp_*` tools) or `getTools()` / `executeTool()` on `document.modelContext ?? navigator.modelContext`. On the homepage, call `find_tools` to search the catalog and `open_tool` to open a workspace in the same tab, then re-list tools (take a fresh snapshot or navigate directly to the returned tool URL if the connector does not refresh dynamically) and inspect the registered `inputSchema`. Ask the user to select files and enter credentials in the workspace.',
  '',
  'Only at the user’s request, call `raise_issue` on any page with `title`, `description`, optional `kind` (`tool_request`, `bug`, or `general`) and optional public `reference_url`. Omit private details. On `needs_review`, leave the editable draft for the user to review and submit on GitHub. No issue has been posted.',
  '',
  '## Start here',
  '',
  markdownLink(home),
  ...recommended.map(slug => markdownLink(toolPages.find(page => page.path === toolUrl(slug)))),
  '',
  '## Tool categories',
  '',
  ...categoryPages.map(markdownLink),
  '',
  '## Optional',
  '',
  '- [Sitemap](' + urlFor('/sitemap.xml') + '): Direct links to all public tools and categories.',
  '- [Source code](' + SOURCE_URL + '): MIT-licensed source and setup instructions.',
  ...info.map(markdownLink),
  '',
].join('\n');
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...publicPages.map(page => '  <url><loc>' + escape(urlFor(page.path)) + '</loc></url>'),
  '</urlset>',
  '',
].join('\n');
const robots = 'User-agent: *\nAllow: /\n\nSitemap: ' + urlFor('/sitemap.xml') + '\n';

await Promise.all([
  ...[...publicPages, ...localPages].map(async page => {
    const folder = new URL(page.path.slice(1), dist);
    await mkdir(folder, { recursive: true });
    await writeFile(new URL('index.html', folder), pageHtml(page));
  }),
  writeFile(new URL('404.html', dist), pageHtml(notFound)),
  writeFile(new URL('robots.txt', dist), robots),
  writeFile(new URL('sitemap.xml', dist), sitemap),
  writeFile(new URL('llms.txt', dist), llms),
]);
console.log('Generated ' + (publicPages.length + localPages.length - 1) + ' direct-entry pages plus sitemap.xml, robots.txt and llms.txt.');

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { allTools, categories } from '../src/catalog.js';

const dist = new URL('../dist/', import.meta.url);
const readDist = path => readFile(new URL(path, dist), 'utf8');

function extractJsonLd(html) {
  const match = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, 'Expected JSON-LD script tag');
  return JSON.parse(match[1]);
}

test('robots.txt explicitly allows AI crawlers and references sitemap and catalogs', async () => {
  const robots = await readDist('robots.txt');
  for (const bot of ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended']) {
    assert.ok(robots.includes(`User-agent: ${bot}`), `Missing ${bot} in robots.txt`);
  }
  assert.ok(robots.includes('Disallow: /settings/'));
  assert.ok(robots.includes('Sitemap: https://gumballz-tools.vercel.app/sitemap.xml'));
  assert.ok(robots.includes('/llms-full.txt'));
});

test('sitemap.xml includes all tools, categories, discovery files, and lastmod', async () => {
  const xml = await readDist('sitemap.xml');
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.ok(locs.length >= allTools.length + Object.keys(categories).length + 6);
  assert.ok(locs.includes('https://gumballz-tools.vercel.app/'));
  assert.ok(locs.includes('https://gumballz-tools.vercel.app/llms.txt'));
  assert.ok(locs.includes('https://gumballz-tools.vercel.app/llms-full.txt'));
  assert.ok(locs.includes('https://gumballz-tools.vercel.app/tools.json'));
  assert.ok(locs.includes('https://gumballz-tools.vercel.app/tools/pdf-doc-signer/'));
  assert.ok(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(xml));
  assert.ok(!xml.includes('/settings/'));
});

test('llms.txt, llms-full.txt, and tools.json expose the full tool catalog', async () => {
  const [llms, full, rawJson] = await Promise.all([
    readDist('llms.txt'),
    readDist('llms-full.txt'),
    readDist('tools.json'),
  ]);
  assert.ok(llms.includes(String(allTools.length)));
  assert.ok(llms.includes('/llms-full.txt'));
  assert.ok(llms.includes('/tools.json'));

  for (const sample of ['pdf-merge', 'pdf-doc-signer', 'latex-editor', 'password-kdf-hasher', 'dicom-metadata-viewer', 'local-whiteboard']) {
    assert.ok(full.includes(`/tools/${sample}/`), `llms-full.txt missing ${sample}`);
  }

  const catalog = JSON.parse(rawJson);
  assert.equal(catalog.toolCount, allTools.length);
  assert.equal(catalog.tools.length, allTools.length);
  assert.equal(catalog.categoryCount, Object.keys(categories).length);
  assert.ok(catalog.tools.every(t => t.slug && t.webMcpTool && t.url.startsWith('https://')));
});

test('homepage, category, tool, and noindex pages emit rich JSON-LD and semantic HTML', async () => {
  const [homeHtml, pdfCatHtml, toolHtml, settingsHtml, notFoundHtml] = await Promise.all([
    readDist('index.html'),
    readDist('pdf/index.html'),
    readDist('tools/pdf-merge/index.html'),
    readDist('settings/index.html'),
    readDist('404.html'),
  ]);

  const homeLd = extractJsonLd(homeHtml);
  const homeTypes = homeLd['@graph'].map(n => n['@type']);
  assert.ok(homeTypes.includes('WebSite'));
  assert.ok(homeTypes.includes('Organization'));
  assert.ok(homeTypes.includes('SoftwareApplication'));
  assert.ok(homeTypes.includes('FAQPage'));
  assert.ok(homeHtml.includes('rel="alternate" type="text/plain" title="LLMs Full Catalog"'));
  assert.ok(homeHtml.includes('content="index, follow, max-image-preview:large'));

  const catLd = extractJsonLd(pdfCatHtml);
  const catTypes = catLd['@graph'].map(n => n['@type']);
  assert.ok(catTypes.includes('CollectionPage'));
  assert.ok(catTypes.includes('BreadcrumbList'));
  assert.ok(catTypes.includes('ItemList'));

  const toolLd = extractJsonLd(toolHtml);
  const toolTypes = toolLd['@graph'].map(n => n['@type']);
  assert.ok(toolTypes.includes('WebApplication'));
  assert.ok(toolTypes.includes('BreadcrumbList'));
  assert.ok(toolHtml.includes('WebMCP tool name: <code>pdf_merge</code>'));
  assert.ok(toolHtml.includes('Related PDF tools'));

  assert.ok(settingsHtml.includes('content="noindex, nofollow"'));
  assert.ok(!settingsHtml.includes('application/ld+json'));
  assert.ok(notFoundHtml.includes('content="noindex, nofollow"'));
});

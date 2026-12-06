import mermaid from 'mermaid';
import DOMPurify from 'dompurify';

const start = /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline)(?=\s|$)/;
const fragment = /^#[\w.-]+$/;
const localUrl = /url\(\s*(['"]?)#[\w.-]+\1\s*\)/gi;

function cleanCss(value) {
  const withoutFragments = value.replace(localUrl, '');
  return !/(?:url|src|(?:-webkit-)?image-set|image|cross-fade)\s*\(|@(?:import|font-face)|\/\*|\\/i.test(withoutFragments);
}

function exportSvg(raw, theme) {
  const sanitized = DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['a', 'script', 'foreignObject', 'image', 'animate', 'animateMotion', 'animateTransform', 'set'],
    KEEP_CONTENT: false,
  });
  const doc = new DOMParser().parseFromString(sanitized, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('The rendered diagram could not be exported.');
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    if (element.localName === 'style' && !cleanCss(element.textContent)) {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) {
      const { localName, value } = attribute;
      if ((localName === 'href' && !fragment.test(value)) || localName === 'src' ||
          ((localName === 'style' || /url\s*\(/i.test(value)) && !cleanCss(value))) {
        element.removeAttributeNode(attribute);
      }
    }
  }
  const [x, y, width, height] = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('The diagram has no visible area.');
  }
  svg.removeAttribute('style');
  svg.setAttribute('width', String(Math.ceil(width)));
  svg.setAttribute('height', String(Math.ceil(height)));
  if (theme === 'dark') {
    const background = doc.createElementNS(svg.namespaceURI, 'rect');
    for (const [name, value] of Object.entries({ x, y, width, height, fill: '#1f2020' })) {
      background.setAttribute(name, String(value));
    }
    const firstGraphic = [...svg.children].find(element => !['title', 'desc', 'style', 'defs'].includes(element.localName));
    svg.insertBefore(background, firstGraphic ?? null);
  }
  return { markup: new XMLSerializer().serializeToString(svg), width: Math.ceil(width), height: Math.ceil(height) };
}

window.addEventListener('message', async event => {
  if (event.source !== window.parent || event.origin !== location.origin || !event.ports[0]) return;
  const port = event.ports[0];
  try {
    const { input, theme, sequenceOnly } = event.data;
    const source = input.split(/\r?\n/).filter(line => !line.trimStart().startsWith('%%')).join('\n').trim();
    if (input.includes('%%{') || source.startsWith('---')) throw new Error('Use the theme selector to configure this diagram. Configuration blocks are unsupported.');
    if (!start.test(source) || (sequenceOnly && !/^sequenceDiagram(?=\s|$)/.test(source))) {
      throw new Error(sequenceOnly ? 'Start with sequenceDiagram.' : 'Enter a supported Mermaid diagram, such as a flowchart, sequence, class, state, ER, Gantt or pie diagram.');
    }
    if (/^\s*(?:click|link|links)\b/im.test(source) || /@\{[^}]*\bimg\s*:/i.test(source)) {
      throw new Error('Remove diagram links, callbacks and embedded images before rendering.');
    }
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      maxTextSize: 25000,
      maxEdges: 300,
      theme,
    });
    const { svg } = await mermaid.render('diagram', source);
    port.postMessage(exportSvg(svg, theme));
  } catch (error) {
    port.postMessage({ error: (error.message || error.str || String(error)).slice(0, 1000) });
  } finally {
    port.close();
  }
});

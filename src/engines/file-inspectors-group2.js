import JSZip from 'jszip';
import { area, text, pick, flag, files, pretty, utf, fromUtf, bytes } from './common.js';

// ============================================================================
// 1. EPUB Reader, Validator & Converter (jszip)
// ============================================================================
function stripHtmlTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n${'#'.repeat(Number(n))} ${t.replace(/<[^>]+>/g, '').trim()}\n`)
    .replace(/<(?:p|div|li|br)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function resolveZipPath(baseDir, href) {
  const cleanHref = String(href || '').split('#')[0].split('?')[0];
  const joined = cleanHref.startsWith('/') ? cleanHref.slice(1) : (baseDir + cleanHref);
  const parts = [];
  for (const seg of joined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function xmlTag(xml, tagName) {
  const m = new RegExp(`<(?:[a-z0-9]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9]+:)?${tagName}>`, 'i').exec(xml);
  return m ? decodeXmlEntities(m[1].replace(/<[^>]+>/g, '').trim()) : '';
}

async function buildEpubFromMarkdown(mdText, title = 'Local Book', author = 'Unknown') {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
  const chapters = mdText.split(/\n(?=# )/).map((c) => c.trim()).filter(Boolean);
  const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const manifestItems = [];
  const spineItems = [];
  chapters.forEach((ch, idx) => {
    const id = `ch${idx + 1}`;
    const fname = `${id}.xhtml`;
    const body = ch.split(/\n\n+/).map((p) => {
      if (p.startsWith('# ')) return `<h1>${esc(p.slice(2))}</h1>`;
      if (p.startsWith('## ')) return `<h2>${esc(p.slice(3))}</h2>`;
      return `<p>${esc(p)}</p>`;
    }).join('\n');
    zip.file(`OEBPS/${fname}`, `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${esc(title)}</title></head><body>${body}</body></html>`);
    manifestItems.push(`<item id="${id}" href="${fname}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
  });
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:${crypto.randomUUID()}</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>${esc(author)}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>${manifestItems.join('')}</manifest>
  <spine>${spineItems.join('')}</spine>
</package>`);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
}

const epubReaderConverter = {
  fields: [
    pick('action', 'Action', ['Inspect & Validate EPUB', 'Extract EPUB to Markdown', 'Create EPUB from Markdown']),
    files('files', 'Choose local .epub file (for Inspect / Extract modes)', '.epub,application/epub+zip', false, false),
    area('markdown', 'Markdown content (for Create EPUB mode)', '# Chapter 1\n\nWelcome to your locally generated EPUB book.'),
    text('bookTitle', 'Book title (for Create EPUB mode)', 'My Local Book'),
    text('bookAuthor', 'Author (for Create EPUB mode)', 'GumballZ'),
  ],
  needsFile: (v) => v.action !== 'Create EPUB from Markdown' && !v.files?.length,
  async run({ action, files: fl, markdown, bookTitle, bookAuthor }) {
    if (action === 'Create EPUB from Markdown') {
      if (!markdown?.trim()) throw new Error('Enter Markdown text to build an EPUB.');
      const blob = await buildEpubFromMarkdown(markdown, bookTitle || 'My Local Book', bookAuthor || 'GumballZ');
      return [{ name: `${(bookTitle || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.epub`, blob, text: `Created valid EPUB (${bytes(blob.size)}).` }];
    }
    if (!fl?.length) throw new Error('Choose a local .epub file.');
    const zip = await JSZip.loadAsync(await fl[0].arrayBuffer());
    const issues = [];
    const mimetypeEntry = zip.file('mimetype');
    if (!mimetypeEntry) issues.push('Missing required "mimetype" entry.');
    else if ((await mimetypeEntry.async('text')).trim() !== 'application/epub+zip') issues.push('Invalid mimetype value (expected "application/epub+zip").');

    const containerEntry = zip.file('META-INF/container.xml');
    if (!containerEntry) throw new Error('Invalid EPUB: missing META-INF/container.xml.');
    const containerXml = await containerEntry.async('text');
    const opfPath = /full-path="([^"]+)"/i.exec(containerXml)?.[1];
    if (!opfPath || !zip.file(opfPath)) throw new Error('Invalid EPUB: OPF package file not found.');
    const opfXml = await zip.file(opfPath).async('text');
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

    const manifest = new Map();
    for (const m of opfXml.matchAll(/<item\b[^>]*>/gi)) {
      const id = /\bid="([^"]+)"/i.exec(m[0])?.[1];
      const href = /\bhref="([^"]+)"/i.exec(m[0])?.[1];
      const mediaType = /\bmedia-type="([^"]+)"/i.exec(m[0])?.[1];
      if (id && href) manifest.set(id, { href: decodeURIComponent(href), mediaType });
    }
    const spineIds = [...opfXml.matchAll(/<itemref\b[^>]*idref="([^"]+)"/gi)].map((m) => m[1]);
    const chapters = [];
    for (const id of spineIds) {
      const item = manifest.get(id);
      if (!item) { issues.push(`Spine references missing manifest item "${id}".`); continue; }
      const fullPath = resolveZipPath(opfDir, item.href);
      const entry = zip.file(fullPath);
      if (!entry) { issues.push(`Missing chapter file "${fullPath}".`); continue; }
      const textBody = stripHtmlTags(await entry.async('text'));
      chapters.push({ id, path: fullPath, words: textBody.split(/\s+/).filter(Boolean).length, text: textBody });
    }

    if (action === 'Extract EPUB to Markdown') {
      const md = chapters.map((c) => c.text).join('\n\n---\n\n');
      return [{ name: fl[0].name.replace(/\.epub$/i, '') + '.md', blob: new Blob([md], { type: 'text/markdown;charset=utf-8' }), text: md.slice(0, 1200) }];
    }

    return pretty({
      valid: issues.length === 0,
      title: xmlTag(opfXml, 'title') || fl[0].name,
      creator: xmlTag(opfXml, 'creator') || 'Unknown',
      language: xmlTag(opfXml, 'language') || 'Unknown',
      publisher: xmlTag(opfXml, 'publisher') || '',
      chapterCount: chapters.length,
      totalWords: chapters.reduce((n, c) => n + c.words, 0),
      issues,
      chapters: chapters.map(({ id, path, words }) => ({ id, path, words })),
    });
  },
};

// ============================================================================
// 2. Outlook .msg & winmail.dat (TNEF) Binary Opener
// ============================================================================
function parseTnef(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 15 || dv.getUint32(0, true) !== 0x223e9f78) {
    throw new Error('Not a valid TNEF (winmail.dat) file — missing 0x223E9F78 signature or truncated header.');
  }
  let pos = 6; // skip 4-byte signature + 2-byte legacy key
  let subject = '', bodyText = '';
  const attachments = [];
  let curAtt = null;
  let attrCount = 0;

  while (pos < data.length) {
    if (pos + 9 > data.length) {
      throw new Error(`Truncated TNEF attribute header at byte ${pos} (${data.length - pos} byte(s) remaining).`);
    }
    const level = data[pos++];
    if (level !== 1 && level !== 2) {
      throw new Error(`Invalid TNEF attribute level 0x${level.toString(16)} at byte ${pos - 1}.`);
    }
    const id = dv.getUint16(pos, true); pos += 2;
    const attrType = dv.getUint16(pos, true); pos += 2;
    const len = dv.getUint32(pos, true); pos += 4;
    if (pos + len + 2 > data.length) {
      throw new Error(`Truncated TNEF attribute 0x${id.toString(16)}: declared ${len} bytes + 2-byte checksum, only ${data.length - pos} bytes remaining.`);
    }
    const val = data.slice(pos, pos + len);
    pos += len + 2; // skip 2-byte checksum
    attrCount++;
    const attrId = id;
    if (level === 1) {
      if (attrId === 0x8004) subject = fromUtf(val).replace(/\0+$/, '');
      else if (attrId === 0x800c) bodyText = fromUtf(val).replace(/\0+$/, '');
    } else if (level === 2) {
      if (attrId === 0x800f) { // attAttachData
        curAtt ||= { name: `attachment-${attachments.length + 1}.bin`, data: null };
        curAtt.data = val;
        attachments.push(curAtt);
        curAtt = null;
      } else if (attrId === 0x8010) { // attAttachTitle
        curAtt ||= { name: '', data: null };
        curAtt.name = fromUtf(val).replace(/\0+$/, '');
      }
    }
    void attrType;
  }
  if (!attrCount) throw new Error('TNEF file contains no attributes.');
  return { format: 'TNEF (winmail.dat)', subject, bodyText, attachments };
}

function parseCfbfMsg(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // CFBF magic: D0 CF 11 E0 A1 B1 1A E1
  if (data.length < 512 || dv.getUint32(0, false) !== 0xd0cf11e0 || dv.getUint32(4, false) !== 0xa1b11ae1) {
    throw new Error('Not a valid OLE2/CFBF Outlook .msg file.');
  }
  const ENDOFCHAIN = 0xfffffffe;
  const FREESECT = 0xffffffff;
  const sectorShift = dv.getUint16(30, true);
  const miniSectorShift = dv.getUint16(32, true);
  if (sectorShift < 9 || sectorShift > 16 || miniSectorShift < 4 || miniSectorShift > sectorShift) {
    throw new Error('Invalid CFBF sector shift parameters.');
  }
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = dv.getUint32(48, true);
  const miniStreamCutoff = dv.getUint32(56, true) || 4096;
  const firstMiniFatSector = dv.getUint32(60, true);
  const numMiniFatSectors = dv.getUint32(64, true);
  const firstDifatSector = dv.getUint32(68, true);
  const numDifatSectors = dv.getUint32(72, true);

  const sectorOffset = (sec) => (sec + 1) * sectorSize;
  const totalSectors = Math.floor((data.length - sectorSize) / sectorSize);

  // Collect FAT sector IDs from header DIFAT (109 entries) + extended DIFAT chain
  const fatSectors = [];
  for (let i = 0; i < 109; i++) {
    const s = dv.getUint32(76 + i * 4, true);
    if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
  }
  let difatSec = firstDifatSector;
  const visitedDifat = new Set();
  for (let d = 0; d < numDifatSectors && difatSec !== ENDOFCHAIN && difatSec !== FREESECT && !visitedDifat.has(difatSec); d++) {
    visitedDifat.add(difatSec);
    const off = sectorOffset(difatSec);
    if (off + sectorSize > data.length) break;
    const perSec = (sectorSize / 4) - 1;
    for (let i = 0; i < perSec; i++) {
      const s = dv.getUint32(off + i * 4, true);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    difatSec = dv.getUint32(off + perSec * 4, true);
  }

  // Build FAT table
  const entriesPerSec = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * entriesPerSec);
  fatSectors.forEach((sec, idx) => {
    const off = sectorOffset(sec);
    if (off + sectorSize <= data.length) {
      for (let i = 0; i < entriesPerSec; i++) {
        fat[idx * entriesPerSec + i] = dv.getUint32(off + i * 4, true);
      }
    }
  });

  const readChain = (startSec, maxBytes = Infinity) => {
    if (startSec === ENDOFCHAIN || startSec === FREESECT) return new Uint8Array(0);
    const chunks = [];
    const seen = new Set();
    let sec = startSec;
    let total = 0;
    while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < totalSectors && !seen.has(sec) && total < maxBytes) {
      seen.add(sec);
      const off = sectorOffset(sec);
      if (off + sectorSize > data.length) break;
      const take = Math.min(sectorSize, maxBytes - total);
      chunks.push(data.slice(off, off + take));
      total += take;
      sec = sec < fat.length ? fat[sec] : ENDOFCHAIN;
    }
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  };

  const decodeUtf16 = (bytesArr) => {
    let s = '';
    for (let i = 0; i + 1 < bytesArr.length; i += 2) {
      const ch = bytesArr[i] | (bytesArr[i + 1] << 8);
      if (ch === 0) break;
      s += String.fromCharCode(ch);
    }
    return s;
  };

  // Read Directory stream via FAT chain
  const dirBytes = readChain(firstDirSector, 16 * 1024 * 1024);
  const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const entries = [];
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = dirDv.getUint16(off + 64, true);
    const type = dirBytes[off + 66];
    if (!type || nameLen < 2 || nameLen > 64) continue;
    const name = decodeUtf16(dirBytes.slice(off, off + nameLen));
    const startSec = dirDv.getUint32(off + 116, true);
    const size = dirDv.getUint32(off + 120, true);
    entries.push({ name, type, startSec, size });
  }

  // Build MiniFAT + Root Entry MiniStream for streams smaller than miniStreamCutoff
  const rootEntry = entries.find((e) => e.type === 5);
  const miniStream = rootEntry && rootEntry.size > 0
    ? readChain(rootEntry.startSec, rootEntry.size)
    : new Uint8Array(0);
  const miniFatBytes = numMiniFatSectors > 0 && firstMiniFatSector !== ENDOFCHAIN && firstMiniFatSector !== FREESECT
    ? readChain(firstMiniFatSector, numMiniFatSectors * sectorSize)
    : new Uint8Array(0);
  const miniFatDv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat = new Uint32Array(Math.floor(miniFatBytes.length / 4));
  for (let i = 0; i < miniFat.length; i++) miniFat[i] = miniFatDv.getUint32(i * 4, true);

  const readMiniChain = (startSec, size) => {
    if (startSec === ENDOFCHAIN || startSec === FREESECT || !miniStream.length) return new Uint8Array(0);
    const out = new Uint8Array(size);
    const seen = new Set();
    let sec = startSec;
    let written = 0;
    const maxMiniSectors = Math.floor(miniStream.length / miniSectorSize);
    while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < maxMiniSectors && !seen.has(sec) && written < size) {
      seen.add(sec);
      const off = sec * miniSectorSize;
      const take = Math.min(miniSectorSize, size - written, miniStream.length - off);
      if (take <= 0) break;
      out.set(miniStream.subarray(off, off + take), written);
      written += take;
      sec = sec < miniFat.length ? miniFat[sec] : ENDOFCHAIN;
    }
    return out.subarray(0, written);
  };

  const readEntryBytes = (entry) => {
    if (!entry || entry.size === 0) return new Uint8Array(0);
    if (entry.type !== 2) return new Uint8Array(0);
    if (entry.size < miniStreamCutoff) return readMiniChain(entry.startSec, entry.size);
    return readChain(entry.startSec, entry.size);
  };

  const readStreamText = (propPrefix) => {
    const e = entries.find((x) => x.type === 2 && x.name.toLowerCase().startsWith(propPrefix.toLowerCase()));
    if (!e || e.size === 0) return '';
    const slice = readEntryBytes(e);
    if (!slice.length) return '';
    return e.name.toLowerCase().endsWith('001f') ? decodeUtf16(slice) : fromUtf(slice).replace(/\0+$/, '');
  };

  return {
    format: 'Outlook OLE2 (.msg)',
    subject: readStreamText('__substg1.0_0037'),
    senderName: readStreamText('__substg1.0_0C1A'),
    senderEmail: readStreamText('__substg1.0_0C1F'),
    bodyText: readStreamText('__substg1.0_1000'),
    directoryEntries: entries.length,
    attachments: [],
  };
}

const msgTnefOpener = {
  fields: [
    files('files', 'Choose a local winmail.dat (TNEF) or Outlook .msg file', '.dat,.tnef,.msg'),
    flag('extractAttachments', 'Download extracted attachments (for TNEF)', true),
  ],
  async run({ files: fl, extractAttachments }) {
    if (!fl?.length) throw new Error('Choose a local winmail.dat or Outlook .msg file.');
    const data = new Uint8Array(await fl[0].arrayBuffer());
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const parsed = dv.getUint32(0, true) === 0x223e9f78 ? parseTnef(data) : parseCfbfMsg(data);

    const summary = pretty({
      file: fl[0].name,
      format: parsed.format,
      subject: parsed.subject || '(none)',
      ...(parsed.senderName ? { sender: `${parsed.senderName} <${parsed.senderEmail || ''}>` } : {}),
      bodyPreview: (parsed.bodyText || '').slice(0, 600),
      attachments: parsed.attachments.map((a) => ({ name: a.name, size: bytes(a.data?.length || 0) })),
    });

    if (extractAttachments && parsed.attachments.length) {
      return [
        { name: `${fl[0].name}-summary.json`, blob: new Blob([summary], { type: 'application/json' }), text: summary },
        ...parsed.attachments.map((a) => ({ name: a.name || 'attachment.bin', blob: new Blob([a.data]) })),
      ];
    }
    return summary;
  },
};

// ============================================================================
// 3. CAD (DXF) & 3D Printer G-Code Inspector + 2D SVG Toolpath Preview
// ============================================================================
function parseDxf(raw) {
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const layers = new Set();
  const entities = [];
  let inEntities = false;
  let cur = null;

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i], val = lines[i + 1];
    if (code === '2' && val === 'ENTITIES') { inEntities = true; continue; }
    if (code === '0' && val === 'ENDSEC' && inEntities) { if (cur) entities.push(cur); break; }
    if (!inEntities) continue;
    if (code === '0') {
      if (cur) entities.push(cur);
      cur = { type: val, layer: '0', pts: [], flags: 0 };
    } else if (cur) {
      if (code === '8') { cur.layer = val; layers.add(val); }
      else if (code === '10') cur.x1 = Number(val);
      else if (code === '20') cur.y1 = Number(val);
      else if (code === '11') cur.x2 = Number(val);
      else if (code === '21') cur.y2 = Number(val);
      else if (code === '40') cur.r = Number(val);
      else if (code === '70') cur.flags = Number(val) || 0;
      if (cur.type === 'LWPOLYLINE' && code === '20' && cur.x1 !== undefined) {
        cur.pts.push([cur.x1, Number(val)]);
      }
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const mark = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  };
  const svgParts = [];
  for (const e of entities) {
    if (e.type === 'LINE' && e.x1 != null && e.x2 != null) {
      mark(e.x1, e.y1); mark(e.x2, e.y2);
      svgParts.push(`<line x1="${e.x1}" y1="${-e.y1}" x2="${e.x2}" y2="${-e.y2}" />`);
    } else if (e.type === 'CIRCLE' && e.x1 != null && e.r != null) {
      mark(e.x1 - e.r, e.y1 - e.r); mark(e.x1 + e.r, e.y1 + e.r);
      svgParts.push(`<circle cx="${e.x1}" cy="${-e.y1}" r="${e.r}" />`);
    } else if (e.type === 'LWPOLYLINE' && e.pts.length > 1) {
      e.pts.forEach(([x, y]) => mark(x, y));
      const ptsAttr = e.pts.map(([x, y]) => `${x},${-y}`).join(' ');
      const tag = (e.flags & 1) ? 'polygon' : 'polyline';
      svgParts.push(`<${tag} points="${ptsAttr}" />`);
    }
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 100; maxY = 100; }
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const pad = Math.max(w, h) * 0.08;
  const sw = Math.max(w, h) * 0.006;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-maxY - pad} ${w + pad * 2} ${h + pad * 2}" style="background:#0f172a"><g fill="none" stroke="#38bdf8" stroke-width="${sw}">${svgParts.join('')}</g></svg>`;

  const counts = {};
  for (const e of entities) counts[e.type] = (counts[e.type] || 0) + 1;
  return {
    svg,
    summary: {
      format: 'AutoCAD DXF',
      entityCount: entities.length,
      entityTypes: counts,
      layers: [...layers],
      bounds: { minX, minY, maxX, maxY, width: Number(w.toFixed(2)), height: Number(h.toFixed(2)) },
    },
  };
}

function parseGcode(raw) {
  let x = 0, y = 0, z = 0, e = 0, f = 1500;
  let relativePos = false;
  let relativeE = false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = 0;
  let printDist = 0, travelDist = 0, estSeconds = 0, filamentMm = 0;
  const zLayers = new Set();
  const segments = [];
  const markPt = (px, py) => {
    if (px < minX) minX = px; if (py < minY) minY = py;
    if (px > maxX) maxX = px; if (py > maxY) maxY = py;
  };

  for (const line of raw.split(/\r?\n/)) {
    const clean = line.split(';')[0].trim();
    if (!clean) continue;
    const cmd = clean.split(/\s+/)[0].toUpperCase();
    const num = (axis) => {
      const m = new RegExp(`(?:^|\\s)${axis}(-?\\d+(?:\\.\\d+)?)`, 'i').exec(clean);
      return m ? Number(m[1]) : null;
    };
    if (cmd === 'G90') { relativePos = false; continue; }
    if (cmd === 'G91') { relativePos = true; continue; }
    if (cmd === 'M82') { relativeE = false; continue; }
    if (cmd === 'M83') { relativeE = true; continue; }
    if (cmd === 'G92') {
      const rx = num('X'), ry = num('Y'), rz = num('Z'), re = num('E');
      if (rx !== null) x = rx;
      if (ry !== null) y = ry;
      if (rz !== null) z = rz;
      if (re !== null) e = re;
      continue;
    }
    if (cmd !== 'G0' && cmd !== 'G1') continue;
    const mx = num('X'), my = num('Y'), mz = num('Z'), ne = num('E'), nf = num('F');
    const nx = mx === null ? x : (relativePos ? x + mx : mx);
    const ny = my === null ? y : (relativePos ? y + my : my);
    const nz = mz === null ? z : (relativePos ? z + mz : mz);
    if (nf && nf > 0) f = nf;
    const dist = Math.hypot(nx - x, ny - y, nz - z);
    const deltaE = ne === null ? 0 : (relativeE ? ne : ne - e);
    const extruding = cmd === 'G1' && deltaE > 0;
    if (extruding) {
      printDist += dist;
      filamentMm += deltaE;
      zLayers.add(nz.toFixed(2));
      if (segments.length < 4000) segments.push(`<line x1="${x.toFixed(2)}" y1="${(-y).toFixed(2)}" x2="${nx.toFixed(2)}" y2="${(-ny).toFixed(2)}" />`);
      markPt(x, y);
      markPt(nx, ny);
      if (nz > maxZ) maxZ = nz;
    } else {
      travelDist += dist;
    }
    estSeconds += dist / (f / 60);
    x = nx; y = ny; z = nz;
    if (ne !== null) e = relativeE ? e + ne : ne;
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 100; maxY = 100; }
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const pad = Math.max(w, h) * 0.1;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-maxY - pad} ${w + pad * 2} ${h + pad * 2}" style="background:#0f172a"><g fill="none" stroke="#f97316" stroke-width="${Math.max(0.2, Math.max(w, h) * 0.005)}">${segments.join('')}</g></svg>`;
  return {
    svg,
    summary: {
      format: '3D Printer / CNC G-Code',
      layerCount: zLayers.size,
      boundsMm: { widthX: Number(w.toFixed(2)), depthY: Number(h.toFixed(2)), maxHeightZ: Number(maxZ.toFixed(2)) },
      printDistanceMm: Number(printDist.toFixed(1)),
      travelDistanceMm: Number(travelDist.toFixed(1)),
      filamentUsedMm: Number(filamentMm.toFixed(1)),
      estimatedMinutes: Number((estSeconds / 60).toFixed(1)),
    },
  };
}

const cadGcodeInspector = {
  fields: [
    area('input', 'Paste ASCII DXF or G-Code', ''),
    files('files', 'Or choose a local .dxf / .gcode / .nc file', '.dxf,.gcode,.gco,.nc', false, false),
  ],
  async run({ input, files: fl }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    const name = fl?.length ? fl[0].name : 'drawing';
    if (!raw.trim()) throw new Error('Paste DXF or G-Code content or choose a local file.');
    const isDxf = /\.dxf$/i.test(name) || /\bENTITIES\b/.test(raw);
    const { svg, summary } = isDxf ? parseDxf(raw) : parseGcode(raw);
    return [{
      name: `${name.replace(/\.[^.]+$/, '')}-preview.svg`,
      blob: new Blob([svg], { type: 'image/svg+xml' }),
      preview: true,
      text: pretty(summary),
    }];
  },
};

// ============================================================================
// 4. DICOM Medical File Inspector & De-Identifier (Part 10 binary parser)
// ============================================================================
const DICOM_TAGS = {
  '0002,0010': 'TransferSyntaxUID',
  '0008,0016': 'SOPClassUID', '0008,0020': 'StudyDate', '0008,0060': 'Modality',
  '0008,0070': 'Manufacturer', '0008,1030': 'StudyDescription',
  '0010,0010': 'PatientName', '0010,0020': 'PatientID', '0010,0030': 'PatientBirthDate', '0010,0040': 'PatientSex',
  '0028,0010': 'Rows', '0028,0011': 'Columns', '0028,0100': 'BitsAllocated', '0028,0101': 'BitsStored',
};
const DICOM_PII_TAGS = new Set(['0010,0010', '0010,0020', '0010,0030', '0010,0040', '0008,0020']);
const KNOWN_VRS = new Set([
  'AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FL', 'FD', 'IS', 'LO', 'LT',
  'OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'PN', 'SH', 'SL', 'SQ', 'SS', 'ST',
  'SV', 'TM', 'UC', 'UI', 'UL', 'UN', 'UR', 'US', 'UT', 'UV',
]);
const LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);

const dicomMetadataViewer = {
  fields: [
    files('files', 'Choose a local .dcm / DICOM file', '.dcm,.dicom,application/dicom'),
    flag('anonymize', 'Export de-identified DICOM copy (blanks PatientName/ID/DOB/Sex/StudyDate)', false),
  ],
  async run({ files: fl, anonymize }) {
    if (!fl?.length) throw new Error('Choose a local DICOM (.dcm) file.');
    const src = new Uint8Array(await fl[0].arrayBuffer());
    if (src.length < 136 || fromUtf(src.slice(128, 132)) !== 'DICM') {
      throw new Error('File does not contain a DICOM Part 10 "DICM" header at offset 128.');
    }
    const copy = anonymize ? src.slice() : null;
    const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
    const metadata = {};
    let tagCount = 0;
    let redactedCount = 0;
    let datasetExplicitVr = true;
    let datasetLittleEndian = true;
    let transferSyntaxUid = '';
    const MAX_TAGS = 100_000;

    const parseElements = (start, end, isMeta, depth) => {
      if (depth > 32) throw new Error('DICOM sequence nesting exceeds supported depth.');
      let pos = start;
      let explicitVr = isMeta ? true : datasetExplicitVr;
      let le = isMeta ? true : datasetLittleEndian;
      let metaEnd = isMeta ? Infinity : -1;

      while (pos < end) {
        if (tagCount >= MAX_TAGS) throw new Error('DICOM file exceeds maximum supported tag count.');
        if (pos + 8 > end) {
          throw new Error(`Truncated DICOM element header at byte offset ${pos}.`);
        }
        // Switch from File Meta Info (group 0002, always Explicit VR LE) to dataset transfer syntax
        let group = dv.getUint16(pos, le);
        if (isMeta && (group !== 0x0002 || pos >= metaEnd)) {
          if (transferSyntaxUid === '1.2.840.10008.1.2.1.99') {
            throw new Error('Deflated Explicit VR Little Endian DICOM datasets are not supported for direct binary inspection/de-identification.');
          }
          if (transferSyntaxUid === '1.2.840.10008.1.2') {
            datasetExplicitVr = false;
            datasetLittleEndian = true;
          } else if (transferSyntaxUid === '1.2.840.10008.1.2.2') {
            datasetExplicitVr = true;
            datasetLittleEndian = false;
          } else {
            datasetExplicitVr = true;
            datasetLittleEndian = true;
          }
          isMeta = false;
          explicitVr = datasetExplicitVr;
          le = datasetLittleEndian;
          group = dv.getUint16(pos, le);
        }
        const elem = dv.getUint16(pos + 2, le);

        // Sequence/Item delimiter tags (FFFE,E00D / FFFE,E0DD)
        if (group === 0xfffe && (elem === 0xe00d || elem === 0xe0dd)) {
          return { nextPos: pos + 8, delimiter: elem };
        }

        const key = `${group.toString(16).padStart(4, '0').toUpperCase()},${elem.toString(16).padStart(4, '0').toUpperCase()}`;
        let vr = '';
        let len, valStart;

        if (group === 0xfffe) {
          len = dv.getUint32(pos + 4, le);
          valStart = pos + 8;
        } else if (explicitVr) {
          vr = String.fromCharCode(src[pos + 4], src[pos + 5]);
          if (!KNOWN_VRS.has(vr)) {
            throw new Error(`Invalid or unsupported explicit DICOM VR "${vr}" for tag (${key}) at offset ${pos}.`);
          }
          if (LONG_VRS.has(vr)) {
            if (pos + 12 > end) {
              throw new Error(`Truncated DICOM ${vr} element header for tag (${key}) at offset ${pos}.`);
            }
            len = dv.getUint32(pos + 8, le);
            valStart = pos + 12;
          } else {
            len = dv.getUint16(pos + 6, le);
            valStart = pos + 8;
          }
        } else {
          len = dv.getUint32(pos + 4, le);
          valStart = pos + 8;
        }

        tagCount++;

        // Handle Sequences (explicit SQ or implicit undefined-length sequence)
        const isUndefinedLen = len === 0xffffffff;
        const isEncapsulatedPixelData = key === '7FE0,0010' && isUndefinedLen;

        if (isEncapsulatedPixelData) {
          // Walk encapsulated pixel data fragments (FFFE,E000 items) until Sequence Delimitation (FFFE,E0DD)
          let p = valStart;
          let closed = false;
          while (p + 8 <= end) {
            const ig = dv.getUint16(p, le);
            const ie = dv.getUint16(p + 2, le);
            const ilen = dv.getUint32(p + 4, le);
            p += 8;
            if (ig === 0xfffe && ie === 0xe0dd) { closed = true; break; }
            if (ig !== 0xfffe || ie !== 0xe000 || ilen === 0xffffffff || p + ilen > end) {
              throw new Error(`Malformed encapsulated Pixel Data fragment at offset ${p - 8}.`);
            }
            p += ilen;
          }
          if (!closed) throw new Error('Unterminated encapsulated Pixel Data sequence (missing FFFE,E0DD).');
          pos = p;
          continue;
        }

        if (vr === 'SQ' || (isUndefinedLen && group !== 0xfffe)) {
          if (isUndefinedLen) {
            let p = valStart;
            let closed = false;
            while (p + 8 <= end) {
              const ig = dv.getUint16(p, le);
              const ie = dv.getUint16(p + 2, le);
              const ilen = dv.getUint32(p + 4, le);
              p += 8;
              if (ig === 0xfffe && ie === 0xe0dd) { closed = true; break; }
              if (ig !== 0xfffe || ie !== 0xe000) {
                throw new Error(`Expected DICOM Sequence Item (FFFE,E000) inside (${key}) at offset ${p - 8}.`);
              }
              if (ilen === 0xffffffff) {
                const sub = parseElements(p, end, false, depth + 1);
                if (sub.delimiter !== 0xe00d) {
                  throw new Error(`Unterminated undefined-length Sequence Item inside (${key}).`);
                }
                p = sub.nextPos;
              } else {
                if (p + ilen > end) throw new Error(`Truncated Sequence Item inside (${key}) at offset ${p - 8}.`);
                parseElements(p, p + ilen, false, depth + 1);
                p += ilen;
              }
            }
            if (!closed) throw new Error(`Unterminated undefined-length sequence (${key}) (missing FFFE,E0DD).`);
            pos = p;
          } else {
            if (valStart + len > end) throw new Error(`Truncated sequence (${key}) at offset ${pos}.`);
            let p = valStart;
            const seqEnd = valStart + len;
            while (p < seqEnd) {
              if (p + 8 > seqEnd) throw new Error(`Truncated Sequence Item header inside (${key}).`);
              const ig = dv.getUint16(p, le);
              const ie = dv.getUint16(p + 2, le);
              const ilen = dv.getUint32(p + 4, le);
              p += 8;
              if (ig !== 0xfffe || ie !== 0xe000) {
                throw new Error(`Unexpected tag inside definite-length sequence (${key}) at offset ${p - 8}.`);
              }
              if (ilen === 0xffffffff) {
                const sub = parseElements(p, seqEnd, false, depth + 1);
                if (sub.delimiter !== 0xe00d) throw new Error(`Unterminated Sequence Item inside (${key}).`);
                p = sub.nextPos;
              } else {
                if (p + ilen > seqEnd) throw new Error(`Truncated Sequence Item inside (${key}).`);
                parseElements(p, p + ilen, false, depth + 1);
                p += ilen;
              }
            }
            pos = seqEnd;
          }
          continue;
        }

        if (valStart + len > end) {
          throw new Error(`Truncated DICOM element (${key}): declared ${len} bytes at offset ${valStart}, only ${end - valStart} available.`);
        }

        if (key === '0002,0000' && len === 4) {
          const metaLen = dv.getUint32(valStart, true);
          metaEnd = valStart + 4 + metaLen;
        } else if (key === '0002,0010') {
          transferSyntaxUid = fromUtf(src.subarray(valStart, valStart + len)).replace(/\0+$/, '').trim();
        }

        if (depth === 0 && DICOM_TAGS[key]) {
          const label = DICOM_TAGS[key];
          if ((vr === 'US' || (!explicitVr && (key === '0028,0010' || key === '0028,0011' || key === '0028,0100' || key === '0028,0101'))) && len === 2) {
            metadata[label] = dv.getUint16(valStart, le);
          } else {
            metadata[label] = fromUtf(src.subarray(valStart, valStart + len)).replace(/\0+$/, '').trim();
          }
        }

        if (copy && DICOM_PII_TAGS.has(key)) {
          copy.fill(0x20, valStart, valStart + len);
          redactedCount++;
        }

        pos = valStart + len;
      }
      return { nextPos: pos, delimiter: null };
    };

    const result = parseElements(132, src.length, true, 0);
    if (result.nextPos !== src.length) {
      throw new Error(`Incomplete DICOM scan: stopped at byte ${result.nextPos} of ${src.length}.`);
    }

    const report = pretty({
      file: fl[0].name,
      size: bytes(src.length),
      parsedTags: tagCount,
      ...(copy ? { redactedPiiElements: redactedCount } : {}),
      metadata,
    });
    if (copy) {
      return [{ name: fl[0].name.replace(/\.dcm$/i, '') + '-anonymized.dcm', blob: new Blob([copy], { type: 'application/dicom' }), text: report }];
    }
    return report;
  },
};

// ============================================================================
// 5. Apache Parquet Footer & Schema Inspector (pure-JS Thrift Compact Protocol)
// ============================================================================
const PARQUET_TYPES = { 0: 'BOOLEAN', 1: 'INT32', 2: 'INT64', 3: 'INT96', 4: 'FLOAT', 5: 'DOUBLE', 6: 'BYTE_ARRAY', 7: 'FIXED_LEN_BYTE_ARRAY' };
const PARQUET_CONVERTED_TYPES = {
  0: 'UTF8', 1: 'MAP', 2: 'MAP_KEY_VALUE', 3: 'LIST', 4: 'ENUM', 5: 'DECIMAL', 6: 'DATE',
  7: 'TIME_MILLIS', 8: 'TIME_MICROS', 9: 'TIMESTAMP_MILLIS', 10: 'TIMESTAMP_MICROS',
  11: 'UINT_8', 12: 'UINT_16', 13: 'UINT_32', 14: 'UINT_64', 15: 'INT_8', 16: 'INT_16',
  17: 'INT_32', 18: 'INT_64', 19: 'JSON', 20: 'BSON', 21: 'INTERVAL',
};
const PARQUET_LOGICAL_TYPES = {
  1: 'STRING', 2: 'MAP', 3: 'LIST', 4: 'ENUM', 5: 'DECIMAL', 6: 'DATE',
  7: 'TIME', 8: 'TIMESTAMP', 10: 'INTEGER', 11: 'UNKNOWN', 12: 'JSON', 13: 'BSON', 14: 'UUID',
};

function decodeParquetFooter(bytesArr) {
  let pos = 0;
  const readVarintBig = () => {
    let res = 0n, shift = 0n;
    while (pos < bytesArr.length) {
      const b = bytesArr[pos++];
      res |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return res;
      shift += 7n;
      if (shift > 64n) throw new Error('Corrupt Parquet Thrift varint.');
    }
    throw new Error('Truncated Parquet Thrift varint.');
  };
  const readVarint = () => Number(readVarintBig());
  const zigzagBig = (n) => (n >> 1n) ^ -(n & 1n);
  const zigzag = (n) => Number(zigzagBig(BigInt(n)));
  const readString = () => {
    const len = readVarint();
    if (len < 0 || pos + len > bytesArr.length) throw new Error('Truncated Parquet Thrift string.');
    const s = fromUtf(bytesArr.slice(pos, pos + len));
    pos += len;
    return s;
  };
  const skipValue = (type) => {
    if (type === 1 || type === 2) return;
    if (type === 3) { pos += 1; return; }
    if (type === 4 || type === 5 || type === 6) { readVarintBig(); return; }
    if (type === 7) { pos += 8; return; }
    if (type === 8) { const l = readVarint(); pos += l; return; }
    if (type === 9 || type === 10) {
      const hdr = bytesArr[pos++];
      const sz = (hdr >> 4) === 15 ? readVarint() : (hdr >> 4);
      const et = hdr & 0x0f;
      for (let i = 0; i < sz; i++) skipValue(et);
      return;
    }
    if (type === 11) {
      const sz = readVarint();
      if (sz > 0) {
        const kv = bytesArr[pos++];
        for (let i = 0; i < sz; i++) { skipValue(kv >> 4); skipValue(kv & 0x0f); }
      }
      return;
    }
    if (type === 12) readStruct(() => {});
  };
  const readStruct = (onField) => {
    let lastId = 0;
    while (pos < bytesArr.length) {
      const hdr = bytesArr[pos++];
      if (hdr === 0) break;
      const type = hdr & 0x0f;
      const delta = hdr >> 4;
      const fieldId = delta === 0 ? Number(zigzagBig(readVarintBig())) : lastId + delta;
      lastId = fieldId;
      if (!onField(fieldId, type)) skipValue(type);
    }
  };

  let version = 1, numRows = 0, createdBy = '';
  const schema = [];
  let rowGroupsCount = 0;

  readStruct((fid, ftype) => {
    if (fid === 1 && ftype === 5) { version = zigzag(readVarintBig()); return true; }
    if (fid === 2 && ftype === 9) {
      const hdr = bytesArr[pos++];
      const sz = (hdr >> 4) === 15 ? readVarint() : (hdr >> 4);
      for (let i = 0; i < sz; i++) {
        const col = {};
        readStruct((cfid, ctype) => {
          if (cfid === 1 && ctype === 5) { col.type = PARQUET_TYPES[zigzag(readVarintBig())] || 'UNKNOWN'; return true; }
          if (cfid === 4 && ctype === 8) { col.name = readString(); return true; }
          if (cfid === 5 && ctype === 5) { col.numChildren = zigzag(readVarintBig()); return true; }
          if (cfid === 6 && ctype === 5) { col.convertedType = PARQUET_CONVERTED_TYPES[zigzag(readVarintBig())] || undefined; return true; }
          if (cfid === 10 && ctype === 12) {
            readStruct((lfid) => {
              if (PARQUET_LOGICAL_TYPES[lfid]) col.logicalType = PARQUET_LOGICAL_TYPES[lfid];
              return false;
            });
            return true;
          }
          return false;
        });
        schema.push(col);
      }
      return true;
    }
    if (fid === 3 && ftype === 6) {
      const bigRows = zigzagBig(readVarintBig());
      numRows = bigRows <= BigInt(Number.MAX_SAFE_INTEGER) && bigRows >= BigInt(Number.MIN_SAFE_INTEGER)
        ? Number(bigRows)
        : bigRows.toString();
      return true;
    }
    if (fid === 4 && ftype === 9) {
      const hdr = bytesArr[pos++];
      rowGroupsCount = (hdr >> 4) === 15 ? readVarint() : (hdr >> 4);
      const et = hdr & 0x0f;
      for (let i = 0; i < rowGroupsCount; i++) skipValue(et);
      return true;
    }
    if (fid === 6 && ftype === 8) { createdBy = readString(); return true; }
    return false;
  });

  // Reconstruct full hierarchical dotted column paths from Parquet pre-order SchemaElement tree
  const columns = [];
  if (schema.length > 0) {
    let idx = 0;
    const walkNode = (prefix, isRoot) => {
      if (idx >= schema.length) return;
      const el = schema[idx++];
      const path = isRoot ? '' : (prefix ? `${prefix}.${el.name}` : (el.name || 'col'));
      if (el.numChildren > 0) {
        for (let c = 0; c < el.numChildren; c++) walkNode(path, false);
      } else if (el.type) {
        columns.push({
          name: path || el.name || `col_${columns.length + 1}`,
          type: el.type,
          ...(el.logicalType ? { logicalType: el.logicalType } : el.convertedType ? { logicalType: el.convertedType } : {}),
        });
      }
    };
    walkNode('', true);
    while (idx < schema.length) walkNode('', false);
  }

  return { version, numRows, rowGroupsCount, createdBy, columns };
}

const parquetArrowInspector = {
  fields: [files('files', 'Choose a local .parquet file', '.parquet')],
  async run({ files: fl }) {
    if (!fl?.length) throw new Error('Choose a local .parquet file.');
    const data = new Uint8Array(await fl[0].arrayBuffer());
    if (data.length < 12 || fromUtf(data.slice(0, 4)) !== 'PAR1' || fromUtf(data.slice(data.length - 4)) !== 'PAR1') {
      throw new Error('Invalid Parquet file — missing "PAR1" header/footer magic bytes.');
    }
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const footerLen = dv.getUint32(data.length - 8, true);
    const footerStart = data.length - 8 - footerLen;
    if (footerStart < 4) throw new Error('Corrupt Parquet footer length.');
    const meta = decodeParquetFooter(data.slice(footerStart, data.length - 8));
    const sqlCols = meta.columns.map((c) => `  "${c.name}" ${c.type}`).join(',\n');
    return pretty({
      file: fl[0].name,
      size: bytes(data.length),
      parquetVersion: meta.version,
      totalRows: meta.numRows,
      rowGroups: meta.rowGroupsCount,
      createdBy: meta.createdBy || 'Unknown',
      columns: meta.columns,
      sqlDdl: `CREATE TABLE "${fl[0].name.replace(/\.parquet$/i, '')}" (\n${sqlCols}\n);`,
    });
  },
};

export const fileInspectorsGroup2 = {
  'epub-reader-converter': epubReaderConverter,
  'msg-tnef-opener': msgTnefOpener,
  'cad-gcode-inspector': cadGcodeInspector,
  'dicom-metadata-viewer': dicomMetadataViewer,
  'parquet-arrow-inspector': parquetArrowInspector,
};

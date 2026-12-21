const utf8 = new TextDecoder('utf-8', { fatal: false });
const latin1 = new TextDecoder('windows-1252');

function decodeCharset(bytes, charset = 'utf-8') {
  try {
    return new TextDecoder(charset.trim().toLowerCase(), { fatal: false }).decode(bytes);
  } catch {
    return utf8.decode(bytes);
  }
}

function decodeQuotedPrintableBytes(text) {
  const cleaned = text.replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9a-fA-F]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      out.push(Number.parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(cleaned.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function decodeBase64Bytes(text) {
  const cleaned = text.replace(/[^A-Za-z0-9+/=]/g, '');
  if (!cleaned) return new Uint8Array(0);
  const bin = atob(cleaned);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function decodeMimeWords(value) {
  if (!value) return '';
  return String(value)
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BQqb])\?([^?]*)\?=/g, (_, charset, enc, payload) => {
      const bytes =
        enc.toUpperCase() === 'B'
          ? decodeBase64Bytes(payload)
          : decodeQuotedPrintableBytes(payload.replaceAll('_', ' '));
      return decodeCharset(bytes, charset);
    });
}

function parseHeaders(rawHeaderBlock) {
  const unfolded = rawHeaderBlock.replace(/\r?\n[ \t]+/g, ' ');
  const headers = [];
  const map = new Map();
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const rawValue = line.slice(idx + 1).trim();
    const value = decodeMimeWords(rawValue);
    headers.push({ name, value, rawValue });
    const key = name.toLowerCase();
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  return { headers, map };
}

function parseContentType(headerValue = 'text/plain; charset=utf-8') {
  const parts = headerValue.split(';').map((s) => s.trim());
  const mime = (parts[0] || 'text/plain').toLowerCase();
  const params = {};
  for (const part of parts.slice(1)) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    let v = part.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    params[k] = decodeMimeWords(v);
  }
  return { mime, params };
}

function splitHeaderAndBody(raw) {
  const match = /\r?\n\r?\n/.exec(raw);
  if (!match) return { headerText: raw, bodyText: '' };
  return {
    headerText: raw.slice(0, match.index),
    bodyText: raw.slice(match.index + match[0].length),
  };
}

function decodePartBytes(bodyText, transferEncoding = '') {
  const enc = transferEncoding.trim().toLowerCase();
  if (enc === 'base64') return decodeBase64Bytes(bodyText);
  if (enc === 'quoted-printable') return decodeQuotedPrintableBytes(bodyText);
  const out = new Uint8Array(bodyText.length);
  for (let i = 0; i < bodyText.length; i++) out[i] = bodyText.charCodeAt(i) & 0xff;
  return out;
}

function walkMimeEntity(raw, acc) {
  const { headerText, bodyText } = splitHeaderAndBody(raw);
  const { map } = parseHeaders(headerText);
  const ct = parseContentType(map.get('content-type')?.[0]);
  const cd = parseContentType(map.get('content-disposition')?.[0] || '');
  const cte = map.get('content-transfer-encoding')?.[0] || '';
  const contentId = (map.get('content-id')?.[0] || '').replace(/^<|>$/g, '').trim();

  if (ct.mime.startsWith('multipart/') && ct.params.boundary) {
    const marker = '--' + ct.params.boundary;
    const segments = bodyText.split(marker);
    for (let i = 1; i < segments.length; i++) {
      let seg = segments[i];
      if (seg.startsWith('--')) break;
      seg = seg.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      if (seg.trim()) walkMimeEntity(seg, acc);
    }
    return;
  }

  const data = decodePartBytes(bodyText, cte);
  const filename = cd.params.filename || ct.params.name || '';
  const isAttachment = cd.mime === 'attachment' || (Boolean(filename) && !ct.mime.startsWith('text/'));

  if (contentId && ct.mime.startsWith('image/')) {
    let bin = '';
    for (let i = 0; i < data.length; i += 8192) bin += String.fromCharCode(...data.subarray(i, i + 8192));
    acc.inlineImages[contentId] = `data:${ct.mime};base64,${btoa(bin)}`;
  }

  if (isAttachment) {
    acc.attachments.push({
      filename: filename || `attachment-${acc.attachments.length + 1}`,
      mime: ct.mime,
      size: data.length,
      contentId,
      data,
    });
    return;
  }

  if (ct.mime === 'text/html') {
    acc.htmlParts.push(decodeCharset(data, ct.params.charset || 'utf-8'));
  } else if (ct.mime === 'text/plain' || ct.mime.startsWith('text/')) {
    acc.textParts.push(decodeCharset(data, ct.params.charset || 'utf-8'));
  } else {
    acc.attachments.push({
      filename: filename || `part-${acc.attachments.length + 1}`,
      mime: ct.mime,
      size: data.length,
      contentId,
      data,
    });
  }
}

export function parseEml(rawText, fallbackName = 'message.eml') {
  const { headerText } = splitHeaderAndBody(rawText);
  const { headers, map } = parseHeaders(headerText);
  const acc = { textParts: [], htmlParts: [], attachments: [], inlineImages: {} };
  walkMimeEntity(rawText, acc);

  let html = acc.htmlParts.join('\n<hr/>\n');
  if (html && Object.keys(acc.inlineImages).length) {
    html = html.replace(/src=(["'])cid:([^"']+)\1/gi, (full, quote, cid) => {
      const dataUrl = acc.inlineImages[cid.trim()];
      return dataUrl ? `src=${quote}${dataUrl}${quote}` : full;
    });
  }

  const authResults = map.get('authentication-results') || [];
  const authSummary = authResults.join(' ; ');
  const authFlags = {
    spf: /\bspf=(pass|fail|softfail|neutral|none|temperror|permerror)/i.exec(authSummary)?.[1] || 'unknown',
    dkim: /\bdkim=(pass|fail|neutral|none|temperror|permerror)/i.exec(authSummary)?.[1] || 'unknown',
    dmarc: /\bdmarc=(pass|fail|bestguesspass|none)/i.exec(authSummary)?.[1] || 'unknown',
  };

  return {
    subject: map.get('subject')?.[0] || `(No subject — ${fallbackName})`,
    from: map.get('from')?.[0] || '(Unknown sender)',
    to: (map.get('to') || []).join(', '),
    cc: (map.get('cc') || []).join(', '),
    date: map.get('date')?.[0] || '',
    messageId: map.get('message-id')?.[0] || '',
    receivedHops: (map.get('received') || []).length,
    authFlags,
    authResults,
    headers,
    textBody: acc.textParts.join('\n\n'),
    htmlBody: html,
    attachments: acc.attachments,
  };
}

export function parseEmailFile(bytes, filename = 'message.eml') {
  const raw = latin1.decode(bytes);
  const isMbox = /\.mbox$/i.test(filename) || /^From \S+.*\r?\n/m.test(raw.slice(0, 512));
  if (!isMbox) {
    return [parseEml(raw, filename)];
  }
  const chunks = raw.split(/(?:^|\r?\n)From [^\r\n]+\r?\n/).filter((part) => part.trim().length > 0);
  if (!chunks.length) return [parseEml(raw, filename)];
  return chunks.map((chunk, idx) => parseEml(chunk.replace(/\r?\n>From /g, '\nFrom '), `message-${idx + 1}.eml`));
}

import JSZip from 'jszip';
import Papa from 'papaparse';
import { encode as gptEncode, decode as gptDecode } from 'gpt-tokenizer';
import { area, text, number, pick, flag, files, pretty, utf, fromUtf, bytes } from './common.js';

// ============================================================================
// 1. Bank Statement Converter & Analyzer (OFX / QFX / QIF / MT940 / CAMT.053 <-> CSV)
// ============================================================================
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

function normalizeBankDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // QIF & slash/dash dates: MM/DD/YYYY, DD/MM/YYYY (when first > 12), MM/DD'YY
  m = /^(\d{1,2})[\/.-](\d{1,2})[\/.'-](\d{2,4})$/.exec(s);
  if (m) {
    let a = Number(m[1]), b = Number(m[2]);
    let y = Number(m[3]);
    if (m[3].length === 2) y += y >= 70 ? 1900 : 2000;
    let month = a, day = b;
    if (a > 12 && b <= 12) { day = a; month = b; }
    return `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return s;
}

function parseOfx(raw) {
  const txns = [];
  const blocks = raw.match(/<STMTTRN>[\s\S]*?(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi) || [];
  const tag = (block, name) => {
    const m = new RegExp(`<${name}>\\s*([^<\\r\\n]+)`, 'i').exec(block);
    return m ? decodeXmlEntities(m[1].trim()) : '';
  };
  for (const b of blocks) {
    txns.push({
      date: normalizeBankDate(tag(b, 'DTPOSTED')),
      type: tag(b, 'TRNTYPE') || 'OTHER',
      amount: Number(tag(b, 'TRNAMT') || 0),
      id: tag(b, 'FITID'),
      payee: tag(b, 'NAME') || tag(b, 'PAYEE'),
      memo: tag(b, 'MEMO'),
    });
  }
  return txns;
}

function parseQif(raw) {
  const txns = [];
  let cur = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    const code = line[0], val = line.slice(1).trim();
    if (code === '!') continue;
    if (code === '^') {
      if (cur) txns.push(cur);
      cur = null;
      continue;
    }
    cur ||= { date: '', type: 'QIF', amount: 0, id: '', payee: '', memo: '' };
    if (code === 'D') cur.date = normalizeBankDate(val);
    else if (code === 'T' || code === 'U') cur.amount = Number(val.replace(/,/g, '')) || 0;
    else if (code === 'P') cur.payee = val;
    else if (code === 'M') cur.memo = val;
    else if (code === 'N') cur.id = val;
    else if (code === 'L') cur.type = val;
  }
  if (cur) txns.push(cur);
  return txns;
}

function parseMt940(raw) {
  const txns = [];
  const lines = raw.split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    if (line.startsWith(':61:')) {
      if (current) txns.push(current);
      const body = line.slice(4).trim();
      const m = /^(\d{2})(\d{2})(\d{2})(?:\d{4})?(RC|RD|C|D)[A-Z]?([\d,]+)/i.exec(body);
      if (m) {
        const dc = m[4].toUpperCase();
        // RC = Reversal of Credit (debit / outflow); RD = Reversal of Debit (credit / inflow)
        const sign = (dc === 'D' || dc === 'RC') ? -1 : 1;
        const amt = Number(m[5].replace(',', '.')) * sign;
        current = { date: `20${m[1]}-${m[2]}-${m[3]}`, type: dc, amount: amt, id: '', payee: '', memo: '' };
      } else {
        current = { date: '', type: 'MT940', amount: 0, id: '', payee: '', memo: body };
      }
    } else if (line.startsWith(':86:') && current) {
      current.memo = line.slice(4).trim();
      current.payee = current.memo.slice(0, 48);
    } else if (current && !line.startsWith(':')) {
      current.memo = `${current.memo} ${line.trim()}`.trim();
    }
  }
  if (current) txns.push(current);
  return txns;
}

function parseCamt053(raw) {
  const txns = [];
  const entries = raw.match(/<(?:[A-Za-z_][\w.-]*:)?Ntry\b[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?Ntry>/gi) || [];
  const tag = (b, name) => {
    const m = new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${name}\\b[^>]*>([^<]+)</(?:[A-Za-z_][\\w.-]*:)?${name}>`, 'i').exec(b);
    return m ? decodeXmlEntities(m[1].trim()) : '';
  };
  for (const e of entries) {
    const rawAmt = Number(tag(e, 'Amt') || 0);
    const ind = tag(e, 'CdtDbtInd').toUpperCase();
    const amount = ind === 'DBIT' ? -Math.abs(rawAmt) : Math.abs(rawAmt);
    txns.push({
      date: normalizeBankDate(tag(e, 'Dt') || tag(e, 'DtTm').slice(0, 10)),
      type: ind || 'CAMT053',
      amount,
      id: tag(e, 'AcctSvcrRef') || tag(e, 'EndToEndId'),
      payee: tag(e, 'Nm'),
      memo: tag(e, 'Ustrd') || tag(e, 'AddtlNtryInf'),
    });
  }
  return txns;
}

function detectBankFormat(raw, name = '') {
  const lower = name.toLowerCase();
  if (lower.endsWith('.ofx') || lower.endsWith('.qfx') || /<OFX>|<STMTTRN>/i.test(raw)) return 'OFX';
  if (lower.endsWith('.qif') || /^!Type:/im.test(raw)) return 'QIF';
  if (lower.endsWith('.sta') || lower.endsWith('.mt940') || /^:61:/m.test(raw)) return 'MT940';
  if (/<(?:[A-Za-z_][\w.-]*:)?(?:BkToCstmrStmt|Ntry)\b/i.test(raw)) return 'CAMT.053';
  return 'CSV';
}

function txnsToOfx(txns) {
  const rows = txns.map((t, i) => [
    '<STMTTRN>',
    `<TRNTYPE>${t.amount < 0 ? 'DEBIT' : 'CREDIT'}`,
    `<DTPOSTED>${normalizeBankDate(t.date).replace(/\D/g, '').slice(0, 8) || '20260101'}`,
    `<TRNAMT>${Number(t.amount || 0).toFixed(2)}`,
    `<FITID>${t.id || `TXN-${i + 1}`}`,
    `<NAME>${t.payee || 'Transaction'}`,
    ...(t.memo ? [`<MEMO>${t.memo}`] : []),
    '</STMTTRN>',
  ].join('\n')).join('\n');
  return `OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX>\n<BANKMSGSRSV1>\n<STMTTRNRS>\n<STMTRS>\n<BANKTRANLIST>\n${rows}\n</BANKTRANLIST>\n</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n</OFX>`;
}

function txnsToQif(txns) {
  return ['!Type:Bank', ...txns.map((t) => [
    `D${t.date || ''}`,
    `T${Number(t.amount || 0).toFixed(2)}`,
    `P${t.payee || ''}`,
    ...(t.memo ? [`M${t.memo}`] : []),
    '^',
  ].join('\n'))].join('\n');
}

const bankStatementConverter = {
  fields: [
    pick('outputFormat', 'Output Format', ['Summary + JSON', 'CSV Download', 'OFX Download', 'QIF Download']),
    area('input', 'Paste OFX, QFX, QIF, MT940, CAMT.053 XML or CSV statement', ''),
    files('files', 'Or choose a local .ofx / .qfx / .qif / .sta / .mt940 / .xml / .csv file', '.ofx,.qfx,.qif,.sta,.mt940,.xml,.csv', false, false),
  ],
  async run({ outputFormat, input, files: fl }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    const fileName = fl?.length ? fl[0].name : 'statement';
    if (!raw.trim()) throw new Error('Paste bank statement data or choose a local OFX/QIF/MT940/CAMT.053/CSV file.');
    const fmt = detectBankFormat(raw, fileName);
    let txns;
    if (fmt === 'OFX') txns = parseOfx(raw);
    else if (fmt === 'QIF') txns = parseQif(raw);
    else if (fmt === 'MT940') txns = parseMt940(raw);
    else if (fmt === 'CAMT.053') txns = parseCamt053(raw);
    else {
      const parsed = Papa.parse(raw.trim(), { header: true, skipEmptyLines: true });
      txns = parsed.data.map((r, i) => ({
        date: normalizeBankDate(r.date || r.Date || r.DTPOSTED || ''),
        type: r.type || r.Type || 'CSV',
        amount: Number(String(r.amount ?? r.Amount ?? r.TRNAMT ?? 0).replace(/[^0-9.-]/g, '')) || 0,
        id: r.id || r.ID || `ROW-${i + 1}`,
        payee: r.payee || r.Payee || r.Description || r.description || r.Name || '',
        memo: r.memo || r.Memo || r.Notes || '',
      }));
    }

    const stem = fileName.replace(/\.[^.]+$/, '');
    let inflow = 0, outflow = 0;
    const dupKeys = new Map();
    const duplicates = [];
    for (const t of txns) {
      if (t.amount >= 0) inflow += t.amount;
      else outflow += Math.abs(t.amount);
      const key = `${t.date}|${t.amount.toFixed(2)}|${(t.payee || '').toLowerCase()}`;
      if (dupKeys.has(key)) duplicates.push(t);
      else dupKeys.set(key, true);
    }

    if (outputFormat === 'CSV Download') {
      const csv = Papa.unparse(txns);
      return [{ name: `${stem}.csv`, blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), text: `Detected ${fmt} · ${txns.length} transactions · Net ${(inflow - outflow).toFixed(2)}` }];
    }
    if (outputFormat === 'OFX Download') {
      const ofx = txnsToOfx(txns);
      return [{ name: `${stem}.ofx`, blob: new Blob([ofx], { type: 'application/x-ofx' }), text: `Converted ${txns.length} transactions to OFX.` }];
    }
    if (outputFormat === 'QIF Download') {
      const qif = txnsToQif(txns);
      return [{ name: `${stem}.qif`, blob: new Blob([qif], { type: 'application/qif' }), text: `Converted ${txns.length} transactions to QIF.` }];
    }
    return pretty({
      detectedFormat: fmt,
      transactionCount: txns.length,
      totalInflow: Number(inflow.toFixed(2)),
      totalOutflow: Number(outflow.toFixed(2)),
      netChange: Number((inflow - outflow).toFixed(2)),
      potentialDuplicates: duplicates.length,
      transactions: txns.slice(0, 100),
    });
  },
};

// ============================================================================
// 2. Kindle My Clippings Converter
// ============================================================================
const kindleClippingsConverter = {
  fields: [
    pick('format', 'Export Format', ['Markdown (grouped by book)', 'JSON', 'CSV Download']),
    area('input', 'Paste Kindle My Clippings.txt content', ''),
    files('files', 'Or choose My Clippings.txt', '.txt', false, false),
  ],
  async run({ format, input, files: fl }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    if (!raw.trim()) throw new Error('Paste Kindle My Clippings.txt content or choose the local file.');
    const blocks = raw.replace(/^\uFEFF/, '').split(/^={5,}\s*$/m).map((b) => b.trim()).filter(Boolean);
    const items = [];
    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      if (lines.length < 2) continue;
      const titleLine = lines[0].trim();
      const authorMatch = /^(.*)\(([^()]+)\)\s*$/.exec(titleLine);
      const book = authorMatch ? authorMatch[1].trim() : titleLine;
      const author = authorMatch ? authorMatch[2].trim() : '';
      const meta = lines[1] || '';
      const type = /Highlight/i.test(meta) ? 'Highlight' : /Note/i.test(meta) ? 'Note' : /Bookmark/i.test(meta) ? 'Bookmark' : 'Clipping';
      const locMatch = /Location\s+([0-9-]+)/i.exec(meta);
      const pageMatch = /page\s+([0-9-]+)/i.exec(meta);
      const dateMatch = /Added on\s+(.+)$/i.exec(meta);
      const textBody = lines.slice(2).join('\n').trim();
      if (textBody || type === 'Bookmark') {
        items.push({ book, author, type, page: pageMatch?.[1] || '', location: locMatch?.[1] || '', addedOn: dateMatch?.[1]?.trim() || '', text: textBody });
      }
    }
    if (!items.length) throw new Error('No Kindle clippings found (expected "==========" separators).');
    if (format === 'JSON') return pretty({ count: items.length, books: [...new Set(items.map((i) => i.book))].length, clippings: items });
    if (format === 'CSV Download') {
      return [{ name: 'kindle-clippings.csv', blob: new Blob([Papa.unparse(items)], { type: 'text/csv;charset=utf-8' }), text: `Exported ${items.length} clippings.` }];
    }
    const grouped = new Map();
    for (const item of items) {
      const key = item.author ? `${item.book} — ${item.author}` : item.book;
      (grouped.get(key) || grouped.set(key, []).get(key)).push(item);
    }
    const md = [];
    for (const [heading, list] of grouped) {
      md.push(`# ${heading}\n`);
      for (const c of list) {
        const loc = [c.page && `p. ${c.page}`, c.location && `Loc ${c.location}`].filter(Boolean).join(' · ');
        md.push(`> ${c.text || '(Bookmark)'}\n> — *${c.type}${loc ? ` (${loc})` : ''}*\n`);
      }
    }
    return md.join('\n');
  },
};

// ============================================================================
// 3. WhatsApp Chat Viewer, Analyzer & Exporter
// ============================================================================
const whatsappChatAnalyzer = {
  fields: [
    pick('outputFormat', 'Output Mode', ['Analytics Summary (JSON)', 'Clean Markdown Transcript', 'CSV Download']),
    text('search', 'Optional search filter (sender or keyword)', ''),
    area('input', 'Paste exported WhatsApp _chat.txt content', ''),
    files('files', 'Or choose WhatsApp .txt export', '.txt', false, false),
  ],
  async run({ outputFormat, search, input, files: fl }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    if (!raw.trim()) throw new Error('Paste a WhatsApp chat export or choose a local .txt file.');
    const iosRe = /^\[(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s+([^:]+):\s*([\s\S]*)$/;
    const andRe = /^(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\s*[-–]\s*([^:]+):\s*([\s\S]*)$/;

    const sysIosRe = /^\[(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s+([\s\S]+)$/;
    const sysAndRe = /^(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\s*[-–]\s*([\s\S]+)$/;

    const messages = [];
    let systemNoticeCount = 0;
    for (const line of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const clean = line.replace(/^[\u200e\u200f]+/, '');
      const m = iosRe.exec(clean) || andRe.exec(clean);
      if (m) {
        messages.push({ date: m[1], time: m[2].trim(), sender: m[3].trim(), text: m[4].trim() });
      } else if (sysIosRe.test(clean) || sysAndRe.test(clean)) {
        // Timestamped WhatsApp system notice (e.g. encryption notice, user joined/left) — do not attach to prior sender
        systemNoticeCount++;
      } else if (messages.length && clean.trim()) {
        messages[messages.length - 1].text += '\n' + clean;
      }
    }
    if (!messages.length) throw new Error('No WhatsApp messages recognized. Export a chat as .txt without media.');

    const q = (search || '').trim().toLowerCase();
    const filtered = q ? messages.filter((m) => m.sender.toLowerCase().includes(q) || m.text.toLowerCase().includes(q)) : messages;

    if (outputFormat === 'CSV Download') {
      return [{ name: 'whatsapp-chat.csv', blob: new Blob([Papa.unparse(filtered)], { type: 'text/csv;charset=utf-8' }), text: `Exported ${filtered.length} messages.` }];
    }
    if (outputFormat === 'Clean Markdown Transcript') {
      return filtered.slice(0, 500).map((m) => `- **${m.sender}** *(${m.date} ${m.time})*: ${m.text}`).join('\n');
    }

    const bySender = new Map();
    const byHour = new Map();
    const words = new Map();
    let mediaCount = 0;
    for (const m of filtered) {
      bySender.set(m.sender, (bySender.get(m.sender) || 0) + 1);
      const hm = /^(\d{1,2})/.exec(m.time);
      if (hm) {
        let h = Number(hm[1]);
        if (/pm/i.test(m.time) && h < 12) h += 12;
        if (/am/i.test(m.time) && h === 12) h = 0;
        const hk = `${String(h).padStart(2, '0')}:00`;
        byHour.set(hk, (byHour.get(hk) || 0) + 1);
      }
      if (/<Media omitted>|image omitted|video omitted|audio omitted/i.test(m.text)) {
        mediaCount++;
      } else {
        for (const w of m.text.toLowerCase().replace(/[^a-z0-9']+/g, ' ').split(/\s+/)) {
          if (w.length >= 4) words.set(w, (words.get(w) || 0) + 1);
        }
      }
    }
    return pretty({
      totalMessages: filtered.length,
      participants: bySender.size,
      mediaMessages: mediaCount,
      messagesBySender: Object.fromEntries([...bySender.entries()].sort((a, b) => b[1] - a[1])),
      busiestHours: Object.fromEntries([...byHour.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)),
      topWords: [...words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([word, count]) => ({ word, count })),
      sampleMessages: filtered.slice(0, 15),
    });
  },
};

// ============================================================================
// 4. Jupyter Notebook (.ipynb) Viewer & Converter
// ============================================================================
const jupyterNotebookConverter = {
  fields: [
    pick('outputFormat', 'Action', ['Convert to Markdown', 'Convert to Python (.py)', 'Inspect Notebook Summary']),
    area('input', 'Paste .ipynb JSON', ''),
    files('files', 'Or choose a local .ipynb file', '.ipynb,.json', false, false),
  ],
  async run({ outputFormat, input, files: fl }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    if (!raw.trim()) throw new Error('Paste a Jupyter .ipynb JSON file or choose a local file.');
    const nb = JSON.parse(raw);
    const cells = nb.cells || nb.worksheets?.[0]?.cells || [];
    const joinSrc = (s) => (Array.isArray(s) ? s.join('') : String(s || ''));
    const lang = nb.metadata?.kernelspec?.language || nb.metadata?.language_info?.name || 'python';

    if (outputFormat === 'Inspect Notebook Summary') {
      const codeCells = cells.filter((c) => c.cell_type === 'code');
      const mdCells = cells.filter((c) => c.cell_type === 'markdown');
      const outputsCount = codeCells.reduce((n, c) => n + (c.outputs?.length || 0), 0);
      return pretty({
        nbformat: `${nb.nbformat || '?'}.${nb.nbformat_minor ?? 0}`,
        kernel: nb.metadata?.kernelspec?.display_name || lang,
        totalCells: cells.length,
        codeCells: codeCells.length,
        markdownCells: mdCells.length,
        totalOutputs: outputsCount,
      });
    }

    if (outputFormat === 'Convert to Python (.py)') {
      const parts = cells.map((c, idx) => {
        const src = joinSrc(c.source).trimEnd();
        if (c.cell_type === 'markdown') {
          return `# %% [markdown]\n${src.split('\n').map((l) => `# ${l}`).join('\n')}`;
        }
        return `# %% Cell ${idx + 1}\n${src}`;
      });
      return parts.join('\n\n');
    }

    // Convert to Markdown
    const md = [];
    for (const c of cells) {
      const src = joinSrc(c.source).trimEnd();
      if (c.cell_type === 'markdown') {
        md.push(src);
      } else if (c.cell_type === 'code') {
        md.push(`\`\`\`${lang}\n${src}\n\`\`\``);
        for (const o of c.outputs || []) {
          if (o.output_type === 'error') {
            const tb = Array.isArray(o.traceback) ? o.traceback.join('\n') : String(o.traceback || '');
            const cleanTb = tb.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trimEnd();
            const fallback = [o.ename, o.evalue].filter(Boolean).join(': ');
            const errTxt = cleanTb || fallback;
            if (errTxt) md.push(`> Error:\n\`\`\`\n${errTxt}\n\`\`\``);
          } else {
            const txt = joinSrc(o.text || o.data?.['text/plain']);
            if (txt.trim()) md.push(`> Output:\n\`\`\`\n${txt.trimEnd()}\n\`\`\``);
          }
        }
      }
    }
    return md.join('\n\n');
  },
};

// ============================================================================
// 5. RAG Text Chunker, Context Budget Estimator & Source Formatter
// ============================================================================
const ragTextChunker = {
  fields: [
    pick('mode', 'Mode', ['Chunk text for RAG', 'Context Budget Estimator', 'Format RAG Sources (XML / Markdown)']),
    area('input', 'Source text (or newline-separated RAG snippets for Format mode)', 'GumballZ runs 100% locally in the browser. No files leave your device. Every tool supports WebMCP.'),
    number('chunkTokens', 'Target tokens per chunk (for Chunk mode)', 200, 16, 16000, 1),
    number('overlapTokens', 'Overlap tokens between chunks', 30, 0, 4000, 1),
    pick('contextWindow', 'Model Context Window (for Budget Estimator)', ['8192', '32768', '128000', '200000', '1000000']),
    number('reservedOutputTokens', 'Reserved completion tokens (for Budget Estimator)', 2048, 64, 65536, 1),
    pick('citationStyle', 'Citation format (for Format Sources)', ['XML <sources>', 'Markdown [1]']),
  ],
  run({ mode, input, chunkTokens, overlapTokens, contextWindow, reservedOutputTokens, citationStyle }) {
    const textVal = (input || '').trim();
    if (!textVal) throw new Error('Enter text content first.');

    if (mode === 'Format RAG Sources (XML / Markdown)') {
      const blocks = textVal.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
      if (citationStyle === 'Markdown [1]') {
        return blocks.map((b, i) => `### Source [${i + 1}] (${gptEncode(b).length} tokens)\n${b}`).join('\n\n');
      }
      return `<sources>\n${blocks.map((b, i) => `  <source id="${i + 1}" tokens="${gptEncode(b).length}">\n    ${b.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n  </source>`).join('\n')}\n</sources>`;
    }

    if (mode === 'Context Budget Estimator') {
      const windowSize = Number(contextWindow) || 128000;
      const usedTokens = gptEncode(textVal).length;
      const reserved = Number(reservedOutputTokens) || 2048;
      const remaining = windowSize - usedTokens - reserved;
      return pretty({
        contextWindowTokens: windowSize,
        inputTokens: usedTokens,
        reservedOutputTokens: reserved,
        remainingTokensForHistoryOrRag: remaining,
        utilizationPercent: Number((((usedTokens + reserved) / windowSize) * 100).toFixed(2)),
        fitsInWindow: remaining >= 0,
      });
    }

    // Sentence/paragraph-aware token chunking with strict token-budget enforcement
    const maxTok = Math.max(16, Number(chunkTokens) || 200);
    const overlap = Math.min(maxTok - 1, Math.max(0, Number(overlapTokens) || 0));
    const rawUnits = textVal.split(/(?<=[.!?])\s+|\n{2,}/).map((u) => u.trim()).filter(Boolean);
    // Split any unit that exceeds maxTok into token-bounded slices
    const units = [];
    for (const u of rawUnits) {
      const toks = gptEncode(u);
      if (toks.length <= maxTok) {
        units.push(u);
      } else {
        const step = Math.max(1, maxTok - overlap);
        for (let start = 0; start < toks.length; start += step) {
          const piece = gptDecode(toks.slice(start, start + maxTok)).trim();
          if (piece) units.push(piece);
          if (start + maxTok >= toks.length) break;
        }
      }
    }

    const chunks = [];
    let curUnits = [];
    const emitChunk = (body) => {
      const bodyToks = gptEncode(body);
      chunks.push({ index: chunks.length + 1, tokens: bodyToks.length, chars: body.length, text: body });
      return bodyToks;
    };

    for (const u of units) {
      const candidate = curUnits.length ? [...curUnits, u].join(' ') : u;
      if (curUnits.length && gptEncode(candidate).length > maxTok) {
        const prevToks = emitChunk(curUnits.join(' '));
        if (overlap > 0) {
          const uToks = gptEncode(u).length;
          const allowedOverlap = Math.min(overlap, Math.max(0, maxTok - uToks - 1));
          const overlapText = allowedOverlap > 0 ? gptDecode(prevToks.slice(-allowedOverlap)).trim() : '';
          curUnits = overlapText && gptEncode(`${overlapText} ${u}`).length <= maxTok ? [overlapText, u] : [u];
        } else {
          curUnits = [u];
        }
      } else {
        curUnits.push(u);
      }
    }
    if (curUnits.length) {
      emitChunk(curUnits.join(' '));
    }

    return pretty({
      totalInputTokens: gptEncode(textVal).length,
      targetChunkTokens: maxTok,
      overlapTokens: overlap,
      chunkCount: chunks.length,
      chunks,
    });
  },
};

// ============================================================================
// 6. LLM Fine-Tune JSONL Validator, Train/Val Splitter & Chat Export Viewer
// ============================================================================
const llmJsonlDatasetToolkit = {
  fields: [
    pick('action', 'Action', [
      'Validate Fine-Tune JSONL (OpenAI / Anthropic / DPO)',
      'Split JSONL into Train / Validation / Test',
      'Convert ChatGPT / Claude Export JSON -> Markdown',
    ]),
    area('input', 'Paste JSONL dataset or AI chat export JSON', '{"messages":[{"role":"system","content":"You are helpful."},{"role":"user","content":"Hi"},{"role":"assistant","content":"Hello!"}]}\n'),
    files('files', 'Or choose a local .jsonl / .json file', '.jsonl,.ndjson,.json', false, false),
    number('trainPercent', 'Train split % (for Split mode)', 80, 10, 95, 1),
    number('valPercent', 'Validation split % (for Split mode)', 10, 0, 50, 1),
  ],
  async run({ action, input, files: fl, trainPercent, valPercent }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    if (!raw.trim()) throw new Error('Paste JSONL / AI chat export JSON or choose a local file.');

    if (action === 'Convert ChatGPT / Claude Export JSON -> Markdown') {
      const data = JSON.parse(raw);
      const convs = Array.isArray(data) ? data : [data];
      const out = [];
      for (const c of convs.slice(0, 50)) {
        const title = c.title || c.name || 'Untitled Conversation';
        out.push(`# ${title}\n`);
        // ChatGPT mapping format
        if (c.mapping && typeof c.mapping === 'object') {
          const nodes = Object.values(c.mapping).filter((n) => n.message?.content?.parts?.length);
          for (const n of nodes) {
            const role = n.message.author?.role || 'unknown';
            const textBody = n.message.content.parts.filter((p) => typeof p === 'string').join('\n').trim();
            if (textBody) out.push(`**${role.toUpperCase()}**: ${textBody}\n`);
          }
        } else if (Array.isArray(c.chat_messages || c.messages)) {
          for (const m of (c.chat_messages || c.messages)) {
            const role = m.sender || m.role || 'unknown';
            const textBody = m.text || (typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
            if (textBody) out.push(`**${String(role).toUpperCase()}**: ${textBody}\n`);
          }
        }
      }
      return out.join('\n');
    }

    const rawLines = raw.split(/\r?\n/);
    const nonEmptyLines = [];
    rawLines.forEach((rawLine, idx) => {
      const trimmed = rawLine.trim();
      if (trimmed) nonEmptyLines.push({ lineNum: idx + 1, text: trimmed });
    });

    const records = [];
    const errors = [];
    let totalTokens = 0;
    const seenPrompts = new Set();
    let duplicatePrompts = 0;

    for (const { lineNum, text: line } of nonEmptyLines) {
      let obj;
      try {
        obj = JSON.parse(line);
      } catch (e) {
        errors.push(`Line ${lineNum}: Invalid JSON (${e.message}).`);
        continue;
      }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        errors.push(`Line ${lineNum}: Record must be a JSON object.`);
        continue;
      }
      let recordValid = true;
      if (Array.isArray(obj.messages)) {
        if (!obj.messages.length) {
          errors.push(`Line ${lineNum}: "messages" array cannot be empty.`);
          recordValid = false;
        } else {
          for (let mi = 0; mi < obj.messages.length; mi++) {
            const msg = obj.messages[mi];
            if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
              errors.push(`Line ${lineNum}: messages[${mi}] must be an object.`);
              recordValid = false;
              continue;
            }
            if (typeof msg.role !== 'string' || !msg.role.trim()) {
              errors.push(`Line ${lineNum}: messages[${mi}].role must be a non-empty string.`);
              recordValid = false;
            }
            const validContent = typeof msg.content === 'string' || (Array.isArray(msg.content) && msg.content.every((p) => p && typeof p === 'object'));
            if (!validContent) {
              errors.push(`Line ${lineNum}: messages[${mi}].content must be a string or content-part array.`);
              recordValid = false;
            }
          }
          const roles = obj.messages.map((m) => m?.role);
          if (!roles.includes('assistant')) {
            errors.push(`Line ${lineNum}: Missing "assistant" message.`);
            recordValid = false;
          }
        }
        if (recordValid) {
          const firstUser = obj.messages.find((m) => m.role === 'user')?.content;
          if (typeof firstUser === 'string') {
            if (seenPrompts.has(firstUser)) duplicatePrompts++;
            seenPrompts.add(firstUser);
          }
          const msgText = obj.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
          totalTokens += gptEncode(msgText).length;
        }
      } else if (typeof obj.prompt === 'string' && ('chosen' in obj || 'rejected' in obj)) {
        if (typeof obj.chosen !== 'string' || typeof obj.rejected !== 'string' || !obj.chosen || !obj.rejected) {
          errors.push(`Line ${lineNum}: DPO record requires non-empty string "chosen" and "rejected" fields.`);
          recordValid = false;
        } else {
          totalTokens += gptEncode(`${obj.prompt}\n${obj.chosen}\n${obj.rejected}`).length;
        }
      } else {
        errors.push(`Line ${lineNum}: Expected "messages" array (OpenAI/Anthropic/Llama) or "prompt"+"chosen"+"rejected" (DPO).`);
        recordValid = false;
      }
      if (recordValid) records.push(obj);
    }

    if (action === 'Split JSONL into Train / Validation / Test') {
      const tPct = Number(trainPercent);
      const vPct = Number(valPercent);
      if (!Number.isFinite(tPct) || !Number.isFinite(vPct) || tPct <= 0 || vPct < 0 || tPct + vPct > 100) {
        throw new Error(`Invalid split percentages: train (${tPct}%) + validation (${vPct}%) must be <= 100%.`);
      }
      if (errors.length > 0) {
        throw new Error(`Cannot split dataset with ${errors.length} invalid record(s). First error: ${errors[0]}`);
      }
      if (!records.length) throw new Error('No valid JSONL records to split.');
      const n = records.length;
      const nTrain = Math.min(n, Math.max(1, Math.round((n * tPct) / 100)));
      const nVal = Math.min(n - nTrain, Math.round((n * vPct) / 100));
      const train = records.slice(0, nTrain);
      const val = records.slice(nTrain, nTrain + nVal);
      const test = records.slice(nTrain + nVal);
      const toBlob = (arr) => new Blob([arr.map((r) => JSON.stringify(r)).join('\n') + '\n'], { type: 'application/x-ndjson' });
      const outputs = [{ name: 'train.jsonl', blob: toBlob(train), text: `train: ${train.length} · val: ${val.length} · test: ${test.length}` }];
      if (val.length) outputs.push({ name: 'val.jsonl', blob: toBlob(val) });
      if (test.length) outputs.push({ name: 'test.jsonl', blob: toBlob(test) });
      return outputs;
    }

    return pretty({
      valid: errors.length === 0,
      totalLines: nonEmptyLines.length,
      validRecords: records.length,
      rejectedRecords: nonEmptyLines.length - records.length,
      duplicateUserPrompts: duplicatePrompts,
      totalTokens,
      averageTokensPerRecord: records.length ? Math.round(totalTokens / records.length) : 0,
      errors: errors.slice(0, 30),
    });
  },
};

export const dataFormatsGroup2 = {
  'bank-statement-converter': bankStatementConverter,
  'kindle-clippings-converter': kindleClippingsConverter,
  'whatsapp-chat-analyzer': whatsappChatAnalyzer,
  'jupyter-notebook-converter': jupyterNotebookConverter,
  'rag-text-chunker': ragTextChunker,
  'llm-jsonl-dataset-toolkit': llmJsonlDatasetToolkit,
};

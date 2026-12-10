import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import DOMPurify from 'dompurify';
import { ArrowDownToLine, Copy, FileCode2, FileText, Printer, Upload } from 'lucide-react';
import { copyText, saveDownload } from './main.jsx';
import { choiceInput, textInput, textResult, useWorkspaceWebMcp } from './webmcp.js';

const TEMPLATES = {
  article: `\\documentclass{article}
\\title{Gaussian Integrals and Euler's Identity}
\\author{GumballZ}
\\date{2026}

\\begin{document}
\\maketitle

\\begin{abstract}
A browser-local LaTeX note with typeset math, sections, and PDF export.
\\end{abstract}

\\section{Core Identities}
Euler's identity connects five fundamental constants: $e^{i\\pi} + 1 = 0$.

The Gaussian integral evaluates cleanly in polar coordinates:
$$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$$

\\section{Key Properties}
\\begin{itemize}
  \\item Runs 100\\% locally in your browser with \\textbf{KaTeX} and \\textit{pdf-lib}.
  \\item Supports inline math like $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$.
  \\item Exports standalone HTML, \\texttt{.tex}, and printable PDF.
\\end{itemize}
\\end{document}
`,
  math: `\\title{Calculus \\& Linear Algebra Cheat Sheet}
\\begin{document}
\\maketitle

\\section{Derivatives \\& Integrals}
\\begin{equation}
\\frac{d}{dx}\\left(x^n\\right) = n x^{n-1}, \\qquad \\int_a^b f'(x)\\,dx = f(b) - f(a)
\\end{equation}

\\section{Matrix Determinant}
$$\\det\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} = ad - bc$$

\\section{Quadratic Formula}
For $ax^2 + bx + c = 0$ with $a \\neq 0$:
$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$
\\end{document}
`,
  notes: `\\title{Quick Technical Notes}
\\author{Local Draft}
\\begin{document}
\\maketitle

\\section{Summary}
Write structured notes with \\textbf{bold}, \\textit{italics}, and inline code like \\texttt{O(n log n)}.

\\begin{enumerate}
  \\item Draft your source on the left.
  \\item Inspect the live preview on the right.
  \\item Download PDF, HTML, or \\texttt{.tex}.
\\end{enumerate}
\\end{document}
`,
};

const webMcpInputs = {
  latex: textInput('LaTeX document or math source to compile and preview.'),
  template: choiceInput('Starter template to load when latex is omitted.', ['article', 'math', 'notes']),
  output: choiceInput('Output mode, defaults to preview.', ['preview', 'html', 'pdf', 'diagnostics']),
  throw_on_error: { type: 'boolean', description: 'Return an error if any KaTeX math expression has a syntax error.' },
};

const webMcpOptions = {
  description: 'Compile LaTeX documents and math equations locally in the browser, preview typeset output, and export HTML or PDF. Shows the result in the workspace.',
};

const escapeHtml = value => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

function stripComments(source) {
  return source.split(/\r?\n/).map(line => line.replace(/(?<!\\)%.*$/, '')).join('\n');
}

function extractBraceArg(source, command) {
  const regex = new RegExp(`\\\\${command}\\s*\\{([^}]*)\\}`);
  const match = regex.exec(source);
  return match ? match[1].trim() : '';
}

function safeHref(raw) {
  const trimmed = raw.trim();
  return /^(https?:|mailto:)/i.test(trimmed) ? trimmed : '';
}

function compileLatex(rawSource) {
  const cleaned = stripComments(String(rawSource ?? ''));
  const title = extractBraceArg(cleaned, 'title');
  const author = extractBraceArg(cleaned, 'author');
  const date = extractBraceArg(cleaned, 'date');
  const bodyMatch = /\\begin\{document\}([\s\S]*?)\\end\{document\}/.exec(cleaned);
  let body = bodyMatch ? bodyMatch[1] : cleaned
    .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\usepackage(?:\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\(?:title|author|date)\{[^}]*\}/g, '');

  const mathTokens = [];
  const mathErrors = [];
  const sections = [];
  const plainBlocks = [];

  function stashMath(tex, displayMode) {
    const idx = mathTokens.length;
    let html = '';
    try {
      html = katex.renderToString(tex.trim(), { displayMode, throwOnError: true, strict: false, trust: false });
    } catch (error) {
      mathErrors.push({ expression: tex.trim().slice(0, 120), message: error?.message || String(error) });
      html = katex.renderToString(tex.trim(), { displayMode, throwOnError: false, strict: false, trust: false });
    }
    mathTokens.push({ html, tex: tex.trim(), displayMode });
    return `@@MATH_${idx}@@`;
  }

  // Extract verbatim blocks first so math inside verbatim isn't touched
  const verbatimTokens = [];
  body = body.replace(/\\begin\{verbatim\}([\s\S]*?)\\end\{verbatim\}/g, (_, code) => {
    const idx = verbatimTokens.length;
    verbatimTokens.push(`<pre class="latex-verbatim"><code>${escapeHtml(code.replace(/^\n|\n$/g, ''))}</code></pre>`);
    return `\n\n@@VERB_${idx}@@\n\n`;
  });

  // Display math environments
  body = body.replace(/\\begin\{(equation\*?|align\*?|gather\*?)\}([\s\S]*?)\\end\{\1\}/g, (_, env, inner) => {
    const wrapped = env.startsWith('align') ? `\\begin{aligned}${inner}\\end{aligned}` : env.startsWith('gather') ? `\\begin{gathered}${inner}\\end{gathered}` : inner;
    return `\n\n${stashMath(wrapped, true)}\n\n`;
  });
  body = body.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => `\n\n${stashMath(inner, true)}\n\n`);
  body = body.replace(/\\\[([\s\S]+?)\\\]/g, (_, inner) => `\n\n${stashMath(inner, true)}\n\n`);

  // Inline math
  body = body.replace(/\\\(([\s\S]+?)\\\)/g, (_, inner) => stashMath(inner, false));
  body = body.replace(/(?<!\\)\$(?!\$)([^$\n]+?)(?<!\\)\$/g, (_, inner) => stashMath(inner, false));

  function formatInline(raw) {
    let text = escapeHtml(raw);
    text = text.replace(/\\textbf\{([^{}]*)\}/g, '<strong>$1</strong>');
    text = text.replace(/\\(?:textit|emph)\{([^{}]*)\}/g, '<em>$1</em>');
    text = text.replace(/\\texttt\{([^{}]*)\}/g, '<code>$1</code>');
    text = text.replace(/\\underline\{([^{}]*)\}/g, '<u>$1</u>');
    text = text.replace(/\\href\{([^{}]*)\}\{([^{}]*)\}/g, (_, url, label) => {
      const href = safeHref(url);
      return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
    });
    text = text.replace(/\\url\{([^{}]*)\}/g, (_, url) => {
      const href = safeHref(url);
      return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>` : escapeHtml(url);
    });
    text = text
      .replace(/\\LaTeX\b/g, 'LaTeX')
      .replace(/\\TeX\b/g, 'TeX')
      .replace(/\\(?:newline|\\)/g, '<br/>')
      .replace(/\\([%$&#_{}])/g, '$1')
      .replace(/---/g, '&mdash;')
      .replace(/--/g, '&ndash;');
    return text.replace(/@@MATH_(\d+)@@/g, (_, i) => mathTokens[Number(i)]?.html ?? '');
  }

  function toPlainText(raw) {
    return raw
      .replace(/@@MATH_(\d+)@@/g, (_, i) => {
        const entry = mathTokens[Number(i)];
        return entry ? (entry.displayMode ? `[ ${entry.tex} ]` : entry.tex) : '';
      })
      .replace(/\\(?:textbf|textit|emph|texttt|underline)\{([^{}]*)\}/g, '$1')
      .replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1')
      .replace(/\\url\{([^{}]*)\}/g, '$1')
      .replace(/\\([%$&#_{}])/g, '$1')
      .replace(/\\(?:LaTeX|TeX)\b/g, match => match.slice(1))
      .replace(/\\(?:newline|\\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Convert structural environments to block markers
  const envTokens = [];
  function stashEnv(html, plainEntry) {
    const idx = envTokens.length;
    envTokens.push({ html, plainEntry });
    return `\n\n@@ENV_${idx}@@\n\n`;
  }

  body = body.replace(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/g, (_, inner) => {
    const trimmed = inner.trim();
    return stashEnv(`<section class="latex-abstract"><strong>Abstract.</strong> ${formatInline(trimmed)}</section>`, { kind: 'abstract', text: toPlainText(trimmed) });
  });
  body = body.replace(/\\begin\{quote\}([\s\S]*?)\\end\{quote\}/g, (_, inner) => {
    const trimmed = inner.trim();
    return stashEnv(`<blockquote>${formatInline(trimmed)}</blockquote>`, { kind: 'quote', text: toPlainText(trimmed) });
  });
  body = body.replace(/\\begin\{(itemize|enumerate)\}([\s\S]*?)\\end\{\1\}/g, (_, kind, inner) => {
    const tag = kind === 'enumerate' ? 'ol' : 'ul';
    const items = inner.split(/\\item\b/).map(s => s.trim()).filter(Boolean);
    const html = `<${tag}>${items.map(item => `<li>${formatInline(item)}</li>`).join('')}</${tag}>`;
    return stashEnv(html, { kind: tag, items: items.map(toPlainText) });
  });

  const chunks = body.split(/\n\s*\n/).map(chunk => chunk.trim()).filter(Boolean);
  const htmlParts = [];

  const titleHtml = (title || author || date)
    ? `<header class="latex-title-block">${title ? `<h1>${formatInline(title)}</h1>` : ''}${author ? `<p class="latex-author">${formatInline(author)}</p>` : ''}${date ? `<p class="latex-date">${formatInline(date)}</p>` : ''}</header>`
    : '';

  if (titleHtml && !/\\maketitle\b/.test(body)) {
    htmlParts.push(titleHtml);
    if (title) plainBlocks.push({ kind: 'title', text: toPlainText(title) });
    if (author || date) plainBlocks.push({ kind: 'meta', text: [toPlainText(author), toPlainText(date)].filter(Boolean).join(' — ') });
  }

  for (const chunk of chunks) {
    if (/^\\maketitle\b$/.test(chunk)) {
      if (titleHtml) {
        htmlParts.push(titleHtml);
        if (title) plainBlocks.push({ kind: 'title', text: toPlainText(title) });
        if (author || date) plainBlocks.push({ kind: 'meta', text: [toPlainText(author), toPlainText(date)].filter(Boolean).join(' — ') });
      }
      continue;
    }
    const verbMatch = /^@@VERB_(\d+)@@$/.exec(chunk);
    if (verbMatch) {
      htmlParts.push(verbatimTokens[Number(verbMatch[1])]);
      plainBlocks.push({ kind: 'code', text: verbatimTokens[Number(verbMatch[1])].replace(/<[^>]+>/g, '') });
      continue;
    }
    const envMatch = /^@@ENV_(\d+)@@$/.exec(chunk);
    if (envMatch) {
      const entry = envTokens[Number(envMatch[1])];
      htmlParts.push(entry.html);
      plainBlocks.push(entry.plainEntry);
      continue;
    }
    const mathOnly = /^@@MATH_(\d+)@@$/.exec(chunk);
    if (mathOnly) {
      const m = mathTokens[Number(mathOnly[1])];
      htmlParts.push(`<div class="latex-display-math">${m.html}</div>`);
      plainBlocks.push({ kind: 'math', text: m.tex });
      continue;
    }

    // Handle heading commands possibly followed by body text in the same chunk
    const lines = chunk.split(/\r?\n/);
    let paragraph = [];
    const flushPara = () => {
      if (!paragraph.length) return;
      const joined = paragraph.join(' ').trim();
      if (joined) {
        htmlParts.push(`<p>${formatInline(joined)}</p>`);
        plainBlocks.push({ kind: 'p', text: toPlainText(joined) });
      }
      paragraph = [];
    };
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed === '\\maketitle') {
        flushPara();
        if (titleHtml) {
          htmlParts.push(titleHtml);
          if (title) plainBlocks.push({ kind: 'title', text: toPlainText(title) });
          if (author || date) plainBlocks.push({ kind: 'meta', text: [toPlainText(author), toPlainText(date)].filter(Boolean).join(' — ') });
        }
        continue;
      }
      const sec = /^\\(section|subsection|subsubsection|paragraph)\*?\{([^{}]*)\}\s*(.*)$/.exec(trimmed);
      if (sec) {
        flushPara();
        const tag = sec[1] === 'section' ? 'h2' : sec[1] === 'subsection' ? 'h3' : 'h4';
        const headingText = toPlainText(sec[2]);
        sections.push(headingText);
        htmlParts.push(`<${tag}>${formatInline(sec[2])}</${tag}>`);
        plainBlocks.push({ kind: tag, text: headingText });
        if (sec[3]) paragraph.push(sec[3]);
        continue;
      }
      if (trimmed === '\\hline') {
        flushPara();
        htmlParts.push('<hr/>');
        continue;
      }
      paragraph.push(trimmed);
    }
    flushPara();
  }

  const rawHtml = htmlParts.join('\n');
  const sanitized = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true, mathMl: true, svg: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input'],
  });

  return {
    title: toPlainText(title) || 'Untitled LaTeX Document',
    author: toPlainText(author),
    date: toPlainText(date),
    sections,
    mathBlocks: mathTokens.length,
    mathErrors,
    html: sanitized,
    plainBlocks,
  };
}

function buildStandaloneHtml(compiled) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(compiled.title)}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; max-width: 740px; margin: 40px auto; padding: 0 24px; line-height: 1.65; color: #161616; background: #fff; }
  h1, h2, h3, h4 { font-family: Georgia, serif; line-height: 1.25; }
  .latex-title-block { text-align: center; margin-bottom: 28px; }
  .latex-author, .latex-date { margin: 4px 0; color: #444; }
  .latex-abstract { margin: 18px 24px; font-size: 0.94rem; }
  .latex-display-math { margin: 18px 0; text-align: center; overflow-x: auto; }
  .latex-verbatim { background: #f4f4f4; padding: 12px; border-radius: 4px; overflow-x: auto; font-size: 0.9rem; }
  blockquote { border-left: 3px solid #999; margin: 14px 0; padding-left: 14px; color: #333; }
</style>
</head>
<body>
${compiled.html}
</body>
</html>
`;
}

function sanitizePdfText(value) {
  return String(value ?? '').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function wrapText(text, font, size, maxWidth) {
  const words = sanitizePdfText(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = line + ' ' + words[i];
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate;
    else { lines.push(line); line = words[i]; }
  }
  lines.push(line);
  return lines;
}

async function buildLatexPdfBlob(compiled) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(sanitizePdfText(compiled.title));
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 56;
  const maxWidth = pageWidth - margin * 2;
  let page = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  function ensureSpace(height) {
    if (y - height < margin) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  }

  function drawWrapped(text, font, size, { indent = 0, gap = 6, color = rgb(0.1, 0.1, 0.1), center = false } = {}) {
    const lines = wrapText(text, font, size, maxWidth - indent);
    const lineHeight = size * 1.4;
    for (const line of lines) {
      ensureSpace(lineHeight);
      const x = center ? (pageWidth - font.widthOfTextAtSize(line, size)) / 2 : margin + indent;
      page.drawText(line, { x, y: y - size, size, font, color });
      y -= lineHeight;
    }
    y -= gap;
  }

  const blocks = compiled.plainBlocks.length ? compiled.plainBlocks : [{ kind: 'p', text: '(empty document)' }];
  for (const block of blocks) {
    if (block.kind === 'title') drawWrapped(block.text, bold, 19, { gap: 4, center: true });
    else if (block.kind === 'meta') drawWrapped(block.text, serif, 11, { gap: 14, color: rgb(0.35, 0.35, 0.35), center: true });
    else if (block.kind === 'h2') { y -= 6; drawWrapped(block.text, bold, 14, { gap: 6 }); }
    else if (block.kind === 'h3' || block.kind === 'h4') { y -= 4; drawWrapped(block.text, bold, 12, { gap: 5 }); }
    else if (block.kind === 'math') drawWrapped(block.text, mono, 10.5, { indent: 16, gap: 10, color: rgb(0.12, 0.2, 0.35) });
    else if (block.kind === 'code') drawWrapped(block.text, mono, 9.5, { indent: 12, gap: 8 });
    else if (block.kind === 'abstract') drawWrapped('Abstract: ' + block.text, serif, 10.5, { indent: 18, gap: 10 });
    else if (block.kind === 'quote') drawWrapped(block.text, serif, 11, { indent: 18, gap: 8, color: rgb(0.25, 0.25, 0.25) });
    else if (block.kind === 'ul' || block.kind === 'ol') {
      block.items.forEach((item, index) => {
        const prefix = block.kind === 'ol' ? `${index + 1}. ` : '- ';
        drawWrapped(prefix + item, serif, 11, { indent: 14, gap: 3 });
      });
      y -= 5;
    } else {
      drawWrapped(block.text, serif, 11.5, { gap: 8 });
    }
  }

  const bytes = await doc.save();
  return new Blob([bytes], { type: 'application/pdf' });
}

export function LatexEditor({ tool, incoming, remember, notify }) {
  const [source, setSource] = useState(TEMPLATES.article);
  const [pdfBlob, setPdfBlob] = useState(null);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!incoming?.length) return;
    let active = true;
    incoming[0].text().then(text => {
      if (active) { setSource(text); setPdfBlob(null); }
    }).catch(() => {});
    return () => { active = false; };
  }, [incoming]);

  const compiled = useMemo(() => compileLatex(source), [source]);

  async function handleExportPdf() {
    setExporting(true);
    try {
      const blob = await buildLatexPdfBlob(compiled);
      setPdfBlob(blob);
      saveDownload('document.pdf', blob);
      notify?.('PDF exported locally.');
    } finally {
      setExporting(false);
    }
  }

  function handleExportHtml() {
    const blob = new Blob([buildStandaloneHtml(compiled)], { type: 'text/html' });
    saveDownload('document.html', blob);
    notify?.('HTML exported locally.');
  }

  function handleExportTex() {
    const blob = new Blob([source], { type: 'application/x-tex' });
    saveDownload('document.tex', blob);
  }

  function handlePrint() {
    const popup = window.open('', '_blank', 'noopener,noreferrer');
    if (!popup) {
      notify?.('Allow popups to print or save as PDF, or use Download PDF.');
      return;
    }
    popup.document.write(buildStandaloneHtml(compiled));
    popup.document.close();
    popup.focus();
    popup.print();
  }

  useWorkspaceWebMcp(tool, webMcpInputs, webMcpOptions, async (args, signal) => {
    const nextSource = args.latex ?? (args.template ? TEMPLATES[args.template] : source);
    if (!nextSource.trim()) throw new Error('Provide LaTeX source or choose a template.');
    const nextCompiled = compileLatex(nextSource);
    if (args.throw_on_error && nextCompiled.mathErrors.length > 0) {
      const first = nextCompiled.mathErrors[0];
      throw new Error(`LaTeX math error in "${first.expression}": ${first.message}`);
    }
    const mode = args.output ?? 'preview';
    let downloads = 0;
    let nextPdf = null;
    if (mode === 'pdf') {
      nextPdf = await buildLatexPdfBlob(nextCompiled);
      if (signal.aborted) return { status: 'cancelled' };
      downloads = 1;
    } else if (mode === 'html') {
      downloads = 1;
    }
    setSource(nextSource);
    setPdfBlob(nextPdf);

    const summary = mode === 'html'
      ? buildStandaloneHtml(nextCompiled)
      : mode === 'diagnostics'
        ? JSON.stringify({ title: nextCompiled.title, sections: nextCompiled.sections, mathBlocks: nextCompiled.mathBlocks, mathErrors: nextCompiled.mathErrors }, null, 2)
        : `Compiled "${nextCompiled.title}" (${nextCompiled.sections.length} section(s), ${nextCompiled.mathBlocks} math block(s), ${nextCompiled.mathErrors.length} error(s)).${mode === 'pdf' ? ' PDF ready to download in workspace.' : ''}`;

    return {
      status: 'ok',
      output: mode,
      title: nextCompiled.title,
      sections: nextCompiled.sections,
      mathBlocks: nextCompiled.mathBlocks,
      mathErrors: nextCompiled.mathErrors,
      downloads,
      ...textResult(summary),
    };
  });

  return <div className="workspace-grid latex-workspace">
    <section className="panel stack">
      <div className="section-title">
        <h2>LaTeX Source</h2>
        <div className="latex-toolbar">
          {Object.keys(TEMPLATES).map(name => (
            <button key={name} type="button" className="quiet" onClick={() => { setSource(TEMPLATES[name]); setPdfBlob(null); }}>
              {name[0].toUpperCase() + name.slice(1)}
            </button>
          ))}
          <button type="button" className="quiet" onClick={() => fileRef.current?.click()}><Upload size={14}/> Open .tex</button>
          <input ref={fileRef} className="sr-only" type="file" accept=".tex,.latex,.txt" onChange={event => {
            const file = event.target.files?.[0];
            if (!file) return;
            remember?.([file]);
            file.text().then(text => { setSource(text); setPdfBlob(null); });
            event.target.value = '';
          }}/>
        </div>
      </div>

      <label className="sr-only" htmlFor="latex-editor-source">LaTeX source</label>
      <textarea
        id="latex-editor-source"
        className="latex-source"
        rows={18}
        spellCheck={false}
        value={source}
        onChange={event => { setSource(event.target.value); setPdfBlob(null); }}
      />

      <div className="form-actions">
        <button type="button" className="btn accent" disabled={exporting} onClick={() => void handleExportPdf()}>
          <ArrowDownToLine size={16}/> {exporting ? 'Building PDF…' : 'Download PDF'}
        </button>
        <button type="button" className="btn" onClick={handleExportHtml}><FileCode2 size={15}/> HTML</button>
        <button type="button" className="btn" onClick={handleExportTex}><FileText size={15}/> .tex</button>
        <button type="button" className="btn" onClick={handlePrint}><Printer size={15}/> Print PDF</button>
        <button type="button" className="btn" onClick={() => copyText(source, notify)}><Copy size={14}/> Copy</button>
      </div>
    </section>

    <section className="panel stack result-panel" aria-live="polite">
      <div className="section-title">
        <h2>Typeset Preview</h2>
        <span className="eyebrow"><i/> {compiled.mathBlocks} math · {compiled.mathErrors.length} errors</span>
      </div>

      {compiled.mathErrors.length > 0 && (
        <div className="error" role="alert">
          {compiled.mathErrors.length} math syntax error(s): {compiled.mathErrors[0].message}
        </div>
      )}

      <article className="latex-preview" dangerouslySetInnerHTML={{ __html: compiled.html || '<p class="muted">Enter LaTeX on the left to preview.</p>' }}/>

      {pdfBlob && (
        <button type="button" className="btn" onClick={() => saveDownload('document.pdf', pdfBlob)}>
          <ArrowDownToLine size={16}/> document.pdf ({Math.max(1, Math.round(pdfBlob.size / 1024))} KB)
        </button>
      )}
    </section>
  </div>;
}

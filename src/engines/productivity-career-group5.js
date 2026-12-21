import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { area, text, number, pick, flag, files, pretty, bytes, escapeHtml } from './common.js';

// ============================================================================
// 1. Resume & Cover Letter Builder (ATS PDF + Print HTML)
// ============================================================================
function wrapByMeasure(str, measure, maxWidth) {
  const paragraphs = String(str || '').split(/\r?\n/);
  const out = [];
  const pushOversizedToken = (tok) => {
    let chunk = '';
    for (const ch of [...tok]) {
      const next = chunk + ch;
      if (chunk && measure(next) > maxWidth) {
        out.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    return chunk;
  };
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let cur = '';
    for (const w of words) {
      if (measure(w) > maxWidth) {
        if (cur) { out.push(cur); cur = ''; }
        cur = pushOversizedToken(w);
        continue;
      }
      const candidate = cur ? `${cur} ${w}` : w;
      if (cur && measure(candidate) > maxWidth) {
        out.push(cur);
        cur = w;
      } else {
        cur = candidate;
      }
    }
    if (cur) out.push(cur);
  }
  return out.length ? out : [''];
}

function wrapTextLines(str, font, size, maxWidth) {
  return wrapByMeasure(str, (s) => font.widthOfTextAtSize(s, size), maxWidth);
}

function hasNonWinAnsi(font, values) {
  const fields = [
    values.fullName, values.headline, values.contact, values.summary,
    values.experience, values.education, values.skills,
    values.targetCompany, values.targetRole, values.coverLetterBody,
  ];
  for (const val of fields) {
    if (!val) continue;
    try { font.encodeText(String(val)); } catch { return true; }
  }
  return false;
}

function sanitizeForWinAnsi(font, str) {
  let out = '';
  for (const ch of [...String(str || '')]) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      const folded = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      let added = false;
      for (const fc of [...folded]) {
        try { font.encodeText(fc); out += fc; added = true; } catch {}
      }
      if (!added) out += '?';
    }
  }
  return out;
}

async function renderUnicodeResumePdfCanvas(values) {
  const W = 612, H = 792, dpiScale = 2;
  const margin = 48, contentW = W - margin * 2;
  const makePageCanvas = () => {
    const c = document.createElement('canvas');
    c.width = W * dpiScale;
    c.height = H * dpiScale;
    const ctx = c.getContext('2d');
    ctx.scale(dpiScale, dpiScale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'top';
    return { canvas: c, ctx };
  };
  const pages = [makePageCanvas()];
  let cur = pages[0];
  let y = margin;

  const ensureSpace = (needed) => {
    if (y + needed > H - margin) {
      cur = makePageCanvas();
      pages.push(cur);
      y = margin;
    }
  };
  const drawLines = (str, { bold = false, size = 10, color = '#1f242e', indent = 0, lineGap = 4 } = {}) => {
    cur.ctx.font = `${bold ? '700' : '400'} ${size}px system-ui, -apple-system, "Noto Sans CJK SC", sans-serif`;
    cur.ctx.fillStyle = color;
    const lines = wrapByMeasure(str, (s) => cur.ctx.measureText(s).width, contentW - indent);
    for (const line of lines) {
      ensureSpace(size + lineGap);
      cur.ctx.font = `${bold ? '700' : '400'} ${size}px system-ui, -apple-system, "Noto Sans CJK SC", sans-serif`;
      cur.ctx.fillStyle = color;
      cur.ctx.fillText(line, margin + indent, y);
      y += size + lineGap;
    }
  };
  const drawHeading = (title) => {
    y += 6;
    ensureSpace(24);
    cur.ctx.font = '700 10.5px system-ui, -apple-system, "Noto Sans CJK SC", sans-serif';
    cur.ctx.fillStyle = '#1a408c';
    cur.ctx.fillText(title.toUpperCase(), margin, y);
    y += 15;
    cur.ctx.strokeStyle = '#bfcce0';
    cur.ctx.lineWidth = 0.8;
    cur.ctx.beginPath();
    cur.ctx.moveTo(margin, y);
    cur.ctx.lineTo(W - margin, y);
    cur.ctx.stroke();
    y += 8;
  };

  drawLines(values.fullName || 'Your Name', { bold: true, size: 20, color: '#0f1729', lineGap: 5 });
  if (values.headline) drawLines(values.headline, { size: 11.5, color: '#405270', lineGap: 4 });
  if (values.contact) drawLines(values.contact, { size: 9.5, color: '#59667a', lineGap: 8 });

  if (values.mode === 'Cover Letter (PDF + HTML)') {
    drawHeading(`Application: ${values.targetRole || 'Role'} at ${values.targetCompany || 'Company'}`);
    drawLines(new Date().toISOString().slice(0, 10), { size: 9.5, color: '#667385', lineGap: 10 });
    for (const para of String(values.coverLetterBody || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
      drawLines(para, { size: 10.5, lineGap: 5 });
      y += 6;
    }
    y += 8;
    drawLines(`Sincerely,\n${values.fullName || ''}`, { bold: true, size: 10.5, lineGap: 4 });
  } else {
    if (values.summary?.trim()) {
      drawHeading('Professional Summary');
      drawLines(values.summary.trim(), { size: 10, lineGap: 4 });
    }
    const expRows = String(values.experience || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (expRows.length) {
      drawHeading('Experience');
      for (const row of expRows) {
        const [role = '', company = '', dates = '', bullets = ''] = row.split('|').map((s) => s.trim());
        ensureSpace(28);
        drawLines(`${role}${company ? ` — ${company}` : ''}${dates ? `  (${dates})` : ''}`, { bold: true, size: 10.5, lineGap: 3 });
        for (const b of bullets.split(';').map((s) => s.trim()).filter(Boolean)) {
          drawLines(`• ${b}`, { size: 9.8, indent: 10, lineGap: 3.5 });
        }
        y += 4;
      }
    }
    const eduRows = String(values.education || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (eduRows.length) {
      drawHeading('Education');
      for (const row of eduRows) {
        const [deg = '', school = '', year = ''] = row.split('|').map((s) => s.trim());
        drawLines(`${deg}${school ? ` — ${school}` : ''}${year ? ` (${year})` : ''}`, { size: 10, lineGap: 4 });
      }
    }
    if (values.skills?.trim()) {
      drawHeading('Skills');
      drawLines(values.skills.split(',').map((s) => s.trim()).filter(Boolean).join('  ·  '), { size: 9.8, lineGap: 4 });
    }
  }

  const doc = await PDFDocument.create();
  for (const p of pages) {
    const pngBlob = await new Promise((resolve) => p.canvas.toBlob(resolve, 'image/png'));
    const img = await doc.embedPng(await pngBlob.arrayBuffer());
    const pdfPage = doc.addPage([W, H]);
    pdfPage.drawImage(img, { x: 0, y: 0, width: W, height: H });
  }
  return doc.save();
}

export async function buildResumePdf({
  mode, fullName, headline, contact, summary, experience, education, skills,
  targetCompany, targetRole, coverLetterBody,
}) {
  const values = {
    mode, fullName, headline, contact, summary, experience, education, skills,
    targetCompany, targetRole, coverLetterBody,
  };
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const needsUnicodeFallback = hasNonWinAnsi(font, values);
  if (needsUnicodeFallback && typeof document !== 'undefined') {
    return renderUnicodeResumePdfCanvas(values);
  }

  const W = 612, H = 792, margin = 48, contentW = W - margin * 2;
  let page = doc.addPage([W, H]);
  let y = H - margin;

  const ensureSpace = (needed) => {
    if (y - needed < margin) {
      page = doc.addPage([W, H]);
      y = H - margin;
    }
  };
  const safe = (f, s) => (needsUnicodeFallback ? sanitizeForWinAnsi(f, s) : String(s || ''));
  const drawLines = (str, { f = font, size = 10, color = rgb(0.12, 0.14, 0.18), indent = 0, lineGap = 4 } = {}) => {
    const clean = safe(f, str);
    for (const line of wrapTextLines(clean, f, size, contentW - indent)) {
      ensureSpace(size + lineGap);
      page.drawText(line, { x: margin + indent, y: y - size, size, font: f, color });
      y -= size + lineGap;
    }
  };
  const drawHeading = (title) => {
    y -= 6;
    ensureSpace(24);
    page.drawText(safe(bold, title.toUpperCase()), { x: margin, y: y - 11, size: 10.5, font: bold, color: rgb(0.1, 0.25, 0.55) });
    y -= 15;
    page.drawLine({ start: { x: margin, y }, end: { x: W - margin, y }, thickness: 0.8, color: rgb(0.75, 0.8, 0.88) });
    y -= 8;
  };

  // Header
  drawLines(fullName || 'Your Name', { f: bold, size: 20, color: rgb(0.06, 0.09, 0.16), lineGap: 5 });
  if (headline) drawLines(headline, { f: font, size: 11.5, color: rgb(0.25, 0.32, 0.44), lineGap: 4 });
  if (contact) drawLines(contact, { f: font, size: 9.5, color: rgb(0.35, 0.4, 0.48), lineGap: 8 });

  if (mode === 'Cover Letter (PDF + HTML)') {
    drawHeading(`Application: ${targetRole || 'Role'} at ${targetCompany || 'Company'}`);
    const today = new Date().toISOString().slice(0, 10);
    drawLines(today, { size: 9.5, color: rgb(0.4, 0.45, 0.52), lineGap: 10 });
    for (const para of String(coverLetterBody || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
      drawLines(para, { size: 10.5, lineGap: 5 });
      y -= 6;
    }
    y -= 8;
    drawLines(`Sincerely,\n${fullName || ''}`, { f: bold, size: 10.5, lineGap: 4 });
  } else {
    if (summary?.trim()) {
      drawHeading('Professional Summary');
      drawLines(summary.trim(), { size: 10, lineGap: 4 });
    }
    const expRows = String(experience || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (expRows.length) {
      drawHeading('Experience');
      for (const row of expRows) {
        const [role = '', company = '', dates = '', bullets = ''] = row.split('|').map((s) => s.trim());
        ensureSpace(28);
        drawLines(`${role}${company ? ` — ${company}` : ''}${dates ? `  (${dates})` : ''}`, { f: bold, size: 10.5, lineGap: 3 });
        for (const b of bullets.split(';').map((s) => s.trim()).filter(Boolean)) {
          drawLines(`• ${b}`, { size: 9.8, indent: 10, lineGap: 3.5 });
        }
        y -= 4;
      }
    }
    const eduRows = String(education || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (eduRows.length) {
      drawHeading('Education');
      for (const row of eduRows) {
        const [deg = '', school = '', year = ''] = row.split('|').map((s) => s.trim());
        drawLines(`${deg}${school ? ` — ${school}` : ''}${year ? ` (${year})` : ''}`, { size: 10, lineGap: 4 });
      }
    }
    if (skills?.trim()) {
      drawHeading('Skills');
      drawLines(skills.split(',').map((s) => s.trim()).filter(Boolean).join('  ·  '), { size: 9.8, lineGap: 4 });
    }
  }

  return doc.save();
}

function buildResumeHtml(v) {
  const esc = escapeHtml;
  if (v.mode === 'Cover Letter (PDF + HTML)') {
    const paras = String(v.coverLetterBody || '').split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p.trim())}</p>`).join('\n');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(v.fullName)} — Cover Letter</title><style>body{font-family:system-ui,sans-serif;max-width:740px;margin:40px auto;line-height:1.55;color:#111827}h1{margin:0 0 4px}p.meta{color:#4b5563;margin:0 0 24px}</style></head><body><h1>${esc(v.fullName)}</h1><p class="meta">${esc(v.headline)} · ${esc(v.contact)}</p><h2>${esc(v.targetRole)} — ${esc(v.targetCompany)}</h2>${paras}<p><strong>Sincerely,</strong><br>${esc(v.fullName)}</p></body></html>`;
  }
  const expHtml = String(v.experience || '').split(/\r?\n/).filter(Boolean).map((row) => {
    const [role = '', company = '', dates = '', bullets = ''] = row.split('|').map((s) => s.trim());
    const lis = bullets.split(';').map((b) => b.trim()).filter(Boolean).map((b) => `<li>${esc(b)}</li>`).join('');
    return `<div><h3>${esc(role)} — ${esc(company)} <span>(${esc(dates)})</span></h3><ul>${lis}</ul></div>`;
  }).join('\n');
  const eduHtml = String(v.education || '').split(/\r?\n/).filter(Boolean).map((row) => `<p>${esc(row.replaceAll('|', ' — '))}</p>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(v.fullName)} — Resume</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:36px auto;line-height:1.5;color:#111827}h1{margin:0}h2{border-bottom:1px solid #cbd5e1;padding-bottom:4px;text-transform:uppercase;font-size:13px;color:#1e40af;margin-top:22px}h3{margin:10px 0 4px;font-size:15px}h3 span{font-weight:400;color:#64748b}ul{margin:4px 0 12px}</style></head><body><h1>${esc(v.fullName)}</h1><p>${esc(v.headline)} · ${esc(v.contact)}</p><h2>Summary</h2><p>${esc(v.summary)}</p><h2>Experience</h2>${expHtml}<h2>Education</h2>${eduHtml}<h2>Skills</h2><p>${esc(v.skills)}</p></body></html>`;
}

const resumeCoverLetterBuilder = {
  fields: [
    pick('mode', 'Document Type', ['ATS Resume (PDF + HTML)', 'Cover Letter (PDF + HTML)']),
    text('fullName', 'Full Name', 'Alex Rivera'),
    text('headline', 'Headline / Title', 'Senior Full-Stack Engineer'),
    text('contact', 'Contact line (Email · Phone · Location · Website)', 'alex@example.com · San Francisco, CA · github.com/alex'),
    area('summary', 'Professional Summary (Resume mode)', 'Product-focused software engineer with 8+ years building fast, privacy-first web applications and distributed APIs.'),
    area('experience', 'Experience — one per line: Role | Company | Dates | Bullet 1; Bullet 2', 'Staff Engineer | Acme Cloud | 2022–Present | Reduced p95 API latency by 48%; Led migration to local-first web tools\nSoftware Engineer | Northstar Labs | 2019–2022 | Built real-time analytics dashboard used by 40k teams'),
    area('education', 'Education — one per line: Degree | School | Year', 'B.S. Computer Science | State University | 2019'),
    text('skills', 'Skills (comma-separated)', 'TypeScript, React, Node.js, PostgreSQL, WebAssembly, Security'),
    text('targetCompany', 'Target Company (Cover Letter mode)', 'Horizon Tech'),
    text('targetRole', 'Target Role (Cover Letter mode)', 'Principal Frontend Engineer'),
    area('coverLetterBody', 'Cover Letter Body (Cover Letter mode)', 'Dear Hiring Team,\n\nI am excited to apply for the Principal Frontend Engineer role at Horizon Tech. Over the past eight years I have shipped high-reliability browser applications focused on speed and user privacy.\n\nI would welcome the opportunity to discuss how my experience can help your team.'),
  ],
  action: 'Generate PDF & HTML',
  async run(values) {
    const pdfBytes = await buildResumePdf(values);
    const html = buildResumeHtml(values);
    const slug = (values.fullName || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'document';
    const kind = values.mode.startsWith('Cover') ? 'cover-letter' : 'resume';
    return [
      {
        name: `${slug}-${kind}.pdf`,
        blob: new Blob([pdfBytes], { type: 'application/pdf' }),
        text: `Generated ATS-friendly ${kind} PDF (${bytes(pdfBytes.length)}) and HTML copy.`,
      },
      {
        name: `${slug}-${kind}.html`,
        blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
      },
    ];
  },
};

// ============================================================================
// 2. HTML Email Signature Generator
// ============================================================================
const emailSignatureGenerator = {
  fields: [
    pick('template', 'Signature Style', ['Accent Left Bar', 'Classic Horizontal', 'Minimal Compact']),
    text('fullName', 'Full Name', 'Jordan Lee'),
    text('jobTitle', 'Job Title', 'Product Designer'),
    text('company', 'Company', 'Bean Studio'),
    text('email', 'Email', 'jordan@example.com'),
    text('phone', 'Phone', '+1 (555) 234-5678'),
    text('website', 'Website URL', 'https://example.com'),
    text('linkedin', 'LinkedIn / Social URL (optional)', ''),
    { name: 'accentColor', label: 'Accent color', type: 'color', default: '#2563eb' },
  ],
  action: 'Generate Signature HTML',
  run({ template, fullName, jobTitle, company, email, phone, website, linkedin, accentColor }) {
    const esc = escapeHtml;
    const color = /^#[0-9a-fA-F]{6}$/.test(accentColor || '') ? accentColor : '#2563eb';
    const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u.trim() : '');
    const web = safeUrl(website);
    const li = safeUrl(linkedin);

    const links = [
      email ? `<a href="mailto:${esc(email)}" style="color:${color};text-decoration:none;">${esc(email)}</a>` : '',
      phone ? `<span style="color:#334155;">${esc(phone)}</span>` : '',
      web ? `<a href="${esc(web)}" style="color:${color};text-decoration:none;">${esc(web.replace(/^https?:\/\//, ''))}</a>` : '',
      li ? `<a href="${esc(li)}" style="color:${color};text-decoration:none;">LinkedIn</a>` : '',
    ].filter(Boolean);

    let html;
    if (template === 'Minimal Compact') {
      html = `<table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#0f172a;line-height:1.45;"><tr><td><strong>${esc(fullName)}</strong> · <span style="color:#475569;">${esc(jobTitle)}${company ? `, ${esc(company)}` : ''}</span><br>${links.join(' &nbsp;|&nbsp; ')}</td></tr></table>`;
    } else if (template === 'Classic Horizontal') {
      html = `<table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#0f172a;line-height:1.5;"><tr><td style="padding-right:16px;border-right:2px solid ${color};"><strong style="font-size:15px;">${esc(fullName)}</strong><br><span style="color:#475569;">${esc(jobTitle)}</span><br><strong style="color:${color};">${esc(company)}</strong></td><td style="padding-left:16px;">${links.join('<br>')}</td></tr></table>`;
    } else {
      html = `<table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#0f172a;line-height:1.5;border-left:4px solid ${color};padding-left:12px;"><tr><td style="padding-left:12px;"><strong style="font-size:15px;color:#0f172a;">${esc(fullName)}</strong><br><span style="color:#475569;">${esc(jobTitle)}${company ? ` · <strong style="color:${color};">${esc(company)}</strong>` : ''}</span><br><span style="font-size:12px;">${links.join(' &nbsp;·&nbsp; ')}</span></td></tr></table>`;
    }

    return [{
      name: 'email-signature.html',
      blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
      text: html,
    }];
  },
};

// ============================================================================
// 3. Visual Diagram Studio (Flowchart, Mind Map, ERD & Gantt SVG Generator)
// ============================================================================
export function renderVisualDiagramSvg(diagramType, raw) {
  const esc = escapeHtml;
  const lines = String(raw || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('Enter diagram lines to render.');

  if (diagramType === 'Gantt Chart') {
    const tasks = lines.map((line, i) => {
      const [name = `Task ${i + 1}`, startStr = '0', durStr = '3', group = 'Default'] = line.split('|').map((s) => s.trim());
      return { name, start: Math.max(0, Number(startStr) || 0), dur: Math.max(1, Number(durStr) || 1), group };
    });
    const actualSpan = Math.max(1, ...tasks.map((t) => t.start + t.dur));
    const leftW = 190, chartW = Math.min(720, Math.max(240, actualSpan * 42)), rowH = 34, topH = 44;
    const pxPerDay = chartW / actualSpan;
    const W = leftW + chartW + 30;
    const H = topH + tasks.length * rowH + 24;
    const palette = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#e11d48'];
    const groups = [...new Set(tasks.map((t) => t.group))];

    const maxTicks = 14;
    const tickStep = Math.max(1, Math.ceil(actualSpan / maxTicks));
    const grid = [];
    for (let d = 0; d <= actualSpan; d += tickStep) {
      const x = leftW + d * pxPerDay;
      grid.push(`<line x1="${x.toFixed(1)}" y1="${topH}" x2="${x.toFixed(1)}" y2="${H - 12}" stroke="#e2e8f0" stroke-width="1"/>`);
      if (d < actualSpan) {
        const labelX = Math.min(leftW + chartW - 16, x + (Math.min(tickStep, actualSpan - d) * pxPerDay) / 2);
        grid.push(`<text x="${labelX.toFixed(1)}" y="28" text-anchor="middle" font-size="11" fill="#475569">D${d + 1}</text>`);
      }
    }
    if (actualSpan % tickStep !== 0) {
      const endX = leftW + chartW;
      grid.push(`<line x1="${endX.toFixed(1)}" y1="${topH}" x2="${endX.toFixed(1)}" y2="${H - 12}" stroke="#e2e8f0" stroke-width="1"/>`);
    }
    const bars = tasks.map((t, i) => {
      const y = topH + i * rowH + 7;
      const x = leftW + t.start * pxPerDay;
      const w = Math.max(8, t.dur * pxPerDay);
      const fill = palette[groups.indexOf(t.group) % palette.length];
      return `<text x="${leftW - 10}" y="${y + 15}" text-anchor="end" font-size="12" fill="#0f172a">${esc(t.name)}</text>` +
        `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="20" rx="4" fill="${fill}"/>` +
        `<text x="${(x + w / 2).toFixed(1)}" y="${y + 14}" text-anchor="middle" font-size="10.5" fill="#ffffff">${t.dur}d</text>`;
    });
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" style="background:#ffffff;font-family:system-ui,sans-serif">${grid.join('')}${bars.join('')}</svg>`,
      summary: { diagramType, taskCount: tasks.length, totalSpanDays: actualSpan },
    };
  }

  if (diagramType === 'ERD (Database Schema)') {
    const tables = [];
    const rels = [];
    for (const line of lines) {
      const [tName, colsRaw = ''] = line.split(':');
      if (!tName?.trim()) continue;
      const cols = colsRaw.split(',').map((c) => c.trim()).filter(Boolean).map((c) => {
        const fkMatch = /FK->([a-zA-Z0-9_]+)/i.exec(c);
        if (fkMatch) rels.push({ from: tName.trim(), to: fkMatch[1], col: c.split(/\s+/)[0] });
        return c;
      });
      tables.push({ name: tName.trim(), cols });
    }
    const boxW = 210, gapX = 64, pad = 28;
    const colsPerRow = Math.max(1, Math.min(3, tables.length));
    const positions = new Map();
    const rowHeights = [];
    tables.forEach((t, i) => {
      const row = Math.floor(i / colsPerRow);
      const h = 34 + Math.max(1, t.cols.length) * 22 + 10;
      rowHeights[row] = Math.max(rowHeights[row] || 0, h);
    });
    const elems = [];
    tables.forEach((t, i) => {
      const col = i % colsPerRow, row = Math.floor(i / colsPerRow);
      const x = pad + col * (boxW + gapX);
      const y = pad + rowHeights.slice(0, row).reduce((a, b) => a + b + 40, 0);
      const h = 34 + Math.max(1, t.cols.length) * 22 + 10;
      positions.set(t.name, { x, y, w: boxW, h });
      elems.push(`<rect x="${x}" y="${y}" width="${boxW}" height="${h}" rx="8" fill="#ffffff" stroke="#334155" stroke-width="1.5"/>`);
      elems.push(`<rect x="${x}" y="${y}" width="${boxW}" height="30" rx="8" fill="#1e293b"/>`);
      elems.push(`<text x="${x + 12}" y="${y + 20}" font-size="13" font-weight="700" fill="#f8fafc">${esc(t.name)}</text>`);
      t.cols.forEach((c, ci) => {
        const isPk = /\bPK\b/i.test(c);
        const isFk = /\bFK\b/i.test(c);
        const fill = isPk ? '#1d4ed8' : isFk ? '#059669' : '#334155';
        elems.push(`<text x="${x + 12}" y="${y + 50 + ci * 22}" font-size="12" fill="${fill}">${esc(c)}</text>`);
      });
    });
    const drawnRels = [];
    const unresolvedReferences = [];
    const linesSvg = rels.map((r) => {
      const a = positions.get(r.from), b = positions.get(r.to);
      if (!a || !b) {
        unresolvedReferences.push(`${r.from}.${r.col} -> ${r.to}`);
        return '';
      }
      drawnRels.push(r);
      const x1 = a.x + a.w / 2, y1 = a.y + a.h / 2;
      const x2 = b.x + b.w / 2, y2 = b.y + b.h / 2;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#059669" stroke-width="1.6" stroke-dasharray="5,3"/>`;
    });
    const W = pad * 2 + colsPerRow * boxW + (colsPerRow - 1) * gapX;
    const H = pad * 2 + rowHeights.reduce((a, b) => a + b + 40, 0);
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" style="background:#f8fafc;font-family:system-ui,sans-serif">${linesSvg.join('')}${elems.join('')}</svg>`,
      summary: {
        diagramType,
        tableCount: tables.length,
        relationshipCount: drawnRels.length,
        ...(unresolvedReferences.length ? { unresolvedReferences } : {}),
      },
    };
  }

  if (diagramType === 'Mind Map') {
    const nodes = lines.map((rawLine, idx) => {
      const normalized = rawLine.replace(/\t/g, '  ');
      const indent = normalized.match(/^( *)/)[1].length;
      const depth = Math.floor(indent / 2);
      return { id: idx, depth, label: normalized.trim(), parent: -1 };
    });
    const stack = [];
    for (const n of nodes) {
      while (stack.length && stack[stack.length - 1].depth >= n.depth) stack.pop();
      n.parent = stack.length ? stack[stack.length - 1].id : -1;
      stack.push(n);
    }
    const maxDepth = Math.max(0, ...nodes.map((n) => n.depth));
    const colW = 190, rowH = 42, pad = 28;
    const W = pad * 2 + (maxDepth + 1) * colW;
    const H = pad * 2 + Math.max(1, nodes.length) * rowH;
    const pos = nodes.map((n, i) => ({ x: pad + n.depth * colW, y: pad + i * rowH + 18 }));
    const colors = ['#1e40af', '#047857', '#b45309', '#6d28d9'];
    const edges = nodes.filter((n) => n.parent >= 0).map((n) => {
      const p = pos[n.parent], c = pos[n.id];
      const mx = (p.x + 140 + c.x) / 2;
      return `<path d="M ${p.x + 140} ${p.y} C ${mx} ${p.y}, ${mx} ${c.y}, ${c.x} ${c.y}" fill="none" stroke="#94a3b8" stroke-width="1.8"/>`;
    });
    const boxes = nodes.map((n) => {
      const p = pos[n.id];
      const stroke = colors[n.depth % colors.length];
      return `<rect x="${p.x}" y="${p.y - 14}" width="140" height="28" rx="14" fill="#ffffff" stroke="${stroke}" stroke-width="1.8"/>` +
        `<text x="${p.x + 70}" y="${p.y + 4}" text-anchor="middle" font-size="12" fill="#0f172a">${esc(n.label.slice(0, 20))}</text>`;
    });
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" style="background:#ffffff;font-family:system-ui,sans-serif">${edges.join('')}${boxes.join('')}</svg>`,
      summary: { diagramType, nodeCount: nodes.length, maxDepth },
    };
  }

  // Flowchart: A[Start] -> B{Check?} -> C[End]
  const nodeMap = new Map();
  const edges = [];
  const parseToken = (tok) => {
    const t = tok.trim();
    const m = /^([a-zA-Z0-9_-]+)(?:\[([^\]]+)\]|\{([^}]+)\}|\(([^)]+)\))?$/.exec(t);
    if (!m) {
      const id = `n${nodeMap.size + 1}`;
      nodeMap.set(id, { id, label: t, shape: 'rect' });
      return id;
    }
    const id = m[1];
    const label = m[2] || m[3] || m[4] || id;
    const shape = m[3] ? 'diamond' : m[4] ? 'pill' : 'rect';
    if (!nodeMap.has(id) || m[2] || m[3] || m[4]) nodeMap.set(id, { id, label, shape });
    return id;
  };
  for (const line of lines) {
    const parts = line.split(/\s*->\s*/).filter(Boolean);
    const ids = parts.map(parseToken);
    for (let i = 0; i < ids.length - 1; i++) edges.push([ids[i], ids[i + 1]]);
  }
  const nodes = [...nodeMap.values()];
  const boxW = 160, boxH = 44, gapY = 34, pad = 32;
  const W = Math.max(320, boxW + pad * 2 + 80);
  const H = pad * 2 + nodes.length * (boxH + gapY);
  const coords = new Map();
  nodes.forEach((n, i) => coords.set(n.id, { cx: W / 2, cy: pad + i * (boxH + gapY) + boxH / 2 }));

  const edgeSvg = edges.map(([a, b]) => {
    const pa = coords.get(a), pb = coords.get(b);
    return `<line x1="${pa.cx}" y1="${pa.cy + boxH / 2}" x2="${pb.cx}" y2="${pb.cy - boxH / 2 - 4}" stroke="#475569" stroke-width="1.8" marker-end="url(#arr)"/>`;
  });
  const nodeSvg = nodes.map((n) => {
    const { cx, cy } = coords.get(n.id);
    if (n.shape === 'diamond') {
      const pts = `${cx},${cy - 26} ${cx + 88},${cy} ${cx},${cy + 26} ${cx - 88},${cy}`;
      return `<polygon points="${pts}" fill="#fef3c7" stroke="#d97706" stroke-width="1.8"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12" fill="#0f172a">${esc(n.label)}</text>`;
    }
    const rx = n.shape === 'pill' ? 22 : 8;
    const fill = n.shape === 'pill' ? '#dcfce7' : '#eff6ff';
    const stroke = n.shape === 'pill' ? '#16a34a' : '#2563eb';
    return `<rect x="${cx - boxW / 2}" y="${cy - boxH / 2}" width="${boxW}" height="${boxH}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12.5" font-weight="600" fill="#0f172a">${esc(n.label)}</text>`;
  });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" style="background:#ffffff;font-family:system-ui,sans-serif"><defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#475569"/></marker></defs>${edgeSvg.join('')}${nodeSvg.join('')}</svg>`,
    summary: { diagramType: 'Flowchart', nodeCount: nodes.length, edgeCount: edges.length },
  };
}

const visualDiagramBuilder = {
  fields: [
    pick('diagramType', 'Diagram Type', ['Flowchart', 'Mind Map', 'ERD (Database Schema)', 'Gantt Chart']),
    area('source', 'Diagram Definition', 'A(Start) -> B[Validate Input] -> C{Valid?} -> D[Save Result]'),
  ],
  action: 'Render SVG Diagram',
  run({ diagramType, source }) {
    const { svg, summary } = renderVisualDiagramSvg(diagramType, source);
    return [{
      name: `${diagramType.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`,
      blob: new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
      text: pretty(summary),
    }];
  },
};

// ============================================================================
// 4. GeoJSON & GPX Map Viewer, Elevation Analyzer & Privacy-Zone Trimmer
// ============================================================================
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function parseGpxPoints(xml) {
  const pts = [];
  const re = /<(trkpt|rtept|wpt)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[2] || '';
    const inner = m[3] || '';
    const latM = /lat=["']([-+]?\d+(?:\.\d+)?)["']/i.exec(attrs);
    const lonM = /lon=["']([-+]?\d+(?:\.\d+)?)["']/i.exec(attrs);
    if (!latM || !lonM) continue;
    const eleM = /<ele>([-+]?\d+(?:\.\d+)?)<\/ele>/i.exec(inner);
    const timeM = /<time>([^<]+)<\/time>/i.exec(inner);
    pts.push({
      lat: Number(latM[1]),
      lon: Number(lonM[1]),
      ele: eleM ? Number(eleM[1]) : null,
      time: timeM ? timeM[1].trim() : null,
    });
  }
  return pts;
}

export function analyzeGeoOrGpx(raw, trimMeters = 0) {
  const trimmed = String(raw || '').trim();
  const isGpx = /<gpx\b|<trkpt\b|<rtept\b|<wpt\b/i.test(trimmed);
  let shapes = []; // Array<{ kind: 'point' | 'line' | 'polygon', points: Array<{lat, lon, ele, time?}> }>
  let featureCount = 1;
  let format = isGpx ? 'GPX' : 'GeoJSON';

  const toPt = (c) => ({ lon: c[0], lat: c[1], ele: c[2] ?? null });
  if (isGpx) {
    const pts = parseGpxPoints(trimmed);
    if (pts.length) shapes.push({ kind: pts.length === 1 ? 'point' : 'line', points: pts });
  } else {
    const geo = JSON.parse(trimmed);
    const collectGeom = (geom) => {
      if (!geom) return;
      if (geom.type === 'Point') shapes.push({ kind: 'point', points: [toPt(geom.coordinates)] });
      else if (geom.type === 'MultiPoint') geom.coordinates.forEach((c) => shapes.push({ kind: 'point', points: [toPt(c)] }));
      else if (geom.type === 'LineString') shapes.push({ kind: 'line', points: geom.coordinates.map(toPt) });
      else if (geom.type === 'MultiLineString') geom.coordinates.forEach((ls) => shapes.push({ kind: 'line', points: ls.map(toPt) }));
      else if (geom.type === 'Polygon') geom.coordinates.forEach((ring) => shapes.push({ kind: 'polygon', points: ring.map(toPt) }));
      else if (geom.type === 'MultiPolygon') geom.coordinates.forEach((poly) => poly.forEach((ring) => shapes.push({ kind: 'polygon', points: ring.map(toPt) })));
      else if (geom.type === 'GeometryCollection') geom.geometries?.forEach(collectGeom);
    };
    if (geo.type === 'FeatureCollection') {
      featureCount = geo.features?.length || 0;
      (geo.features || []).forEach((f) => collectGeom(f.geometry));
    } else if (geo.type === 'Feature') {
      collectGeom(geo.geometry);
    } else {
      collectGeom(geo);
    }
  }
  const originalPoints = shapes.reduce((s, sh) => s + sh.points.length, 0);
  if (!originalPoints) throw new Error('No geographic coordinates found in GPX or GeoJSON input.');

  // Optional GPX privacy zone trim: compute start & end trim boundaries independently and suppress export if they meet/overlap
  let trimmedStartPts = 0, trimmedEndPts = 0, privacySuppressed = false;
  let keptShapes = shapes;
  if (trimMeters > 0) {
    keptShapes = [];
    for (const sh of shapes) {
      const pts = sh.points;
      if (pts.length < 2) {
        trimmedStartPts += pts.length;
        privacySuppressed = true;
        continue;
      }
      const cumDist = [0];
      for (let i = 1; i < pts.length; i++) {
        cumDist.push(cumDist[i - 1] + haversineMeters(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon));
      }
      const totalLen = cumDist[cumDist.length - 1];
      let startIdx = 0;
      while (startIdx < pts.length && cumDist[startIdx] < trimMeters) startIdx++;
      let endIdx = pts.length - 1;
      while (endIdx >= 0 && (totalLen - cumDist[endIdx]) < trimMeters) endIdx--;

      if (startIdx >= endIdx || endIdx - startIdx + 1 < 2) {
        trimmedStartPts += pts.length;
        privacySuppressed = true;
      } else {
        trimmedStartPts += startIdx;
        trimmedEndPts += pts.length - 1 - endIdx;
        keptShapes.push({ ...sh, points: pts.slice(startIdx, endIdx + 1) });
      }
    }
  }

  const keptAll = keptShapes.flatMap((sh) => sh.points);
  if (trimMeters > 0 && !keptAll.length) {
    const emptySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 180" style="background:#0f172a;font-family:system-ui,sans-serif">` +
      `<text x="340" y="84" text-anchor="middle" font-size="15" font-weight="600" fill="#f8fafc">Track Suppressed by Privacy Zone</text>` +
      `<text x="340" y="110" text-anchor="middle" font-size="12" fill="#94a3b8">Start and end ${trimMeters}m privacy zones overlap; no shareable track exported.</text></svg>`;
    return {
      svg: emptySvg,
      cleanGpx: null,
      summary: {
        format,
        featureCount,
        originalPoints,
        keptPoints: 0,
        privacyTrimMeters: trimMeters,
        privacySuppressed: true,
        shareableTrackExported: false,
        trimmedStartPoints: trimmedStartPts,
        trimmedEndPoints: trimmedEndPts,
        distanceKm: 0,
        distanceMiles: 0,
        elevationGainM: null,
        elevationLossM: null,
        bounds: null,
      },
    };
  }

  let totalDistM = 0, elevGainM = 0, elevLossM = 0;
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  let minEle = Infinity, maxEle = -Infinity;
  for (const sh of keptShapes) {
    const pts = sh.points;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.lat < minLat) minLat = p.lat; if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon; if (p.lon > maxLon) maxLon = p.lon;
      if (p.ele !== null) {
        if (p.ele < minEle) minEle = p.ele; if (p.ele > maxEle) maxEle = p.ele;
      }
      if (i > 0) {
        totalDistM += haversineMeters(pts[i - 1].lat, pts[i - 1].lon, p.lat, p.lon);
        if (p.ele !== null && pts[i - 1].ele !== null) {
          const de = p.ele - pts[i - 1].ele;
          if (de > 0) elevGainM += de; else elevLossM += -de;
        }
      }
    }
  }

  // Render crisp SVG map preserving separate features/rings + elevation chart
  const W = 680, mapH = 340, pad = 28;
  const spanLon = Math.max(1e-5, maxLon - minLon);
  const spanLat = Math.max(1e-5, maxLat - minLat);
  const scale = Math.min((W - pad * 2) / spanLon, (mapH - pad * 2) / spanLat);
  const proj = (p) => [pad + (p.lon - minLon) * scale, mapH - pad - (p.lat - minLat) * scale];

  const shapeSvg = keptShapes.map((sh) => {
    if (sh.kind === 'point' || sh.points.length === 1) {
      const [x, y] = proj(sh.points[0]);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="#38bdf8"/>`;
    }
    const ptsAttr = sh.points.map((p) => { const [x, y] = proj(p); return `${x.toFixed(1)},${y.toFixed(1)}`; }).join(' ');
    if (sh.kind === 'polygon') {
      return `<polygon points="${ptsAttr}" fill="rgba(34,197,94,0.18)" stroke="#22c55e" stroke-width="2" stroke-linejoin="round"/>`;
    }
    const [sx, sy] = proj(sh.points[0]);
    const [ex, ey] = proj(sh.points[sh.points.length - 1]);
    return `<polyline points="${ptsAttr}" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` +
      `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="5" fill="#38bdf8"/><circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="5" fill="#f97316"/>`;
  }).join('');

  let elevSvg = '';
  const hasEle = Number.isFinite(minEle) && keptAll.length >= 2;
  const totalH = hasEle ? mapH + 130 : mapH;
  if (hasEle) {
    const eSpan = Math.max(1, maxEle - minEle);
    const ePts = keptAll.map((p, i) => {
      const x = pad + (i / (keptAll.length - 1)) * (W - pad * 2);
      const y = totalH - 22 - (((p.ele ?? minEle) - minEle) / eSpan) * 86;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    elevSvg = `<line x1="${pad}" y1="${mapH}" x2="${W - pad}" y2="${mapH}" stroke="#334155"/>` +
      `<text x="${pad}" y="${mapH + 18}" font-size="11" fill="#94a3b8">Elevation Profile (${Math.round(minEle)}m – ${Math.round(maxEle)}m · +${Math.round(elevGainM)}m gain)</text>` +
      `<polyline points="${ePts}" fill="none" stroke="#38bdf8" stroke-width="2"/>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${totalH}" style="background:#0f172a;font-family:system-ui,sans-serif">${shapeSvg}${elevSvg}</svg>`;

  const trkSegs = keptShapes.map((sh) =>
    `<trkseg>\n` +
    sh.points.map((p) => `  <trkpt lat="${p.lat}" lon="${p.lon}">${p.ele !== null ? `<ele>${p.ele}</ele>` : ''}${p.time ? `<time>${p.time}</time>` : ''}</trkpt>`).join('\n') +
    `\n</trkseg>`
  ).join('\n');
  const cleanGpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="GumballZ"><trk><name>Privacy-Trimmed Track</name>${trkSegs}</trk></gpx>`;

  return {
    svg,
    cleanGpx,
    summary: {
      format,
      featureCount,
      shapeCount: keptShapes.length,
      originalPoints,
      keptPoints: keptAll.length,
      privacyTrimMeters: trimMeters,
      ...(privacySuppressed ? { privacySuppressed: true } : {}),
      shareableTrackExported: true,
      trimmedStartPoints: trimmedStartPts,
      trimmedEndPoints: trimmedEndPts,
      distanceKm: Number((totalDistM / 1000).toFixed(3)),
      distanceMiles: Number((totalDistM / 1609.344).toFixed(3)),
      elevationGainM: hasEle ? Number(elevGainM.toFixed(1)) : null,
      elevationLossM: hasEle ? Number(elevLossM.toFixed(1)) : null,
      bounds: { minLat, maxLat, minLon, maxLon },
    },
  };
}

const geojsonGpxMapSuite = {
  fields: [
    area('input', 'Paste GeoJSON or GPX XML', '{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"LineString","coordinates":[[-122.4194,37.7749,15],[-122.4100,37.7810,42],[-122.4000,37.7890,28]]}}]}'),
    files('files', 'Or choose a local .geojson / .json / .gpx file', '.geojson,.json,.gpx,.xml', false, false),
    number('privacyTrimMeters', 'GPX Privacy Zone trim at start & end (meters, 0 = off)', 0, 0, 5000, 50),
  ],
  action: 'Inspect & Render Map',
  async run({ input, files: fl, privacyTrimMeters }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    if (!raw.trim()) throw new Error('Paste GeoJSON or GPX XML, or choose a local file.');
    const res = analyzeGeoOrGpx(raw, Number(privacyTrimMeters) || 0);
    const outs = [{
      name: 'route-map-preview.svg',
      blob: new Blob([res.svg], { type: 'image/svg+xml;charset=utf-8' }),
      text: pretty(res.summary),
    }];
    if (res.cleanGpx && (Number(privacyTrimMeters) > 0 || res.summary.format === 'GPX')) {
      outs.push({ name: 'privacy-trimmed-track.gpx', blob: new Blob([res.cleanGpx], { type: 'application/gpx+xml' }) });
    }
    return outs;
  },
};

export const productivityCareerGroup5 = {
  'resume-cover-letter-builder': resumeCoverLetterBuilder,
  'email-signature-generator': emailSignatureGenerator,
  'visual-diagram-builder': visualDiagramBuilder,
  'geojson-gpx-map-suite': geojsonGpxMapSuite,
};

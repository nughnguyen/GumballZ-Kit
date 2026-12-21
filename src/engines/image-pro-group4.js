import { area, text, number, pick, flag, files, pretty, bytes, utf, fromUtf } from './common.js';

const stem = (name = 'image') => name.replace(/\.[^.]+$/, '');
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

async function loadImageToCanvas(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  return { canvas: c, ctx, width: c.width, height: c.height };
}

function canvasToBlob(canvas, format = 'PNG', quality = 0.92) {
  const map = { PNG: ['image/png', 'png'], JPEG: ['image/jpeg', 'jpg'], WebP: ['image/webp', 'webp'] };
  const [mime, ext] = map[format] || map.PNG;
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve({ blob, mime, ext }) : reject(new Error('Canvas export failed.'))), mime, quality);
  });
}

// ============================================================================
// 1. Image Collage & Photo Grid Maker
// ============================================================================
const imageCollageMaker = {
  fields: [
    files('files', 'Choose 2 or more images', 'image/*', true),
    pick('layout', 'Collage Layout', ['Auto Grid', '2×2 Grid', '3×3 Grid', 'Horizontal Strip', 'Vertical Strip', 'Hero Left + Side Stack']),
    number('canvasWidth', 'Output width (px)', 1600, 300, 6000, 10),
    number('gap', 'Gap / padding (px)', 16, 0, 120, 2),
    number('radius', 'Corner radius (px)', 12, 0, 80, 2),
    { name: 'background', label: 'Background color', type: 'color', default: '#ffffff' },
    pick('format', 'Output format', ['PNG', 'JPEG', 'WebP']),
  ],
  action: 'Build Collage',
  async run({ files: fl, layout, canvasWidth, gap, radius, background, format }) {
    if (!fl?.length) throw new Error('Choose at least 1 image (2+ recommended for collages).');
    const bitmaps = await Promise.all(Array.from(fl).map((f) => createImageBitmap(f)));
    const W = Math.max(300, Math.min(6000, Math.round(Number(canvasWidth) || 1600)));
    const g = Math.max(0, Math.round(Number(gap) || 16));
    const r = Math.max(0, Math.round(Number(radius) || 0));
    const n = bitmaps.length;

    let rects = [];
    let H = W;
    if (layout === 'Horizontal Strip') {
      const cellW = Math.floor((W - g * (n + 1)) / n);
      const cellH = Math.round(cellW * 1.15);
      H = cellH + g * 2;
      rects = bitmaps.map((_, i) => ({ x: g + i * (cellW + g), y: g, w: cellW, h: cellH }));
    } else if (layout === 'Vertical Strip') {
      const cellW = W - g * 2;
      const cellH = Math.round(cellW * 0.62);
      H = g + n * (cellH + g);
      rects = bitmaps.map((_, i) => ({ x: g, y: g + i * (cellH + g), w: cellW, h: cellH }));
    } else if (layout === 'Hero Left + Side Stack' && n >= 2) {
      const heroW = Math.round((W - g * 3) * 0.6);
      const sideW = W - g * 3 - heroW;
      H = Math.round(W * 0.66);
      const sideCount = n - 1;
      const sideH = Math.floor((H - g * (sideCount + 1)) / sideCount);
      rects.push({ x: g, y: g, w: heroW, h: H - g * 2 });
      for (let i = 0; i < sideCount; i++) {
        rects.push({ x: g * 2 + heroW, y: g + i * (sideH + g), w: sideW, h: sideH });
      }
    } else {
      const cols = layout === '2×2 Grid' ? 2 : layout === '3×3 Grid' ? 3 : Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const cellW = Math.floor((W - g * (cols + 1)) / cols);
      const cellH = cellW;
      H = g + rows * (cellH + g);
      rects = bitmaps.map((_, i) => ({
        x: g + (i % cols) * (cellW + g),
        y: g + Math.floor(i / cols) * (cellH + g),
        w: cellW,
        h: cellH,
      }));
    }

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background || '#ffffff';
    ctx.fillRect(0, 0, W, H);

    bitmaps.forEach((bmp, i) => {
      const rc = rects[i];
      if (!rc) return;
      ctx.save();
      ctx.beginPath();
      if (r > 0 && ctx.roundRect) ctx.roundRect(rc.x, rc.y, rc.w, rc.h, r);
      else ctx.rect(rc.x, rc.y, rc.w, rc.h);
      ctx.clip();
      const scale = Math.max(rc.w / bmp.width, rc.h / bmp.height);
      const dw = bmp.width * scale;
      const dh = bmp.height * scale;
      ctx.drawImage(bmp, rc.x + (rc.w - dw) / 2, rc.y + (rc.h - dh) / 2, dw, dh);
      ctx.restore();
      bmp.close?.();
    });

    const { blob, ext } = await canvasToBlob(canvas, format);
    return [{ name: `collage-${n}up.${ext}`, blob, text: `Collage ${W}×${H} px (${n} images · ${bytes(blob.size)})` }];
  },
};

// ============================================================================
// 2. Passport & ID Photo Print Sheet (300 DPI)
// ============================================================================
const PASSPORT_STANDARDS = {
  'US / India Passport (2×2 in · 51×51 mm)': { wMm: 50.8, hMm: 50.8 },
  'EU / UK / Schengen / Australia (35×45 mm)': { wMm: 35, hMm: 45 },
  'Canada Passport (50×70 mm)': { wMm: 50, hMm: 70 },
  'China Passport / Visa (33×48 mm)': { wMm: 33, hMm: 48 },
};
const SHEET_STANDARDS = {
  '4×6 in Photo Print (1200×1800 px @ 300 DPI)': { wMm: 152.4, hMm: 101.6 },
  'A4 Print Sheet (2480×3508 px @ 300 DPI)': { wMm: 210, hMm: 297 },
};

const passportPhotoSheet = {
  fields: [
    files('files', 'Choose a portrait photo', 'image/*'),
    pick('standard', 'ID / Passport Standard', Object.keys(PASSPORT_STANDARDS)),
    pick('sheet', 'Print Sheet Size (300 DPI)', Object.keys(SHEET_STANDARDS)),
    number('zoomPct', 'Face zoom / framing (%)', 100, 80, 200, 5),
    flag('cutLines', 'Draw light gray cut guides', true),
  ],
  action: 'Generate Passport Sheet',
  async run({ files: fl, standard, sheet, zoomPct, cutLines }) {
    if (!fl?.length) throw new Error('Choose a local portrait photo first.');
    const bmp = await createImageBitmap(fl[0]);
    const idSpec = PASSPORT_STANDARDS[standard] || Object.values(PASSPORT_STANDARDS)[0];
    const shSpec = SHEET_STANDARDS[sheet] || Object.values(SHEET_STANDARDS)[0];
    const DPI = 300;
    const mmToPx = (mm) => Math.round((mm / 25.4) * DPI);

    const pw = mmToPx(idSpec.wMm);
    const ph = mmToPx(idSpec.hMm);
    const sw = mmToPx(shSpec.wMm);
    const sh = mmToPx(shSpec.hMm);
    const gap = 24;

    // Render single cropped ID tile
    const single = document.createElement('canvas');
    single.width = pw;
    single.height = ph;
    const sctx = single.getContext('2d');
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, pw, ph);
    const zoom = Math.max(0.8, Math.min(2, (Number(zoomPct) || 100) / 100));
    const scale = Math.max(pw / bmp.width, ph / bmp.height) * zoom;
    const dw = bmp.width * scale;
    const dh = bmp.height * scale;
    sctx.drawImage(bmp, (pw - dw) / 2, (ph - dh) * 0.35, dw, dh);
    bmp.close?.();

    // Tile onto print sheet
    const cols = Math.max(1, Math.floor((sw - gap) / (pw + gap)));
    const rows = Math.max(1, Math.floor((sh - gap) / (ph + gap)));
    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = sw;
    sheetCanvas.height = sh;
    const ctx = sheetCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sw, sh);

    const startX = Math.floor((sw - (cols * pw + (cols - 1) * gap)) / 2);
    const startY = Math.floor((sh - (rows * ph + (rows - 1) * gap)) / 2);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = startX + c * (pw + gap);
        const y = startY + r * (ph + gap);
        ctx.drawImage(single, x, y);
        if (cutLines) {
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 0.5, y - 0.5, pw + 1, ph + 1);
        }
      }
    }

    const setJpegDpi = async (jpegBlob, dpi = 300) => {
      const raw = new Uint8Array(await jpegBlob.arrayBuffer());
      if (raw.length < 4 || raw[0] !== 0xff || raw[1] !== 0xd8) return jpegBlob;
      // Patch existing JFIF APP0 segment if present immediately after SOI
      if (raw.length >= 20 && raw[2] === 0xff && raw[3] === 0xe0 &&
          raw[6] === 0x4a && raw[7] === 0x46 && raw[8] === 0x49 && raw[9] === 0x46 && raw[10] === 0x00) {
        const out = raw.slice();
        out[13] = 1; // pixels per inch (DPI)
        out[14] = (dpi >> 8) & 0xff;
        out[15] = dpi & 0xff;
        out[16] = (dpi >> 8) & 0xff;
        out[17] = dpi & 0xff;
        return new Blob([out], { type: 'image/jpeg' });
      }
      // Otherwise insert a canonical 18-byte JFIF APP0 header right after SOI
      const jfif = new Uint8Array([
        0xff, 0xe0, 0x00, 0x10,
        0x4a, 0x46, 0x49, 0x46, 0x00,
        0x01, 0x01,
        0x01,
        (dpi >> 8) & 0xff, dpi & 0xff,
        (dpi >> 8) & 0xff, dpi & 0xff,
        0x00, 0x00,
      ]);
      const out = new Uint8Array(raw.length + jfif.length);
      out.set(raw.subarray(0, 2), 0);
      out.set(jfif, 2);
      out.set(raw.subarray(2), 2 + jfif.length);
      return new Blob([out], { type: 'image/jpeg' });
    };

    const [sheetOut, singleOut] = await Promise.all([
      canvasToBlob(sheetCanvas, 'JPEG', 0.95),
      canvasToBlob(single, 'JPEG', 0.95),
    ]);
    const [sheetBlob, singleBlob] = await Promise.all([
      setJpegDpi(sheetOut.blob, 300),
      setJpegDpi(singleOut.blob, 300),
    ]);
    return [
      {
        name: `${stem(fl[0].name)}-passport-sheet.jpg`,
        blob: sheetBlob,
        text: `${cols * rows} photos (${cols}×${rows}) on ${sw}×${sh} px @ 300 DPI (${idSpec.wMm}×${idSpec.hMm} mm each).`,
      },
      {
        name: `${stem(fl[0].name)}-passport-single.jpg`,
        blob: singleBlob,
      },
    ];
  },
};

// ============================================================================
// 3. 3D LUT (.cube) Color Grader (Pure-JS parser + trilinear interpolation)
// ============================================================================
export function parseCubeLut(raw) {
  let size = 0;
  let title = '';
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const data = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const clean = line.split('#')[0].trim();
    if (!clean) continue;
    if (/^TITLE\s+/i.test(clean)) {
      title = clean.replace(/^TITLE\s+/i, '').replace(/^"|"$/g, '');
    } else if (/^LUT_3D_SIZE\s+(\d+)/i.test(clean)) {
      size = Number(clean.match(/^LUT_3D_SIZE\s+(\d+)/i)[1]);
    } else if (/^DOMAIN_MIN\s+/i.test(clean)) {
      const parts = clean.replace(/^DOMAIN_MIN\s+/i, '').split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) domainMin = parts.slice(0, 3);
    } else if (/^DOMAIN_MAX\s+/i.test(clean)) {
      const parts = clean.replace(/^DOMAIN_MAX\s+/i, '').split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) domainMax = parts.slice(0, 3);
    } else if (/^[-+]?\d/.test(clean)) {
      const parts = clean.split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        data.push(parts[0], parts[1], parts[2]);
      }
    }
  }
  if (size < 2 || size > 65) throw new Error('Invalid or missing LUT_3D_SIZE in .cube file (expected 2–65).');
  if (data.length < size * size * size * 3) {
    throw new Error(`Incomplete .cube table: expected ${size ** 3} RGB triplets, found ${Math.floor(data.length / 3)}.`);
  }
  return {
    title: title || 'Custom .cube LUT',
    size,
    domainMin,
    domainMax,
    table: new Float32Array(data.slice(0, size * size * size * 3)),
  };
}

function buildPresetLut(name) {
  const size = 17;
  const table = new Float32Array(size * size * size * 3);
  let idx = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        let nr = r / (size - 1);
        let ng = g / (size - 1);
        let nb = b / (size - 1);
        const luma = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        if (name === 'Teal & Orange Cinema') {
          const shadow = Math.max(0, 1 - luma * 1.8);
          const hi = Math.max(0, luma * 1.4 - 0.35);
          nr = nr + hi * 0.14 - shadow * 0.08;
          ng = ng + shadow * 0.03 + hi * 0.03;
          nb = nb + shadow * 0.14 - hi * 0.12;
        } else if (name === 'Kodak Warm Film') {
          nr = Math.pow(nr, 0.94) * 1.05;
          ng = Math.pow(ng, 0.98) * 1.01;
          nb = nb * 0.9 + 0.04;
        } else if (name === 'Matte Faded Film') {
          nr = 0.07 + nr * 0.86;
          ng = 0.06 + ng * 0.87;
          nb = 0.09 + nb * 0.84;
        } else if (name === 'Bleach Bypass') {
          const desatR = nr * 0.45 + luma * 0.55;
          const desatG = ng * 0.45 + luma * 0.55;
          const desatB = nb * 0.45 + luma * 0.55;
          const contrast = (v) => (v < 0.5 ? 2 * v * v : 1 - 2 * (1 - v) * (1 - v));
          nr = contrast(desatR); ng = contrast(desatG); nb = contrast(desatB);
        } else if (name === 'Noir High-Contrast B&W') {
          const c = luma < 0.5 ? 2.2 * luma * luma : 1 - 2.2 * (1 - luma) * (1 - luma);
          nr = ng = nb = c;
        }
        table[idx++] = Math.min(1, Math.max(0, nr));
        table[idx++] = Math.min(1, Math.max(0, ng));
        table[idx++] = Math.min(1, Math.max(0, nb));
      }
    }
  }
  return { title: name, size, table };
}

export function applyCubeLutToRgba(rgba, lut, intensity = 1) {
  const out = new Uint8ClampedArray(rgba.length);
  const { size, table } = lut;
  const dMin = lut.domainMin || [0, 0, 0];
  const dMax = lut.domainMax || [1, 1, 1];
  const spanR = dMax[0] - dMin[0] || 1;
  const spanG = dMax[1] - dMin[1] || 1;
  const spanB = dMax[2] - dMin[2] || 1;
  const maxIdx = size - 1;
  const mix = Math.max(0, Math.min(1, intensity));

  const sample = (ri, gi, bi, ch) => table[((bi * size + gi) * size + ri) * 3 + ch];

  for (let i = 0; i < rgba.length; i += 4) {
    const r0 = Math.max(0, Math.min(1, (rgba[i] / 255 - dMin[0]) / spanR));
    const g0 = Math.max(0, Math.min(1, (rgba[i + 1] / 255 - dMin[1]) / spanG));
    const b0 = Math.max(0, Math.min(1, (rgba[i + 2] / 255 - dMin[2]) / spanB));

    const rf = r0 * maxIdx, gf = g0 * maxIdx, bf = b0 * maxIdx;
    const rLo = Math.floor(rf), rHi = Math.min(maxIdx, rLo + 1), dr = rf - rLo;
    const gLo = Math.floor(gf), gHi = Math.min(maxIdx, gLo + 1), dg = gf - gLo;
    const bLo = Math.floor(bf), bHi = Math.min(maxIdx, bLo + 1), db = bf - bLo;

    for (let ch = 0; ch < 3; ch++) {
      const c000 = sample(rLo, gLo, bLo, ch);
      const c100 = sample(rHi, gLo, bLo, ch);
      const c010 = sample(rLo, gHi, bLo, ch);
      const c110 = sample(rHi, gHi, bLo, ch);
      const c001 = sample(rLo, gLo, bHi, ch);
      const c101 = sample(rHi, gLo, bHi, ch);
      const c011 = sample(rLo, gHi, bHi, ch);
      const c111 = sample(rHi, gHi, bHi, ch);
      const c00 = c000 + (c100 - c000) * dr;
      const c10 = c010 + (c110 - c010) * dr;
      const c01 = c001 + (c101 - c001) * dr;
      const c11 = c011 + (c111 - c011) * dr;
      const c0 = c00 + (c10 - c00) * dg;
      const c1 = c01 + (c11 - c01) * dg;
      const mapped = c0 + (c1 - c0) * db;
      const orig = rgba[i + ch] / 255;
      out[i + ch] = clamp255((orig + (mapped - orig) * mix) * 255);
    }
    out[i + 3] = rgba[i + 3];
  }
  return out;
}

const imageLutApplier = {
  fields: [
    files('files', 'Choose an image', 'image/*'),
    pick('preset', 'Built-in Film / Cinema LUT Preset (or upload .cube below)', [
      'Teal & Orange Cinema', 'Kodak Warm Film', 'Matte Faded Film', 'Bleach Bypass', 'Noir High-Contrast B&W',
    ]),
    files('lutFile', 'Optional custom .cube 3D LUT file', '.cube,.txt', false, false),
    number('intensity', 'LUT Intensity (%)', 100, 0, 100, 5),
    pick('format', 'Output format', ['PNG', 'JPEG', 'WebP']),
  ],
  action: 'Apply 3D LUT',
  async run({ files: fl, preset, lutFile, intensity, format }) {
    if (!fl?.length) throw new Error('Choose a local image first.');
    const lut = lutFile?.length ? parseCubeLut(await lutFile[0].text()) : buildPresetLut(preset);
    const { canvas, ctx, width, height } = await loadImageToCanvas(fl[0]);
    const img = ctx.getImageData(0, 0, width, height);
    const pct = (intensity === '' || intensity === null || intensity === undefined || !Number.isFinite(Number(intensity))) ? 100 : Number(intensity);
    const graded = applyCubeLutToRgba(img.data, lut, pct / 100);
    ctx.putImageData(new ImageData(graded, width, height), 0, 0);
    const { blob, ext } = await canvasToBlob(canvas, format);
    return [{ name: `${stem(fl[0].name)}-lut.${ext}`, blob, text: `Applied "${lut.title}" (${lut.size}³ LUT) at ${pct}% · ${bytes(blob.size)}` }];
  },
};

// ============================================================================
// 4. Image Tone Curves & Levels Editor (Monotone Cubic Spline LUT)
// ============================================================================
export function buildCurveLut({ blackPoint = 0, shadows = 64, midtones = 128, highlights = 192, whitePoint = 255 }) {
  const pts = [
    [0, clamp255(blackPoint)],
    [64, clamp255(shadows)],
    [128, clamp255(midtones)],
    [192, clamp255(highlights)],
    [255, clamp255(whitePoint)],
  ];
  const lut = new Uint8Array(256);
  // Monotone piecewise cubic Hermite interpolation (Fritsch-Carlson)
  const n = pts.length;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
  const m = [d[0]];
  for (let i = 1; i < n - 1; i++) {
    m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  }
  m.push(d[n - 2]);

  for (let x = 0; x < 256; x++) {
    let seg = 0;
    while (seg < n - 2 && x > pts[seg + 1][0]) seg++;
    const x0 = pts[seg][0], x1 = pts[seg + 1][0];
    const y0 = pts[seg][1], y1 = pts[seg + 1][1];
    const h = x1 - x0;
    const t = (x - x0) / h;
    const t2 = t * t, t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[seg] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[seg + 1];
    lut[x] = clamp255(y);
  }
  return lut;
}

export function applyToneCurvesToRgba(rgba, rLut, gLut, bLut) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = rLut[rgba[i]];
    out[i + 1] = gLut[rgba[i + 1]];
    out[i + 2] = bLut[rgba[i + 2]];
    out[i + 3] = rgba[i + 3];
  }
  return out;
}

const CURVE_PRESETS = {
  'Custom Sliders': null,
  'S-Curve Contrast': { blackPoint: 0, shadows: 48, midtones: 128, highlights: 208, whitePoint: 255 },
  'Faded Matte Shadows': { blackPoint: 26, shadows: 72, midtones: 130, highlights: 196, whitePoint: 245 },
  'High-Key Bright': { blackPoint: 8, shadows: 86, midtones: 154, highlights: 218, whitePoint: 255 },
  'Low-Key Moody': { blackPoint: 0, shadows: 38, midtones: 102, highlights: 174, whitePoint: 245 },
};

const imageToneCurves = {
  fields: [
    files('files', 'Choose an image', 'image/*'),
    pick('preset', 'Curve Preset', Object.keys(CURVE_PRESETS)),
    number('blackPoint', 'Black point output (0–100)', 0, 0, 100, 1),
    number('shadows', 'Shadows at 25% (0–255)', 64, 0, 255, 1),
    number('midtones', 'Midtones at 50% (0–255)', 128, 0, 255, 1),
    number('highlights', 'Highlights at 75% (0–255)', 192, 0, 255, 1),
    number('whitePoint', 'White point output (155–255)', 255, 155, 255, 1),
    pick('channel', 'Target Channel', ['Master (RGB)', 'Red', 'Green', 'Blue']),
    pick('format', 'Output format', ['PNG', 'JPEG', 'WebP']),
  ],
  action: 'Apply Tone Curve',
  async run({ files: fl, preset, blackPoint, shadows, midtones, highlights, whitePoint, channel, format }) {
    if (!fl?.length) throw new Error('Choose a local image first.');
    const params = CURVE_PRESETS[preset] || { blackPoint, shadows, midtones, highlights, whitePoint };
    const curve = buildCurveLut(params);
    const id = new Uint8Array(256);
    for (let i = 0; i < 256; i++) id[i] = i;

    const rLut = channel === 'Master (RGB)' || channel === 'Red' ? curve : id;
    const gLut = channel === 'Master (RGB)' || channel === 'Green' ? curve : id;
    const bLut = channel === 'Master (RGB)' || channel === 'Blue' ? curve : id;

    const { canvas, ctx, width, height } = await loadImageToCanvas(fl[0]);
    const img = ctx.getImageData(0, 0, width, height);
    const next = applyToneCurvesToRgba(img.data, rLut, gLut, bLut);
    ctx.putImageData(new ImageData(next, width, height), 0, 0);
    const { blob, ext } = await canvasToBlob(canvas, format);
    return [{ name: `${stem(fl[0].name)}-curves.${ext}`, blob, text: `Applied tone curve (${preset} · ${channel}) · ${bytes(blob.size)}` }];
  },
};

// ============================================================================
// 5. Image Dithering Studio (Floyd-Steinberg, Atkinson, JJN, Bayer 4x4)
// ============================================================================
const PALETTES = {
  '1-Bit Black & White': [[0, 0, 0], [255, 255, 255]],
  'Game Boy (4-Color Green)': [[15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]],
  'Retro CGA (4-Color)': [[0, 0, 0], [85, 255, 255], [255, 85, 255], [255, 255, 255]],
  '2-Bit Grayscale (4 levels)': [[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]],
  '3-Bit RGB (8 colors)': [[0,0,0],[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255],[255,255,255]],
};
const BAYER_4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function nearestColor(r, g, b, pal) {
  let best = pal[0], bestD = Infinity;
  for (const c of pal) {
    const dr = r - c[0], dg = g - c[1], db = b - c[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

export function applyDitherToRgba(rgba, width, height, algorithm = 'Floyd-Steinberg', paletteName = '1-Bit Black & White') {
  const pal = PALETTES[paletteName] || PALETTES['1-Bit Black & White'];
  const buf = new Float32Array(rgba.length);
  for (let i = 0; i < rgba.length; i++) buf[i] = rgba[i];

  const kernels = {
    'Floyd-Steinberg': [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
    Atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]],
    'Jarvis-Judice-Ninke': [
      [1, 0, 7 / 48], [2, 0, 5 / 48],
      [-2, 1, 3 / 48], [-1, 1, 5 / 48], [0, 1, 7 / 48], [1, 1, 5 / 48], [2, 1, 3 / 48],
      [-2, 2, 1 / 48], [-1, 2, 3 / 48], [0, 2, 5 / 48], [1, 2, 3 / 48], [2, 2, 1 / 48],
    ],
  };
  const kernel = kernels[algorithm];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = buf[idx], g = buf[idx + 1], b = buf[idx + 2];
      if (!kernel) {
        // Bayer 4x4 ordered dither
        const thresh = ((BAYER_4[y & 3][x & 3] + 0.5) / 16 - 0.5) * 64;
        r += thresh; g += thresh; b += thresh;
      }
      const [nr, ng, nb] = nearestColor(r, g, b, pal);
      buf[idx] = nr; buf[idx + 1] = ng; buf[idx + 2] = nb;
      if (kernel) {
        const er = r - nr, eg = g - ng, eb = b - nb;
        for (const [dx, dy, w] of kernel) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = (ny * width + nx) * 4;
          buf[nIdx] += er * w;
          buf[nIdx + 1] += eg * w;
          buf[nIdx + 2] += eb * w;
        }
      }
    }
  }
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i++) out[i] = clamp255(buf[i]);
  return out;
}

const imageDithering = {
  fields: [
    files('files', 'Choose an image', 'image/*'),
    pick('algorithm', 'Dithering Algorithm', ['Floyd-Steinberg', 'Atkinson', 'Jarvis-Judice-Ninke', 'Bayer 4×4 Ordered']),
    pick('palette', 'Target Palette', Object.keys(PALETTES)),
  ],
  action: 'Apply Dithering',
  async run({ files: fl, algorithm, palette }) {
    if (!fl?.length) throw new Error('Choose a local image first.');
    const { canvas, ctx, width, height } = await loadImageToCanvas(fl[0]);
    const img = ctx.getImageData(0, 0, width, height);
    const dithered = applyDitherToRgba(img.data, width, height, algorithm, palette);
    ctx.putImageData(new ImageData(dithered, width, height), 0, 0);
    const { blob } = await canvasToBlob(canvas, 'PNG');
    return [{ name: `${stem(fl[0].name)}-dithered.png`, blob, text: `Dithered (${algorithm} · ${palette}) · ${width}×${height} px · ${bytes(blob.size)}` }];
  },
};

// ============================================================================
// 6. Image LSB Steganography & BlurHash Encoder / Decoder
// ============================================================================
const STEGO_MAGIC = [0x42, 0x59, 0x53, 0x54]; // "BYST"

export function stegoEmbedRgba(rgba, message) {
  const msgBytes = utf(String(message || ''));
  const payload = new Uint8Array(8 + msgBytes.length);
  payload.set(STEGO_MAGIC, 0);
  new DataView(payload.buffer).setUint32(4, msgBytes.length, false);
  payload.set(msgBytes, 8);

  const capacityBits = Math.floor(rgba.length / 4) * 3;
  if (payload.length * 8 > capacityBits) {
    throw new Error(`Message (${payload.length} B) exceeds image LSB capacity (${Math.floor(capacityBits / 8)} B).`);
  }
  const pixelsNeeded = Math.ceil((payload.length * 8) / 3);
  for (let px = 0; px < pixelsNeeded; px++) {
    if (rgba[px * 4 + 3] < 255) {
      throw new Error('LSB steganography requires opaque pixels (alpha = 255) in the embedding region so transparency is not altered and hidden bits survive PNG premultiplication.');
    }
  }
  const out = new Uint8ClampedArray(rgba);
  let bitIdx = 0;
  for (let p = 0; p < out.length && bitIdx < payload.length * 8; p += 4) {
    for (let ch = 0; ch < 3 && bitIdx < payload.length * 8; ch++) {
      const bytePos = bitIdx >> 3;
      const bitPos = 7 - (bitIdx & 7);
      const bit = (payload[bytePos] >> bitPos) & 1;
      out[p + ch] = (out[p + ch] & 0xfe) | bit;
      bitIdx++;
    }
  }
  return out;
}

export function stegoExtractRgba(rgba) {
  const bits = [];
  const readBytes = (count, startByte) => {
    const res = new Uint8Array(count);
    let bitIdx = startByte * 8;
    const totalBits = (startByte + count) * 8;
    for (let b = bitIdx; b < totalBits; b++) {
      const px = Math.floor(b / 3);
      const ch = b % 3;
      const idx = px * 4 + ch;
      if (idx >= rgba.length) throw new Error('Image does not contain a valid hidden message.');
      const bit = rgba[idx] & 1;
      res[(b - bitIdx) >> 3] = (res[(b - bitIdx) >> 3] << 1) | bit;
    }
    return res;
  };
  const header = readBytes(8, 0);
  if (!STEGO_MAGIC.every((v, i) => header[i] === v)) {
    throw new Error('No GumballZ LSB steganography payload found in this image.');
  }
  const len = new DataView(header.buffer).getUint32(4, false);
  if (len > 2_000_000) throw new Error('Corrupt steganography header length.');
  const body = readBytes(len, 8);
  return fromUtf(body);
}

// Pure-JS BlurHash (Base83 + DCT)
const B83 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
function encode83(val, len) {
  let res = '';
  for (let i = 1; i <= len; i++) {
    res += B83[Math.floor(val / Math.pow(83, len - i)) % 83];
  }
  return res;
}
function decode83(str) {
  let v = 0;
  for (let i = 0; i < str.length; i++) {
    const idx = B83.indexOf(str[i]);
    if (idx < 0) throw new Error(`Invalid BlurHash character "${str[i]}".`);
    v = v * 83 + idx;
  }
  return v;
}
const srgbToLinear = (v) => { const f = v / 255; return f <= 0.04045 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4); };
const linearToSrgb = (v) => { const c = Math.max(0, Math.min(1, v)); return c <= 0.0031308 ? Math.round(c * 12.92 * 255 + 0.5) : Math.round((1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255 + 0.5); };
const signPow = (v, exp) => Math.sign(v) * Math.pow(Math.abs(v), exp);

export function encodeBlurHash(rgba, width, height, compX = 4, compY = 3) {
  const cx = Math.max(1, Math.min(9, compX));
  const cy = Math.max(1, Math.min(9, compY));
  const factors = [];
  for (let j = 0; j < cy; j++) {
    for (let i = 0; i < cx; i++) {
      let r = 0, g = 0, b = 0;
      const norm = i === 0 && j === 0 ? 1 : 2;
      for (let y = 0; y < height; y++) {
        const cosY = Math.cos((Math.PI * j * y) / height);
        for (let x = 0; x < width; x++) {
          const basis = norm * Math.cos((Math.PI * i * x) / width) * cosY;
          const p = (y * width + x) * 4;
          r += basis * srgbToLinear(rgba[p]);
          g += basis * srgbToLinear(rgba[p + 1]);
          b += basis * srgbToLinear(rgba[p + 2]);
        }
      }
      const scale = 1 / (width * height);
      factors.push([r * scale, g * scale, b * scale]);
    }
  }
  const dc = factors[0];
  const ac = factors.slice(1);
  let hash = encode83((cx - 1) + (cy - 1) * 9, 1);
  let maxVal = 1;
  if (ac.length) {
    const actualMax = Math.max(...ac.flatMap((f) => f.map(Math.abs)));
    const qMax = Math.max(0, Math.min(82, Math.floor(actualMax * 166 - 0.5)));
    maxVal = (qMax + 1) / 166;
    hash += encode83(qMax, 1);
  } else {
    hash += encode83(0, 1);
  }
  const dcVal = (linearToSrgb(dc[0]) << 16) + (linearToSrgb(dc[1]) << 8) + linearToSrgb(dc[2]);
  hash += encode83(dcVal, 4);
  for (const f of ac) {
    const qr = Math.max(0, Math.min(18, Math.floor(signPow(f[0] / maxVal, 0.5) * 9 + 9.5)));
    const qg = Math.max(0, Math.min(18, Math.floor(signPow(f[1] / maxVal, 0.5) * 9 + 9.5)));
    const qb = Math.max(0, Math.min(18, Math.floor(signPow(f[2] / maxVal, 0.5) * 9 + 9.5)));
    hash += encode83(qr * 361 + qg * 19 + qb, 2);
  }
  return hash;
}

export function decodeBlurHash(hash, width = 32, height = 32) {
  if (!hash || hash.length < 6) throw new Error('Invalid BlurHash string (must be at least 6 characters).');
  const sizeFlag = decode83(hash[0]);
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (numX > 9 || numY > 9) throw new Error(`Invalid BlurHash component count (${numX}×${numY}; max 9×9).`);
  if (hash.length !== 4 + 2 * numX * numY) {
    throw new Error(`Invalid BlurHash length (${hash.length}); expected ${4 + 2 * numX * numY} for ${numX}×${numY} components.`);
  }
  const maxVal = (decode83(hash[1]) + 1) / 166;
  const colors = [];
  const dcInt = decode83(hash.slice(2, 6));
  if (dcInt < 0 || dcInt > 0xffffff) {
    throw new Error(`Invalid BlurHash DC value (${dcInt}); exceeds 24-bit RGB range.`);
  }
  colors.push([srgbToLinear((dcInt >> 16) & 255), srgbToLinear((dcInt >> 8) & 255), srgbToLinear(dcInt & 255)]);
  for (let i = 1; i < numX * numY; i++) {
    const v = decode83(hash.slice(4 + i * 2, 6 + i * 2));
    if (v < 0 || v >= 19 * 19 * 19) throw new Error(`Invalid BlurHash AC coefficient (${v}).`);
    colors.push([
      signPow((Math.floor(v / 361) - 9) / 9, 2) * maxVal,
      signPow((Math.floor(v / 19) % 19 - 9) / 9, 2) * maxVal,
      signPow(((v % 19) - 9) / 9, 2) * maxVal,
    ]);
  }
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < numY; j++) {
        const cosY = Math.cos((Math.PI * y * j) / height);
        for (let i = 0; i < numX; i++) {
          const basis = Math.cos((Math.PI * x * i) / width) * cosY;
          const c = colors[i + j * numX];
          r += c[0] * basis; g += c[1] * basis; b += c[2] * basis;
        }
      }
      const p = (y * width + x) * 4;
      pixels[p] = linearToSrgb(r);
      pixels[p + 1] = linearToSrgb(g);
      pixels[p + 2] = linearToSrgb(b);
      pixels[p + 3] = 255;
    }
  }
  return { width, height, componentsX: numX, componentsY: numY, pixels };
}

const imageSteganographyBlurhash = {
  fields: [
    pick('mode', 'Mode', [
      'Decode BlurHash -> PNG Preview',
      'Encode Image -> BlurHash',
      'Steganography: Hide Message in PNG (LSB)',
      'Steganography: Extract Hidden Message from PNG',
    ]),
    files('files', 'Choose a local image (PNG recommended for steganography)', 'image/*', false, false),
    area('textInput', 'Secret message (to Hide) OR BlurHash string (to Decode)', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'),
    number('previewWidth', 'BlurHash decode width (px)', 160, 16, 800, 16),
    number('previewHeight', 'BlurHash decode height (px)', 120, 16, 800, 16),
  ],
  action: 'Run',
  async run({ mode, files: fl, textInput, previewWidth, previewHeight }) {
    if (mode === 'Decode BlurHash -> PNG Preview') {
      const w = Math.max(16, Math.min(800, Math.round(Number(previewWidth) || 160)));
      const h = Math.max(16, Math.min(800, Math.round(Number(previewHeight) || 120)));
      const dec = decodeBlurHash((textInput || '').trim(), w, h);
      if (typeof document === 'undefined') {
        return pretty({ valid: true, components: `${dec.componentsX}×${dec.componentsY}`, width: w, height: h });
      }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').putImageData(new ImageData(dec.pixels, w, h), 0, 0);
      const { blob } = await canvasToBlob(c, 'PNG');
      return [{ name: 'blurhash-preview.png', blob, text: `Decoded ${dec.componentsX}×${dec.componentsY} BlurHash -> ${w}×${h} PNG.` }];
    }

    if (!fl?.length) throw new Error('Choose a local image first.');
    if (mode === 'Encode Image -> BlurHash') {
      const bmp = await createImageBitmap(fl[0]);
      // Downscale to 32x32 for fast, accurate DCT encoding
      const w = 32, h = Math.max(16, Math.min(64, Math.round((32 * bmp.height) / bmp.width)));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      const hash = encodeBlurHash(ctx.getImageData(0, 0, w, h).data, w, h, 4, 3);
      return pretty({ file: fl[0].name, blurhash: hash, components: '4×3' });
    }

    const { canvas, ctx, width, height } = await loadImageToCanvas(fl[0]);
    const img = ctx.getImageData(0, 0, width, height);
    if (mode === 'Steganography: Hide Message in PNG (LSB)') {
      if (!textInput?.trim()) throw new Error('Enter a message to hide inside the PNG.');
      const next = stegoEmbedRgba(img.data, textInput);
      ctx.putImageData(new ImageData(next, width, height), 0, 0);
      const { blob } = await canvasToBlob(canvas, 'PNG');
      return [{
        name: `${stem(fl[0].name)}-stego.png`,
        blob,
        text: `Embedded ${utf(textInput).length} UTF-8 bytes into lossless PNG (${width}×${height} px).`,
      }];
    }

    const secret = stegoExtractRgba(img.data);
    return pretty({ file: fl[0].name, extractedBytes: utf(secret).length, message: secret });
  },
};

export const imageProGroup4 = {
  'image-collage-maker': imageCollageMaker,
  'passport-photo-sheet': passportPhotoSheet,
  'image-lut-applier': imageLutApplier,
  'image-tone-curves': imageToneCurves,
  'image-dithering': imageDithering,
  'image-steganography-blurhash': imageSteganographyBlurhash,
};

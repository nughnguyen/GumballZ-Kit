import {
  ALL_FORMATS, BlobSource, BufferTarget, Input, Output, VideoSample, VideoSampleSink, VideoSampleSource,
  QUALITY_HIGH,
} from 'mediabunny';
import { text, number, pick, flag, files, pretty, bytes, utf, fromUtf } from './common.js';
import {
  VIDEO_FORMAT_SPECS, convertOrEditVideo, decodeAudioPreservingQuality, inspectMedia, joinVideos, videoContainerKey,
} from './media-core.js';

const stem = (name = 'media') => name.replace(/\.[^.]+$/, '');

// ============================================================================
// Pure-JS ID3v2.3 / ID3v2.4 Reader & Lossless Writer (zero audio re-encoding)
// ============================================================================
function readSyncSafe32(b, o) {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}
function writeSyncSafe32(n) {
  return new Uint8Array([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}
function decodeId3Bytes(enc, body) {
  if (!body.length) return '';
  if (enc === 0) {
    let s = '';
    for (let i = 0; i < body.length && body[i] !== 0; i++) s += String.fromCharCode(body[i]);
    return s;
  }
  if (enc === 3) {
    return fromUtf(body).replace(/\0+$/, '');
  }
  // UTF-16 with BOM (enc === 1) or UTF-16BE without BOM (enc === 2)
  let le = false;
  let start = 0;
  if (enc === 1 && body.length >= 2) {
    if (body[0] === 0xff && body[1] === 0xfe) { le = true; start = 2; }
    else if (body[0] === 0xfe && body[1] === 0xff) { le = false; start = 2; }
  }
  let out = '';
  for (let i = start; i + 1 < body.length; i += 2) {
    const code = le ? (body[i] | (body[i + 1] << 8)) : ((body[i] << 8) | body[i + 1]);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeId3Text(payload) {
  if (!payload.length) return '';
  return decodeId3Bytes(payload[0], payload.subarray(1));
}

function decodeId3Comm(payload) {
  if (payload.length <= 4) return '';
  const enc = payload[0];
  const rest = payload.subarray(4); // skip enc(1) + lang(3)
  if (enc === 1 || enc === 2) {
    // Find 2-byte aligned UTF-16 null terminator (0x00 0x00) ending short content description
    let splitAt = -1;
    for (let i = 0; i + 1 < rest.length; i += 2) {
      if (rest[i] === 0 && rest[i + 1] === 0) { splitAt = i + 2; break; }
    }
    const commentBytes = splitAt >= 0 ? rest.subarray(splitAt) : rest;
    return decodeId3Bytes(enc, commentBytes);
  }
  const zeroIdx = rest.indexOf(0);
  const commentBytes = zeroIdx >= 0 ? rest.subarray(zeroIdx + 1) : rest;
  return decodeId3Bytes(enc, commentBytes);
}

function encodeId3v23String(str) {
  const s = String(str);
  let latin1 = true;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0xff) { latin1 = false; break; }
  }
  if (latin1) {
    const bytesOut = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytesOut[i] = s.charCodeAt(i);
    return { enc: 0, bytes: bytesOut };
  }
  // UTF-16LE with BOM (ID3v2.3 encoding 0x01)
  const bytesOut = new Uint8Array(2 + s.length * 2);
  bytesOut[0] = 0xff; bytesOut[1] = 0xfe;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    bytesOut[2 + i * 2] = code & 0xff;
    bytesOut[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return { enc: 1, bytes: bytesOut };
}

function parseRawId3Frames(bytesArr) {
  if (bytesArr.length < 10 || bytesArr[0] !== 0x49 || bytesArr[1] !== 0x44 || bytesArr[2] !== 0x33) {
    return { hasId3v2: false, major: 0, minor: 0, tagSize: 0, frames: [] };
  }
  const major = bytesArr[3];
  const minor = bytesArr[4];
  const size = readSyncSafe32(bytesArr, 6);
  const end = Math.min(bytesArr.length, 10 + size);
  const frames = [];
  let pos = 10;
  // Skip optional extended header if flag bit 6 is set
  if ((bytesArr[5] & 0x40) !== 0 && pos + 4 <= end) {
    const extSize = major === 4
      ? readSyncSafe32(bytesArr, pos)
      : (((bytesArr[pos] << 24) | (bytesArr[pos + 1] << 16) | (bytesArr[pos + 2] << 8) | bytesArr[pos + 3]) >>> 0) + 4;
    pos = Math.min(end, pos + extSize);
  }
  while (pos + 10 <= end) {
    const id = String.fromCharCode(bytesArr[pos], bytesArr[pos + 1], bytesArr[pos + 2], bytesArr[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const fSize = major === 4
      ? readSyncSafe32(bytesArr, pos + 4)
      : ((bytesArr[pos + 4] << 24) | (bytesArr[pos + 5] << 16) | (bytesArr[pos + 6] << 8) | bytesArr[pos + 7]) >>> 0;
    const flags0 = bytesArr[pos + 8];
    const flags1 = bytesArr[pos + 9];
    pos += 10;
    if (fSize <= 0 || pos + fSize > end) break;
    const payload = bytesArr.subarray(pos, pos + fSize);
    frames.push({ id, flags0, flags1, payload });
    pos += fSize;
  }
  return { hasId3v2: true, major, minor, tagSize: 10 + size, frames };
}

const FRAME_MAP = {
  TIT2: 'title',
  TPE1: 'artist',
  TALB: 'album',
  TYER: 'year',
  TDRC: 'year',
  TRCK: 'track',
  TCON: 'genre',
  TPE2: 'albumArtist',
};

export function parseId3v2(data) {
  const bytesArr = data instanceof Uint8Array ? data : new Uint8Array(data);
  const raw = parseRawId3Frames(bytesArr);
  if (!raw.hasId3v2) {
    return { hasId3v2: false, version: null, tagSize: 0, tags: {}, hasCoverArt: false };
  }
  const tags = {};
  let hasCoverArt = false;
  for (const { id, payload } of raw.frames) {
    if (FRAME_MAP[id]) {
      tags[FRAME_MAP[id]] = decodeId3Text(payload);
    } else if (id === 'COMM' && payload.length > 4) {
      tags.comment = decodeId3Comm(payload);
    } else if (id === 'APIC') {
      hasCoverArt = true;
    }
  }
  return { hasId3v2: true, version: `2.${raw.major}.${raw.minor}`, tagSize: raw.tagSize, tags, hasCoverArt };
}

function buildV23Frame(id, payload) {
  const frame = new Uint8Array(10 + payload.length);
  for (let i = 0; i < 4; i++) frame[i] = id.charCodeAt(i);
  new DataView(frame.buffer).setUint32(4, payload.length, false);
  frame.set(payload, 10);
  return frame;
}

function encodeTextFrame(id, value) {
  const { enc, bytes: txt } = encodeId3v23String(value);
  const payload = new Uint8Array(1 + txt.length);
  payload[0] = enc;
  payload.set(txt, 1);
  return buildV23Frame(id, payload);
}

function encodeCommFrame(value) {
  const { enc, bytes: txt } = encodeId3v23String(value);
  const descTerm = enc === 1 ? new Uint8Array([0xff, 0xfe, 0x00, 0x00]) : new Uint8Array([0x00]);
  const payload = new Uint8Array(4 + descTerm.length + txt.length);
  payload[0] = enc;
  payload[1] = 0x65; payload[2] = 0x6e; payload[3] = 0x67; // eng
  payload.set(descTerm, 4);
  payload.set(txt, 4 + descTerm.length);
  return buildV23Frame('COMM', payload);
}

function encodeApicFrame(mime, imgBytes) {
  const mimeBytes = utf(mime || 'image/jpeg');
  const payload = new Uint8Array(1 + mimeBytes.length + 1 + 1 + 1 + imgBytes.length);
  let p = 0;
  payload[p++] = 0; // ISO-8859-1 (valid in ID3v2.3)
  payload.set(mimeBytes, p); p += mimeBytes.length;
  payload[p++] = 0; // mime null terminator
  payload[p++] = 3; // Cover (front)
  payload[p++] = 0; // desc null terminator
  payload.set(imgBytes, p);
  return buildV23Frame('APIC', payload);
}

export function writeId3v2(mp3Bytes, tags, coverArt = null) {
  const src = mp3Bytes instanceof Uint8Array ? mp3Bytes : new Uint8Array(mp3Bytes);
  const existing = parseRawId3Frames(src);
  const audioPayload = existing.hasId3v2 ? src.subarray(existing.tagSize) : src;

  const replacedIds = new Set();
  const frames = [];
  if (tags.title) { frames.push(encodeTextFrame('TIT2', tags.title)); replacedIds.add('TIT2'); }
  if (tags.artist) { frames.push(encodeTextFrame('TPE1', tags.artist)); replacedIds.add('TPE1'); }
  if (tags.album) { frames.push(encodeTextFrame('TALB', tags.album)); replacedIds.add('TALB'); }
  if (tags.year) { frames.push(encodeTextFrame('TYER', tags.year)); replacedIds.add('TYER'); replacedIds.add('TDRC'); }
  if (tags.track) { frames.push(encodeTextFrame('TRCK', tags.track)); replacedIds.add('TRCK'); }
  if (tags.genre) { frames.push(encodeTextFrame('TCON', tags.genre)); replacedIds.add('TCON'); }
  if (tags.comment) { frames.push(encodeCommFrame(tags.comment)); replacedIds.add('COMM'); }
  if (coverArt?.bytes?.length) { frames.push(encodeApicFrame(coverArt.mime, coverArt.bytes)); replacedIds.add('APIC'); }

  // Preserve all untouched existing frames (including embedded APIC cover art)
  for (const f of existing.frames) {
    if (replacedIds.has(f.id)) continue;
    frames.push(buildV23Frame(f.id, f.payload));
  }

  const bodyLen = frames.reduce((s, f) => s + f.length, 0);
  const out = new Uint8Array(10 + bodyLen + audioPayload.length);
  out[0] = 0x49; out[1] = 0x44; out[2] = 0x33; // ID3
  out[3] = 3; out[4] = 0; out[5] = 0; // v2.3.0
  out.set(writeSyncSafe32(bodyLen), 6);
  let p = 10;
  for (const f of frames) { out.set(f, p); p += f.length; }
  out.set(audioPayload, p);
  return out;
}

const audioId3TagEditor = {
  fields: [
    files('files', 'Choose an MP3 file', '.mp3,audio/mpeg'),
    pick('action', 'Action', ['Inspect existing ID3 tags', 'Update & Export MP3 (lossless, no re-encode)']),
    text('title', 'Title', ''),
    text('artist', 'Artist', ''),
    text('album', 'Album', ''),
    text('year', 'Year', ''),
    text('track', 'Track #', ''),
    text('genre', 'Genre', ''),
    text('comment', 'Comment', ''),
    files('cover', 'Optional Cover Art (JPEG or PNG)', 'image/jpeg,image/png,.jpg,.jpeg,.png', false, false),
  ],
  action: 'Process ID3 Tags',
  async run({ files: fl, action, title, artist, album, year, track, genre, comment, cover }) {
    if (!fl?.length) throw new Error('Choose a local .mp3 file first.');
    const raw = new Uint8Array(await fl[0].arrayBuffer());
    const parsed = parseId3v2(raw);

    if (action === 'Inspect existing ID3 tags') {
      return pretty({
        file: fl[0].name,
        size: bytes(raw.length),
        ...parsed,
      });
    }

    const merged = {
      title: title || parsed.tags.title || '',
      artist: artist || parsed.tags.artist || '',
      album: album || parsed.tags.album || '',
      year: year || parsed.tags.year || '',
      track: track || parsed.tags.track || '',
      genre: genre || parsed.tags.genre || '',
      comment: comment || parsed.tags.comment || '',
    };
    let coverArt = null;
    if (cover?.length) {
      coverArt = { mime: cover[0].type || 'image/jpeg', bytes: new Uint8Array(await cover[0].arrayBuffer()) };
    }
    const updated = writeId3v2(raw, merged, coverArt);
    return [{
      name: `${stem(fl[0].name)}-tagged.mp3`,
      blob: new Blob([updated], { type: 'audio/mpeg' }),
      text: pretty({
        file: fl[0].name,
        audioFramesReencoded: false,
        tagsWritten: merged,
        coverArtEmbedded: Boolean(coverArt),
        outputSize: bytes(updated.length),
      }),
    }];
  },
};

// ============================================================================
// 2. Audio Loudness Meter (ITU-R BS.1770 K-Weighted LUFS & True Peak)
// ============================================================================
function biquadFilter(samples, b0, b1, b2, a1, a2) {
  const out = new Float32Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

function kWeightChannel(samples, sampleRate) {
  // Stage 1: ITU-R BS.1770-4 high-shelf pre-filter (+4 dB above ~1.68 kHz)
  const db = 3.999843853973347;
  const f0 = 1681.974450955533;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = Math.pow(10, db / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0s = 1 + K / Q + K * K;
  const s1 = biquadFilter(
    samples,
    (Vh + (Vb * K) / Q + K * K) / a0s,
    (2 * (K * K - Vh)) / a0s,
    (Vh - (Vb * K) / Q + K * K) / a0s,
    (2 * (K * K - 1)) / a0s,
    (1 - K / Q + K * K) / a0s,
  );
  // Stage 2: RLB high-pass filter (~38.135 Hz)
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  const K1 = Math.tan((Math.PI * f1) / sampleRate);
  const a0h = 1 + K1 / Q1 + K1 * K1;
  return biquadFilter(s1, 1 / a0h, -2 / a0h, 1 / a0h, (2 * (K1 * K1 - 1)) / a0h, (1 - K1 / Q1 + K1 * K1) / a0h);
}

export function measureLoudnessLufs(channels, sampleRate) {
  const nCh = channels.length;
  const nSamples = channels[0]?.length || 0;
  if (!nCh || !nSamples) throw new Error('Audio contains no samples.');

  let peakLinear = 0;
  let sumSqRaw = 0;
  for (let c = 0; c < nCh; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peakLinear) peakLinear = a;
      sumSqRaw += ch[i] * ch[i];
    }
  }
  const samplePeakDbfs = peakLinear > 0 ? 20 * Math.log10(peakLinear) : -Infinity;
  const rmsDbfs = sumSqRaw > 0 ? 10 * Math.log10(sumSqRaw / (nCh * nSamples)) : -Infinity;

  const weighted = channels.map((ch) => kWeightChannel(ch, sampleRate));
  const blockLen = Math.max(1, Math.round(sampleRate * 0.4)); // 400 ms momentary block
  const hopLen = Math.max(1, Math.round(sampleRate * 0.1));   // 100 ms hop (75% overlap)
  const blockEnergies = [];
  // ITU-R BS.1770-4 channel weights: L/R/C = 1.0, Ls/Rs = 1.41 (+1.5 dB), LFE (index 3 in 5.1/6+ ch) = 0.0 (excluded)
  const chWeights = nCh <= 3
    ? [1, 1, 1]
    : nCh === 4
      ? [1, 1, 1.41, 1.41]
      : nCh === 5
        ? [1, 1, 1, 1.41, 1.41]
        : [1, 1, 1, 0, 1.41, 1.41, 1.41, 1.41];

  for (let start = 0; start + blockLen <= nSamples; start += hopLen) {
    let e = 0;
    for (let c = 0; c < nCh; c++) {
      const w = chWeights[c] ?? 1;
      if (w === 0) continue;
      const ch = weighted[c];
      let s = 0;
      for (let i = start; i < start + blockLen; i++) s += ch[i] * ch[i];
      e += w * (s / blockLen);
    }
    blockEnergies.push(e);
  }
  if (!blockEnergies.length) {
    let e = 0;
    for (let c = 0; c < nCh; c++) {
      const w = chWeights[c] ?? 1;
      if (w === 0) continue;
      const ch = weighted[c];
      let s = 0;
      for (let i = 0; i < nSamples; i++) s += ch[i] * ch[i];
      e += w * (s / nSamples);
    }
    blockEnergies.push(e);
  }

  const toLufs = (e) => (e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity);
  const momentaryMax = Math.max(...blockEnergies.map(toLufs));

  // Absolute gate (-70 LUFS) then relative gate (-10 LU below ungated average)
  const absThreshold = Math.pow(10, (-70 + 0.691) / 10);
  const aboveAbs = blockEnergies.filter((e) => e > absThreshold);
  let integratedLufs = -Infinity;
  let lra = 0;
  if (aboveAbs.length) {
    const ungatedMean = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
    const relThreshold = ungatedMean * Math.pow(10, -10 / 10);
    const aboveRel = aboveAbs.filter((e) => e > relThreshold);
    const gatedMean = aboveRel.length ? aboveRel.reduce((a, b) => a + b, 0) / aboveRel.length : ungatedMean;
    integratedLufs = toLufs(gatedMean);

    const sortedDb = (aboveRel.length ? aboveRel : aboveAbs).map(toLufs).sort((a, b) => a - b);
    const p10 = sortedDb[Math.floor(sortedDb.length * 0.1)];
    const p95 = sortedDb[Math.min(sortedDb.length - 1, Math.floor(sortedDb.length * 0.95))];
    lra = Math.max(0, p95 - p10);
  }

  const round = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
  return {
    durationSeconds: Number((nSamples / sampleRate).toFixed(2)),
    sampleRate,
    channels: nCh,
    integratedLufs: round(integratedLufs),
    momentaryMaxLufs: round(momentaryMax),
    loudnessRangeLu: round(lra),
    samplePeakDbfs: round(samplePeakDbfs),
    rmsDbfs: round(rmsDbfs),
    platformDeltaDb: Number.isFinite(integratedLufs) ? {
      spotify_14LUFS: round(-14 - integratedLufs),
      appleMusic_16LUFS: round(-16 - integratedLufs),
      youtube_14LUFS: round(-14 - integratedLufs),
      ebuR128Broadcast_23LUFS: round(-23 - integratedLufs),
    } : null,
  };
}

const audioLoudnessMeter = {
  fields: [files('files', 'Choose an audio file (WAV, MP3, FLAC, OGG, M4A)', 'audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac')],
  action: 'Measure LUFS Loudness',
  async run({ files: fl }) {
    if (!fl?.length) throw new Error('Choose a local audio file first.');
    const decoded = await decodeAudioPreservingQuality(fl[0]);
    const stats = measureLoudnessLufs(decoded.channels, decoded.rate);
    return pretty({ file: fl[0].name, ...stats });
  },
};

// ============================================================================
// 3. Video Watermark Studio (uses lossless-first convertOrEditVideo)
// ============================================================================
const videoWatermark = {
  fields: [
    files('files', 'Choose a video file', 'video/*,.mp4,.mov,.webm,.mkv,.ts'),
    text('watermark', 'Watermark text', '© GumballZ'),
    pick('position', 'Position', ['Bottom Right', 'Bottom Left', 'Top Right', 'Top Left', 'Center', 'Diagonal Tiled']),
    number('fontSizePct', 'Font size (% of video height)', 4, 1, 15, 0.5),
    number('opacity', 'Opacity (%)', 65, 5, 100, 5),
    { name: 'color', label: 'Text color', type: 'color', default: '#ffffff' },
    flag('keepAudio', 'Preserve original audio track', true),
  ],
  action: 'Apply Video Watermark',
  async run({ files: fl, watermark, position, fontSizePct, opacity, color, keepAudio }, { signal } = {}) {
    if (!fl?.length) throw new Error('Choose a local video file first.');
    const label = String(watermark || '').trim();
    if (!label) throw new Error('Enter watermark text.');

    let surface = null;
    let ctx = null;
    const alpha = Math.max(0.05, Math.min(1, (Number(opacity) || 65) / 100));

    const processVideoFrame = (sample) => {
      const w = sample.displayWidth;
      const h = sample.displayHeight;
      if (!surface || surface.width !== w || surface.height !== h) {
        surface = new OffscreenCanvas(w, h);
        ctx = surface.getContext('2d');
      }
      sample.draw(ctx, 0, 0, w, h);
      const px = Math.max(12, Math.round((h * (Number(fontSizePct) || 4)) / 100));
      const pad = Math.round(px * 0.9);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `600 ${px}px sans-serif`;
      ctx.fillStyle = color || '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = Math.max(2, px * 0.15);

      if (position === 'Diagonal Tiled') {
        ctx.translate(w / 2, h / 2);
        ctx.rotate(-Math.PI / 6);
        const stepX = Math.max(180, ctx.measureText(label).width + px * 3);
        const stepY = px * 4;
        for (let y = -h; y <= h; y += stepY) {
          for (let x = -w; x <= w; x += stepX) ctx.fillText(label, x, y);
        }
      } else {
        const tw = ctx.measureText(label).width;
        let x = w - tw - pad;
        let y = h - pad;
        if (position === 'Bottom Left') { x = pad; y = h - pad; }
        else if (position === 'Top Left') { x = pad; y = pad + px; }
        else if (position === 'Top Right') { x = w - tw - pad; y = pad + px; }
        else if (position === 'Center') { x = (w - tw) / 2; y = (h + px) / 2; }
        ctx.fillText(label, x, y);
      }
      ctx.restore();
      return surface;
    };

    return convertOrEditVideo(fl[0], {
      containerKey: 'original',
      processVideoFrame,
      keepAudio: keepAudio !== false,
      suffix: 'watermarked',
    }, { signal });
  },
};

// ============================================================================
// 4. Video Reverse, Boomerang & Loop Maker
// ============================================================================
const videoReverseLoop = {
  fields: [
    files('files', 'Choose a short video clip', 'video/*,.mp4,.mov,.webm,.mkv'),
    pick('mode', 'Mode', ['Loop / Repeat Clip', 'Reverse Clip', 'Boomerang (Forward + Reverse)']),
    number('loopCount', 'Repeat count (for Loop mode)', 3, 2, 10, 1),
    number('maxFps', 'Max frame rate for Reverse / Boomerang', 24, 5, 60, 1),
    pick('container', 'Output container', ['Keep original', 'MP4', 'WebM']),
  ],
  action: 'Process Video',
  async run({ files: fl, mode, loopCount, maxFps, container }, { signal } = {}) {
    if (!fl?.length) throw new Error('Choose a local video file first.');
    const file = fl[0];
    const targetKey = videoContainerKey(container);

    if (mode === 'Loop / Repeat Clip') {
      const count = Math.max(2, Math.min(10, Math.round(Number(loopCount) || 3)));
      const repeated = Array.from({ length: count }, () => file);
      return joinVideos(repeated, { containerKey: targetKey, signal });
    }

    // Reverse or Boomerang via VideoSampleSink + VideoSampleSource
    const info = await inspectMedia(file);
    if (!info?.video) throw new Error('Choose a valid MP4, MOV, WebM or MKV video file.');
    const fps = Math.max(5, Math.min(60, Number(maxFps) || 24));
    const maxFrames = 360; // Keep memory bounded in browser (~15s at 24fps)
    const clipDuration = Number(info.duration || 0);
    const neededFrames = Math.ceil(clipDuration * fps);
    if (neededFrames > maxFrames) {
      const maxSec = (maxFrames / fps).toFixed(1);
      throw new Error(`Clip duration (${clipDuration.toFixed(1)}s at ${fps} fps = ${neededFrames} frames) exceeds the ${maxFrames}-frame local memory limit (${maxSec}s at ${fps} fps). Lower "Max frame rate" or trim the clip first so no footage is dropped.`);
    }
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const frames = [];
    let width = info.video.displayWidth || info.video.width;
    let height = info.video.displayHeight || info.video.height;

    try {
      const vTrack = await input.getPrimaryVideoTrack();
      if (!vTrack) throw new Error('No video track found.');
      const sink = new VideoSampleSink(vTrack);
      const duration = clipDuration || 10;
      const step = 1 / fps;
      for (let t = 0; t < duration && frames.length < maxFrames; t += step) {
        signal?.throwIfAborted();
        const sample = await sink.getSample(t);
        if (!sample) continue;
        width = sample.displayWidth;
        height = sample.displayHeight;
        const c = new OffscreenCanvas(width, height);
        const ctx = c.getContext('2d');
        sample.draw(ctx, 0, 0, width, height);
        sample.close();
        frames.push(c);
      }
    } finally {
      input.dispose?.();
    }

    if (!frames.length) throw new Error('Could not decode video frames.');
    const sequence = mode === 'Reverse Clip'
      ? [...frames].reverse()
      : [...frames, ...[...frames].reverse().slice(1)];

    const outKey = targetKey === 'original' ? (VIDEO_FORMAT_SPECS[info.formatKey] ? info.formatKey : 'mp4') : targetKey;
    const spec = VIDEO_FORMAT_SPECS[outKey] || VIDEO_FORMAT_SPECS.mp4;
    const target = new BufferTarget();
    const output = new Output({ format: spec.create(), target });
    const codec = outKey === 'webm' ? 'vp9' : 'avc';
    const source = new VideoSampleSource({ codec, bitrate: QUALITY_HIGH });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();

    const frameDur = 1 / fps;
    for (let i = 0; i < sequence.length; i++) {
      signal?.throwIfAborted();
      const vs = new VideoSample(sequence[i], { timestamp: i * frameDur, duration: frameDur });
      await source.add(vs);
      vs.close();
    }
    await output.finalize();

    const blob = new Blob([target.buffer], { type: spec.mime });
    const suffix = mode === 'Reverse Clip' ? 'reversed' : 'boomerang';
    return [{
      name: `${stem(file.name)}-${suffix}${spec.ext}`,
      blob,
      text: pretty({
        mode,
        sourceFramesCaptured: frames.length,
        outputFrames: sequence.length,
        fps,
        resolution: `${width}×${height}`,
        outputSize: bytes(blob.size),
      }),
    }];
  },
};

// ============================================================================
// 5. Video Contact Sheet & Thumbnail Grid
// ============================================================================
const videoContactSheet = {
  fields: [
    files('files', 'Choose a video file', 'video/*,.mp4,.mov,.webm,.mkv'),
    number('cols', 'Columns', 4, 1, 8, 1),
    number('rows', 'Rows', 4, 1, 10, 1),
    number('tileWidth', 'Thumbnail width (px)', 320, 100, 800, 10),
    flag('timestamps', 'Draw timestamp badge on each frame', true),
    pick('format', 'Output format', ['PNG', 'JPEG']),
  ],
  action: 'Generate Contact Sheet',
  async run({ files: fl, cols, rows, tileWidth, timestamps, format }, { signal } = {}) {
    if (!fl?.length) throw new Error('Choose a local video file first.');
    const file = fl[0];
    const info = await inspectMedia(file);
    if (!info?.video) throw new Error('Choose a readable MP4, MOV, WebM or MKV video.');

    const cCount = Math.max(1, Math.min(8, Math.round(Number(cols) || 4)));
    const rCount = Math.max(1, Math.min(10, Math.round(Number(rows) || 4)));
    const total = cCount * rCount;
    const tw = Math.max(100, Math.min(800, Math.round(Number(tileWidth) || 320)));
    const vw = info.video.displayWidth || info.video.width || 16;
    const vh = info.video.displayHeight || info.video.height || 9;
    const th = Math.max(60, Math.round((tw * vh) / vw));
    const pad = 12;
    const headerH = 54;

    const canvas = document.createElement('canvas');
    canvas.width = pad + cCount * (tw + pad);
    canvas.height = headerH + pad + rCount * (th + pad);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 18px sans-serif';
    ctx.fillText(file.name, pad, 26);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px monospace';
    ctx.fillText(`${vw}×${vh} · ${(info.duration || 0).toFixed(1)}s · ${bytes(file.size)} · ${cCount}×${rCount} grid`, pad, 46);

    const fmtTime = (sec) => {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    };

    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const vTrack = await input.getPrimaryVideoTrack();
      const sink = new VideoSampleSink(vTrack);
      const dur = Math.max(0.1, info.duration || 1);
      for (let i = 0; i < total; i++) {
        signal?.throwIfAborted();
        const t = total === 1 ? dur * 0.5 : (dur * (i + 0.5)) / total;
        const sample = await sink.getSample(t);
        const col = i % cCount;
        const row = Math.floor(i / cCount);
        const x = pad + col * (tw + pad);
        const y = headerH + pad + row * (th + pad);
        if (sample) {
          sample.draw(ctx, x, y, tw, th);
          sample.close();
        }
        if (timestamps) {
          const badge = fmtTime(t);
          ctx.fillStyle = 'rgba(0,0,0,0.72)';
          ctx.fillRect(x + tw - 54, y + th - 22, 48, 18);
          ctx.fillStyle = '#ffffff';
          ctx.font = '12px monospace';
          ctx.fillText(badge, x + tw - 48, y + th - 9);
        }
      }
    } finally {
      input.dispose?.();
    }

    const mime = format === 'JPEG' ? 'image/jpeg' : 'image/png';
    const ext = format === 'JPEG' ? 'jpg' : 'png';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
    return [{
      name: `${stem(file.name)}-contact-sheet.${ext}`,
      blob,
      text: `Contact sheet ${cCount}×${rCount} (${canvas.width}×${canvas.height} px · ${bytes(blob.size)})`,
    }];
  },
};

export const mediaAudioGroup4 = {
  'audio-id3-tag-editor': audioId3TagEditor,
  'audio-loudness-meter': audioLoudnessMeter,
  'video-watermark': videoWatermark,
  'video-reverse-loop': videoReverseLoop,
  'video-contact-sheet': videoContactSheet,
};

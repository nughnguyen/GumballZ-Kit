import {
  ALL_FORMATS,
  AdtsOutputFormat,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  Conversion,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  FLAC,
  FlacOutputFormat,
  Input,
  MATROSKA,
  MP3,
  MP4,
  MPEG_TS,
  MkvOutputFormat,
  MovOutputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  MpegTsOutputFormat,
  OGG,
  OggOutputFormat,
  Output,
  PCM_AUDIO_CODECS,
  QTFF,
  Quality,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  QUALITY_VERY_HIGH,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  WAVE,
  WEBM,
  ADTS,
  WavOutputFormat,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { bytes } from './common.js';
import { registerCustomMediaEncoders } from './media-encoders.js';

export const VIDEO_FORMAT_SPECS = {
  mp4: { key: 'mp4', label: 'MP4', ext: '.mp4', mime: 'video/mp4', create: () => new Mp4OutputFormat({ fastStart: 'in-memory' }) },
  mov: { key: 'mov', label: 'MOV', ext: '.mov', mime: 'video/quicktime', create: () => new MovOutputFormat({ fastStart: 'in-memory' }) },
  webm: { key: 'webm', label: 'WebM', ext: '.webm', mime: 'video/webm', create: () => new WebMOutputFormat() },
  mkv: { key: 'mkv', label: 'MKV', ext: '.mkv', mime: 'video/x-matroska', create: () => new MkvOutputFormat() },
  ts: { key: 'ts', label: 'MPEG-TS', ext: '.ts', mime: 'video/mp2t', create: () => new MpegTsOutputFormat() },
};

export const AUDIO_FORMAT_SPECS = {
  wav: { key: 'wav', label: 'WAV', ext: '.wav', mime: 'audio/wav', lossless: true, create: () => new WavOutputFormat() },
  flac: { key: 'flac', label: 'FLAC', ext: '.flac', mime: 'audio/flac', lossless: true, create: () => new FlacOutputFormat() },
  mp3: { key: 'mp3', label: 'MP3', ext: '.mp3', mime: 'audio/mpeg', lossless: false, create: () => new Mp3OutputFormat() },
  m4a: { key: 'm4a', label: 'M4A (AAC)', ext: '.m4a', mime: 'audio/mp4', lossless: false, create: () => new Mp4OutputFormat({ fastStart: 'in-memory' }) },
  ogg: { key: 'ogg', label: 'OGG (Opus)', ext: '.ogg', mime: 'audio/ogg', lossless: false, create: () => new OggOutputFormat() },
  aac: { key: 'aac', label: 'AAC (ADTS)', ext: '.aac', mime: 'audio/aac', lossless: false, create: () => new AdtsOutputFormat() },
  'webm-audio': { key: 'webm-audio', label: 'WebM Audio', ext: '.webm', mime: 'audio/webm', lossless: false, create: () => new WebMOutputFormat() },
  mka: { key: 'mka', label: 'MKA', ext: '.mka', mime: 'audio/x-matroska', lossless: false, create: () => new MkvOutputFormat() },
};

const MP3_VALID_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
const MP3_VALID_BITRATES = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

const PCM_INFO = {
  'pcm-u8': { bitDepth: 8, isFloat: false, wavFormat: '16-bit PCM' },
  'pcm-s8': { bitDepth: 8, isFloat: false, wavFormat: '16-bit PCM' },
  'pcm-s16': { bitDepth: 16, isFloat: false, wavFormat: '16-bit PCM' },
  'pcm-s16be': { bitDepth: 16, isFloat: false, wavFormat: '16-bit PCM' },
  'pcm-s24': { bitDepth: 24, isFloat: false, wavFormat: '24-bit PCM' },
  'pcm-s24be': { bitDepth: 24, isFloat: false, wavFormat: '24-bit PCM' },
  'pcm-s32': { bitDepth: 32, isFloat: false, wavFormat: '32-bit PCM' },
  'pcm-s32be': { bitDepth: 32, isFloat: false, wavFormat: '32-bit PCM' },
  'pcm-f32': { bitDepth: 32, isFloat: true, wavFormat: '32-bit float' },
  'pcm-f32be': { bitDepth: 32, isFloat: true, wavFormat: '32-bit float' },
  'pcm-f64': { bitDepth: 32, isFloat: true, wavFormat: '32-bit float' },
  'pcm-f64be': { bitDepth: 32, isFloat: true, wavFormat: '32-bit float' },
};

const WAV_CODEC_BY_DEPTH = {
  '16-bit PCM': 'pcm-s16',
  '24-bit PCM': 'pcm-s24',
  '32-bit PCM': 'pcm-s32',
  '32-bit float': 'pcm-f32',
};

export function ensureMediaEncoders() {
  registerCustomMediaEncoders();
}

export function stem(name = 'media') {
  return name.replace(/\.[^.]+$/, '') || 'media';
}

function readAscii(bytesView, start, length) {
  let out = '';
  for (let i = start; i < start + length && i < bytesView.length; i++) out += String.fromCharCode(bytesView[i]);
  return out;
}

async function detectFlacBitDepth(file, audioTrack) {
  try {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (head.length >= 22 && readAscii(head, 0, 4) === 'fLaC' && (head[4] & 0x7f) === 0) {
      return (((head[20] & 0x01) << 4) | (head[21] >> 4)) + 1;
    }
    const config = await audioTrack?.getDecoderConfig?.().catch(() => null);
    const desc = config?.description ? new Uint8Array(config.description) : null;
    if (desc && desc.length >= 22 && readAscii(desc, 0, 4) === 'fLaC') {
      return (((desc[20] & 0x01) << 4) | (desc[21] >> 4)) + 1;
    }
  } catch { /* Fall back to 16-bit if header cannot be parsed. */ }
  return 16;
}

function inferFormatKey(format, hasVideo, name = '') {
  const lower = name.toLowerCase();
  if (format === MP4) return hasVideo ? 'mp4' : 'm4a';
  if (format === QTFF) return 'mov';
  if (format === WEBM) return hasVideo ? 'webm' : 'webm-audio';
  if (format === MATROSKA) return hasVideo ? 'mkv' : (lower.endsWith('.mka') ? 'mka' : 'mkv');
  if (format === MPEG_TS) return 'ts';
  if (format === MP3) return 'mp3';
  if (format === WAVE) return 'wav';
  if (format === OGG) return 'ogg';
  if (format === FLAC) return 'flac';
  if (format === ADTS) return 'aac';
  return null;
}

export function formatSpecForKey(key) {
  return VIDEO_FORMAT_SPECS[key] || AUDIO_FORMAT_SPECS[key] || null;
}

export function nativeAudioFormatForCodec(codec) {
  if (codec === 'aac') return 'm4a';
  if (codec === 'mp3') return 'mp3';
  if (codec === 'opus' || codec === 'vorbis') return 'ogg';
  if (codec === 'flac') return 'flac';
  if (codec && PCM_INFO[codec]) return 'wav';
  return 'mka';
}

export async function inspectMedia(file) {
  ensureMediaEncoders();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const format = await input.getFormat().catch(() => null);
    if (!format) return null;
    const [videoTracks, audioTracks, duration, tags] = await Promise.all([
      input.getVideoTracks(),
      input.getAudioTracks(),
      input.computeDuration().catch(() => 0),
      input.getMetadataTags().catch(() => ({})),
    ]);
    const hasVideo = videoTracks.length > 0;
    const formatKey = inferFormatKey(format, hasVideo, file.name);
    const spec = formatSpecForKey(formatKey);
    let video = null;
    if (videoTracks.length) {
      const track = videoTracks[0];
      const stats = await track.computePacketStats(120).catch(() => null);
      video = {
        codec: track.codec,
        width: track.codedWidth,
        height: track.codedHeight,
        displayWidth: track.displayWidth,
        displayHeight: track.displayHeight,
        rotation: track.rotation || 0,
        fps: stats?.averagePacketRate && Number.isFinite(stats.averagePacketRate) ? stats.averagePacketRate : null,
        bitrate: stats?.averageBitrate && Number.isFinite(stats.averageBitrate) ? stats.averageBitrate : null,
        count: videoTracks.length,
      };
    }
    let audio = null;
    if (audioTracks.length) {
      const track = audioTracks[0];
      const stats = await track.computePacketStats(120).catch(() => null);
      const pcm = PCM_INFO[track.codec];
      let bitDepth = pcm?.bitDepth ?? 16;
      let isFloat = pcm?.isFloat ?? false;
      let isLossless = Boolean(pcm) || track.codec === 'flac';
      if (track.codec === 'flac') {
        bitDepth = await detectFlacBitDepth(file, track);
        isFloat = false;
      }
      const wavFormat = isFloat ? '32-bit float' : bitDepth >= 32 ? '32-bit PCM' : bitDepth > 16 ? '24-bit PCM' : '16-bit PCM';
      audio = {
        codec: track.codec,
        sampleRate: track.sampleRate,
        channels: track.numberOfChannels,
        bitrate: stats?.averageBitrate && Number.isFinite(stats.averageBitrate) ? stats.averageBitrate : null,
        bitDepth,
        isFloat,
        isLossless,
        wavFormat,
        count: audioTracks.length,
      };
    }
    return {
      format,
      formatKey,
      formatLabel: spec?.label || format.name,
      mimeType: spec?.mime || format.mimeType,
      extension: spec?.ext || '',
      duration,
      video,
      audio,
      tags,
    };
  } finally {
    input.dispose();
  }
}

export function decodeWavBuffer(arrayBuffer) {
  const bytesView = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  if (bytesView.length < 44 || readAscii(bytesView, 0, 4) !== 'RIFF' || readAscii(bytesView, 8, 4) !== 'WAVE') {
    return null;
  }
  let formatTag = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;

  for (let offset = 12; offset + 8 <= bytesView.length;) {
    const id = readAscii(bytesView, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > bytesView.length && id !== 'data') break;
    if (id === 'fmt ' && size >= 16) {
      formatTag = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
      if (formatTag === 0xfffe && size >= 40) {
        formatTag = view.getUint16(body + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, bytesView.length - body);
    }
    offset = body + size + (size % 2);
  }

  if (dataOffset < 0 || !channels || !sampleRate || !bitsPerSample) return null;
  if (formatTag !== 1 && formatTag !== 3) return null; // PCM int or IEEE float only

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = bytesPerSample * channels;
  if (!blockAlign) return null;
  const frames = Math.floor(dataLength / blockAlign);
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  const isFloat = formatTag === 3;

  for (let i = 0; i < frames; i++) {
    const frameBase = dataOffset + i * blockAlign;
    for (let ch = 0; ch < channels; ch++) {
      const pos = frameBase + ch * bytesPerSample;
      let sample = 0;
      if (isFloat && bitsPerSample === 32) {
        sample = view.getFloat32(pos, true);
      } else if (isFloat && bitsPerSample === 64) {
        sample = view.getFloat64(pos, true);
      } else if (bitsPerSample === 8) {
        sample = (bytesView[pos] - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        let val = bytesView[pos] | (bytesView[pos + 1] << 8) | (bytesView[pos + 2] << 16);
        if (val & 0x800000) val |= ~0xffffff;
        sample = val / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(pos, true) / 2147483648;
      }
      out[ch][i] = sample;
    }
  }

  const wavFormat = isFloat ? '32-bit float' : bitsPerSample >= 32 ? '32-bit PCM' : bitsPerSample > 16 ? '24-bit PCM' : '16-bit PCM';
  return {
    rate: sampleRate,
    channels: out,
    source: {
      formatKey: 'wav',
      formatLabel: 'WAV',
      codec: WAV_CODEC_BY_DEPTH[wavFormat] || 'pcm-s16',
      sampleRate,
      channels,
      bitDepth: bitsPerSample,
      isFloat,
      isLossless: true,
      wavFormat,
      bitrate: sampleRate * channels * bitsPerSample,
    },
  };
}

export function encodeWavBuffer({ rate, channels }, format = '16-bit PCM') {
  const isFloat = format === '32-bit float';
  const bits = isFloat || format === '32-bit PCM' ? 32 : format === '24-bit PCM' ? 24 : 16;
  const length = channels[0].length;
  const stride = bits / 8;
  const block = stride * channels.length;
  const out = new Uint8Array(44 + length * block);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode('RIFF'), 0);
  out.set(new TextEncoder().encode('WAVEfmt '), 8);
  out.set(new TextEncoder().encode('data'), 36);
  view.setUint32(4, out.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * block, true);
  view.setUint16(32, block, true);
  view.setUint16(34, bits, true);
  view.setUint32(40, length * block, true);
  const maxNeg = 2 ** (bits - 1);
  const maxPos = maxNeg - 1;
  for (let i = 0, offset = 44; i < length; i++) {
    for (const channel of channels) {
      const sample = channel[i] < -1 ? -1 : channel[i] > 1 ? 1 : channel[i];
      if (isFloat) {
        view.setFloat32(offset, sample, true);
      } else {
        const intVal = Math.round(sample * (sample < 0 ? maxNeg : maxPos));
        if (bits === 16) {
          view.setInt16(offset, intVal, true);
        } else if (bits === 24) {
          out[offset] = intVal & 0xff;
          out[offset + 1] = (intVal >> 8) & 0xff;
          out[offset + 2] = (intVal >> 16) & 0xff;
        } else if (bits === 32) {
          view.setInt32(offset, intVal, true);
        }
      }
      offset += stride;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

export async function resampleAudioHighQuality(audio, targetRate) {
  if (!targetRate || targetRate === audio.rate) return audio;
  const targetLength = Math.max(1, Math.round((audio.channels[0].length * targetRate) / audio.rate));
  const OfflineCtx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (OfflineCtx && targetRate >= 8000 && targetRate <= 192000) {
    try {
      const ctx = new OfflineCtx(audio.channels.length, targetLength, targetRate);
      const buf = ctx.createBuffer(audio.channels.length, audio.channels[0].length, audio.rate);
      audio.channels.forEach((ch, idx) => buf.copyToChannel(ch, idx));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      const rendered = await ctx.startRendering();
      return {
        ...audio,
        rate: targetRate,
        channels: Array.from({ length: rendered.numberOfChannels }, (_, i) => rendered.getChannelData(i)),
      };
    } catch { /* Fall back to linear interpolation below if OfflineAudioContext rejects rate. */ }
  }
  const ratio = audio.channels[0].length / targetLength;
  return {
    ...audio,
    rate: targetRate,
    channels: audio.channels.map(channel =>
      Float32Array.from({ length: targetLength }, (_, i) => {
        const from = Math.floor(i * ratio);
        const prop = i * ratio - from;
        return channel[from] * (1 - prop) + (channel[from + 1] ?? channel[from]) * prop;
      }),
    ),
  };
}

export async function decodeAudioPreservingQuality(file, requestedRate = 0) {
  const rawBytes = await file.arrayBuffer();
  const wav = decodeWavBuffer(rawBytes);
  if (wav) {
    const out = requestedRate && requestedRate !== wav.rate
      ? await resampleAudioHighQuality(wav, requestedRate)
      : wav;
    return out;
  }

  const info = await inspectMedia(file).catch(() => null);
  const sourceRate = info?.audio?.sampleRate || 0;
  const decodeRate = requestedRate || sourceRate || 0;

  const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (AudioCtx) {
    let ctx;
    try {
      ctx = new AudioCtx(decodeRate >= 8000 && decodeRate <= 192000 ? { sampleRate: decodeRate } : undefined);
    } catch {
      ctx = new AudioCtx();
    }
    try {
      const decoded = await ctx.decodeAudioData(rawBytes.slice(0));
      const result = {
        rate: decoded.sampleRate,
        channels: Array.from({ length: decoded.numberOfChannels }, (_, i) => new Float32Array(decoded.getChannelData(i))),
        source: info?.audio
          ? {
              formatKey: info.video ? nativeAudioFormatForCodec(info.audio.codec) : info.formatKey,
              formatLabel: info.formatLabel,
              ...info.audio,
            }
          : {
              formatKey: 'wav',
              formatLabel: 'Audio',
              codec: null,
              sampleRate: decoded.sampleRate,
              channels: decoded.numberOfChannels,
              bitDepth: 16,
              isFloat: false,
              isLossless: false,
              wavFormat: '16-bit PCM',
              bitrate: null,
            },
      };
      if (requestedRate && result.rate !== requestedRate) {
        return resampleAudioHighQuality(result, requestedRate);
      }
      return result;
    } catch {
      // Fall through to Mediabunny AudioSampleSink if Web Audio cannot demux container (e.g., MKV/MOV/FLAC).
    } finally {
      await ctx.close();
    }
  }

  if (info?.audio) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const [track] = await input.getAudioTracks();
      if (track && (await track.canDecode().catch(() => false))) {
        const sink = new AudioSampleSink(track);
        const chunks = Array.from({ length: track.numberOfChannels }, () => []);
        let total = 0;
        let rate = track.sampleRate;
        for await (const sample of sink.samples()) {
          try {
            rate = sample.sampleRate;
            const n = sample.numberOfFrames;
            total += n;
            for (let ch = 0; ch < track.numberOfChannels; ch++) {
              const f = new Float32Array(n);
              sample.copyTo(f, { planeIndex: ch, format: 'f32-planar' });
              chunks[ch].push(f);
            }
          } finally {
            sample.close();
          }
        }
        const merged = chunks.map(list => {
          const buf = new Float32Array(total);
          let off = 0;
          for (const part of list) {
            buf.set(part, off);
            off += part.length;
          }
          return buf;
        });
        const out = {
          rate,
          channels: merged,
          source: {
            formatKey: info.video ? nativeAudioFormatForCodec(info.audio.codec) : info.formatKey,
            formatLabel: info.formatLabel,
            ...info.audio,
          },
        };
        return requestedRate && requestedRate !== rate ? resampleAudioHighQuality(out, requestedRate) : out;
      }
    } finally {
      input.dispose();
    }
  }

  throw new Error('This browser could not decode the audio in ' + file.name + '.');
}

function closestMp3Rate(rate) {
  if (MP3_VALID_RATES.includes(rate)) return rate;
  if (rate > 48000) return 48000;
  return MP3_VALID_RATES.reduce((best, curr) => (Math.abs(curr - rate) < Math.abs(best - rate) ? curr : best));
}

function resolveLossyAudioBitrate(codec, requestedKbps, sourceInfo) {
  if (requestedKbps > 0) {
    if (codec === 'mp3') {
      const snapped = MP3_VALID_BITRATES.reduce((b, c) => (Math.abs(c - requestedKbps) < Math.abs(b - requestedKbps) ? c : b));
      return snapped * 1000;
    }
    if (codec === 'aac') {
      const valid = [96, 128, 160, 192];
      const snapped = valid.reduce((b, c) => (Math.abs(c - requestedKbps) < Math.abs(b - requestedKbps) ? c : b));
      return snapped * 1000;
    }
    return Math.max(24, Math.min(510, requestedKbps)) * 1000;
  }
  const srcKbps = sourceInfo?.bitrate ? Math.ceil(sourceInfo.bitrate / 1000) : 0;
  if (codec === 'mp3') {
    if (sourceInfo?.codec === 'mp3' && srcKbps > 0) {
      const atLeast = MP3_VALID_BITRATES.find(r => r >= srcKbps) ?? 320;
      return atLeast * 1000;
    }
    return 320000;
  }
  if (codec === 'aac') return 192000;
  if (codec === 'opus') return Math.max(256000, Math.min(510000, srcKbps * 1000 || 256000));
  return 256000;
}

export async function availableAudioFormatSummary() {
  ensureMediaEncoders();
  const list = ['WAV (lossless)', 'FLAC (lossless)', 'MP3'];
  if (await canEncodeAudio('opus')) list.push('OGG (Opus)', 'WebM Audio');
  if (await canEncodeAudio('aac')) list.push('M4A (AAC)', 'AAC (ADTS)');
  return list;
}

export function videoContainerKey(label) {
  const map = {
    'Keep original': 'original',
    Auto: 'original',
    MP4: 'mp4',
    'MP4 (.mp4)': 'mp4',
    MOV: 'mov',
    'MOV (.mov)': 'mov',
    WebM: 'webm',
    'WebM (.webm)': 'webm',
    MKV: 'mkv',
    'MKV (.mkv)': 'mkv',
    'MPEG-TS': 'ts',
    'MPEG-TS (.ts)': 'ts',
  };
  return map[label] || 'original';
}

export function audioFormatKey(label) {
  const map = {
    'Keep original': 'original',
    'Keep original (lossless)': 'original',
    WAV: 'wav',
    'WAV (lossless)': 'wav',
    'WAV (.wav, lossless)': 'wav',
    FLAC: 'flac',
    'FLAC (lossless)': 'flac',
    'FLAC (.flac, lossless)': 'flac',
    MP3: 'mp3',
    'MP3 (.mp3)': 'mp3',
    'M4A (AAC)': 'm4a',
    'M4A / AAC (.m4a)': 'm4a',
    'OGG (Opus)': 'ogg',
    'OGG / Opus (.ogg)': 'ogg',
    'AAC (ADTS)': 'aac',
    'AAC / ADTS (.aac)': 'aac',
    'WebM (Opus)': 'webm-audio',
    'WebM / Opus (.webm)': 'webm-audio',
    'MKA (Matroska)': 'mka',
    'MKA / Matroska (.mka)': 'mka',
  };
  return map[label] || 'original';
}

export async function encodeProcessedAudio(audio, {
  formatKey = 'wav',
  bitDepth = 'Match source',
  bitrateKbps = 0,
  tags = null,
  signal,
} = {}) {
  ensureMediaEncoders();
  signal?.throwIfAborted();
  const source = audio.source || {};
  const targetKey = formatKey === 'original' ? (source.formatKey || 'wav') : formatKey;
  const spec = AUDIO_FORMAT_SPECS[targetKey];
  if (!spec) {
    const avail = (await availableAudioFormatSummary()).join(', ');
    throw new Error(`Cannot write audio in format "${targetKey}". Choose an explicit output format (${avail}).`);
  }

  let working = audio;
  let rateNote = '';
  const resolvedDepth = bitDepth === 'Match source' ? (source.wavFormat || '16-bit PCM') : bitDepth;

  if (targetKey === 'wav') {
    const blob = encodeWavBuffer(working, resolvedDepth);
    const dur = working.channels[0].length / working.rate;
    return {
      ext: spec.ext,
      blob,
      text: `${dur.toFixed(2)} s · WAV (${resolvedDepth}) · ${working.rate.toLocaleString()} Hz · ${working.channels.length} ch · ${bytes(blob.size)}`,
    };
  }

  let codec;
  let sampleFormat = 'f32-planar';
  if (targetKey === 'flac') {
    codec = 'flac';
    sampleFormat = resolvedDepth === '16-bit PCM' ? 's16-planar' : 's32-planar';
  } else if (targetKey === 'mp3') {
    codec = 'mp3';
    if (working.channels.length > 2) {
      throw new Error('MP3 supports up to 2 channels (mono or stereo). Choose Stereo/Mono channels or use WAV/FLAC/OGG.');
    }
    const mp3Rate = closestMp3Rate(working.rate);
    if (mp3Rate !== working.rate) {
      working = await resampleAudioHighQuality(working, mp3Rate);
      rateNote = ` (resampled to ${mp3Rate.toLocaleString()} Hz for MP3)`;
    }
  } else if (targetKey === 'm4a' || targetKey === 'aac') {
    codec = 'aac';
  } else if (targetKey === 'ogg' || targetKey === 'webm-audio') {
    codec = 'opus';
  } else if (targetKey === 'mka') {
    if (source.codec && ['flac', 'mp3', 'opus', 'aac'].includes(source.codec) && (await canEncodeAudio(source.codec))) {
      codec = source.codec;
    } else if (await canEncodeAudio('flac')) {
      codec = 'flac';
      sampleFormat = resolvedDepth === '16-bit PCM' ? 's16-planar' : 's32-planar';
    } else {
      codec = 'opus';
    }
  }

  const canEnc = PCM_AUDIO_CODECS.includes(codec) || (await canEncodeAudio(codec, {
    numberOfChannels: working.channels.length,
    sampleRate: working.rate,
  }));
  if (!canEnc) {
    const avail = (await availableAudioFormatSummary()).join(', ');
    throw new Error(
      `This browser cannot encode ${codec.toUpperCase()} for ${spec.label}. No format change was made automatically — select an explicit output format (${avail}).`,
    );
  }

  const target = new BufferTarget();
  const format = spec.create();
  const output = new Output({ format, target });
  if (tags && Object.keys(tags).length) {
    try { output.setMetadataTags(tags); } catch { /* Ignore unsupported tag keys. */ }
  }
  const encodingConfig = codec === 'flac'
    ? { codec: 'flac' }
    : { codec, quality: new Quality({ bitrate: resolveLossyAudioBitrate(codec, bitrateKbps, source) }) };
  const audioSource = new AudioSampleSource(encodingConfig);
  output.addAudioTrack(audioSource);
  await output.start();

  const totalFrames = working.channels[0].length;
  const chCount = working.channels.length;
  const chunkFrames = 4096;
  for (let start = 0; start < totalFrames; start += chunkFrames) {
    signal?.throwIfAborted();
    const len = Math.min(chunkFrames, totalFrames - start);
    let data;
    if (sampleFormat === 's16-planar') {
      const s16 = new Int16Array(len * chCount);
      for (let ch = 0; ch < chCount; ch++) {
        const src = working.channels[ch];
        const base = ch * len;
        for (let i = 0; i < len; i++) {
          const v = src[start + i] < -1 ? -1 : src[start + i] > 1 ? 1 : src[start + i];
          s16[base + i] = Math.round(v * (v < 0 ? 32768 : 32767));
        }
      }
      data = s16;
    } else if (sampleFormat === 's32-planar') {
      const s32 = new Int32Array(len * chCount);
      for (let ch = 0; ch < chCount; ch++) {
        const src = working.channels[ch];
        const base = ch * len;
        for (let i = 0; i < len; i++) {
          const v = src[start + i] < -1 ? -1 : src[start + i] > 1 ? 1 : src[start + i];
          s32[base + i] = Math.round(v * (v < 0 ? 8388608 : 8388607)) << 8;
        }
      }
      data = s32;
    } else {
      const f32 = new Float32Array(len * chCount);
      for (let ch = 0; ch < chCount; ch++) {
        f32.set(working.channels[ch].subarray(start, start + len), ch * len);
      }
      data = f32;
    }
    const sample = new AudioSample({
      data,
      format: sampleFormat,
      numberOfChannels: chCount,
      sampleRate: working.rate,
      timestamp: start / working.rate,
    });
    try {
      await audioSource.add(sample);
    } finally {
      sample.close();
    }
  }
  audioSource.close();
  await output.finalize();
  signal?.throwIfAborted();

  const blob = new Blob([target.buffer], { type: spec.mime });
  const dur = totalFrames / working.rate;
  const bitrateLabel = encodingConfig.quality
    ? ` · ${Math.round(resolveLossyAudioBitrate(codec, bitrateKbps, source) / 1000)} kbps`
    : codec === 'flac'
      ? ` (${sampleFormat === 's16-planar' ? '16-bit' : '24-bit'} lossless)`
      : '';
  return {
    ext: spec.ext,
    blob,
    text: `${dur.toFixed(2)} s · ${spec.label}${bitrateLabel} · ${working.rate.toLocaleString()} Hz${rateNote} · ${chCount} ch · ${bytes(blob.size)}`,
  };
}

export function resolveVideoQuality(preset, sourceInfo, customBitrateKbps = 0) {
  if (customBitrateKbps > 0) return new Quality({ bitrate: Math.round(customBitrateKbps * 1000) });
  if (preset === 'Low') return QUALITY_LOW;
  if (preset === 'Medium') return QUALITY_MEDIUM;
  if (preset === 'High') return QUALITY_HIGH;
  // Default: 'Match source / Very high'
  const srcBitrate = sourceInfo?.video?.bitrate || 0;
  if (srcBitrate > 16_000_000) {
    return new Quality({ bitrate: Math.round(srcBitrate * 1.1) });
  }
  return QUALITY_VERY_HIGH;
}

function parseVideoCodecChoice(choice) {
  const map = {
    'H.264 / AVC': 'avc',
    'H.265 / HEVC': 'hevc',
    VP9: 'vp9',
    VP8: 'vp8',
    AV1: 'av1',
  };
  return map[choice] || null;
}

function parseAudioCodecChoice(choice) {
  const map = {
    AAC: 'aac',
    Opus: 'opus',
    MP3: 'mp3',
    'FLAC (lossless)': 'flac',
    'WAV / PCM (lossless)': 'pcm-s16',
  };
  return map[choice] || null;
}

async function pickEncodableVideoCodec(container, preferredCodec, sourceCodec) {
  const supported = container.getSupportedVideoCodecs();
  if (preferredCodec) {
    if (!supported.includes(preferredCodec)) {
      throw new Error(`${container._name || 'Selected container'} does not support the ${preferredCodec.toUpperCase()} video codec.`);
    }
    if (!(await canEncodeVideo(preferredCodec))) {
      throw new Error(`This browser cannot encode ${preferredCodec.toUpperCase()} video. Choose another video codec or use lossless stream copy.`);
    }
    return preferredCodec;
  }
  const order = sourceCodec && supported.includes(sourceCodec)
    ? [sourceCodec, ...supported.filter(c => c !== sourceCodec)]
    : supported;
  for (const codec of order) {
    if (await canEncodeVideo(codec)) return codec;
  }
  throw new Error(`This browser cannot encode any video codec supported by ${container._name || 'this container'}.`);
}

async function pickEncodableAudioCodec(container, preferredCodec, sourceCodec) {
  const supported = container.getSupportedAudioCodecs();
  if (preferredCodec) {
    if (!supported.includes(preferredCodec)) {
      throw new Error(`${container._name || 'Selected container'} does not support the ${preferredCodec.toUpperCase()} audio codec.`);
    }
    if (!PCM_AUDIO_CODECS.includes(preferredCodec) && !(await canEncodeAudio(preferredCodec))) {
      throw new Error(`This browser cannot encode ${preferredCodec.toUpperCase()} audio. Choose Opus, MP3, FLAC, PCM, or copy original audio.`);
    }
    return preferredCodec;
  }
  const order = [
    ...(sourceCodec && supported.includes(sourceCodec) ? [sourceCodec] : []),
    ...['aac', 'opus', 'mp3', 'flac', 'pcm-s16'].filter(c => supported.includes(c)),
    ...supported,
  ];
  const seen = new Set();
  for (const codec of order) {
    if (seen.has(codec)) continue;
    seen.add(codec);
    if (PCM_AUDIO_CODECS.includes(codec) || (await canEncodeAudio(codec))) return codec;
  }
  throw new Error(`This browser cannot encode any audio codec supported by ${container._name || 'this container'}.`);
}

function resolveResolutionTarget(resolution, srcW, srcH, maxW, maxH) {
  const presets = {
    '4K (2160p)': 2160,
    '1440p': 1440,
    '1080p': 1080,
    '720p': 720,
    '480p': 480,
    '360p': 360,
  };
  let targetW = maxW > 0 ? maxW : 0;
  let targetH = maxH > 0 ? maxH : 0;
  if (presets[resolution]) {
    targetH = Math.min(srcH, presets[resolution]);
    targetW = 0;
  }
  if (!targetW && !targetH) return null;
  const scaleW = targetW > 0 ? targetW / srcW : Infinity;
  const scaleH = targetH > 0 ? targetH / srcH : Infinity;
  const scale = Math.min(1, scaleW, scaleH);
  if (scale >= 0.999) return null;
  const width = Math.max(2, Math.floor((srcW * scale) / 2) * 2);
  const height = Math.max(2, Math.floor((srcH * scale) / 2) * 2);
  return { width, height };
}

export async function convertOrEditVideo(file, {
  containerKey = 'original',
  videoCodec = 'Auto (copy if compatible)',
  audioCodec = 'Auto (copy if compatible)',
  quality = 'Match source / Very high',
  videoBitrateKbps = 0,
  audioBitrateKbps = 0,
  resolution = 'Keep original',
  maxWidth = 0,
  maxHeight = 0,
  fps = 0,
  trim = null,
  crop = null,
  rotate = 0,
  flip = false,
  allowTransformationMetadata = true,
  processVideoFrame = null,
  processedWidth = 0,
  processedHeight = 0,
  keepAudio = true,
  keepMetadata = true,
  forceCopy = false,
  suffix = 'converted',
} = {}, { signal } = {}) {
  ensureMediaEncoders();
  signal?.throwIfAborted();
  const info = await inspectMedia(file);
  if (!info || !info.video) {
    throw new Error('Choose a readable MP4, MOV, WebM, MKV or MPEG-TS video file.');
  }

  const targetKey = containerKey === 'original' ? info.formatKey : containerKey;
  const spec = VIDEO_FORMAT_SPECS[targetKey];
  if (!spec) {
    throw new Error(`Unsupported output video container "${targetKey}". Choose MP4, MOV, WebM, MKV or MPEG-TS.`);
  }

  const container = spec.create();
  const supportedVideo = container.getSupportedVideoCodecs();
  const supportedAudio = container.getSupportedAudioCodecs();

  const strictVideoCopy = forceCopy || videoCodec === 'Copy original (lossless remux)';
  const strictAudioCopy = forceCopy || audioCodec === 'Copy original (lossless)';
  const discardAudio = !keepAudio || audioCodec === 'Remove audio';

  const explicitVideoCodec = parseVideoCodecChoice(videoCodec);
  const explicitAudioCodec = parseAudioCodecChoice(audioCodec);

  const srcDisplayW = info.video.displayWidth || info.video.width;
  const srcDisplayH = info.video.displayHeight || info.video.height;
  const resize = resolveResolutionTarget(resolution, srcDisplayW, srcDisplayH, maxWidth, maxHeight);

  const normalizedRotate = ((rotate % 360) + 360) % 360;
  const isCardinalRotate = [0, 90, 180, 270].includes(normalizedRotate);
  const needsTransformBake = Boolean(
    crop ||
    resize ||
    processVideoFrame ||
    (fps > 0 && info.video.fps && Math.abs(fps - info.video.fps) > 0.25) ||
    (!isCardinalRotate && normalizedRotate !== 0) ||
    ((normalizedRotate !== 0 || flip) && !container.supportsVideoTransformationMetadata),
  );

  const videoCanCopy = Boolean(
    !explicitVideoCodec &&
    !needsTransformBake &&
    videoBitrateKbps === 0 &&
    quality === 'Match source / Very high' &&
    (!trim || forceCopy) &&
    supportedVideo.includes(info.video.codec),
  );

  if (strictVideoCopy && !supportedVideo.includes(info.video.codec)) {
    throw new Error(
      `${spec.label} cannot store ${info.video.codec.toUpperCase()} video without re-encoding. Choose a compatible container (such as MKV or MOV) or set Video codec to Auto / a specific codec.`,
    );
  }
  if (strictVideoCopy && needsTransformBake) {
    throw new Error('The requested video edits require re-encoding and cannot be performed with lossless stream copy.');
  }

  const audioCanCopy = Boolean(
    !discardAudio &&
    info.audio &&
    !explicitAudioCodec &&
    audioBitrateKbps === 0 &&
    (!trim || forceCopy) &&
    supportedAudio.includes(info.audio.codec),
  );

  if (strictAudioCopy && !discardAudio && info.audio && !supportedAudio.includes(info.audio.codec)) {
    throw new Error(
      `${spec.label} cannot store ${info.audio.codec.toUpperCase()} audio without re-encoding. Choose a compatible container or allow audio conversion.`,
    );
  }

  const videoOptions = {};
  let videoWillTranscode = !videoCanCopy;
  if (videoWillTranscode) {
    const targetVCodec = await pickEncodableVideoCodec(container, explicitVideoCodec, info.video.codec);
    videoOptions.codec = targetVCodec;
    videoOptions.quality = resolveVideoQuality(quality, info, videoBitrateKbps);
    if (explicitVideoCodec || videoBitrateKbps > 0 || quality !== 'Match source / Very high') {
      videoOptions.forceTranscode = true;
    }
    if (fps > 0) videoOptions.frameRate = fps;
    if (crop) videoOptions.crop = crop;
    if (resize) {
      videoOptions.width = resize.width;
      videoOptions.height = resize.height;
      videoOptions.fit = 'contain';
    }
    if (isCardinalRotate && normalizedRotate !== 0) videoOptions.rotate = normalizedRotate;
    if (flip) videoOptions.flip = true;
    videoOptions.allowTransformationMetadata = allowTransformationMetadata;
    if (processVideoFrame) {
      videoOptions.process = processVideoFrame;
      if (processedWidth > 0) videoOptions.processedWidth = processedWidth;
      if (processedHeight > 0) videoOptions.processedHeight = processedHeight;
    }
  } else {
    if (isCardinalRotate && normalizedRotate !== 0) videoOptions.rotate = normalizedRotate;
    if (flip) videoOptions.flip = true;
    videoOptions.allowTransformationMetadata = allowTransformationMetadata;
  }

  const audioOptions = discardAudio ? { discard: true } : {};
  let audioWillTranscode = false;
  if (!discardAudio && info.audio && !audioCanCopy) {
    audioWillTranscode = true;
    const targetACodec = await pickEncodableAudioCodec(container, explicitAudioCodec, info.audio.codec);
    audioOptions.codec = targetACodec;
    if (!PCM_AUDIO_CODECS.includes(targetACodec) && targetACodec !== 'flac') {
      audioOptions.quality = new Quality({
        bitrate: resolveLossyAudioBitrate(targetACodec, audioBitrateKbps, info.audio),
      });
    }
    if (explicitAudioCodec || audioBitrateKbps > 0) {
      audioOptions.forceTranscode = true;
    }
  }

  const copyConfig = strictVideoCopy && (discardAudio || strictAudioCopy || audioCanCopy)
    ? { mode: 'forced', shiftTolerance: Infinity, boundaryPolicy: 'expand', boundaryTolerance: Infinity }
    : { mode: 'preferred', shiftTolerance: Infinity, boundaryPolicy: 'expand', boundaryTolerance: Infinity };

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const target = new BufferTarget();
    const output = new Output({ format: container, target });
    const conversion = await Conversion.init({
      input,
      output,
      video: videoOptions,
      audio: audioOptions,
      ...(trim ? { trim } : {}),
      copy: copyConfig,
      ...(!keepMetadata ? { tags: {} } : {}),
      showWarnings: false,
    });
    if (!conversion.isValid || conversion.discardedTracks.some(d => d.track.type === 'video')) {
      const reasons = conversion.discardedTracks.map(d => `${d.track.type}: ${d.reason}`).join(', ');
      throw new Error(`Could not process video (${reasons || 'incompatible track or codec'}).`);
    }
    const cancel = () => { void conversion.cancel(); };
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    signal?.throwIfAborted();

    const blob = new Blob([target.buffer], { type: spec.mime });
    const outInfo = await inspectMedia(new File([blob], 'out' + spec.ext, { type: spec.mime })).catch(() => null);
    const vMode = videoWillTranscode ? `re-encoded (${outInfo?.video?.codec || videoOptions.codec})` : 'stream-copied (lossless)';
    const aMode = discardAudio
      ? 'removed'
      : !info.audio
        ? 'none'
        : audioWillTranscode
          ? `re-encoded (${outInfo?.audio?.codec || audioOptions.codec})`
          : 'stream-copied (lossless)';
    const outW = outInfo?.video?.displayWidth || resize?.width || srcDisplayW;
    const outH = outInfo?.video?.displayHeight || resize?.height || srcDisplayH;
    const report = [
      `Container: ${info.formatLabel} → ${spec.label}`,
      `Size: ${bytes(file.size)} → ${bytes(blob.size)}`,
      `Video: ${info.video.codec} (${srcDisplayW}×${srcDisplayH}) → ${outW}×${outH} · ${vMode}`,
      `Audio: ${info.audio ? `${info.audio.codec} (${info.audio.sampleRate.toLocaleString()} Hz, ${info.audio.channels} ch)` : 'none'} → ${aMode}`,
      ...(outInfo?.duration ? [`Duration: ${outInfo.duration.toFixed(2)} s`] : []),
    ].join('\n');

    return [{ name: `${stem(file.name)}-${suffix}${spec.ext}`, blob, preview: true, text: report }];
  } finally {
    input.dispose();
  }
}

export async function convertAudioFile(file, {
  formatKey = 'wav',
  quality = 'Match source / Maximum',
  bitDepth = 'Match source',
  sampleRate = 'Keep original',
  channels = 'Keep original',
  mode = 'Auto (copy lossless if compatible)',
  trim = null,
  keepMetadata = true,
  suffix = 'converted',
} = {}, { signal } = {}) {
  ensureMediaEncoders();
  signal?.throwIfAborted();
  const info = await inspectMedia(file);
  if (!info || !info.audio) {
    throw new Error('Choose a readable audio or video file containing an audio track.');
  }

  let targetKey = formatKey;
  if (targetKey === 'original') {
    targetKey = info.video ? nativeAudioFormatForCodec(info.audio.codec) : info.formatKey;
  }
  const spec = AUDIO_FORMAT_SPECS[targetKey];
  if (!spec) {
    const avail = (await availableAudioFormatSummary()).join(', ');
    throw new Error(`Unsupported output audio format "${targetKey}". Choose one of: ${avail}.`);
  }

  const reqRate = sampleRate === 'Keep original' ? 0 : Number(sampleRate);
  const reqChannels = channels === 'Stereo (2 ch)' ? 2 : channels === 'Mono (1 ch)' ? 1 : 0;
  const reqKbps = quality === 'Match source / Maximum' ? 0 : Number(String(quality).replace(/\D+/g, '')) || 0;
  const resolvedDepth = bitDepth === 'Match source' ? info.audio.wavFormat : bitDepth;

  const container = spec.create();
  const supported = container.getSupportedAudioCodecs();

  const rateChanged = reqRate > 0 && reqRate !== info.audio.sampleRate;
  const channelsChanged = reqChannels > 0 && reqChannels !== info.audio.channels;
  const wavDepthChanged = targetKey === 'wav' && WAV_CODEC_BY_DEPTH[resolvedDepth] !== info.audio.codec;
  const flacDepthChanged = targetKey === 'flac' && bitDepth !== 'Match source' &&
    ((bitDepth === '16-bit PCM' && info.audio.bitDepth !== 16) || (bitDepth !== '16-bit PCM' && info.audio.bitDepth !== 24));
  const bitrateExplicit = !spec.lossless && reqKbps > 0;
  const forceTranscode = mode === 'Force re-encode';
  const forceCopy = mode === 'Copy original only (no re-encode)';

  const canCopy = Boolean(
    !forceTranscode &&
    !rateChanged &&
    !channelsChanged &&
    !wavDepthChanged &&
    !flacDepthChanged &&
    !bitrateExplicit &&
    supported.includes(info.audio.codec),
  );

  if (forceCopy && !canCopy) {
    throw new Error(
      `Cannot copy ${info.audio.codec.toUpperCase()} losslessly into ${spec.label} with the current settings. Switch mode to Auto or choose a compatible format.`,
    );
  }

  // Fast lossless stream-copy path (works in ALL browsers AND Node, zero re-encoding!)
  if (canCopy) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const target = new BufferTarget();
      const output = new Output({ format: container, target });
      const conversion = await Conversion.init({
        input,
        output,
        video: { discard: true },
        audio: {},
        ...(trim ? { trim } : {}),
        copy: { mode: 'forced', shiftTolerance: Infinity, boundaryPolicy: 'expand', boundaryTolerance: Infinity },
        ...(!keepMetadata ? { tags: {} } : {}),
        showWarnings: false,
      });
      if (conversion.isValid && !conversion.discardedTracks.some(d => d.track.type === 'audio')) {
        const cancel = () => { void conversion.cancel(); };
        signal?.throwIfAborted();
        signal?.addEventListener('abort', cancel, { once: true });
        try {
          await conversion.execute();
        } finally {
          signal?.removeEventListener('abort', cancel);
        }
        signal?.throwIfAborted();
        const blob = new Blob([target.buffer], { type: spec.mime });
        const report = [
          `Format: ${info.formatLabel} → ${spec.label} (stream-copied, lossless)`,
          `Codec: ${info.audio.codec} (no re-encoding)`,
          `Audio: ${info.audio.sampleRate.toLocaleString()} Hz · ${info.audio.channels} ch`,
          `Size: ${bytes(file.size)} → ${bytes(blob.size)}`,
        ].join('\n');
        return [{ name: `${stem(file.name)}-${suffix}${spec.ext}`, blob, preview: true, text: report }];
      }
      if (forceCopy) {
        throw new Error(`Could not stream-copy ${info.audio.codec.toUpperCase()} into ${spec.label} without re-encoding.`);
      }
    } finally {
      input.dispose();
    }
  }

  // Transcode path: decode preserving exact source rate/depth, apply trim/channel/rate changes, then encode cleanly.
  let decoded = await decodeAudioPreservingQuality(file, 0);
  if (trim) {
    const total = decoded.channels[0].length;
    const startIdx = Math.max(0, Math.min(total, Math.round((trim.start || 0) * decoded.rate)));
    const endIdx = Math.max(startIdx, Math.min(total, trim.end ? Math.round(trim.end * decoded.rate) : total));
    if (endIdx <= startIdx) throw new Error('The end time should be later than the start time.');
    decoded = { ...decoded, channels: decoded.channels.map(ch => ch.slice(startIdx, endIdx)) };
  }
  if (reqChannels === 1 && decoded.channels.length > 1) {
    const len = decoded.channels[0].length;
    const mono = new Float32Array(len);
    const n = decoded.channels.length;
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (let c = 0; c < n; c++) sum += decoded.channels[c][i];
      mono[i] = sum / n;
    }
    decoded = { ...decoded, channels: [mono] };
  } else if (reqChannels === 2 && decoded.channels.length !== 2) {
    if (decoded.channels.length === 1) {
      decoded = { ...decoded, channels: [decoded.channels[0], decoded.channels[0].slice()] };
    } else {
      decoded = { ...decoded, channels: decoded.channels.slice(0, 2) };
    }
  }
  if (reqRate > 0 && reqRate !== decoded.rate) {
    decoded = await resampleAudioHighQuality(decoded, reqRate);
  }

  const encoded = await encodeProcessedAudio(decoded, {
    formatKey: targetKey,
    bitDepth,
    bitrateKbps: reqKbps,
    tags: keepMetadata ? info.tags : null,
    signal,
  });
  const report = [
    `Format: ${info.formatLabel} → ${spec.label} (re-encoded)`,
    encoded.text,
    `Size: ${bytes(file.size)} → ${bytes(encoded.blob.size)}`,
  ].join('\n');
  return [{ name: `${stem(file.name)}-${suffix}${encoded.ext}`, blob: encoded.blob, preview: true, text: report }];
}

export async function replaceVideoAudio(videoFile, audioFile, {
  containerKey = 'original',
  loopAudio = false,
  signal,
} = {}) {
  ensureMediaEncoders();
  signal?.throwIfAborted();
  const [vInfo, aInfo] = await Promise.all([inspectMedia(videoFile), inspectMedia(audioFile)]);
  if (!vInfo || !vInfo.video) throw new Error('Choose a readable MP4, MOV, WebM, MKV or MPEG-TS video.');
  const targetKey = containerKey === 'original' ? vInfo.formatKey : containerKey;
  const spec = VIDEO_FORMAT_SPECS[targetKey];
  if (!spec) throw new Error('Unsupported target video container.');

  const container = spec.create();
  if (!container.getSupportedVideoCodecs().includes(vInfo.video.codec)) {
    throw new Error(
      `${spec.label} cannot hold ${vInfo.video.codec.toUpperCase()} video without re-encoding. Keep the original container or choose MKV/MOV.`,
    );
  }

  const target = new BufferTarget();
  const output = new Output({ format: container, target });

  const vInput = new Input({ source: new BlobSource(videoFile), formats: ALL_FORMATS });
  let aInput = null;
  try {
    const [vTrack] = await vInput.getVideoTracks();
    const vDecoderConfig = await vTrack.getDecoderConfig();
    const vDuration = await vTrack.computeDuration();
    const vSource = new EncodedVideoPacketSource(vTrack.codec);
    output.addVideoTrack(vSource, {
      rotation: vTrack.rotation,
      languageCode: vTrack.languageCode,
    });

    const canCopyAudio = Boolean(
      !loopAudio &&
      aInfo?.audio &&
      container.getSupportedAudioCodecs().includes(aInfo.audio.codec) &&
      (aInfo.duration || 0) <= vDuration + 0.25,
    );

    let aCopySource = null;
    let aSampleSource = null;
    let decodedAudio = null;
    let audioCodecUsed = aInfo?.audio?.codec || '';

    if (canCopyAudio) {
      aInput = new Input({ source: new BlobSource(audioFile), formats: ALL_FORMATS });
      const [aTrack] = await aInput.getAudioTracks();
      aCopySource = new EncodedAudioPacketSource(aTrack.codec);
      output.addAudioTrack(aCopySource, { languageCode: aTrack.languageCode });
    } else {
      decodedAudio = await decodeAudioPreservingQuality(audioFile);
      audioCodecUsed = await pickEncodableAudioCodec(container, null, decodedAudio.source?.codec);
      const aEncConfig = PCM_AUDIO_CODECS.includes(audioCodecUsed) || audioCodecUsed === 'flac'
        ? { codec: audioCodecUsed }
        : { codec: audioCodecUsed, quality: new Quality({ bitrate: resolveLossyAudioBitrate(audioCodecUsed, 0, decodedAudio.source) }) };
      aSampleSource = new AudioSampleSource(aEncConfig);
      output.addAudioTrack(aSampleSource);
    }

    await output.start();

    // Copy all video packets bit-for-bit without re-encoding!
    const vSink = new EncodedPacketSink(vTrack);
    let sentVConfig = false;
    for await (const packet of vSink.packets()) {
      signal?.throwIfAborted();
      await vSource.add(packet, sentVConfig ? undefined : { decoderConfig: vDecoderConfig });
      sentVConfig = true;
    }
    vSource.close();

    if (canCopyAudio && aInput) {
      const [aTrack] = await aInput.getAudioTracks();
      const aDecoderConfig = await aTrack.getDecoderConfig();
      const aSink = new EncodedPacketSink(aTrack);
      let sentAConfig = false;
      for await (const packet of aSink.packets()) {
        signal?.throwIfAborted();
        if (packet.timestamp > vDuration) break;
        await aCopySource.add(packet, sentAConfig ? undefined : { decoderConfig: aDecoderConfig });
        sentAConfig = true;
      }
      aCopySource.close();
    } else if (decodedAudio && aSampleSource) {
      const rate = decodedAudio.rate;
      const chCount = decodedAudio.channels.length;
      const srcLen = decodedAudio.channels[0].length;
      const targetFrames = Math.max(1, Math.min(
        loopAudio ? Math.ceil(vDuration * rate) : Math.min(srcLen, Math.ceil(vDuration * rate)),
        Math.ceil(vDuration * rate),
      ));
      const chunkFrames = 4096;
      for (let pos = 0; pos < targetFrames; pos += chunkFrames) {
        signal?.throwIfAborted();
        const len = Math.min(chunkFrames, targetFrames - pos);
        const f32 = new Float32Array(len * chCount);
        for (let ch = 0; ch < chCount; ch++) {
          const src = decodedAudio.channels[ch];
          const base = ch * len;
          for (let i = 0; i < len; i++) f32[base + i] = src[(pos + i) % srcLen];
        }
        const sample = new AudioSample({
          data: f32,
          format: 'f32-planar',
          numberOfChannels: chCount,
          sampleRate: rate,
          timestamp: pos / rate,
        });
        try {
          await aSampleSource.add(sample);
        } finally {
          sample.close();
        }
      }
      aSampleSource.close();
    }

    await output.finalize();
    signal?.throwIfAborted();

    const blob = new Blob([target.buffer], { type: spec.mime });
    const report = [
      `Container: ${vInfo.formatLabel} → ${spec.label}`,
      `Video: ${vInfo.video.codec} (${vInfo.video.displayWidth}×${vInfo.video.displayHeight}) · stream-copied (lossless, no re-encoding)`,
      `Audio: ${audioCodecUsed} · ${canCopyAudio ? 'stream-copied (lossless)' : 're-encoded at high quality'}`,
      `Size: ${bytes(videoFile.size)} → ${bytes(blob.size)}`,
    ].join('\n');
    return [{ name: `${stem(videoFile.name)}-new-audio${spec.ext}`, blob, preview: true, text: report }];
  } finally {
    vInput.dispose();
    aInput?.dispose();
  }
}

function sameUint8(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const va = new Uint8Array(a.buffer ?? a, a.byteOffset ?? 0, a.byteLength ?? a.length);
  const vb = new Uint8Array(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength ?? b.length);
  if (va.length !== vb.length) return false;
  for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) return false;
  return true;
}

export async function joinVideos(files, {
  containerKey = 'original',
  maxWidth = 0,
  maxHeight = 0,
  fps = 0,
  quality = 'Match source / Very high',
  videoBitrateKbps = 0,
  keepAudio = true,
  signal,
} = {}) {
  ensureMediaEncoders();
  signal?.throwIfAborted();
  if (files.length < 2) throw new Error('Choose at least two video clips.');
  if (files.length > 10) throw new Error('Join up to 10 clips at once.');

  const infos = await Promise.all(files.map(f => inspectMedia(f)));
  if (infos.some(info => !info?.video)) {
    throw new Error('Every clip must be a readable MP4, MOV, WebM, MKV or MPEG-TS video.');
  }
  const first = infos[0];
  const targetKey = containerKey === 'original' ? first.formatKey : containerKey;
  const spec = VIDEO_FORMAT_SPECS[targetKey];
  if (!spec) throw new Error('Unsupported output video container.');
  const container = spec.create();

  const wantsCustomEncode = maxWidth > 0 || maxHeight > 0 || fps > 0 || videoBitrateKbps > 0 || quality !== 'Match source / Very high';
  const inputs = files.map(f => new Input({ source: new BlobSource(f), formats: ALL_FORMATS }));

  try {
    const vTracks = await Promise.all(inputs.map(inp => inp.getVideoTracks().then(t => t[0])));
    const aTracks = await Promise.all(inputs.map(inp => inp.getAudioTracks().then(t => t[0] || null)));
    const vConfigs = await Promise.all(vTracks.map(t => t.getDecoderConfig()));
    const aConfigs = await Promise.all(aTracks.map(t => (t ? t.getDecoderConfig() : null)));
    const vDurations = await Promise.all(vTracks.map(t => t.computeDuration()));

    const allAudioPresent = keepAudio && aTracks.every(Boolean);
    const noAudioAtAll = !keepAudio || aTracks.every(t => !t);

    const canStreamCopyAll = Boolean(
      !wantsCustomEncode &&
      container.getSupportedVideoCodecs().includes(vTracks[0].codec) &&
      vTracks.every((t, i) =>
        t.codec === vTracks[0].codec &&
        t.codedWidth === vTracks[0].codedWidth &&
        t.codedHeight === vTracks[0].codedHeight &&
        t.rotation === vTracks[0].rotation &&
        sameUint8(vConfigs[i]?.description, vConfigs[0]?.description),
      ) &&
      (noAudioAtAll || (
        allAudioPresent &&
        container.getSupportedAudioCodecs().includes(aTracks[0].codec) &&
        aTracks.every((t, i) =>
          t.codec === aTracks[0].codec &&
          t.sampleRate === aTracks[0].sampleRate &&
          t.numberOfChannels === aTracks[0].numberOfChannels &&
          sameUint8(aConfigs[i]?.description, aConfigs[0]?.description),
        )
      )),
    );

    const target = new BufferTarget();
    const output = new Output({ format: container, target });

    if (canStreamCopyAll) {
      const vSource = new EncodedVideoPacketSource(vTracks[0].codec);
      output.addVideoTrack(vSource, { rotation: vTracks[0].rotation });
      const aSource = allAudioPresent ? new EncodedAudioPacketSource(aTracks[0].codec) : null;
      if (aSource) output.addAudioTrack(aSource);
      await output.start();

      let offset = 0;
      let maxAudioTs = -Infinity;
      let maxVideoTs = -Infinity;
      let sentV = false;
      let sentA = false;
      for (let i = 0; i < inputs.length; i++) {
        signal?.throwIfAborted();
        const vSink = new EncodedPacketSink(vTracks[i]);
        let clipEnd = offset;
        for await (const packet of vSink.packets()) {
          signal?.throwIfAborted();
          const ts = Math.max(packet.timestamp + offset, maxVideoTs);
          const shifted = new EncodedPacket(packet.data, packet.type, ts, packet.duration, packet.sequenceNumber);
          clipEnd = Math.max(clipEnd, ts + packet.duration);
          maxVideoTs = Math.max(maxVideoTs, ts);
          await vSource.add(shifted, sentV ? undefined : { decoderConfig: vConfigs[0] });
          sentV = true;
        }
        if (aSource && aTracks[i]) {
          const aSink = new EncodedPacketSink(aTracks[i]);
          for await (const packet of aSink.packets()) {
            signal?.throwIfAborted();
            const ts = Math.max(packet.timestamp + offset, maxAudioTs);
            const shifted = new EncodedPacket(packet.data, packet.type, ts, packet.duration, packet.sequenceNumber);
            clipEnd = Math.max(clipEnd, ts + packet.duration);
            maxAudioTs = Math.max(maxAudioTs, ts);
            await aSource.add(shifted, sentA ? undefined : { decoderConfig: aConfigs[0] });
            sentA = true;
          }
        }
        offset = Math.max(clipEnd, offset + vDurations[i]);
      }
      vSource.close();
      aSource?.close();
      await output.finalize();
      signal?.throwIfAborted();

      const blob = new Blob([target.buffer], { type: spec.mime });
      const report = [
        `${files.length} clips joined · ${spec.label} (stream-copied, lossless — no re-encoding)`,
        `Video: ${vTracks[0].codec} (${vTracks[0].displayWidth}×${vTracks[0].displayHeight}) · ${offset.toFixed(2)} s`,
        `Size: ${bytes(blob.size)}`,
      ].join('\n');
      return [{ name: `joined-video${spec.ext}`, blob, preview: true, text: report }];
    }

    // Re-encode join path (clips have different resolutions/codecs or user requested resize/fps/container change)
    const resize = resolveResolutionTarget('Keep original', first.video.displayWidth, first.video.displayHeight, maxWidth, maxHeight);
    const outW = resize ? resize.width : Math.max(2, Math.floor(first.video.displayWidth / 2) * 2);
    const outH = resize ? resize.height : Math.max(2, Math.floor(first.video.displayHeight / 2) * 2);
    const vCodec = await pickEncodableVideoCodec(container, null, first.video.codec);
    const vSource = new VideoSampleSource({
      codec: vCodec,
      quality: resolveVideoQuality(quality, first, videoBitrateKbps),
    });
    output.addVideoTrack(vSource);

    const anyAudio = keepAudio && aTracks.some(Boolean);
    const targetRate = anyAudio ? Math.max(...infos.map(info => info.audio?.sampleRate || 0), 48000) : 0;
    const targetCh = anyAudio ? Math.max(...infos.map(info => info.audio?.channels || 0), 2) : 0;
    let aSource = null;
    if (anyAudio) {
      const aCodec = await pickEncodableAudioCodec(container, null, first.audio?.codec);
      aSource = new AudioSampleSource(
        PCM_AUDIO_CODECS.includes(aCodec) || aCodec === 'flac'
          ? { codec: aCodec }
          : { codec: aCodec, quality: new Quality({ bitrate: resolveLossyAudioBitrate(aCodec, 0, first.audio) }) },
      );
      output.addAudioTrack(aSource);
    }

    await output.start();
    const surface = new OffscreenCanvas(outW, outH);
    const ctx = surface.getContext('2d');

    let offset = 0;
    for (let i = 0; i < inputs.length; i++) {
      signal?.throwIfAborted();
      const vSink = new VideoSampleSink(vTracks[i]);
      let clipEnd = offset;
      for await (const sample of vSink.samples()) {
        try {
          signal?.throwIfAborted();
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, outW, outH);
          const ratio = Math.min(outW / sample.displayWidth, outH / sample.displayHeight);
          const dw = sample.displayWidth * ratio;
          const dh = sample.displayHeight * ratio;
          sample.draw(ctx, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
          const outSample = new VideoSample(surface, { timestamp: sample.timestamp + offset, duration: sample.duration });
          try {
            await vSource.add(outSample);
          } finally {
            outSample.close();
          }
          clipEnd = Math.max(clipEnd, sample.timestamp + offset + sample.duration);
        } finally {
          sample.close();
        }
      }
      const clipDuration = Math.max(vDurations[i], clipEnd - offset);
      if (aSource) {
        const frames = Math.max(1, Math.round(clipDuration * targetRate));
        let channels;
        if (aTracks[i]) {
          const decoded = await decodeAudioPreservingQuality(files[i], targetRate);
          channels = Array.from({ length: targetCh }, (_, ch) => {
            const src = decoded.channels[ch] || decoded.channels[0];
            const buf = new Float32Array(frames);
            buf.set(src.subarray(0, Math.min(frames, src.length)));
            return buf;
          });
        } else {
          channels = Array.from({ length: targetCh }, () => new Float32Array(frames));
        }
        const chunk = 4096;
        for (let p = 0; p < frames; p += chunk) {
          signal?.throwIfAborted();
          const len = Math.min(chunk, frames - p);
          const f32 = new Float32Array(len * targetCh);
          for (let ch = 0; ch < targetCh; ch++) f32.set(channels[ch].subarray(p, p + len), ch * len);
          const sample = new AudioSample({
            data: f32,
            format: 'f32-planar',
            numberOfChannels: targetCh,
            sampleRate: targetRate,
            timestamp: offset + p / targetRate,
          });
          try {
            await aSource.add(sample);
          } finally {
            sample.close();
          }
        }
      }
      offset += clipDuration;
    }

    vSource.close();
    aSource?.close();
    await output.finalize();
    signal?.throwIfAborted();

    const blob = new Blob([target.buffer], { type: spec.mime });
    const report = [
      `${files.length} clips joined · ${spec.label} (re-encoded at ${outW}×${outH})`,
      `Duration: ${offset.toFixed(2)} s · ${bytes(blob.size)}`,
    ].join('\n');
    return [{ name: `joined-video${spec.ext}`, blob, preview: true, text: report }];
  } finally {
    inputs.forEach(inp => inp.dispose());
  }
}

export async function changeVideoSpeed(file, {
  speed = 1.25,
  containerKey = 'original',
  quality = 'Match source / Very high',
  videoBitrateKbps = 0,
  keepAudio = true,
  timeStretchAudio,
  signal,
} = {}) {
  ensureMediaEncoders();
  signal?.throwIfAborted();
  if (!(speed >= 0.25 && speed <= 4)) throw new Error('Choose a speed multiplier between 0.25 and 4.');
  const info = await inspectMedia(file);
  if (!info || !info.video) throw new Error('Choose a readable MP4, MOV, WebM, MKV or MPEG-TS video.');

  const targetKey = containerKey === 'original' ? info.formatKey : containerKey;
  const spec = VIDEO_FORMAT_SPECS[targetKey];
  if (!spec) throw new Error('Unsupported output video container.');
  const container = spec.create();

  const vCodec = await pickEncodableVideoCodec(container, null, info.video.codec);
  const target = new BufferTarget();
  const output = new Output({ format: container, target });
  const vSource = new VideoSampleSource({
    codec: vCodec,
    quality: resolveVideoQuality(quality, info, videoBitrateKbps),
  });
  output.addVideoTrack(vSource, { rotation: info.video.rotation });

  const includeAudio = keepAudio && Boolean(info.audio);
  let aSource = null;
  let audioCodecUsed = null;
  if (includeAudio) {
    audioCodecUsed = await pickEncodableAudioCodec(container, null, info.audio.codec);
    aSource = new AudioSampleSource(
      PCM_AUDIO_CODECS.includes(audioCodecUsed) || audioCodecUsed === 'flac'
        ? { codec: audioCodecUsed }
        : { codec: audioCodecUsed, quality: new Quality({ bitrate: resolveLossyAudioBitrate(audioCodecUsed, 0, info.audio) }) },
    );
    output.addAudioTrack(aSource);
  }

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const [vTrack] = await input.getVideoTracks();
    await output.start();
    const vSink = new VideoSampleSink(vTrack);
    let lastEnd = 0;
    for await (const sample of vSink.samples()) {
      try {
        signal?.throwIfAborted();
        const scaledTs = sample.timestamp / speed;
        const scaledDur = sample.duration / speed;
        sample.setTimestamp(scaledTs);
        sample.setDuration(scaledDur);
        await vSource.add(sample);
        lastEnd = Math.max(lastEnd, scaledTs + scaledDur);
      } finally {
        sample.close();
      }
    }
    vSource.close();

    if (includeAudio && aSource) {
      const decoded = await decodeAudioPreservingQuality(file);
      const stretched = timeStretchAudio ? timeStretchAudio(decoded, speed) : decoded;
      const rate = stretched.rate;
      const chCount = stretched.channels.length;
      const total = stretched.channels[0].length;
      const chunk = 4096;
      for (let pos = 0; pos < total; pos += chunk) {
        signal?.throwIfAborted();
        const len = Math.min(chunk, total - pos);
        const f32 = new Float32Array(len * chCount);
        for (let ch = 0; ch < chCount; ch++) f32.set(stretched.channels[ch].subarray(pos, pos + len), ch * len);
        const sample = new AudioSample({
          data: f32,
          format: 'f32-planar',
          numberOfChannels: chCount,
          sampleRate: rate,
          timestamp: pos / rate,
        });
        try {
          await aSource.add(sample);
        } finally {
          sample.close();
        }
      }
      aSource.close();
    }

    await output.finalize();
    signal?.throwIfAborted();
    const blob = new Blob([target.buffer], { type: spec.mime });
    const report = [
      `Container: ${info.formatLabel} → ${spec.label}`,
      `Speed: ${speed}× · Duration: ${lastEnd.toFixed(2)} s`,
      `Video: ${vCodec} (${info.video.displayWidth}×${info.video.displayHeight})`,
      `Audio: ${includeAudio ? `${audioCodecUsed} (pitch preserved)` : 'removed'}`,
      `Size: ${bytes(file.size)} → ${bytes(blob.size)}`,
    ].join('\n');
    return [{ name: `${stem(file.name)}-speed${spec.ext}`, blob, preview: true, text: report }];
  } finally {
    input.dispose();
  }
}

import {
  audioFormatKey,
  decodeAudioPreservingQuality,
  encodeProcessedAudio,
} from './media-core.js';

export const EQ_PRESETS = {
  Custom: null,
  'Voice Clarity': { b60: -6, b170: -2, b400: 1, b1000: 3, b3500: 5, b10000: 2, highPass: 85, lowPass: 0 },
  'Podcast Warmth': { b60: -4, b170: 3, b400: 2, b1000: 1, b3500: 3, b10000: 1, highPass: 70, lowPass: 14000 },
  'Bass Boost': { b60: 7, b170: 5, b400: 1, b1000: 0, b3500: 0, b10000: 1, highPass: 0, lowPass: 0 },
  'Treble Crisp': { b60: 0, b170: 0, b400: 0, b1000: 1, b3500: 4, b10000: 6, highPass: 0, lowPass: 0 },
  'De-Rumble (High-Pass)': { b60: 0, b170: 0, b400: 0, b1000: 0, b3500: 0, b10000: 0, highPass: 100, lowPass: 0 },
  'Telephone / Lo-Fi': { b60: -12, b170: -8, b400: 2, b1000: 5, b3500: -4, b10000: -12, highPass: 300, lowPass: 3400 },
};

function rbjCoefficients(type, freq, sampleRate, q = 1.0, gainDb = 0) {
  const clampedFreq = Math.max(10, Math.min(sampleRate * 0.45, freq));
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const alpha = sin / (2 * q);

  let b0, b1, b2, a0, a1, a2;
  if (type === 'highpass') {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (type === 'lowpass') {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (type === 'lowshelf') {
    const beta = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cos + beta);
    b1 = 2 * A * (A - 1 - (A + 1) * cos);
    b2 = A * (A + 1 - (A - 1) * cos - beta);
    a0 = A + 1 + (A - 1) * cos + beta;
    a1 = -2 * (A - 1 + (A + 1) * cos);
    a2 = A + 1 + (A - 1) * cos - beta;
  } else if (type === 'highshelf') {
    const beta = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cos + beta);
    b1 = -2 * A * (A - 1 + (A + 1) * cos);
    b2 = A * (A + 1 + (A - 1) * cos - beta);
    a0 = A + 1 - (A - 1) * cos + beta;
    a1 = 2 * (A - 1 - (A + 1) * cos);
    a2 = A + 1 - (A - 1) * cos - beta;
  } else {
    // peaking
    b0 = 1 + alpha * A;
    b1 = -2 * cos;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cos;
    a2 = 1 - alpha / A;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function applyBiquadInPlace(samples, coeffs) {
  const { b0, b1, b2, a1, a2 } = coeffs;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    samples[i] = y;
  }
}

function buildFilterStages(settings, sampleRate) {
  const stages = [];
  if (settings.highPass > 0 && settings.highPass < sampleRate * 0.45) {
    stages.push({ type: 'highpass', freq: settings.highPass, q: 0.7071, gain: 0 });
  }
  if (settings.lowPass > 0 && settings.lowPass < sampleRate * 0.45) {
    stages.push({ type: 'lowpass', freq: settings.lowPass, q: 0.7071, gain: 0 });
  }
  const bands = [
    ['lowshelf', 60, 0.7071, settings.b60],
    ['peaking', 170, 1.1, settings.b170],
    ['peaking', 400, 1.1, settings.b400],
    ['peaking', 1000, 1.1, settings.b1000],
    ['peaking', 3500, 1.1, settings.b3500],
    ['highshelf', 10000, 0.7071, settings.b10000],
  ];
  for (const [type, freq, q, gain] of bands) {
    if (Math.abs(gain) > 0.01 && freq < sampleRate * 0.45) {
      stages.push({ type, freq, q, gain });
    }
  }
  return stages;
}

export async function applyAudioEqualizer(audio, values) {
  const preset = EQ_PRESETS[values.preset];
  const clampDb = (v) => Math.max(-18, Math.min(18, Number(v) || 0));
  const settings = preset
    ? { ...preset }
    : {
        b60: clampDb(values.b60),
        b170: clampDb(values.b170),
        b400: clampDb(values.b400),
        b1000: clampDb(values.b1000),
        b3500: clampDb(values.b3500),
        b10000: clampDb(values.b10000),
        highPass: Math.max(0, Math.min(2000, Number(values.highPass) || 0)),
        lowPass: Math.max(0, Math.min(22000, Number(values.lowPass) || 0)),
      };

  const stages = buildFilterStages(settings, audio.rate);
  if (!stages.length) {
    return { ...audio, eqSummary: 'No active filters (flat pass-through)' };
  }

  let outChannels;
  if (typeof globalThis.OfflineAudioContext === 'function') {
    const length = audio.channels[0].length;
    const ctx = new OfflineAudioContext(audio.channels.length, length, audio.rate);
    const buf = ctx.createBuffer(audio.channels.length, length, audio.rate);
    audio.channels.forEach((ch, idx) => buf.copyToChannel(ch, idx));
    let node = ctx.createBufferSource();
    node.buffer = buf;
    const src = node;
    for (const stage of stages) {
      const f = ctx.createBiquadFilter();
      f.type = stage.type;
      f.frequency.value = stage.freq;
      f.Q.value = stage.q;
      if (stage.type !== 'highpass' && stage.type !== 'lowpass') f.gain.value = stage.gain;
      node.connect(f);
      node = f;
    }
    node.connect(ctx.destination);
    src.start(0);
    const rendered = await ctx.startRendering();
    outChannels = Array.from({ length: rendered.numberOfChannels }, (_, i) => rendered.getChannelData(i).slice());
  } else {
    // Exact RBJ biquad processing fallback for non-browser / Node tests.
    outChannels = audio.channels.map((ch) => {
      const copy = new Float32Array(ch);
      for (const stage of stages) {
        applyBiquadInPlace(copy, rbjCoefficients(stage.type, stage.freq, audio.rate, stage.q, stage.gain));
      }
      return copy;
    });
  }

  let peak = 0;
  for (const ch of outChannels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  let limitedNote = '';
  if (values.preventClipping !== false && peak > 0.99) {
    const scale = 0.985 / peak;
    for (const ch of outChannels) {
      for (let i = 0; i < ch.length; i++) ch[i] *= scale;
    }
    limitedNote = ` · headroom adjusted ${(20 * Math.log10(scale)).toFixed(1)} dB to prevent clipping`;
  }

  const desc = stages
    .map((s) => (s.gain ? `${s.freq} Hz (${s.gain > 0 ? '+' : ''}${s.gain} dB)` : `${s.type} ${s.freq} Hz`))
    .join(', ');
  return {
    rate: audio.rate,
    channels: outChannels,
    source: audio.source,
    eqSummary: `${values.preset && values.preset !== 'Custom' ? values.preset + ': ' : ''}${desc}${limitedNote}`,
  };
}

export async function runAudioEqualizer(file, values, { signal } = {}) {
  signal?.throwIfAborted();
  const decoded = await decodeAudioPreservingQuality(file);
  signal?.throwIfAborted();
  const processed = await applyAudioEqualizer(decoded, values);
  const stem = file.name.replace(/\.[^.]+$/, '');
  const formatKey = audioFormatKey(values.format || 'Keep original');
  const encoded = await encodeProcessedAudio(processed, { formatKey, signal });
  const summary = processed.eqSummary ? `${processed.eqSummary}\n${encoded.text}` : encoded.text;
  return [{ name: `${stem}-eq${encoded.ext}`, blob: encoded.blob, preview: true, text: summary }];
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const INSTRUMENT_TUNINGS = {
  'Guitar (Standard EADGBE)': [
    { string: '6 (Low E)', note: 'E2', midi: 40 },
    { string: '5 (A)', note: 'A2', midi: 45 },
    { string: '4 (D)', note: 'D3', midi: 50 },
    { string: '3 (G)', note: 'G3', midi: 55 },
    { string: '2 (B)', note: 'B3', midi: 59 },
    { string: '1 (High E)', note: 'E4', midi: 64 },
  ],
  'Guitar (Drop D)': [
    { string: '6 (Low D)', note: 'D2', midi: 38 },
    { string: '5 (A)', note: 'A2', midi: 45 },
    { string: '4 (D)', note: 'D3', midi: 50 },
    { string: '3 (G)', note: 'G3', midi: 55 },
    { string: '2 (B)', note: 'B3', midi: 59 },
    { string: '1 (High E)', note: 'E4', midi: 64 },
  ],
  'Ukulele (Standard GCEA)': [
    { string: '4 (G)', note: 'G4', midi: 67 },
    { string: '3 (C)', note: 'C4', midi: 60 },
    { string: '2 (E)', note: 'E4', midi: 64 },
    { string: '1 (A)', note: 'A4', midi: 69 },
  ],
  'Violin (Standard GDAE)': [
    { string: '4 (G)', note: 'G3', midi: 55 },
    { string: '3 (D)', note: 'D4', midi: 62 },
    { string: '2 (A)', note: 'A4', midi: 69 },
    { string: '1 (E)', note: 'E5', midi: 76 },
  ],
  '4-String Bass (EADG)': [
    { string: '4 (E)', note: 'E1', midi: 28 },
    { string: '3 (A)', note: 'A1', midi: 33 },
    { string: '2 (D)', note: 'D2', midi: 38 },
    { string: '1 (G)', note: 'G2', midi: 43 },
  ],
};

export function midiToFrequency(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToNote(hz, a4 = 440) {
  if (!Number.isFinite(hz) || hz <= 0) return null;
  const exactMidi = 69 + 12 * Math.log2(hz / a4);
  const midi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - midi) * 100);
  const noteName = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  const targetHz = midiToFrequency(midi, a4);
  return {
    frequencyHz: Number(hz.toFixed(2)),
    note: `${noteName}${octave}`,
    noteName,
    octave,
    midi,
    cents,
    targetHz: Number(targetHz.toFixed(2)),
    inTune: Math.abs(cents) <= 5,
  };
}

// Autocorrelation pitch detector (trimmed RMS + parabolic interpolation)
export function detectPitchAutocorrelation(samples, sampleRate) {
  const n = samples.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += samples[i] * samples[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.01) return null; // silence

  const minLag = Math.max(2, Math.floor(sampleRate / 1200)); // up to 1200 Hz
  const maxLag = Math.min(Math.floor(n / 2) - 1, Math.ceil(sampleRate / 40)); // down to 40 Hz
  const searchMin = Math.max(1, minLag - 1);
  const searchMax = Math.min(Math.floor(n / 2), maxLag + 1);
  const corr = new Float32Array(searchMax + 1);
  let zeroLag = 0;
  for (let i = 0; i < n - searchMax; i++) zeroLag += samples[i] * samples[i];
  if (zeroLag === 0) return null;

  for (let lag = searchMin; lag <= searchMax; lag++) {
    let sum = 0;
    for (let i = 0; i < n - searchMax; i++) sum += samples[i] * samples[i + lag];
    corr[lag] = sum / zeroLag;
  }

  // Find first peak above threshold across [minLag, maxLag] inclusive
  let bestLag = -1;
  let bestVal = 0.55;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > bestVal && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      bestVal = corr[lag];
      bestLag = lag;
      break;
    }
  }
  if (bestLag < 0) return null;

  // Parabolic interpolation around bestLag
  const y0 = corr[bestLag - 1];
  const y1 = corr[bestLag];
  const y2 = corr[bestLag + 1];
  const denom = 2 * (y0 - 2 * y1 + y2);
  const delta = denom !== 0 ? (y0 - y2) / denom : 0;
  const refinedLag = bestLag + (Math.abs(delta) < 1 ? delta : 0);
  return sampleRate / refinedLag;
}

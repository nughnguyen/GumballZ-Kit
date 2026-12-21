import test from 'node:test';
import assert from 'node:assert/strict';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import { mediaAudioGroup4, parseId3v2, writeId3v2, measureLoudnessLufs } from '../src/engines/media-audio-group4.js';
import {
  imageProGroup4, parseCubeLut, applyCubeLutToRgba, buildCurveLut, applyToneCurvesToRgba,
  applyDitherToRgba, stegoEmbedRgba, stegoExtractRgba, encodeBlurHash, decodeBlurHash,
} from '../src/engines/image-pro-group4.js';
import { detectPitchAutocorrelation, frequencyToNote } from '../src/engines/tuner-dsp.js';
import { encodeWavBuffer } from '../src/engines/media-core.js';

const GROUP4_SLUGS = [
  'audio-id3-tag-editor', 'audio-loudness-meter', 'video-watermark', 'video-reverse-loop', 'video-contact-sheet',
  'instrument-tuner', 'text-to-speech-studio',
  'image-collage-maker', 'passport-photo-sheet', 'image-lut-applier', 'image-tone-curves', 'image-dithering',
  'image-steganography-blurhash',
];

const formEngines = { ...mediaAudioGroup4, ...imageProGroup4 };

test('all 13 Group 4 media & image tools are in catalog with clean WebMCP schemas', () => {
  for (const slug of GROUP4_SLUGS) {
    assert.ok(toolsBySlug[slug], `Missing catalog entry: ${slug}`);
  }
  for (const [slug, eng] of Object.entries(formEngines)) {
    const reg = engineRegistration(toolsBySlug[slug], eng.fields);
    assert.equal('files' in reg.definition.inputSchema.properties, false, `${slug} must exclude local file field`);
  }
});

test('audio-id3-tag-editor writes and reads ID3v2.3 tags losslessly without altering MP3 audio bytes', async () => {
  const fakeMp3Audio = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6, 7, 8]);
  const tagged = writeId3v2(fakeMp3Audio, {
    title: 'Midnight Local',
    artist: 'Bean Band',
    album: 'Browser Sessions',
    year: '2026',
    track: '3/10',
    genre: 'Electronic',
    comment: 'Zero cloud uploads',
  }, { mime: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) });

  const parsed = parseId3v2(tagged);
  assert.equal(parsed.hasId3v2, true);
  assert.equal(parsed.version, '2.3.0');
  assert.equal(parsed.tags.title, 'Midnight Local');
  assert.equal(parsed.tags.artist, 'Bean Band');
  assert.equal(parsed.tags.album, 'Browser Sessions');
  assert.equal(parsed.tags.year, '2026');
  assert.equal(parsed.tags.comment, 'Zero cloud uploads');
  assert.equal(parsed.hasCoverArt, true);
  // Confirm audio payload bytes are untouched
  assert.deepEqual(Array.from(tagged.subarray(parsed.tagSize)), Array.from(fakeMp3Audio));

  // Also test full engine inspect + update
  const eng = mediaAudioGroup4['audio-id3-tag-editor'];
  const file = new File([tagged], 'song.mp3', { type: 'audio/mpeg' });
  const inspected = JSON.parse(await eng.run({ files: [file], action: 'Inspect existing ID3 tags' }));
  assert.equal(inspected.tags.title, 'Midnight Local');
});

test('audio-loudness-meter measures ITU-R BS.1770 LUFS accurately on a 1 kHz sine WAV', async () => {
  const sr = 48000;
  const len = sr * 2; // 2 seconds
  const ch = new Float32Array(len);
  const amp = 0.5; // -6.02 dBFS peak, -9.03 dBFS RMS -> ~ -9.7 LUFS (1 kHz K-weighted is ~0 dB gain)
  for (let i = 0; i < len; i++) ch[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / sr);
  const stats = measureLoudnessLufs([ch, ch], sr);
  assert.ok(stats.integratedLufs > -11 && stats.integratedLufs < -5, `Expected realistic LUFS, got ${stats.integratedLufs}`);
  assert.ok(Math.abs(stats.samplePeakDbfs - (-6.02)) < 0.15);
  assert.ok(typeof stats.platformDeltaDb.spotify_14LUFS === 'number');

  // Test full engine with real encoded WAV File
  const wavBuf = encodeWavBuffer({ channels: [ch], rate: sr }, 16);
  const res = JSON.parse(await mediaAudioGroup4['audio-loudness-meter'].run({ files: [new File([wavBuf], 'tone.wav', { type: 'audio/wav' })] }));
  assert.equal(res.sampleRate, 48000);
  assert.ok(Number.isFinite(res.integratedLufs));
});

test('tuner DSP detects 440 Hz A4 and 82.41 Hz E2 accurately via autocorrelation', () => {
  const sr = 44100;
  const makeSine = (hz) => {
    const buf = new Float32Array(4096);
    for (let i = 0; i < buf.length; i++) buf[i] = 0.6 * Math.sin((2 * Math.PI * hz * i) / sr);
    return buf;
  };
  const hzA4 = detectPitchAutocorrelation(makeSine(440), sr);
  assert.ok(Math.abs(hzA4 - 440) < 1.5, `Expected ~440 Hz, got ${hzA4}`);
  const noteA4 = frequencyToNote(hzA4, 440);
  assert.equal(noteA4.note, 'A4');
  assert.equal(noteA4.inTune, true);

  const hzE2 = detectPitchAutocorrelation(makeSine(82.41), sr);
  assert.ok(Math.abs(hzE2 - 82.41) < 1.0, `Expected ~82.41 Hz, got ${hzE2}`);
  assert.equal(frequencyToNote(hzE2, 440).note, 'E2');
});

test('image-lut-applier parses .cube 3D LUT and applies trilinear interpolation', () => {
  // Build a simple 2x2x2 invert-red .cube LUT
  const cube = `TITLE "Invert Red"\nLUT_3D_SIZE 2\n` +
    `1 0 0\n0 0 0\n1 1 0\n0 1 0\n1 0 1\n0 0 1\n1 1 1\n0 1 1\n`;
  const lut = parseCubeLut(cube);
  assert.equal(lut.size, 2);
  assert.equal(lut.title, 'Invert Red');
  const px = new Uint8ClampedArray([255, 128, 0, 255]);
  const out = applyCubeLutToRgba(px, lut, 1);
  assert.equal(out[0], 0);   // red inverted 255 -> 0
  assert.equal(out[1], 128); // green preserved
  assert.equal(out[2], 0);   // blue preserved
  assert.equal(out[3], 255);
});

test('image-tone-curves builds smooth monotone cubic LUT and transforms RGBA pixels', () => {
  const lut = buildCurveLut({ blackPoint: 20, shadows: 70, midtones: 140, highlights: 205, whitePoint: 250 });
  assert.equal(lut[0], 20);
  assert.equal(lut[128], 140);
  assert.equal(lut[255], 250);
  for (let i = 1; i < 256; i++) assert.ok(lut[i] >= lut[i - 1], `Curve must be non-decreasing at ${i}`);
  const out = applyToneCurvesToRgba(new Uint8ClampedArray([0, 128, 255, 255]), lut, lut, lut);
  assert.deepEqual(Array.from(out), [20, 140, 250, 255]);
});

test('image-dithering reduces pixels strictly to palette colors for Floyd-Steinberg, Atkinson and Bayer', () => {
  const w = 16, h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.round((i / (w * h)) * 255);
    rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
  }
  for (const algo of ['Floyd-Steinberg', 'Atkinson', 'Jarvis-Judice-Ninke', 'Bayer 4×4 Ordered']) {
    const d = applyDitherToRgba(rgba, w, h, algo, '1-Bit Black & White');
    for (let i = 0; i < d.length; i += 4) {
      assert.ok(d[i] === 0 || d[i] === 255, `${algo} emitted non-palette value ${d[i]}`);
    }
  }
});

test('image-steganography-blurhash round-trips LSB secret message and BlurHash encode/decode', async () => {
  const w = 32, h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = (x * 8) & 255;
      rgba[p + 1] = (y * 10) & 255;
      rgba[p + 2] = 140;
      rgba[p + 3] = 255;
    }
  }
  const secret = 'GumballZ secret payload 🔐 2026';
  const stego = stegoEmbedRgba(rgba, secret);
  assert.equal(stegoExtractRgba(stego), secret);

  const hash = encodeBlurHash(rgba, w, h, 4, 3);
  assert.equal(hash.length, 4 + 2 * 4 * 3);
  const decoded = decodeBlurHash(hash, 16, 12);
  assert.equal(decoded.componentsX, 4);
  assert.equal(decoded.componentsY, 3);
  assert.equal(decoded.pixels.length, 16 * 12 * 4);

  // Also test standard reference BlurHash via engine run in Node
  const eng = imageProGroup4['image-steganography-blurhash'];
  const res = JSON.parse(await eng.run({
    mode: 'Decode BlurHash -> PNG Preview',
    files: [],
    textInput: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
    previewWidth: 32,
    previewHeight: 32,
  }));
  assert.equal(res.valid, true);
  assert.equal(res.components, '4×3');
});

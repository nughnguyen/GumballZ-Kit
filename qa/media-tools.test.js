import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { visual } from '../src/engines/visual.js';
import { engineRegistration } from '../src/webmcp.js';
import { toolsBySlug } from '../src/catalog.js';
import { decodeWavBuffer, encodeWavBuffer } from '../src/engines/media-core.js';

const fixture = fileURLToPath(new URL('./fixtures/test-pattern.mp4', import.meta.url));
const ffmpegBin = ['ffmpeg', 'ffprobe'].every((bin) => spawnSync(bin, ['-version']).status === 0);

function defaultsFor(engine) {
  return Object.fromEntries(engine.fields.map((field) => [field.name, field.default]));
}

function ffprobe(path) {
  return JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]),
  );
}

function hashStream(path, selector) {
  return execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', path, '-map', selector, '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'],
    { encoding: 'utf8' },
  ).trim();
}

function makeWavFile(name, { sampleRate = 48000, bitDepth = 24, channels = 2, duration = 0.5 } = {}) {
  const frames = Math.round(sampleRate * duration);
  const channelData = [];
  for (let c = 0; c < channels; c++) {
    const ch = new Float32Array(frames);
    const freq = 440 + c * 220;
    for (let i = 0; i < frames; i++) {
      ch[i] = 0.45 * Math.sin((2 * Math.PI * freq * i) / sampleRate);
    }
    channelData.push(ch);
  }
  const bytes = encodeWavBuffer({ rate: sampleRate, channels: channelData }, `${bitDepth}-bit PCM`);
  return new File([bytes], name, { type: 'audio/wav' });
}

test('WebMCP schemas and safe format-preserving defaults for media tools', () => {
  for (const slug of ['universal-video-converter', 'universal-audio-converter']) {
    const engine = visual[slug];
    assert.ok(engine, `Engine missing for ${slug}`);
    assert.ok(toolsBySlug[slug], `Catalog entry missing for ${slug}`);
    const { definition } = engineRegistration(toolsBySlug[slug], engine.fields);
    assert.equal(definition.name, slug.replaceAll('-', '_'));
    assert.equal(definition.inputSchema.additionalProperties, false);
    assert.equal('files' in definition.inputSchema.properties, false, 'File fields must stay local');
  }

  // Video editing tools must default to keeping the original container.
  for (const slug of [
    'mute-video', 'video-trim', 'video-crop', 'video-rotate', 'video-resize',
    'video-compress', 'video-speed', 'video-burn-subtitles', 'video-replace-audio', 'video-joiner',
  ]) {
    const field = visual[slug].fields.find((f) => f.name === 'container');
    assert.equal(field?.default, 'Keep original', `${slug} must default container to Keep original`);
  }

  // Audio editing tools must default to keeping original format.
  for (const slug of [
    'audio-trimmer', 'audio-fade', 'audio-volume', 'audio-speed', 'audio-tempo',
    'audio-pitch', 'reverse-audio', 'normalize-audio', 'remove-silence',
    'stereo-to-mono', 'audio-noise-gate', 'audio-joiner',
  ]) {
    const field = visual[slug].fields.find((f) => f.name === 'format');
    assert.equal(field?.default, 'Keep original', `${slug} must default format to Keep original`);
  }

  // Converters must default to matching source quality/rate/bit-depth.
  assert.equal(visual['audio-converter'].fields.find((f) => f.name === 'depth')?.default, 'Match source');
  assert.equal(visual['audio-converter'].fields.find((f) => f.name === 'sampleRate')?.default, 0);
  assert.equal(visual['audio-to-mp3'].fields.find((f) => f.name === 'rate')?.default, 'Keep original');
  assert.equal(visual['audio-to-mp3'].fields.find((f) => f.name === 'bitrate')?.default, 'Match source (or 320)');
  assert.equal(visual['universal-audio-converter'].fields.find((f) => f.name === 'bitDepth')?.default, 'Match source');
  assert.equal(visual['universal-audio-converter'].fields.find((f) => f.name === 'sampleRate')?.default, 'Keep original');
  assert.equal(visual['universal-video-converter'].fields.find((f) => f.name === 'resolution')?.default, 'Keep original');
  assert.equal(visual['universal-video-converter'].fields.find((f) => f.name === 'fps')?.default, 0);
  assert.equal(visual['video-joiner'].fields.find((f) => f.name === 'width')?.default, 0);
  assert.equal(visual['video-joiner'].fields.find((f) => f.name === 'height')?.default, 0);
});

test('universal-video-converter remuxes MP4 to MKV, MOV, TS and Keep original losslessly', { skip: !ffmpegBin }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gumballz-media-vid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sourceFile = new File([await readFile(fixture)], 'sample.mp4', { type: 'video/mp4' });
  const inputVideoHash = hashStream(fixture, '0:v:0');
  const inputAudioHash = hashStream(fixture, '0:a:0');

  for (const [container, expectedExt] of [
    ['MKV (.mkv)', 'mkv'],
    ['MOV (.mov)', 'mov'],
    ['MPEG-TS (.ts)', 'ts'],
    ['Keep original', 'mp4'],
  ]) {
    const [out] = await visual['universal-video-converter'].run({
      ...defaultsFor(visual['universal-video-converter']),
      files: [sourceFile],
      container,
    });
    assert.ok(out.name.endsWith('.' + expectedExt), `Expected .${expectedExt}, got ${out.name}`);
    const outPath = join(dir, out.name);
    await writeFile(outPath, new Uint8Array(await out.blob.arrayBuffer()));
    assert.match(out.text, /stream-copied/i, `Expected lossless stream-copy report for ${container}`);
    if (expectedExt === 'ts') {
      // MPEG-TS uses Annex-B H.264 framing and ADTS AAC framing (lossless bitstream framing conversion).
      const srcDecodedVideo = execFileSync('ffmpeg', ['-v', 'error', '-i', fixture, '-map', '0:v:0', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' }).trim();
      const outDecodedVideo = execFileSync('ffmpeg', ['-v', 'error', '-i', outPath, '-map', '0:v:0', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' }).trim();
      assert.equal(outDecodedVideo, srcDecodedVideo, 'MPEG-TS remux must produce bit-identical decoded video frames');
      assert.equal(ffprobe(outPath).streams.find((s) => s.codec_type === 'video').codec_name, 'h264');
    } else {
      assert.equal(hashStream(outPath, '0:v:0'), inputVideoHash, `Video packets must be bit-identical for ${container}`);
      assert.equal(hashStream(outPath, '0:a:0'), inputAudioHash, `Audio packets must be bit-identical for ${container}`);
    }
  }
});

test('mute-video, video-trim, video-rotate (90°), video-replace-audio and video-joiner preserve original format and video packets losslessly', { skip: !ffmpegBin }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gumballz-media-ops-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sourceBytes = await readFile(fixture);
  const sourceFile = new File([sourceBytes], 'clip.mp4', { type: 'video/mp4' });
  const inputVideoHash = hashStream(fixture, '0:v:0');
  const inputMeta = ffprobe(fixture);
  const inputVideoStream = inputMeta.streams.find((s) => s.codec_type === 'video');

  // 1. mute-video keeps MP4 container and exact video packets, drops audio.
  const [muted] = await visual['mute-video'].run({
    ...defaultsFor(visual['mute-video']),
    files: [sourceFile],
  });
  assert.ok(muted.name.endsWith('.mp4'));
  const mutedPath = join(dir, muted.name);
  await writeFile(mutedPath, new Uint8Array(await muted.blob.arrayBuffer()));
  assert.equal(hashStream(mutedPath, '0:v:0'), inputVideoHash);
  assert.equal(ffprobe(mutedPath).streams.filter((s) => s.codec_type === 'audio').length, 0);

  // 2. video-trim in default lossless mode keeps MP4 container and H.264 codec without re-encoding.
  const [trimmed] = await visual['video-trim'].run({
    ...defaultsFor(visual['video-trim']),
    files: [sourceFile],
    start: 0,
    end: 0.6,
  });
  assert.ok(trimmed.name.endsWith('.mp4'));
  const trimmedPath = join(dir, trimmed.name);
  await writeFile(trimmedPath, new Uint8Array(await trimmed.blob.arrayBuffer()));
  const trimmedMeta = ffprobe(trimmedPath);
  assert.equal(trimmedMeta.streams.find((s) => s.codec_type === 'video').codec_name, 'h264');
  assert.ok(Number(trimmedMeta.format.duration) <= 1.1);

  // 3. video-rotate 90° uses lossless transformation metadata on MP4 without re-encoding video packets.
  const [rotated] = await visual['video-rotate'].run({
    ...defaultsFor(visual['video-rotate']),
    files: [sourceFile],
    angle: 90,
  });
  assert.ok(rotated.name.endsWith('.mp4'));
  const rotatedPath = join(dir, rotated.name);
  await writeFile(rotatedPath, new Uint8Array(await rotated.blob.arrayBuffer()));
  assert.equal(hashStream(rotatedPath, '0:v:0'), inputVideoHash);

  // 4. video-replace-audio keeps exact video packets when given compatible M4A/AAC soundtrack.
  const m4aPath = join(dir, 'alt.m4a');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1', '-c:a', 'aac', '-b:a', '192k', m4aPath]);
  const m4aFile = new File([await readFile(m4aPath)], 'alt.m4a', { type: 'audio/mp4' });
  const [replaced] = await visual['video-replace-audio'].run({
    ...defaultsFor(visual['video-replace-audio']),
    files: [sourceFile],
    soundtrack: [m4aFile],
  });
  assert.ok(replaced.name.endsWith('.mp4'));
  const replacedPath = join(dir, replaced.name);
  await writeFile(replacedPath, new Uint8Array(await replaced.blob.arrayBuffer()));
  assert.equal(hashStream(replacedPath, '0:v:0'), inputVideoHash);
  assert.equal(hashStream(replacedPath, '0:a:0'), hashStream(m4aPath, '0:a:0'));

  // 5. video-joiner joins matching clips losslessly with original resolution and container.
  const [joined] = await visual['video-joiner'].run({
    ...defaultsFor(visual['video-joiner']),
    files: [sourceFile, new File([sourceBytes], 'clip2.mp4', { type: 'video/mp4' })],
  });
  assert.ok(joined.name.endsWith('.mp4'));
  const joinedPath = join(dir, joined.name);
  await writeFile(joinedPath, new Uint8Array(await joined.blob.arrayBuffer()));
  const joinedMeta = ffprobe(joinedPath);
  const joinedVideo = joinedMeta.streams.find((s) => s.codec_type === 'video');
  assert.equal(joinedVideo.codec_name, inputVideoStream.codec_name);
  assert.equal(joinedVideo.width, inputVideoStream.width);
  assert.equal(joinedVideo.height, inputVideoStream.height);
  assert.ok(Number(joinedMeta.format.duration) > Number(inputMeta.format.duration) * 1.8);
});

test('universal-audio-converter preserves bit-exact 24-bit 96 kHz WAV <-> FLAC, lossless MP4->M4A extract, and 320 kbps MP3', { skip: !ffmpegBin }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gumballz-media-aud-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. 24-bit 96 kHz WAV -> FLAC is bit-exact.
  const wav24 = makeWavFile('master.wav', { sampleRate: 96000, bitDepth: 24, channels: 2, duration: 0.4 });
  const wav24Path = join(dir, 'master.wav');
  await writeFile(wav24Path, new Uint8Array(await wav24.arrayBuffer()));

  const [flacOut] = await visual['universal-audio-converter'].run({
    ...defaultsFor(visual['universal-audio-converter']),
    files: [wav24],
    format: 'FLAC (.flac, lossless)',
  });
  assert.ok(flacOut.name.endsWith('.flac'));
  const flacPath = join(dir, flacOut.name);
  await writeFile(flacPath, new Uint8Array(await flacOut.blob.arrayBuffer()));
  const flacMeta = ffprobe(flacPath).streams[0];
  assert.equal(flacMeta.codec_name, 'flac');
  assert.equal(Number(flacMeta.sample_rate), 96000);
  assert.equal(Number(flacMeta.bits_per_raw_sample), 24);
  const rawSrc = execFileSync('ffmpeg', ['-v', 'error', '-i', wav24Path, '-f', 's24le', '-']);
  const rawFlac = execFileSync('ffmpeg', ['-v', 'error', '-i', flacPath, '-f', 's24le', '-']);
  assert.equal(Buffer.compare(rawSrc, rawFlac), 0, 'FLAC round-trip must be bit-exact 24-bit PCM');

  // 2. 24-bit 96 kHz WAV -> Keep original preserves 24-bit 96 kHz WAV (no 16-bit downgrade).
  const [keptOut] = await visual['universal-audio-converter'].run({
    ...defaultsFor(visual['universal-audio-converter']),
    files: [wav24],
    format: 'Keep original',
  });
  assert.ok(keptOut.name.endsWith('.wav'));
  const keptDecoded = decodeWavBuffer(await keptOut.blob.arrayBuffer());
  assert.equal(keptDecoded.source.bitDepth, 24);
  assert.equal(keptDecoded.rate, 96000);

  // 3. 48 kHz WAV -> MP3 at default Match source / Maximum produces 48 kHz 320 kbps MP3.
  const wav48 = makeWavFile('track.wav', { sampleRate: 48000, bitDepth: 16, channels: 2, duration: 0.5 });
  const [mp3Out] = await visual['universal-audio-converter'].run({
    ...defaultsFor(visual['universal-audio-converter']),
    files: [wav48],
    format: 'MP3 (.mp3)',
  });
  assert.ok(mp3Out.name.endsWith('.mp3'));
  const mp3Path = join(dir, mp3Out.name);
  await writeFile(mp3Path, new Uint8Array(await mp3Out.blob.arrayBuffer()));
  const mp3Meta = ffprobe(mp3Path).streams[0];
  assert.equal(mp3Meta.codec_name, 'mp3');
  assert.equal(Number(mp3Meta.sample_rate), 48000);
  assert.equal(Number(mp3Meta.bit_rate), 320000);

  // 4. MP4 video -> M4A extracts AAC soundtrack losslessly (identical audio packet hash).
  const videoFile = new File([await readFile(fixture)], 'movie.mp4', { type: 'video/mp4' });
  const [m4aOut] = await visual['universal-audio-converter'].run({
    ...defaultsFor(visual['universal-audio-converter']),
    files: [videoFile],
    format: 'M4A / AAC (.m4a)',
  });
  assert.ok(m4aOut.name.endsWith('.m4a'));
  const m4aPath = join(dir, m4aOut.name);
  await writeFile(m4aPath, new Uint8Array(await m4aOut.blob.arrayBuffer()));
  assert.equal(hashStream(m4aPath, '0:a:0'), hashStream(fixture, '0:a:0'));
});

test('existing audio tools preserve 24-bit depth, sample rate, and original format by default', { skip: !ffmpegBin }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gumballz-media-aud-edit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const wav24 = makeWavFile('hi-res.wav', { sampleRate: 96000, bitDepth: 24, channels: 2, duration: 0.4 });

  // audio-volume preserves 24-bit 96 kHz WAV.
  const [volOut] = await visual['audio-volume'].run({
    ...defaultsFor(visual['audio-volume']),
    files: [wav24],
    gain: 3,
  });
  assert.ok(volOut.name.endsWith('.wav'));
  const volDecoded = decodeWavBuffer(await volOut.blob.arrayBuffer());
  assert.equal(volDecoded.source.bitDepth, 24);
  assert.equal(volDecoded.rate, 96000);

  // audio-joiner preserves 24-bit 96 kHz WAV across clips.
  const [joinOut] = await visual['audio-joiner'].run({
    ...defaultsFor(visual['audio-joiner']),
    files: [wav24, makeWavFile('hi-res-2.wav', { sampleRate: 96000, bitDepth: 24, channels: 2, duration: 0.3 })],
  });
  assert.ok(joinOut.name.endsWith('.wav'));
  const joinDecoded = decodeWavBuffer(await joinOut.blob.arrayBuffer());
  assert.equal(joinDecoded.source.bitDepth, 24);
  assert.equal(joinDecoded.rate, 96000);

  // audio-converter defaults to Match source (24-bit 96 kHz WAV).
  const [convOut] = await visual['audio-converter'].run({
    ...defaultsFor(visual['audio-converter']),
    files: [wav24],
  });
  assert.ok(convOut.name.endsWith('.wav'));
  const convDecoded = decodeWavBuffer(await convOut.blob.arrayBuffer());
  assert.equal(convDecoded.source.bitDepth, 24);
  assert.equal(convDecoded.rate, 96000);

  // extract-audio on MP4 extracts AAC losslessly into M4A by default (Keep original).
  const videoFile = new File([await readFile(fixture)], 'source.mp4', { type: 'video/mp4' });
  const [extracted] = await visual['extract-audio'].run({
    ...defaultsFor(visual['extract-audio']),
    files: [videoFile],
  });
  assert.ok(extracted.name.endsWith('.m4a'), `Expected lossless .m4a extract, got ${extracted.name}`);
  const extractedPath = join(dir, extracted.name);
  await writeFile(extractedPath, new Uint8Array(await extracted.blob.arrayBuffer()));
  assert.equal(hashStream(extractedPath, '0:a:0'), hashStream(fixture, '0:a:0'));

  // audio-to-mp3 preserves 48 kHz sample rate and encodes at 320 kbps by default.
  const wav48 = makeWavFile('voice.wav', { sampleRate: 48000, bitDepth: 16, channels: 2, duration: 0.4 });
  const [mp3Out] = await visual['audio-to-mp3'].run({
    ...defaultsFor(visual['audio-to-mp3']),
    files: [wav48],
  });
  assert.ok(mp3Out.name.endsWith('.mp3'));
  const mp3Path = join(dir, mp3Out.name);
  await writeFile(mp3Path, new Uint8Array(await mp3Out.blob.arrayBuffer()));
  const mp3Stream = ffprobe(mp3Path).streams[0];
  assert.equal(Number(mp3Stream.sample_rate), 48000);
  assert.equal(Number(mp3Stream.bit_rate), 320000);
});

test('universal-video-converter refuses incompatible lossless remux instead of silently switching format', async () => {
  const sourceFile = new File([await readFile(fixture)], 'sample.mp4', { type: 'video/mp4' });
  await assert.rejects(
    visual['universal-video-converter'].run({
      ...defaultsFor(visual['universal-video-converter']),
      files: [sourceFile],
      container: 'WebM (.webm)',
      videoCodec: 'Copy original (lossless remux)',
    }),
    /cannot store .* without re-encoding/i,
  );
});

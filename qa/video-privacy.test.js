import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { videoPrivacy } from '../src/engines/video-privacy.js';
import { engineRegistration, engineResult } from '../src/webmcp.js';
import { toolsBySlug } from '../src/catalog.js';

const fixture = fileURLToPath(new URL('./fixtures/test-pattern.mp4', import.meta.url));
const defaults = Object.fromEntries(videoPrivacy.fields.slice(1).map((field) => [field.name, field.default]));
const clean = (file, settings = {}) => videoPrivacy.run({ files: [file], ...defaults, ...settings });
test('WebMCP accepts only switches and keeps the comparison local', async () => {
  const { definition } = engineRegistration(toolsBySlug['video-privacy-cleaner'], videoPrivacy.fields);
  assert.equal(definition.name, 'video_privacy_cleaner');
  assert.deepEqual(Object.keys(definition.inputSchema.properties), Object.keys(defaults));
  assert.ok(Object.values(definition.inputSchema.properties).every((s) => s.type === 'boolean'));
  const outputs = await clean(new File([await readFile(fixture)], 'private.mp4'));
  assert.match(outputs[0].text, /Audio tracks: 1 → 0/);
  assert.equal(outputs[1].name, 'cleaned.mp4');
  assert.equal(engineResult(outputs, true).text, undefined);
  await assert.rejects(clean(undefined), /Choose a local video/);
  await assert.rejects(clean(new File(['invalid'], 'bad.mp4')), /readable/);
});

// Independent demuxer checks. FFmpeg and ffprobe are only used by these tests.
const available = ['ffmpeg', 'ffprobe'].every((bin) => spawnSync(bin, ['-version']).status === 0);
function inspect(path) {
  return JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]),
  );
}
function hashVideo(path) {
  return execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', path, '-map', '0:v:0', '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'],
    { encoding: 'utf8' },
  );
}
for (const ext of ['mp4', 'mov', 'webm', 'mkv']) {
  test(
    ext + ' removes identifying tags and both soundtracks without changing compressed video',
    { skip: !available },
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), 'gumballz-privacy-'));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const path = join(dir, 'source.' + ext);
      const codec = ext === 'webm' ? ['-c:v', 'libvpx-vp9', '-c:a', 'libopus'] : ['-c', 'copy'];
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        fixture,
        '-map',
        '0:v',
        '-map',
        '0:a',
        '-map',
        '0:a',
        ...codec,
        '-metadata',
        'creation_time=2024-06-07T12:34:56Z',
        '-metadata',
        'location=+37.3317-122.0301/',
        '-metadata',
        'make=TestPhone',
        '-metadata',
        'title=PrivateTitle',
        '-metadata:s:a:0',
        'title=PrivateTrack',
        ...(ext === 'mp4' ? ['-movflags', 'use_metadata_tags'] : []),
        path,
      ]);
      const file = new File([await readFile(path)], 'source.' + ext);
      const inputHash = hashVideo(path);
      for (const mode of ['all', 'keepAudio', 'locationOnly']) {
        const [report, output] = await clean(
          file,
          mode === 'all'
            ? {}
            : mode === 'keepAudio'
              ? { remove_audio: false }
              : { remove_audio: false, remove_device: false, remove_dates: false, remove_other: false },
        );
        assert.match(report.text, /GPS and location: (?!none detected).+ → none detected/);
        const target = join(dir, mode + '.' + ext);
        await writeFile(target, new Uint8Array(await output.blob.arrayBuffer()));
        const result = inspect(target);
        assert.equal(hashVideo(target), inputHash);
        assert.equal(result.streams.filter((s) => s.codec_type === 'audio').length, mode === 'all' ? 0 : 2);
        const metadata = JSON.stringify(result);
        assert.doesNotMatch(metadata, /37\.3317|PrivateTrack/);
        if (mode === 'locationOnly') {
          assert.match(metadata, /PrivateTitle/);
          assert.match(metadata, /2024-06-07/);
        } else {
          assert.doesNotMatch(metadata, /PrivateTitle|2024-06-07|TestPhone/);
        }
      }
    },
  );
}

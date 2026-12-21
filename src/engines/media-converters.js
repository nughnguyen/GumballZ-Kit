import { files, flag, number, pick } from './common.js';
import {
  audioFormatKey,
  convertAudioFile,
  convertOrEditVideo,
  videoContainerKey,
} from './media-core.js';

export const universalVideoConverter = {
  fields: [
    files(
      'files',
      'Video files (MP4, MOV, WebM, MKV, MPEG-TS)',
      'video/*,.mp4,.m4v,.mov,.webm,.mkv,.ts,.m2ts,.mts',
      true,
    ),
    pick('container', 'Output container', [
      'MP4 (.mp4)',
      'MOV (.mov)',
      'WebM (.webm)',
      'MKV (.mkv)',
      'MPEG-TS (.ts)',
      'Keep original',
    ]),
    pick('videoCodec', 'Video codec', [
      'Auto (copy if compatible)',
      'Copy original (lossless remux)',
      'H.264 / AVC',
      'H.265 / HEVC',
      'VP9',
      'VP8',
      'AV1',
    ]),
    pick('audioCodec', 'Audio codec', [
      'Auto (copy if compatible)',
      'Copy original (lossless)',
      'AAC',
      'Opus',
      'MP3',
      'FLAC (lossless)',
      'WAV / PCM (lossless)',
      'Remove audio',
    ]),
    pick('quality', 'Video quality (when re-encoding)', [
      'Match source / Very high',
      'High',
      'Medium',
      'Low',
      'Custom bitrate',
    ]),
    number('videoBitrate', 'Custom video bitrate (kbps, 0 = auto)', 0, 0, 100000),
    number('audioBitrate', 'Custom audio bitrate (kbps, 0 = auto)', 0, 0, 512),
    pick('resolution', 'Resolution', [
      'Keep original',
      '4K (2160p)',
      '1440p',
      '1080p',
      '720p',
      '480p',
      '360p',
    ]),
    number('fps', 'Frame rate (0 = keep original)', 0, 0, 120),
    flag('keepMetadata', 'Keep container metadata tags', true),
  ],
  action: 'Convert',
  async run(values, { signal } = {}) {
    const inputFiles = values.files || [];
    if (!inputFiles.length) throw new Error('Choose at least one local video file.');
    const customBitrate = Number(values.videoBitrate) || 0;
    if (values.quality === 'Custom bitrate' && customBitrate <= 0) {
      throw new Error('Enter a custom video bitrate above 0 kbps.');
    }
    const fps = Number(values.fps) || 0;
    if (fps < 0 || fps > 120) throw new Error('Enter a frame rate from 0 to 120.');
    const results = [];
    for (const file of inputFiles) {
      signal?.throwIfAborted();
      const converted = await convertOrEditVideo(
        file,
        {
          containerKey: videoContainerKey(values.container),
          videoCodec: values.videoCodec,
          audioCodec: values.audioCodec,
          quality: values.quality === 'Custom bitrate' ? 'Match source / Very high' : values.quality,
          videoBitrateKbps: customBitrate,
          audioBitrateKbps: Number(values.audioBitrate) || 0,
          resolution: values.resolution,
          fps,
          keepAudio: values.audioCodec !== 'Remove audio',
          keepMetadata: values.keepMetadata !== false,
          suffix: 'converted',
        },
        { signal },
      );
      results.push(...converted);
    }
    return results;
  },
};

export const universalAudioConverter = {
  fields: [
    files(
      'files',
      'Audio or video files',
      'audio/*,video/*,.wav,.flac,.mp3,.m4a,.aac,.ogg,.opus,.webm,.mka,.mkv,.mp4,.mov,.ts',
      true,
    ),
    pick('format', 'Output format', [
      'WAV (.wav, lossless)',
      'FLAC (.flac, lossless)',
      'MP3 (.mp3)',
      'M4A / AAC (.m4a)',
      'OGG / Opus (.ogg)',
      'AAC / ADTS (.aac)',
      'WebM / Opus (.webm)',
      'MKA / Matroska (.mka)',
      'Keep original',
    ]),
    pick('mode', 'Conversion mode', [
      'Auto (copy lossless if compatible)',
      'Copy original only (no re-encode)',
      'Force re-encode',
    ]),
    pick('quality', 'Bitrate (lossy formats)', [
      'Match source / Maximum',
      '320 kbps',
      '256 kbps',
      '192 kbps',
      '128 kbps',
      '96 kbps',
    ]),
    pick('bitDepth', 'Bit depth (WAV / FLAC)', [
      'Match source',
      '16-bit PCM',
      '24-bit PCM',
      '32-bit PCM',
      '32-bit float',
    ]),
    pick('sampleRate', 'Sample rate (Hz)', [
      'Keep original',
      '192000',
      '96000',
      '88200',
      '48000',
      '44100',
      '32000',
      '24000',
      '22050',
      '16000',
    ]),
    pick('channels', 'Channels', ['Keep original', 'Stereo (2 ch)', 'Mono (1 ch)']),
    flag('keepMetadata', 'Keep metadata tags', true),
  ],
  action: 'Convert',
  async run(values, { signal } = {}) {
    const inputFiles = values.files || [];
    if (!inputFiles.length) throw new Error('Choose at least one local audio or video file.');
    const results = [];
    for (const file of inputFiles) {
      signal?.throwIfAborted();
      const converted = await convertAudioFile(
        file,
        {
          formatKey: audioFormatKey(values.format),
          quality: values.quality,
          bitDepth: values.bitDepth,
          sampleRate: values.sampleRate,
          channels: values.channels,
          mode: values.mode,
          keepMetadata: values.keepMetadata !== false,
          suffix: 'converted',
        },
        { signal },
      );
      results.push(...converted);
    }
    return results;
  },
};

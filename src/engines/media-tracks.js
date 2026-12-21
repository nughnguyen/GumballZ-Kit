import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  FlacOutputFormat,
  Input,
  MkvOutputFormat,
  MovOutputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  MpegTsOutputFormat,
  OggOutputFormat,
  Output,
  WavOutputFormat,
  WebMOutputFormat,
} from 'mediabunny';
import { bytes, output, pretty } from './common.js';

function containerForVideo(ext) {
  switch (ext) {
    case 'mov': return { format: new MovOutputFormat({ fastStart: 'in-memory' }), ext: '.mov', mime: 'video/quicktime' };
    case 'webm': return { format: new WebMOutputFormat(), ext: '.webm', mime: 'video/webm' };
    case 'mkv': return { format: new MkvOutputFormat(), ext: '.mkv', mime: 'video/x-matroska' };
    case 'ts': case 'm2ts': case 'mts': return { format: new MpegTsOutputFormat(), ext: '.ts', mime: 'video/mp2t' };
    default: return { format: new Mp4OutputFormat({ fastStart: 'in-memory' }), ext: '.mp4', mime: 'video/mp4' };
  }
}

function containerForAudioCodec(codec) {
  const c = String(codec || '').toLowerCase();
  if (c === 'mp3') return { format: new Mp3OutputFormat(), ext: '.mp3', mime: 'audio/mpeg' };
  if (c === 'flac') return { format: new FlacOutputFormat(), ext: '.flac', mime: 'audio/flac' };
  if (c === 'opus' || c === 'vorbis') return { format: new OggOutputFormat(), ext: '.ogg', mime: 'audio/ogg' };
  if (c.startsWith('pcm')) return { format: new WavOutputFormat(), ext: '.wav', mime: 'audio/wav' };
  if (c === 'aac') return { format: new Mp4OutputFormat({ fastStart: 'in-memory' }), ext: '.m4a', mime: 'audio/mp4' };
  return { format: new MkvOutputFormat(), ext: '.mka', mime: 'audio/x-matroska' };
}

function formatSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(rem, 3)}`;
}

async function copyPackets(track, packetSource, decoderConfig, signal) {
  const sink = new EncodedPacketSink(track);
  let sent = false;
  for await (const packet of sink.packets()) {
    signal?.throwIfAborted();
    await packetSource.add(packet, sent ? undefined : { decoderConfig });
    sent = true;
  }
}

export async function inspectAndExtractVideoTracks(file, options = {}, { signal } = {}) {
  signal?.throwIfAborted();
  const action = options.action || 'Inspect all tracks';
  const trackIndex = Math.max(1, Math.trunc(Number(options.trackNumber) || 1));
  const stem = file.name.replace(/\.[^.]+$/, '');
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const format = await input.getFormat();
    const duration = await input.computeDuration().catch(() => 0);
    const [videoTracks, audioTracks, subtitleTracks] = await Promise.all([
      input.getVideoTracks(),
      input.getAudioTracks(),
      input.getSubtitleTracks ? input.getSubtitleTracks().catch(() => []) : Promise.resolve([]),
    ]);

    const summary = {
      file: file.name,
      container: format.name,
      durationSeconds: Number(duration.toFixed(3)),
      videoTracks: videoTracks.map((t, i) => ({
        index: i + 1,
        codec: t.codec,
        width: t.displayWidth,
        height: t.displayHeight,
        rotation: t.rotation,
        language: t.languageCode || 'und',
        name: t.name || null,
      })),
      audioTracks: audioTracks.map((t, i) => ({
        index: i + 1,
        codec: t.codec,
        sampleRate: t.sampleRate,
        channels: t.numberOfChannels,
        language: t.languageCode || 'und',
        name: t.name || null,
      })),
      subtitleTracks: subtitleTracks.map((t, i) => ({
        index: i + 1,
        codec: t.codec || 'text',
        language: t.languageCode || 'und',
        name: t.name || null,
      })),
    };

    if (action === 'Inspect all tracks') {
      const lines = [
        `${file.name} · ${format.name} · ${duration.toFixed(2)} s · ${bytes(file.size)}`,
        '',
        `Video tracks (${summary.videoTracks.length}):`,
        ...(summary.videoTracks.length
          ? summary.videoTracks.map((t) => `  #${t.index}: ${t.codec} · ${t.width}×${t.height}${t.rotation ? ` · rot ${t.rotation}°` : ''} · lang ${t.language}${t.name ? ` · "${t.name}"` : ''}`)
          : ['  (none)']),
        '',
        `Audio tracks (${summary.audioTracks.length}):`,
        ...(summary.audioTracks.length
          ? summary.audioTracks.map((t) => `  #${t.index}: ${t.codec} · ${t.sampleRate.toLocaleString()} Hz · ${t.channels} ch · lang ${t.language}${t.name ? ` · "${t.name}"` : ''}`)
          : ['  (none)']),
        '',
        `Subtitle tracks (${summary.subtitleTracks.length}):`,
        ...(summary.subtitleTracks.length
          ? summary.subtitleTracks.map((t) => `  #${t.index}: ${t.codec} · lang ${t.language}${t.name ? ` · "${t.name}"` : ''}`)
          : ['  (none)']),
      ];
      const [jsonOut] = output(`${stem}-tracks.json`, pretty(summary), 'application/json');
      return [{ ...jsonOut, text: lines.join('\n') }];
    }

    if (action === 'Extract audio track (lossless)') {
      if (!audioTracks.length) throw new Error('This file contains no audio tracks.');
      if (trackIndex > audioTracks.length) {
        throw new Error(`Audio track #${trackIndex} does not exist. This file has ${audioTracks.length} audio track(s).`);
      }
      const chosen = audioTracks[trackIndex - 1];
      const cfg = await chosen.getDecoderConfig();
      const spec = containerForAudioCodec(chosen.codec);
      const target = new BufferTarget();
      const out = new Output({ format: spec.format, target });
      const aSource = new EncodedAudioPacketSource(chosen.codec);
      out.addAudioTrack(aSource, { languageCode: chosen.languageCode || undefined });
      await out.start();
      await copyPackets(chosen, aSource, cfg, signal);
      aSource.close();
      await out.finalize();
      const blob = new Blob([target.buffer], { type: spec.mime });
      return [{
        name: `${stem}-audio-track-${trackIndex}${spec.ext}`,
        blob,
        preview: true,
        text: `Extracted audio track #${trackIndex} (${chosen.codec}, ${chosen.sampleRate.toLocaleString()} Hz, ${chosen.channels} ch, lang ${chosen.languageCode || 'und'}) losslessly without re-encoding · ${bytes(blob.size)}`,
      }];
    }

    if (action === 'Extract video only (lossless)') {
      if (!videoTracks.length) throw new Error('This file contains no video tracks.');
      const chosen = videoTracks[Math.min(trackIndex, videoTracks.length) - 1];
      const cfg = await chosen.getDecoderConfig();
      const spec = containerForVideo(ext);
      const target = new BufferTarget();
      const out = new Output({ format: spec.format, target });
      const vSource = new EncodedVideoPacketSource(chosen.codec);
      out.addVideoTrack(vSource, { rotation: chosen.rotation });
      await out.start();
      await copyPackets(chosen, vSource, cfg, signal);
      vSource.close();
      await out.finalize();
      const blob = new Blob([target.buffer], { type: spec.mime });
      return [{
        name: `${stem}-video-only${spec.ext}`,
        blob,
        preview: true,
        text: `Extracted video track (${chosen.codec}, ${chosen.displayWidth}×${chosen.displayHeight}) losslessly without re-encoding · ${bytes(blob.size)}`,
      }];
    }

    if (action === 'Keep selected audio track only (lossless remux)') {
      if (!videoTracks.length) throw new Error('This file contains no video tracks.');
      if (!audioTracks.length) throw new Error('This file contains no audio tracks to select.');
      if (trackIndex > audioTracks.length) {
        throw new Error(`Audio track #${trackIndex} does not exist. This file has ${audioTracks.length} audio track(s).`);
      }
      const vTrack = videoTracks[0];
      const aTrack = audioTracks[trackIndex - 1];
      const [vCfg, aCfg] = await Promise.all([vTrack.getDecoderConfig(), aTrack.getDecoderConfig()]);
      const spec = containerForVideo(ext);
      const target = new BufferTarget();
      const out = new Output({ format: spec.format, target });
      const vSource = new EncodedVideoPacketSource(vTrack.codec);
      const aSource = new EncodedAudioPacketSource(aTrack.codec);
      out.addVideoTrack(vSource, { rotation: vTrack.rotation });
      out.addAudioTrack(aSource, { languageCode: aTrack.languageCode || undefined });
      await out.start();
      await copyPackets(vTrack, vSource, vCfg, signal);
      await copyPackets(aTrack, aSource, aCfg, signal);
      vSource.close();
      aSource.close();
      await out.finalize();
      const blob = new Blob([target.buffer], { type: spec.mime });
      return [{
        name: `${stem}-track-${trackIndex}${spec.ext}`,
        blob,
        preview: true,
        text: `Remuxed video (${vTrack.codec}) + audio track #${trackIndex} (${aTrack.codec}, lang ${aTrack.languageCode || 'und'}) losslessly without re-encoding · ${bytes(blob.size)}`,
      }];
    }

    // Extract subtitle track
    if (!subtitleTracks.length) {
      throw new Error('This container has no embedded subtitle tracks.');
    }
    if (trackIndex > subtitleTracks.length) {
      throw new Error(`Subtitle track #${trackIndex} does not exist. This file has ${subtitleTracks.length} subtitle track(s).`);
    }
    const subTrack = subtitleTracks[trackIndex - 1];
    if (typeof subTrack.exportToText === 'function') {
      const text = await subTrack.exportToText();
      const isVtt = /^WEBVTT/i.test(text.trim());
      const subExt = isVtt ? '.vtt' : '.srt';
      return output(`${stem}-sub-${trackIndex}${subExt}`, text, isVtt ? 'text/vtt' : 'application/x-subrip');
    }
    // Fallback: iterate raw subtitle packets as UTF-8 text cues.
    const decoder = new TextDecoder('utf-8');
    const sink = new EncodedPacketSink(subTrack);
    const cues = [];
    let idx = 1;
    for await (const packet of sink.packets()) {
      signal?.throwIfAborted();
      const body = decoder.decode(packet.data).trim();
      if (!body) continue;
      cues.push(`${idx++}\n${formatSrtTime(packet.timestamp)} --> ${formatSrtTime(packet.timestamp + Math.max(0.5, packet.duration))}\n${body}`);
    }
    if (!cues.length) throw new Error('No text cues could be extracted from that subtitle track.');
    const srt = cues.join('\n\n') + '\n';
    return output(`${stem}-sub-${trackIndex}.srt`, srt, 'application/x-subrip');
  } finally {
    input.dispose();
  }
}

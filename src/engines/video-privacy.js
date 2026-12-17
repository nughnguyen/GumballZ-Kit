import { files, flag, bytes } from './common.js';

const groups = {
  remove_location: 'GPS and location',
  remove_dates: 'Creation and recording dates',
  remove_device: 'Device and software',
  remove_other: 'Other tags and artwork',
};

function group(key) {
  const name = key.toLowerCase();
  if (/gps|location|latitude|longitude|altitude|coordinates|iso6709|geotag|©xyz|^loci$/.test(name))
    return 'remove_location';
  if (/creation|date|timestamp|timecode|^time$|year|©day|^tdrc$/.test(name)) return 'remove_dates';
  if (
    /make|model|device|camera|serial|lens|firmware|software|encoder|encoded_by|manufacturer|©(mak|mod|too|swr)/.test(
      name,
    )
  )
    return 'remove_device';
  return 'remove_other';
}

function filteredTags(tags, options) {
  const keep = ([key]) => !options[group(key)];
  const { raw, ...normalized } = tags;
  return {
    creationTime: null,
    ...Object.fromEntries(Object.entries(normalized).filter(keep)),
    raw: Object.fromEntries(Object.entries(raw || {}).filter(keep)),
  };
}

function summarize(tags) {
  const { raw, ...normalized } = tags;
  const keys = [
    ...new Set([...Object.keys(raw || {}), ...Object.keys(normalized).filter((key) => normalized[key] != null)]),
  ];
  return Object.fromEntries(Object.keys(groups).map((id) => [id, keys.filter((key) => group(key) === id)]));
}

async function cleanVideo(options, { signal } = {}) {
  const file = options.files?.[0];
  if (!file) throw new Error('Choose a local video.');
  if (!options.remove_audio && !Object.keys(groups).some((id) => options[id]))
    throw new Error('Select something to remove.');
  const {
    Input,
    Output,
    BlobSource,
    BufferTarget,
    Conversion,
    MP4,
    QTFF,
    WEBM,
    MATROSKA,
    Mp4OutputFormat,
    MovOutputFormat,
    WebMOutputFormat,
    MkvOutputFormat,
  } = await import('mediabunny');
  const formats = [MP4, QTFF, WEBM, MATROSKA];
  const open = (blob) => new Input({ source: new BlobSource(blob), formats });
  // Conversion normally carries over track titles independently of file tags.
  class CleanOutput extends Output {
    addVideoTrack(source, metadata) {
      return super.addVideoTrack(source, { ...metadata, name: undefined });
    }
    addAudioTrack(source, metadata) {
      return super.addAudioTrack(source, { ...metadata, name: undefined });
    }
  }
  const input = open(file);
  let check;
  try {
    const format = await input.getFormat().catch(() => null);
    if (!format) throw new Error('Choose a readable MP4, MOV, WebM or MKV video.');
    const videos = await input.getVideoTracks();
    const audio = await input.getAudioTracks();
    if (!videos.length) throw new Error('No video track found.');
    const original = await input.getMetadataTags();
    const tags = filteredTags(original, options);
    const isoOptions = { metadataFormat: 'mdta' };
    const container =
      format === MP4
        ? new Mp4OutputFormat(isoOptions)
        : format === QTFF
          ? new MovOutputFormat(isoOptions)
          : format === WEBM
            ? new WebMOutputFormat()
            : new MkvOutputFormat();
    const target = new BufferTarget();
    const output = new CleanOutput({ format: container, target });
    const conversion = await Conversion.init({
      input,
      output,
      tags,
      audio: { discard: options.remove_audio },
      copy: { mode: 'forced', shiftTolerance: Infinity },
      showWarnings: false,
    });
    if (
      !conversion.isValid ||
      conversion.discardedTracks.some(
        ({ track }) => track.type === 'video' || (track.type === 'audio' && !options.remove_audio),
      )
    ) {
      throw new Error(
        'Cannot copy every requested video or audio track without re-encoding. Try another source file.',
      );
    }
    const cancel = () => {
      void conversion.cancel();
    };
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    signal?.throwIfAborted();
    const blob = new Blob([target.buffer], { type: container.mimeType });
    check = open(blob);
    const afterAudio = await check.getAudioTracks();
    const afterVideo = await check.getVideoTracks();
    if (afterVideo.length !== videos.length || afterAudio.length !== (options.remove_audio ? 0 : audio.length))
      throw new Error('Track verification failed. No export was saved.');
    const before = summarize(original);
    const after = summarize(await check.getMetadataTags());
    const list = (keys) =>
      keys.length
        ? keys
            .slice(0, 12)
            .map((k) => k.slice(0, 70))
            .join(', ') + (keys.length > 12 ? ' …' : '')
        : 'none detected';
    if (Object.keys(groups).some((id) => options[id] && after[id].length))
      throw new Error('Some selected metadata is still present. Try removing all metadata categories.');
    const report = [
      'Before → After',
      'Size: ' + bytes(file.size) + ' → ' + bytes(blob.size),
      'Video tracks: ' + videos.length + ' → ' + afterVideo.length + ' (no re-encoding)',
      'Audio tracks: ' + audio.length + ' → ' + afterAudio.length,
      ...Object.entries(groups).map(([id, label]) => label + ': ' + list(before[id]) + ' → ' + list(after[id])),
      '',
      'Comparison covers recognized container tags. Track titles and non-audio/video streams are omitted. Some tags may be renamed or unsupported. Technical headers, the Mediabunny writer name and data inside encoded frames can remain.',
    ].join('\n');
    return [{ text: report }, { name: 'cleaned' + container.fileExtension, blob }];
  } finally {
    check?.dispose();
    input.dispose();
  }
}

export const videoPrivacy = {
  fields: [
    files(
      'files',
      'Local video (MP4, MOV, WebM or MKV)',
      'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv',
    ),
    flag('remove_audio', 'Remove all audio tracks', true),
    ...Object.entries(groups).map(([id, label]) =>
      flag(id, 'Remove ' + (id === 'remove_location' ? label : label.toLowerCase()), true),
    ),
  ],
  action: 'Remove selected',
  preset: {
    label: 'Remove everything',
    values: { remove_audio: true, ...Object.fromEntries(Object.keys(groups).map((id) => [id, true])) },
  },
  run: cleanVideo,
};

import reference from '../qa/reference-catalog.json' with { type: 'json' };
import { communityCatalog } from './community-catalog.js';

export const categories = {
  images: ['Images', 'Edit, convert and optimize images.', '#6883ff'],
  pdf: ['PDF', 'Merge, split, organize, sign and convert documents.', '#ff7465'],
  data: ['Data', 'Explore, clean and convert CSV and JSON.', '#b5f244'],
  developer: ['Developer', 'Formatters, encoders and generators for code.', '#beacff'],
  text: ['Text', 'Write, clean, count and transform text.', '#ffd84d'],
  design: ['Design', 'Work with color, typography, SVG and CSS.', '#ff94cc'],
  files: ['Files', 'Inspect, rename, compare and archive files.', '#5ce2a4'],
  utilities: ['Utilities', 'Convert units, calculate values and generate codes.', '#ffac62'],
  business: ['Business', 'Create documents and run business calculations.', '#f6bc83'],
  social: ['Social', 'Format copy and images for social platforms.', '#efaddd'],
  security: ['Security', 'Generate passwords, hash files and encrypt data.', '#71dbce'],
  media: ['Media', 'Work with audio and video directly in your browser.', '#93d6ff'],
};

export const quickActions = [
  'photo-editor', 'image-compress', 'image-convert', 'pdf-merge', 'pdf-split',
  'pdf-compress', 'csv-studio', 'json-formatter', 'password-generator',
  'unit-converter', 'zip-create', 'word-counter',
];

const bySlug = new Map();
const descriptions = {
  'csv-chart': 'Plot CSV bar charts or a numeric heatmap from pasted data or a local table.',
  'json-flatten': 'Flatten nested JSON into dot-path keys or JSON Pointers.',
  'json-unflatten': 'Rebuild nested JSON from dot-path keys or JSON Pointers.',
  'unicode-inspector': 'Inspect code points, UTF-8 bytes, UTF-16 code units and character types.',
  'audio-trimmer': 'Cut a section of audio while keeping the original format and quality unless you choose another',
  'extract-audio': 'Extract a video soundtrack losslessly when possible, or save in your chosen audio format',
  'video-trim': 'Cut a clip out of a video losslessly at keyframes or re-encode frame-accurately in the original format',
  'mute-video': 'Remove audio from a video without re-encoding the video track',
  'video-converter': 'Convert or losslessly remux video between MP4, WebM, MOV, MKV and MPEG-TS',
};
export const byCategory = Object.fromEntries(Object.entries(reference).map(([category, items]) =>
  [category, [...items, ...(communityCatalog[category] ?? [])].map(item =>
    descriptions[item.slug] ? { ...item, description: descriptions[item.slug] } : item)],
));
for (const items of Object.values(byCategory)) {
  for (const item of items) bySlug.set(item.slug, item);
}

export const toolsBySlug = Object.fromEntries(bySlug);
export const allTools = [...bySlug.values()];
export const toolUrl = slug => `/tools/${slug}/`;

export function suggestions(file) {
  const name = file.name.toLowerCase();
  if (/\.(gql|graphql)$/.test(name)) return ['graphql-formatter'];
  if (name.endsWith('.cards.json')) return ['flashcard-studio', 'json-formatter'];
  if (/\.(glb|obj|stl)$/.test(name)) return ['3d-model-viewer', 'file-inspector'];
  if (/\.hei[cf]s?$/.test(name) || /^image\/hei[cf]/.test(file.type)) return ['heic-converter', 'image-ocr', 'image-resize'];
  if (/\.tiff?$/.test(name)) return ['tiff-converter', 'image-convert', 'image-ocr'];
  if (/\.(qoi|jxl)$/.test(name)) return ['image-convert', 'image-resize', 'image-ocr'];
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg|bmp|ico)$/.test(name)) {
    return ['photo-editor', 'image-object-remover', 'image-compress', 'image-convert', 'image-resize'];
  }
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    return ['pdf-viewer', 'pdf-doc-signer', 'pdf-visual-redactor', 'pdf-digital-signer', 'document-viewer', 'pdf-merge', 'pdf-compress'];
  }
  if (/\.(docx|xlsx|pptx)$/.test(name)) {
    return ['document-viewer', 'file-inspector'];
  }
  if (/\.(eml|mbox)$/.test(name) || file.type === 'message/rfc822') {
    return ['email-viewer', 'file-inspector'];
  }
  if (/\.(tar|tgz|gz)$/.test(name)) {
    return ['tar-browser', 'file-inspector'];
  }
  if (/\.(ofx|qfx|qif|sta|mt940)$/.test(name)) return ['bank-statement-converter', 'file-inspector'];
  if (name.endsWith('.ipynb')) return ['jupyter-notebook-converter', 'json-formatter'];
  if (name.endsWith('.epub')) return ['epub-reader-converter', 'zip-browser'];
  if (/\.(msg|tnef)$/.test(name) || name === 'winmail.dat') return ['msg-tnef-opener', 'file-inspector'];
  if (/\.(dxf|gcode|gco|nc)$/.test(name)) return ['cad-gcode-inspector', 'file-inspector'];
  if (/\.(dcm|dicom)$/.test(name)) return ['dicom-metadata-viewer', 'file-inspector'];
  if (name.endsWith('.parquet')) return ['parquet-arrow-inspector', 'file-inspector'];
  if (name.endsWith('.cube')) return ['image-lut-applier', 'file-inspector'];
  if (/\.(gpx|geojson)$/.test(name)) return ['geojson-gpx-map-suite', 'gpx-to-geojson', 'geojson-validator'];
  if (/\.(jsonl|ndjson)$/.test(name)) return ['llm-jsonl-dataset-toolkit', 'jsonl-to-json', 'jsonl-to-csv', 'json-formatter'];
  if (/\.json$/.test(name) || file.type === 'application/json') {
    return ['json-formatter', 'json-validator', 'json-to-csv'];
  }
  if (/\.toml$/.test(name)) return ['toml-validator', 'toml-formatter', 'toml-to-json'];
  if (/\.(csv|tsv)$/.test(name)) return ['csv-studio', 'csv-cleaner', 'csv-to-json'];
  if (file.type.startsWith('audio/') || /\.(wav|mp3|ogg|opus|flac|m4a|aac|mka)$/.test(name)) {
    return ['universal-audio-converter', 'audio-trimmer', 'audio-converter', 'audio-waveform', 'file-inspector'];
  }
  if (/\.(mp4|m4v|webm|mov|mkv|ts|m2ts|mts)$/.test(name) || ['video/mp4','video/quicktime','video/webm','video/x-matroska','video/mp2t'].includes(file.type)) {
    return ['universal-video-converter', 'universal-audio-converter', 'video-privacy-cleaner', 'video-trim', 'video-to-gif', 'file-inspector'];
  }
  if (file.type.startsWith('video/')) {
    return ['universal-video-converter', 'video-trim', 'video-to-gif', 'video-frames', 'file-inspector'];
  }
  if (name.endsWith('.zip')) return ['zip-browser', 'zip-tool', 'file-inspector'];
  if (/\.(pem|crt|cer|der|csr)$/.test(name)) return ['x509-cert-decoder', 'pgp-message-tool', 'file-inspector'];
  if (name.endsWith('.har')) return ['har-log-analyzer', 'json-formatter', 'file-inspector'];
  if (/\.(env|ini)$/.test(name) || name === '.env') return ['env-config-validator', 'text-cleaner'];
  if (/\.(tex|latex)$/.test(name)) return ['latex-editor', 'word-counter', 'text-cleaner'];
  if (/\.(txt|md|log)$/.test(name)) return ['har-log-analyzer', 'word-counter', 'markdown-editor', 'text-cleaner'];
  return ['file-inspector', 'file-hash', 'zip-create', 'base64'];
}

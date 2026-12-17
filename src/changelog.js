// One entry per UTC day, newest first. Only list slugs on the day they were added.
export const changelog = [
  {
    date: '2026-12-16',
    title: 'Video privacy and a home for release notes',
    notes: [
      'Remove sound, location, dates and device tags from supported videos without re-encoding. Compare the original and exported metadata before sharing.',
      'Settings now keeps a history of new tools, improvements and fixes.',
      'Contributor instructions now require a changelog update and coverage check before every push.',
    ],
    tools: ['video-privacy-cleaner'],
  },
  {
    date: '2026-12-15',
    title: 'Study tools, photo repairs and tool requests',
    notes: [
      'Plot functions, study flashcards, plan debt payments and check travel dates. Document Scanner can whiten paper, and CSV Charts can draw heatmaps.',
      'Image Object Remover now blends nearby texture to reduce square patches. PDF Watermark Remover lets you select individual stamps and watermark annotations.',
      'Request a tool from the sidebar or an empty search. WebMCP agents can draft GitHub issues for you to review before posting.',
    ],
    tools: [
      'image-object-remover', 'pdf-watermark-remover', 'regression-calculator', 'probability-distributions',
      'graphql-formatter', 'svg-motion-generator', 'word-cloud', 'citation-generator', 'function-plotter',
      'matrix-vector-calculator', 'flashcard-studio', 'quiz-maker', 'worksheet-generator', 'visa-days-counter',
      'debt-payoff-planner',
    ],
  },
  {
    date: '2026-12-09',
    title: 'LaTeX and scientific calculations',
    notes: ['Write and preview LaTeX, or work through scientific calculations in a dedicated workspace. Both tools support WebMCP.'],
    tools: ['latex-editor', 'scientific-calculator-pro'],
  },
  {
    date: '2026-12-08',
    title: 'WebMCP requests can wait for your input',
    notes: ['Agents can keep working while you select a file or review a request. Failed calls now return an explicit error.'],
  },
  {
    date: '2026-12-05',
    title: 'Easier image browsing and browser choice',
    notes: [
      'Use the arrow keys to browse images and pan across large previews.',
      'Image browsing got keyboard and panning support refinements.',
    ],
  },
  {
    date: '2026-12-04',
    title: 'A new name and 164 more tools',
    notes: [
      'The project became GumballZ. This release added local text recognition, layered image editing, PDF layer inspection, multipage TIFF export and more.',
      'Share previews and a guide for AI agents made tools easier to discover.',
    ],
    tools: [
      // images
      'image-auto-trim', 'image-compress-to-size', 'png-chunk-inspector', 'png-validator',
      'png-alpha-channel', 'apng-maker', 'apng-extract-frames', 'heic-converter',
      'image-ocr', 'tiff-converter', 'mozjpeg-optimizer', 'png-lossless-optimizer',
      'image-palette-reducer', 'image-pad-square', 'image-histogram', 'png-dpi-editor',
      'image-vectorizer', 'image-perspective-crop', 'document-scanner', 'image-color-background-remover',
      'person-background-remover', 'image-layer-editor',
      // data
      'json-to-jsonl', 'jsonl-to-json', 'csv-to-jsonl', 'jsonl-to-csv',
      'jsonc-to-json', 'json5-to-json', 'json-repair', 'json-canonicalize',
      'csv-transpose', 'csv-extract-columns', 'csv-column-redactor', 'csv-pivot',
      'csv-unpivot', 'csv-join', 'csv-to-markdown', 'csv-to-html',
      'csv-to-xml', 'csv-to-yaml', 'json-pointer', 'json-patch',
      'json-merge-patch', 'json-structural-diff', 'json-stats', 'json-paths-list',
      'json-redactor', 'json-schema-validator', 'xml-to-json', 'json-to-xml',
      'geojson-validator', 'geojson-bounds', 'geojson-precision', 'json-to-markdown-table',
      'yaml-to-csv', 'csv-to-xlsx', 'xlsx-to-csv', 'xlsx-split-sheets',
      'sqlite-playground', 'sqlite-viewer', 'csv-compare-by-key', 'csv-append-by-header',
      'csv-split-by-value', 'csv-dedupe-by-column', 'csv-to-vcard', 'vcard-to-csv',
      'vcard-merge', 'vcard-split', 'csv-to-ics', 'ics-to-csv',
      'csv-to-geojson', 'geojson-to-csv', 'gpx-to-geojson', 'kml-to-geojson',
      'geojson-to-wkt', 'wkt-to-geojson', 'benchmark-comparison',
      // developer
      'cron-expression-parser', 'token-counter', 'cron-next-run-calculator', 'crontab-checker',
      'toml-validator', 'toml-formatter', 'toml-to-json', 'json-to-toml',
      'xpath-tester', 'sitemap-generator', 'xml-sitemap-validator', 'heading-hierarchy',
      'social-meta-validator', 'breadcrumb-schema-auditor', 'resource-hints-generator', 'llms-txt-generator',
      'url-normalizer', 'javascript-formatter', 'javascript-minifier', 'ulid-generator',
      'robots-txt-generator', 'robots-txt-tester', 'seo-meta-tag-generator', 'json-ld-builder',
      'json-ld-checker', 'serp-snippet-preview', 'json-code-generator', 'phone-number-parser',
      'iban-validator', 'mac-address-parser',
      // design
      'css-filter-generator', 'css-gradient-text-generator', '3d-model-viewer', 'mermaid-diagram-editor',
      'sequence-diagram-generator', 'flexbox-generator', 'css-grid-generator', 'css-clip-path-generator',
      // text
      'subtitle-time-shifter', 'srt-to-vtt', 'vtt-to-srt', 'subtitle-to-text',
      'subtitle-fps-retime', 'readability-score', 'keyword-density',
      // pdf
      'base64-to-pdf', 'pdf-verify-signatures', 'pdf-layers', 'pdf-repair',
      'pdf-linearize', 'pdf-add-blank-page', 'pdf-page-labels', 'pdf-attach-files',
      'pdf-export-annotations', 'pdf-to-markdown', 'pdf-ocr-to-text', 'pdf-ocr-searchable',
      'pdf-to-docx', 'pdf-to-pptx', 'pdf-duplex-collate', 'pdf-form-filler',
      'pdf-form-creator', 'pdf-bookmarks-export', 'pdf-bookmarks-editor', 'pdf-split-by-bookmark',
      'pdf-remove-annotations', 'pdf-to-csv', 'pdf-to-bmp', 'pdf-to-tiff',
      'tiff-to-pdf', 'pdf-to-cbz', 'cbz-to-pdf', 'pdf-color-adjust',
      'pdf-to-xlsx', 'xlsx-to-pdf',
      // utilities
      'time-unit-converter', 'fuel-economy-converter', 'grade-calculator', 'gpa-calculator',
      'random-team-maker',
      // business
      'meeting-cost-calculator',
      // media
      'audio-to-mp3', 'audio-bpm-detector', 'audio-noise-gate', 'video-burn-subtitles',
      'video-replace-audio', 'video-joiner',
    ],
  },
  {
    date: '2026-12-03',
    title: 'The first 546 tools',
    notes: [
      'The toolbox started with 546 browser-local tools across 12 categories, including interactive PDF and CSV workspaces.',
      'WebMCP gave browser agents a way to find and run tools in the same workspace.',
    ],
  },
];

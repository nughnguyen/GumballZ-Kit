const loaders = {
  study: () => import('./engines/study.js').then(module => module.study),
  visual: () => import('./engines/visual.js').then(module => module.visual),
  pdf: () => import('./engines/pdf.js').then(module => module.pdf),
  calculators: () => import('./engines/calculators.js').then(module => module.calculators),
  filesSecurity: () => import('./engines/files-security.js').then(module => module.filesSecurity),
  data: () => import('./engines/data.js').then(module => module.data),
  text: () => import('./engines/text.js').then(module => module.textTools),
  developer: () => import('./engines/developer.js').then(module => module.developer),
  design: () => import('./engines/design.js').then(module => module.design),
  devSecurityGroup1: () => import('./engines/dev-security-group1.js').then(module => module.devSecurityGroup1),
  devWorkbenchGroup1: () => import('./engines/dev-workbench-group1.js').then(module => module.devWorkbenchGroup1),
  dataFormatsGroup2: () => import('./engines/data-formats-group2.js').then(module => module.dataFormatsGroup2),
  fileInspectorsGroup2: () => import('./engines/file-inspectors-group2.js').then(module => module.fileInspectorsGroup2),
  pdfPrintGroup3: () => import('./engines/pdf-print-group3.js').then(module => module.pdfPrintGroup3),
  mediaAudioGroup4: () => import('./engines/media-audio-group4.js').then(module => module.mediaAudioGroup4),
  imageProGroup4: () => import('./engines/image-pro-group4.js').then(module => module.imageProGroup4),
  productivityCareerGroup5: () => import('./engines/productivity-career-group5.js').then(module => module.productivityCareerGroup5),
};

const categoryEngines = {
  business: 'calculators', data: 'data', design: 'design', developer: 'developer',
  files: 'filesSecurity', images: 'visual', media: 'visual', pdf: 'pdf',
  security: 'filesSecurity', social: 'visual', text: 'text', utilities: 'calculators',
};
const specialCases = Object.fromEntries(Object.entries({
  study: ['regression-calculator', 'probability-distributions', 'graphql-formatter', 'svg-motion-generator', 'word-cloud', 'citation-generator', 'debt-payoff-planner', 'function-plotter', 'matrix-vector-calculator', 'quiz-maker', 'worksheet-generator', 'visa-days-counter'],
  visual: [
    'background-generator','batch-images','color-blindness-simulator','css-noise-generator',
    'css-pattern-generator','exif-remover','exif-viewer','font-inspector','font-pairing',
    'mesh-gradient-generator','noise-texture-generator','pattern-generator','svg-inspector',
    'svg-optimizer','svg-to-png','svg-tools',
  ],
  text: ['caption-formatter','diff-checker','hashtag-formatter','line-break-formatter','social-character-counter','thread-splitter'],
  data: ['json-escape','json-flatten','json-minifier','json-path','json-sort-keys','json-to-typescript','json-unescape','json-unflatten'],
  filesSecurity: ['hash-generator','jwt-decoder','jwt-generator'],
  devSecurityGroup1: ['password-kdf-hasher','password-strength-analyzer','x509-cert-decoder','pgp-message-tool','bip39-mnemonic-tool','extended-hash-suite','csp-security-headers','cors-oauth-sri-toolkit'],
  devWorkbenchGroup1: ['encoding-recipe-workbench','docker-run-to-compose','jq-jmespath-playground','har-log-analyzer','env-config-validator'],
  dataFormatsGroup2: ['bank-statement-converter','kindle-clippings-converter','whatsapp-chat-analyzer','jupyter-notebook-converter','rag-text-chunker','llm-jsonl-dataset-toolkit'],
  fileInspectorsGroup2: ['epub-reader-converter','msg-tnef-opener','cad-gcode-inspector','dicom-metadata-viewer','parquet-arrow-inspector'],
  pdfPrintGroup3: ['pdf-poster-splitter','pdf-zine-imposer','pdf-split-halves','pdf-sanitizer','pdf-preflight-accessibility','pdf-multi-search'],
  mediaAudioGroup4: ['audio-id3-tag-editor','audio-loudness-meter','video-watermark','video-reverse-loop','video-contact-sheet'],
  imageProGroup4: ['image-collage-maker','passport-photo-sheet','image-lut-applier','image-tone-curves','image-dithering','image-steganography-blurhash'],
  productivityCareerGroup5: ['resume-cover-letter-builder','email-signature-generator','visual-diagram-builder','geojson-gpx-map-suite'],
}).flatMap(([engine, slugs]) => slugs.map(slug => [slug, engine])));

const workspaces = {
  'flashcard-studio': () => import('./flashcard-studio.jsx').then(module => ({ Component: module.FlashcardStudio })),
  'image-object-remover': () => import('./object-remover.jsx').then(module => ({ Component: module.ObjectRemover })),
  '3d-model-viewer': () => import('./model-workspace.jsx').then(module => ({ Component: module.ModelWorkspace })),
  'image-layer-editor': () => import('./image-layer-workspace.jsx').then(module => ({ Component: module.ImageLayerWorkspace })),
  'csv-studio': () => import('./csv-studio.jsx').then(module => ({ Component: module.CsvStudio })),
  'json-formatter': () => import('./json-studio.jsx').then(module => ({ Component: module.JsonStudio })),
  'json-studio': () => import('./json-studio.jsx').then(module => ({ Component: module.JsonStudio })),
  'keyboard-tester': () => import('./keyboard-tester.jsx').then(module => ({ Component: module.KeyboardTester })),
  'latex-editor': () => import('./latex-editor.jsx').then(module => ({ Component: module.LatexEditor })),
  'scientific-calculator-pro': () => import('./scientific-calculator-pro.jsx').then(module => ({ Component: module.ScientificCalculatorPro })),
  'pdf-viewer': () => import('./pdf-workspace.jsx').then(module => ({ Component: module.PdfReader })),
  'pdf-presentation': () => import('./pdf-workspace.jsx').then(module => ({ Component: module.PdfReader })),
  'pdf-editor': () => import('./pdf-editor.jsx').then(module => ({ Component: module.PdfEditor })),
  'pdf-studio': () => import('./pdf-editor.jsx').then(module => ({ Component: module.PdfEditor })),
  'pdf-organizer': () => import('./pdf-workspace.jsx').then(module => ({ Component: module.PdfOrganizer })),
  'pdf-reorder': () => import('./pdf-workspace.jsx').then(module => ({ Component: module.PdfOrganizer })),
  'pdf-doc-signer': () => import('./pdf-doc-signer.jsx').then(module => ({ Component: module.PdfDocSigner })),
  'pdf-visual-redactor': () => import('./pdf-visual-redactor.jsx').then(module => ({ Component: module.PdfVisualRedactor })),
  'document-viewer': () => import('./document-viewer.jsx').then(module => ({ Component: module.DocumentViewer })),
  'email-viewer': () => import('./email-viewer.jsx').then(module => ({ Component: module.EmailViewer })),
  'device-keycode-inspector': () => import('./device-keycode-inspector.jsx').then(module => ({ Component: module.DeviceKeycodeInspector })),
  'instrument-tuner': () => import('./audio-studio-group4.jsx').then(module => ({ Component: module.InstrumentTuner })),
  'text-to-speech-studio': () => import('./audio-studio-group4.jsx').then(module => ({ Component: module.TextToSpeechStudio })),
  'local-whiteboard': () => import('./productivity-workspaces-group5.jsx').then(module => ({ Component: module.LocalWhiteboard })),
  'kanban-board': () => import('./productivity-workspaces-group5.jsx').then(module => ({ Component: module.KanbanBoard })),
  'habit-tracker': () => import('./productivity-workspaces-group5.jsx').then(module => ({ Component: module.HabitTracker })),
  'typing-speed-test': () => import('./productivity-workspaces-group5.jsx').then(module => ({ Component: module.TypingSpeedTest })),
  'teleprompter': () => import('./utility-workspaces-group5.jsx').then(module => ({ Component: module.TeleprompterStudio })),
  'mic-camera-tester': () => import('./utility-workspaces-group5.jsx').then(module => ({ Component: module.MicCameraTester })),
  'barcode-qr-scanner': () => import('./utility-workspaces-group5.jsx').then(module => ({ Component: module.BarcodeQrScanner })),
};

export async function loadEngine(tool) {
  if (workspaces[tool.slug]) return workspaces[tool.slug]();
  return (await loaders[specialCases[tool.slug] || categoryEngines[tool.category]]?.())?.[tool.slug];
}

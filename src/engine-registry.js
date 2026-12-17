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
};

export async function loadEngine(tool) {
  if (workspaces[tool.slug]) return workspaces[tool.slug]();
  return (await loaders[specialCases[tool.slug] || categoryEngines[tool.category]]?.())?.[tool.slug];
}

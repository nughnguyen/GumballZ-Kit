# GumballZ browser verification

The reference was inspected in Chromium through the machine's shared browser. Its category pages list 546 distinct tool URLs. The inventory is in [reference-catalog.json](reference-catalog.json). The original JSON formatter, image converter, and PDF merger were exercised with synthetic files before implementation.

## Coverage

| Tools | Browser check |
| --- | --- |
| 154 visual engines | Image, media, social-image, design, EXIF, and batch outputs. Browser-generated streams exercised camera, microphone, and screen encoders. |
| 61 PDF engines | Local PDF, image, DOCX and PPTX fixtures. Checked output page counts, dimensions, AES password changes, attachment bytes, and rasterized redaction. |
| 101 utilities and business tools | 95 callable engines and six interactive panels. Includes a generated QR PNG scanned back in the browser, barcode PNG/SVG, invoice PDF, and timer controls. |
| 20 design engines | Default inputs plus contrast and unit-conversion assertions. Opened generated SVG previews in Chromium. |
| 207 data, text, developer, file and security engines | Default inputs and targeted fixtures. Checked ZIP extraction, encryption/decryption, HMAC verification, text transforms and code generation. |
| 3 additional original workspaces | JSON Formatter, JSON Studio and Keyboard Tester; interactive workspaces also exercised for CSV and PDF. |

## Representative end-to-end checks

- Convert a 480×320 transparent PNG to AVIF and reopen the result. The public deployment loads the browser encoder WASM and downloads a 3,433-byte image on the tested Chromium build.
- Merge a three-page PDF and a one-page PDF. Compress the three-page file losslessly from 1,555 to 1,262 bytes. Open the PDF viewer, navigate, rotate, and search the original. Reorder its pages visually and verify the downloaded PDF.
- Open valid JSON, beautify it, view the inferred schema and export. Open the malformed fixture and verify that the error is visible and export is disabled.
- Open a CSV that contains commas inside quotes, an embedded newline, Unicode, a numeric zero, and an empty cell. Verify the table, profile, chart, and JSON export.

[Fixtures and expected values](fixtures/README.md) are synthetic. This was a browser smoke and core-workflow check. Physical camera and microphone permissions, the OS screen picker, cross-browser codec support and full option-by-option parity remain unverified.

## Branding release check

The full catalog was rerun in Chromium for the GumballZ branding release. There were 537 passing engine checks plus nine passing interactive workspaces. The suite exercises one or more valid inputs per tool and includes real local fixture parsing, generated documents, and a same-origin HTTP request. The camera, microphone, and display stream encoders use synthetic media. The PDF and CSV workspaces also have separate upload and rendering checks.

To repeat the engine checks, run `npm run dev` and execute the following from the browser console. Use an active browser tab so the browser runs media frame and audio timers at their usual rates.

```js
const { runBrowserSmoke } = await import('/qa/browser-smoke.js');
const results = await runBrowserSmoke();
console.table(results.filter(result => result.status !== 'pass'));
```

Rows marked `interactive` are checked by using the corresponding tool page. These are JSON Studio, JSON Formatter, Keyboard Tester, QR Scanner, World Clock, Countdown Timer, Stopwatch, Timer, and Pomodoro Timer.

## WebMCP

Chrome 156.0.8078.47 successfully invoked all 546 tools through the native `document.modelContext.executeTool()` API. The run covered 532 engine-backed tools and 14 interactive workspaces with zero failures. The tests compared responses with the UI, reopened 349 engine downloads, and checked interactive state changes such as timing, document display, PDF page order, and QR decoding. The [per-tool results](webmcp-results.csv) list every tool called.

Run `npm run dev`, open the site in Chrome with `chrome://flags/#enable-webmcp-testing` enabled, and execute this in the browser console:

```js
const { runWebMcpExecution } = await import('/qa/webmcp-execution.js');
const results = await runWebMcpExecution();
console.table(results.filter(tool => tool.status !== 'pass'));
```

The check visits each workspace in the current tab and replaces the workspace inputs with synthetic fixtures. Pass `{ slugs: ['pdf-sign', 'photo-editor'] }` to rerun selected tools. The [registration smoke check](webmcp-smoke.js) separately verifies tool discovery and unregistering on navigation. Camera, microphone, and screen capture use synthetic streams. The suite validates a representative workflow for each tool.

## Competitor expansion

The [catalog audit](competitor-audit.md) records the source inventories and open workflows. The full Chrome 156 native WebMCP sweep passed 710 routes, reopened 496 downloads, and reported zero page errors. [Per-tool WebMCP results](competitor-webmcp-results.csv)

Independent checks covered PNG and APNG samples, 3D geometry and texture placement, skipped and repeated local cron times, byte-preserving PDF layer edits, CSS and canonical JSON exports, and both person segmentation outputs. The final TIFF tests passed 35 browser UI cases and 36 native WebMCP cases, including all eight orientations and 48 independently reopened PDF exports. The token counter matched the reference tokenizer in 42 text checks and six UTF-8 file checks through each browser path.

```js
const { expansionSlugs, runBrowserSmoke } = await import('/qa/browser-smoke.js');
const results = await runBrowserSmoke({ slugs: expansionSlugs });
console.table(results.filter(tool => tool.status !== 'pass'));
```

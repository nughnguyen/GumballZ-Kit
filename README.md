# GumballZ

<img src="public/gumballz-mark.svg" alt="The GumballZ mascot waving" width="128" height="128">

Open-source tools that run in your browser. It includes a 546-route reference catalog and additional tools based on the [browser tool catalog audit](qa/competitor-audit.md).

[Open GumballZ](https://gumballz-tools.vercel.app/)

## Run locally

Requires Node.js 22.12 or newer and npm.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. Drop or choose a file from the dashboard, or search for a tool with **Ctrl/⌘ K**. **Ctrl/⌘ O** opens the local file picker. Recent filenames, favorites and appearance settings live in browser storage.

```sh
npm run build
npm run preview
```

The build produces a static site in `dist/`. Vercel can deploy it using the included configuration. Tool and category pages are generated as static directories, so they open directly on static hosts. Set `GUMBALLZ_ASSET_BASE` to a slash-delimited base path when deploying to a subdirectory. Set `GUMBALLZ_SITE_URL` for an independent deployment to set its canonical URLs, sitemap and social previews. By default canonical URLs point to the public GumballZ site, including on the GitHub Pages mirror. Camera, microphone, screen capture, clipboard and cryptography features may require HTTPS or localhost.

Each build generates `robots.txt`, `sitemap.xml` and `llms.txt`. Vercel Web Analytics runs on the public GumballZ origin after it is enabled in the Vercel project. Page-view URLs are reported without query strings or fragments.

## How processing works

- Image and video tools use Canvas, native codecs, WebAssembly and browser media APIs. Audio tools use Web Audio. PDF tools use PDF.js, pdf-lib and qpdf WebAssembly. Web Crypto performs encryption, hashing and key generation.
- The host serves the app and its assets. Files are read in the browser and generated files are downloaded using local blob URLs. Hardware acceleration depends on the browser and device. HTTP Client is opt-in and sends requests to a URL you enter.
- Some tools use shared input and result panels. Specialized layouts, option ranges, codecs and export formats can differ from the reference. Office-to-PDF conversion preserves common content but complex layouts may be simplified. Hardware recording depends on the platform and permissions.
- English OCR loads its recognition model and worker from the app's origin. PDF-to-Word exports selectable text in an editable document. PDF-to-PowerPoint exports page images. Workbook splitting exports sheet cells and types.
- The person cutout tool runs the bundled MediaPipe selfie model in the browser. The cutout and 3D preview tools require WebGL 2.

### Video Privacy Cleaner

Select a local MP4, MOV, WebM or MKV. All five removal options default to enabled, including for WebMCP. To keep sound, set `remove_audio` to `false`. For selective cleanup, explicitly disable each category to retain. The tool copies compressed video packets and any retained audio into a new file, then reopens it to compare track counts and recognized tag names. It fails if it cannot copy a requested audio or video track. The output is assembled in browser memory.

Track titles, subtitles, chapters and auxiliary data streams are omitted. Unrecognized or unsupported tags may be lost, and selective matching cannot identify personal data stored under arbitrary keys. Container headers, the new muxer name, data inside compressed streams, visible text and voices in retained audio can remain. Review the export before sharing it.

## WebMCP

In a browser that supports WebMCP, an agent can call `find_tools` to search all tool routes and `open_tool` to open a workspace. File and device workflows depend on a browser session you can interact with.

In a browser that supports WebMCP, an agent can call `find_tools` to search all tool routes and `open_tool` to open a workspace. Each workspace then exposes its own tool, such as `json_formatter`, `unit_converter`, or `pdf_merge`. The current tool unregisters when you leave its page. Agent inputs are validated and results appear in the existing UI.

On any page, agents can call `raise_issue` with `title`, `description`, optional `kind` (`general` by default, `bug`, or `tool_request`), and an optional public `reference_url`. The call returns `needs_review` immediately. Users can edit or cancel the draft. **Continue to GitHub** sends the draft in the URL and opens GitHub for final submission. Leave out personal data, credentials, and file contents.

Choose local files and enter credentials in the workspace. File contents, credentials, and generated secrets stay in the workspace. WebMCP can return status, download counts, and workspace information such as 3D geometry bounds or image layer settings. The browser's normal camera, microphone, and screen permissions still apply. The HTTP Client requires a user to review and send a staged request.

For local testing, enable `chrome://flags/#enable-webmcp-testing` and relaunch Chrome. Use **DevTools → Application → WebMCP** to inspect and call tools. You can also check `await (document.modelContext ?? navigator.modelContext)?.getTools?.()` in the console. On the dashboard, expect `find_tools`, `open_tool`, and `raise_issue`. An `undefined` result means the current browser session lacks the inspection API. For an HTTPS deployment that participates in the [Chrome WebMCP origin trial](https://developer.chrome.com/docs/ai/webmcp), set `GUMBALLZ_WEBMCP_ORIGIN_TRIAL_TOKEN` to the token for that origin before running the build. Chrome's [WebMCP API update notes](https://developer.chrome.com/docs/ai/webmcp/updates) document version differences. The normal tool interface also works without WebMCP.

In Brave, check `brave://flags/#enable-webmcp-testing`. If the flag is available, enable it, relaunch Brave, and repeat the dashboard check. A successful console check establishes that Brave exposes the tools in that tab. An external agent still needs a connector that can use native WebMCP in that same browser session. [Brave's WebMCP test plan](https://github.com/brave/brave-browser/issues/55232)

## Test inputs

[QA fixtures](qa/fixtures/README.md) include generated PNG, JPEG, PDF, JSON, CSV, audio and video files with expected results. See the [browser verification record](qa/README.md) for what was exercised.

## Attribution and license

GumballZ is a rebrand of Bean Yourself (MIT, by 07rjain), itself an independent implementation informed by Abhinav Jha’s original browser toolbox and the JellyKit Community toolbox. GumballZ is unaffiliated with those projects. The MIT license applies to this implementation — see `LICENSE`, which retains the original JellyKit Community copyright notice as the MIT license requires. The reference route names and catalog descriptions are identified separately in `qa/reference-catalog.json`. Dependencies retain their own licenses.

The HEIC decoder uses heic-to 1.6.7 and libheif. The MP3 encoder uses the breezystack distribution of lamejs 1.2.7. The upstream repositories provide source, LGPL-3.0 license text, and build instructions. [heic-to](https://github.com/hoppergee/heic-to) · [libheif](https://github.com/strukturag/libheif/tree/v1.23.7) · [lamejs distribution](https://www.npmjs.com/package/@breezystack/lamejs/v/1.2.7)

The person cutout tool ships Google’s unmodified Apache-2.0 MediaPipe Selfie Segmenter model and the corresponding browser runtime. [Model sources and license](src/assets/person-segmentation/NOTICE.md)

Video Privacy Cleaner bundles unmodified [Mediabunny 1.66.8 source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) under the [Mozilla Public License 2.0](public/licenses/mediabunny.txt). The package includes its TypeScript source in `src/`.

The Probability Distributions tool bundles [jStat](https://github.com/jstat/jstat) for local probability calculations. [MIT license](public/licenses/jstat.txt)

The Token Counter uses gpt-tokenizer and OpenAI’s tiktoken vocabulary data. [Tokenizer and Unicode notices](public/licenses/token-counter.txt)

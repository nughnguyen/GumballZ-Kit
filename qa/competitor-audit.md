# Browser tool catalog audit

The audit compares each supplied site with GumballZ's original 546 routes and their implementations. Some reviews also account for additions made during the audit. Counts refer to public route listings or workflows as described below. An alternate route, translation, preset, or unit pair can map to one Community tool. Catalog coverage and independent runtime testing are tracked separately.

| Site | Verified inventory |
|---|---|
| [TinyToolkit](https://tinytoolkit.org/tools) | 857 links across 12 format-specific catalogs. The audit maps exact and likely equivalents and identifies candidates that still require individual capability checks. |
| [BaconTools](https://bacontools.com/all-tools/) | 154 listings. Contacts, calendars, spreadsheets, SQLite, audio, and conversion workflows account for many gaps. |
| [Tools Without AI](https://toolswithoutai.com/) | 209 tool or alias routes. All 20 primary PDF workflows had a Community equivalent in the baseline. |
| [The All Tools](https://thealltools.com/all-tools/) | 170 routes including its directory, verified in Chromium. |
| [Skycally](https://skycally.com/tools) | 159 individual tools. Some AI writing and image tools send data to third parties. |
| [Hellagape](https://hellagape.com/sitemap.xml) | 1,530 sitemap URLs including navigation. Unit, color, and format combinations account for hundreds of routes. |
| [Toolzey](https://toolzey.com/) | 127 canonical tool URLs, including four template download pages. |
| [Tool Cascade](https://toolcascade.com/) | 93 individual tools, 18 timer presets, and seven directory routes. Some tools download models for on-device processing. |
| [Zero Util](https://zeroutil.com/) | 53 tools. Its reverse-video tool uses server-side processing. |
| [Tool Pixi](https://toolpixi.com/) | 144 English tools and six category pages. Translated routes share tool implementations. |
| [I Love Dev Tools](https://ilovedevtools.com/) | 65 tool routes. Mermaid and sequence diagram editing are related distinct workflows. |
| [Elocent Tools](https://elocent.com/tools) | 78 tool routes, including 77 converters. |
| [Kitolity](https://kitolity.com/) | 59 widgets. Its catalog identifies both local and cloud-backed workflows. |
| [Free Local Converter](https://freelocalconverter.com/) | Vercel returned `404 DEPLOYMENT_NOT_FOUND` in Chromium and at the sitemap. Catalog unverified. |
| [Kept Local](https://keptlocal.com/) | 49 tools, primarily PDF and image workflows. |
| [Photopea](https://www.photopea.com/learn/) | Compared editor workflows using its learning documentation. Layer, mask, blend, undo, and editable PSD support require an editor document model. |
| [Squoosh](https://squoosh.app/) | Nine live encoder options verified, plus image comparison, resize, and palette reduction. |
| [BentoPDF](https://bentopdf.com/) | 124 canonical application routes including six compression presets. Localized documentation pages are excluded. |
| [JSON Render](https://jsonrender.com/) | 43 tool URLs. Articles and navigation are excluded. |
| [IT Tools](https://it-tools.tech/) | 86 live tool routes matched the official deployed source tag. |
| [Toolgantry](https://toolgantry.com/) | 81 English tools, 56 translated equivalents, and two English guides. Optional live URL checks rely on its server. |

## Implemented in this expansion

- JSON Lines interchange, JSON repair, JSONC and JSON5 conversion, TOML formatting and conversion, XPath, JSON Pointer and Patch, JSON Schema validation, XML interchange and GeoJSON utilities.
- CSV column selection, transpose, pivot, unpivot, join, compare, append, split, deduplication and additional exports. XLSX import, export and sheet splitting work with cell data. Local SQLite tools inspect or query databases, and CSV can be converted to and from GeoJSON points, vCard contacts and iCalendar events.
- PNG inspection and resolution metadata, alpha trimming, color-based background removal, perspective crop, SVG tracing, target-size compression, HEIC and TIFF support, JPEG XL and QOI conversion, MozJPEG and OxiPNG encoding, and English image OCR.
- PDF repair, fast web view, blank pages, page labels, duplex collation, attachments, annotation export and removal, editable bookmarks, AcroForm creation and filling, searchable OCR, selectable text exports, and page-image PPTX export. Table export uses selectable text positions, with optional column boundaries.
- Subtitle shifting, conversion and frame-rate adjustment, video subtitle burn-in, soundtrack replacement and clip joining, MP3 compression, tempo estimation, and noise gating.
- Sitemaps, robots.txt simulation, search snippet and Schema.org tools, JavaScript and TypeScript formatting, typed JSON code, layout CSS, calculators and unit conversions.
- Mermaid and sequence diagram rendering with local SVG and PNG exports. GPX and KML conversion, WGS84 GeoJSON and WKT interchange, JSON statistics and pointer reports, and structured JSON and CSV redaction.
- Raster image layers with reordering, bitmap masks, opacity, blend modes, and editable PSD export. The PSD workflow supports 8-bit RGB raster layers. Groups, text, smart objects, and advanced effects remain open. Document Scanner detects four visible page edges and exports straightened PNGs or a multipage PDF. Use its rotation control when a page needs to be turned for reading.
- Base64 to PDF, document-info date editing, PDF to BMP and TIFF, raster PDF color adjustments, and integrity verification for supported detached digital signatures. The signature report identifies signed byte coverage and leaves signer trust and revocation unassessed.
- PDF to CBZ and CBZ to PDF for ordered comic pages. PNG alpha extraction, flattening, and inversion preserve original sample precision where the output supports it. APNG creation and extraction cover frame ordering, timing, loops and composited output.
- Multipage classic TIFF to PDF with page selection, rotation and mirroring from TIFF metadata, and optional resolution-aware sizing. BigTIFF and unsupported sample layouts produce a conversion error.
- An interactive local 3D viewer for static GLB, polygon OBJ, and ASCII or binary STL. It displays geometry bounds, renders orbit and preset views, and exports preview PNGs. GLB textures must be embedded. Compressed GLB, animation, skinning, and OBJ material libraries remain outside this viewer.
- Five-field cron explanation, time zone calculations, and user or system crontab linting. The calculator skips nonexistent local times during clock changes and reports both instants for repeated local times. Crontab checks report syntax and never run commands.
- RFC 8785 JSON canonicalization and CSS filters and gradient text with downloadable stylesheets and previews.
- PDF layer inspection and default visibility editing. Exports retain the original PDF bytes and append a layer configuration revision. Signed PDFs and configurations with automatic layer-state rules support inspection only.
- Local person segmentation with transparent cutout and grayscale mask exports. The bundled MediaPipe selfie model specializes in people in photos and uses a browser with WebAssembly and WebGL 2 support.
- Local token counts for plain text and optional token IDs using the o200k_base, cl100k_base, and p50k_base vocabularies. Counts exclude chat wrappers.

The original inventory is recorded separately. Community routes and descriptions are in [community-catalog.js](../src/community-catalog.js). The browser and WebMCP smoke tests can run against these routes through their normal application entry points.

## Open capabilities

- Advanced image layers, editable text and vector paths, smart objects, and wider PSD compatibility. General object segmentation and image restoration remain open.
- Richer PDF-to-Office layout and complex table reconstruction, visual form placement, certificate-backed signing and trust validation, and advanced page editing.
- More document and geographic formats, drag-and-drop diagram authoring, and richer local font and document inspection.
- More media codecs and editing, advanced CSS and developer utilities, calculators, and browser-compatible alternatives to tools with a service dependency.
- Broader on-device text, image, and audio models, including multilingual OCR and transcription.

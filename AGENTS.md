# GumballZ — Contribution & WebMCP Rules

This document defines how new tools and features must be added to this repository and the WebMCP standards every change must preserve.

## 1. Core Principles

- **100% browser-local execution:** Tools must process user inputs locally in the browser. Never upload user files/inputs to a backend, and do not load third-party CDN scripts, fonts, or stylesheets at runtime—bundle dependencies locally via Vite.
- **Open-source licensing:** Use MIT-compatible dependencies and document third-party model/codec/data notices in `README.md` when adding bundled assets or LGPL/Apache-licensed runtimes.
- **Catalog separation:** Do not edit `qa/reference-catalog.json` for new additions. Add new tools to `src/community-catalog.js`.

## 2. How to Add a New Tool or Feature

1. **Register in the catalog (`src/community-catalog.js`):**
   - Add `[slug, name, description]` under the matching category (`images`, `pdf`, `data`, `developer`, `text`, `design`, `files`, `utilities`, `business`, `social`, `security`, `media`).
   - Slugs must be lowercase kebab-case (`[a-z0-9-]`); the WebMCP tool name is derived automatically as `slug.replaceAll('-', '_')`.
   - If the tool accepts specific local file types (e.g., `.tex`, `.glb`, `.heic`), add a suggestion rule in `suggestions()` in `src/catalog.js`.
2. **Implement the engine or custom workspace:**
   - **Standard form tools:** Add the definition to the appropriate module under `src/engines/` (mapped via `src/engine-registry.js`). `EngineForm` + `engineRegistration()` automatically wire validation, UI, and WebMCP.
   - **Rich interactive workspaces:** Create a dedicated component (e.g., `src/<tool>.jsx`), lazy-load it in `workspaces` in `src/engine-registry.js`, and wire WebMCP explicitly via `useWorkspaceWebMcp()` from `src/webmcp.js`.
3. **Match the UI & security model:**
   - Use existing CSS tokens and layout primitives in `src/style.css` (`--surface`, `--ink`, `--rule`, `--input`, `--accent`, `.workspace-grid`, `.panel`, `.stack`, `.btn`) and ensure Dark, Light, and mobile viewports work cleanly.
   - Sanitize any rendered user HTML with `DOMPurify` (or render inside a sandboxed `srcDoc` iframe with strict CSP). Never execute untrusted user scripts outside explicitly review-gated tools.
4. **Build & static route generation:**
   - `npm run build` runs `vite build && node scripts/build-routes.js`, which generates static `dist/tools/<slug>/index.html`, `sitemap.xml`, `robots.txt`, and `llms.txt`.
   - Update `scripts/build-routes.js` (`llms.txt`) only when agent discovery behavior or WebMCP connector guidance changes. This fork removed the Copy AI prompt (`src/agent-prompt.js` deleted) — do not recreate it.
5. **Update Settings → Changelog before every push to any branch.** Include `src/changelog.js` in the commits being pushed, even for fixes, documentation, tests, or maintenance. Summarize the changes in plain language. Append to the current UTC day's `notes` or prepend a new dated entry if needed. Keep one entry per day, newest first. List each new tool slug exactly once in `tools` on its release date. For updates to existing tools, use only `notes`.

## 3. WebMCP Standards (Required for Every Tool)

Every tool in GumballZ must work seamlessly with native WebMCP (`document.modelContext`), `chrome-devtools-mcp` (`--categoryExperimentalWebmcp`), `@playwright/mcp`, and browser-local agents.

- **Use `src/webmcp.js` helpers only:**
  - Always register tools through `useWebMcpTool` / `useWorkspaceWebMcp` (never call `navigator.modelContext` directly).
  - Feature-detect `document.modelContext ?? navigator.modelContext`, unregister via `AbortController` `{ signal }`, and keep the `context.unregisterTool?.(name)` cleanup fallback for older Chrome builds.
- **Strict, self-describing input schemas:**
  - Define parameters with `textInput` (enforces `maxLength <= 200_000`), `choiceInput` (`enum`), `numberInput` (`minimum`/`maximum`/`integer`), or `{ type: 'boolean' }`.
  - Keep `additionalProperties: false` and explicit `required` arrays. Validate all arguments through `validateArgs()`.
- **Bounded outputs + live workspace sync:**
  - Always reflect WebMCP executions in the visible workspace UI so the user can inspect or download the full result.
  - Cap returned text with `textResult()` (`1,300` char limit, setting `truncated: true` when trimmed) so MCP payloads stay compact.
  - Return structured objects with `{ status: 'ok', ... }`.
- **Standard error signaling (`isError: true`):**
  - Throw clean `Error` messages or return `{ status: 'error', ... }`. `useWebMcpTool` catches errors (preventing uncaught console errors) and ensures `isError: true` is present on every error payload so both `chrome-devtools-mcp` and `@playwright/mcp` surface failures accurately.
- **Never block or deadlock synchronous MCP calls:**
  - Never leave a WebMCP `execute()` Promise unresolved waiting for a user to click a button or pick a file—serialized MCP connectors (such as `chrome-devtools-mcp`) will deadlock all subsequent tool calls behind an unsettled invocation.
  - When a tool needs local files, credentials, or user review (`missingFile` or `alwaysReview`), stage the inputs in the workspace, show `WebMcpReview` when appropriate, and return immediately with `{ status: 'needs_input' | 'needs_file' | 'needs_review', message: '...' }`.
- **Privacy & safety invariants:**
  - Never accept local file contents, passwords, or secrets in WebMCP schemas (`isLocalField`), and never return generated secrets or sensitive file data in WebMCP responses (`privateResult` returns only `{ status: 'ok', message, downloads }` while keeping output in the DOM).
  - Set `annotations` accurately (`readOnlyHint`, `untrustedContentHint: true`, `consequentialHint`).
  - Consequential actions (such as `http-client`) must stage with sending disabled and require explicit user confirmation in the page before sending.
- **Preserve Origin Trial metadata:**
  - Keep `GUMBALLZ_WEBMCP_ORIGIN_TRIAL_TOKEN` injection intact in `vite.config.js` so `scripts/build-routes.js` propagates `<meta http-equiv="origin-trial">` to all generated routes and unflagged Chrome 149–162 runs WebMCP automatically on the public site.

## 4. Verification Before Pushing

**Every push:** Review the outgoing changes against `src/changelog.js` and confirm the update is committed. Run `node --test qa/changelog.test.js` to check dates and tool coverage. Check the notes manually too, since the test cannot detect missing descriptions of fixes or improvements.

**Additional checks for `main`**

1. Run `git diff --check` and `npm run build`; verify `dist/tools/<slug>/index.html` and updated route counts are generated cleanly.
2. Verify in real Chrome via `chrome-devtools-mcp --categoryExperimentalWebmcp` (pass `--chromeArg=--enable-features=WebMCP` for `localhost`; unflagged Chrome works on the live Origin Trial domain):
   - `find_tools` returns the new tool slug and WebMCP tool name.
   - `open_tool` navigates in-tab and returns `{ status: "ok", ready: true }`.
   - `list_webmcp_tools` exposes the tool with its expected `inputSchema` and `annotations`.
   - Valid invocation returns `{ status: "ok", ... }` and visibly updates the workspace.
   - Invalid input returns `{ status: "error", isError: true, ... }`.
   - File/review-gated tools return immediately (`needs_input` / `needs_file` / `needs_review`) without blocking the next MCP call.
   - Zero browser console errors occur during registration, execution, and navigation away from the tool.
3. Keep the working tree clean (remove any temporary test artifacts such as `.playwright-mcp/` before committing).

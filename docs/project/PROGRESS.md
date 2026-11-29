# Progress

## Current milestone
M4 — built and verified except manual checks (see M4 below). M1–M3 are complete apart from their manual real-site and viewer checks; no milestone is tagged yet (tags follow the manual checks). M5 started: merged-PDF assembly is in core (tested); History, merge queue UI, batch and Options are next. A UI simplification and an edge-case pass were done first, at the user's request (below).

## Done
### M0 — Scaffold (2026-10-27)
- pnpm monorepo: `packages/core` (pure TS), `packages/extension` (WXT 0.21 + React 19 + Tailwind 4), `packages/fixtures` (static fixture server on :5177 / :5178).
- TS strict everywhere (`noUncheckedIndexedAccess` on), ESLint (flat config, network globals banned), Prettier.
- Commands: `pnpm dev | build | zip | test | e2e | fixtures | lint | typecheck`.
- Vitest: `core/pixel.ts` (port of the reference prototype: ink rows, margin trim, greedy cuts), 6 tests.
- Offline guard test: builds the production bundle, fails on `fetch(`/XHR/WebSocket/EventSource/sendBeacon or non-allowlisted URL literals, and on any host permission. Verified it fails when a `fetch()` call is planted in the background script.
- Playwright: persistent Chromium context with the e2e build loaded (headless works); smoke tests open the popup and a fixture page.
- Manifest: `activeTab, scripting, storage, unlimitedStorage, downloads, clipboardWrite, contextMenus`; `commands` with 3 suggested hotkeys; long-cat icons (16/32/48/128, rendered from `assets-src/icon*.svg` by `scripts/icons.mjs`; was a page with scissors until 2026-10-31).

### Verified
- `pnpm test` 8/8, `pnpm e2e` 2/2, `pnpm lint`, `pnpm typecheck` clean, `pnpm zip` → `scrollpress-0.0.1-chrome.zip` (78 kB).
- `pnpm dev` builds `.output/chrome-mv3-dev` and starts the dev server; it could not auto-open Chrome in the cloud sandbox (no Chrome on PATH). Not yet tried on a desktop.

### M1 — Capture engine (nearly done, 2026-10-27; 3 sessions)
Everything below is covered by e2e tests in headless Chromium with the extension loaded, and the stitched output was inspected by eye for article, sticky-header, inner-scroll, lazy-images, iframe-xorigin, virtual-list and animations.

- **Pipeline**: popup / hotkey / context menu → background injects `capture.js` → content script scrolls, settles, collects hints → background paces `captureVisibleTab` (550 ms, quota backoff) → PNG frame + `docY` + real DPR + hints into IndexedDB. The session record holds tab and window ids, so a service-worker restart mid-capture is survived (tested by wiping in-memory state).
- **Scroll target**: document vs largest inner scroller, cropped to the panel. `overflow: hidden` scroll locks on html/body are undone when nothing else scrolls (`scroll-lock.html`); app layouts keep their panel (`inner-scroll.html`).
- **Fixed/sticky**: sticky → relative; fixed top hidden from frame 2 (before settling, because of the freeze stylesheet's 1 ms transitions); fixed bottom hidden; > 80% elements skipped; `background-attachment: fixed` → scroll (`fixed-background.html`, test fails with the conversion disabled); mid-viewport modals left in place with a warning (`modal.html`).
- **Motion**: freeze stylesheet plus finishing already-running animations/transitions; two captures of `animations.html` are pixel-identical. Playing videos are paused for the capture and resumed after (`video.html` with a 4 s generated test clip).
- **Lazy content**: eager images, `data-src` over placeholders, preload pass, global and per-frame image waits with a warning (`lazy-images.html` with 2.5 s image delay; test fails with the feature disabled).
- **Restore**: `MutationLog` (reverse, idempotent, error-tolerant, removes empty `style=""`). Tested after success, Esc and an injected grab failure, comparing the page with its pre-capture state.
- **Limits and warnings**: growth/caps (`infinite.html`), cross-origin iframes (`iframe-xorigin.html`), stuck scrolling, slow hints, images still loading, blocked pages (chrome:// tested; the message explains browser pages because Chrome hides their URL).
- **DOM hints** (`lib/hints-collector.ts` → `core/hints.ts`): line boxes, line and block boundaries, keep-with-next, atomic elements, opaque regions, tables, text runs, links; de-duplicated across frames. Checked against independently measured line boxes on `article.html` and `inner-scroll.html`; all 1,000 rows of `virtual-list.html` reported once at their own position; fixed-header text reported once. Budget: on `huge.html` (150,000 px, 189 frames) median 14.7 ms, max 27.4 ms per frame.
- **Stitching geometry** (`core/compose.ts`), **seam registration** (`core/registration.ts`, unit-tested, not wired yet).

Speed: `huge.html` (150,000 px, 189 screens) captured in 2.1 minutes in headless Chromium, ≈ 0.67 s per screen, dominated by the 550 ms rate limit. Extrapolated, a 30-screen page takes ≈ 20 s plus the preload pass, inside the spec's 25 s target; not yet measured on a real laptop.

Remaining in M1:
- Seam safety net wiring (needs the Studio's compositor — M2).
- `pagehide` restore test (needs a reliable back/forward-cache setup in the test browser).
- Icon-click/hotkey/context-menu item stays unticked until the manual check (needs a real user gesture).
- Manual real-site checks (Wikipedia, Gmail, Notion, Drive preview, MDN) — needs the user's browser.

### Verified (end of session 3)
`pnpm test` 75/75 (incl. offline guard), `pnpm e2e` 24/24 (4.4 min, incl. the 150,000 px page), `pnpm lint` and `pnpm typecheck` clean.

### M2 — Smart pagination, Studio v1, export (2026-10-27)
Built:
- `core/layout.ts` (paper maths, readability advice), `core/filename.ts`, `core/rows.ts` (pixel analysis), `core/paginate.ts` (candidates + DP + forced cuts + fallback), `core/crop.ts`, `core/debug.ts`, `@screenscroll/core/pdf` (pdf-lib assembly; kept out of the service worker and content script).
- Studio (`studio.html?session=…`): opens after every capture with frames. Pages view with full-resolution previews, Long strip with drag/add/remove breaks, snapping, magnifier and colours by kind, thumbnails rail, warnings chip, Pages and Export panels, keyboard shortcuts (Ctrl+S, Ctrl+Shift+C, Ctrl+P, ←/→).
- Exports: multi-page PDF, single long page PDF (≤ 14,000 pt), PNG/JPEG/WebP per page (zip), long PNG in ≤ 16,384 px parts, copy page, print (opens the PDF in the browser's viewer), break overlay (PNG + JSON), estimated size.
- Popup: "After capture: Open Studio / Save PDF directly" and default paper.

Verified:
- Synthetic suite (TESTING §1): 9 generated captures × A4 portrait/landscape, Letter, A5 × pixel-only and hints+pixels; all five invariants hold. Debug overlays and full-resolution strips around every break were inspected; the suite found and drove fixes for descender stems mistaken for table rules, headings separated from their text in pixel-only mode, and table-row grading.
- PDFs rendered back to images with pdf.js and inspected: article, sticky header, inner scroller, tall image (forced cut + "continued" note), synthetic Latin/CJK and photo pages. Text is legible at 100% on A4 when the page has margins to crop.
- e2e: every break on article and tall-image is checked against the page's own text line boxes; forced cuts only inside the tall image with overlap and warning; wide-margins (700 px column at 1920 px) is cropped and readable, and the readability warning appears with cropping off; Studio UI interactions (remove, re-run, double-click add, drag-to-pin, landscape, size estimate, debug export); "Save PDF directly" downloads a PDF and closes its tab; PNG zip, one-long-page PDF and long PNG exports checked on disk.

Suite at the end of M2: `pnpm test` 137/137, `pnpm e2e` 31/31 (5.3 min), lint and typecheck clean.

Not verified automatically (manual): copy page to clipboard, print, how Chrome names the downloaded file (the test browser renames downloads), the 11-site checklist.

Known limitations:
- Auto crop keeps full-width elements (e.g. a full-width header bar), so such pages print small; the Studio shows the readability warning. Manual crop handles are not built yet.
- Pixel analysis and composition run on the main thread (no Web Worker yet); fine for the fixtures, unmeasured on very long real pages.
- The footer uses Helvetica: non-Latin domains would show "?" (Unicode headers/footers are M3).

### M3 — Real-document PDF (2026-10-28)
Built:
- Invisible text layer: a 552-byte glyphless TrueType generated in code, embedded as Type0/CIDFontType2 (Identity-H) with a ToUnicode map; runs sized to their line boxes and stretched to their width; DOM reading order; each run on exactly one page (never twice across a forced-cut overlap).
- Links: URI annotations, and in-PDF jumps for anchors on the captured page; clipped at page breaks.
- Bookmarks from h1–h3, nested, opening the bookmarks panel.
- Header/footer templates (left/centre/right, tokens `{title} {url} {domain} {date} {time} {page} {pages}`); non-Latin text drawn with the browser's fonts as an image plus an invisible searchable twin; space reserved only when a band has text.
- Studio Export tab: Searchable text / Clickable links / Bookmarks toggles, header and footer inputs. One-long-page PDFs get text, links and bookmarks too.

Verified:
- Synthetic capture: pdf.js and poppler (`pdftotext`, `pdffonts`) extract every line, English and Chinese, in reading order; pdf.js positions match the visible text within 0.5 pt; fontTools decodes the font; bookmarks, URI links and jumps resolve to the right pages; a Chinese header title is visible and searchable; rendered pages show no stray text and an intact footer.
- e2e through the extension: `cjk.html` — Chinese, Japanese and English phrases each found on exactly one page by pdf.js, by poppler and by PDFium's own search API (the engine of Chrome's viewer, via `scripts/pdfium-search.py`, when `pypdfium2` is installed), with full-height highlight boxes; Chinese title in the header on every page; external link, three in-document jumps to the right pages; nested bookmarks. `article.html` — text, external link, in-page jump and bookmarks.

Manual: Ctrl+F for an English word and a Chinese phrase in Chrome's PDF viewer UI and in Acrobat Reader; select text and copy-paste.

### M4 — Capture modes and annotation editor (2026-10-28)
Built:
- Selection (drag, auto-scroll at the edges, size readout, corner handles, Enter/Esc), element (hover outline, ↑/↓ parent/child, SVG shapes pick the whole drawing), "Pick scroll area", delayed capture (3/5/10 s with a countdown). Regions are content coordinates of whatever scrolls (`core/region.ts`), so the compositor stitches them unchanged.
- Studio Annotate view and tab: Select V, Crop C, Arrow A, Rectangle R, Ellipse O, Line L, Pen P, Highlighter H, Text T, Step number N, Blur B, Pixelate X; colour swatches and picker, stroke, font size (applied to the selection too); move by dragging, double-click to edit text, Delete; unlimited undo/redo (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z); Clear all, Reset crop.
- Annotations live in document coordinates (`core/annotations.ts`) and are drawn by one renderer into every output: PDF pages, one-long-page PDF, image zips, long PNG, copy page, print, Pages previews and thumbnails. Blur/pixelate also drop the text-layer runs, links and bookmarks underneath.
- Crop tool: x becomes the export crop, y the pagination range. Automatic side crop widens to keep annotations in the margins; page breaks avoid cutting annotations up to 300 px tall.
- Projects (annotations + crop) are saved with the capture in IndexedDB and come back when the Studio reopens.

Verified:
- Unit: annotation model, hit tests, history, renderer, annotation-aware breaks and crop (159 tests total).
- e2e `modes.spec.ts`: selection dragged past the bottom edge, a region near the page bottom and an element picked with ↑ match Playwright screenshots of the same area (mean difference < 2/255); a scrolling element and the scroll-area picker capture the whole panel; delayed capture waits; Esc cancels.
- e2e `annotate.spec.ts` on `article.html`: draws with every main tool via mouse and keyboard, undo/redo, select/delete/move, style change, crop (slices follow the crop exactly), reset; reload restores the project; the exported PDF has the red rectangle where drawn, no dark pixels under the blur, flat blocks under the pixelate, and the redacted heading, paragraph, link and bookmark are absent in pdf.js and poppler.
- Looked at: Annotate view, crop shading, Pages previews with annotations, PDF page 1 rendered by pdf.js.

Manual: draw on a real capture with a mouse/trackpad (feel of pen and highlighter, text editing), and copy a page with annotations.

Not built yet: re-opening a project from History (History is M5); auto-redact (M6); resize handles on existing shapes (move, restyle and redraw instead).

### After the first real-site test (2026-10-28)
User report: Google Drive PDF preview not captured; no way to choose "from this line to that line"; no panel under the icon. Done: panel restored with the useful settings; line-to-line mode; scroller in front at the centre preferred (Drive-like overlay fixture); explicit warning for viewers in embedded frames; Saved captures page (sizes, search, open, delete with undo, auto-delete after N days). Tests: `lines.spec.ts`, `library.spec.ts`, panel in `smoke.spec.ts`.
Second report (Drive works but pages are cut "robotically"): document-page detection added; on a Drive-like fixture (`doc-viewer.html`, dark viewer, dimmed list on one side, a page with a dark table) the PDF has exactly one page per document page, cropped, each page's text complete (`doc-viewer.spec.ts`, `sheets.test.ts`).
Open: confirm on the user's real Drive file; background capture (planned, see DECISIONS).

### Repository reorganisation and popup removal (2026-10-28)
- No popup or start page: icon click = capture; right-click the icon for the rest; red "!" badge with the reason on pages that can't be captured. Studio duplicates removed (second break slider, second page count, debug button → Ctrl+Shift+D).
- Layered layout (see README "Repository layout"); README rewritten as the starting point; workspace packages renamed `@screenscroll/*`.
- Tests: manifest has no popup and four commands; icon click on a browser page marks the icon and clears on the next capture; icon menu stores "skip the preview" and the 5-second entry waits.

### UI distillation and edge-case pass (2026-10-28)
Asked for: a much simpler UI that keeps all the power, and a lot of edge testing.

Built:
- Popup: one primary "Capture full page" button, three tiles (Visible, Area, Element), a timer, one "skip the preview" checkbox. Blocked pages are explained before any click, with the buttons disabled.
- Studio: three modes (Pages / Breaks / Mark up) instead of two tab sets; Save PDF split button holding every other output; Pages panel with Paper, Orientation, break slider, page count and size, and everything else under "More options"; Breaks panel with three one-line instructions; Mark up toolbar in one row with S/M/L size and a one-line hint per tool; plain-language break tooltips.
- Screenshots of every screen and an overview: `docs/screenshots/` (regenerated by `tests/e2e/screenshots.spec.ts`).

Edge cases now tested (and the bugs they found, all fixed — see DECISIONS):
- Core, `packages/core/test/edge.test.ts`: pagination fuzz on 3,000 seeded random documents (lines, images and blocks taller than a page, crops, reversed ranges, pinned/removed breaks outside the page and NaN) checking continuity, max height, overlap only after forced cuts, no clean break inside a line, crop, determinism; degenerate heights (0 … 1,000,000 px); one giant image; margins larger than the paper; 1 px and 20,000 px wide captures; hostile file names (reserved, forbidden characters, dots, CJK/emoji, 500 chars, control and format characters); unknown template tokens; 13 blocked-URL cases; reversed and out-of-bounds regions; one-point strokes, zero-size boxes, empty text; undo/redo at both ends; trailing-blank trimming.
- Extension unit: corrupt stored settings (7 shapes plus field-by-field), fallback file names.
- e2e `edge.spec.ts`: one-line page → one page; hostile title → safe name keeping 报告 🙂 עברית; non-UTF-8 file system → fallback name with explanation; empty selection → error with reason; missing/deleted capture; three kinds of corrupt settings; double click + Ctrl+S → one file; keyboard-only modes and Save menu (focus, wrap, Esc, click-away); 1024 and 800 px windows in all modes without horizontal overflow; dark mode; Mark up no-ops (undo/redo/delete with nothing, 2 px drag, 10 px crop, blank text, Esc), leaving Mark up mid-typing, keys typed right after the text click; break edits kept across modes and Reset; popup blocked state and persisted checkbox; fast typing in File name and header fields keeps every character and the last value is stored.

Suite: `pnpm test` 219, `pnpm e2e` 53 (see the commit), lint and typecheck clean.

### Mark up for scanning, saved-captures delete (2026-10-28)
- Mark up toolbar trimmed to scanning tools (crop, text, rectangle, arrow, step number, mosaic, blur; three ink colours). Mark up → Page holds page labels and the watermark (every page / first / chosen pages); it shows in the Pages preview and is drawn in the PDF (rendered and checked: diagonal, faint, only on the chosen page).
- Saved captures: delete is immediate and complete; select several or all and delete for good. e2e checks the database is empty afterwards (0 sessions, 0 frames, 0 KB).
- Not yet: watermark on the single long-page PDF; details panel and export quality presets; WeChat-style area toolbar with left/right edges; OCR; background capture.
- Suite: `pnpm test` 233, affected e2e specs 20/20, lint and typecheck clean.

### Stop hint, filters, area toolbar (2026-10-28)
- Capture pill always on screen (frames skip the rows under it); Esc/Cancel keep nothing, Stop here keeps what was captured; same buttons in the toolbar panel while capturing; icon REC/WAIT; page input held off with a steady notice; tab switch waits instead of picturing the wrong tab; resize ends the capture with a notice. Pickers' hints have a Cancel button.
- Six page filters with details and exact parameters (Mark up → Page → Filter; Settings).
- Area mode: eight handles, x/y/size readout, nudge keys, toolbar (box, arrow, text, mosaic, undo, extend, copy, PDF, cancel, capture). Marks carry into the Studio.
- Checked by eye: pill mid-capture and with the paused notice; filter panel and black & white pages; area toolbar with marks.
- Needs a real-browser check: Copy from the area toolbar on a real site (clipboard focus), the toolbar panel's Stop/Cancel while capturing, REC/WAIT on the icon.

### Quality presets, Details, line-to-line edges, OCR (2026-10-29)
- PDF quality presets wired into export (Compact ≤ 150 dpi … Lossless PNG); sizes ordered on the tall-image fixture (e2e).
- Details panel with every number and its calculation; unit-tested against hand-worked numbers.
- Line to line: side handles for left/right edges (e2e).
- OCR: PP-OCRv6 small on onnxruntime-web in a worker; model downloaded on request, checksummed, kept in IndexedDB; canvas-only page becomes searchable in English and Chinese (e2e with the model served locally; `pnpm ocr:check` with the real model).
- Needs the user's check: Download model from the real mirrors (jsDelivr/unpkg are blocked in the build sandbox), and OCR on a real Google Drive PDF preview.

### M5: history, merge, batch (2026-10-30)
- Merge into one PDF (order, page ranges, bookmarks per capture, page numbers across), full-text search with snippets, Capture several pages (tabs of the window, or addresses), all with e2e tests.
- Needs the user's check: batch on real sites (logins, slow pages), and the all-sites permission prompt.

### Document pages, Mark up previews (2026-10-30)
- Page detection measured against the viewer's background (scans, slides, light viewers, dark bands, a list showing through the gaps), 13 unit tests; doc-viewer e2e within 2 px of the real page edges.
- Pages by hand (Pages panel): five numbers, prefilled from detection; e2e test.
- Mark up shows the chosen filter and the watermark at once; e2e tests.
- Needs the user's check: the PDF preview that came out at 2/3 of a page. If it still does, "Wrong page size? Set pages by hand" fixes it, and a screenshot of that capture would make a test case.

### M6: page width, pop-ups, personal data, import (2026-10-31)
- Settings → Page width (1000 / 1200 / 1440 px): window narrowed for the capture, put back on finish, Esc and tab close; 3 unit + 3 e2e tests.
- Needs the user's check: a maximised window comes back maximised.
- Auto-redact: Mark up → Personal data (email, phone, card with Luhn, Chinese ID with check character); 6 unit tests, 1 e2e test that also reads the PDF's text; blur placement checked in the rendered PDF.
- Firefox: `wxt build -b firefox` builds (MV2, `.output/firefox-mv2`) without errors, 2026-10-31. Not ticked: no Firefox in the build sandbox to smoke-test it, and Sharp capture's `debugger` permission doesn't exist in Firefox (the Firefox manifest must leave it out). Next session.
- Table header repetition: pages that start inside a table repeat its `thead`; 4 unit tests, 1 e2e test that reads the PDF's pixels and text; checked in the rendered PDF, the Pages preview and the thumbnails.
- Breaks that need a look (M7): listed in Breaks with reasons, marked on the strip, Previous / Next; 1 unit + 1 e2e test.
- Settings backup: Save to a file / Load from a file on the Settings page, with Undo; 2 unit + 1 e2e test.
- Captures backup: Saved captures → Back up / Restore (`.ssbackup`, streamed); 2 unit + 1 e2e test (back up, delete all, restore, restore again adds nothing).
- Small text: the Pages panel shows the printed text size and offers Landscape / Page width 1000 px when it is under 8 pt; the preview opens at Fit width. 1 unit + 1 e2e test; zoom test updated.
- Document page detection: 1,224-case combination test, all passing; fixes for scans, cut pages with edge bands, shadows, tight gaps and the 1 px dark edge; preview seam fixed.
- Side crop: a sparse full-width top bar no longer prevents cropping wide margins (GitHub); 2 unit tests.
- Document pages: ranked readings with probabilities and a visible Edit pages editor with ±1 px steps; 3 unit tests, doc-viewer e2e updated. Theme switch in the toolbar panel and the Pages panel.
- Simplified Chinese: language setting, toolbar panel, Studio main views, Settings, Saved captures and capture hints; coverage unit test; 1 e2e test.
- M8 drag the pages: outlines on the Breaks strip, edges to drag, one undo per drag; 1 e2e test.
- M8 diagnostics: Details section with the evidence and fit parts; copy as a test case; 1 unit + e2e checks.
- M8 as the original: document pages become the original pages (matched paper, no margins or labels); unit test for paper matching; doc-viewer e2e checks A4, edge to edge, no label.
- M8 text out: Save → Text (Markdown); 4 unit + 1 e2e test. Text runs now split at real line breaks (no cut words in the PDF text layer).
- M8 pages per sheet: One / Two / Booklet; 3 unit + 1 e2e test; checked in the rendered 2-up PDF.
- M8 what changed (text): Saved captures → Compare; 3 unit + 1 e2e test (price edit, removed note, added line).
- Fixed: a capture interrupted by a reload or crash could lock the panel's capture buttons on that tab; the page is now asked whether a capture really runs. 3 e2e tests for the panel's message path.
- 2026-11-05: Compare also compares pictures (block alignment, 5 unit tests, e2e; a single changed digit is found). Open a PDF (pdf.js; e2e: 3 pages back as 3 A4 pages, text searchable). Document pages are a suggestion (everything captured is the default; found pages, adjust, by hand, hide/show; doc-viewer e2e rewritten). Panel: Speed, Sharpness, Page width (with the window-narrowing note), Scrolling. Seam check against content loading above the screen (GitHub sample; e2e `shifting.html`). Capture in the background (no visible scrolling; e2e). Edge matrix: every fixture captured on screen and in the background (`tests/e2e/matrix.spec.ts`).
- 2026-11-05 (later): Capture a window (getDisplayMedia; 2 e2e). Page numbers found on document pages, hidden or numbered from 1 (6 unit + e2e, rendered page checked). Background capture of scroll areas inside the page (e2e; matrix).
- Not started: running headers/footers detection; recognition at analysis time for picture-only pages.
- Import: Saved captures → Open an image (tall PNG/JPEG/WebP) → Studio; 2 e2e tests (breaks fall between lines; a non-image says so). Not done: tall single-page PDF import (pdf.js).
- Overlay killer: the pop-up note in the Studio has "Hide pop-ups and capture again"; 6 e2e tests (3 kinds of pop-up, 2 look-alikes that must stay, the Studio flow). Needs the user's check on real consent walls and newsletter pop-ups.
- 2026-11-25: Bug & persistence pass (#1): toolbar panel Sharpness (`2×`/`3×`) asks for `debugger` permission up front; manual break edits live in `Project.edits` (undo/redo, persisted across reloads/backups, respected in Merge); merged PDFs apply page-number and running-header covers/renumbering and close `FrameCache` bitmaps per capture; `SessionRecord.run` hydrates `sharp`, `quiet` and batch `silent` across MV3 service-worker restarts; watermarks render on single-long-page PDFs (with non-Latin colour preserved) and image/clipboard exports; print Blob URLs revoke on tab close.
- 2026-11-25: Architecture & performance pass (#2): persisted `SessionRecord.ocrRuns` + `ocrMeta` with on-demand "Read pages now" in `OcrCard`, unlocking picture-page exam numbering/headers, Personal data auto-redaction, library search, Compare text diff, and zero-inference repeat exports; wired streaming pixel seam alignment (`checkSeam`) with reversible `Project.rawSeams` override; added `storageSummary()`, indexed `bytes`/`searchText` on `SessionRecord` for fast `listCaptures()`, and `analysis-worker.ts` offloading for frame analysis and heavy page filters.
- 2026-11-26: Capture & Studio UX capabilities pass (#3, F0–F12):
  - **F0 (production manifest fix)**: moved `'debugger'` into `permissions` in `wxt.config.ts` (Chrome MV3 rejects `'debugger'` in `optional_permissions`), verified Scrolling ("In background") and Sharpness (`2×`/`3×`) clicks empirically in Chromium against the production build, scoped `options/App.tsx` permission checks, and added `debugger-permission.test.ts`.
  - **Capture controls, `quiet` fixes & Clean/Reader capture (F2–F5)**: fixed `quiet` + `startAt: 'here'` downgrade, hidden-tab `rAF` stall, and background Studio focus steal; added Pause/Resume + live `screen N of ~M` progress bar (`core/capture-plan.ts` `estimateScreens`, `pill.ts`, popup), Batch Stop & Retry failed, region seam anchors + `SessionRecord.region` recapture parity + clipped horizontal-scroller warning, and Clean (Reader) capture via `@mozilla/readability` (Apache-2.0, sanitized + reversible `MutationLog` mount).
  - **Studio editor handles & page management (F6–F8)**: added pure `resizeAnnotation`, `moveEndpoint`, `resizeRegion`, `moveRegion`, `moveByClamped` in `core/annotations.ts` (18 unit tests); 8 resize handles on selected boxes & crop, crop interior drag, 2 circular endpoint handles on arrows/lines, Arrow/Shift+Arrow nudge, and `Highlighter` (`H`) in `MarkupToolbar`; added reversible `Project.excludedPages` & `Project.pageOrder` via shared `applyPageSelection()` (Studio, Details, all exports, Merge), Thumbnails controls + Include all / Reset order, and loop-free `IntersectionObserver` scroll-spy in `PagesView`.
  - **Find & Redact, `Ctrl+F`, #2 Seam/OCR/Worker UX, Output Presets & Library (F9–F12)**: added `findTextMatches()` in `core/sensitive.ts`, custom Find & Redact with Blur/Mosaic toggle, click-to-jump highlight, and picture-only OCR bridge in `RedactCard`; in-Studio `Ctrl+F` Quick Find bar with highlight ring & 1-click `Blur all`; `Copy text` in `SaveMenu` & `Copy recognized text` in `OcrCard`; `analysis-worker` crash fallback (`analysis.ts`), structured `SeamInfo` + localized clickable warnings + `BreaksPanel` seam controls + `StripView` seam markers + `ZoomControl` in `Breaks`; min/max OCR cache validation + stale-OCR guard in `plan.ts`/`export.ts` + seam/OCR/excluded stats in `details.ts`; Studio header Undo/Redo; reversible 1-click Output Presets (`Print A4`, `Share small`, `Archive`) with inline Undo + effective DPI readout in `PagesPanel`; inline `renameCapture`, safe single-delete confirmation, and backup error handling in `library/App.tsx`; full `zh-CN.ts` coverage and refreshed `extension/` via `pnpm dist`.
- 2026-11-27: Localization, Cross-Browser & CI Hardening pass (#4):
  - **Cross-Browser (Firefox MV3 + Edge/Chrome)**: added `build:firefox`, `zip:firefox`, and `format:check` scripts; updated `wxt.config.ts` to omit `'debugger'` on Firefox and declare `browser_specific_settings.gecko` (`id`, `strict_min_version: '115.0'`, `data_collection_permissions: { required: ['none'] }`) for a zero-warning Firefox MV3 build; added `shared/capabilities.ts` runtime guards across `background.ts`, `popup/App.tsx`, `options/App.tsx`, and `batch/App.tsx` (clean Firefox degradation for `In background`, `2×`/`3×` Sharpness, `isFileAccessAllowed`, `chrome.storage.session`, and shortcuts URL); added `test/cross-browser.test.ts` verifying runtime capability guards plus Firefox MV3 manifest & offline-guard compliance.
  - **Complete Localization (`zh-CN` & `i18n` regression checks)**: localized all remaining hardcoded UI strings across `options/App.tsx`, `batch/App.tsx`, `library/App.tsx`, `library/MergeSheet.tsx`, `studio/components/DetailsPanel.tsx`, `studio/components/MarkupToolbar.tsx`, `studio/components/AnnotateView.tsx`, and `studio/components/Panel.tsx` (`OcrCard`, `PagesPanel`, `BreaksPanel`, `ChecksCard`, `FilterPicker`, `PresetChips`, `PageMarkPanel`); added ~190 Simplified Chinese translations to `shared/zh-CN.ts`; expanded `test/i18n.test.ts` to enforce `{placeholder}` token parity and non-empty values across every `ZH_CN` entry.
  - **CI Hardening (`.github/workflows/build.yml`)**: added `pnpm build:firefox` to the `build` job and added a Playwright Chromium MV3 `e2e` job (`needs: build`) running `capture-studio-ux.spec.ts`, `panel-flow.spec.ts`, `studio-ui.spec.ts`, `library.spec.ts`, `annotate.spec.ts`, and `i18n.spec.ts` on every push/PR with failure artifact upload.
- 2026-11-29: Flinch-free capture, default "everything captured" mode & core simulation fixes:
  - **Flinch-free capture**: eliminated per-frame pill blinking in `captureQuiet` (hide only when clip overlaps the pill), skipped `clip`/`captureBeyondViewport` in `grabQuiet` when capturing the exact live viewport at 1× (avoiding Blink resize events), waited for Chrome's debugging infobar to settle in `startSharp` (`waitForStableViewport`), skipped `preloadPass` when no lazy/pending images exist (eliminating double-scroll flinch on already-loaded pages), created the pill lazily, kept single-screen `visible` captures free of pill flashing and sticky/animation/bottom-bar DOM mutations, rebased scrolled `visible` captures to `docY = 0` (`height = viewportHeight`), and guarded redundant `scrollTo` calls.
  - **Default preview & save = everything captured**: changed `DEFAULT_SETTINGS.crop` to `'off'` with one-time `cropDefaultV2` storage migration and exposed `Crop sides` in Settings (default/recommended `Off`).
  - **Ported core simulation fixes & Studio shortcuts**: ported `packages/core/test/simulate.test.ts` (160,450 cases), 8 core bug fixes (`filters`, `paginate`, `filename`, `watermark`, `region`, `diff`, `annotations`, `capture-width`), mid-capture tab-close and start-failure cleanup in `background.ts`, and the Studio `Shortcuts` dialog (`?` / header button).



## Manual site checks
| Site | Date | Capture | Header once | Images loaded | No text cut | Text searchable | Links | Time | Notes |
|---|---|---|---|---|---|---|---|---|---|

## Known issues
- Git tag `m0` exists locally but could not be pushed: the session's git proxy dropped the tag push (only the branch push is allowed). Push it from a normal clone with `git push origin m0`, or re-create it there.
- The e2e build is a non-production (unminified, React dev) build. Fine for tests; the offline guard checks the production build.

## Needs from user
- Look at `docs/screenshots/overview.png` (or load the extension) and say whether the simpler UI goes far enough, or too far (the popup is gone: a click on the icon captures at once; anything you miss?).
- M4 manual checks: capture a selection and an element on a real site; annotate it (pen, highlighter, text), save the PDF, reopen the capture's Studio tab later and check the annotations are still there.
- M3 manual checks: open an exported PDF of a Chinese page in Chrome and in Acrobat Reader; Ctrl+F an English word and a Chinese phrase; select a paragraph and paste it somewhere. Click a link and a bookmark.
- M2 manual checks: on a few real pages, open the Studio, save the PDF and look at it at 100% on A4: legible? any text cut? Also try Copy page, Print, and check the downloaded file name.
- When you try the extension: check the right-click menu entries and the Alt+Shift+P / Alt+Shift+V hotkeys start a capture (they need a real user gesture, so e2e can't cover them).
- Run `pnpm install && pnpm dev` on the Windows desktop once to confirm WXT opens Chrome with the extension loaded (or load `packages/extension/.output/chrome-mv3` via chrome://extensions → Load unpacked).

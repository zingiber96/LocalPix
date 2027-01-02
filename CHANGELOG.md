# Changelog

All notable changes to LocalPix will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project loosely follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.6.0] — 2027-01-02

### Added

- **Connect AI apps.** An AI app on the same computer, such as Claude, ChatGPT
  or LM Studio, can use LocalPix to convert, resize and compress images, and
  to look up their format, size and dimensions. Open it with "Connect AI apps"
  at the bottom of the window. It is off until you turn it on, works only in
  the folders you pick, never replaces or deletes a file, and removes metadata
  unless you ask to keep it. The AI app sees file names, sizes, dimensions and
  error messages, but not your pictures. It adds about 3 MB to the app.
- **A Microsoft Store version for Windows**, "LocalPix by James Folsom". It is
  the same app, except that the Store updates it, so it has no "Check for
  updates" button. It isn't in the Store yet.

### Changed

- When a file name is already taken, LocalPix adds a short number, as in
  `beach (2).webp`, instead of a long one like `beach_1798178990380.webp`.

### Fixed

- Scrollbars are dark in the dark theme. On Windows they were bright white.

## [1.5.1] — 2026-12-31

### Added

- **What's new, after an update.** The first time you open a new version, a
  banner lists the main changes, with a link to the help wiki. It shows once,
  and "What's new" at the bottom of the window brings it back. The notes are
  part of the app, so nothing is downloaded. New installs don't see it.
- **Help wiki link** at the bottom of the window. It opens
  https://localpix.org/wiki/ in your browser when you click it.
- **Donate link** at the bottom of the window. It opens LocalPix's GitHub
  Sponsors page in your browser when you click it.
- **A one-time request for a GitHub star.** A small banner above the drop
  zone, shown once: from the third time you open the app, and only if you
  have converted something. The app counts its opens in its settings file
  on your computer, and GitHub opens only if you click the link.

### Changed

- **PDF pages are now drawn by PDFium**, the engine Chrome uses, instead of
  MuPDF. MuPDF's AGPL license didn't fit LocalPix's MIT license. Pages come
  out at the same size and look the same apart from small differences in
  edge smoothing. Some badly damaged PDFs that MuPDF could repair now fail
  with a message.
- **macOS 13 or newer is now required.** Electron, which LocalPix is built on,
  was updated from version 42 to 45. Version 42 no longer gets security
  updates, and version 45 doesn't run on macOS 12.
- Building from source needs Node.js 22 or newer.

### Fixed

- **Password-protected PDFs** now fail with a message that says a password
  is needed. Before, they could convert to a blank or garbled page.

## [1.5.0] — 2026-12-24

### Added

- **Animated GIF, WebP and AVIF.** Animations now convert between the
  three formats with their timing, loop count and transparency kept.
  Before, only the first frame was converted, and animated AVIF files
  could not be opened at all. Transforms apply to every frame. Animated
  AVIF is slow to encode, so long or large clips can take minutes.
- **Animation options.** When an animated file is in the list, each
  format's options include a maximum frame rate, how many frames to
  keep, and for GIF, WebP and AVIF the loop count. Dropping frames does
  not change how long the animation runs. The options also work in
  per-file settings and presets.
- **Save frames as separate files.** Any output format can save the
  frames of an animation as numbered images (`name-f001.png`,
  `name-f002.png`, …).
- **Animation preview.** A play button on the file row shows the
  original, the frames the current settings would keep, and the
  converted file.
- **Camera RAW input.** Read RAW photos from most cameras and phones,
  including DNG, NEF, CR2, CR3, ARW, RAF, RW2 and ORF. Photos are
  decoded at full size from the sensor data, fully offline, and come out
  upright with the camera's white balance and any lens corrections stored
  in the file. With "Strip metadata" off, the camera, lens, exposure,
  date and location are kept. Photos over 55 megapixels skip the color
  noise reduction that smaller ones get, because it needs too much memory.
- **Languages.** LocalPix is now available in German, Spanish, French,
  Brazilian Portuguese, Japanese and Simplified Chinese as well as English
  (#15). It follows your system's language, and the menu at the top right
  switches at any time. The translations were made by machine and may
  contain mistakes; a link at the bottom of the window lets you report
  one. Everything is built in, so nothing is downloaded.
- **File type descriptions.** Hover over a file type, or reach it with the
  keyboard, to see what it is, what it is good for and which extensions it
  uses. This covers the types in the drop zone and the output formats,
  including the ones in a file's own settings.
- **Checksums.** Each release now includes a `SHA256SUMS.txt` file for
  verifying the installers.
- **Choose the install folder on Windows.** Setup now asks where to put
  LocalPix, so it can go on another drive (#14). The app always gets a
  folder of its own, and upgrading or uninstalling only removes files the
  app installed.

### Changed

- Converting an animated GIF, WebP or AVIF to one of those formats keeps
  the animation by default. Choose "First frame only" for the earlier
  behaviour. Still images convert exactly as before.
- GIF's "Loop count" option is now the Loop setting in the animation
  options, and only appears when an animated file is in the list.

### Fixed

- **No more spellcheck download.** The desktop app's built-in browser
  tried to download a spellcheck dictionary from Google at launch on
  Windows and Linux. No image data was involved, but LocalPix should not
  use the network on its own, so spellcheck there is now off.
- **Settings the desktop app forgot.** The theme, filename template and
  maximum file size went back to their defaults every time the app was
  opened. They are now remembered.
- **Output folder at the top of a drive.** Choosing a whole drive or network
  share as the output folder, such as `E:\`, made every conversion fail. It
  now works.
- **Large batches.** Converting more than about 100 small files or PDF pages
  within a minute failed with "Too many conversion requests". The limit is
  now well above what a batch can reach.

### Security

- **Dependencies.** Updated the build-time packages `tar`,
  `cross-spawn`, `minimatch`, `node-gyp` and `semver` to close the 22
  open Dependabot alerts.
- **Local server.** The app's built-in server now answers only LocalPix's own
  page and programs on your computer, not other websites.
- **Damaged files.** A damaged PSD or OpenEXR file could take several
  gigabytes of memory and freeze the app for many seconds. Pictures too large
  to convert are now refused right away.

### Removed

- **Docker.** Removed the Docker files. The image no longer started, and
  the desktop app never used it.

## [1.4.3] — 2026-10-27

### Added

- **JPEG 2000 input + output.** Read `.jp2`/`.j2k`/`.jpf`/`.jpx`, and
  save as JPEG 2000 with a quality slider (100 = lossless). Decoded and
  encoded fully offline via magick-wasm, like JPEG XL.
- **OpenEXR input + output.** Read and write `.exr` HDR images. EXR
  input is tone-mapped to standard range when converting to SDR
  formats (a per-file notice says so).
- **Package-manager manifests.** A new `packaging/` folder holds a
  Homebrew cask and a winget manifest set, so installs and updates can
  flow through `brew`/`winget` with the app itself making zero network
  calls. See `packaging/README.md` for the one-time publish steps.

### Fixed

- **Manual crops on EXIF-rotated photos.** Browsers show previews
  auto-oriented, but the conversion pipeline received the stored,
  unrotated pixels — so a crop drawn on a portrait iPhone photo could
  land in the wrong place. The pipeline now bakes the EXIF orientation
  in whenever transforms are active (the default no-transform convert
  is untouched, preserving the WebP byte-identical guarantee).

### Security

- **Dependencies.** Closed the 37 patchable open Dependabot alerts
  (1 critical, 20 high): `express` 4.22.3 (pulls `proxy-addr` 2.0.8 —
  critical — and `qs` 6.16.2), `multer` 2.5.0, `sharp` 0.35.5 (WebP
  byte-identical output re-verified), `express-rate-limit` 8.7.1
  (`ip-address` 10.7.5), and the build-time-only `electron` 42.11.18 and
  `electron-builder` 26.18.0 (fixed `js-yaml`, `@xmldom/xmldom`,
  `fast-uri`, `brace-expansion`, `undici` transitives). The remaining
  `sprintf-js` alert has no fix and its advisory was withdrawn.
  `npm audit`: 0 vulnerabilities.

### Internal

- **Committed regression suite.** `npm test` (test/run.cjs) boots the
  real server and checks 21 invariants — the WebP byte-identical
  guarantee against a committed reference pair, all 11 output formats,
  JP2/EXR round-trips, the upload cap, filename templates, manual
  crop, and EXIF crop parity. CI runs it on every PR.

### Notes

- RAW camera input (DNG/NEF/ARW…) was re-evaluated for this release and
  stays deferred: `libraw-wasm` remains browser-only (upstream's own
  tests run it in Chromium, not Node), and the native-addon
  alternative requires a system LibRaw install. Details in ROADMAP.md.

## [1.4.2] — 2026-08-10

### Added

- **Manual update check.** A "Check for updates" button in the footer
  makes one anonymous, user-initiated request to the GitHub Releases API
  and compares version numbers — no identifiers, no background checks,
  no downloads. If a newer version exists you get a link to the release
  page (opened in your system browser from the desktop app). This is the
  only network request LocalPix can make, and only when you click.
  Documented in the README FAQ.
- **Max file size control.** A slider above the file list caps how large
  an added file may be (10 MB up to 2 GB, or **No limit**), with a ?
  bubble explaining why a cap protects low-RAM machines. The default is
  **250 MB**, replacing the previous fixed 100 MB cap. Oversized files are
  skipped at drop time with a notice, and the cap is enforced
  server-side too. The choice persists between sessions.

### Changed

- Uploads now have a 2 GB absolute ceiling (previously a fixed 100 MB),
  since files buffer in memory during conversion.
- The footer version number is now read from the app itself rather than
  hard-coded in the page.

### Security

- **Dependencies.** Closed all 18 open Dependabot alerts: `sharp`
  0.33.5 → 0.35.3 (high — inherited libvips CVEs; WebP byte-identical
  output re-verified across the bump), `electron-builder` 26.8.1 →
  26.15.3 (high — `app-builder-lib` AppImage search-path and
  `builder-util-runtime` credential-leak advisories, plus its `undici`/
  `brace-expansion` transitive alerts; build-time only, never shipped in
  the packaged app), and `npm audit fix` bumps for `ip-address` (SSRF
  misclassification) and `body-parser` (DoS). `npm audit`: 0
  vulnerabilities.

## [1.4.1] — 2026-07-08 "Full Control"

### Added

- **PDF input.** Drop a PDF and convert any page of it to any output
  format. Pages are rendered fully offline by MuPDF (WASM) at 192 dpi;
  a "PDF page to convert" field appears whenever a PDF is in the list,
  capped at the document's real page count, with a **Convert all pages**
  checkbox that converts every page (outputs named `name-p1`, `name-p2`,
  … with per-page download links).
- **Output filename templates.** A "Filename" field next to the output
  folder accepts tokens — `{name}` `{format}` `{width}` `{height}`
  `{date}` `{n}` — applied when naming converted files. `{n}` finds the
  first free number in the output folder, so batches count 1, 2, 3….
  Leaving the field empty (or `{name}`) keeps the original naming, and
  the timestamp suffix still prevents collisions. The template persists
  between sessions, and the tokens are clickable chips that insert at
  the caret.

- **Settings presets.** Save the current global settings (format +
  options + transforms) under a name and recall them from a dropdown
  next to the Convert-to header; Delete removes the selected preset.
  Presets persist in the desktop app's config file (next to the output
  folder choice) and in localStorage in web mode.
- **Manual crop.** An "Open crop overlay…" button in the per-file drawer
  opens a drag-to-crop editor: draw, move, and resize a selection with
  corner and edge handles, lock the aspect ratio (landscape and portrait:
  1:1, 4:3, 3:4, 3:2, 2:3, 16:9, 9:16), and read the live size in source
  pixels. The crop is stored in original source coordinates and applied
  before rotation/resize, so what you draw is exactly the region kept.
  Works with mouse and touch. The aspect-crop controls stay enabled while
  a manual region is set — picking an aspect ratio replaces the region.
- **Per-file transforms editing.** The per-file settings drawer now hosts
  a fully editable Transforms panel (resize, rotate, flip, crop, kernel)
  bound to that file's override — previously transforms were snapshotted
  but read-only. The dimension preview inside the drawer is pinned to that
  file's own dimensions. Global and per-file panels share one renderer.

### Fixed

- Hidden buttons (e.g. the Transforms "Reset") could stay visible because
  the `.btn` display rule overrode the `hidden` attribute.
- Combining rotate 90°/270° with an aspect-ratio crop or percentage
  resize used the pre-rotation dimensions, producing wrong crop geometry.
  Transform steps now track the running dimensions through the pipeline.
- **Dependencies.** Resolved 6 Dependabot advisories via `npm audit fix`
  — most notably `multer` 2.1.1 → 2.2.0 (two DoS advisories; the rest
  are transitive `electron-builder`/`electron` build-time bumps, never
  shipped in the packaged app).
- **Security.** Closed two CodeQL alerts in the filename-template code:
  a path-injection gap in the `{n}`-collision probe (a fallback branch
  could reach `fs.existsSync` with unsanitized, attacker-controlled
  data) and a polynomial-regex ReDoS in the stem-trimming logic,
  replaced with a linear manual scan.

## [1.3.0] — 2026-06-10

### Added

- **Per-file settings overrides.** Each file row now has a pencil button
  that opens an inline settings drawer, detaching that file from the
  global defaults. The drawer exposes a full format selector and all
  format-specific options (quality, lossless, effort, etc.) independently
  for that file. A badge in the row shows the overridden format at a
  glance; a Reset link reverts to globals.
- **"Apply to all" button** in the Convert-to header. Pushes the current
  global settings onto every file in the list, overwriting any per-file
  customizations — a fast way to re-synchronize after bulk-adding files.
- **Open folder button** next to Change output folder in the output row.
  Opens the current output directory in Finder / Explorer without leaving
  the app. Mirrors the existing Output › Open Output Folder menu item
  (⌘O) but puts it at the fingertips right after a batch conversion.

### Fixed

- **Batch conversions stopping mid-run** when any file had its per-file
  settings drawer open. `rebuildOpts` was calling `updateRowOverrideUI`
  which re-entered `buildDrawerContent` → `rebuildOpts` → infinite
  recursion → stack overflow caught by `convertFile`'s error handler,
  marking the file as error and halting the batch. The fix splits
  responsibility: `rebuildOpts` only rebuilds the options panel; a new
  `refreshBadge` helper updates the format badge directly from the
  format-button onclick without touching the drawer.

### Notes / deferred

- Per-file transforms editing (resize, rotate, flip, crop per file) is
  intentionally deferred to the next release alongside the manual crop
  overlay feature. The transforms snapshot captured at customization time
  is preserved and shown read-only in the drawer.
- Presets (save/recall/delete named settings), filename templates, PDF
  input, and manual crop boxes are also deferred to the next release.

### Preserved

- WebP byte-identical output guarantee — confirmed again (438-byte match).
- All v1.2 capabilities: transforms, smart Convert button, batch modes,
  all supported formats, metadata toggles, output folder picker.

## [1.2.0] — 2026-05-25

### Added

- **Transforms section.** A new collapsible section between Privacy and
  Output folder gives you a real image-processing pipeline alongside the
  format conversion:
  - **Resize** with three modes — *Max dimension* (bounds the long edge,
    preserves aspect), *Percentage*, and *Exact dimensions* (auto-crops to
    fit). Optional *Allow upscale* toggle gates enlargement on the first
    two modes; Exact always allows it.
  - **Rotate** in fixed 90° / 180° / 270° increments.
  - **Flip horizontal** and **flip vertical** as independent toggles.
  - **Crop to aspect** — 1:1, 4:3, 3:2, 16:9, or a custom W:H. Center crop
    only in v1.2; manual crop boxes are slated for v1.3.
  - **Resample kernel** selector — Lanczos 3 (default), Lanczos 2,
    Mitchell, Cubic, or Nearest (sharp pixels). Only enabled when a resize
    is active.
  - A live **"Resulting dimensions"** preview computed from the first file
    in the list. Per-file row notice describes the active transforms.
    Reset button restores all controls to defaults.
- **Smart-label Convert button.** Replaces the old "Convert all" with a
  context-aware split button. Labels as `Convert N new` when there are
  unconverted files and offers `Reconvert all` via the dropdown when both
  actions are useful; `Reconvert all N files` when everything's already
  done. Per-row Convert / Reconvert buttons unchanged.
- **MIT LICENSE** file (the v1.1.1 commit added the field to `package.json`;
  this surfaces the full text at the repo root).
- **GitHub Actions CI workflow** (`.github/workflows/ci.yml`). Runs on PRs
  to `main` and direct pushes to `main`: `npm ci`, syntax check for every
  JS entrypoint, and a module-load smoke test that catches polyfill
  regressions and missing-dep issues without needing fixture binaries.

### Changed

- **DOM-API refactor of `public/index.html`.** All fourteen `innerHTML =`
  string-interpolation assignments replaced with explicit DOM construction
  via two small `el()` / `svgEl()` helpers. Every attribute and text node
  now flows through `setAttribute` / `createTextNode`, never through the
  HTML parser. Closes the three CodeQL "DOM text reinterpreted as HTML"
  alerts structurally instead of by dismissal, and removes a class of
  future XSS risk if anyone forgets the escape convention in a PR.

### Notes / deferred

- **RAW camera input** (NEF / CR2 / CR3 / DNG / ARW / ORF / RW2 / RAF) was
  investigated as a v1.2 stretch goal and deferred. magick-wasm accepts
  RAW files but only extracts the small embedded preview thumbnail
  (typically 160×120 from a 33 MB NEF), not the full demosaiced sensor
  data. Shipping that would surprise users expecting their full image.
  RAW returns when a real decoder (libraw-wasm or similar) lands.
- **Manual crop boxes** (drag-to-crop overlay) stay on the v1.3 docket.

### Preserved

- WebP byte-identical output guarantee — verified again with transforms
  field absent and with empty `{}`, both produce the same SHA-256 as the
  pre-LocalPix reference.
- All v1.1 capabilities: formats, metadata toggles, output folder picker,
  drag-and-drop, batch convert, ICO multi-size, SVG density, JPEG alpha
  flatten (which was re-tested across all four transform combinations).

## [1.1.1] — 2026-05-24

### Security

- **Path-traversal defense.** Defensive `path.basename()` + outputDir boundary
  checks added to `resolveOutputPath()` and the `/api/download/:filename`
  handler. Filenames containing traversal sequences (`..`, absolute paths,
  OS-specific separator tricks) now safely land inside the output folder or
  are rejected. Closes the two CodeQL "Uncontrolled data used in path
  expression" alerts.
- **Rate limiting** via `express-rate-limit` on the conversion (100/min) and
  download (300/min) endpoints, with standard `RateLimit` response headers.
  The server still binds to loopback only (`127.0.0.1`); the threat model is
  "a malicious local webpage that has discovered the loopback port," not the
  public internet. Closes the two CodeQL "Missing rate limiting" alerts.

### Added

- **MIT License** (`LICENSE` file + `license`/`author` fields in `package.json`).
- **GitHub Actions release pipeline** (`.github/workflows/release.yml`).
  Pushing a `v*` tag now triggers parallel macOS + Windows builds and creates
  a draft GitHub Release with both artifacts and release notes auto-extracted
  from this CHANGELOG.
- **`scripts/build-icns.sh`** — reusable macOS `.icns` generator from any
  1024×1024 PNG master. Used to build both the light and dark icon variants.

### Notes

- Three CodeQL "DOM text reinterpreted as HTML" alerts in
  `public/index.html` remain open as won't-fix — all interpolated values flow
  through `escHtml()` and aren't reachable XSS. Pencilled in for a full
  DOM-API refactor in v1.2.

## [1.1.0] — 2026

### Added

- **JPEG XL** (`.jxl`) input + output. Royalty-free modern codec with
  excellent compression and full alpha support. Quality and effort knobs
  exposed; default effort of 7 matches libjxl's default (highest
  compression, slow) — turn it down for faster encodes.
- **Strip metadata** global toggle (on by default). Scrubs EXIF, GPS,
  camera info, XMP and other personal data from outputs. Sharp-native
  formats (JPEG, PNG, WebP, AVIF, GIF, TIFF) respect the toggle directly.
- **Preserve color profile** toggle, paired with strip metadata. Drops
  personal data but keeps the ICC profile so colors don't shift after
  conversion. Disabled when strip metadata is off (redundant in that case).

### Changed

- **Hybrid decode/encode architecture.** Sharp continues to handle the
  hot path (JPEG, PNG, WebP, AVIF, GIF, TIFF) at native speed. Everything
  else — HEIC, PSD, BMP, JPEG XL, and future additions like JP2/EXR/RAW —
  now routes through a single [`magick-wasm`][magick] dependency instead
  of multiple per-format JS libraries. Adding a new format is now one
  dispatch entry instead of a new dependency. ~7 MB net bundle increase
  for a ~70-formats coverage upgrade.
- **BMP output is now 32-bit RGBA** instead of 24-bit RGB. Preserves
  source transparency. File sizes ~33% larger on transparent sources.
  Modern tools (Preview, Photoshop, GIMP, Paint.NET, Windows Paint on
  Win10+) handle 32-bit BMPs without issue.

### Removed

- Direct dependencies: `ag-psd`, `heic-decode`, `libheif-js`, `bmp-js`.
  All replaced by the unified `@imagemagick/magick-wasm` path.

### Preserved

- **WebP byte-identical output** vs. previous LocalPix and LocalConvert
  releases, all the way back to the original WEBPConvert app. The default
  WebP encode at quality 80, effort 4 produces the same bytes as v1.0.0.
- All v1.0 features: drag-and-drop, segmented format selector, dark mode,
  ⌘O / ⌘⇧O menu actions, Electron folder picker, ICO multi-size, SVG
  density control, JPEG alpha background fill, animated source flattening.

### Known limitations

- **PDF input** is not yet supported. The magick-wasm build relies on a
  system Ghostscript binary for PDF rasterization, which we can't ship in
  a packaged Electron app. PDF support requires a separate decoder
  (e.g. `mupdf-js`) and is planned for v1.1.x.
- **RAW input** (DNG, CR2, NEF, ARW) is listed as supported by magick-wasm
  but hasn't been validated against real camera files yet. Planned for v1.2.
- **Metadata toggles only fully apply to sharp-native outputs.**
  Magick-routed outputs (BMP, JXL, future niche formats) strip metadata
  unconditionally at the raw-RGBA bridge. The output is effectively
  "stripped" regardless of toggle state. Will be addressed when metadata
  pass-through is wired through magick-wasm directly.

[magick]: https://github.com/dlemstra/magick-wasm

## [1.0.0]

- Initial release of LocalPix (rename from LocalConvert).
- Local, offline image converter for macOS and Windows.
- Inputs: JPEG, PNG, WebP, AVIF, GIF, HEIF/HEIC, TIFF, BMP, SVG, PSD.
- Outputs: JPEG, PNG, WebP, AVIF, GIF, TIFF, BMP, ICO.
- Dark mode, segmented format selector, user-selectable output folder
  (Electron), drag-and-drop, batch convert.

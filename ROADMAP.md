# LocalPix Roadmap

A living map of where LocalPix has been and where it's headed. For the detailed
record of what shipped in each release, see [CHANGELOG.md](CHANGELOG.md).

Legend: ✅ shipped · 🔨 in progress · 📋 planned · ⏸️ deferred/blocked

---

## Shipped

### v1.1.0 — Formats + the architecture pivot
- JPEG XL input + output
- Strip-metadata / preserve-color-profile toggles
- **magick-wasm hybrid architecture** — `sharp` for the hot path
  (JPEG/PNG/WebP/AVIF/GIF/TIFF), `@imagemagick/magick-wasm` for everything
  else. Replaced four separate fallback libraries; makes new formats cheap.

### v1.1.1 — Hardening
- Path-traversal defense + rate limiting (closed CodeQL alerts)
- MIT license
- GitHub Actions release pipeline (`v*` tag → parallel mac/win build → draft
  release)

### v1.2.0 — Transforms
- Resize (max / percentage / exact + upscale toggle), rotate, flip,
  crop-to-aspect, resample kernel
- Smart-label Convert / Reconvert split button
- DOM-API refactor (closed remaining CodeQL XSS alerts)
- CI smoke workflow

### v1.3.0 — Per-file control
- Per-file settings overrides (inline drawer; detach a file from global
  defaults with its own format + options)
- "Apply to all" button
- "Open folder" button in the output row

### v1.4.0 / v1.4.1 — "Full Control"
Theme: complete, granular control over every conversion.
- **PDF input** (`mupdf`, fully offline, per-page selection + convert-all)
- **Filename templates** (`{name}` `{format}` `{width}` `{height}` `{date}` `{n}`)
- **Presets** (save / recall / delete named settings, persisted)
- **Per-file transforms editing** — the per-file drawer hosts a fully
  editable transforms panel bound to that file's override
- **Manual crop overlay** — drag-to-crop editor with aspect-ratio locks
- v1.4.1 folded in the CodeQL filename-template fixes + a Dependabot sweep

### v1.4.2 — Update check + guardrails
- **Manual update check** — footer button, one anonymous GET to the GitHub
  Releases API, user-initiated only (no background checks, no identifiers);
  documented in the README FAQ
- **Max file size control** — slider (10 MB → 2 GB → no limit, default
  250 MB) with a "?" explainer, replacing the old hard-coded 100 MB cap;
  enforced client-side at file-add and server-side via `?maxBytes=` (2 GB
  absolute ceiling protects the in-memory upload buffer)
- Dependency security sweep — all 18 Dependabot alerts closed (sharp 0.35.3
  with the WebP byte-identical guarantee re-verified; electron-builder
  26.15.3; `npm audit` clean)

### v1.4.3 — Deferred backlog
- **JPEG 2000 + OpenEXR** input and output (magick-wasm; EXR tone-mapped
  for SDR targets)
- **EXIF auto-orient** inside the transforms pipeline, so manual crops on
  rotated photos land correctly (default convert path untouched)
- **Committed regression suite** — `npm test`, 21 checks, in CI
- **Homebrew cask + winget manifests** in `packaging/`
- Dependency security sweep — 37 Dependabot alerts closed (critical
  `proxy-addr` via express 4.22.3; multer 2.5.0; sharp 0.35.5 with the
  WebP byte-identical guarantee re-verified; electron 42.11.18;
  `npm audit` clean)

### v1.5.0 — Animation, RAW and languages
- **Animated GIF/WebP/AVIF round-trip**, with frame rate, frame and loop
  options, frame extraction and an in-row preview
- **Camera RAW input** (DNG, NEF, CR2, CR3, ARW, RAF and more) through
  `flashraw`, a WebAssembly decoder that runs in Node
- **Interface languages** — German, Spanish, French, Brazilian Portuguese,
  Japanese and Simplified Chinese (machine translated)
- **Choice of install folder** in the Windows installer
- **File type descriptions** on hover
- Checksums with each release; Docker files removed

### v1.5.1 — Maintenance
- **PDFium** replaces MuPDF for PDF input (MuPDF's AGPL license didn't fit MIT)
- **Password-protected PDFs** fail with a clear message
- **Electron 45**, which needs macOS 13 or newer
- **What's new banner** after an update, help wiki and Donate links, and a
  one-time star request

### v1.6.0 — Connect AI apps
- **MCP connection**, so AI apps on the same computer (such as Claude, ChatGPT
  and LM Studio) can convert images with LocalPix
- **"Connect AI apps" window**: off by default, works only in folders the user
  allows, never overwrites or deletes files
- **Short numbers** for repeated file names, as in `beach (2).webp`

> Threaded through these: the WEBPConvert → LocalConvert → LocalPix rebrand,
> the redesigned UI, app icons, user-selectable output folder, and dark mode —
> none on the original feature roadmap, all shipped.

---

## Planned

LocalPix stays a simple, lightweight, offline image converter. New features
should make converting easier, not turn it into an editor. Version contents and
order can change as feedback comes in.

### v1.7 — Smart choices
- 📋 Live quality preview with size estimate
- 📋 Before/after compare slider
- 📋 "Recommended format" suggestion per source
- 📋 Quality cheat-sheet tooltips
- 📋 Optional SSIM / perceptual-quality score

### v1.8 — Bigger batches
- 📋 Drop in a whole folder, including its subfolders
- 📋 Output organization (mirror the folder structure / flat / group by format)
- 📋 Target file size ("make it under 500 KB"): LocalPix finds the quality
  that fits the limit

### v1.9 — Fits into your computer
- 📋 Right-click a file to convert it (macOS Quick Action / Windows "Send To")
- 📋 File association ("Open with LocalPix")
- 📋 Drag results out to Finder / Explorer
- 📋 Preset import/export as JSON, to share presets as files
- 📋 Watch folder: converts anything dropped into it while the app is open

### v2.0 — Ready for everyone
- 📋 Signed installers, without Gatekeeper/SmartScreen warnings
- 📋 Automatic updates, only for people who opt in (the "Local-only" rule below
  allows no automatic network calls today, so it changes with this)
- 📋 Intel Mac and Windows ARM downloads with every release
- 📋 Interface languages checked by native speakers

### After v2.0
- 📋 `localpix` command-line tool (shared dispatch core with the server)
- 📋 PDF output, including combining images into one PDF
- 📋 Text or logo watermarks

### Not planned
- Background removal and touch-ups. Other apps do these better.
- AI upscaling, for now. It would make the app much bigger.

---

## Non-feature track

| Item | Status |
|---|---|
| GitHub Actions release pipeline | ✅ done (v1.1.1) |
| CI smoke workflow | ✅ done (v1.2.0) |
| README hero screenshot | ✅ done |
| Code signing + notarization (removes Gatekeeper/SmartScreen warnings) | 📋 planned for v2.0 — currently ad-hoc signed (`identity: "-"`) |
| `electron-updater` auto-update | ⏸️ planned for v2.0, opt-in — until then the manual update check (v1.4.2) covers notification. Full auto-update is blocked on macOS by ad-hoc signing (Squirrel.Mac requires a Developer ID cert), i.e. on the code-signing row above |
| Submit to `awesome-*` lists (public-launch task) | 📋 not started |
| macOS Intel + Windows ARM builds | 📋 planned for v2.0 — available via scripts, not in the default release set |

---

## Architecture invariants (don't break these)

- **WebP byte-identical guarantee** — a default WebP convert (lossy q80,
  effort 4, no transforms, no metadata flags) must produce byte-identical
  output to the original app, back to the pre-rename WEBPConvert. Every
  release re-verifies this. Mechanism: when nothing is customized, the request
  carries no `transforms` field and no metadata flags, so the pipeline is a
  no-op beyond the WebP encode. The page sends an `animation` field (v1.5) only
  for animated files, and the server ignores it for stills.
- **No `innerHTML =` string interpolation** in `public/index.html` — DOM is
  built via the `el()` / `svgEl()` helpers (closed a class of CodeQL XSS
  alerts; don't reintroduce the sink).
- **Local-only** — server binds to `127.0.0.1`; no external calls, no
  telemetry. The whole value proposition. Single carve-out (v1.4.2): the
  footer's user-initiated "Check for updates" makes one anonymous GET to the
  GitHub Releases API — never automatic, never carrying data. Any future
  network touch must meet that same bar and be documented in the README FAQ.
  The AI app connection (v1.6) keeps to this: it talks to the AI app through
  stdin and stdout, opens no port, and is off until the user turns it on. It
  passes on names, sizes, dimensions and errors, never pixels or metadata.
- **Hybrid decode** — `sharp` owns the hot path (and the byte-identical
  guarantee depends on it); `lib/pdf.js` and `lib/raw.js` own PDF and camera
  RAW; `lib/magick.js` owns everything else. Adding a
  format is ideally one `ENCODERS` entry + one `FORMAT_OPTIONS` entry.

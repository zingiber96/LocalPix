<div align="center">

# LocalPix

**A free, offline image converter for macOS and Windows.**
Convert between JPEG, PNG, WebP, AVIF, JPEG XL, JPEG 2000, OpenEXR, GIF, TIFF, BMP and ICO — without uploading anything.

[**Download the latest release →**](../../releases/latest)

Enjoying LocalPix? Help others find it by giving this repo a ⭐ at the top of the page.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshot-light.png">
  <img alt="LocalPix screenshot" src="docs/screenshot-light.png" width="720">
</picture>

</div>

## Why LocalPix?

- **It's local.** Your images never leave your computer. No upload, no account, no telemetry.
- **It's free and open source.** Use it for personal or commercial work; no subscriptions, no watermarks.
- **It's fast.** Native image processing — typical conversions are done in milliseconds.
- **It supports the formats you actually have.** Read 15 formats including camera RAW, iPhone HEIC, Photoshop PSD, SVG, PDF, JPEG 2000, and OpenEXR. Write 11, including modern ones like AVIF and JPEG XL.
- **It keeps animations moving.** Convert between animated GIF, WebP, and AVIF, or save the frames as separate images.
- **It handles batches.** Drop in as many images as you like and convert them all at once. Per-format quality controls, saved presets, privacy controls, a max-file-size cap, custom output folder.
- **Updates on your terms.** A manual **Check for updates** button in the footer — one anonymous version check when you click it, never in the background.

## Download

Grab the right file from the [latest release](../../releases/latest):

| Platform | Download |
|---|---|
| **macOS** 13 or newer (Apple Silicon, M1 or newer) | `LocalPix-*-arm64.dmg` |
| **Windows** 10 or newer (Intel/AMD) | `LocalPix Setup *.exe` |

Releases from v1.5.0 on include a `SHA256SUMS.txt` file for checking your download.

Intel Macs and Windows ARM aren't in the default release but can be built from source — see [For developers](#for-developers) below.

## Install

### macOS

1. Open the downloaded `.dmg`.
2. Drag **LocalPix** to your **Applications** folder.
3. **First launch:** macOS will show a warning that *"Apple could not verify LocalPix is free of malicious software."* You only need to get past it once:
   - **macOS 15 Sequoia or newer:** close the warning, open **System Settings → Privacy & Security**, scroll to the LocalPix message, and click **Open Anyway**. The button stays there for about an hour after you try to open the app.
   - **macOS 13 and 14:** do the same, or **right-click** (or Ctrl-click) the app → **Open** → **Open** in the next dialog.

> This warning shows for any app that hasn't been signed with Apple's $99/year Developer ID. LocalPix is genuine — the warning is just macOS being cautious about software that hasn't paid for the certificate. After the first launch, you won't be prompted again.

### Windows

1. Double-click the installer (`LocalPix Setup *.exe`).
2. **Windows may show** *"Windows protected your PC"* via SmartScreen.
   - Click **More info**, then **Run anyway**.
3. Pick where to install LocalPix, or keep the suggested spot in your user folder — no admin password needed either way, as long as you can write to the folder. LocalPix always gets a folder of its own, so if you pick one that already has files in it, the app goes in a `LocalPix` subfolder.

> Same story as the macOS warning. SmartScreen flags software that hasn't been signed with a $300+ Windows code-signing certificate. LocalPix is genuine; it just hasn't paid for the sticker.

## How to use it

1. **Drag images** into the drop zone, or click to browse.
2. **Pick an output format** from the row of buttons (alphabetical: AVIF, BMP, GIF, ICO, JPEG, JPEG 2000, JPEG XL, OpenEXR, PNG, TIFF, WebP). Hover over any file type to see what it is good for.
3. **Tweak quality, effort, or other options** if you want — defaults are sensible for everyday use.
4. **Click Convert** on a file row or **Convert All** for a batch.

<img alt="LocalPix after converting a JPEG, a RAW photo and a PDF to WebP, with the space saved on each row" src="docs/converted.webp" width="720">

Converted files land in `~/Documents/LocalPix/` by default. Click **Change…** next to the output folder to pick somewhere else; LocalPix remembers your choice between launches.

**Max file size** — the slider under the drop zone caps how large a file can be added (default **250 MB**, up to 2 GB). Files are held in memory while they convert, so a cap keeps one giant file from slowing down or freezing the app on machines with less RAM; anything over the cap is skipped at drop time. Hover the **?** next to the label for the short version.

**Presets** — click **Save…** next to **Presets** to keep the current format, quality and transforms under a name, and pick it again any time, including after a restart. The output folder, filename template, max file size, theme and language are remembered on their own. Anything else goes back to its default when you reopen the app.

**Language** — LocalPix comes in English, German, Spanish, French, Brazilian Portuguese, Japanese and Simplified Chinese. It follows your system's language; the menu at the top right switches at any time. Everything except English is machine translated and hasn't been checked by a native speaker, so there may be mistakes. If you spot one, please [report it](https://github.com/zingiber96/LocalPix/issues/new) or [fix it](#translating).

## Checking for updates

LocalPix never checks for updates on its own — that would be a network call you didn't ask for. Instead, click **Check for updates** in the footer whenever you like. It fetches the latest release number from GitHub (anonymously — see the FAQ), compares it with the version you're running, and links you to the download page if there's something newer. Nothing is downloaded or installed automatically.

## Supported formats

### Inputs (formats LocalPix can read)

JPEG · PNG · WebP · AVIF · GIF · **HEIF/HEIC** · TIFF · BMP · **SVG** · **PSD** · **PDF** · **JPEG XL** · **JPEG 2000** · **OpenEXR** · **camera RAW**

PDF input converts one page, picked with the **PDF page to convert** field that
appears when a PDF is in the list, or every page with **Convert all pages**. Pages are
rasterised at 192 dpi via [PDFium](https://pdfium.googlesource.com/pdfium/), fully offline.
Password-protected PDFs have to be unlocked first.

Animated GIF, WebP, and AVIF files are read with all their frames. See
[Animated images](#animated-images).

Camera RAW covers DNG (including iPhone ProRAW), Canon CR2/CR3/CRW, Nikon
NEF/NRW, Sony ARW/SR2/SRF, Fujifilm RAF, Panasonic RW2, Olympus ORF, Pentax
PEF, and more. See [the FAQ](#faq) for what to expect.

### Outputs (formats LocalPix can save as)

JPEG · PNG · WebP · AVIF · **JPEG XL** · **JPEG 2000** · **OpenEXR** · GIF · TIFF · BMP · ICO

## Animated images

GIF, WebP, and AVIF can all hold an animation, and LocalPix converts between them with the timing, loop count, and transparency intact. When an animated file is in the list, an **Animation** group appears under the format options:

- **Animated files** — keep the animation, convert only the first frame, or save the frames as separate files (`name-f001.png`, `name-f002.png`, …) in any output format.
- **Max frame rate** and **Frames to keep** — drop frames to make a smaller file. The animation still runs for the same length of time.
- **Loop** — same as the source, forever, or a set number of plays.

The play button on a file row opens a preview of the original, the frames your settings would keep, and the converted file. Formats that can't hold an animation, such as JPEG and PNG, use the first frame unless you choose to save the frames.

Animated AVIF makes small files but is slow to encode. Small clips take seconds; long or large ones can take minutes. Fewer frames or a smaller size will speed it up. GIF stops at 50 frames per second, so a faster source loses some frames when saved as GIF. Frames can be up to 64 megapixels, about twice the size of 8K video.

Turning **Strip metadata** off has no effect on animated AVIF, or on animations that are resized, cropped or have frames dropped. Those are rebuilt frame by frame, without the original metadata.

## Connect AI apps

An AI app on the same computer, such as Claude, ChatGPT or LM Studio, can use LocalPix to convert images for you. Ask it something like "convert the photos in my Holiday folder to WebP, at most 2000 pixels wide". It works through [MCP](https://modelcontextprotocol.io), a common way for AI apps to use other programs. It is off until you turn it on.

1. Click **Connect AI apps** at the bottom of the LocalPix window.
2. Turn on **Let AI apps use LocalPix** and add the folders AI apps may use.
3. Follow the steps for your AI app in the same window. For Claude on a Mac it is one button. On Windows, LocalPix makes a file that you install from Claude's settings. ChatGPT and LM Studio need a few settings copied over.

**What an AI app can do:** convert, resize and compress images in those folders, and look up their format, size and dimensions. Converted files go to your LocalPix output folder, unless you ask for one of the allowed folders. Nothing is replaced or deleted, and metadata is removed unless you ask to keep it.

**What an AI app sees:** file and folder names, file sizes, dimensions and error messages. LocalPix doesn't give it your pictures, camera details or the location of a photo. Claude and ChatGPT are online services, so what they see is sent to the company behind them. With a model that runs on your own computer, as in LM Studio, it can all stay there.

The folder list limits what LocalPix does for an AI app. If the AI app has other ways to open your files, this doesn't change them.

To stop, turn the switch off. It takes effect right away.

## Privacy controls

By default, LocalPix **strips EXIF, GPS coordinates, and other metadata** from converted images. This is the safe choice if you're sharing photos publicly — your camera model, location, software, and timestamps stay private.

- Turn **Strip metadata** off if you want to keep all original metadata (e.g. preserving camera info for personal archives). This works for JPEG, PNG, WebP, and AVIF files; the other formats don't carry camera info over.
- Turn **Preserve color profile** on (with Strip on) if you want personal data scrubbed but need colors to render correctly in colour-managed apps (this keeps the ICC profile).

## FAQ

**Where do my converted files go?**
By default, `~/Documents/LocalPix/` (macOS) or `Documents\LocalPix\` (Windows). Change this in the app via the **Change…** button or the **Output → Change Output Folder…** menu (`⌘⇧O` / `Ctrl+Shift+O`).

**Why can't I save as HEIC?**
HEIC uses the HEVC codec, which has patent licensing complications that make it difficult to include in free, open-source software. LocalPix reads HEIC files (your iPhone photos) without issue, but doesn't write them. **AVIF** is the modern alternative — same container family, comparable compression, but royalty-free.

**Why can't I save as SVG or PSD?**
SVG is a vector format; converting a photo to SVG is a fundamentally different task ("tracing") that doesn't make sense for arbitrary images. PSD is a layered Photoshop format; LocalPix can read the flattened image but writing a useful `.psd` requires the source app's layer structure.

**Does LocalPix send my images anywhere?**
No. Everything happens on your computer. There's no analytics, no telemetry, no "phone home." You can verify by disconnecting from the internet or watching your firewall — LocalPix will keep working.

The one deliberate exception: clicking **Check for updates** in the footer makes a single anonymous request to
`https://api.github.com/repos/zingiber96/LocalPix/releases/latest` to compare version numbers. It carries no identifiers and no data about you or your images, it never runs in the background or on launch, and nothing is downloaded — if a newer version exists you get a link to the release page, and that's it. Don't click the button and LocalPix never touches the network. The what's new notes shown after an update are part of the app. A few links, such as **Help wiki**, **Donate**, **Report a mistake** and the one-time request for a GitHub star, open a page in your browser, and only when you click them.

**Does it work offline?**
Yes — once installed, you can be completely offline and LocalPix still works.

**How does it compare to online converters?**
Online converters upload your image to their server, process it, and let you download the result. That means:
- Slower (upload + download time)
- Privacy-sensitive (their server has your image, possibly logs it)
- Limited (max file size, max batch size, ads)
- Dependent on their service being up

LocalPix avoids all of that.

**Can ChatGPT or Claude see my photos through LocalPix?**
No. If you turn on [Connect AI apps](#connect-ai-apps), an AI app gets file names, sizes, dimensions and error messages, only for the folders you pick. It doesn't get the pictures. The connection is off unless you turn it on, and LocalPix itself sends nothing over the internet for it.

**Can I resize, rotate, or crop images while converting?**
Yes — open the **Transforms** section in the app (collapsed by default; click the chevron). You can resize (max dimension, percentage, or exact dimensions), rotate in 90° increments, flip horizontally or vertically, crop to a fixed aspect ratio (1:1, 4:3, 3:2, 16:9, or custom), and choose a resampling kernel. Transforms apply in a fixed order — crop → orient → resize — so the result is predictable. Global transforms apply to every file; the pencil button on a file row opens per-file settings (format, options, and transforms) that override the globals for just that file.

**Can I crop to an exact region instead of an aspect ratio?**
Yes — open a file's per-file settings (pencil button) and click **Open crop overlay…** in the Transforms section. Drag to select the region (corner/edge handles, optional aspect lock, live pixel readout); the selection is stored in source pixels and applied before any rotation or resize. Manual crop needs a format the browser can preview (not PSD, HEIF, TIFF, BMP, PDF, JPEG 2000, OpenEXR, or RAW).

<img alt="The LocalPix crop window with a selection drawn over a photo of purple foxgloves" src="docs/crop.webp" width="380">

**Can I convert an animated GIF to WebP or AVIF?**
Yes, and back again. Pick the output format and convert as usual; the animation is kept by default. See [Animated images](#animated-images) for the frame rate, loop, and frame options.

**Can I control how output files are named?**
Yes — the **Filename** field next to the output folder takes a template with tokens: `{name}` (original name), `{format}`, `{width}`, `{height}`, `{date}`, and `{n}` (auto-incrementing counter). For example `{name}-{width}x{height}` produces `photo-1920x1080.webp`. Leave it empty to keep the original filename.

**How does it handle camera RAW files?**
LocalPix develops the full sensor data, not the small preview inside the file. It uses the camera's white balance and any lens corrections stored in the file, so the result is close to the camera's own JPEG but not identical; brightness and contrast can differ. Output is 8 bits per channel in sRGB. There are no exposure or color controls, so use a RAW editor when you need those. Photos over 55 megapixels skip the color noise reduction that smaller ones get, because it needs too much memory. If a file comes from a camera LocalPix can't read yet, the conversion stops with a message; please [open an issue](../../issues) with the camera model.

**Will it support [other format]?**
See [ROADMAP.md](ROADMAP.md) and [Issues](../../issues) for what's planned.

**What's new in this version?**
See [CHANGELOG.md](CHANGELOG.md).

## Code signing policy

LocalPix isn't signed yet. The project is preparing an application to the [SignPath Foundation](https://signpath.org/), which signs open source software for free. The [code signing policy](https://localpix.org/code-signing.html) explains how releases are built, who approves them, and what will be signed.

- **Committer, reviewer and approver:** James Folsom ([zingiber96](https://github.com/zingiber96))
- **Privacy:** This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. See [Checking for updates](#checking-for-updates).

## Issues, ideas, contributions

- Found a bug or want a feature? [Open an issue](../../issues).
- Want to contribute code? See [For developers](#for-developers) below.

---

## For developers

LocalPix is an Electron app wrapping a Node.js HTTP server. The renderer is a single hand-written HTML file (no build step). The conversion engine is a mix of four libraries:

- **[sharp](https://sharp.pixelplumbing.com/)** — native libvips bindings, used for the hot path (JPEG, PNG, WebP, AVIF, GIF, TIFF). Fast and battle-tested.
- **[@imagemagick/magick-wasm](https://github.com/dlemstra/magick-wasm)** — ImageMagick compiled to WebAssembly, used for HEIC, PSD, BMP, JPEG XL, JPEG 2000, and OpenEXR. Slower than sharp on common formats but supports ~270 formats out of the box.
- **[@hyzyla/pdfium](https://github.com/hyzyla/pdfium)** — PDFium, the PDF engine in Chrome, compiled to WebAssembly. Renders PDF pages.
- **[flashraw](https://www.npmjs.com/package/flashraw)** — decodes camera RAW files, compiled to WebAssembly.

Adding a new format is one dispatch table entry per side (server + frontend config). No new dependencies needed.

### Project layout

```
LocalPix/
├── server.js              # Express server for the app's window
├── lib/
│   ├── convert.js         # Decoding, transforms, saving + ENCODERS dispatch table
│   ├── mcp.js             # AI app connection: its tools and folder limits
│   ├── magick.js          # Lazy-init wrapper around magick-wasm
│   ├── pdf.js             # PDF page rendering (PDFium)
│   ├── fonts/             # Font for Chinese, Japanese and Korean PDFs that don't embed one
│   ├── raw.js             # Camera RAW decoding (flashraw)
│   ├── animation.js       # Reads and writes animated GIF, WebP and AVIF
│   ├── avif-worker.js     # Worker thread for animated AVIF
│   └── avis.js            # Animated AVIF file wrapper
├── electron/
│   ├── main.js            # Electron main: window, menus, folder picker, dock-icon swap
│   ├── mcp.js             # The program AI apps start (no window)
│   ├── ai-setup.js        # Start command and Claude extension file for AI apps
│   └── preload.js         # contextBridge → window.localpix IPC API
├── public/
│   ├── index.html         # Single-file frontend (vanilla JS, no build)
│   ├── animation-core.js  # Animation headers and timing, shared with the server
│   ├── i18n.js            # Language list and text lookup, shared with Electron
│   └── i18n/              # One JSON file per translation
├── assets/                # Runtime icon variants (light/dark)
├── build/                 # Build-time icon source files
├── CHANGELOG.md
└── package.json           # electron-builder config in the "build" key
```

### Requirements

- [Node.js](https://nodejs.org/) v22+ and npm

### Run from source

```bash
git clone https://github.com/zingiber96/LocalPix.git localpix
cd localpix
npm install

npm start          # plain HTTP server at localhost:3000
npm run app        # Electron desktop window (the full LocalPix experience)
```

### Build distributables locally

```bash
npm run dist:mac       # macOS .dmg (Apple Silicon)
npm run dist:win       # Windows installer .exe (x64)
npm run dist:win-all   # Windows x64 AND ARM64
npm run dist:store     # Microsoft Store package .appx (x64, Windows only)
npm run dist:all       # macOS + Windows x64 in one shot
```

Output lands in `release/`. macOS builds require macOS. Windows builds cross-compile cleanly from macOS — `electron-builder` auto-downloads Wine + NSIS on first run (~25 MB, cached afterward), and the `dist:win` / `dist:win-all` / `dist:all` scripts auto-fetch the Windows-platform `sharp` native binaries via `_prep:win-x64` / `_prep:win-arm64` hooks.

### Cut a release (recommended path)

Local builds are for development. **Actual releases are built by GitHub Actions** so they're reproducible and platform-correct — see [`.github/workflows/release.yml`](.github/workflows/release.yml).

```bash
# 1. On dev: bump the version in package.json, package-lock.json and the
#    footer of public/index.html, and date the CHANGELOG.md section
# 2. On dev: check README.md against the new version (formats, options,
#    install steps, system requirements, screenshots in docs/)
# 3. Prepare the same update for localpix.org in the LocalPix-Site repo
# 4. Merge dev into main with a pull request, then tag that commit
git tag vx.y.z
git push origin vx.y.z
```

**Every release updates this README and the [LocalPix-Site](https://github.com/zingiber96/LocalPix-Site) repo.** A release isn't finished until both describe the new version. Merge the site update once the release is published, so the site never describes a version people can't download yet.

A few minutes later, a **draft release** appears in the Releases page with the DMG + EXE attached and release notes auto-extracted from CHANGELOG.md. Review the draft, then click Publish.

For testing the build pipeline without creating a release, use the **workflow_dispatch** trigger from the Actions tab — artifacts will be uploaded to the workflow run only.

### Adding a new output format

1. Add an entry to `ENCODERS` in `lib/convert.js` (existing entries are good templates — sharp-native ones return `pipeline.format().toBuffer()`, magick-routed ones go through `lib/magick.js`).
2. Add an entry to `FORMAT_OPTIONS` in `public/index.html` for the UI options panel.
3. Add a `<button>` to the segmented selector and an `<option>` to the hidden `<select>` (kept in sync alphabetically).

That's it — the endpoint logic, dispatch, and per-file UI all flow from these three additions.

### Translating

Translations are plain JSON files in `public/i18n/`, with the English text on the left and the translation on the right.

1. Copy `public/i18n/es.json` to `public/i18n/<code>.json` (`it.json`, `pt-PT.json`, …) and translate the right-hand side.
2. Add the code and the language's own name to `LANGUAGES` in `public/i18n.js`.
3. Run `node test/i18n.cjs`. It catches lost `{placeholders}` and lists anything not translated yet, which the app shows in English.

If you speak one of the languages and have checked the whole file, take its code off `MACHINE_TRANSLATED` in `public/i18n.js`. That removes the "Machine translation" note from the footer for that language.

When you add interface text, wrap it in `t('…')` (or `tn('{n} file', '{n} files', n)` when it counts something), or mark it with `data-i18n` in the HTML. The same test then lists it as needing a translation.

### Dependencies

| Package | Purpose |
|---|---|
| `express` | HTTP server |
| `express-rate-limit` | Brake on runaway local scripts |
| `multer` | Multipart upload handling |
| `sharp` | Native image processing for the hot path |
| `@imagemagick/magick-wasm` | WASM ImageMagick for the long-tail formats |
| `@hyzyla/pdfium` | WASM build of PDFium, renders PDF pages |
| `flashraw` | WASM decoder for camera RAW files |
| `@modelcontextprotocol/server` | Speaks MCP with AI apps |
| `zod` | Describes and checks what AI apps may ask for |

### Contributing

Pull requests welcome, into the `dev` branch. For substantive changes (new features, architectural shifts), open an issue first to discuss the approach. See [CONTRIBUTING.md](CONTRIBUTING.md) for the details, and [SECURITY.md](SECURITY.md) for reporting a security problem privately.

The codebase aims to be readable without a deep dive — single-file frontend, single-file server, no transpilation step on the renderer side. If something feels mysterious, that's a documentation bug; let me know.

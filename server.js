// LocalPix — local, offline, multi-format image converter.
// Single Express server: serves the static frontend and exposes one
// conversion endpoint that dispatches by target format.

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const magick = require('./lib/magick');
const pdf = require('./lib/pdf');
const animation = require('./lib/animation');
const raw = require('./lib/raw');

// Output dir and port are configurable so the same server can run as a
// standalone process (`npm start`) or be embedded in the Electron app.
// LOCALCONVERT_OUTPUT_DIR is honoured as a one-version-back fallback so
// users who set the env var under the previous app name don't lose their
// configuration on upgrade. The WEBP_OUTPUT_DIR env from the original
// WEBPConvert release is no longer recognized (two renames is enough).
//
// outputDir is mutable at runtime so the Electron host can update it when
// the user picks a new folder via the native dialog. Web mode reads
// the env var at startup and never reassigns.
let outputDir =
  process.env.LOCALPIX_OUTPUT_DIR ||
  process.env.LOCALCONVERT_OUTPUT_DIR ||
  path.join(__dirname, 'output');
const DEFAULT_PORT = parseInt(process.env.PORT, 10) || 3000;
const APP_VERSION = require('./package.json').version;

function getOutputDir() {
  return outputDir;
}

// Set a new output directory. Creates the folder if it doesn't exist, and
// throws if the path isn't writable. Called by the Electron host after the
// user picks a folder.
function setOutputDir(newDir) {
  if (typeof newDir !== 'string' || !newDir) {
    throw new Error('Output directory path must be a non-empty string.');
  }
  const resolved = path.resolve(newDir);
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, { recursive: true });
  }
  fs.accessSync(resolved, fs.constants.W_OK);
  outputDir = resolved;
  return outputDir;
}

// -- Accepted input formats ---------------------------------------------------
// Symmetric: also writable. Asymmetric inputs (SVG, PSD, HEIF) are documented
// in the README and excluded from the output dispatch table below.
//
// Decode strategy: sharp handles the formats its prebuilt libvips reads
// natively (JPEG/PNG/WebP/AVIF/GIF/TIFF — see SHARP_NATIVE_SOURCES below).
// Everything else (HEIF, PSD, BMP, JXL, JP2, EXR) is routed through
// magick-wasm (lib/magick.js), which decodes to raw RGBA that we hand back to
// sharp for the rest of the pipeline. PDF and camera RAW have decoders of
// their own (lib/pdf.js, lib/raw.js). This unifies what used to be four bespoke decoder libraries (ag-psd, heic-decode,
// libheif-js, bmp-js) into one consistent code path.
//
// HEIF policy: we accept .heic/.heif (HEVC-in-HEIF) as input. We do NOT
// encode HEIF/HEIC because that requires shipping an HEVC encoder (x265)
// whose patent-pool licensing is incompatible with an open-source release.
// AVIF — same HEIF container with the royalty-free AV1 codec — covers the
// "modern, highly compressed" use case on the output side. magick-wasm's
// build also excludes HEVC encoding for the same reason.
const INPUT_MIMES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif',
  'image/gif',
  'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence',
  'image/tiff', 'image/bmp', 'image/svg+xml',
  'image/vnd.adobe.photoshop', 'application/x-photoshop',
  'application/photoshop', 'application/psd', 'image/x-photoshop',
  'image/jxl',
  'image/jp2', 'image/jpx', 'image/jpm',
  'image/x-exr', 'image/exr', 'image/aces',
  'application/pdf',
  // Camera RAW files are matched by extension only (raw.EXTENSIONS): browsers
  // send no MIME type for most of them, and image/tiff for some.
]);
const INPUT_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif',
  '.heic', '.heif', '.heics', '.heifs',
  '.tif', '.tiff', '.bmp', '.svg', '.psd',
  '.jxl', '.pdf',
  '.jp2', '.j2k', '.jpf', '.jpx',
  '.exr',
  ...raw.EXTENSIONS,
]);

// -- Small helpers ------------------------------------------------------------
function clamp(value, lo, hi, fallback) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

function parseHexColor(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, alpha: 1 };
}

// detectSourceKind: which decoder path do we take?
// Returns one of: jpeg, png, webp, avif, gif, heif, tiff, bmp, svg, psd, jxl,
// jp2, exr, pdf, raw, unknown.
function detectSourceKind(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  if (raw.EXTENSIONS.has(ext)) return 'raw';
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === '.psd' || mime.includes('photoshop') || mime === 'application/psd') return 'psd';
  if (ext === '.bmp' || mime === 'image/bmp') return 'bmp';
  if (
    ['.heic', '.heif', '.heics', '.heifs'].includes(ext) ||
    mime.startsWith('image/heic') ||
    mime.startsWith('image/heif')
  ) return 'heif';
  if (ext === '.svg' || mime === 'image/svg+xml') return 'svg';
  if (ext === '.gif' || mime === 'image/gif') return 'gif';
  if (ext === '.png' || mime === 'image/png') return 'png';
  if (ext === '.webp' || mime === 'image/webp') return 'webp';
  if (ext === '.avif' || mime === 'image/avif') return 'avif';
  if (ext === '.jxl' || mime === 'image/jxl') return 'jxl';
  if (['.jp2', '.j2k', '.jpf', '.jpx'].includes(ext) ||
      ['image/jp2', 'image/jpx', 'image/jpm'].includes(mime)) return 'jp2';
  if (ext === '.exr' || ['image/x-exr', 'image/exr', 'image/aces'].includes(mime)) return 'exr';
  if (['.tif', '.tiff'].includes(ext) || mime === 'image/tiff') return 'tiff';
  if (['.jpg', '.jpeg'].includes(ext) || mime === 'image/jpeg' || mime === 'image/jpg') return 'jpeg';
  return 'unknown';
}

// Source kinds that sharp's prebuilt libvips decodes natively. Anything not
// in this set (plus SVG, which has its own density-aware path) is routed
// through magick-wasm. Keeping this small and explicit means the WebP
// byte-identical guarantee — which depends on staying inside the sharp
// pipeline for the hot path — is enforced structurally, not by accident.
const SHARP_NATIVE_SOURCES = new Set([
  'jpeg', 'png', 'webp', 'avif', 'gif', 'tiff',
]);

// Build a sharp pipeline from the uploaded buffer. SVG keeps its density-
// aware decode; sharp-native formats pass through unchanged; everything else
// is decoded by magick-wasm to raw RGBA and re-entered into sharp's pipeline.
async function buildSourcePipeline(file, sourceKind, { density, pdfPage, keepMetadata }) {
  if (sourceKind === 'svg') {
    return sharp(file.buffer, { density });
  }

  if (sourceKind === 'pdf') {
    // PDFium rasterises one page (1-based, clamped to the document) at the
    // same density used for SVG input, then re-enters the sharp pipeline.
    const { png } = await pdf.renderPageToPng(file.buffer, { page: pdfPage, density });
    return sharp(png);
  }

  if (sourceKind === 'raw') {
    const { width, height, data, exif } = await raw.decodeToRawRgba(file.buffer);
    // Every pixel is opaque, so drop the alpha channel.
    const pipeline = sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha();
    // Decoded pixels carry no metadata, so put it back if it's wanted.
    return keepMetadata ? pipeline.withExif(exif) : pipeline;
  }

  // sharp reads still AVIF but refuses image sequences (major brand 'avis'),
  // so an animated one gets its first frame from magick-wasm.
  if (sourceKind === 'avif' && file.buffer.toString('latin1', 8, 12) === 'avis') {
    const { width, height, frames } = await magick.decodeSequence(file.buffer, 0, 1);
    return sharp(frames[0], { raw: { width, height, channels: 4 } });
  }

  if (SHARP_NATIVE_SOURCES.has(sourceKind)) {
    return sharp(file.buffer);
  }

  // heif, psd, bmp, jxl, jp2, exr — and any future format magick-wasm reads.
  // See lib/magick.js for the wrapper; Phase 0 validation report for the
  // per-format gating decisions and known limitations (no Ghostscript so
  // PDF input needs a separate decoder; HEIC output stays excluded).
  const { width, height, data } = await magick.decodeToRawRgba(file.buffer);
  return sharp(data, { raw: { width, height, channels: 4 } });
}

// -- ICO encoder (inline) -----------------------------------------------------
// ICO container format: 6-byte ICONDIR header + 16-byte ICONDIRENTRY per image
// + concatenated PNG buffers. We embed PNGs (not raw BMP) since every modern
// OS supports PNG-in-ICO and it keeps file sizes small.
function packIco(pngBuffers, sizes) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);     // reserved
  header.writeUInt16LE(1, 2);     // type = 1 (icon)
  header.writeUInt16LE(count, 4); // image count

  const dirEntries = Buffer.alloc(16 * count);
  let offset = header.length + dirEntries.length;
  for (let i = 0; i < count; i++) {
    const size = sizes[i];
    const buf = pngBuffers[i];
    const e = i * 16;
    dirEntries.writeUInt8(size >= 256 ? 0 : size, e + 0); // width  (0 = 256)
    dirEntries.writeUInt8(size >= 256 ? 0 : size, e + 1); // height (0 = 256)
    dirEntries.writeUInt8(0, e + 2);                       // palette colours
    dirEntries.writeUInt8(0, e + 3);                       // reserved
    dirEntries.writeUInt16LE(1, e + 4);                    // colour planes
    dirEntries.writeUInt16LE(32, e + 6);                   // bits per pixel
    dirEntries.writeUInt32LE(buf.length, e + 8);           // image size
    dirEntries.writeUInt32LE(offset, e + 12);              // offset to data
    offset += buf.length;
  }
  return Buffer.concat([header, dirEntries, ...pngBuffers]);
}

// Apply the v1.2 transforms (rotate, flip, crop, resize) to a sharp pipeline.
// Called once at the endpoint level, between buildSourcePipeline() and the
// encoder. Order is fixed (orient → crop → resize) and matches the user's
// mental model of what should happen first.
//
// Defaults match "no transform": when the incoming opts are null/undefined
// or every field is at its default, this function is a no-op on the pipeline.
// That preserves the WebP byte-identical guarantee for callers that don't
// send a `transforms` form field.
//
// Returns a (possibly modified) sharp pipeline.
async function applyTransforms(pipeline, t) {
  if (!t || typeof t !== 'object') return pipeline;

  let p = pipeline;

  // Track the logical width/height through each step so the later steps
  // (aspect crop, percentage resize) see post-transform dimensions instead
  // of the original metadata. One cheap header read up front; only runs
  // when a transforms payload is present, so the byte-identical default
  // path never touches it.
  const meta0 = await pipeline.clone().metadata();
  let curW = meta0.width || 0;
  let curH = meta0.height || 0;

  // 0) EXIF auto-orient. Browsers display previews auto-oriented, so every
  //    coordinate the user produced against them (a manual crop box, the
  //    expected rotate/resize geometry) lives in ORIENTED space — but the
  //    decoder hands us the stored, unrotated pixels. Bake the orientation
  //    in first so server geometry matches the preview the user drew on.
  //    Runs only inside a transforms payload, so the default convert path
  //    (and the WebP byte-identical guarantee) is untouched. autoOrient()
  //    is a distinct sharp operation from rotate(), so it composes with the
  //    explicit 90° rotate in step 2.
  if ((meta0.orientation || 1) !== 1) {
    p = p.autoOrient();
    // Orientations 5-8 encode a 90°/270° rotation — logical dims swap.
    if (meta0.orientation >= 5) [curW, curH] = [curH, curW];
  }

  // 1) Explicit pixel crop (the manual crop overlay). The box is expressed
  //    in the pixel space of the preview the user drew on — which browsers
  //    render auto-oriented — so it's applied after the EXIF bake above and
  //    before the user's own rotate/flip. When a box is present the
  //    aspect-ratio crop below is skipped.
  const explicitBox = parseExplicitCropBox(t.crop);
  if (explicitBox && curW && curH) {
    const c = clampCropBox(explicitBox, curW, curH);
    if (c) {
      p = p.extract(c);
      curW = c.width;
      curH = c.height;
    }
  }

  // 2) Rotate. Only fixed 90° increments are accepted; anything else is a
  //    no-op so a malformed input doesn't accidentally rotate by 7°.
  if (t.rotate === 90 || t.rotate === 180 || t.rotate === 270) {
    p = p.rotate(t.rotate);
    if (t.rotate !== 180) [curW, curH] = [curH, curW];
  }

  // 3) Flip. sharp.flip() is vertical (top↔bottom mirror); .flop() is
  //    horizontal (left↔right). Apply each independently.
  if (t.flip && t.flip.vertical) p = p.flip();
  if (t.flip && t.flip.horizontal) p = p.flop();

  // 4) Crop to aspect ratio (center crop) — post-rotation dimensions.
  const cropAspect = explicitBox ? null : parseCropAspect(t.crop);
  if (cropAspect && curW && curH) {
    const cropBox = computeCenterCrop(curW, curH, cropAspect[0], cropAspect[1]);
    if (cropBox) {
      p = p.extract(cropBox);
      curW = cropBox.width;
      curH = cropBox.height;
    }
  }

  // 5) Resize.
  if (t.resize && t.resize.mode && t.resize.mode !== 'none') {
    const kernel = ['nearest', 'cubic', 'mitchell', 'lanczos2', 'lanczos3'].includes(t.kernel)
      ? t.kernel
      : 'lanczos3';
    const upscale = !!t.resize.upscale;

    if (t.resize.mode === 'max') {
      // Bound the long edge. Either width or height (or both) may be set;
      // sharp's fit:'inside' preserves aspect within the box.
      const w = parsePositiveInt(t.resize.width);
      const h = parsePositiveInt(t.resize.height);
      if (w || h) {
        p = p.resize({
          width: w || null,
          height: h || null,
          fit: 'inside',
          withoutEnlargement: !upscale,
          kernel,
        });
      }
    } else if (t.resize.mode === 'exact') {
      // Produce exactly width × height. fit:'cover' center-crops if the
      // source aspect doesn't match. We do NOT honour upscale=false for
      // 'exact' — "exact 800x600" is a contradiction with "no enlargement"
      // when source is smaller, so we always allow enlargement here.
      const w = parsePositiveInt(t.resize.width);
      const h = parsePositiveInt(t.resize.height);
      if (w && h) {
        p = p.resize({ width: w, height: h, fit: 'cover', position: 'centre', kernel });
      }
    } else if (t.resize.mode === 'percentage') {
      const pct = parsePositiveInt(t.resize.percentage);
      // pct === 100 is a no-op; pct > 100 with upscale=false is also a
      // no-op (user explicitly disabled enlargement).
      if (pct && pct !== 100 && !(pct > 100 && !upscale) && curW && curH) {
        const w = Math.max(1, Math.round((curW * pct) / 100));
        const h = Math.max(1, Math.round((curH * pct) / 100));
        p = p.resize({ width: w, height: h, fit: 'fill', kernel });
      }
    }
  }

  return p;
}

// Parse the manual crop overlay's explicit pixel box from a transforms crop
// object: { box: { left, top, width, height } } in original source pixels.
// Returns null for anything malformed.
function parseExplicitCropBox(crop) {
  if (!crop || typeof crop !== 'object' || !crop.box || typeof crop.box !== 'object') return null;
  const left = Number.parseInt(crop.box.left, 10);
  const top = Number.parseInt(crop.box.top, 10);
  const width = Number.parseInt(crop.box.width, 10);
  const height = Number.parseInt(crop.box.height, 10);
  if (![left, top, width, height].every(Number.isFinite)) return null;
  if (left < 0 || top < 0 || width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}

// Clamp a crop box to the image bounds. Returns null when the box lies
// entirely outside the image (in which case the crop is skipped).
function clampCropBox(box, srcW, srcH) {
  if (box.left >= srcW || box.top >= srcH) return null;
  return {
    left: box.left,
    top: box.top,
    width: Math.min(box.width, srcW - box.left),
    height: Math.min(box.height, srcH - box.top),
  };
}

function parsePositiveInt(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseCropAspect(crop) {
  if (!crop || !crop.aspect || crop.aspect === 'none') return null;
  switch (crop.aspect) {
    case '1:1':  return [1, 1];
    case '4:3':  return [4, 3];
    case '16:9': return [16, 9];
    case '3:2':  return [3, 2];
    case 'custom': {
      const w = Number(crop.customW);
      const h = Number(crop.customH);
      return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
        ? [w, h] : null;
    }
    default: return null;
  }
}

// Compute the largest center-cropped rectangle of (aspectW : aspectH) that
// fits inside (srcW × srcH). Returns null when the source already matches
// the target aspect (no crop needed).
function computeCenterCrop(srcW, srcH, aspectW, aspectH) {
  const srcAspect = srcW / srcH;
  const targetAspect = aspectW / aspectH;
  if (Math.abs(srcAspect - targetAspect) < 1e-6) return null;

  let cropW, cropH;
  if (srcAspect > targetAspect) {
    // Source is wider — crop left + right.
    cropH = srcH;
    cropW = Math.round(srcH * targetAspect);
  } else {
    // Source is taller — crop top + bottom.
    cropW = srcW;
    cropH = Math.round(srcW / targetAspect);
  }
  return {
    left: Math.max(0, Math.round((srcW - cropW) / 2)),
    top: Math.max(0, Math.round((srcH - cropH) / 2)),
    width: cropW,
    height: cropH,
  };
}

// Apply the two global metadata toggles to a sharp pipeline. Called by each
// sharp-native encoder right before its format-specific step.
//
// Defaults match historical behaviour: sharp strips all metadata unless told
// otherwise. opts._stripMetadata=true (the default when the frontend toggle
// is checked, also the default when the field is absent) keeps that, so the
// WebP byte-identical guarantee is preserved when callers don't engage the
// new toggles.
//
// The toggles only meaningfully affect sharp-native output formats. For
// magick-encoded outputs (BMP, JXL, and future ones routed through
// lib/magick.js), metadata is implicitly stripped at the raw-RGBA bridge
// regardless of toggle state — the source's EXIF/ICC was already discarded
// by the time we hand pixels to magick. A future enhancement could route
// ICC/EXIF separately through the magick encode call.
function applyMetadataOptions(pipeline, opts) {
  if (opts._stripMetadata === false) {
    // User explicitly opted in to preserving all metadata.
    return pipeline.keepMetadata();
  }
  if (opts._preserveColorProfile === true) {
    // Strip personal data (EXIF, GPS, XMP) but keep the colour profile so
    // colours don't shift after conversion.
    return pipeline.keepIccProfile();
  }
  // Default: strip everything. No-op on the pipeline — sharp does this
  // by default unless we ask it to keep something.
  return pipeline;
}

// -- Filename templates --------------------------------------------------------
// Render the user's output-filename template into a safe stem (no extension).
// Tokens: {name} {format} {date} {width} {height} {n}. Unknown {tokens} are
// left literal. {n} is resolved against the live output dir: the smallest
// positive integer whose rendered name is free, so a batch naturally counts
// 1, 2, 3… Sanitization strips path separators and characters that are
// invalid on macOS/Windows; resolveOutputPath() re-validates downstream.
//
// tokens.name (the uploaded file's original stem) is attacker-controlled —
// multer doesn't sanitize originalname — so it's run through sanitizeStem()
// once up front, and every candidate built from `stem` is basename()'d
// immediately before it touches the filesystem in the {n}-collision probe
// below. Closes CodeQL's path-injection alert structurally, mirroring
// resolveOutputPath()'s defensive re-normalization.
//
// `suffix` is text the caller will add after the stem (frame numbers), so
// the {n} probe looks for the names that will really be written.
function renderFilenameStem(template, tokens, ext, suffix = '') {
  const safeName = sanitizeStem(tokens.name);
  let stem = String(template)
    .replaceAll('{name}', safeName)
    .replaceAll('{format}', tokens.format)
    .replaceAll('{date}', tokens.date)
    .replaceAll('{width}', tokens.width != null ? String(tokens.width) : '')
    .replaceAll('{height}', tokens.height != null ? String(tokens.height) : '');

  stem = sanitizeStem(stem);
  if (!stem.replace(/\{n\}/g, '')) stem = safeName + (stem.includes('{n}') ? '_{n}' : '');

  if (stem.includes('{n}')) {
    const dir = path.resolve(outputDir);
    for (let n = 1; n < 100000; n++) {
      const candidate = path.basename(stem.replaceAll('{n}', String(n)));
      if (!fs.existsSync(path.join(dir, `${candidate}${suffix}.${ext}`))) return candidate;
    }
    // Pathological: 100k collisions — fall through with n stripped and let
    // resolveOutputPath()'s timestamp suffix disambiguate.
    stem = stem.replaceAll('{n}', '');
  }
  return path.basename(sanitizeStem(stem)) || safeName;
}

// Strips path separators / OS-reserved characters, then trims leading and
// trailing whitespace-or-dot characters. Deliberately NOT a single
// ^[\s.]+|[\s.]+$ regex — that pattern (anchors + alternation + quantifier
// under the g flag) is what CodeQL's js/polynomial-redos query flagged on
// attacker-controlled input. This two-pointer scan is linear in the input
// length by construction — no backtracking is possible.
function sanitizeStem(s) {
  const stripped = String(s)
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-');
  const isTrimChar = (c) => c === '.' || /\s/.test(c);
  let start = 0;
  let end = stripped.length;
  while (start < end && isTrimChar(stripped[start])) start++;
  while (end > start && isTrimChar(stripped[end - 1])) end--;
  return stripped.slice(start, end);
}

function localDateStr() {
  const d = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// -- Output dispatch table ----------------------------------------------------
// Each entry: { ext, encode(pipeline, opts, ctx) -> Buffer }.
// To add a future format, add an entry here and a matching entry to
// FORMAT_OPTIONS in public/index.html. No endpoint changes required.
//
// v1 decisions captured here for future maintainers:
//   * Target format + options are GLOBAL (one selection per batch).
//     Per-file overrides are a v1.1 candidate.
//   * Animated inputs are flattened to the first frame unless the request
//     carries an `animation` field (v1.5; see the endpoint below).
//
// For an animation, ctx.animation holds { delay, loop } and the pipeline
// holds every frame. GIF and WebP are the two sharp can encode that way;
// animated AVIF has its own path in convertAnimation().
const ENCODERS = {
  jpeg: {
    ext: 'jpg',
    async encode(pipeline, opts) {
      const quality = clamp(opts.quality, 1, 100, 80);
      const progressive = !!opts.progressive;
      const bg = parseHexColor(opts.background) || { r: 255, g: 255, b: 255, alpha: 1 };
      // JPEG has no alpha. Flatten transparent sources onto bg to avoid the
      // libjpeg "transparent = black" pitfall.
      const meta = await pipeline.clone().metadata();
      let out = applyMetadataOptions(pipeline, opts);
      if (meta.hasAlpha) out = out.flatten({ background: bg });
      return out.jpeg({ quality, mozjpeg: true, progressive }).toBuffer();
    },
  },

  png: {
    ext: 'png',
    async encode(pipeline, opts) {
      const compressionLevel = clamp(opts.compressionLevel, 0, 9, 6);
      const palette = !!opts.palette;
      return applyMetadataOptions(pipeline, opts)
        .png({ compressionLevel, palette }).toBuffer();
    },
  },

  webp: {
    ext: 'webp',
    async encode(pipeline, opts, ctx) {
      const lossless = !!opts.lossless;
      const quality = clamp(opts.quality, 1, 100, 80);
      const effort = clamp(opts.effort, 0, 6, 4);
      // alphaQuality is fixed at 100 (not exposed in UI) to preserve
      // byte-identical output with the pre-LocalConvert WebP defaults
      // (which were inherited unchanged by LocalConvert and now LocalPix).
      return applyMetadataOptions(pipeline, opts)
        .webp({ quality, lossless, effort, alphaQuality: 100, ...(ctx && ctx.animation) }).toBuffer();
    },
  },

  avif: {
    ext: 'avif',
    async encode(pipeline, opts) {
      const lossless = !!opts.lossless;
      const quality = clamp(opts.quality, 1, 100, 50);
      const effort = clamp(opts.effort, 0, 9, 4);
      return applyMetadataOptions(pipeline, opts)
        .avif({ quality, lossless, effort }).toBuffer();
    },
  },

  jxl: {
    ext: 'jxl',
    async encode(pipeline, opts, ctx) {
      // JPEG XL — modern, royalty-free, generally better than WebP at
      // similar quality. Sharp's prebuilt libvips doesn't include libjxl,
      // so we encode via magick-wasm. Default effort 7 matches libjxl's
      // default (high compression, slow); users wanting speed crank it
      // down. Quality 80 ≈ visually lossless for photos.
      const quality = clamp(opts.quality, 1, 100, 80);
      const effort = clamp(opts.effort, 1, 9, 7);
      const { data, info } = await pipeline
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (ctx) ctx.outDims = { width: info.width, height: info.height };
      return magick.encodeFromRawRgba(
        { width: info.width, height: info.height, data },
        'jxl',
        { quality, defines: { effort: String(effort) } },
      );
    },
  },

  jp2: {
    ext: 'jp2',
    async encode(pipeline, opts, ctx) {
      // JPEG 2000 — sharp's prebuilt libvips doesn't include OpenJPEG, so
      // encode via magick-wasm like JXL/BMP. Quality maps to magick's
      // rate-control; 100 switches the encoder to reversible (lossless).
      const quality = clamp(opts.quality, 1, 100, 80);
      const { data, info } = await pipeline
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (ctx) ctx.outDims = { width: info.width, height: info.height };
      return magick.encodeFromRawRgba(
        { width: info.width, height: info.height, data },
        'jp2',
        { quality },
      );
    },
  },

  exr: {
    ext: 'exr',
    async encode(pipeline, opts, ctx) {
      // OpenEXR — HDR interchange format (VFX/render pipelines). No lossy
      // quality knob exposed; magick writes half-float scanlines with ZIP
      // compression by default. Encoded via magick-wasm (not in libvips).
      const { data, info } = await pipeline
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (ctx) ctx.outDims = { width: info.width, height: info.height };
      return magick.encodeFromRawRgba(
        { width: info.width, height: info.height, data },
        'exr',
      );
    },
  },

  gif: {
    ext: 'gif',
    async encode(pipeline, opts, ctx) {
      const colours = clamp(opts.colors, 2, 256, 256);
      const effort = clamp(opts.effort, 1, 10, 7);
      const loop = clamp(opts.loop, 0, 65535, 0);
      return applyMetadataOptions(pipeline, opts)
        .gif({ colours, effort, loop, ...(ctx && ctx.animation) }).toBuffer();
    },
  },

  tiff: {
    ext: 'tiff',
    async encode(pipeline, opts) {
      const compression = ['lzw', 'deflate', 'jpeg', 'none'].includes(opts.compression)
        ? opts.compression
        : 'lzw';
      const tiffOpts = { compression };
      if (compression === 'jpeg') tiffOpts.quality = clamp(opts.quality, 1, 100, 80);
      return applyMetadataOptions(pipeline, opts).tiff(tiffOpts).toBuffer();
    },
  },

  bmp: {
    ext: 'bmp',
    async encode(pipeline, opts, ctx) {
      // sharp cannot write BMP; produce raw RGBA and hand to magick-wasm.
      const { data, info } = await pipeline
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (ctx) ctx.outDims = { width: info.width, height: info.height };
      return magick.encodeFromRawRgba(
        { width: info.width, height: info.height, data },
        'bmp',
      );
    },
  },

  ico: {
    ext: 'ico',
    async encode(pipeline, opts, ctx) {
      const allowed = [16, 32, 48, 64, 128, 256];
      const requested = Array.isArray(opts.sizes) && opts.sizes.length
        ? opts.sizes.map(Number).filter((n) => allowed.includes(n))
        : [16, 32, 48];
      const sizes = [...new Set(requested)].sort((a, b) => a - b);
      if (!sizes.length) sizes.push(32);

      // Materialise the source as a PNG once, then resize from that for each
      // requested icon size. fit:'contain' with transparent padding handles
      // non-square sources (pad, do not crop or stretch).
      if (ctx) {
        const largest = sizes[sizes.length - 1];
        ctx.outDims = { width: largest, height: largest };
      }
      const srcPng = await pipeline.png().toBuffer();
      const pngBuffers = [];
      for (const size of sizes) {
        const buf = await sharp(srcPng)
          .resize({
            width: size,
            height: size,
            fit: 'contain',
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .png({ compressionLevel: 9 })
          .toBuffer();
        pngBuffers.push(buf);
      }
      return packIco(pngBuffers, sizes);
    },
  },
};

// -- Animation (v1.5) ---------------------------------------------------------
// The request opts in with an `animation` form field:
//   { mode: 'keep' | 'frames', every, fps, loop }
//     keep    animated GIF/WebP/AVIF in, animated GIF/WebP/AVIF out
//     frames  each chosen frame becomes its own file, in any output format
//     every   keep one frame in this many (default 1)
//     fps     maximum frame rate (default 0, no limit)
//     loop    times to play, 0 for forever (default: same as the source)
// Without the field, or for a still, nothing below runs and the original
// single-image path handles the request unchanged.
function parseAnimationRequest(raw) {
  if (!raw) return null;
  const a = JSON.parse(raw);
  if (!a || !['keep', 'frames'].includes(a.mode)) return null;
  return {
    mode: a.mode,
    every: clamp(a.every, 1, 1000, 1),
    fps: clamp(a.fps, 0, 1000, 0),
    loop: a.loop == null ? null : clamp(a.loop, 0, 65535, 0),
  };
}

// Convert a whole animation to one animated file.
async function convertAnimation(file, sourceKind, info, request, { targetFormat, opts, transforms }) {
  const { index, delay } = animation.planFrames(info.delays, { ...request, target: targetFormat });
  const timing = { delay, loop: request.loop ?? info.loop };
  const count = index.length;
  const transform = transforms ? (p) => applyTransforms(p, transforms) : null;

  // Every frame kept as it is, between two formats sharp handles: let it
  // stream the file straight through.
  if (!transform && count === info.frames && sourceKind !== 'avif' && targetFormat !== 'avif') {
    const buffer = await ENCODERS[targetFormat]
      .encode(animation.openWhole(file.buffer), opts, { animation: timing });
    return { buffer, count, outDims: { width: info.width, height: info.height } };
  }

  const frames = animation.readFrames(file.buffer, sourceKind, info, index, transform);
  if (count === 1) {
    // Skipping left a single frame, so save it as the still image it now is.
    const { value: frame } = await frames.next();
    await frames.return();
    const buffer = await ENCODERS[targetFormat].encode(animation.openFrame(frame), opts, {});
    return { buffer, count, outDims: { width: frame.width, height: frame.height } };
  }
  if (targetFormat === 'avif') {
    const { buffer, width, height } = await animation.encodeAvif(frames, {
      ...timing,
      count,
      quality: clamp(opts.quality, 1, 100, 50),
      effort: clamp(opts.effort, 0, 9, 4),
    });
    return { buffer, count, outDims: { width, height } };
  }
  const { pipeline, width, height } = await animation.joinFrames(frames, count);
  const buffer = await ENCODERS[targetFormat].encode(pipeline, opts, { animation: timing });
  return { buffer, count, outDims: { width, height } };
}

// -- App factory --------------------------------------------------------------
function createApp() {
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const app = express();

  // Upload size caps. The user's "Max file size" slider travels as a
  // ?maxBytes= query param (bytes) so the server enforces the same cap the
  // UI shows; requests without one (slider at "No limit", or older clients)
  // get only the absolute ceiling. The ceiling exists because uploads buffer
  // fully in memory (multer.memoryStorage) — a runaway local script must not
  // be able to grow the process without bound. multer fixes its limits at
  // construction time, so the middleware is built per request.
  const UPLOAD_CEILING_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
  const uploadFileFilter = (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (INPUT_MIMES.has(mime) || INPUT_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${mime || ext || 'unknown'}`));
    }
  };
  function uploadSingle(field) {
    return (req, res, next) => {
      const requested = Number.parseInt(req.query.maxBytes, 10);
      const fileSize = Number.isFinite(requested) && requested > 0
        ? Math.min(requested, UPLOAD_CEILING_BYTES)
        : UPLOAD_CEILING_BYTES;
      multer({
        storage: multer.memoryStorage(),
        limits: { fileSize },
        fileFilter: uploadFileFilter,
      }).single(field)(req, res, next);
    };
  }

  // Only this computer can reach the server, but that includes every web page
  // open in a browser on it. Answer LocalPix's own page and local programs
  // such as curl, and nobody else. A page can't forge these headers.
  app.use((req, res, next) => {
    const { host = '', origin, 'sec-fetch-site': site } = req.headers;
    const isLocalName = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host);
    const isOwnOrigin = !origin || origin === `http://${host}`;
    // Following a link to LocalPix from another site is fine. Using its API
    // from there is not.
    const isOtherSite = req.path.startsWith('/api/') && site && !['same-origin', 'none'].includes(site);
    if (isLocalName && isOwnOrigin && !isOtherSite) return next();
    res.status(403).json({ error: 'LocalPix only answers its own page.' });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  // Full path of a file directly inside the output folder, or null when the
  // name would lead anywhere else.
  //
  // Names come from the upload or the URL. basename() strips any path
  // components a single sanitization layer might miss (null bytes, mixed
  // separators on different OSes, etc.); then check where the result lands.
  // Compare folders rather than prefixes: a drive's root ("E:\") already
  // ends in a separator.
  //
  // Reads outputDir at call time, not at app-creation time, so changes via
  // setOutputDir() take effect on the next request without a restart.
  function pathInOutputDir(name, folder = outputDir) {
    const dir = path.resolve(folder);
    const full = path.resolve(dir, path.basename(String(name)));
    return full !== dir && path.dirname(full) === dir ? full : null;
  }

  function resolveOutputPath(baseName, folder) {
    const candidate = pathInOutputDir(baseName, folder);
    if (!candidate) throw new Error('Invalid output filename');
    if (!fs.existsSync(candidate)) return candidate;
    const { dir, name, ext } = path.parse(candidate);
    return path.join(dir, `${name}_${Date.now()}${ext}`);
  }

  // Save chosen frames of an animation as separate files: name-f001.png,
  // name-f002.png and so on, numbered in output order so the set imports
  // cleanly as an image sequence.
  async function extractFrames(file, sourceKind, info, request, { encoder, opts, transforms, stemFor }) {
    const { index } = animation.planFrames(info.delays, request);
    const transform = transforms ? (p) => applyTransforms(p, transforms) : null;
    const digits = Math.max(3, String(index.length).length);
    const suffix = (n) => `-f${String(n).padStart(digits, '0')}`;
    const folder = outputDir; // one folder for the whole set, even if it changes meanwhile

    const written = [];
    let stem = null;
    try {
      for await (const frame of animation.readFrames(file.buffer, sourceKind, info, index, transform)) {
        const ctx = { sourceKind };
        const buffer = await encoder.encode(animation.openFrame(frame), opts, ctx);
        if (stem === null) {
          stem = await stemFor(buffer, ctx.outDims, suffix(1));
          // If these names are taken, move the whole set to a new stem, so
          // two runs don't end up interleaved.
          const taken = index.some((_, i) =>
            fs.existsSync(path.join(path.resolve(folder), path.basename(`${stem}${suffix(i + 1)}.${encoder.ext}`))));
          if (taken) stem = `${stem}_${Date.now()}`;
        }
        const outputPath = resolveOutputPath(`${stem}${suffix(written.length + 1)}.${encoder.ext}`, folder);
        fs.writeFileSync(outputPath, buffer);
        written.push({ path: outputPath, size: buffer.length });
      }
    } catch (err) {
      // Don't leave half a set behind.
      for (const f of written) fs.rmSync(f.path, { force: true });
      throw err;
    }
    return written.map((f) => ({ convertedName: path.basename(f.path), convertedSize: f.size }));
  }

  // -- Rate limiters ----------------------------------------------------------
  // A brake on a runaway local script, set above what a batch can reach. The
  // page converts one file at a time, but a small photo or PDF page can take
  // only a few hundredths of a second. Standard headers so the frontend (or a
  // future CLI) can read the rate state.
  const convertLimiter = rateLimit({
    windowMs: 60 * 1000,   // 1 minute window
    limit: 6000,           // 100 conversions a second
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many conversion requests. Please slow down.' },
  });
  const downloadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 300,            // looser — downloads are cheap, batches re-fetch
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many download requests. Please slow down.' },
  });

  // Lightweight config endpoint — lets the frontend display the current
  // output folder in the UI and detect whether it's running in Electron.
  app.get('/api/config', (req, res) => {
    res.json({
      outputDir,
      // The frontend's manual "Check for updates" compares against this, and
      // the footer renders it — package.json is the single source of truth.
      version: APP_VERSION,
      // No way to tell from inside the server alone, but the Electron host
      // sets this env var when it embeds us. The frontend uses this to decide
      // whether to show the "Change…" button.
      electron: !!process.env.LOCALPIX_ELECTRON,
    });
  });

  // Lightweight PDF probe — returns the page count so the frontend can cap
  // its page picker and iterate "All pages" conversions client-side.
  app.post('/api/pdf-info', convertLimiter, uploadSingle('image'), async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }
    if (detectSourceKind(req.file) !== 'pdf') {
      return res.status(400).json({ error: 'Not a PDF.' });
    }
    try {
      const pageCount = await pdf.countPages(req.file.buffer);
      res.json({ pageCount });
    } catch (err) {
      res.status(500).json({ error: `Could not read PDF: ${err.message}` });
    }
  });

  app.post('/api/convert', convertLimiter, uploadSingle('image'), async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }

    const targetFormat = String(req.body.targetFormat || 'webp').toLowerCase();
    const encoder = ENCODERS[targetFormat];
    if (!encoder) {
      return res
        .status(400)
        .json({ error: `Unsupported target format: ${targetFormat}` });
    }

    let opts = {};
    if (req.body.options) {
      try {
        opts = JSON.parse(req.body.options);
      } catch (e) {
        opts = null;
      }
      if (!opts || typeof opts !== 'object') {
        return res.status(400).json({ error: 'Invalid options JSON' });
      }
    }

    // Global metadata toggles are sent as top-level form fields, not folded
    // into the per-format options. We default stripMetadata=true (matches
    // sharp's historical strip-by-default behaviour and the WebP byte-
    // identical guarantee) and preserveColorProfile=false. The "_" prefix
    // signals these are cross-cutting opts, not encoder-specific knobs.
    opts._stripMetadata = req.body.stripMetadata !== 'false';
    opts._preserveColorProfile = req.body.preserveColorProfile === 'true';

    // Cross-cutting transforms (resize, rotate, flip, crop, kernel). Applied
    // between source decode and the format encoder. Absent or unparseable
    // payload → null → no-op in applyTransforms(), preserving byte-identical
    // defaults for callers that don't engage v1.2's transform controls.
    let transforms = null;
    if (req.body.transforms) {
      try {
        transforms = JSON.parse(req.body.transforms);
      } catch (e) {
        return res.status(400).json({ error: 'Invalid transforms JSON' });
      }
    }

    const density = clamp(req.body.inputDensity, 72, 1440, 192);
    // PDF page selection (1-based). Out-of-range values are clamped to the
    // document's page count inside lib/pdf.js, so a high upper bound here
    // just guards against absurd input.
    const pdfPage = clamp(req.body.pdfPage, 1, 100000, 1);
    const sourceKind = detectSourceKind(req.file);

    let animationRequest;
    try {
      animationRequest = parseAnimationRequest(req.body.animation);
    } catch (e) {
      return res.status(400).json({ error: 'Invalid animation JSON' });
    }

    const originalStem = path.parse(req.file.originalname).name;
    // Output filename template (v1.4). Absent/blank/'{name}' → the historical
    // `originalStem.ext` naming, so existing callers see no change.
    const filenameTemplate = typeof req.body.filenameTemplate === 'string'
      ? req.body.filenameTemplate.trim()
      : '';

    // Name an output from the template. Dimensions are only looked up when a
    // token needs them; outDims covers outputs sharp can't re-read.
    const stemFor = async (outputBuffer, outDims, suffix = '') => {
      if (!filenameTemplate || filenameTemplate === '{name}') return originalStem;
      let dims = outDims || null;
      if (!dims && /\{(width|height)\}/.test(filenameTemplate)) {
        try {
          const m = await sharp(outputBuffer).metadata();
          dims = { width: m.width, height: m.height };
        } catch (e) {
          // Output not sharp-readable and encoder didn't report dims —
          // the tokens render as empty rather than failing the convert.
        }
      }
      return renderFilenameStem(filenameTemplate, {
        name: originalStem,
        format: encoder.ext,
        date: localDateStr(),
        width: dims ? dims.width : null,
        height: dims ? dims.height : null,
      }, encoder.ext, suffix);
    };

    try {
      const animated = animationRequest
        ? await animation.probe(req.file.buffer, sourceKind)
        : null;

      if (animated && animationRequest.mode === 'frames') {
        const files = await extractFrames(req.file, sourceKind, animated, animationRequest,
          { encoder, opts, transforms, stemFor });
        return res.json({
          originalName: req.file.originalname,
          originalSize: req.file.size,
          convertedName: files[0].convertedName,
          convertedSize: files.reduce((sum, f) => sum + f.convertedSize, 0),
          files,
        });
      }

      // ctx lets encoders report the encoded dimensions (outDims) for outputs
      // sharp can't re-read (BMP, JXL, ICO) so {width}/{height} still resolve.
      const ctx = { sourceKind };
      let outputBuffer;
      let frameCount;
      if (animated && animation.ANIMATED_FORMATS.includes(targetFormat)) {
        const result = await convertAnimation(req.file, sourceKind, animated, animationRequest,
          { targetFormat, opts, transforms });
        outputBuffer = result.buffer;
        frameCount = result.count;
        ctx.outDims = result.outDims;
      } else {
        let pipeline = await buildSourcePipeline(req.file, sourceKind,
          { density, pdfPage, keepMetadata: !opts._stripMetadata });
        pipeline = await applyTransforms(pipeline, transforms);
        outputBuffer = await encoder.encode(pipeline, opts, ctx);
      }

      const stem = await stemFor(outputBuffer, ctx.outDims);
      const outputPath = resolveOutputPath(`${stem}.${encoder.ext}`);
      fs.writeFileSync(outputPath, outputBuffer);

      res.json({
        originalName: req.file.originalname,
        originalSize: req.file.size,
        convertedName: path.basename(outputPath),
        convertedSize: outputBuffer.length,
        ...(frameCount && { frameCount }),
      });
    } catch (err) {
      console.error('Conversion error:', err.message);
      res.status(500).json({ error: `Conversion failed: ${err.message}` });
    }
  });

  app.get('/api/download/:filename', downloadLimiter, (req, res) => {
    const filePath = pathInOutputDir(req.params.filename);
    if (!filePath) {
      return res.status(400).json({ error: 'Invalid filename.' });
    }

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found.' });
    }

    res.download(filePath, path.basename(filePath));
  });

  // JSON error handler — converts multer fileFilter rejections and the like
  // into structured responses the frontend can display inline.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File exceeds the max file size limit.' });
    }
    res.status(400).json({ error: err.message || 'Upload error' });
  });

  return app;
}

/**
 * Start the HTTP server.
 * @param {number} [port] Port to bind. Pass 0 for an OS-assigned free port.
 * @returns {Promise<{port:number, server:import('http').Server, outputDir:string}>}
 */
function startServer(port = DEFAULT_PORT) {
  return new Promise((resolve, reject) => {
    const app = createApp();
    const server = app.listen(port, '127.0.0.1');
    server.on('listening', () => {
      resolve({ port: server.address().port, server, outputDir });
    });
    server.on('error', reject);
  });
}

module.exports = { createApp, startServer, getOutputDir, setOutputDir };

// Run directly (`node server.js` / `npm start`) — keep CLI behaviour.
if (require.main === module) {
  startServer().then(({ port }) => {
    console.log(`\n  LocalPix running at http://localhost:${port}\n`);
  });
}

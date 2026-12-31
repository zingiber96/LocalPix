// LocalPix — local, offline, multi-format image converter.
// Single Express server: serves the static frontend and exposes one
// conversion endpoint. The conversion itself is in lib/convert.js.

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const pdf = require('./lib/pdf');
const {
  INPUT_MIMES, INPUT_EXTS, ENCODERS, clamp, detectSourceKind,
  parseAnimationRequest, pathInFolder, convertAndSave,
} = require('./lib/convert');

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
    if (!Object.hasOwn(ENCODERS, targetFormat)) {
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

    let animationRequest;
    try {
      animationRequest = parseAnimationRequest(req.body.animation);
    } catch (e) {
      return res.status(400).json({ error: 'Invalid animation JSON' });
    }

    // Output filename template (v1.4). Absent/blank/'{name}' → the historical
    // `originalStem.ext` naming, so existing callers see no change.
    const filenameTemplate = typeof req.body.filenameTemplate === 'string'
      ? req.body.filenameTemplate.trim()
      : '';

    try {
      const { files, frames, frameCount } = await convertAndSave(req.file, {
        targetFormat, opts, transforms, density, pdfPage, animationRequest, filenameTemplate,
        // Read when saving, so a folder picked through setOutputDir() takes
        // effect without a restart.
        getFolder: () => outputDir,
      });
      const saved = files.map((f) => ({ convertedName: path.basename(f.path), convertedSize: f.size }));
      res.json({
        originalName: req.file.originalname,
        originalSize: req.file.size,
        convertedName: saved[0].convertedName,
        convertedSize: saved.reduce((sum, f) => sum + f.convertedSize, 0),
        ...(frames && { files: saved }),
        ...(frameCount && { frameCount }),
      });
    } catch (err) {
      console.error('Conversion error:', err.message);
      res.status(500).json({ error: `Conversion failed: ${err.message}` });
    }
  });

  app.get('/api/download/:filename', downloadLimiter, (req, res) => {
    const filePath = pathInFolder(req.params.filename, outputDir);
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

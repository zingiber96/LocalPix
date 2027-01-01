// The AI app connection: lets an AI app on this computer (Claude, ChatGPT,
// LM Studio and others) ask LocalPix to convert files, over MCP
// (https://modelcontextprotocol.io).
//
// The AI app starts electron/mcp.js as a program of its own and talks to it
// through stdin and stdout. There is no port and no network involved.
//
// What it promises, checked by test/mcp.cjs:
//   - Off until the person turns it on and picks folders. The switch and the
//     folder list are read again for every request.
//   - Files are only read inside those folders, going by where a file really
//     is, so a link inside a folder can't lead out of it.
//     The one exception: image_info can look up files this connection has just
//     made, so that an AI app can check its work. Nothing else in the output
//     folder can be seen.
//   - Results go to LocalPix's output folder or one of those folders. Nothing
//     is replaced or deleted.
//   - Metadata is removed unless the request says to keep it.
//   - The AI app gets names, paths, sizes, dimensions and error messages.
//     Never pixels, camera details or location.

const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/server');
const { ENCODERS, INPUT_EXTS, detectSourceKind, buildSourcePipeline, convertAndSave } = require('./convert');
const animation = require('./animation');
const pdf = require('./pdf');

const MAX_FILES = 200;              // files (or PDF pages) in one request
const MAX_BYTES = 2 * 1024 ** 3;    // same ceiling as the app's uploads
// Some AI apps give up on a request after a minute. Stop before that and say
// where to go on from. A file that has been started is always finished.
const TIME_BUDGET_MS = 40 * 1000;

const ALIASES = { jpg: 'jpeg', tif: 'tiff' };
const FORMATS = [...Object.keys(ENCODERS), ...Object.keys(ALIASES)];
const METADATA = {
  remove: { _stripMetadata: true, _preserveColorProfile: false },
  keep_color_profile: { _stripMetadata: true, _preserveColorProfile: true },
  keep_all: { _stripMetadata: false, _preserveColorProfile: false },
};

// -- Settings -----------------------------------------------------------------

// What the person has allowed right now. Anything unreadable counts as off.
function readAccess(configPath) {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch (e) {
    // No settings yet, or a damaged file.
  }
  const ai = cfg.aiConnection || {};
  const folders = Array.isArray(ai.folders)
    ? ai.folders.filter((f) => typeof f === 'string' && path.isAbsolute(f)) : [];
  return {
    enabled: ai.enabled === true,
    folders,
    outputDir: cfg.outputDir || ai.defaultOutputDir || path.join(os.homedir(), 'Documents', 'LocalPix'),
  };
}

function requireAccess(configPath) {
  const access = readAccess(configPath);
  if (!access.enabled) {
    throw new Error('The AI app connection is turned off in LocalPix. '
      + 'The user can turn it on in the LocalPix app, under "Connect AI apps" at the bottom of the window.');
  }
  if (!access.folders.length) {
    throw new Error('No folders are allowed yet. '
      + 'The user can add one in the LocalPix app, under "Connect AI apps" at the bottom of the window.');
  }
  return access;
}

// -- Folder limits ------------------------------------------------------------

function isInside(folder, target) {
  const rel = path.relative(folder, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// Where a path really leads, following every link. For something that doesn't
// exist yet, that is its nearest existing parent plus the rest.
function realPath(target) {
  const missing = [];
  for (let at = target; ; at = path.dirname(at)) {
    try {
      return path.join(fs.realpathSync.native(at), ...missing);
    } catch (err) {
      // A link whose target is missing must not pass for a plain new name.
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
      if (fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw err;
      if (path.dirname(at) === at) throw err;
      missing.unshift(path.basename(at));
    }
  }
}

// The real location of `input` if it lies in one of the folders. Otherwise
// throws, with the same message whether or not anything is there.
function resolveInside(input, folders) {
  const refuse = () => new Error(`${quote(input)} is not in a folder LocalPix may use. `
    + `Allowed: ${folders.map(quote).join(', ')}. The user can add folders in the LocalPix app, under "Connect AI apps".`);

  const text = input.replace(/^~(?=$|[\\/])/, () => os.homedir());
  if (text.includes('\0') || !path.isAbsolute(text)) {
    throw new Error(`${quote(input)} is not a full path. Give the whole path, starting from the drive or root folder.`);
  }
  const target = path.resolve(text);
  // On Windows, just looking at \\server\share contacts that computer and can
  // send it the person's login, so decide about those by name alone.
  if (process.platform === 'win32' && target.startsWith('\\\\')
      && !folders.some((f) => isInside(path.resolve(f), target))) throw refuse();

  let real;
  try {
    real = realPath(target);
  } catch (e) {
    throw refuse();
  }
  const allowed = folders.some((folder) => {
    try {
      return isInside(fs.realpathSync.native(folder), real);
    } catch (e) {
      return false; // an unplugged drive, or a deleted folder
    }
  });
  if (!allowed) throw refuse();
  return real;
}

// Files this connection has saved, with their size and time. A
// file changed or replaced since then no longer counts.
const made = new Map();

function remember(file) {
  const { size, mtimeMs } = fs.statSync(file);
  made.set(file, { size, mtimeMs });
}

function isMade(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  const known = made.get(file);
  return !!stat && !!known && stat.size === known.size && stat.mtimeMs === known.mtimeMs;
}

// The files just made that `input` names or directly holds.
function findMade(input) {
  const text = input.replace(/^~(?=$|[\\/])/, () => os.homedir());
  if (!made.size || !path.isAbsolute(text)) return [];
  const target = path.resolve(text);
  const same = (other) => path.relative(target, other) === '';
  return [...made.keys()].filter((file) => (same(file) || same(path.dirname(file))) && isMade(file));
}

function resolveOutputFolder(requested, access) {
  const folder = requested
    ? resolveInside(requested, [...access.folders, access.outputDir])
    : access.outputDir;
  // mkdir refuses a drive's root ("E:\") even though it exists.
  if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
  const real = fs.realpathSync.native(folder);
  if (!fs.statSync(real).isDirectory()) throw new Error(`${quote(folder)} is not a folder.`);
  return real;
}

// -- Files --------------------------------------------------------------------

const isImageName = (name) => INPUT_EXTS.has(path.extname(name).toLowerCase());

// Images are often one folder further down, so say which folders are there.
// Links are left out, since they can lead anywhere.
function noImages(folder) {
  const inside = fs.readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => quote(entry.name));
  const shown = inside.slice(0, 20).join(', ') + (inside.length > 20 ? ` and ${inside.length - 20} more` : '');
  return 'No images LocalPix can read directly in this folder.'
    + (shown && ` It has these folders inside, which can be given instead: ${shown}.`);
}

// Turn the requested paths into a list of { file } or { name, error }, with
// folders replaced by the images directly inside them. Sorted, so that going
// on from an offset in a later request picks up at the right file.
function listFiles(paths, access, { includeMade = false } = {}) {
  const items = [];
  const add = (input, shown = input) => {
    try {
      const file = resolveInside(input, access.folders);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat) throw new Error('File not found.');
      items.push(stat.isDirectory() ? { folder: file } : { file, name: path.basename(input) });
    } catch (err) {
      items.push({ name: shown, error: err.message });
    }
  };
  for (const input of paths) {
    add(input);
    const last = items.at(-1);
    const results = last.error && includeMade ? findMade(input) : [];
    if (results.length) {
      items.pop();
      items.push(...results.map((file) => ({ file, name: path.basename(file) })));
      continue;
    }
    if (!last.folder) continue;
    items.pop();
    const names = fs.readdirSync(last.folder)
      .filter((name) => !name.startsWith('.') && isImageName(name))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!names.length) items.push({ name: input, error: noImages(last.folder) });
    for (const name of names) {
      add(path.join(last.folder, name), name);
      if (items.at(-1).folder) items.pop(); // a folder called "x.png"
    }
  }
  return items;
}

function readImage({ file, name }) {
  if (!isImageName(file)) throw new Error('LocalPix can\'t read this kind of file.');
  // Check what it is before opening it: a pipe or a device would never end.
  const { size } = checkRegular(fs.statSync(file));
  if (size > MAX_BYTES) throw new Error('The file is larger than 2 GB.');
  const buffer = fs.readFileSync(file);
  // Named as the person knows it, but typed by the real file.
  const stem = path.parse(name).name;
  return { originalname: stem + path.extname(file), mimetype: '', buffer };
}

function checkRegular(stat) {
  if (!stat.isFile()) throw new Error('Not a regular file.');
  return stat;
}

// "all", "3" or "2-5" as a list of page numbers.
function pickPages(text, pageCount) {
  if (text === 'all') return Array.from({ length: pageCount }, (_, i) => i + 1);
  const [first, last = first] = text.split('-').map(Number);
  if (first < 1 || last < first || first > pageCount) {
    throw new Error(`There is no page ${text}. The PDF has ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.`);
  }
  return Array.from({ length: Math.min(last, pageCount) - first + 1 }, (_, i) => first + i);
}

// -- Wording ------------------------------------------------------------------

// File names can hold line breaks and other surprises, so always quote them.
const quote = (s) => JSON.stringify(String(s));

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

const reply = (lines, isError = false) => ({
  content: [{ type: 'text', text: lines.join('\n') }],
  ...(isError && { isError: true }),
});

// -- The two tools ------------------------------------------------------------

async function describeImage(item) {
  const image = readImage(item);
  const kind = detectSourceKind(image);
  const facts = [kind === 'raw' ? 'camera RAW' : kind.toUpperCase()];
  if (kind === 'pdf') {
    const pages = await pdf.countPages(image.buffer);
    facts.push(`${pages} ${pages === 1 ? 'page' : 'pages'}`);
  } else {
    const animated = await animation.probe(image.buffer, kind);
    if (animated) {
      facts.push(`${animated.width}×${animated.height}`, `animated, ${animated.frames} frames`);
    } else {
      const pipeline = await buildSourcePipeline(image, kind, { density: SVG_DENSITY });
      const meta = await pipeline.metadata();
      // The size as shown, for photos stored on their side.
      const { width, height } = meta.autoOrient || meta;
      facts.push(`${width}×${height}`);
    }
  }
  facts.push(formatSize(image.buffer.length));
  return facts.join(', ');
}

// At this density an SVG comes out at its own size, the one image_info reports.
const SVG_DENSITY = 72;

// One file, or one page of a PDF. Returns the line to report.
async function convertOne(image, page, pageCount, folder, { format, opts, resize }) {
  const kind = detectSourceKind(image);
  const animated = ['gif', 'webp', 'avif'].includes(kind) && animation.ANIMATED_FORMATS.includes(format)
    && await animation.probe(image.buffer, kind);
  let density;
  if (kind === 'svg') {
    // Draw an SVG at its own size, so "never enlarges" holds. To make it larger,
    // draw it larger, which keeps it sharp.
    const scale = Math.max(100, resize?.percentage || 100) / 100;
    density = SVG_DENSITY * scale;
    if (scale > 1) resize = null;
  }
  const { files: [saved], frameCount } = await convertAndSave(image, {
    density,
    targetFormat: format,
    opts: { ...opts },
    // An empty set of transforms still turns a photo upright. Animations have
    // no such flag, and leaving it out keeps their frames untouched.
    transforms: resize ? { resize } : (animated ? null : {}),
    pdfPage: page,
    filenameTemplate: page && pageCount > 1 ? `{name}-p${page}` : '',
    animationRequest: animated ? { mode: 'keep', every: 1, fps: 0, loop: null } : null,
    getFolder: () => folder,
  });
  remember(saved.path);
  const from = quote(image.originalname) + (page && pageCount > 1 ? ` page ${page} of ${pageCount}` : '');
  return `${from} (${formatSize(image.buffer.length)}) -> ${quote(path.basename(saved.path))} (${formatSize(saved.size)}`
    + `${frameCount > 1 ? `, ${frameCount} frames` : ''})`;
}

function createServer({ configPath, version, timeBudget = TIME_BUDGET_MS, maxFiles = MAX_FILES }) {
  const server = new McpServer({ name: 'localpix', title: 'LocalPix', version }, {
    instructions: 'LocalPix converts, resizes and compresses image files on this computer, offline. '
      + 'It only works in folders the user has allowed; call image_info without paths to see them. '
      + 'It saves new files and never changes, replaces or deletes the originals. It can\'t show you what is in a picture.',
  });

  // One request at a time: a second large picture could take as much memory
  // again as the first.
  let queue = Promise.resolve();
  const inTurn = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  // Work through the units of `items` from `offset`, within the limits.
  // `expand` turns an item into its units: a PDF has one for each page.
  async function runAll(items, offset, ctx, { expand, run }) {
    const { signal, _meta, notify } = ctx.mcpReq;
    const started = Date.now();
    const lines = [];
    let position = 0; // counts every unit, including those skipped
    let done = 0;
    let failed = 0;
    let next = null;

    for (let i = 0; i < items.length && next === null; i++) {
      const item = items[i];
      let units;
      try {
        if (item.error) throw new Error(item.error);
        // Only a PDF's pages need the file opened to be counted.
        units = await expand(item);
      } catch (err) {
        units = [() => { throw err; }];
      }
      for (const unit of units) {
        if (position++ < offset) continue;
        // Always do at least one, so that following the offset gets there.
        if (done + failed > 0 && (done + failed >= maxFiles || Date.now() - started > timeBudget)) {
          next = position - 1;
          break;
        }
        if (signal?.aborted) throw new Error('Cancelled.');
        try {
          lines.push(`- ${await run(unit, item)}`);
          done++;
        } catch (err) {
          lines.push(`- ${quote(item.name)}: failed. ${err.message}`);
          failed++;
        }
        if (_meta?.progressToken !== undefined) {
          await notify({
            method: 'notifications/progress',
            params: {
              progressToken: _meta.progressToken,
              progress: position,
              // Unknown until every PDF has been opened.
              ...(items.every((it) => !/\.pdf$/i.test(it.file || '')) && { total: items.length }),
            },
          }).catch(() => {});
        }
      }
    }
    return { lines, done, failed, next };
  }

  const more = (next) => (next === null ? []
    : [`Not finished: there is more to do. Call again with the same arguments and offset ${next} to go on.`]);

  const guard = (work) => async (args, ctx) => {
    try {
      return await inTurn(() => work(args, ctx));
    } catch (err) {
      return reply([err.message], true);
    }
  };

  const offset = z.number().int().min(0).optional()
    .describe('Where to go on from, when an earlier answer said it was not finished.');

  server.registerTool('convert_images', {
    title: 'Convert images',
    description: 'Convert, resize or compress image files on this computer. Saves new files and leaves the originals alone. '
      + 'Reads JPEG, PNG, WebP, AVIF, HEIC, GIF, TIFF, BMP, SVG, PSD, JPEG XL, JPEG 2000, OpenEXR, PDF and camera RAW. '
      + 'Animations stay animated in GIF, WebP and AVIF. Results go to the user\'s LocalPix output folder unless output_folder is given.',
    inputSchema: z.object({
      paths: z.array(z.string().min(1).max(4096)).min(1).max(1000)
        .describe('Full paths of files, or of folders to convert every image directly inside.'),
      format: z.enum(FORMATS).describe('Format to convert to.'),
      quality: z.number().int().min(1).max(100).optional()
        .describe('For jpeg, webp, avif, jxl and jp2. Lower makes smaller files. Default 80, or 50 for avif.'),
      max_width: z.number().int().min(1).max(65535).optional()
        .describe('Shrink to at most this many pixels wide, keeping the proportions. Never enlarges.'),
      max_height: z.number().int().min(1).max(65535).optional()
        .describe('Shrink to at most this many pixels high, keeping the proportions. Never enlarges.'),
      scale_percent: z.number().int().min(1).max(1000).optional()
        .describe('Resize to this percentage of the original. Can\'t be combined with max_width or max_height.'),
      metadata: z.enum(Object.keys(METADATA)).optional()
        .describe('Default "remove". "keep_all" keeps camera details and the location a photo was taken, so use it only if the user asks.'),
      pdf_pages: z.string().regex(/^(all|\d{1,6}(-\d{1,6})?)$/).optional()
        .describe('Which pages of a PDF: "all", one page like "3", or a range like "2-5". Default "1".'),
      output_folder: z.string().min(1).max(4096).optional()
        .describe('Only if the user asks for a certain folder. It must be in an allowed folder, and is created if needed.'),
      offset,
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, guard(async (args, ctx) => {
    const access = requireAccess(configPath);
    const format = ALIASES[args.format] || args.format;
    if (args.scale_percent && (args.max_width || args.max_height)) {
      throw new Error('Use either scale_percent or max_width and max_height, not both.');
    }
    let resize = null;
    if (args.scale_percent) resize = { mode: 'percentage', percentage: args.scale_percent, upscale: true };
    else if (args.max_width || args.max_height) resize = { mode: 'max', width: args.max_width, height: args.max_height };
    const settings = {
      format,
      resize,
      opts: { ...METADATA[args.metadata || 'remove'], ...(args.quality && { quality: args.quality }) },
    };

    const items = listFiles(args.paths, access);
    const folder = resolveOutputFolder(args.output_folder, access);
    const pages = args.pdf_pages || '1';
    const { lines, done, failed, next } = await runAll(items, args.offset || 0, ctx, {
      expand: async (item) => {
        if (!/\.pdf$/i.test(item.file)) return [() => convertOne(readImage(item), undefined, 1, folder, settings)];
        const image = readImage(item);
        const pageCount = await pdf.countPages(image.buffer);
        return pickPages(pages, pageCount).map((page) => () => convertOne(image, page, pageCount, folder, settings));
      },
      run: (unit) => unit(),
    });
    if (!lines.length) throw new Error('Nothing left to convert from that offset.');
    return reply([
      `Converted ${done} of ${done + failed} to ${format.toUpperCase()}${done ? `, saved in ${quote(folder)}` : ''}.`,
      ...lines, ...more(next),
    ], done === 0);
  }));

  server.registerTool('image_info', {
    title: 'Image information',
    description: 'Look up the format, dimensions and file size of images, the number of frames in an animation, or of pages in a PDF. '
      + 'Give a folder to list the images directly inside it. Also works for files LocalPix has just converted. Leave out paths to see which folders LocalPix may use.',
    inputSchema: z.object({
      paths: z.array(z.string().min(1).max(4096)).max(1000).optional().describe('Full paths of files or folders.'),
      offset,
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, guard(async (args, ctx) => {
    const access = requireAccess(configPath);
    if (!args.paths?.length) {
      return reply([
        'Folders LocalPix may read from and save to:', ...access.folders.map((f) => `- ${quote(f)}`),
        `Converted files go to ${quote(access.outputDir)} unless the user asks for another of these folders.`,
      ]);
    }
    const { lines, done, next } = await runAll(listFiles(args.paths, access, { includeMade: true }), args.offset || 0, ctx, {
      expand: async () => [describeImage],
      run: async (unit, item) => `${quote(item.name)}: ${await unit(item)}`,
    });
    if (!lines.length) throw new Error('Nothing left to list from that offset.');
    return reply([...lines, ...more(next)], done === 0);
  }));

  return server;
}

module.exports = { createServer, resolveInside };

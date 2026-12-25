// LocalPix regression suite.
//
// Self-contained: starts the server in-process on an ephemeral port with a
// temp output dir, generates its throwaway inputs with sharp, and checks the
// invariants that have actually bitten us:
//
//   1. WebP byte-identical guarantee (fixtures/reference-*.{png,webp} —
//      the .webp was produced by the pre-v1.4.3 pipeline; every release
//      must reproduce it bit-for-bit from the .png with default settings)
//   2. Every output format encodes (11 targets)
//   3. JP2 + EXR survive a round-trip through their new decode paths
//   4. The ?maxBytes= upload cap rejects with 413 and passes under the cap
//   5. Filename templates render {name}/{width}/{height}
//   6. Manual crop boxes produce the requested region
//   7. EXIF-rotated sources crop identically to their upright twins
//      (the v1.4.3 auto-orient fix)
//   8. /api/config reports the package.json version
//   9. Animated GIF/WebP/AVIF keep their frames, timing, loop count and
//      transparency; frame rate, frame skip and extraction do what they say;
//      requests that don't ask for animation behave as before v1.5; and
//      files with extreme or false header values convert or fail cleanly
//  10. Camera RAW decodes at full size, upright and in the right colours, to
//      every format; metadata is kept only on request; bad files fail cleanly
//  11. Large batches, malformed options, a small file that claims to be a huge
//      picture, downloads, and a drive's root as output folder
//  12. Only LocalPix's own page and local programs can use the server
//  13. PDF pages render at the right size, including Chinese, Japanese and
//      Korean text without an embedded font; bad files fail cleanly
//
// Run:  npm test   (or: node test/run.cjs)
// Exits non-zero if anything fails, so CI can gate on it.

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

process.env.LOCALPIX_OUTPUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'localpix-test-'));

const sharp = require('sharp');
const { startServer, setOutputDir } = require('../server.js');
const { buildDng } = require('./raw-sample.cjs');
const { parseAnimation, planFrames } = require('../public/animation-core.js');
const { decodeSequence } = require('../lib/magick.js');

const FIXTURES = path.join(__dirname, 'fixtures');

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (ok) pass++; else fail++;
}

// POST one file to /api/convert and return { status, json, bytes } (bytes
// fetched via the download endpoint on success).
async function convert(port, buf, name, mime, targetFormat, extraFields = {}) {
  const fd = new FormData();
  fd.append('image', new Blob([buf], { type: mime }), name);
  fd.append('targetFormat', targetFormat);
  for (const [k, v] of Object.entries(extraFields)) fd.append(k, v);
  const qs = extraFields._maxBytes ? `?maxBytes=${extraFields._maxBytes}` : '';
  fd.delete('_maxBytes');
  const resp = await fetch(`http://127.0.0.1:${port}/api/convert${qs}`, { method: 'POST', body: fd });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) return { status: resp.status, json };
  const dl = await fetch(`http://127.0.0.1:${port}/api/download/${encodeURIComponent(json.convertedName)}`);
  return { status: resp.status, json, bytes: Buffer.from(await dl.arrayBuffer()) };
}

// Mean absolute per-channel difference between two sharp-readable images.
// Small non-zero values are JPEG noise; dims mismatch returns Infinity.
async function meanAbsDiff(a, b) {
  const A = await sharp(a).raw().toBuffer({ resolveWithObject: true });
  const B = await sharp(b).raw().toBuffer({ resolveWithObject: true });
  if (A.info.width !== B.info.width || A.info.height !== B.info.height) return Infinity;
  let sum = 0;
  for (let i = 0; i < A.data.length; i++) sum += Math.abs(A.data[i] - B.data[i]);
  return sum / A.data.length;
}

// An animation of a red square stepping right over a transparent background,
// as sharp's raw input. Frames before `opaqueUntil` get a solid background.
const RED = [224, 32, 64, 255];
function squareFrames({ width, height, count, step, opaqueUntil = 0 }) {
  const data = Buffer.alloc(width * height * 4 * count);
  for (let f = 0; f < count; f++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = ((f * height + y) * width + x) * 4;
        const left = (f * step) % (width - 16);
        if (y >= 8 && y < 24 && x >= left && x < left + 16) data.set(RED, at);
        else if (f < opaqueUntil) data.set([20, 60, 200, 255], at);
      }
    }
  }
  return sharp(data, { raw: { width, height: height * count, channels: 4, pageHeight: height } });
}

// Every frame of an animation as RGBA buffers, plus its header facts.
async function readBack(bytes, kind) {
  const info = parseAnimation(bytes, kind);
  if (!info) return { frames: [], delays: [], loop: null };
  let frames;
  if (kind === 'avif') {
    frames = (await decodeSequence(bytes, 0, info.frames)).frames;
  } else {
    const data = await sharp(bytes, { animated: true }).ensureAlpha().raw().toBuffer();
    const size = data.length / info.frames;
    frames = Array.from({ length: info.frames }, (_, i) => data.subarray(i * size, (i + 1) * size));
  }
  return { ...info, frames };
}

// Worst mean difference over frame pairs. Colour under fully transparent
// pixels is ignored; encoders are free to change it.
function worstFrameDiff(got, want) {
  if (got.length !== want.length) return Infinity;
  return Math.max(...got.map((a, i) => {
    const b = want[i];
    if (a.length !== b.length) return Infinity;
    let sum = 0;
    for (let p = 0; p < a.length; p += 4) {
      sum += Math.abs(a[p + 3] - b[p + 3]);
      if (b[p + 3]) for (let c = 0; c < 3; c++) sum += Math.abs(a[p + c] - b[p + c]);
    }
    return sum / a.length;
  }));
}

const total = (list) => list.reduce((sum, n) => sum + n, 0);

(async () => {
  const { port, server } = await startServer(0);

  // -- 1. Byte-identical guarantee -----------------------------------------
  const refIn = fs.readFileSync(path.join(FIXTURES, 'reference-input.png'));
  const refOut = fs.readFileSync(path.join(FIXTURES, 'reference-output.webp'));
  {
    const r = await convert(port, refIn, 'ref.png', 'image/png', 'webp');
    check('byte-identical default WebP', r.status === 200 && r.bytes.equals(refOut),
      r.bytes ? `${r.bytes.length} bytes` : `status ${r.status}`);
  }

  // -- 2. Every output format encodes --------------------------------------
  for (const fmt of ['avif', 'bmp', 'exr', 'gif', 'ico', 'jpeg', 'jp2', 'jxl', 'png', 'tiff', 'webp']) {
    const r = await convert(port, refIn, `smoke.png`, 'image/png', fmt);
    check(`encode ${fmt}`, r.status === 200, r.status !== 200 ? (r.json.error || r.status) : '');
  }

  // -- 3. JP2 + EXR round-trip through their decode paths ------------------
  {
    const jp2 = await convert(port, refIn, 'rt.png', 'image/png', 'jp2');
    const back = await convert(port, jp2.bytes, 'rt.jp2', 'image/jp2', 'png');
    const m = back.bytes ? await sharp(back.bytes).metadata() : {};
    check('jp2 round-trip', back.status === 200 && m.width === 320 && m.height === 200,
      `${m.width}x${m.height}`);
    const exr = await convert(port, refIn, 'rt.png', 'image/png', 'exr');
    const back2 = await convert(port, exr.bytes, 'rt.exr', 'image/x-exr', 'png');
    const m2 = back2.bytes ? await sharp(back2.bytes).metadata() : {};
    check('exr round-trip', back2.status === 200 && m2.width === 320 && m2.height === 200,
      `${m2.width}x${m2.height}`);
  }

  // -- 4. Upload size cap ---------------------------------------------------
  {
    const capped = await convert(port, refIn, 'cap.png', 'image/png', 'webp', { _maxBytes: '100' });
    check('maxBytes cap rejects', capped.status === 413, `status ${capped.status}`);
    const roomy = await convert(port, refIn, 'cap.png', 'image/png', 'webp', { _maxBytes: String(10 * 1024 * 1024) });
    check('maxBytes cap passes under limit', roomy.status === 200, `status ${roomy.status}`);
  }

  // -- 5. Filename template -------------------------------------------------
  {
    const r = await convert(port, refIn, 'tpl.png', 'image/png', 'webp',
      { filenameTemplate: '{name}-{width}x{height}' });
    const ok = r.status === 200 && /^tpl-320x200(_\d+)?\.webp$/.test(r.json.convertedName || '');
    check('filename template renders', ok, r.json.convertedName);
  }

  // -- 6. Manual crop box ---------------------------------------------------
  {
    const r = await convert(port, refIn, 'crop.png', 'image/png', 'png',
      { transforms: JSON.stringify({ crop: { box: { left: 20, top: 10, width: 120, height: 80 } } }) });
    const m = r.bytes ? await sharp(r.bytes).metadata() : {};
    check('manual crop box dims', r.status === 200 && m.width === 120 && m.height === 80,
      `${m.width}x${m.height}`);
  }

  // -- 7. EXIF orientation crop parity --------------------------------------
  {
    // The same scene, once upright and once stored rotated 90° CCW with
    // EXIF orientation 6 (how cameras record portrait shots). The same crop
    // box — expressed in oriented/preview space — must cut the same pixels.
    const svg = '<svg width="320" height="200"><rect width="320" height="200" fill="#2a2"/>' +
      '<rect x="10" y="10" width="60" height="60" fill="#d22"/>' +
      '<rect y="180" width="320" height="20" fill="#22d"/></svg>';
    const upright = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
    const rotated = await sharp(Buffer.from(svg)).rotate(270)
      .jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
    const box = JSON.stringify({ crop: { box: { left: 0, top: 0, width: 90, height: 90 } } });
    const u = await convert(port, upright, 'u.jpg', 'image/jpeg', 'png', { transforms: box });
    const r = await convert(port, rotated, 'r.jpg', 'image/jpeg', 'png', { transforms: box });
    const mad = (u.bytes && r.bytes) ? await meanAbsDiff(u.bytes, r.bytes) : Infinity;
    check('EXIF-rotated crop parity', mad < 3, `mean abs diff ${mad === Infinity ? 'dims mismatch' : mad.toFixed(2)}`);

    // And the default path must NOT auto-orient (byte-identical mechanism):
    const plain = await convert(port, rotated, 'plain.jpg', 'image/jpeg', 'png');
    const mp = plain.bytes ? await sharp(plain.bytes).metadata() : {};
    check('default path keeps stored orientation', mp.width === 200 && mp.height === 320,
      `${mp.width}x${mp.height}`);
  }

  // -- 8. Config version ----------------------------------------------------
  {
    const cfg = await (await fetch(`http://127.0.0.1:${port}/api/config`)).json();
    const pkg = require('../package.json');
    check('config.version matches package.json', cfg.version === pkg.version, cfg.version);
  }

  // -- 9. Animation ----------------------------------------------------------
  {
    const MIME = { gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
    const keep = (extra) => ({ animation: JSON.stringify({ mode: 'keep', ...extra }) });
    const delays = Array.from({ length: 12 }, (_, i) => (i % 2 ? 80 : 120));
    const scene = squareFrames({ width: 81, height: 45, count: 12, step: 5 }); // odd size on purpose
    const src = {
      gif: await scene.clone().gif({ delay: delays, loop: 3 }).toBuffer(),
      webp: await scene.clone().webp({ delay: delays, loop: 3, lossless: true }).toBuffer(),
    };
    const want = (await readBack(src.webp, 'webp')).frames;

    // Header parsing agrees with sharp where sharp can read the file.
    for (const kind of ['gif', 'webp']) {
      const ours = parseAnimation(src[kind], kind);
      const theirs = await sharp(src[kind], { animated: true }).metadata();
      check(`${kind} header parse matches sharp`,
        ours.frames === theirs.pages && ours.loop === theirs.loop
          && String(ours.delays) === String(theirs.delay),
        `${ours.frames} frames, loop ${ours.loop}`);
    }

    // Every pairing keeps frames, timing, loop count and transparency. The
    // AVIF source is the GIF → AVIF result, so it covers reading ours back.
    src.avif = (await convert(port, src.gif, 'a.gif', MIME.gif, 'avif', keep())).bytes;
    for (const from of ['gif', 'webp', 'avif']) {
      for (const to of ['gif', 'webp', 'avif']) {
        const r = await convert(port, src[from], `rt.${from}`, MIME[from], to, keep());
        const got = r.bytes ? await readBack(r.bytes, to) : { frames: [] };
        const diff = worstFrameDiff(got.frames, want);
        check(`animated ${from} → ${to}`,
          r.status === 200 && diff < 4 && String(got.delays) === String(delays) && got.loop === 3,
          `${got.frames.length} frames, loop ${got.loop}, worst frame diff ${diff.toFixed(2)}`);
      }
    }

    // Long enough to be encoded in several segments and joined, with
    // transparency starting partway through.
    {
      const long = squareFrames({ width: 48, height: 32, count: 70, step: 1, opaqueUntil: 50 });
      const gif = await long.gif({ delay: Array(70).fill(40) }).toBuffer();
      const r = await convert(port, gif, 'long.gif', MIME.gif, 'avif', keep());
      const got = await readBack(r.bytes, 'avif');
      const diff = worstFrameDiff(got.frames, (await readBack(gif, 'gif')).frames);
      check('segmented AVIF joins cleanly', diff < 4 && got.loop === 0,
        `${got.frames.length} frames, worst frame diff ${diff.toFixed(2)}`);
    }

    // Options.
    {
      const r = await convert(port, src.gif, 'fps.gif', MIME.gif, 'webp', keep({ fps: 5 }));
      const got = await readBack(r.bytes, 'webp');
      check('fps limit drops frames, keeps length',
        got.frames.length === 6 && total(got.delays) === total(delays),
        `${got.frames.length} frames, ${total(got.delays)} ms`);
      const r2 = await convert(port, src.gif, 'every.gif', MIME.gif, 'gif', keep({ every: 3, loop: 0 }));
      const got2 = await readBack(r2.bytes, 'gif');
      check('frame skip + loop override',
        worstFrameDiff(got2.frames, want.filter((_, i) => i % 3 === 0)) < 1
          && total(got2.delays) === total(delays) && got2.loop === 0,
        `${got2.frames.length} frames, loop ${got2.loop}`);
      const plan = planFrames(Array(60).fill(1000 / 60), { target: 'gif' });
      check('60 fps source fits GIF timing',
        total(plan.delay) === 1000 && plan.delay.every((d) => d >= 20 && d % 10 === 0),
        `${plan.index.length} frames, ${total(plan.delay)} ms`);
    }

    // Transforms reach every frame and match what a still gets.
    {
      const transforms = JSON.stringify({ rotate: 90, flip: { horizontal: true },
        crop: { aspect: '1:1' }, resize: { mode: 'percentage', percentage: 50 } });
      const anim = await convert(port, src.webp, 'tx.webp', MIME.webp, 'webp', { ...keep(), transforms });
      const still = await convert(port, src.webp, 'tx.webp', MIME.webp, 'webp', { transforms });
      const got = await readBack(anim.bytes, 'webp');
      const first = await sharp(still.bytes).ensureAlpha().raw().toBuffer();
      check('transforms on an animation match a still',
        got.frames.length === 12 && worstFrameDiff([got.frames[0]], [first]) < 1,
        `${got.width}x${got.height}`);
    }

    // Frame extraction, including keeping a second run's files together.
    {
      const frames = { animation: JSON.stringify({ mode: 'frames', every: 4 }) };
      const r = await convert(port, src.avif, 'ex.avif', MIME.avif, 'png', frames);
      const names = r.json.files.map((f) => f.convertedName).join();
      const second = await sharp(path.join(process.env.LOCALPIX_OUTPUT_DIR, 'ex-f002.png'))
        .ensureAlpha().raw().toBuffer();
      check('frame extraction', names === 'ex-f001.png,ex-f002.png,ex-f003.png'
        && worstFrameDiff([second], [want[4]]) < 4, names);
      const again = await convert(port, src.avif, 'ex.avif', MIME.avif, 'png', frames);
      check('repeat extraction gets its own names',
        again.json.files.every((f, i) => new RegExp(`^ex_\\d+-f00${i + 1}\\.png$`).test(f.convertedName)));

      // Choose another output folder as soon as the first frame is saved.
      const home = process.env.LOCALPIX_OUTPUT_DIR;
      const other = fs.mkdtempSync(path.join(os.tmpdir(), 'localpix-test-'));
      const write = fs.writeFileSync;
      fs.writeFileSync = (...args) => {
        fs.writeFileSync = write;
        write(...args);
        setOutputDir(other);
      };
      const moved = await convert(port, src.gif, 'moved.gif', MIME.gif, 'png', frames);
      setOutputDir(home);
      check('changing the output folder does not split a set of frames',
        moved.json.files.length === 3 && fs.readdirSync(other).length === 0
          && moved.json.files.every((f) => fs.existsSync(path.join(home, f.convertedName))));
    }

    // Without the field nothing changes: first frame, same bytes as the
    // plain still pipeline. An animated AVIF used to fail here outright.
    {
      const flat = await convert(port, src.gif, 'flat.gif', MIME.gif, 'webp');
      const plain = await sharp(src.gif)
        .webp({ quality: 80, lossless: false, effort: 4, alphaQuality: 100 }).toBuffer();
      check('no animation field → first frame, unchanged bytes', flat.bytes.equals(plain));
      const avif = await convert(port, src.avif, 'flat.avif', MIME.avif, 'png');
      const m = avif.bytes ? await sharp(avif.bytes).metadata() : {};
      check('animated AVIF → still first frame', m.width === 81 && m.height === 45, `${m.width}x${m.height}`);
      const still = await convert(port, refIn, 'ref.png', 'image/png', 'webp', keep());
      check('animation field ignored for stills (byte-identical)', still.bytes.equals(refOut));
      const bad = await convert(port, src.gif, 'bad.gif', MIME.gif, 'webp', { animation: '{' });
      check('malformed animation field → 400', bad.status === 400);
    }

    // Header values at the edge of what the formats can store, and headers
    // that don't match the file.
    {
      const patched = (edit) => { const b = Buffer.from(src.gif); edit(b); return b; };
      const longest = patched((b) => {
        b.writeUInt16LE(0xffff, b.indexOf('NETSCAPE2.0') + 13);                     // loop count
        b.writeUInt16LE(0xffff, b.indexOf(Buffer.from([0x21, 0xf9, 0x04])) + 4);    // first delay
      });
      for (const to of ['gif', 'webp']) {
        const r = await convert(port, longest, 'longest.gif', MIME.gif, to, keep());
        const got = r.bytes ? await readBack(r.bytes, to) : { frames: [], delays: [] };
        check(`longest GIF delay and loop count → ${to}`,
          got.frames.length === 12 && got.loop === 65535 && got.delays[0] > 65000,
          r.json.error || `loop ${got.loop}, first delay ${got.delays[0]} ms`);
      }

      const tiny = patched((b) => { b.writeUInt16LE(1, 6); b.writeUInt16LE(1, 8); });
      const small = await convert(port, tiny, 'small.gif', MIME.gif, 'webp',
        { ...keep(), filenameTemplate: '{name}-{width}x{height}' });
      check('GIF with frames larger than its stated size', small.json.convertedName === 'small-81x45.webp',
        small.json.error || small.json.convertedName);
      const vast = Buffer.from(src.webp);
      vast.writeUIntLE(9000 - 1, 24, 3);
      vast.writeUIntLE(9000 - 1, 27, 3);
      const huge = await convert(port, vast, 'huge.webp', MIME.webp, 'webp', keep());
      check('animation with oversized frames is refused', huge.status === 500 && /too large/.test(huge.json.error),
        huge.json.error);
      const enlarged = await convert(port, src.gif, 'enlarged.gif', MIME.gif, 'avif',
        { ...keep(), transforms: JSON.stringify({ resize: { mode: 'exact', width: 9000, height: 9000 } }) });
      check('enlarging frames past that size is refused too', enlarged.status === 500 && /too large/.test(enlarged.json.error),
        enlarged.json.error);

      const ftypEnd = src.avif.readUInt32BE(0);
      const withEmptyBoxes = (n) => Buffer.concat([src.avif.subarray(0, ftypEnd),
        Buffer.alloc(8 * n, Buffer.from('\0\0\0\x08free')), src.avif.subarray(ftypEnd)]);
      check('AVIF header parser stops at endless boxes',
        parseAnimation(withEmptyBoxes(10), 'avif').frames === 12 && parseAnimation(withEmptyBoxes(100000), 'avif') === null);
    }
  }

  // -- 10. Camera RAW -------------------------------------------------------
  {
    const dng = buildDng();
    // Browsers have no MIME type for most RAW files, so send none.
    const raw = (name, target, fields, bytes = dng) => convert(port, bytes, name, '', target, fields);
    const colourAt = async (bytes, x, y) => {
      const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
      return [...data.subarray((y * info.width + x) * info.channels).subarray(0, 3)];
    };
    const isRed = ([r, g, b]) => r > 120 && g < r / 2 && b < r / 2;
    const isBlue = ([r, g, b]) => b > 120 && r < b / 2 && g < b / 2;

    const plain = await raw('photo.DNG', 'png');
    const m = plain.bytes ? await sharp(plain.bytes).metadata() : {};
    check('RAW decodes full size and upright', m.width === 64 && m.height === 96,
      plain.json.error || `${m.width}x${m.height}`);
    const [top, bottom] = [await colourAt(plain.bytes, 32, 20), await colourAt(plain.bytes, 32, 76)];
    check('RAW colours are right', isRed(top) && isBlue(bottom), `${top} / ${bottom}`);
    check('RAW metadata is stripped by default', !m.exif);

    for (const fmt of ['avif', 'bmp', 'exr', 'gif', 'ico', 'jpeg', 'jp2', 'jxl', 'tiff', 'webp']) {
      const r = await raw('photo.dng', fmt);
      check(`RAW → ${fmt}`, r.status === 200, r.json.error || '');
    }

    const kept = await raw('photo.dng', 'jpeg', { stripMetadata: 'false' });
    const mk = await sharp(kept.bytes).metadata();
    const exif = mk.exif ? mk.exif.toString('latin1') : '';
    check('RAW metadata is kept on request',
      ['TestMake', 'TestModel', '2026:01:02 03:04:05'].every((s) => exif.includes(s)));
    check('kept metadata does not turn the photo again', (mk.orientation || 1) === 1, `${mk.orientation}`);

    const cropped = await raw('photo.dng', 'png',
      { transforms: JSON.stringify({ crop: { box: { left: 0, top: 48, width: 64, height: 48 } } }) });
    const mc = await sharp(cropped.bytes).metadata();
    check('RAW crops in upright space', mc.width === 64 && mc.height === 48
      && isBlue(await colourAt(cropped.bytes, 32, 28)));

    const several = await Promise.all([1, 2, 3].map(() => raw('photo.dng', 'webp')));
    check('RAW requests at the same time', several.every((r) => r.status === 200));

    // The tables come last in this file, so cut the pixels short by pointing
    // the strip past the end instead of dropping bytes.
    const short = Buffer.from(dng);
    const entry = short.indexOf(Buffer.from([0x11, 0x01, 4, 0, 1, 0, 0, 0, 8, 0, 0, 0]));
    short.writeUInt32LE(dng.length - 1000, entry + 8);
    const cut = await raw('cut.dng', 'png', {}, short);
    check('truncated RAW fails cleanly', cut.status === 500 && /damaged or incomplete/.test(cut.json.error), cut.json.error);
    const junk = await raw('junk.nef', 'png', {}, Buffer.alloc(5000, 7));
    check('non-RAW file with a RAW name fails cleanly', junk.status === 500 && /not a camera RAW/.test(junk.json.error), junk.json.error);
  }

  // -- 11. Requests at the edges --------------------------------------------
  {
    const dot = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).png().toBuffer();
    const batch = [];
    for (let i = 0; i < 120; i++) batch.push((await convert(port, dot, 'dot.png', 'image/png', 'png')).status);
    check('120 quick conversions in a row', batch.every((s) => s === 200),
      `${batch.filter((s) => s === 200).length} worked`);

    for (const options of ['null', '5', '{']) {
      const r = await convert(port, refIn, 'opts.png', 'image/png', 'webp', { options });
      check(`options ${options} → 400`, r.status === 400, `status ${r.status}`);
    }

    // 16.7 million pixels wide, in a file of a few hundred kilobytes.
    const exr = Buffer.from((await convert(port, refIn, 'claims.png', 'image/png', 'exr')).bytes);
    for (const attribute of ['dataWindow', 'displayWindow']) {
      // name\0 "box2i"\0 size, then xMin, yMin, xMax, yMax
      exr.writeInt32LE(16777007, exr.indexOf(`${attribute}\0box2i\0`) + attribute.length + 1 + 6 + 4 + 8);
    }
    const claims = await convert(port, exr, 'claims.exr', 'image/x-exr', 'png');
    check('small file claiming a huge picture is refused',
      claims.status === 500 && /pixel limit/.test(claims.json.error), claims.json.error);

    // Downloads come from the output folder and nowhere else.
    const download = async (name) => (await fetch(`http://127.0.0.1:${port}/api/download/${name}`)).status;
    check('download stays in the output folder',
      await download('dot.png') === 200 && await download('..%2F..%2Fserver.js') === 404 && await download('%2E%2E%2F') === 400);

    // "C:\" and "/" already end in a separator, so a check that adds another
    // refuses every file there. Asking for a file that isn't there goes
    // through the same check as writing one. Skipped where only an
    // administrator may choose this folder.
    const { root } = path.parse(os.tmpdir());
    let chosen = true;
    try { setOutputDir(root); } catch { chosen = false; }
    if (chosen) {
      const status = await download('localpix-no-such-file');
      setOutputDir(process.env.LOCALPIX_OUTPUT_DIR);
      check(`output folder ${root}`, status === 404, `status ${status}`);
    }
  }

  // -- 12. Who the server answers -------------------------------------------
  {
    const own = `127.0.0.1:${port}`;
    const ask = (urlPath, headers) => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: urlPath, headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });
    for (const [who, urlPath, headers, want] of [
      ['its own page', '/api/config', { origin: `http://${own}`, 'sec-fetch-site': 'same-origin' }, 200],
      ['a local program', '/api/config', {}, 200],
      ['localhost by name', '/', { host: `localhost:${port}` }, 200],
      ['a link from another site', '/', { 'sec-fetch-site': 'cross-site' }, 200],
      ['another site’s script', '/api/config', { origin: 'https://example.com' }, 403],
      ['another site’s image tag', '/api/download/a.png', { 'sec-fetch-site': 'cross-site' }, 403],
      ['another port on this computer', '/api/config', { origin: 'http://127.0.0.1:1' }, 403],
      ['another host name', '/api/config', { host: `example.com:${port}` }, 403],
    ]) {
      const status = await ask(urlPath, headers);
      check(`${want === 200 ? 'answers' : 'refuses'} ${who}`, status === want, `status ${status}`);
    }
  }

  // -- 13. PDF ---------------------------------------------------------------
  {
    // A PDF with one text-only page per entry: { font, encoding, hex, size }.
    const buildPdf = (pages, trailer = '') => {
      const objects = ['<</Type/Catalog/Pages 2 0 R>>', ''];
      const kids = pages.map(({ font, ordering, encoding, hex, size = [200, 100] }) => {
        const n = objects.length + 1;
        const text = `BT /F 40 Tf 20 40 Td <${hex}> Tj ET`;
        objects.push(
          `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${size.join(' ')}]/Contents ${n + 1} 0 R/Resources<</Font<</F ${n + 2} 0 R>>>>>>`,
          `<</Length ${text.length}>>stream\n${text}\nendstream`,
          ordering
            ? `<</Type/Font/Subtype/Type0/BaseFont/${font}/Encoding/${encoding}/DescendantFonts[<</Type/Font/Subtype/CIDFontType0/BaseFont/${font}`
              + `/CIDSystemInfo<</Registry(Adobe)/Ordering(${ordering})/Supplement 0>>`
              + `/FontDescriptor<</Type/FontDescriptor/FontName/${font}/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>>>]>>`
            : `<</Type/Font/Subtype/Type1/BaseFont/${font}>>`,
        );
        return `${n} 0 R`;
      });
      objects[1] = `<</Type/Pages/Count ${kids.length}/Kids[${kids.join(' ')}]>>`;
      let out = '%PDF-1.4\n';
      const offsets = objects.map((body, i) => {
        const at = out.length;
        out += `${i + 1} 0 obj${body}endobj\n`;
        return at;
      });
      const xref = out.length;
      out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
        + offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
        + `trailer<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${xref}\n%%EOF`;
      return Buffer.from(out, 'latin1');
    };
    const toPng = (buf, page = 1) => convert(port, buf, 'page.pdf', 'application/pdf', 'png', { pdfPage: String(page) });
    // Dark pixels on the page; 0 means the text is missing.
    const ink = async (bytes) => {
      const { data } = await sharp(Buffer.from(bytes)).greyscale().raw().toBuffer({ resolveWithObject: true });
      return data.reduce((n, v) => n + (v < 128), 0);
    };

    const pages = [
      { name: 'Latin', font: 'Helvetica', hex: '41424344' },
      { name: 'Simplified Chinese', font: 'STSong-Light', ordering: 'GB1', encoding: 'UniGB-UCS2-H', hex: '56FE7247' },
      { name: 'Traditional Chinese', font: 'MSung-Light', ordering: 'CNS1', encoding: 'UniCNS-UCS2-H', hex: '57167247' },
      { name: 'Japanese', font: 'HeiseiMin-W3', ordering: 'Japan1', encoding: 'UniJIS-UCS2-H', hex: '753B50CF' },
      { name: 'Korean', font: 'HYSMyeongJo-Medium', ordering: 'Korea1', encoding: 'UniKS-UCS2-H', hex: 'D55CAE00' },
      { name: 'last', font: 'Helvetica', hex: '41', size: [100.5, 50.2] },
    ];
    const pdfFile = buildPdf(pages);
    for (const [i, { name }] of pages.slice(0, 5).entries()) {
      const r = await toPng(pdfFile, i + 1);
      const dark = r.bytes ? await ink(r.bytes) : 0;
      check(`PDF ${name} text is drawn`, dark > 500, `${dark} dark pixels ${r.json.error || ''}`);
    }

    const size = async (r) => { const m = await sharp(Buffer.from(r.bytes)).metadata(); return `${m.width}x${m.height}`; };
    check('PDF page size at 192 dpi', await size(await toPng(pdfFile, 1)) === '534x267');
    check('PDF page number past the end gives the last page', await size(await toPng(pdfFile, 99)) === '268x134');

    const info = async (buf) => {
      const fd = new FormData();
      fd.append('image', new Blob([buf], { type: 'application/pdf' }), 'page.pdf');
      return (await fetch(`http://127.0.0.1:${port}/api/pdf-info`, { method: 'POST', body: fd })).json();
    };
    check('PDF page count', (await info(pdfFile)).pageCount === pages.length);

    const hex32 = `<${'41'.repeat(32)}>`;
    const locked = buildPdf(pages.slice(0, 1),
      `/ID[<00><00>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O${hex32}/U${hex32}>>`);
    for (const [name, buf, message] of [
      ['locked', locked, /password/i],
      ['damaged', Buffer.from('%PDF-1.4 nope'), /corrupted/],
      ['gigantic', buildPdf([{ font: 'Helvetica', hex: '41', size: [14400, 14400] }]), /too large/],
    ]) {
      const r = await toPng(buf);
      check(`PDF ${name} fails with a message`, r.status === 500 && message.test(r.json.error), `${r.status} ${r.json.error}`);
    }
  }

  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('SUITE ERROR:', e);
  process.exit(1);
});

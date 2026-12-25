// Animated GIF, WebP and AVIF: reading frames in, writing animations out.
//
// Who does what:
//   - sharp decodes and encodes GIF and WebP animations.
//   - sharp can't read or write animated AVIF, so those go through
//     magick-wasm on worker threads (lib/avif-worker.js), with lib/avis.js
//     handling the file wrapper.
//   - Frame selection and timing come from public/animation-core.js, which
//     the page also uses for its preview.
//
// Nothing here runs for a still image, or for an animation when the request
// doesn't ask for one. See the `animation` field in server.js.
//
// Frames travel between the functions below as { data, width, height }, with
// data holding 8-bit sRGB RGBA.

const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const sharp = require('sharp');
const core = require('../public/animation-core');
const avis = require('./avis');

// Most pixels allowed in one frame. Twice the size of 8K video; encoders keep
// several copies of a frame, so 64 megapixels already takes 2 to 3 GB.
const MAX_FRAME_PIXELS = 8000 * 8000;
// Decoded frames held at once while working through a file.
const DECODE_BYTES = 128 * 1024 * 1024;
// GIF and WebP need every frame in memory together to encode. This is about
// 130 frames at 1920×1080, or 800 at 640×480.
const MAX_STRIP_BYTES = 1024 * 1024 * 1024;

// AVIF encoding limits. Frames are split into segments encoded in parallel,
// each opening with a full keyframe. Longer segments make smaller files,
// shorter ones spread across more cores, so a segment has to hold enough
// pixels (a few seconds of work) to be worth its keyframe.
const MAX_WORKERS = 8;
const MIN_SEGMENT_FRAMES = 8;
const MIN_SEGMENT_PIXELS = 1.5e6;
const MAX_SEGMENT_FRAMES = 60;
const MAX_SEGMENT_BYTES = 384 * 1024 * 1024;
const ENCODER_BYTES_PER_PIXEL = 64; // rough working memory of one encoder
const MAX_ENCODER_BYTES = 2 * 1024 * 1024 * 1024;

function checkFrameSize({ width, height }) {
  if (width * height > MAX_FRAME_PIXELS) {
    throw new Error('Animation frames are too large to process');
  }
}

/**
 * Describe an uploaded animation, or return null if the file is a still.
 */
async function probe(buffer, kind) {
  const info = core.parseAnimation(buffer, kind);
  if (!info) return null;
  if (kind !== 'avif') {
    // Go by what will really be decoded. The headers can promise more frames
    // than a damaged file has, and a GIF's frames can be larger than the
    // canvas it declares.
    const { pages = 1, width, height } = await sharp(buffer, { limitInputPixels: false }).metadata();
    if (pages < 2) return null;
    Object.assign(info, { width, height });
    if (pages < info.frames) {
      info.frames = pages;
      info.delays = info.delays.slice(0, pages);
    }
  }
  checkFrameSize(info);
  return info;
}

// The whole animation as one sharp pipeline, frames untouched. The pixel
// limit is lifted because sharp counts all frames together; probe() has
// already checked the size of a single one.
function openWhole(buffer) {
  return sharp(buffer, { animated: true, limitInputPixels: false });
}

// One frame as a sharp pipeline. Drops an alpha channel that does nothing.
function openFrame(frame) {
  const pipeline = sharp(frame.data, {
    raw: { width: frame.width, height: frame.height, channels: 4 },
  });
  return isOpaque(frame.data) ? pipeline.removeAlpha() : pipeline;
}

function isOpaque(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return false;
  return true;
}

// -- Decoding -----------------------------------------------------------------

async function decodeWithSharp(buffer, start, count) {
  const { data, info } = await sharp(buffer, { page: start, pages: count, limitInputPixels: false })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const height = info.height / count;
  const bytes = info.width * height * 4;
  // Copy each frame out rather than slicing: sharp's clone(), which the
  // transforms and the JPEG encoder use, duplicates the entire allocation
  // behind a slice. That would be every frame's pixels, once per frame.
  return Array.from({ length: count }, (_, i) =>
    ({ data: Buffer.from(data.subarray(i * bytes, (i + 1) * bytes)), width: info.width, height }));
}

async function decodeWithWorker(worker, buffer, start, count) {
  const { width, height, frames } = await worker.run('decode', { buffer, start, count });
  return frames.map((data) => ({ data, width, height }));
}

/**
 * Yield the chosen frames in order, a bounded number in memory at a time.
 *
 * @param {Buffer} buffer
 * @param {string} kind        'gif' | 'webp' | 'avif'
 * @param {object} info        from probe()
 * @param {number[]} index     frame numbers to yield, ascending
 * @param {(p: sharp.Sharp) => Promise<sharp.Sharp>} [transform]
 */
async function* readFrames(buffer, kind, info, index, transform) {
  const run = Math.max(1, Math.floor(DECODE_BYTES / (info.width * info.height * 4)));
  const worker = kind === 'avif' ? startWorker() : null;
  try {
    for (let from = 0; from < info.frames; from += run) {
      const wanted = index.filter((i) => i >= from && i < from + run);
      if (!wanted.length) continue;
      const first = wanted[0];
      const count = wanted[wanted.length - 1] - first + 1;
      const decoded = worker
        ? await decodeWithWorker(worker, buffer, first, count)
        : await decodeWithSharp(buffer, first, count);
      const frames = wanted.map((i) => decoded[i - first]);
      if (transform) yield* transformFrames(frames, transform);
      else yield* frames;
    }
  } finally {
    if (worker) worker.close();
  }
}

async function* transformFrames(frames, transform) {
  const apply = async (frame) => {
    const pipeline = await transform(sharp(frame.data, {
      raw: { width: frame.width, height: frame.height, channels: 4 },
    }));
    const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  };
  // The first result shows how big the output is, which sets how many can
  // run together: a resize may be enlarging every frame.
  const first = await apply(frames[0]);
  yield first;
  const batch = Math.max(1, Math.floor(DECODE_BYTES / first.data.length));
  for (let i = 1; i < frames.length; i += batch) {
    yield* await Promise.all(frames.slice(i, i + batch).map(apply));
  }
}

// -- GIF and WebP output --------------------------------------------------------

/**
 * Stack frames into the tall strip sharp encodes animations from.
 */
async function joinFrames(frames, count) {
  let strip = null;
  let size = null;
  let at = 0;
  for await (const { data, width, height } of frames) {
    if (!strip) {
      if (data.length * count > MAX_STRIP_BYTES) {
        throw new Error(`${count} frames at ${width}×${height} is too much to rebuild at once. `
          + 'Try a smaller size, a lower frame rate or fewer frames.');
      }
      size = { width, height };
      strip = Buffer.allocUnsafe(data.length * count);
    }
    strip.set(data, at);
    at += data.length;
  }
  return {
    ...size,
    pipeline: sharp(strip, {
      raw: { width: size.width, height: size.height * count, channels: 4, pageHeight: size.height },
      limitInputPixels: false,
    }),
  };
}

// -- AVIF output ----------------------------------------------------------------

function startWorker() {
  const worker = new Worker(path.join(__dirname, 'avif-worker.js'));
  const pending = new Map();
  let nextId = 0;
  const failAll = (err) => {
    for (const { reject } of pending.values()) reject(err);
    pending.clear();
  };
  worker.on('message', ({ id, result, error }) => {
    const job = pending.get(id);
    pending.delete(id);
    if (error) job.reject(new Error(error));
    else job.resolve(result);
  });
  worker.on('error', failAll);
  worker.on('exit', () => failAll(new Error('The AVIF worker stopped unexpectedly')));
  return {
    run(op, args, transfer) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, op, args }, transfer);
      });
    },
    close: () => worker.terminate(),
  };
}

// How many frames per segment, and how many workers, for this size of frame.
function planSegments(width, height, count) {
  const pixels = width * height;
  const cores = Math.min(MAX_WORKERS, Math.max(1, os.availableParallelism() - 1));
  const longest = Math.max(1, Math.min(MAX_SEGMENT_FRAMES, Math.floor(MAX_SEGMENT_BYTES / (pixels * 4))));
  const shortest = Math.max(MIN_SEGMENT_FRAMES, Math.ceil(MIN_SEGMENT_PIXELS / pixels));
  let segments = Math.max(Math.ceil(count / longest), Math.min(cores, Math.floor(count / shortest)), 1);
  // Past one segment per core, fill whole rounds so no core sits idle.
  if (segments > cores) segments = Math.ceil(segments / cores) * cores;
  const length = Math.ceil(count / segments);
  const memory = pixels * (length * 4 + ENCODER_BYTES_PER_PIXEL);
  const workers = Math.min(cores, Math.ceil(count / length),
    Math.max(1, Math.floor(MAX_ENCODER_BYTES / memory)));
  return { length, workers };
}

function splitChannels({ data, width, height }) {
  const rgb = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  let opaque = true;
  for (let i = 0, c = 0, a = 0; i < data.length; i += 4) {
    rgb[c++] = data[i];
    rgb[c++] = data[i + 1];
    rgb[c++] = data[i + 2];
    alpha[a++] = data[i + 3];
    if (data[i + 3] !== 255) opaque = false;
  }
  return { rgb, alpha: opaque ? null : alpha };
}

// Append each segment's samples to one track.
function joinTracks(tracks) {
  const joined = { config: tracks[0].config, samples: [], sync: [] };
  for (const { samples, sync } of tracks) {
    joined.sync.push(...sync.map((i) => i + joined.samples.length));
    joined.samples.push(...samples);
  }
  return joined;
}

/**
 * Encode frames as an animated AVIF.
 *
 * @param {AsyncIterable<{data, width, height}>} frames
 * @param {{ count: number, delay: number[], loop: number,
 *           quality: number, effort: number }} options
 * @returns {Promise<{ buffer: Buffer, width: number, height: number }>}
 */
async function encodeAvif(frames, { count, delay, loop, quality, effort }) {
  const settings = {
    // sharp's effort runs 0 (fast) to 9; the encoder's speed runs the other
    // way, and gains nothing above 6. This puts the default effort of 4 there.
    speed: Math.min(9, Math.max(1, 10 - effort)),
    // Half-resolution colour, as in lossy WebP, encodes nearly twice as fast.
    // Keep it full for people asking for close to lossless.
    chroma: quality >= 90 ? '444' : '420',
  };
  const idle = [];
  const workers = [];
  const busy = new Set();
  const segments = [];
  let size = null;
  let plan = null;

  const encode = async (worker, planes, gray) => {
    // A lone frame would come back as a still image rather than a sequence,
    // so encode it twice and keep the first.
    const input = planes.length === 1 ? [planes[0], planes[0].slice()] : planes;
    const bytes = await worker.run('encode', {
      frames: input,
      options: { ...size, ...settings, gray, quality: gray ? Math.max(quality, 90) : quality },
    }, input.map((p) => p.buffer));
    const track = avis.readTrack(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length));
    track.samples.length = planes.length;
    return track;
  };

  // Hand a job to a free worker, waiting for one if all are busy. Resolves
  // once the job has started, so frames are only decoded as fast as they
  // can be encoded.
  const dispatch = async (job) => {
    while (busy.size >= plan.workers) await Promise.race(busy);
    let worker = idle.pop();
    if (!worker) {
      worker = startWorker();
      workers.push(worker);
    }
    const running = job(worker).then(() => {
      idle.push(worker);
      busy.delete(running);
    });
    running.catch(() => {}); // reported by whichever await sees it first
    busy.add(running);
  };

  const encodeSegment = (group) => {
    const segment = { count: group.length, color: null, alpha: null };
    segments.push(segment);
    return dispatch(async (worker) => {
      const planes = group.map(splitChannels);
      const hasAlpha = planes.some((p) => p.alpha);
      segment.color = await encode(worker, planes.map((p) => p.rgb), false);
      if (hasAlpha) segment.alpha = await encode(worker, planes.map((p) => p.alpha || opaquePlane()), true);
    });
  };
  const opaquePlane = () => new Uint8Array(size.width * size.height).fill(255);

  try {
    let group = [];
    for await (const frame of frames) {
      if (!plan) {
        size = { width: frame.width, height: frame.height };
        checkFrameSize(size); // a resize may have enlarged it
        plan = planSegments(size.width, size.height, count);
      }
      group.push(frame);
      if (group.length === plan.length) {
        await encodeSegment(group);
        group = [];
      }
    }
    if (group.length) await encodeSegment(group);
    await Promise.all(busy);

    // An alpha track has to cover every frame, so segments that turned out
    // fully opaque need one as soon as any other segment has transparency.
    const hasAlpha = segments.some((s) => s.alpha);
    if (hasAlpha) {
      for (const segment of segments.filter((s) => !s.alpha)) {
        await dispatch(async (worker) => {
          segment.alpha = await encode(worker, Array.from({ length: segment.count }, opaquePlane), true);
        });
      }
      await Promise.all(busy);
    }

    const buffer = avis.buildSequence({
      ...size,
      delays: delay,
      loop,
      color: joinTracks(segments.map((s) => s.color)),
      alpha: hasAlpha ? joinTracks(segments.map((s) => s.alpha)) : null,
    });
    return { buffer, ...size };
  } finally {
    for (const worker of workers) worker.close();
  }
}

module.exports = {
  ANIMATED_FORMATS: core.ANIMATED_FORMATS,
  planFrames: core.planFrames,
  probe,
  openWhole,
  openFrame,
  readFrames,
  joinFrames,
  encodeAvif,
};

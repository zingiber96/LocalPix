// Camera RAW decoding (DNG, NEF, CR2, CR3, ARW, RAF, …) via flashraw, a Rust
// decoder compiled to WebAssembly. Nothing is fetched: the binary is read
// from node_modules.
//
// This is the only file that knows about flashraw. To swap the decoder,
// keep the shape of decodeToRawRgba().
//
// Decoding runs in a worker thread, because the server shares Electron's main
// process and a large photo takes seconds. The worker is ended as soon as
// nothing is waiting: WebAssembly memory can grow but never shrink, and one
// 48-megapixel photo would otherwise leave several hundred MB in use.
//
// API:
//   - decodeToRawRgba(buffer) → { width, height, data, exif }
//     Upright 8-bit sRGB pixels, shaped like lib/magick.js's function of the
//     same name. `exif` is what sharp's withExif() takes.

// Extensions that always mean a camera RAW file. The page's file picker keeps
// its own copy in public/index.html (RAW_EXTS).
const EXTENSIONS = new Set([
  '.dng',                          // Adobe, phones, Leica, Pentax, drones
  '.cr2', '.cr3', '.crw',          // Canon
  '.nef', '.nrw',                  // Nikon
  '.arw', '.sr2', '.srf',          // Sony
  '.raf',                          // Fujifilm
  '.rw2', '.rwl',                  // Panasonic, Leica
  '.orf',                          // Olympus / OM System
  '.pef',                          // Pentax
  '.srw',                          // Samsung
  '.3fr', '.fff', '.iiq', '.mos',  // Hasselblad, Phase One, Leaf
  '.mrw', '.dcr', '.kdc', '.erf', '.mef', // Minolta, Kodak, Epson, Mamiya
]);

// Colour-noise reduction needs about 60 bytes of memory per pixel, and
// WebAssembly can use 4 GB at most. Larger photos skip it: one from a
// 60-megapixel camera barely fits, and one from a 100-megapixel camera would
// fail. The limit leaves room for the borders of a 50-megapixel sensor.
const MAX_DENOISE_PIXELS = 55e6;

// The largest picture sharp takes from us. Stop there instead of decoding
// something it will refuse.
const MAX_PIXELS = 0x3fff * 0x3fff;

// Messages for the ways decoding can fail.
const FRIENDLY_ERRORS = {
  UnsupportedFormat: 'This file is not a camera RAW file that LocalPix can read.',
  UnsupportedCompression: 'This camera’s RAW compression is not supported yet.',
  CameraUnsupported: 'This camera is not supported yet.',
  CorruptFile: 'This RAW file is damaged or incomplete.',
  LimitExceeded: 'This RAW file is too large to decode.',
  OutOfMemory: 'There is not enough memory to decode this RAW file.',
  InvalidMetadata: 'This RAW file could not be read.',
  Internal: 'This RAW file could not be read.',
};

// The decoder reports a crash as "Internal", with a guess at the cause.
function friendlyError(err) {
  const kind = /likely out of memory/.test(err.message) ? 'OutOfMemory' : err.kind;
  return FRIENDLY_ERRORS[kind] ? new Error(FRIENDLY_ERRORS[kind], { cause: err }) : err;
}

let _poolPromise = null;
let _active = 0;

async function withPool(fn) {
  _active++;
  if (!_poolPromise) {
    // One worker, so several requests queue instead of each taking memory.
    // It spreads each decode over the CPU's cores itself.
    _poolPromise = import('flashraw/worker')
      .then(({ createWorkerPool }) => createWorkerPool({ size: 1, init: { threads: true } }));
  }
  const poolPromise = _poolPromise;
  try {
    return await fn(await poolPromise);
  } finally {
    if (--_active === 0) {
      _poolPromise = null;
      poolPromise.then((pool) => pool.terminate(), () => {});
    }
  }
}

async function decodeToRawRgba(buffer) {
  try {
    return await withPool(async (pool) => {
      const raw = await pool.open(buffer);
      try {
        const pixels = raw.frameInfo.width * raw.frameInfo.height;
        const { width, height, data } = await raw.decode({
          output: 'rgba8',
          // Fail on a truncated file rather than return a partly black photo.
          corruptionPolicy: 'strict',
          limits: { maxOutputPixels: MAX_PIXELS },
          // Apply the lens data the camera stored, as its own JPEGs do.
          lensCorrection: true,
          // Sensor data needs the colour-noise reduction RAW editors apply by
          // default. Phone DNGs with no colour filter pattern are already clean.
          chromaNoiseReduction: raw.metadata.cfa && pixels <= MAX_DENOISE_PIXELS ? 0.5 : 0,
        });
        return {
          width,
          height,
          data: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
          exif: toExif(raw.metadata),
        };
      } finally {
        await raw.close();
      }
    });
  } catch (err) {
    throw friendlyError(err);
  }
}

// -- Metadata -------------------------------------------------------------------
// Copied field by field, because the EXIF block in a RAW file also holds
// maker notes and preview tables that are too big for, or wrong in, a JPEG.

const rational = (n, denominator = 1000) => `${Math.round(n * denominator)}/${denominator}`;

// Degrees → EXIF "degrees minutes seconds".
function toDms(degrees) {
  const hundredths = Math.round(Math.abs(degrees) * 360000);
  return `${Math.floor(hundredths / 360000)}/1 ` +
    `${Math.floor(hundredths / 6000) % 60}/1 ${hundredths % 6000}/100`;
}

function toExif({ camera = {}, lens, exposure, captureTime, gps }) {
  const ifd0 = { Make: camera.make, Model: camera.model };
  const photo = { LensMake: lens?.make, LensModel: lens?.model };
  const location = {};

  const e = exposure || {};
  if (e.exposureTime > 0) {
    photo.ExposureTime = e.exposureTime < 0.3
      ? `1/${Math.round(1 / e.exposureTime)}`
      : rational(e.exposureTime);
  }
  if (e.fNumber > 0) photo.FNumber = rational(e.fNumber);
  if (e.iso > 0) photo.ISOSpeedRatings = String(Math.round(e.iso));
  if (e.focalLength > 0) photo.FocalLength = rational(e.focalLength);
  if (e.focalLength35mm > 0) photo.FocalLengthIn35mmFilm = String(Math.round(e.focalLength35mm));

  // "2026-04-03T17:10:01.681-07:00" → "2026:04:03 17:10:01" and "-07:00"
  const time = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/.exec(captureTime || '');
  if (time) {
    const [, year, month, day, clock, zone] = time;
    ifd0.DateTime = photo.DateTimeOriginal = `${year}:${month}:${day} ${clock}`;
    if (zone) photo.OffsetTimeOriginal = zone === 'Z' ? '+00:00' : zone;
  }

  if (Number.isFinite(gps?.latitude) && Number.isFinite(gps?.longitude)) {
    location.GPSLatitudeRef = gps.latitude < 0 ? 'S' : 'N';
    location.GPSLatitude = toDms(gps.latitude);
    location.GPSLongitudeRef = gps.longitude < 0 ? 'W' : 'E';
    location.GPSLongitude = toDms(gps.longitude);
    if (Number.isFinite(gps.altitude)) {
      location.GPSAltitudeRef = gps.altitude < 0 ? '1' : '0';
      location.GPSAltitude = rational(Math.abs(gps.altitude), 100);
    }
  }

  const known = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  return { IFD0: known(ifd0), IFD2: known(photo), IFD3: known(location) };
}

module.exports = { EXTENSIONS, decodeToRawRgba };

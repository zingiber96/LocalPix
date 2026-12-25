// Builds a small, valid DNG in memory, so the suite can test RAW decoding
// without a real photo in the repository.
//
// The sensor data is an uncompressed 16-bit RGGB mosaic: the left half of the
// stored frame is red, the right half blue. The file says it was shot in
// portrait (orientation 6), so the upright photo is red on top, blue below.

const WIDTH = 96;   // as stored; the upright photo is 64×96
const HEIGHT = 64;

const BYTE = 1, ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5, SRATIONAL = 10;
const SIZE = { [BYTE]: 1, [ASCII]: 1, [SHORT]: 2, [LONG]: 4, [RATIONAL]: 8, [SRATIONAL]: 8 };

// tags: [id, type, values]; ASCII values are strings, (S)RATIONAL are pairs.
function packIfd(tags, offset) {
  const sorted = [...tags].sort((a, b) => a[0] - b[0]);
  const head = Buffer.alloc(2 + sorted.length * 12 + 4);
  head.writeUInt16LE(sorted.length, 0);
  const extra = [];
  let extraAt = offset + head.length;
  sorted.forEach(([id, type, values], i) => {
    const flat = type === ASCII ? [...Buffer.from(values + '\0')] : values.flat();
    const data = Buffer.alloc(Math.max(4, type >= RATIONAL ? flat.length * 4 : flat.length * SIZE[type]));
    flat.forEach((v, k) => {
      if (type === BYTE || type === ASCII) data.writeUInt8(v, k);
      else if (type === SHORT) data.writeUInt16LE(v, k * 2);
      else if (type === SRATIONAL) data.writeInt32LE(v, k * 4);
      else data.writeUInt32LE(v, k * 4);
    });
    const at = 2 + i * 12;
    head.writeUInt16LE(id, at);
    head.writeUInt16LE(type, at + 2);
    head.writeUInt32LE(type >= RATIONAL ? flat.length / 2 : flat.length, at + 4);
    if (data.length === 4) {
      data.copy(head, at + 8);
    } else {
      head.writeUInt32LE(extraAt, at + 8);
      extra.push(data);
      extraAt += data.length;
    }
  });
  return Buffer.concat([head, ...extra]);
}

function buildDng() {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 2);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const site = (y % 2) * 2 + (x % 2);       // 0 = red, 1 and 2 = green, 3 = blue
      const lit = x < WIDTH / 2 ? site === 0 : site === 3;
      pixels.writeUInt16LE(lit ? 40000 : 2000, (y * WIDTH + x) * 2);
    }
  }

  const pixelsAt = 8;
  const exifAt = pixelsAt + pixels.length;
  const exif = packIfd([
    [0x829a, RATIONAL, [[1, 250]]],             // ExposureTime
    [0x829d, RATIONAL, [[28, 10]]],             // FNumber
    [0x8827, SHORT, [400]],                     // ISO
    [0x9003, ASCII, '2026:01:02 03:04:05'],     // DateTimeOriginal
  ], exifAt);
  const gpsAt = exifAt + exif.length;
  const gps = packIfd([
    [1, ASCII, 'S'], [2, RATIONAL, [[33, 1], [51, 1], [3150, 100]]],
    [3, ASCII, 'E'], [4, RATIONAL, [[151, 1], [12, 1], [4000, 100]]],
  ], gpsAt);
  const ifd0At = gpsAt + gps.length;
  const ifd0 = packIfd([
    [254, LONG, [0]],                           // full-resolution image
    [256, LONG, [WIDTH]], [257, LONG, [HEIGHT]],
    [258, SHORT, [16]], [259, SHORT, [1]],      // 16-bit, uncompressed
    [262, SHORT, [32803]],                      // colour filter array
    [271, ASCII, 'TestMake'], [272, ASCII, 'TestModel'],
    [273, LONG, [pixelsAt]], [274, SHORT, [6]], // strip offset, orientation
    [277, SHORT, [1]], [278, LONG, [HEIGHT]], [279, LONG, [pixels.length]],
    [33421, SHORT, [2, 2]], [33422, BYTE, [0, 1, 1, 2]], // RGGB
    [34665, LONG, [exifAt]], [34853, LONG, [gpsAt]],
    [50706, BYTE, [1, 4, 0, 0]],                // DNG version
    [50708, ASCII, 'TestMake TestModel'],
    [50714, LONG, [0]], [50717, LONG, [65535]], // black and white level
    // XYZ → camera. Using sRGB's matrix makes the "camera" an sRGB one.
    [50721, SRATIONAL, [[32405, 10000], [-15371, 10000], [-4985, 10000],
      [-9693, 10000], [18760, 10000], [416, 10000],
      [556, 10000], [-2040, 10000], [10572, 10000]]],
    [50728, RATIONAL, [[1, 1], [1, 1], [1, 1]]], // as-shot neutral
    [50778, SHORT, [21]],                       // calibrated for D65
  ], ifd0At);

  const header = Buffer.alloc(8);
  header.write('II', 0, 'latin1');
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(ifd0At, 4);
  return Buffer.concat([header, pixels, exif, gps, ifd0]);
}

module.exports = { buildDng };

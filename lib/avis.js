// Reader and writer for the AVIF image-sequence container ("avis").
//
// An animated AVIF is an ISO-BMFF file (the MP4 family) holding one AV1 track
// for colour and, when there is transparency, a second one for alpha. This
// module handles only that wrapper. It never touches pixels or AV1 data:
// lib/magick.js does the encoding, in short independent segments, and
// buildSequence() joins those segments into one file.
//
// It exists because nothing LocalPix ships can write the whole file:
//   - sharp/libvips writes stills only (a tall strip, for multi-page input).
//   - magick-wasm writes a sequence, but repeats the first frame's alpha on
//     every later frame and records no loop count.
//
// Layout follows ISO/IEC 14496-12, ISO/IEC 23008-12 (HEIF) and the AVIF spec.
// The file also carries a primary still image pointing at the first frame,
// for viewers that don't play sequences.

const { readBoxes, findBox } = require('../public/animation-core');

const TIMESCALE = 1000; // milliseconds, for the movie and every track
const ALPHA_URN = 'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha';

// -- Reading ------------------------------------------------------------------

/**
 * Pull the first track's AV1 samples out of a sequence.
 *
 * @param {Buffer} buf
 * @returns {{ config: Buffer, samples: Buffer[], sync: number[] }}
 *          config is the av1C payload; sync lists the keyframe positions
 */
function readTrack(buf) {
  const trak = findBox(buf, 0, buf.length, 'moov', 'trak');
  const stbl = trak && findBox(buf, trak.start, trak.end, 'mdia', 'minf', 'stbl');
  if (!stbl) throw new Error('AVIF sequence has no image track');
  const table = (type) => {
    const box = findBox(buf, stbl.start, stbl.end, type);
    if (!box) throw new Error(`AVIF sequence is missing its ${type} table`);
    return box.start;
  };

  // The sample entry sits after stsd's 8-byte preamble, and its own child
  // boxes after 78 bytes of fixed fields.
  const entry = readBoxes(buf, table('stsd') + 8, stbl.end)[0];
  const av1C = entry && findBox(buf, entry.start + 78, entry.end, 'av1C');
  if (!av1C) throw new Error('AVIF sequence has no AV1 configuration');

  const stsz = table('stsz');
  const fixedSize = buf.readUInt32BE(stsz + 4);
  const count = buf.readUInt32BE(stsz + 8);
  const sizeOf = (i) => fixedSize || buf.readUInt32BE(stsz + 12 + i * 4);

  const stsc = table('stsc');
  const stscCount = buf.readUInt32BE(stsc + 4);
  const stco = table('stco');
  const chunks = buf.readUInt32BE(stco + 4);

  const samples = [];
  let run = 0;
  for (let chunk = 1; chunk <= chunks && samples.length < count; chunk++) {
    while (run + 1 < stscCount && buf.readUInt32BE(stsc + 8 + (run + 1) * 12) <= chunk) run++;
    const perChunk = buf.readUInt32BE(stsc + 8 + run * 12 + 4);
    let at = buf.readUInt32BE(stco + 8 + (chunk - 1) * 4);
    for (let k = 0; k < perChunk && samples.length < count; k++) {
      const size = sizeOf(samples.length);
      if (at + size > buf.length) throw new Error('AVIF sequence is truncated');
      // Encoders may open a sample with a temporal delimiter (bytes 12 00).
      // The container already marks frame boundaries, so the spec wants it gone.
      const lead = buf[at] === 0x12 && buf[at + 1] === 0 ? 2 : 0;
      samples.push(buf.subarray(at + lead, at + size));
      at += size;
    }
  }

  // No stss box means every sample is a keyframe.
  const stss = findBox(buf, stbl.start, stbl.end, 'stss');
  const sync = stss
    ? Array.from({ length: buf.readUInt32BE(stss.start + 4) },
      (_, i) => buf.readUInt32BE(stss.start + 8 + i * 4) - 1)
    : samples.map((_, i) => i);

  return { config: buf.subarray(av1C.start, av1C.end), samples, sync };
}

// -- Writing ------------------------------------------------------------------

const u8 = (...v) => Buffer.from(v);
const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((n, i) => b.writeUInt16BE(n, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((n, i) => b.writeUInt32BE(n, i * 4)); return b; };
const u64 = (...v) => { const b = Buffer.alloc(v.length * 8); v.forEach((n, i) => b.writeBigUInt64BE(BigInt(n), i * 8)); return b; };
const zeros = (n) => Buffer.alloc(n);
const text = (s) => Buffer.from(s, 'latin1');
const cstr = (s) => text(`${s}\0`);

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), text(type), body]);
}
const fullBox = (type, version, flags, ...parts) =>
  box(type, u32(((version << 24) | flags) >>> 0), ...parts);

// "No end" for a duration. Only the 64-bit form is safe: Chrome reads an
// all-ones 32-bit duration as a very large repeat count, not as forever.
const FOREVER = 0xffffffffffffffffn;

const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);
const handler = (type) => fullBox('hdlr', 0, 0, zeros(4), text(type), zeros(12), cstr(''));

// sRGB primaries and transfer, BT.601 matrix, full range: how the encoder
// converts RGB. Stated explicitly so no player has to guess.
const COLOR_INFO = box('colr', text('nclx'), u16(1, 13, 6), u8(0x80));

// Bits per channel, from av1C's high_bitdepth and twelve_bit flags.
function bitDepth(config) {
  if (!(config[2] & 0x40)) return 8;
  return config[2] & 0x20 ? 12 : 10;
}

function metaBox({ width, height, color, alpha }, offsets) {
  const items = [{ id: 1, track: color, at: offsets.color }];
  if (alpha) items.push({ id: 2, track: alpha, at: offsets.alpha });

  const properties = [
    fullBox('ispe', 0, 0, u32(width, height)),
    fullBox('pixi', 0, 0, u8(3, ...Array(3).fill(bitDepth(color.config)))),
    box('av1C', color.config),
    COLOR_INFO,
  ];
  // Property index per item; the high bit marks av1C and auxC as essential.
  const uses = [u16(1), u8(4, 1, 2, 0x80 | 3, 4)];
  if (alpha) {
    properties.push(
      fullBox('pixi', 0, 0, u8(1, bitDepth(alpha.config))),
      box('av1C', alpha.config),
      fullBox('auxC', 0, 0, cstr(ALPHA_URN)),
    );
    uses.push(u16(2), u8(4, 1, 5, 0x80 | 6, 0x80 | 7));
  }

  return fullBox('meta', 0, 0,
    handler('pict'),
    fullBox('pitm', 0, 0, u16(1)),
    fullBox('iloc', 0, 0, u8(0x44, 0), u16(items.length),
      ...items.map(({ id, track, at }) =>
        Buffer.concat([u16(id, 0, 1), u32(at, track.samples[0].length)]))),
    fullBox('iinf', 0, 0, u16(items.length),
      ...items.map(({ id }) => fullBox('infe', 2, 0, u16(id, 0), text('av01'), cstr('')))),
    ...(alpha ? [fullBox('iref', 0, 0, box('auxl', u16(2, 1, 1)))] : []),
    box('iprp',
      box('ipco', ...properties),
      fullBox('ipma', 0, 0, u32(items.length), ...uses)),
  );
}

function trackBox({ width, height, delays, loop }, track, { id, alphaFor }, offset) {
  const duration = totalTime(delays);

  // Run-length encode the delays: [count, delay] pairs.
  const runs = [];
  for (const d of delays) {
    const last = runs[runs.length - 1];
    if (last && last[1] === d) last[0]++;
    else runs.push([1, d]);
  }

  const sampleEntry = box('av01',
    zeros(6), u16(1), zeros(16), u16(width, height),
    u32(0x00480000, 0x00480000, 0), u16(1), zeros(32), u16(0x0018, 0xffff),
    box('av1C', track.config),
    ...(alphaFor ? [] : [COLOR_INFO]),
    // Coding constraints: frames may reference each other freely.
    fullBox('ccst', 0, 0, u32(0x7c000000)),
    ...(alphaFor ? [fullBox('auxi', 0, 0, cstr(ALPHA_URN))] : []),
  );

  const stbl = box('stbl',
    fullBox('stsd', 0, 0, u32(1), sampleEntry),
    fullBox('stts', 0, 0, u32(runs.length), u32(...runs.flat())),
    fullBox('stsc', 0, 0, u32(1, 1, track.samples.length, 1)),
    fullBox('stsz', 0, 0, u32(0, track.samples.length), u32(...track.samples.map((s) => s.length))),
    fullBox('stco', 0, 0, u32(1, offset)),
    fullBox('stss', 0, 0, u32(track.sync.length), u32(...track.sync.map((i) => i + 1))),
  );

  return box('trak',
    fullBox('tkhd', 1, 3, u64(0, 0), u32(id, 0), u64(playTime(delays, loop)), zeros(8), u16(0, 0, 0, 0),
      MATRIX, u32(width * 65536, height * 65536)),
    ...(alphaFor ? [box('tref', box('auxl', u32(alphaFor)))] : []),
    // Flag 1 repeats the edit until the track's duration is used up.
    box('edts', fullBox('elst', 0, loop === 1 ? 0 : 1, u32(1, duration, 0), u16(1, 0))),
    box('mdia',
      fullBox('mdhd', 0, 0, u32(0, 0, TIMESCALE, duration), u16(0x55c4, 0)),
      handler(alphaFor ? 'auxv' : 'pict'),
      box('minf',
        fullBox('vmhd', 0, 1, zeros(8)),
        box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
        stbl)),
  );
}

const totalTime = (delays) => delays.reduce((sum, d) => sum + d, 0);
const playTime = (delays, loop) => (loop === 0 ? FOREVER : totalTime(delays) * loop);

/**
 * Join encoded tracks into one animated AVIF.
 *
 * @param {object} seq
 * @param {number} seq.width
 * @param {number} seq.height
 * @param {number[]} seq.delays  whole milliseconds, one per frame
 * @param {number} seq.loop      times to play, 0 for forever
 * @param {{config:Buffer, samples:Buffer[], sync:number[]}} seq.color
 * @param {{config:Buffer, samples:Buffer[], sync:number[]}|null} [seq.alpha]
 * @returns {Buffer}
 */
function buildSequence(seq) {
  const { color, alpha, delays, loop } = seq;
  for (const track of [color, alpha]) {
    if (track && track.samples.length !== delays.length) {
      throw new Error('AVIF sequence frame count does not match its timing');
    }
  }
  const ftyp = box('ftyp', text('avis'), u32(0), text('avisavifmif1miafmsf1iso8'));

  // The offsets don't change the header's size, so lay it out once with
  // placeholders to learn where the media data will start.
  const header = (offsets) => Buffer.concat([
    ftyp,
    metaBox(seq, offsets),
    box('moov',
      fullBox('mvhd', 1, 0, u64(0, 0), u32(TIMESCALE), u64(playTime(delays, loop)),
        u32(0x00010000), u16(0x0100, 0), zeros(8),
        MATRIX, zeros(24), u32(alpha ? 3 : 2)),
      trackBox(seq, color, { id: 1 }, offsets.color),
      ...(alpha ? [trackBox(seq, alpha, { id: 2, alphaFor: 1 }, offsets.alpha)] : [])),
  ]);

  const bytes = (track) => track.samples.reduce((sum, s) => sum + s.length, 0);
  const mediaStart = header({ color: 0, alpha: 0 }).length + 8;
  const offsets = { color: mediaStart, alpha: mediaStart + bytes(color) };
  return Buffer.concat([
    header(offsets),
    box('mdat', ...color.samples, ...(alpha ? alpha.samples : [])),
  ]);
}

module.exports = { readTrack, buildSequence };

// Animation facts and frame timing, shared by the page and the server.
//
// Loaded with a plain <script> tag in public/index.html (as the global
// LocalPixAnimation) and with require() from lib/animation.js. Keeping one
// copy means the frame count and timing the page previews are, by
// construction, the ones the server produces.
//
// Pure functions over bytes and numbers: no DOM, no Node APIs, no pixels.
//
//   parseAnimation(bytes, kind) → { frames, delays, loop, width, height }
//                                 or null when the file is a still
//   planFrames(delays, options) → { index, delay } — which source frames to
//                                 keep and how long each one shows
//
// Units: delays are milliseconds. `loop` is the number of times the
// animation plays, with 0 meaning forever (the convention sharp uses).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LocalPixAnimation = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Formats that can hold an animation on both the input and output side.
  const ANIMATED_FORMATS = ['gif', 'webp', 'avif'];

  // Browsers treat a GIF or WebP delay of 10 ms or less as "unset" and show
  // the frame for 100 ms. Reading it the same way keeps the converted file
  // playing at the speed people saw in the original.
  const UNSET_DELAY_MAX_MS = 10;
  const UNSET_DELAY_MS = 100;

  // How finely each output format can store a delay, the shortest delay that
  // players honour, and the longest that can be written (sharp takes at most
  // 65535 ms). GIF counts in hundredths of a second.
  const TARGET_TIMING = {
    gif: { tick: 10, minDelay: 20, maxDelay: 65530 },
    webp: { tick: 1, minDelay: 11, maxDelay: 65535 },
    avif: { tick: 1, minDelay: 11, maxDelay: Infinity },
  };

  // The most plays an animation can ask for, short of forever.
  const MAX_LOOP = 65535;

  // Real files have a handful of boxes side by side. The limit keeps one made
  // of millions of empty boxes from filling the memory.
  const MAX_BOXES = 1000;

  const fourcc = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
  const u16le = (b, at) => b[at] | (b[at + 1] << 8);
  const u24le = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
  const u32le = (b, at) => (u24le(b, at) | (b[at + 3] << 24)) >>> 0;
  const u16be = (b, at) => (b[at] << 8) | b[at + 1];
  const u32be = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  const u64be = (b, at) => u32be(b, at) * 4294967296 + u32be(b, at + 4);

  function normalizeDelay(ms) {
    return ms <= UNSET_DELAY_MAX_MS ? UNSET_DELAY_MS : ms;
  }

  // -- GIF --------------------------------------------------------------------
  function parseGif(b) {
    if (b.length < 13 || fourcc(b, 0) !== 'GIF8') return null;
    const width = u16le(b, 6);
    const height = u16le(b, 8);
    const colorTableBytes = (flags) => (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
    let at = 13 + colorTableBytes(b[10]);

    // Every data section is a chain of length-prefixed blocks ending in 0.
    const skipBlocks = (p) => {
      while (p < b.length && b[p] !== 0) p += b[p] + 1;
      return p + 1;
    };

    const delays = [];
    let pendingDelay = 0;
    let loop = 1; // no looping extension means "play once"
    while (at < b.length) {
      const marker = b[at];
      if (marker === 0x21) {
        const label = b[at + 1];
        if (label === 0xf9 && b[at + 2] === 4) {
          pendingDelay = u16le(b, at + 4) * 10;
        } else if (label === 0xff && b[at + 2] === 11) {
          const app = fourcc(b, at + 3) + fourcc(b, at + 7);
          const isLoop = (app === 'NETSCAPE' || app === 'ANIMEXTS') && b[at + 14] === 3 && b[at + 15] === 1;
          // The stored value counts repeats after the first play; 0 is forever.
          if (isLoop) loop = u16le(b, at + 16) === 0 ? 0 : Math.min(u16le(b, at + 16) + 1, MAX_LOOP);
        }
        at = skipBlocks(at + 2);
      } else if (marker === 0x2c) {
        if (at + 10 > b.length) break;
        delays.push(normalizeDelay(pendingDelay));
        pendingDelay = 0;
        at = skipBlocks(at + 10 + colorTableBytes(b[at + 9]) + 1);
      } else {
        break; // 0x3b is the trailer; anything else is damage — keep what we have
      }
    }
    return { width, height, delays, loop };
  }

  // -- WebP -------------------------------------------------------------------
  function parseWebp(b) {
    if (b.length < 30 || fourcc(b, 0) !== 'RIFF' || fourcc(b, 8) !== 'WEBP') return null;
    if (fourcc(b, 12) !== 'VP8X' || !(b[20] & 0x02)) return null;
    const width = u24le(b, 24) + 1;
    const height = u24le(b, 27) + 1;
    const delays = [];
    let loop = 0;
    let at = 12;
    while (at + 8 <= b.length) {
      const type = fourcc(b, at);
      const size = u32le(b, at + 4);
      if (type === 'ANIM') loop = u16le(b, at + 12);
      else if (type === 'ANMF') delays.push(normalizeDelay(u24le(b, at + 20)));
      at += 8 + size + (size & 1);
    }
    return { width, height, delays, loop };
  }

  // -- AVIF -------------------------------------------------------------------
  // Children of an ISO-BMFF region as [{ type, start, end }], where start is
  // the first byte after the box header.
  function readBoxes(b, from, to) {
    const boxes = [];
    let at = from;
    while (at + 8 <= to && boxes.length < MAX_BOXES) {
      let size = u32be(b, at);
      let header = 8;
      if (size === 1) {
        if (at + 16 > to) break;
        size = u64be(b, at + 8);
        header = 16;
      } else if (size === 0) {
        size = to - at;
      }
      if (size < header || at + size > to) break;
      boxes.push({ type: fourcc(b, at + 4), start: at + header, end: at + size });
      at += size;
    }
    return boxes;
  }

  // Follow a path of box types down from a region; null if any step is absent.
  function findBox(b, from, to, ...path) {
    let region = { start: from, end: to };
    for (const type of path) {
      region = readBoxes(b, region.start, region.end).find((x) => x.type === type);
      if (!region) return null;
    }
    return region;
  }

  function parseAvif(b) {
    if (b.length < 16 || fourcc(b, 4) !== 'ftyp') return null;
    const moov = findBox(b, 0, b.length, 'moov');
    if (!moov) return null;
    // The visible track has handler 'pict'; an alpha track uses 'auxv'.
    const track = readBoxes(b, moov.start, moov.end)
      .filter((x) => x.type === 'trak')
      .find((t) => {
        const hdlr = findBox(b, t.start, t.end, 'mdia', 'hdlr');
        return hdlr && fourcc(b, hdlr.start + 8) === 'pict';
      });
    if (!track) return null;
    const tkhd = findBox(b, track.start, track.end, 'tkhd');
    const mdhd = findBox(b, track.start, track.end, 'mdia', 'mdhd');
    const stts = findBox(b, track.start, track.end, 'mdia', 'minf', 'stbl', 'stts');
    if (!tkhd || !mdhd || !stts) return null;

    const timescale = u32be(b, mdhd.start + (b[mdhd.start] === 1 ? 20 : 12)) || 1000;
    const delays = [];
    const runs = u32be(b, stts.start + 4);
    for (let i = 0, at = stts.start + 8; i < runs && at + 8 <= stts.end; i++, at += 8) {
      const ms = (u32be(b, at + 4) * 1000) / timescale;
      // Bounded so a damaged count can't spin; no real animation gets near it.
      for (let n = Math.min(u32be(b, at), 1000000 - delays.length); n > 0; n--) {
        delays.push(ms > 0 ? ms : UNSET_DELAY_MS);
      }
    }

    // Looping lives in an edit list: flag 1 means "repeat the edit until the
    // track duration is used up". No edit list at all is read as forever,
    // which is what browsers do.
    let loop = 0;
    const elst = findBox(b, track.start, track.end, 'edts', 'elst');
    if (elst) {
      loop = 1;
      if (b[elst.start + 3] & 1) {
        const segment = b[elst.start] === 1 ? u64be(b, elst.start + 8) : u32be(b, elst.start + 8);
        const wide = b[tkhd.start] === 1;
        const total = wide ? u64be(b, tkhd.start + 28) : u32be(b, tkhd.start + 20);
        const plays = segment > 0 ? Math.ceil(total / segment) : 0;
        const unbounded = !wide && total === 0xffffffff;
        loop = unbounded || plays > MAX_LOOP ? 0 : plays;
      }
    }
    // Track width and height are the last two fields, as 16.16 fixed point.
    return { width: u16be(b, tkhd.end - 8), height: u16be(b, tkhd.end - 4), delays, loop };
  }

  const PARSERS = { gif: parseGif, webp: parseWebp, avif: parseAvif };

  /**
   * Read an animation's frame count, timing and loop count from its headers.
   *
   * @param {Uint8Array} bytes  the whole file
   * @param {string} kind       'gif' | 'webp' | 'avif' (anything else → null)
   * @returns {{frames:number, delays:number[], loop:number, width:number, height:number}|null}
   *          null for stills, single-frame files and anything unreadable
   */
  function parseAnimation(bytes, kind) {
    const parser = PARSERS[kind];
    if (!parser) return null;
    const info = parser(bytes);
    if (!info || info.delays.length < 2) return null;
    return { frames: info.delays.length, ...info };
  }

  // Cheap check on the first bytes of a file, so the page can skip reading
  // the rest of an ordinary still. GIF has no such flag up front.
  function mayBeAnimated(head, kind) {
    if (kind === 'gif') return true;
    if (kind === 'webp') return head.length > 20 && fourcc(head, 12) === 'VP8X' && !!(head[20] & 0x02);
    if (kind === 'avif') {
      const end = Math.min(head.length, head.length >= 4 ? u32be(head, 0) : 0);
      for (let at = 8; at + 4 <= end; at += 4) {
        if (at !== 12 && (fourcc(head, at) === 'avis' || fourcc(head, at) === 'msf1')) return true;
      }
    }
    return false;
  }

  /**
   * Choose which frames to keep and how long each one shows. Dropping a frame
   * hands its time to the frame before it, so the total duration never
   * changes: a lower frame rate looks choppier, not faster or slower.
   *
   * @param {number[]} delays      source delays in ms
   * @param {object}  [options]
   * @param {number}  [options.every=1]   keep one frame in this many
   * @param {number}  [options.fps=0]     maximum frame rate, 0 for no limit
   * @param {string}  [options.target]    output format; applies its timing limits
   * @returns {{ index: number[], delay: number[] }}
   */
  function planFrames(delays, { every = 1, fps = 0, target } = {}) {
    const { tick, minDelay, maxDelay } = TARGET_TIMING[target] || { tick: 0, minDelay: 0, maxDelay: Infinity };
    const snap = (ms) => (tick ? Math.round(ms / tick) * tick : ms);

    const index = [];
    const starts = [];
    let clock = 0;
    let slot = -1;
    for (let i = 0; i < delays.length; i++) {
      const start = clock;
      clock += delays[i];
      if (i % every !== 0) continue;
      if (fps > 0) {
        // One frame per 1/fps slot. The epsilon stops 3 × 33.33 ms from
        // landing a hair before the 100 ms mark.
        const s = Math.floor((start * fps) / 1000 + 1e-6);
        if (s <= slot) continue;
        slot = s;
      }
      // Snapping start times, not delays, stops rounding error building up.
      const at = snap(start);
      if (index.length && at - starts[starts.length - 1] < minDelay) continue;
      index.push(i);
      starts.push(at);
    }

    const end = snap(clock);
    const delay = starts.map((s, k) => {
      const next = k + 1 < starts.length ? starts[k + 1] : end;
      return Math.min(Math.max(next - s, minDelay), maxDelay);
    });
    return { index, delay };
  }

  return { ANIMATED_FORMATS, parseAnimation, mayBeAnimated, planFrames, readBoxes, findBox };
});

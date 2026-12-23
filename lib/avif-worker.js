// Worker-thread entry point for animated AVIF.
//
// AV1 in WebAssembly takes a large fraction of a second per frame and blocks
// the thread it runs on. In the desktop app the server shares Electron's main
// process, so running it there would freeze the window. lib/animation.js
// starts one or more of these instead and hands each a run of frames.
//
// Messages: { id, op, args } in, { id, result } or { id, error } out.

const { parentPort } = require('worker_threads');
const magick = require('./magick');

const OPS = {
  async encode({ frames, options }) {
    const data = await magick.encodeAvifSequence(frames, options);
    return { result: data, transfer: [data.buffer] };
  },
  async decode({ buffer, start, count }) {
    const result = await magick.decodeSequence(buffer, start, count);
    return { result, transfer: result.frames.map((f) => f.buffer) };
  },
};

parentPort.on('message', async ({ id, op, args }) => {
  try {
    const { result, transfer } = await OPS[op](args);
    parentPort.postMessage({ id, result }, transfer);
  } catch (err) {
    // ImageMagick appends a temp-file path and source location after a backtick.
    parentPort.postMessage({ id, error: String(err.message || err).split(' `')[0] });
  }
});

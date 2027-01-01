// Checks the AI app connection (lib/mcp.js) by talking to it the way an AI app
// does: start electron/mcp.js as its own program and speak MCP to it.
//
// Covers what LocalPix promises about it: off until turned on, only allowed
// folders (links included), nothing replaced, metadata removed, nothing about
// a photo's content or location in the answers, and no network use.
//
// Run:  npm test   (or on its own: node test/mcp.cjs)
// To check a packaged app instead, give it the program and script to start:
//   LOCALPIX_MCP_COMMAND=".../LocalPix" LOCALPIX_MCP_SCRIPT=".../app.asar/electron/mcp.js"
// or, in LOCALPIX_MCP_SETTINGS, the settings the app shows for LM Studio.

const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');

const root = path.join(__dirname, '..');
const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'localpix-mcp-')));
const dir = (name) => {
  const full = path.join(work, name);
  fs.mkdirSync(full, { recursive: true });
  return full;
};
const photos = dir('photos');
const out = dir('out');
const secret = dir('photos-private'); // starts with the allowed folder's name
const configPath = path.join(work, 'config.json');
const networkLog = path.join(work, 'network.log');

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ` — ${detail}` : ''}`);
  if (ok) pass++; else fail++;
}

function configure(aiConnection, more = {}) {
  fs.writeFileSync(configPath, JSON.stringify({ outputDir: out, aiConnection, ...more }));
}
const on = { enabled: true, folders: [photos] };

// Loaded into the program under test: writes down any attempt to go online.
const blocker = path.join(work, 'no-network.cjs');
fs.writeFileSync(blocker, `
  const fs = require('fs'), net = require('net'), dns = require('dns'), dgram = require('dgram');
  const refuse = (what) => function () { fs.appendFileSync(${JSON.stringify(networkLog)}, what + '\\n'); throw new Error('network'); };
  net.Socket.prototype.connect = refuse('connect'); net.Server.prototype.listen = refuse('listen');
  dns.lookup = refuse('dns'); dgram.createSocket = refuse('udp'); globalThis.fetch = refuse('fetch');
`);

// AI apps are given full paths, so turn what the environment holds into those.
const { LOCALPIX_MCP_COMMAND, LOCALPIX_MCP_SCRIPT, LOCALPIX_MCP_SETTINGS } = process.env;
const packaged = LOCALPIX_MCP_SETTINGS ? JSON.parse(LOCALPIX_MCP_SETTINGS).mcpServers.localpix
  : LOCALPIX_MCP_COMMAND && { command: path.resolve(LOCALPIX_MCP_COMMAND), args: [path.resolve(LOCALPIX_MCP_SCRIPT)] };
const target = packaged || { command: process.execPath, args: [path.join(root, 'electron', 'mcp.js')] };

async function connect({ mode, script, onStart } = {}) {
  const args = script ? ['-e', script] : target.args;
  const client = new Client({ name: 'localpix-test', version: '1' },
    mode ? { versionNegotiation: { mode } } : undefined);
  const transport = new StdioClientTransport({
    command: script ? process.execPath : target.command,
    // A packaged app ignores NODE_OPTIONS, but takes the same flag directly.
    args: ['--require', blocker, ...args],
    cwd: root,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', LOCALPIX_CONFIG: configPath },
    stderr: 'ignore',
  });
  await client.connect(transport);
  return client;
}

let client;
async function call(name, args, options) {
  const result = await client.callTool({ name, arguments: args }, options);
  return { text: result.content.map((c) => c.text).join('\n'), error: !!result.isError, types: result.content.map((c) => c.type) };
}
const convert = (args, options) => call('convert_images', args, options);
const outputs = () => fs.readdirSync(out).sort();
// (Results are read into memory first: Windows won't delete a file that sharp has open.)
const cleanOut = () => { fs.rmSync(out, { recursive: true, force: true }); dir('out'); };

// A PDF with this many empty pages.
function buildPdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ')}] >>`,
    ...Array.from({ length: pages }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 36] >>')];
  let text = '%PDF-1.4\n';
  const at = objects.map((body, i) => {
    const start = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const xref = text.length;
  text += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${text}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

// The files in a zip whose contents are stored uncompressed, by its index.
function unzip(zip) {
  const files = {};
  const end = zip.lastIndexOf('PK\x05\x06');
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = zip.readUInt32LE(at + 42) + 30 + nameLength;
    files[name] = zip.subarray(start, start + size);
    at += 46 + nameLength;
  }
  return files;
}

async function makeInputs() {
  const plain = sharp({ create: { width: 200, height: 100, channels: 3, background: '#c04020' } });
  await plain.clone().png().toFile(path.join(photos, 'red.png'));
  // Stored on its side, with a camera name and a location.
  await plain.clone().withMetadata({ orientation: 6 }).withExifMerge({
    IFD0: { Make: 'SecretCam' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' },
  }).jpeg().toFile(path.join(photos, 'side.jpg'));
  await plain.clone().png().toFile(path.join(secret, 'hidden.png'));
  const frames = Buffer.concat([[255, 0, 0], [0, 255, 0], [0, 0, 255]].map((c) => Buffer.alloc(32 * 32 * 3, Buffer.from(c))));
  await sharp(frames, { raw: { width: 32, height: 96, channels: 3, pageHeight: 32 } })
    .gif({ delay: [100, 100, 100], loop: 0 }).toFile(path.join(photos, 'moving.gif'));
  fs.writeFileSync(path.join(photos, 'pages.pdf'), buildPdf(3));
  fs.writeFileSync(path.join(photos, 'broken.png'), 'not a picture');
  fs.writeFileSync(path.join(photos, 'notes.txt'), 'private notes');
}

async function run() {
  await makeInputs();
  const red = path.join(photos, 'red.png');
  const before = fs.readFileSync(red);

  // -- The switch ---------------------------------------------------------------
  client = await connect();
  const { tools } = await client.listTools();
  check('offers its two tools', tools.map((t) => t.name).sort().join() === 'convert_images,image_info');

  let r = await convert({ paths: [red], format: 'webp' });
  check('off when nothing was ever set', r.error && /turned off/.test(r.text) && !outputs().length, r.text);
  configure({ enabled: false, folders: [photos] });
  r = await call('image_info', {});
  check('off when switched off, and says nothing about folders', r.error && !r.text.includes(work), r.text);
  configure({ enabled: true, folders: [] });
  r = await convert({ paths: [red], format: 'webp' });
  check('nothing allowed without folders', r.error && /No folders/.test(r.text), r.text);
  fs.writeFileSync(configPath, '{"aiConnection": {"enab');
  check('damaged settings count as off', (await convert({ paths: [red], format: 'webp' })).error);
  configure(on);
  r = await convert({ paths: [red], format: 'webp' });
  check('turning it on works without a restart', !r.error && outputs().join() === 'red.webp', r.text);

  // -- Folder limits ------------------------------------------------------------
  cleanOut();
  const refused = async (name, target) => {
    const a = await convert({ paths: [target], format: 'png' });
    const b = await call('image_info', { paths: [target] });
    check(name, a.error && b.error && !outputs().length && /not in a folder|not a full path/.test(a.text), a.text);
  };
  const hidden = path.join(secret, 'hidden.png');
  await refused('refuses a file in another folder', hidden);
  await refused('refuses another folder', secret);
  await refused('refuses a way out through ..', `${photos}${path.sep}..${path.sep}photos-private${path.sep}hidden.png`);
  await refused('refuses a relative path', path.join('photos', 'red.png'));
  await refused('refuses a path with a null byte', `${red}\0.png`);
  if (process.platform === 'win32') {
    await refused('refuses a network path', '\\\\localhost\\c$\\x.png');
    await refused('refuses a device path', `\\\\?\\${hidden}`);
  }
  const there = await convert({ paths: [hidden], format: 'png' });
  const notThere = await convert({ paths: [path.join(secret, 'nothing.png')], format: 'png' });
  check('doesn\'t say whether a file outside exists',
    there.text.replaceAll('hidden', 'x') === notThere.text.replaceAll('nothing', 'x'), notThere.text);

  // "junction" is the kind of folder link Windows allows without admin rights.
  fs.symlinkSync(secret, path.join(photos, 'link'), 'junction');
  await refused('refuses a linked folder that leads out', path.join(photos, 'link'));
  await refused('refuses a file through that link', path.join(photos, 'link', 'hidden.png'));
  r = await convert({ paths: [red], format: 'png', output_folder: path.join(photos, 'link', 'new') });
  check('won\'t save through that link', r.error && fs.readdirSync(secret).length === 1, r.text);
  r = await convert({ paths: [red], format: 'png', output_folder: secret });
  check('won\'t save outside', r.error && fs.readdirSync(secret).length === 1, r.text);
  if (process.platform !== 'win32') {
    fs.symlinkSync(hidden, path.join(photos, 'linked.png'));
    await refused('refuses a linked file that leads out', path.join(photos, 'linked.png'));
    r = await convert({ paths: [photos], format: 'png' });
    check('a folder with such a link converts the rest', /"linked\.png": failed/.test(r.text) && outputs().includes('red.png')
      && !outputs().includes('linked.png'), r.text);
    fs.rmSync(path.join(photos, 'linked.png'));
  }
  fs.rmSync(path.join(photos, 'link'), { recursive: true });
  configure({ enabled: true, folders: [path.join(work, 'gone'), photos] });
  check('a missing allowed folder doesn\'t get in the way', !(await convert({ paths: [red], format: 'png' })).error);
  configure(on);

  // -- SVG sizes ------------------------------------------------------------------
  const drawing = path.join(photos, 'drawing.svg');
  fs.writeFileSync(drawing, '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200"/></svg>');
  const drawn = async (options) => {
    cleanOut();
    await convert({ paths: [drawing], format: 'png', ...options });
    const { width, height } = await sharp(fs.readFileSync(path.join(out, 'drawing.png'))).metadata();
    return `${width}x${height}`;
  };
  const sizes = [await drawn({}), await drawn({ max_width: 400 }), await drawn({ max_width: 150 }),
    await drawn({ scale_percent: 300 }), await drawn({ scale_percent: 50 })].join();
  check('an SVG keeps its size, and max width never enlarges it', sizes === '300x200,300x200,150x100,900x600,150x100', sizes);
  fs.rmSync(drawing);

  // -- A folder with the images further down ---------------------------------------
  const outer = path.join(photos, 'outer');
  fs.mkdirSync(path.join(outer, 'inner'), { recursive: true });
  r = await call('image_info', { paths: [outer] });
  check('names the folders inside one without images', r.error && r.text.includes('"inner"'), r.text);
  fs.rmSync(outer, { recursive: true });

  // -- Checking its own work --------------------------------------------------------
  cleanOut();
  await sharp(before).toFile(path.join(out, 'older.png'));
  await convert({ paths: [red], format: 'webp' });
  const result = path.join(out, 'red.webp');
  r = await call('image_info', { paths: [result] });
  check('can look up a file it just made', !r.error && /200×100/.test(r.text), r.text);
  r = await call('image_info', { paths: [out] });
  check('sees only its own files in the output folder', !r.error && r.text.includes('red.webp') && !r.text.includes('older'), r.text);
  check('but no other file there', (await call('image_info', { paths: [path.join(out, 'older.png')] })).error);
  check('and can\'t convert from there', (await convert({ paths: [result], format: 'png' })).error);
  fs.copyFileSync(path.join(secret, 'hidden.png'), result);
  check('nor a file put in its place', (await call('image_info', { paths: [result] })).error);
  configure({ enabled: false, folders: [photos] });
  check('and nothing once switched off', (await call('image_info', { paths: [out] })).error);
  configure(on);

  // -- Converting ---------------------------------------------------------------
  cleanOut();
  await convert({ paths: [red], format: 'jpg', output_folder: path.join(photos, 'made', 'here') });
  check('saves in a new folder inside an allowed one', fs.existsSync(path.join(photos, 'made', 'here', 'red.jpg')));
  await convert({ paths: [red], format: 'png', output_folder: photos });
  await convert({ paths: [red], format: 'png', output_folder: photos });
  const copies = ['red (2).png', 'red (3).png'].map((n) => path.join(photos, n));
  check('never replaces a file, and numbers the new ones', fs.readFileSync(red).equals(before)
    && copies.every((f) => fs.existsSync(f)), fs.readdirSync(photos).join(', '));
  copies.forEach((f) => fs.rmSync(f));
  fs.rmSync(path.join(photos, 'made'), { recursive: true });

  const side = path.join(photos, 'side.jpg');
  await convert({ paths: [side], format: 'webp' });
  let meta = await sharp(fs.readFileSync(path.join(out, 'side.webp'))).metadata();
  check('turns photos upright and removes metadata', meta.width === 100 && meta.height === 200 && !meta.exif);
  cleanOut();
  await convert({ paths: [side], format: 'jpeg', metadata: 'keep_all', max_height: 50 });
  meta = await sharp(fs.readFileSync(path.join(out, 'side.jpg'))).metadata();
  check('keeps metadata when asked, and resizes', meta.height === 50 && meta.width === 25 && meta.exif?.includes('SecretCam'));
  cleanOut();
  await convert({ paths: [red], format: 'png', max_width: 5000 });
  check('max_width never enlarges', (await sharp(fs.readFileSync(path.join(out, 'red.png'))).metadata()).width === 200);
  check('refuses two kinds of resize together', (await convert({ paths: [red], format: 'png', max_width: 5, scale_percent: 5 })).error);
  cleanOut();
  await convert({ paths: [path.join(photos, 'moving.gif')], format: 'webp', scale_percent: 50 });
  meta = await sharp(fs.readFileSync(path.join(out, 'moving.webp'))).metadata();
  check('animations stay animated', meta.pages === 3 && meta.width === 16, JSON.stringify(meta));

  cleanOut();
  const pdfFile = path.join(photos, 'pages.pdf');
  await convert({ paths: [pdfFile], format: 'png' });
  await convert({ paths: [pdfFile], format: 'jpeg', pdf_pages: '2-9' });
  check('converts the PDF pages asked for', outputs().join() === 'pages-p1.png,pages-p2.jpg,pages-p3.jpg', outputs().join());
  r = await convert({ paths: [pdfFile], format: 'png', pdf_pages: '7' });
  check('says how many pages there are', r.error && /3 pages/.test(r.text), r.text);

  cleanOut();
  const steps = [];
  r = await convert({ paths: [photos], format: 'webp' }, { onprogress: (p) => steps.push(p.progress) });
  check('converts a folder and reports the broken file', !r.error && /^Converted 4 of 5 to WEBP/.test(r.text)
    && /"broken\.png": failed/.test(r.text) && !r.text.includes('notes') && outputs().length === 4, r.text);
  check('reports progress', steps.join() === '1,2,3,4,5', steps.join());

  // -- What the AI app gets to see ------------------------------------------------
  r = await call('image_info', { paths: [photos] });
  check('describes files', /"side\.jpg": JPEG, 100×200/.test(r.text) && /3 pages/.test(r.text) && /3 frames/.test(r.text), r.text);
  check('only as text, without camera or location', r.types.join() === 'text' && !/SecretCam|GPS|N 51/.test(r.text), r.text);
  r = await call('image_info', { paths: [path.join(photos, 'notes.txt')] });
  check('doesn\'t read other kinds of file', r.error && !r.text.includes('private notes'), r.text);
  r = await call('image_info', {});
  check('lists the allowed folders', r.text.includes(JSON.stringify(photos)) && r.text.includes(JSON.stringify(out)), r.text);
  await client.close();

  // -- Protocol versions, limits, the end -----------------------------------------
  client = await connect({ mode: 'auto' });
  r = await call('image_info', { paths: [red] });
  check('also speaks the newest protocol version', client.getNegotiatedProtocolVersion() === '2026-07-28' && /200×100/.test(r.text),
    client.getNegotiatedProtocolVersion());
  await client.close();

  if (!packaged) {
    client = await connect({ script: `
      const { serveStdio } = require('@modelcontextprotocol/server/stdio');
      const { createServer } = require('./lib/mcp');
      serveStdio(() => createServer({ configPath: process.env.LOCALPIX_CONFIG, version: '1', maxFiles: 2 }));` });
    cleanOut();
    const args = { paths: [photos], format: 'webp', pdf_pages: 'all' };
    let offset = 0;
    let rounds = 0;
    for (; offset !== null && rounds < 10; rounds++) {
      r = await convert({ ...args, offset });
      offset = /offset (\d+)/.exec(r.text) ? Number(/offset (\d+)/.exec(r.text)[1]) : null;
    }
    check('works through a long list in parts', rounds === 4 && outputs().length === 6, `${rounds} rounds: ${outputs().join()}`);
    await client.close();
  }

  // -- The extension file for Claude ------------------------------------------------
  const { claudeExtension } = require('../electron/ai-setup');
  const launch = {
    command: target.command,
    args: target.args,
    env: { ELECTRON_RUN_AS_NODE: '1', LOCALPIX_CONFIG: configPath },
  };
  const files = unzip(claudeExtension(launch, '1.2.3'));
  const manifest = JSON.parse(files['manifest.json']);
  check('the Claude extension describes itself', manifest.version === '1.2.3'
    && manifest.tools.map((t) => t.name).sort().join() === tools.map((t) => t.name).sort().join()
    && files[manifest.server.entry_point] && files[manifest.icon].length > 1000);
  const starter = path.join(work, 'starter.cjs');
  fs.writeFileSync(starter, files['server/index.js']);
  client = new Client({ name: 'localpix-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [starter], stderr: 'ignore' }));
  r = await call('image_info', { paths: [red] });
  check('the Claude extension starts LocalPix', /200×100/.test(r.text), r.text);
  await client.close();

  check('never tries to go online', !fs.existsSync(networkLog), fs.existsSync(networkLog) ? fs.readFileSync(networkLog, 'utf8') : '');
}

run().catch((err) => check('ran to the end', false, err.stack)).finally(() => {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});

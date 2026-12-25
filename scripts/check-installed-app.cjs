// Drives an installed copy of LocalPix the way a person would: opens the
// window, converts one file per decoder, switches language and theme, then
// reopens the app to see that they stuck.
//
//   node scripts/check-installed-app.cjs <path to the app's executable> <version> [extra app argument]
//
// Needs playwright-core (npm install --no-save playwright-core). It changes the
// app's saved settings, so don't run it where you use LocalPix.

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { _electron } = require('playwright-core');
const { buildDng } = require('../test/raw-sample.cjs');

const [executablePath, version, ...args] = process.argv.slice(2);
const shots = path.resolve('app-screenshots');
fs.mkdirSync(shots, { recursive: true });

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` - ${detail}`}`);
  if (!ok) failed++;
}

async function makeSamples() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localpix-samples-'));
  const at = (name) => path.join(dir, name);
  fs.writeFileSync(at('photo.dng'), buildDng());
  fs.writeFileSync(at('page.pdf'), '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n'
    + '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
    + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n');
  const frames = Buffer.concat([0, 120, 240].map((v) => Buffer.alloc(32 * 32 * 3, v)));
  await sharp(frames, { raw: { width: 32, height: 96, channels: 3, pageHeight: 32 } }).gif().toFile(at('clip.gif'));
  await sharp(frames, { raw: { width: 32, height: 96, channels: 3 } }).png().toFile(at('picture.png'));
  return dir;
}

async function open() {
  const app = await _electron.launch({ executablePath, args, timeout: 90000 });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on('pageerror', (e) => check('no script errors', false, e.message));
  await page.waitForFunction(() => document.getElementById('output-folder-path').textContent.length > 1);
  return { app, page };
}

// Status of a request made from outside the page, with the given headers.
const ask = (origin, headers) => new Promise((resolve, reject) => {
  http.get(`${origin}/api/config`, { headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
});

(async () => {
  const samples = await makeSamples();
  let { app, page } = await open();
  check('window opens with the right version', (await page.textContent('#footer-version')) === `v${version}`,
    await page.textContent('#footer-version'));
  const packaged = await app.evaluate(({ app: a }) => a.isPackaged);
  check('this is the packaged app', packaged || args.length > 0);

  // Convert through the window.
  const outDir = await page.textContent('#output-folder-path');
  const realOut = await app.evaluate(({ app: a }) => a.getPath('documents'));
  const target = outDir.startsWith('~') ? path.join(realOut, 'LocalPix') : outDir;
  const before = new Set(fs.existsSync(target) ? fs.readdirSync(target) : []);
  await page.setInputFiles('#file-input', ['photo.dng', 'clip.gif', 'picture.png'].map((f) => path.join(samples, f)));
  await page.waitForFunction(() => !document.getElementById('convert-primary-btn').disabled);
  await page.click('#convert-primary-btn');
  const fresh = () => fs.readdirSync(target).filter((f) => !before.has(f));
  for (let i = 0; i < 60 && (!fs.existsSync(target) || fresh().length < 3); i++) await page.waitForTimeout(500);
  await page.waitForTimeout(1000);
  const made = fs.existsSync(target) ? fresh() : [];
  check('converts a RAW photo, an animation and a PNG in the window', made.length === 3, made.join(', '));
  for (const f of made) {
    const m = await sharp(path.join(target, f)).metadata();
    const pages = f.startsWith('clip') ? 3 : 1;
    check(`${f} is a good WebP`, m.format === 'webp' && (m.pages || 1) === pages, `${m.width}x${m.height}, ${m.pages || 1} frame(s)`);
  }
  await page.screenshot({ path: path.join(shots, 'converted.png') });

  // The other decoders and encoders, through the page's own requests.
  for (const [file, to] of [['photo.dng', 'jpeg'], ['page.pdf', 'png'], ['clip.gif', 'avif'], ['picture.png', 'jp2'], ['picture.png', 'jxl']]) {
    const base64 = fs.readFileSync(path.join(samples, file)).toString('base64');
    const r = await page.evaluate(async ([name, data, format]) => {
      const form = new FormData();
      form.append('targetFormat', format);
      if (name.endsWith('.gif')) form.append('animation', '{"mode":"keep"}');
      form.append('image', new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]), name);
      const res = await fetch('/api/convert', { method: 'POST', body: form });
      return { status: res.status, ...(await res.json()) };
    }, [file, base64, to]);
    check(`converts ${file} to ${to}`, r.status === 200 && r.convertedSize > 0 && (to !== 'avif' || r.frameCount === 3),
      r.error || `${r.convertedSize} bytes`);
  }

  const { origin } = new URL(page.url());
  check('answers a local program', (await ask(origin, {})) === 200);
  check('refuses another website', (await ask(origin, { origin: 'https://example.com' })) === 403);

  // Choices that must survive a restart.
  await page.selectOption('#language-select', 'de');
  await page.waitForFunction(() => document.documentElement.lang === 'de', null, { timeout: 10000 });
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme || '');
  await page.click('#theme-toggle');
  const chosen = await theme();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, 'german.png') });
  await app.close();

  ({ app, page } = await open());
  check('language is remembered', (await page.inputValue('#language-select')) === 'de');
  check('theme is remembered', chosen !== '' && (await theme()) === chosen, chosen);
  const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
  check('menus are translated', menu.includes('Bearbeiten'), menu.join(', '));
  await app.close();

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

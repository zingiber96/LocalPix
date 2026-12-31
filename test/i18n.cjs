// Checks the translations in public/i18n/ against the text in the code.
//
// Fails on a translation the app would get wrong: a line for text that no
// longer exists, a lost {placeholder}, broken JSON. Text with no translation
// yet is only listed, since the app shows the English for it.
//
// Run:  npm test   (or on its own: node test/i18n.cjs)

const fs = require('fs');
const path = require('path');
const { LANGUAGES, MACHINE_TRANSLATED, pickLanguage, translate, translateCount } = require('../public/i18n');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed++;
}

// -- Collect the English text --------------------------------------------------
const html = read('public/index.html');
const main = read('electron/main.js');
const texts = new Set();
// &amp; goes last, so that &amp;lt; becomes &lt; and not <.
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const STRING = String.raw`'((?:[^'\\\n]|\\.)*)'`;
const unquote = (s) => s.replace(/\\(.)/g, '$1');
for (const source of [html, main]) {
  for (const m of source.matchAll(new RegExp(String.raw`\bt\(\s*${STRING}`, 'g'))) texts.add(unquote(m[1]));
}
for (const m of html.matchAll(/\bt\(\s*"([^"\\\n]*)"/g)) texts.add(m[1]);
for (const m of html.matchAll(new RegExp(String.raw`\btn\(\s*${STRING}\s*,\s*${STRING}`, 'g'))) texts.add(unquote(m[2]));

const whatsNew = require('../public/whats-new');
whatsNew.changes.forEach((text) => texts.add(text));

const serverList = /const SERVER_MESSAGES = \[([\s\S]*?)\]\.map/.exec(html)[1];
for (const m of serverList.matchAll(new RegExp(STRING, 'g'))) texts.add(unquote(m[1]));

for (const [tag] of html.matchAll(/<[a-z][^>]*\bdata-i18n[^>]*>/g)) {
  const at = html.indexOf(tag);
  const attr = (name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) || [])[1];
  if (/\sdata-i18n[\s>]/.test(tag)) {
    // Every use counts: the same tag can appear with different text.
    for (let i = at; i !== -1; i = html.indexOf(tag, i + 1)) {
      const body = html.slice(i + tag.length);
      texts.add(decode(body.slice(0, body.indexOf('<'))).trim().replace(/\s+/g, ' '));
    }
  }
  if (attr('data-i18n-marked')) texts.add(decode(attr('data-i18n-marked')));
  for (const name of (attr('data-i18n-attrs') || '').split(' ').filter(Boolean)) texts.add(decode(attr(name)));
}

// The labels Electron gives its standard menus on macOS, Windows and Linux.
const MENU_TEXTS = [
  'About {app}', 'Services', 'Hide {app}', 'Hide Others', 'Show All', 'Quit {app}', 'Quit',
  'File', 'Close Window', 'Exit', 'Edit', 'Undo', 'Redo', 'Cut', 'Copy', 'Paste',
  'Paste and Match Style', 'Delete', 'Select All', 'Speech', 'Start Speaking', 'Stop Speaking',
  'Substitutions', 'Show Substitutions', 'Smart Quotes', 'Smart Dashes', 'Text Replacement',
  'View', 'Reload', 'Force Reload', 'Toggle Developer Tools', 'Actual Size', 'Zoom In', 'Zoom Out',
  'Toggle Full Screen', 'Window', 'Minimize', 'Zoom', 'Close', 'Bring All to Front',
];
MENU_TEXTS.forEach((text) => texts.add(text));

check('found the interface text', texts.size > 150, `${texts.size} pieces`);

// -- Check each language -------------------------------------------------------
const placeholders = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join(' ');
const files = fs.readdirSync(path.join(root, 'public/i18n')).map((f) => path.basename(f, '.json')).sort();
check('every language in the picker has a file',
  files.join() === Object.keys(LANGUAGES).filter((c) => c !== 'en').sort().join(), files.join(', '));

check('every machine translated language is in the picker',
  MACHINE_TRANSLATED.every((code) => files.includes(code)), MACHINE_TRANSLATED.join(', '));

for (const code of files) {
  const dict = JSON.parse(read(`public/i18n/${code}.json`));
  const stale = Object.keys(dict).filter((text) => !texts.has(text));
  check(`${code}: no lines for text that is gone`, stale.length === 0, stale.join(' | '));
  const wrong = Object.entries(dict).filter(([text, value]) =>
    Object.values(typeof value === 'string' ? { value } : value).some((v) =>
      !v || placeholders(v) !== placeholders(text) || v.split('*').length !== text.split('*').length));
  check(`${code}: placeholders and highlights kept`, wrong.length === 0, wrong.map(([text]) => text).join(' | '));
  const missing = [...texts].filter((text) => !Object.hasOwn(dict, text));
  if (missing.length) {
    console.log(`NOTE  ${code}: ${missing.length} not translated yet, shown in English:`);
    for (const text of missing) console.log(`        ${JSON.stringify(text)}`);
  }
}

// -- What's new ----------------------------------------------------------------
// Between releases the notes may already be for the next version. When a
// release is cut, CHANGELOG.md has nothing left under Unreleased, and then the
// notes must be for that release.
const { version } = require('../package.json');
const unreleased = (/^## \[Unreleased\]([\s\S]*?)(?=^## \[|$(?![\s\S]))/m.exec(read('CHANGELOG.md')) || ['', ''])[1].trim();
check("the what's new notes are for this release", unreleased !== '' || whatsNew.version === version,
  `public/whats-new.js is for ${whatsNew.version}, package.json is ${version}`);
check("the what's new notes are short", whatsNew.changes.length >= 1 && whatsNew.changes.length <= 4,
  `${whatsNew.changes.length} changes`);

// -- The lookup itself ---------------------------------------------------------
check('picks the closest language',
  pickLanguage(['zh-Hans-CN', 'en']) === 'zh-CN' && pickLanguage(['zh']) === 'zh-CN'
  && pickLanguage(['fr-CA', 'en-GB', 'zh-CN']) === 'fr' && pickLanguage(['pt-PT']) === 'pt-BR'
  && pickLanguage(['en-GB', 'fr']) === 'en' && pickLanguage([null, 'xx']) === 'en'
  && pickLanguage(['zh-TW', 'en-US']) === 'en' && pickLanguage(['zh-Hant-HK']) === 'en');
check('falls back to English', translate('zh-CN', {}, 'Hi {name}', { name: 'A' }) === 'Hi A'
  && translateCount('zh-CN', {}, '{n} file', '{n} files', 1) === '1 file'
  && translateCount('zh-CN', {}, '{n} file', '{n} files', 3) === '3 files');
check('uses the language\'s own plural forms', [1, 3, 5].map((n) =>
  translateCount('pl', { '{n} files': { one: '{n} plik', few: '{n} pliki', many: '{n} plików' } },
    '{n} file', '{n} files', n)).join() === '1 plik,3 pliki,5 plików');

console.log(`\n${failed ? `${failed} failed` : 'Translations OK'}`);
process.exit(failed ? 1 : 0);

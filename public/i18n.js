// Languages, shared by the page and the desktop app's main process.
//
// Loaded with a plain <script> tag in public/index.html (as the global
// LocalPixI18n) and with require() from electron/main.js.
//
// The English text in the code is the key: t('Clear all') looks up
// "Clear all" in i18n/<language>.json and shows the English if it isn't
// there, so a missing translation never leaves a gap in the interface.
//
// To add a language: copy i18n/es.json to i18n/<code>.json, translate the
// right-hand side of each line, add the code to LANGUAGES, run `npm test`.
// Add it to MACHINE_TRANSLATED too unless a native speaker has checked it.
//
// In the text:
//   {name}   is filled in by the app. Keep it, in whatever order reads best.
//   *word*   is highlighted (only in the drop zone headline).
//   A line whose value is an object has one entry per plural form that
//   Intl.PluralRules gives the language, e.g. { "one": …, "few": …, "other": … }.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LocalPixI18n = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // code → the language's own name, as shown in the picker. English needs no
  // file: it is the text in the code.
  const LANGUAGES = {
    en: 'English',
    de: 'Deutsch',
    es: 'Español',
    fr: 'Français',
    'pt-BR': 'Português (Brasil)',
    ja: '日本語',
    'zh-CN': '简体中文',
  };

  // Languages no native speaker has checked yet. The page says so in the
  // footer, with a link for reporting mistakes. Once someone has checked a
  // language, take it off this list.
  const MACHINE_TRANSLATED = ['de', 'es', 'fr', 'pt-BR', 'ja', 'zh-CN'];

  // Best match for a list of preferred language tags, most wanted first:
  // 'zh-Hans-CN' and 'zh' find 'zh-CN'. Traditional Chinese tags are left
  // alone, so those readers get their next choice instead of Simplified.
  function pickLanguage(preferred) {
    const codes = Object.keys(LANGUAGES);
    for (const tag of preferred || []) {
      if (typeof tag !== 'string') continue;
      const exact = codes.find((c) => c.toLowerCase() === tag.toLowerCase());
      if (exact) return exact;
      if (/^zh\b.*\b(hant|tw|hk|mo)\b/i.test(tag)) continue;
      const base = tag.toLowerCase().split('-')[0];
      const near = codes.find((c) => c.toLowerCase().split('-')[0] === base);
      if (near) return near;
    }
    return 'en';
  }

  function fill(text, params) {
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (whole, name) =>
      (name in params ? String(params[name]) : whole));
  }

  // One piece of text in the given language. `dict` is that language's JSON.
  function translate(lang, dict, text, params) {
    let found = dict && Object.hasOwn(dict, text) ? dict[text] : null;
    if (found && typeof found === 'object') {
      found = found[new Intl.PluralRules(lang).select(params.n)] || found.other;
    }
    return fill(found || text, params);
  }

  // Same, for text that counts something. English needs both of its forms
  // here; the plural one is the key, and `n` is always available as {n}.
  function translateCount(lang, dict, one, many, n, params) {
    const all = { n, ...params };
    if (dict && Object.hasOwn(dict, many)) return translate(lang, dict, many, all);
    return fill(n === 1 ? one : many, all);
  }

  return { LANGUAGES, MACHINE_TRANSLATED, pickLanguage, translate, translateCount };
});

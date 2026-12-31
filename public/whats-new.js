// What the app says after an update, in the banner at the top of the window
// and behind "What's new" in the footer. It ships with the app, so showing it
// needs no network.
//
// For each release: set `version` to the version being released and list the
// two to four changes people will notice, one short sentence each. Add the
// translations to the files in i18n/. `npm test` fails if this is forgotten.
//
// A version that isn't listed here (a small fix, say) shows no banner of its
// own. Someone who skipped the version below still sees these notes.

(function (root, notes) {
  if (typeof module === 'object' && module.exports) module.exports = notes;
  else root.LocalPixWhatsNew = notes;
})(typeof self !== 'undefined' ? self : this, {
  version: '1.6.0',
  changes: [
    'Password-protected PDFs now show a clear message instead of converting to a blank page.',
    'PDF pages are now drawn by PDFium, the same engine Chrome uses.',
    'The help wiki is now linked at the bottom of the window.',
  ],
});

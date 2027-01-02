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
    'AI apps such as Claude, ChatGPT and LM Studio can convert images with LocalPix, if you turn it on. See “Connect AI apps” at the bottom of the window.',
    'If a file name is already taken, the new file gets a short number, as in “beach (2).webp”.',
    'Scrollbars are now dark in the dark theme.',
  ],
});

// Bridges a small, deliberately narrow IPC surface into the renderer via
// contextBridge. The renderer detects we're inside the desktop app by
// checking `window.localpix` — if it exists, native folder picking is
// available; otherwise (web mode) the "Change…" button stays hidden.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('localpix', {
  // True only in the copy installed from the Microsoft Store.
  isStoreApp:         process.windowsStore === true,
  getOutputFolder:    () => ipcRenderer.invoke('localpix:get-output-folder'),
  selectOutputFolder: () => ipcRenderer.invoke('localpix:select-output-folder'),
  openOutputFolder:   () => ipcRenderer.invoke('localpix:open-output-folder'),
  // Presets persist in userData/config.json alongside outputDir, so they
  // survive app reinstalls (localStorage lives in the browser profile dir
  // and is the web-mode fallback).
  getPresets:         () => ipcRenderer.invoke('localpix:get-presets'),
  setPresets:         (presets) => ipcRenderer.invoke('localpix:set-presets', presets),
  // Interface language, read once per page load. The choice is saved in
  // config.json because the native menus need it too.
  language:           ipcRenderer.sendSync('localpix:get-language'),
  setLanguage:        (code) => ipcRenderer.invoke('localpix:set-language', code),
  // Theme and similar choices, read once per page load. The page can't keep
  // them in localStorage: that belongs to one address, and the server gets a
  // new port every launch.
  settings:           ipcRenderer.sendSync('localpix:get-settings'),
  saveSetting:        (name, value) => ipcRenderer.invoke('localpix:save-setting', name, value),
  // The "Connect AI apps" window. Each of the first four answers with the
  // connection's current state.
  ai: {
    status:        () => ipcRenderer.invoke('localpix:ai-status'),
    enable:        (on) => ipcRenderer.invoke('localpix:ai-enable', on),
    addFolder:     () => ipcRenderer.invoke('localpix:ai-add-folder'),
    removeFolder:  (folder) => ipcRenderer.invoke('localpix:ai-remove-folder', folder),
    openInClaude:  () => ipcRenderer.invoke('localpix:ai-open-claude'),
    showExtension: () => ipcRenderer.invoke('localpix:ai-show-extension'),
  },
  // Subscribe to changes pushed by the main process (e.g. after the user
  // changes the folder via the menu rather than the in-window button).
  onOutputFolderChanged: (handler) => {
    const listener = (_event, value) => handler(value);
    ipcRenderer.on('localpix:output-folder-changed', listener);
    return () => ipcRenderer.removeListener('localpix:output-folder-changed', listener);
  },
});

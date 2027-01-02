const { app, BrowserWindow, Menu, shell, dialog, ipcMain, nativeTheme, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const i18n = require('../public/i18n');
const aiSetup = require('./ai-setup');

// Mark ourselves to the embedded server so /api/config can tell the frontend
// it's running inside the desktop app (controls whether the "Change…" button
// appears next to the output folder).
process.env.LOCALPIX_ELECTRON = '1';

// Persisted settings live in the OS-standard userData folder:
//   macOS:   ~/Library/Application Support/LocalPix/config.json
//   Windows: %APPDATA%/LocalPix/config.json
// (Electron derives the folder name from package.json's productName.)
const configPath = path.join(app.getPath('userData'), 'config.json');

// One-time migration from the previous app name. The 'appData' base is the
// parent of userData, so we can construct the old LocalConvert path directly.
// We *copy* (not move) so users who downgrade still have their old config,
// and we only copy when the new path is empty — preserving any new edits.
(function migrateLegacyConfig() {
  if (fs.existsSync(configPath)) return;
  const legacyPath = path.join(app.getPath('appData'), 'LocalConvert', 'config.json');
  if (!fs.existsSync(legacyPath)) return;
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.copyFileSync(legacyPath, configPath);
  } catch (e) {
    // Non-fatal — user will just see the default folder on first launch.
  }
})();

function readConfig() {
  try {
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch (e) {
    // Corrupt config — ignore and use defaults; we'll overwrite on next save.
  }
  return {};
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmp = configPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, configPath); // atomic on the same filesystem
}

// The page shows what's new when the version saved here is older than the
// running one. On a first install, save the running one so that it doesn't.
// Versions up to 1.5.0 saved nothing, and wrote config.json only if a setting
// was changed, so look for the file Electron itself leaves in the folder.
(function noteFirstInstall() {
  if (fs.existsSync(configPath)) return;
  if (fs.existsSync(path.join(app.getPath('userData'), 'Local State'))) return;
  try {
    writeConfig({ settings: { 'last-version': app.getVersion() } });
  } catch (e) {
    // Non-fatal — the notes show once on a new install.
  }
})();

// Interface language: the one picked in the window if there is one, otherwise
// the first of the system's preferred languages that has a translation. The
// window asks for it through the preload script, so both always agree.
let language = 'en';
let dictionary = {};

function useLanguage(code) {
  language = i18n.pickLanguage([code]);
  try {
    dictionary = language === 'en' ? {}
      : JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', `${language}.json`), 'utf8'));
  } catch (e) {
    dictionary = {}; // falls back to English text
  }
}

const t = (text, params) => i18n.translate(language, dictionary, text, params);

// Default output folder if the user has never picked one. Goes into the
// system Documents folder under a subfolder named after the app — Documents
// is the more natural home for image outputs the user expects to keep, vs.
// Downloads which most people treat as a transient inbox.
const defaultOutputDir = path.join(app.getPath('documents'), 'LocalPix');

// Pick the initial output folder: persisted choice if it still exists and is
// writable; otherwise fall back to the default. We don't error on a missing
// persisted folder (drive ejected, user deleted it, etc.) — we silently fall
// back so the app still launches.
function resolveInitialOutputDir() {
  const cfg = readConfig();
  if (cfg.outputDir) {
    try {
      // Windows refuses to create a drive's root ("E:\"), even when it exists.
      if (!fs.existsSync(cfg.outputDir)) fs.mkdirSync(cfg.outputDir, { recursive: true });
      fs.accessSync(cfg.outputDir, fs.constants.W_OK);
      return cfg.outputDir;
    } catch (e) {
      // Persisted folder is unusable — fall through to default.
    }
  }
  return defaultOutputDir;
}

// The server reads this env var at startup, so we must set it BEFORE
// requiring server.js. setOutputDir() (exposed below via IPC) handles
// runtime changes after this.
process.env.LOCALPIX_OUTPUT_DIR = resolveInitialOutputDir();

const { startServer, getOutputDir, setOutputDir } = require('../server');

let mainWindow = null;
let serverInfo = null;

// Electron labels its standard menus (File, Edit, …) in English only, so
// rebuild them with translated labels. Everything else about each item still
// comes from its role.
function translatedRoleMenu(role) {
  const translateItem = (item) => {
    if (item.type === 'separator') return { type: 'separator' };
    const label = item.label.replace(app.name, '{app}');
    return {
      role: item.role,
      label: t(label, { app: app.name }),
      ...(item.submenu && { submenu: item.submenu.items.map(translateItem) }),
    };
  };
  return translateItem(Menu.buildFromTemplate([{ role }]).items[0]);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [translatedRoleMenu('appMenu')] : []),
    translatedRoleMenu('fileMenu'),
    translatedRoleMenu('editMenu'),
    {
      label: t('Output'),
      submenu: [
        {
          label: t('Open Output Folder'),
          accelerator: 'CmdOrCtrl+O',
          // Read getOutputDir() at click-time so this always opens the
          // currently-active folder, not whatever was set at app launch.
          click: () => shell.openPath(getOutputDir()),
        },
        {
          label: t('Change Output Folder…'),
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => pickOutputFolder(),
        },
      ],
    },
    translatedRoleMenu('viewMenu'),
    translatedRoleMenu('windowMenu'),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Show the native folder picker, persist the choice, update the server.
// Returns the chosen path on success or null if the user cancelled / picked
// an unwritable location.
async function pickOutputFolder() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t('Choose output folder'),
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: getOutputDir(),
  });
  if (result.canceled || !result.filePaths.length) return null;

  const chosen = result.filePaths[0];
  try {
    setOutputDir(chosen); // server validates writability and creates if needed
  } catch (e) {
    dialog.showErrorBox(
      t('Cannot use that folder'),
      `${t('LocalPix could not write to:')}\n${chosen}\n\n${e.message}`
    );
    return null;
  }

  writeConfig({ ...readConfig(), outputDir: chosen });

  // Tell the renderer so it can update the displayed path live.
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('localpix:output-folder-changed', chosen);
  }

  return chosen;
}

// IPC handlers exposed via the preload script's contextBridge. Channel names
// are prefixed with 'localpix:' so they don't collide with channels from
// other Electron apps if anything ever inspects them globally.
ipcMain.handle('localpix:get-output-folder',    () => getOutputDir());
ipcMain.handle('localpix:select-output-folder', () => pickOutputFolder());
ipcMain.handle('localpix:open-output-folder',   () => shell.openPath(getOutputDir()));

// Synchronous on purpose: the page needs it before it draws any text.
ipcMain.on('localpix:get-language', (event) => { event.returnValue = language; });
ipcMain.handle('localpix:set-language', (_event, code) => {
  if (!Object.hasOwn(i18n.LANGUAGES, code)) throw new Error('Unknown language.');
  useLanguage(code);
  writeConfig({ ...readConfig(), language });
  buildMenu();
});

// Small choices the page remembers between launches, stored in config.json as
// { settings: { name: text } }. Synchronous so the saved theme applies before
// the window first draws. Saving null forgets a setting.
const SETTING_NAMES = ['theme', 'filename-template', 'max-file-size-idx', 'last-version', 'has-converted', 'star-asked'];
ipcMain.on('localpix:get-settings', (event) => { event.returnValue = readConfig().settings || {}; });
ipcMain.handle('localpix:save-setting', (_event, name, value) => {
  if (!SETTING_NAMES.includes(name)) throw new Error('Unknown setting.');
  if (value !== null && (typeof value !== 'string' || value.length > 1000)) {
    throw new Error('Setting must be a short text.');
  }
  const cfg = readConfig();
  const settings = { ...cfg.settings, [name]: value };
  if (value === null) delete settings[name];
  writeConfig({ ...cfg, settings });
});

// Settings presets — stored in config.json next to outputDir. The renderer
// owns the shape ({ name: { target, opts, transforms } }); main just
// persists it. Guard the size so a runaway renderer can't bloat the file.
ipcMain.handle('localpix:get-presets', () => readConfig().presets || {});
ipcMain.handle('localpix:set-presets', (_event, presets) => {
  if (!presets || typeof presets !== 'object' || Array.isArray(presets)) {
    throw new Error('Presets must be an object.');
  }
  if (JSON.stringify(presets).length > 512 * 1024) {
    throw new Error('Presets payload too large.');
  }
  writeConfig({ ...readConfig(), presets });
  return true;
});

// -- AI app connection ---------------------------------------------------------
// The "Connect AI apps" window. The connection itself is a separate program
// (electron/mcp.js) that AI apps start; it reads what is saved here from
// config.json on every request.

function aiStatus() {
  const { enabled, folders } = readConfig().aiConnection || {};
  const launch = aiSetup.launchCommand(configPath);
  return {
    enabled: enabled === true,
    folders: Array.isArray(folders) ? folders : [],
    outputDir: getOutputDir(),
    needsMove: aiSetup.needsMove(),
    // The Claude app for Windows doesn't register for its own extension files,
    // so opening one there only asks which app to use.
    opensClaude: process.platform !== 'win32',
    launch,
    json: aiSetup.settingsJson(launch),
  };
}

function saveAiConnection(changes) {
  const cfg = readConfig();
  // The connection can't ask Electron where Documents is, so write it down.
  writeConfig({ ...cfg, aiConnection: { ...cfg.aiConnection, ...changes, defaultOutputDir } });
  return aiStatus();
}

ipcMain.handle('localpix:ai-status', () => aiStatus());
ipcMain.handle('localpix:ai-enable', (_event, enabled) => saveAiConnection({ enabled: enabled === true }));
// Folders are only ever added through the system's own folder picker.
ipcMain.handle('localpix:ai-add-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t('Choose a folder AI apps may use'),
    properties: ['openDirectory', 'createDirectory', 'multiSelections'],
  });
  if (result.canceled) return aiStatus();
  return saveAiConnection({ folders: [...new Set([...aiStatus().folders, ...result.filePaths])] });
});
ipcMain.handle('localpix:ai-remove-folder', (_event, folder) =>
  saveAiConnection({ folders: aiStatus().folders.filter((f) => f !== folder) }));

// Make the extension file for Claude Desktop. Opening it starts the
// installation there, and the answer says whether an app took it. To be picked
// by hand it goes into Downloads, which is easy to find in Claude's file window.
function writeClaudeExtension(folder) {
  const file = path.join(app.getPath(folder), 'LocalPix.mcpb');
  fs.writeFileSync(file, aiSetup.claudeExtension(aiSetup.launchCommand(configPath), app.getVersion()));
  return file;
}
ipcMain.handle('localpix:ai-open-claude', async () => {
  return (await shell.openPath(writeClaudeExtension('userData'))) === '';
});
ipcMain.handle('localpix:ai-show-extension', () => {
  shell.showItemInFolder(writeClaudeExtension('downloads'));
});

// macOS Dock icon — swap between light and dark variants when the system
// appearance changes. This only affects the live Dock icon; the Finder /
// Applications-folder icon is static (driven by Contents/Resources/icon.icns
// and not reachable from runtime code without an Asset Catalog build).
//
// We lazy-load the NativeImages on first use; loading is cheap and doing it
// upfront before app.whenReady would error.
const DOCK_ICON_LIGHT_PATH = path.join(__dirname, '..', 'build', 'icon.icns');
const DOCK_ICON_DARK_PATH = path.join(__dirname, '..', 'build', 'icon-dark.icns');
let _dockIconLight = null;
let _dockIconDark = null;

function applyDockIcon() {
  if (process.platform !== 'darwin' || !app.dock) return;
  if (!_dockIconLight) _dockIconLight = nativeImage.createFromPath(DOCK_ICON_LIGHT_PATH);
  if (!_dockIconDark)  _dockIconDark  = nativeImage.createFromPath(DOCK_ICON_DARK_PATH);
  const icon = nativeTheme.shouldUseDarkColors ? _dockIconDark : _dockIconLight;
  if (icon && !icon.isEmpty()) app.dock.setIcon(icon);
}

nativeTheme.on('updated', applyDockIcon);

// How often the window has been opened, so the page can wait a while before
// asking for a GitHub star. Kept in config.json and never sent anywhere.
function countOpen() {
  try {
    const cfg = readConfig();
    const opens = (Number(cfg.settings?.['open-count']) || 0) + 1;
    writeConfig({ ...cfg, settings: { ...cfg.settings, 'open-count': String(opens) } });
  } catch (e) {
    // Not worth stopping the app for.
  }
}

function createWindow() {
  countOpen();
  mainWindow = new BrowserWindow({
    width: 960,
    height: 800,
    minWidth: 600,
    minHeight: 500,
    title: 'LocalPix',
    backgroundColor: '#f5f5f7',
    webPreferences: {
      // The UI is fully local and trusted, but we still keep Node out of the
      // renderer and bridge only the IPC functions we want via preload.
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${serverInfo.port}`);

  // External links — e.g. the release page from the footer's "Check for
  // updates" — open in the system browser, never inside the app shell. Any
  // navigation away from the embedded server is likewise blocked/redirected.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== `http://127.0.0.1:${serverInfo.port}`) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  // On Windows and Linux, Chromium downloads a spellcheck dictionary from
  // Google at launch. LocalPix makes no network calls on its own, so leave it
  // no language to fetch. Turning the spellchecker off is not enough: the
  // download happens anyway.
  session.defaultSession.setSpellCheckerLanguages([]);

  useLanguage(i18n.pickLanguage([readConfig().language, ...app.getPreferredSystemLanguages()]));

  try {
    serverInfo = await startServer(0); // 0 = OS-assigned free port
  } catch (err) {
    dialog.showErrorBox(
      t('LocalPix failed to start'),
      `${t('Could not start the local conversion server.')}\n\n${err.message}`
    );
    app.quit();
    return;
  }

  buildMenu();
  createWindow();
  applyDockIcon();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

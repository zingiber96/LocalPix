// The program an AI app starts to use LocalPix. See lib/mcp.js for what it
// does and what it allows.
//
// It runs from the installed app, without a window: the AI app starts
// LocalPix's own program with ELECTRON_RUN_AS_NODE=1, which makes it behave
// like plain Node, and gives it this file. Electron's own modules don't exist
// here. electron/ai-setup.js works out the exact command.

const os = require('os');
const path = require('path');

// stdout belongs to the conversation with the AI app. Anything else printed
// there would break it.
console.log = console.info = console.debug = console.warn = console.error;

// The same config.json the app uses (electron/main.js). Electron would say
// where it is, but isn't there to ask.
function defaultConfigPath() {
  const base = {
    darwin: () => path.join(os.homedir(), 'Library', 'Application Support'),
    win32: () => process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  }[process.platform] || (() => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
  return path.join(base(), 'LocalPix', 'config.json');
}

if (require.main === module) {
  const { serveStdio } = require('@modelcontextprotocol/server/stdio');
  const { createServer } = require('../lib/mcp');
  const { version } = require('../package.json');
  const configPath = process.env.LOCALPIX_CONFIG || defaultConfigPath();
  serveStdio(() => createServer({ configPath, version }), {
    onerror: (err) => console.error('LocalPix connection:', err.message),
  });
}

module.exports = { defaultConfigPath };

// What an AI app needs to start the LocalPix connection (electron/mcp.js):
// the command for this install, and an extension file for Claude Desktop.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { defaultConfigPath } = require('./mcp');

const SCRIPT = path.join(__dirname, 'mcp.js');

// macOS runs an app that was opened straight from a download out of a
// temporary, read-only place, and a disk image goes away when it's ejected.
// An address there would stop working, so the app has to be moved first.
function needsMove(execPath = process.execPath) {
  if (process.platform !== 'darwin') return false;
  if (execPath.includes('/AppTranslocation/')) return true;
  if (!execPath.startsWith('/Volumes/')) return false;
  try {
    fs.accessSync(path.dirname(execPath), fs.constants.W_OK);
    return false; // installed on a second drive
  } catch (e) {
    return true;
  }
}

// { command, args, env } to start the connection from this install.
function launchCommand(configPath) {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  // The connection finds the usual settings file by itself. This is for a
  // copy run from source, whose settings live elsewhere.
  if (path.relative(configPath, defaultConfigPath()) !== '') env.LOCALPIX_CONFIG = configPath;
  if (process.windowsStore) {
    // A Store app's folder changes with every update. Windows keeps this
    // shortcut pointing at the current one, and the script is found from there.
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return {
      command: path.join(local, 'Microsoft', 'WindowsApps', 'localpix.exe'),
      args: ['-e', "require(require('path').join(process.execPath,'../resources/app.asar/electron/mcp.js')).start()"],
      env,
    };
  }
  return { command: process.execPath, args: [SCRIPT], env };
}

// The mcpServers format that LM Studio, Claude Desktop, Cursor and many other
// apps read.
const settingsJson = (launch) => JSON.stringify({ mcpServers: { localpix: launch } }, null, 2);

// -- Claude Desktop extension ---------------------------------------------------
// A .mcpb file is a zip with a manifest, which Claude Desktop installs when it
// is opened. The one made here holds nothing but a small script that starts
// this LocalPix, so it is made on the spot with the right address in it.

function starterScript(launch) {
  return `// Starts the LocalPix app's connection and passes messages through.
const { spawn } = require('child_process');
const { command, args, env } = ${JSON.stringify(launch, null, 2)};

const child = spawn(command, args, {
  env: { ...process.env, ...env },
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});
child.on('error', (err) => {
  console.error(\`Could not start LocalPix at \${command}: \${err.message}\`);
  console.error('If LocalPix was moved, open it and choose "Connect AI apps" to add it again.');
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));
child.stdin.on('error', () => {}); // LocalPix has already stopped
process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
`;
}

function claudeExtension(launch, version) {
  const manifest = {
    manifest_version: '0.3',
    name: 'localpix',
    display_name: 'LocalPix',
    version,
    description: 'Convert, resize and compress images on this computer with the LocalPix app.',
    author: { name: 'James Folsom', url: 'https://localpix.org' },
    homepage: 'https://localpix.org',
    documentation: 'https://localpix.org/wiki/',
    license: 'MIT',
    icon: 'icon.png',
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: {} },
    },
    tools: [
      { name: 'convert_images', description: 'Convert, resize or compress images' },
      { name: 'image_info', description: 'Look up the format, size and dimensions of images' },
    ],
    compatibility: { platforms: [process.platform] },
  };
  return zip([
    ['manifest.json', JSON.stringify(manifest, null, 2)],
    ['server/index.js', starterScript(launch)],
    ['icon.png', fs.readFileSync(path.join(__dirname, '..', 'assets', 'ai-extension-icon.png'))],
  ]);
}

// The smallest zip that works: files stored as they are, one after another,
// then a list of where each one starts.
function zip(files) {
  const parts = [];
  const list = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content);
    const nameBytes = Buffer.from(name);
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0);                  // version needed to unzip
    facts.writeUInt16LE(0x0800, 2);              // names are UTF-8
    facts.writeUInt16LE(0x21, 8);                // date: 1 January 1980
    facts.writeUInt32LE(zlib.crc32(data), 10);
    facts.writeUInt32LE(data.length, 14);        // size in the zip
    facts.writeUInt32LE(data.length, 18);        // size unzipped
    facts.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), facts, nameBytes, data]);
    const where = Buffer.alloc(14);
    where.writeUInt32LE(offset, 10);
    list.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), facts, where, nameBytes);
    parts.push(local);
    offset += local.length;
  }
  const index = Buffer.concat(list);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(index.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, index, Buffer.from('PK\x05\x06'), end]);
}

module.exports = { needsMove, launchCommand, settingsJson, claudeExtension };

// The Whatsgate service on this PC: a per-user scheduled task that runs the bridge with Node.js.
// The desktop app installs, updates, starts and stops it with the same install.ps1 that Lite uses.
const { app, net } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const supported = process.platform === 'win32';
const dataDir = path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'), 'Whatsgate');
const bundledDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(__dirname, '..'));
const port = Number(process.env.WHATSGATE_PORT) || 48731;
const localUrl = `http://127.0.0.1:${port}`;

const readVersion = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version; } catch { return undefined; } };
const installed = () => supported && fs.existsSync(path.join(dataDir, 'src', 'server.mjs'));
const installedVersion = () => (installed() ? readVersion(dataDir) : undefined);
const bundledVersion = () => readVersion(bundledDir());

function ownerKey() {
  try { return fs.readFileSync(path.join(dataDir, 'state', 'owner-key'), 'utf8').trim(); } catch { return undefined; }
}

async function health(base = localUrl, timeout = 2500) {
  try {
    const response = await net.fetch(`${base}/health`, { signal: AbortSignal.timeout(timeout), cache: 'no-store' });
    return response.ok ? await response.json() : undefined;
  } catch { return undefined; }
}

function powershell(args, onLine) {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args], { windowsHide: true });
    let output = '';
    const take = (chunk) => {
      const text = chunk.toString();
      output += text;
      if (onLine) text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach(onLine);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (error) => resolve({ code: -1, output: error.message }));
    child.on('close', (code) => resolve({ code, output }));
  });
}
const task = (command) => powershell(['-Command', command]);

async function waitForHealth(seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await health()) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

module.exports = {
  supported, dataDir, localUrl, port, installed, installedVersion, bundledVersion, ownerKey, health,
  logFile: () => path.join(dataDir, 'state', 'service.log'),

  // Installs or updates the service from the files that ship with this app.
  async install(onLine) {
    const script = path.join(bundledDir(), 'install.ps1');
    const result = await powershell(['-File', script, '-NoShortcuts', '-NoLaunch'], onLine);
    if (result.code !== 0) throw new Error(result.output.split(/\r?\n/).filter(Boolean).slice(-3).join(' ') || 'The installer failed.');
    if (!(await waitForHealth(30))) throw new Error('The service was installed but did not answer. Open the service log in Settings.');
  },

  async start() {
    await task("Enable-ScheduledTask -TaskName 'Whatsgate' | Out-Null; Start-ScheduledTask -TaskName 'Whatsgate'");
    return waitForHealth(25);
  },

  // The task restarts the service every few minutes, so stopping also pauses the task until the next start.
  async stop() {
    await task("Disable-ScheduledTask -TaskName 'Whatsgate' | Out-Null; Stop-ScheduledTask -TaskName 'Whatsgate'");
  },

  async restart() {
    await this.stop();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    return this.start();
  },

  // Removes the service, its startup task and the AI registrations it made. keepData keeps accounts and sessions.
  uninstall(keepData) {
    const script = path.join(dataDir, 'uninstall.ps1');
    if (!fs.existsSync(script)) return Promise.resolve({ code: 0 });
    return powershell(['-File', script, ...(keepData ? ['-KeepData'] : [])]);
  },
};

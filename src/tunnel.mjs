import { spawn, execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { events } from './approvals.mjs';
import { getSecret, hasPassword, setSecret } from './auth.mjs';
import { fail, log, port, state } from './common.mjs';
import { config, save } from './config.mjs';

// Puts a PC install on the internet so AI apps elsewhere can reach it.
//   quick:      Cloudflare quick tunnel. No account, instant, new address on every start.
//   ngrok:      free ngrok account. One permanent free domain.
//   cloudflare: Cloudflare Tunnel with your own domain. Permanent.
export const providers = {
  quick: { label: 'Temporary link (Cloudflare, no account)', permanent: false, binary: 'cloudflared' },
  ngrok: { label: 'Permanent link with ngrok (free account)', permanent: true, binary: 'ngrok' },
  cloudflare: { label: 'Permanent link with your own domain (Cloudflare Tunnel)', permanent: true, binary: 'cloudflared' },
};
const run = promisify(execFile);
const bin = join(state, 'bin');
const exe = (name) => join(bin, process.platform === 'win32' ? `${name}.exe` : name);
const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux';
const downloads = {
  cloudflared: `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-${os}-${arch}${os === 'windows' ? '.exe' : os === 'darwin' ? '.tgz' : ''}`,
  ngrok: `https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-${os}-${arch}.${os === 'windows' ? 'zip' : 'tgz'}`,
};

export const status = { provider: 'none', state: 'off', url: undefined, error: undefined, since: undefined };
let child;
let wanted = false;
let restarts = 0;
let restartTimer;

function update(next) {
  Object.assign(status, next, { since: Date.now() });
  events.emit('change', { type: 'tunnel', state: status.state });
}

async function onPath(name) {
  try {
    await run(process.platform === 'win32' ? 'where' : 'which', [name], { windowsHide: true, timeout: 5000 });
    return name;
  } catch { return undefined; }
}
export async function binaryFor(name) {
  if (existsSync(exe(name))) return exe(name);
  return onPath(name);
}

// Downloads the official binary into Whatsgate's own folder. Nothing is installed system-wide.
export async function install(name) {
  if (!downloads[name]) throw fail(400, 'Unknown tool.');
  mkdirSync(bin, { recursive: true });
  const url = downloads[name];
  log(`downloading ${name} from ${url}`);
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw fail(502, `Could not download ${name} (${response.status}).`);
  const data = Buffer.from(await response.arrayBuffer());
  if (url.endsWith('.zip') || url.endsWith('.tgz')) {
    const archive = join(bin, `${name}-download${url.endsWith('.zip') ? '.zip' : '.tgz'}`);
    writeFileSync(archive, data);
    // Windows 10 and later include tar, which also reads zip files.
    await run('tar', ['-xf', archive, '-C', bin], { windowsHide: true, timeout: 60_000 });
    await rm(archive, { force: true });
  } else {
    writeFileSync(exe(name), data);
  }
  if (process.platform !== 'win32') chmodSync(exe(name), 0o755);
  if (!existsSync(exe(name))) throw fail(500, `${name} could not be installed.`);
  return exe(name);
}

export async function tools() {
  return { cloudflared: Boolean(await binaryFor('cloudflared')), ngrok: Boolean(await binaryFor('ngrok')) };
}

async function launch() {
  const provider = config.tunnel.provider;
  const spec = providers[provider];
  if (!spec) return;
  const path = await binaryFor(spec.binary) ?? await install(spec.binary);
  const origin = `http://127.0.0.1:${port}`;
  let args;
  const env = { ...process.env };
  if (provider === 'quick') {
    args = ['tunnel', '--no-autoupdate', '--url', origin];
  } else if (provider === 'cloudflare') {
    const token = getSecret('cloudflareToken');
    if (!token) throw fail(400, 'Paste your Cloudflare tunnel token first.');
    args = ['tunnel', '--no-autoupdate', 'run', '--token', token];
  } else {
    const token = getSecret('ngrokToken');
    if (!token) throw fail(400, 'Paste your ngrok authtoken first.');
    env.NGROK_AUTHTOKEN = token;
    args = ['http', String(port), '--log', 'stdout', '--log-format', 'logfmt'];
    if (config.tunnel.hostname) args.push('--url', `https://${config.tunnel.hostname}`);
  }
  update({ provider, state: 'starting', url: provider === 'cloudflare' && config.tunnel.hostname ? `https://${config.tunnel.hostname}` : undefined, error: undefined });
  child = spawn(path, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const mine = child;
  const read = (chunk) => {
    const textOut = chunk.toString();
    if (provider === 'quick') {
      const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(textOut);
      if (match && status.url !== match[0]) update({ state: 'on', url: match[0] });
    } else if (provider === 'ngrok') {
      const match = /url=(https:\/\/\S+)/.exec(textOut);
      if (match) update({ state: 'on', url: match[1] });
      const problem = /lvl=(?:eror|crit)[^\n]*err="?([^"\n]+)/.exec(textOut);
      if (problem) update({ error: problem[1].slice(0, 300) });
    } else if (/Registered tunnel connection/i.test(textOut)) {
      update({ state: 'on' });
    }
    if (/ERR .*(Unauthorized|invalid|failed to)/i.test(textOut) && provider !== 'ngrok') update({ error: textOut.trim().split('\n').pop().slice(0, 300) });
  };
  child.stdout.on('data', read);
  child.stderr.on('data', read);
  child.on('error', (error) => { log(`tunnel failed to start: ${error.message}`); update({ state: 'error', error: error.message }); });
  child.on('exit', (code) => {
    if (mine !== child) return;
    child = undefined;
    log(`tunnel exited with code ${code}`);
    if (!wanted) { update({ state: 'off', url: undefined }); return; }
    // Restart with backoff. A quick tunnel gets a new address each time.
    const delay = Math.min(5000 * 2 ** restarts++, 5 * 60_000);
    update({ state: 'error', error: status.error ?? `The tunnel stopped (code ${code}). Retrying.` });
    restartTimer = setTimeout(() => { if (wanted) launch().catch((error) => update({ state: 'error', error: error.message })); }, delay);
  });
}

export async function start(input = {}) {
  if (!hasPassword()) throw fail(400, 'Set an owner password first, so you can sign in over the internet.');
  const provider = input.provider ?? config.tunnel.provider;
  if (!providers[provider]) throw fail(400, 'Choose a remote access type.');
  if (input.ngrokToken !== undefined) setSecret('ngrokToken', String(input.ngrokToken).trim().slice(0, 200));
  if (input.cloudflareToken !== undefined) setSecret('cloudflareToken', String(input.cloudflareToken).trim().slice(0, 2000));
  if (input.hostname !== undefined) {
    const host = String(input.hostname).trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    if (host && !/^[a-z0-9.-]{3,253}$/.test(host)) throw fail(400, 'Enter a host name such as whatsgate.example.com.');
    config.tunnel.hostname = host;
  }
  if (provider === 'cloudflare' && !config.tunnel.hostname) throw fail(400, 'Enter the public host name you set for this tunnel in Cloudflare.');
  config.tunnel.provider = provider;
  config.tunnel.autoStart = providers[provider].permanent || input.autoStart === true;
  save();
  await stop({ keepWanted: true });
  wanted = true;
  restarts = 0;
  await launch();
  return status;
}

export async function stop({ keepWanted = false } = {}) {
  if (!keepWanted) {
    wanted = false;
    config.tunnel.autoStart = false;
    save();
  }
  clearTimeout(restartTimer);
  const old = child;
  child = undefined;
  if (old) {
    old.kill();
    await new Promise((done) => { old.once('exit', done); setTimeout(done, 3000); });
  }
  if (!keepWanted) update({ state: 'off', url: undefined, error: undefined });
  return status;
}

export function restoreTunnel() {
  if (config.tunnel.autoStart && providers[config.tunnel.provider] && hasPassword()) {
    wanted = true;
    launch().catch((error) => update({ state: 'error', error: error.message }));
  }
}

export const tunnelHost = () => {
  try { return status.url ? new URL(status.url).host : undefined; } catch { return undefined; }
};

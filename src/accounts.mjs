import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import whatsapp from 'whatsapp-web.js';
import { events } from './approvals.mjs';
import { dashboardUrl, fail, idOf, log, root, state, within } from './common.mjs';
import { accountConfig, config } from './config.mjs';
import { notify } from './notify.mjs';
import { timing } from './timing.mjs';

// The library deletes a logged-out session while its browser still holds the files, which
// crashes on Windows. The bridge deletes the session itself after closing the browser.
class Auth extends whatsapp.LocalAuth {
  async logout() {}
}

const labelOf = (name) => accountConfig(name)?.label ?? name;
const connecting = ['starting', 'authenticating', 'verifying'];
const sessions = join(state, 'sessions');
const linkedPath = join(state, 'linked.json');
let linked = {};
try { linked = JSON.parse(readFileSync(linkedPath, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') log(`could not read linked.json: ${error.message}`); }

export const accounts = {};
const entry = (name) => (accounts[name] ??= {
  name, phase: 'setup', since: Date.now(), generation: 0, failures: 0, badChecks: 0,
});

function set(account, phase, reason) {
  if (account.phase !== phase) {
    log(`${account.name}: ${phase}`);
    queueMicrotask(() => events.emit('change', { type: 'account', id: account.name, phase }));
  }
  account.phase = phase;
  account.reason = reason;
  account.since = Date.now();
  if (phase === 'ready') account.downSince = undefined;
  else account.downSince ??= Date.now();
}

function alert(name, title, body) {
  accounts[name].alerted = true;
  notify(`${labelOf(name)} WhatsApp ${title}`, body, dashboardUrl);
}

async function verify(name, client, generation) {
  const account = accounts[name];
  const currentId = idOf(client.info?.wid);
  set(account, 'verifying');
  try {
    let number = client.info?.wid?.user;
    if (currentId?.endsWith('@lid')) {
      const [mapped] = await client.getContactLidAndPhone([currentId]);
      number = mapped?.pn?.split('@')[0];
    }
    if (generation !== account.generation) return;
    if (!currentId || number !== accountConfig(name)?.number) {
      account.linkedNumber = number;
      set(account, 'wrong_number');
      return;
    }
    account.verifiedId = currentId;
    account.failures = 0;
    account.badChecks = 0;
    account.alerted = false;
    set(account, 'ready');
    linked[name] = true;
    writeFileSync(linkedPath, JSON.stringify(linked));
  } catch (error) {
    if (generation === account.generation) await recover(name, 'The account number could not be checked');
    log(`${name} identity check failed: ${error.message}`);
  }
}

function start(name) {
  const account = entry(name);
  if (account.client || !accountConfig(name)) return;
  clearTimeout(account.timer);
  const generation = ++account.generation;
  const executablePath = [
    process.env.WHATSGATE_CHROME, process.env.PUPPETEER_EXECUTABLE_PATH,
    join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.LOCALAPPDATA ?? root, 'Google/Chrome/Application/chrome.exe'),
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  ].filter(Boolean).find(existsSync);
  // Containers have no user namespaces for Chrome's sandbox; the container is the boundary there.
  const args = process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [];
  const client = new whatsapp.Client({
    authStrategy: new Auth({ clientId: name, dataPath: sessions }),
    puppeteer: { headless: true, executablePath, args },
    // Small servers can take well over 30 seconds to load WhatsApp Web.
    authTimeoutMs: 120_000,
    ...(process.platform === 'linux' ? { userAgent: linuxUserAgent(executablePath) } : {}),
  });
  account.client = client;
  set(account, 'starting');
  const current = () => generation === account.generation;
  const on = (event, handler) => client.on(event, (...args) => { if (current()) handler(...args); });
  on('qr', (qr) => {
    account.qr = qr;
    events.emit('change', { type: 'account', id: name, phase: 'qr' });
    if (account.phase !== 'qr') set(account, 'qr');
    if (linked[name] && !account.alerted) alert(name, 'is logged out', 'Click to open the dashboard, then scan the QR code.');
  });
  on('loading_screen', (percent) => {
    account.since = Date.now();
    log(`${name}: loading ${percent}%`);
  });
  on('authenticated', () => {
    account.qr = undefined;
    if (account.phase !== 'ready') set(account, 'authenticating');
  });
  on('ready', () => {
    account.qr = undefined;
    client.pupBrowser?.once('disconnected', () => { if (current()) void recover(name, 'The browser closed'); });
    void verify(name, client, generation);
  });
  on('disconnected', (reason) => void recover(name, `Disconnected (${reason})`, {
    wipe: ['LOGOUT', 'UNPAIRED', 'UNPAIRED_IDLE'].includes(reason),
  }));
  on('auth_failure', () => void recover(name, 'Sign-in failed', { wipe: true }));
  client.initialize().then(
    // A browser that finishes launching after it was replaced must not keep the session locked.
    () => { if (!current()) return client.destroy().catch(() => {}); },
    (error) => {
      if (!current()) return;
      log(`${name} browser startup failed: ${error.message}`);
      return recover(name, 'The browser failed to start');
    },
  );
}

// WhatsApp Web turns away headless Chromium on Linux unless it presents itself as the same Chrome version
// it really is, so the user agent carries the installed browser's own major version.
let userAgent;
function linuxUserAgent(executablePath) {
  if (!userAgent) {
    let major = 140;
    try { major = Number(/(\d+)\./.exec(execFileSync(executablePath, ['--version'], { encoding: 'utf8', timeout: 10_000 }))?.[1]) || major; } catch {}
    userAgent = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  }
  return userAgent;
}

export async function recover(name, reason, { wipe = false, immediate = false } = {}) {
  const account = accounts[name];
  if (wipe) account.wipe = true;
  if (account.phase === 'recovering') return;
  const client = account.client;
  account.generation++;
  account.client = undefined;
  account.qr = undefined;
  account.verifiedId = undefined;
  account.busy = true;
  clearTimeout(account.timer);
  set(account, 'recovering', reason);
  log(`${name} recovering: ${reason}`);
  if (client) {
    await within(client.destroy(), timing.step).catch((error) => log(`${name} close failed: ${error.message}`));
    client.pupBrowser?.process?.()?.kill();
  }
  if (account.wipe) {
    account.wipe = false;
    await rm(join(sessions, `session-${name}`), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      .catch((error) => log(`${name} old session removal failed: ${error.message}`));
  }
  account.busy = false;
  const delay = immediate ? 0 : Math.min(timing.retry * 2 ** account.failures++, timing.maxRetry);
  account.timer = setTimeout(() => { if (accounts[name] === account) { set(account, 'starting'); start(name); } }, delay);
}

export function reconnect(name) {
  const account = accountFor(name);
  account.failures = 0;
  // A recovery that is still closing the old browser must finish before anything new starts.
  if (!account.busy) {
    if (account.phase === 'recovering') {
      clearTimeout(account.timer);
      set(account, 'starting');
      start(name);
    } else {
      void recover(name, 'Reconnect requested', { immediate: true });
    }
  }
  return { status: 'reconnecting', nextSteps: 'Check accounts again in about 30 seconds.' };
}

// Starts accounts added in the app and closes and forgets removed ones.
export async function syncAccounts() {
  for (const { id } of config.accounts) if (!accounts[id]) start(id);
  for (const name of Object.keys(accounts)) {
    if (accountConfig(name)) continue;
    const account = accounts[name];
    delete accounts[name];
    delete linked[name];
    writeFileSync(linkedPath, JSON.stringify(linked));
    account.generation++;
    clearTimeout(account.timer);
    if (account.client) {
      await within(account.client.destroy(), timing.step).catch(() => {});
      account.client.pupBrowser?.process?.()?.kill();
    }
    await rm(join(sessions, `session-${name}`), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      .catch((error) => log(`${name} session removal failed: ${error.message}`));
    log(`${name}: removed`);
  }
}

// After a number change, a mismatched session is checked again without a new QR.
export function recheck(name) {
  const account = accounts[name];
  if (account?.phase === 'wrong_number') void recover(name, 'Number changed', { immediate: true });
}

function describe(name) {
  const account = accounts[name];
  const scan = `Open the app (open_dashboard tool). On the ${labelOf(name)} phone (+${accountConfig(name)?.number}) open ` +
    `WhatsApp > Linked Devices > Link a Device and scan the ${labelOf(name)} QR code.`;
  const [status, nextSteps] = {
    setup: ['Starting', 'Check again in a minute.'],
    starting: ['Connecting', 'Check again in a minute. Use reconnect_account if it stays here.'],
    authenticating: ['Connecting', 'Check again in a minute. Use reconnect_account if it stays here.'],
    verifying: ['Verifying the account number', 'Check again in a minute.'],
    ready: ['Ready'],
    qr: ['Logged out or not linked yet: waiting for a QR scan', scan],
    recovering: [`Reconnecting: ${account.reason}`, 'The bridge is retrying by itself. Check again in a minute. If a QR scan is needed, the status will say so.'],
    wrong_number: ['The linked phone does not match the number assigned to this account',
      'Ask the owner to open the app (open_dashboard), which shows the linked number. If the wrong phone was scanned, remove that ' +
      'linked device on that phone and a new QR appears. If the number in the app is wrong, they can fix it there.'],
  }[account.phase];
  return { ready: account.phase === 'ready', status, nextSteps };
}

export const summary = () => Object.fromEntries(config.accounts.map(({ id }) => [id, accounts[id] ? describe(id) : { ready: false, status: 'Starting' }]));

function accountFor(name) {
  if (!accountConfig(name) || !accounts[name]) throw fail(400, `Unknown account. Choose one of: ${config.accounts.map((a) => a.id).join(', ')}.`);
  return accounts[name];
}

export function ready(name) {
  const account = accountFor(name);
  if (account.phase !== 'ready' || idOf(account.client.info?.wid) !== account.verifiedId) {
    const { status, nextSteps } = describe(name);
    throw fail(409, `${name}: ${status}. ${nextSteps ?? 'Use reconnect_account.'}`);
  }
  return account.client;
}

async function check(name) {
  const account = accounts[name];
  if (account.phase === 'ready') {
    const { generation, client } = account;
    const healthy = await within(client.getState(), timing.step).then((value) => value === 'CONNECTED', () => false);
    if (generation !== account.generation) return;
    account.badChecks = healthy ? 0 : account.badChecks + 1;
    if (account.badChecks >= 3) {
      account.badChecks = 0;
      await recover(name, 'The connection stopped responding');
    }
  } else if (connecting.includes(account.phase) && Date.now() - account.since > timing.stuck) {
    await recover(name, 'Connecting took too long');
  }
  if (linked[name] && !account.alerted && account.downSince && Date.now() - account.downSince > timing.alertAfter) {
    alert(name, 'is disconnected', 'The bridge is retrying. Click to open the dashboard.');
  }
}

export async function monitor() {
  try {
    await syncAccounts();
    await Promise.all(Object.keys(accounts).map(check));
  } catch (error) {
    log(`health check failed: ${error.message}`);
  }
  setTimeout(monitor, timing.tick);
}

import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { accounts, monitor, recheck, reconnect, summary, syncAccounts } from './accounts.mjs';
import {
  accessLevels, addAccount, addBlock, blockModes, cautionLevels, config, profile, removeAccount, removeBlock,
  skillSync, syncSkills, updateAccount, updateSettings, exportConfig, importConfig,
} from './config.mjs';
import { connect, connections } from './connect.mjs';
import { dashboardUrl, fail, host, log, root, state } from './common.mjs';
import { history, operate } from './operations.mjs';

function secret(file) {
  const path = join(state, file);
  try { writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return readFileSync(path, 'utf8');
}
// The AI uses the agent token. The desktop app opens with the owner key, so it needs no password.
const token = secret('agent-token');
const ownerKey = secret('owner-key');
const appShortcut = join(process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'), 'Microsoft/Windows/Start Menu/Programs/Whatsgate.lnk');
syncSkills();

function equal(left, right) {
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}


async function agent(op, args) {
  if (op === 'status') {
    const live = summary();
    return { accounts: profile().map((account) => ({ ...account, ...live[account.id] })), blocklistEntries: config.blocklist.length };
  }
  if (op === 'profile') return { accounts: profile(), blocklistEntries: config.blocklist.length, owner: config.settings.ownerName, instructions: config.settings.instructions };
  if (op === 'reconnect') return reconnect(args.account);
  if (op === 'open_dashboard') {
    spawn('explorer.exe', [existsSync(appShortcut) ? appShortcut : dashboardUrl], { stdio: 'ignore' }).on('error', (error) => log(`dashboard open failed: ${error.message}`));
    return { opened: 'Whatsgate app' };
  }
  return operate(op, args);
}

async function owner(op, args) {
  switch (op) {
    case 'dashboard': break;
    case 'reconnect': return reconnect(args.id);
    case 'add_account': { const account = addAccount(args); await syncAccounts(); return account; }
    case 'update_account': {
      const before = config.accounts.find((account) => account.id === args.id)?.number;
      const account = updateAccount(args);
      if (account.number !== before) recheck(account.id);
      return account;
    }
    case 'use_linked_number': {
      const linked = accounts[args.id]?.phase === 'wrong_number' ? accounts[args.id].linkedNumber : undefined;
      if (!linked) throw fail(409, 'This account is not linked to a different number.');
      updateAccount({ id: args.id, number: linked });
      recheck(args.id);
      return { ok: true };
    }
    case 'remove_account': removeAccount(args.id); await syncAccounts(); return { ok: true };
    case 'add_block': return addBlock(args);
    case 'remove_block': removeBlock(args.id); return { ok: true };
    case 'sync_skills': return syncSkills();
    case 'update_settings': return updateSettings(args);
    case 'export': return exportConfig();
    case 'import': { const result = importConfig(args.data); await syncAccounts(); return result; }
    case 'connections': return connections();
    case 'connect': return connect(args.app);
    default: throw fail(404, 'Unknown owner operation.');
  }
  const status = summary();
  const list = await Promise.all(config.accounts.map(async (settings) => {
    const account = accounts[settings.id];
    return {
      ...settings, ...status[settings.id],
      linked: account?.phase === 'wrong_number' ? account.linkedNumber : undefined,
      qr: account?.qr ? await QRCode.toDataURL(account.qr, { width: 280, margin: 2 }) : undefined,
    };
  }));
  return {
    accounts: list, blocklist: config.blocklist, actions: history(30), skillSync, settings: config.settings,
    options: { access: accessLevels, caution: cautionLevels, block: blockModes },
  };
}

const staticFiles = {
  '/': ['owner.html', 'text/html; charset=utf-8'],
  '/owner.js': ['owner.js', 'text/javascript; charset=utf-8'],
  '/owner.css': ['owner.css', 'text/css; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png'],
};
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  try {
    if (req.headers.host !== host) throw fail(403, 'Invalid host.');
    if (req.method === 'GET' && Object.hasOwn(staticFiles, req.url)) {
      const [file, type] = staticFiles[req.url];
      res.setHeader('Content-Type', type);
      res.end(readFileSync(join(root, file)));
      return;
    }
    if (req.method !== 'POST' || !['/agent', '/owner'].includes(req.url)) throw fail(404, 'Route unavailable.');
    if (req.headers.origin && req.headers.origin !== `http://${host}`) throw fail(403, 'Invalid origin.');
    if (req.url === '/agent' && !equal(req.headers.authorization ?? '', `Bearer ${token}`)) throw fail(403, 'Agent access denied.');
    if (req.url === '/owner' && !equal(req.headers.authorization ?? '', `Owner ${ownerKey}`)) {
      throw fail(403, 'Open this page from the Whatsgate app in the Start menu.');
    }
    if (req.headers['content-type'] !== 'application/json') throw fail(415, 'Expected JSON.');
    req.setEncoding('utf8');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 1_000_000) throw fail(413, 'Request too large.');
    }
    let input;
    try { input = JSON.parse(raw); }
    catch { throw fail(400, 'Invalid JSON.'); }
    if (!input || typeof input.args !== 'object' || !input.args) throw fail(400, 'Expected operation arguments.');
    const result = await (req.url === '/agent' ? agent : owner)(input.op, input.args);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result));
  } catch (error) {
    if (!error.status) log(`request failed: ${error.message}`);
    res.writeHead(error.status ?? 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: error.status ? error.message : 'WhatsApp operation failed.' }));
  }
});

// The startup task runs without a window, so problems are only visible in this log.
process.on('uncaughtExceptionMonitor', (error) => log(`crash: ${error?.stack ?? error}`));
// The WhatsApp library can reject from its own event handlers while a page is closing.
// Account recovery handles that, so it must not end the whole service.
process.on('unhandledRejection', (error) => log(`background error: ${error?.stack ?? error}`));
// Stopping the startup task ends only its console host, so exit when that parent is gone.
if (process.argv.includes('--exit-with-parent')) {
  const parent = process.ppid;
  setInterval(() => {
    try { process.kill(parent, 0); }
    catch (error) { if (error.code === 'ESRCH') process.exit(0); }
  }, 1000);
}
server.listen(Number(host.split(':')[1]), '127.0.0.1', monitor);

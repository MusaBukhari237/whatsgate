import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fail, log, mode, root, state } from './common.mjs';

// Everything the owner sets in the app lives here. The bridge enforces it on every AI request.
const path = join(state, 'config.json');

// The account's own ceiling: no AI connection can get more than this.
export const accessLevels = {
  read_write: 'Read and send',
  read: 'Read only',
  write: 'Send only',
  off: 'No AI access',
};
export const cautionLevels = {
  strict: 'Strict (clients)',
  normal: 'Normal',
  relaxed: 'Relaxed (agent number)',
};
export const blockModes = {
  all: 'Hide and never message',
  send: 'Never message',
  read: 'Hide their messages',
};
// What one AI connection may do on one account. "Ask" sends the request to the owner's app first.
export const grantLevels = {
  off: { label: 'No access', hint: 'This AI cannot see the account.', read: false, send: false },
  ask_all: { label: 'Ask me every time', hint: 'Reads and sends wait for your approval.', read: true, send: true, askRead: true, askSend: true },
  read: { label: 'Read only', hint: 'Reads freely, never sends.', read: true, send: false },
  ask_send: { label: 'Read, ask before sending', hint: 'Reads freely. Every send waits for your approval.', read: true, send: true, askSend: true },
  full: { label: 'Full access', hint: 'Reads and sends without asking, within the account limits.', read: true, send: true },
};
export const connectionKinds = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  'claude-ai': 'Claude.ai / Claude Desktop',
  chatgpt: 'ChatGPT',
  hermes: 'Hermes Agent',
  openclaw: 'OpenClaw',
  grok: 'Grok (xAI API)',
  other: 'Other AI or script',
};

export const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { accounts: [], blocklist: [] };
config.settings ??= { ownerName: '', instructions: '' };
config.connections ??= [];
config.tunnel ??= { provider: 'none', autoStart: false, hostname: '' };
export const defaultLimit = 30;
export const skillSync = { at: undefined, files: [], error: undefined };

export function save() {
  writeFileSync(path + '.tmp', JSON.stringify(config, null, 2));
  renameSync(path + '.tmp', path);
  syncSkills();
}

export const accountConfig = (id) => config.accounts.find((account) => account.id === id);
export const canRead = (id) => ['read', 'read_write'].includes(accountConfig(id)?.access);
export const canWrite = (id) => ['write', 'read_write'].includes(accountConfig(id)?.access);

const digits = (value) => String(value ?? '').replace(/[\s()+-]/g, '');
function number(value) {
  const result = digits(value);
  if (!/^[1-9]\d{7,14}$/.test(result)) throw fail(400, 'Enter an international phone number with its country code.');
  return result;
}
export function text(value, label, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw fail(400, `${label} is too long.`);
  return value.trim();
}
function limit(value) {
  if (value === undefined || value === '') return defaultLimit;
  const result = Number(value);
  if (!Number.isInteger(result) || result < 1 || result > 500) throw fail(400, 'The action limit must be 1 to 500 per 10 minutes.');
  return result;
}
export function choice(value, options, label) {
  if (typeof value !== 'string' || !Object.hasOwn(options, value)) throw fail(400, `Choose a valid ${label}.`);
  return value;
}

export function addAccount(input) {
  const label = text(input.label, 'Name', 60);
  if (!label) throw fail(400, 'Give the account a name.');
  const account = {
    id: '', label, number: number(input.number),
    access: choice(input.access ?? 'read', accessLevels, 'access level'),
    caution: choice(input.caution ?? 'strict', cautionLevels, 'care level'),
    notes: text(input.notes, 'Notes', 1000),
    limit: limit(input.limit),
  };
  if (config.accounts.some((other) => other.number === account.number)) throw fail(409, 'That number is already added.');
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'account';
  account.id = base;
  for (let n = 2; config.accounts.some((other) => other.id === account.id); n++) account.id = `${base}-${n}`;
  config.accounts.push(account);
  save();
  return account;
}

export function updateAccount(input) {
  const account = accountConfig(input.id);
  if (!account) throw fail(404, 'Account not found.');
  const next = { ...account };
  if (input.label !== undefined) next.label = text(input.label, 'Name', 60) || account.label;
  if (input.number !== undefined) next.number = number(input.number);
  if (input.access !== undefined) next.access = choice(input.access, accessLevels, 'access level');
  if (input.caution !== undefined) next.caution = choice(input.caution, cautionLevels, 'care level');
  if (input.notes !== undefined) next.notes = text(input.notes, 'Notes', 1000);
  if (input.limit !== undefined) next.limit = limit(input.limit);
  if (config.accounts.some((other) => other !== account && other.number === next.number)) throw fail(409, 'That number is already added.');
  Object.assign(account, next);
  save();
  return account;
}

export function removeAccount(id) {
  const index = config.accounts.findIndex((account) => account.id === id);
  if (index < 0) throw fail(404, 'Account not found.');
  config.accounts.splice(index, 1);
  config.blocklist = config.blocklist.filter((entry) => entry.scope !== id);
  for (const connection of config.connections) delete connection.grants?.[id];
  save();
}

export function addBlock(input) {
  const raw = text(input.target, 'Number', 120);
  const target = /^[\d-]+@g\.us$/.test(raw) ? raw : number(raw);
  const scope = input.scope ?? 'all';
  if (scope !== 'all' && !accountConfig(scope)) throw fail(400, 'Choose all accounts or one account.');
  const entry = {
    id: randomUUID(), target, scope,
    block: choice(input.block ?? 'all', blockModes, 'block type'),
    name: text(input.name, 'Name', 80),
    added: Date.now(),
  };
  config.blocklist.push(entry);
  save();
  return entry;
}

export function removeBlock(id) {
  config.blocklist = config.blocklist.filter((entry) => entry.id !== id);
  save();
}

// Numbers or group IDs this account may not read ('read') or message ('send').
export function blocked(account, kind) {
  return new Set(config.blocklist
    .filter((entry) => (entry.scope === 'all' || entry.scope === account) && (entry.block === 'all' || entry.block === kind))
    .map((entry) => entry.target));
}

export function updateSettings(input) {
  if (input.ownerName !== undefined) config.settings.ownerName = text(input.ownerName, 'Your name', 80);
  if (input.instructions !== undefined) config.settings.instructions = text(input.instructions, 'Extra instructions', 6000);
  if (input.onboarded !== undefined) config.settings.onboarded = input.onboarded === true;
  save();
  return config.settings;
}

// ---- AI connections ----
// API keys are shown once and stored only as a hash.
export const hashSecret = (value) => createHash('sha256').update(String(value)).digest('hex');
const newKey = () => 'wg_' + randomBytes(24).toString('base64url');

function grants(input, fallback = {}) {
  const result = {};
  for (const account of config.accounts) {
    const value = input?.[account.id] ?? fallback[account.id] ?? 'off';
    result[account.id] = choice(value, grantLevels, 'AI access level');
  }
  return result;
}

export const connectionById = (id) => config.connections.find((connection) => connection.id === id);

export function addConnection(input, { oauthClient } = {}) {
  const kind = choice(input.kind ?? 'other', connectionKinds, 'AI app');
  const name = text(input.name, 'Name', 60) || connectionKinds[kind];
  const connection = {
    id: randomUUID(), name, kind, created: Date.now(),
    grants: grants(input.grants),
    auth: oauthClient ? 'oauth' : 'key',
    oauthClient,
    lastUsed: undefined,
  };
  let key;
  if (!oauthClient) {
    key = newKey();
    connection.keyHash = hashSecret(key);
    connection.keyHint = key.slice(0, 7) + '…' + key.slice(-4);
  }
  config.connections.push(connection);
  save();
  return { connection: publicConnection(connection), key };
}

export function updateConnection(input) {
  const connection = connectionById(input.id);
  if (!connection) throw fail(404, 'AI connection not found.');
  if (input.name !== undefined) connection.name = text(input.name, 'Name', 60) || connection.name;
  if (input.grants !== undefined) connection.grants = grants(input.grants, connection.grants);
  if (input.paused !== undefined) connection.paused = input.paused === true;
  save();
  return publicConnection(connection);
}

export function regenerateKey(id) {
  const connection = connectionById(id);
  if (!connection || connection.auth !== 'key') throw fail(404, 'This connection does not use a key.');
  const key = newKey();
  connection.keyHash = hashSecret(key);
  connection.keyHint = key.slice(0, 7) + '…' + key.slice(-4);
  save();
  return { connection: publicConnection(connection), key };
}

export function removeConnection(id) {
  const before = config.connections.length;
  config.connections = config.connections.filter((connection) => connection.id !== id);
  if (config.connections.length === before) throw fail(404, 'AI connection not found.');
  save();
}

export function connectionForKey(key) {
  if (typeof key !== 'string' || !key.startsWith('wg_')) return undefined;
  const hash = hashSecret(key);
  return config.connections.find((connection) => connection.keyHash === hash);
}

let usedTimer;
export function touchConnection(connection) {
  connection.lastUsed = Date.now();
  // Last-used times are informational, so they are written lazily.
  clearTimeout(usedTimer);
  usedTimer = setTimeout(() => { try { save(); } catch {} }, 5000);
}

export function publicConnection(connection) {
  const { keyHash, ...rest } = connection;
  return rest;
}

// What a connection may do on an account, after the account's own ceiling.
export function permission(connection, accountId) {
  const account = accountConfig(accountId);
  const level = grantLevels[connection?.grants?.[accountId] ?? 'off'] ?? grantLevels.off;
  if (!account || connection?.paused) return { read: false, send: false, listOnly: false, level: 'off' };
  const read = level.read && canRead(accountId);
  const send = level.send && canWrite(accountId);
  return {
    read, send,
    // Send-only accounts may list chat names to find a recipient.
    listOnly: !read && send,
    askRead: Boolean(level.askRead), askSend: Boolean(level.askSend),
    level: connection.grants[accountId],
  };
}

export const visibleAccounts = (connection) => config.accounts.filter((account) => {
  const p = permission(connection, account.id);
  return p.read || p.send;
});

// Settings move between machines as a file. Linked sessions and AI keys do not.
export function exportConfig() {
  return {
    app: 'whatsgate', version: 2, exported: new Date().toISOString(),
    accounts: config.accounts, blocklist: config.blocklist, settings: config.settings,
    connections: config.connections.map(({ name, kind, grants: g }) => ({ name, kind, grants: g })),
  };
}

export function importConfig(data) {
  if (data?.app !== 'whatsgate' || !Array.isArray(data.accounts) || !Array.isArray(data.blocklist)) {
    throw fail(400, 'This is not a Whatsgate export file.');
  }
  const backup = JSON.parse(JSON.stringify(config));
  try {
    config.accounts = [];
    config.blocklist = [];
    config.settings = { ownerName: '', instructions: '', onboarded: config.settings.onboarded };
    for (const account of data.accounts) {
      const added = addAccount(account);
      // Keep the original IDs so an AI's habits and linked sessions still match.
      if (/^[a-z0-9-]{1,40}$/.test(account.id) && !config.accounts.some((other) => other !== added && other.id === account.id)) {
        added.id = account.id;
      }
    }
    for (const entry of data.blocklist) {
      if (entry.scope !== 'all' && !accountConfig(entry.scope)) continue;
      addBlock(entry);
    }
    updateSettings({ ownerName: data.settings?.ownerName, instructions: data.settings?.instructions });
    for (const connection of config.connections) connection.grants = grants({}, connection.grants);
    save();
  } catch (error) {
    Object.assign(config, backup);
    save();
    throw error;
  }
  return { accounts: config.accounts.length, blocklist: config.blocklist.length };
}

// The account list as one AI connection sees it.
export function profile(connection) {
  const list = connection ? visibleAccounts(connection) : config.accounts;
  return list.map(({ id, label, number: phone, access, caution, notes, limit: max }) => {
    const p = connection ? permission(connection, id) : undefined;
    return {
      id, label, number: '+' + phone, caution, notes, limit: max ?? defaultLimit,
      access: p ? describePermission(p) : accessLevels[access],
    };
  });
}

export function describePermission(p) {
  if (p.read && p.send) {
    if (p.askRead) return 'Read and send, each needs the owner\'s approval in the Whatsgate app';
    if (p.askSend) return 'Read; sends need the owner\'s approval in the Whatsgate app';
    return 'Read and send';
  }
  if (p.read) return p.askRead ? 'Read only, each read needs the owner\'s approval' : 'Read only';
  if (p.send) return p.askSend ? 'Send only, each send needs the owner\'s approval' : 'Send only';
  return 'No access';
}

// ---- Skill file for AI apps that use skills (Claude Code, Codex, OpenClaw, Hermes) ----
function setupSection(connection) {
  const cell = (value) => String(value || '-').replace(/\|/g, '/').replace(/\s+/g, ' ');
  const rows = profile(connection).map((account) => `| ${cell(account.label)} | \`${account.id}\` | ${account.number} | ` +
    `${account.access} | ${account.caution} | ${account.limit} | ${cell(account.notes)} |`);
  const counts = config.blocklist.length
    ? `${config.blocklist.length} blocklist entr${config.blocklist.length === 1 ? 'y is' : 'ies are'} enforced by Whatsgate.`
    : 'The blocklist is empty.';
  return `## Current setup

Written by the Whatsgate app on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. The app is the source of truth and rewrites this section whenever the owner changes something. Call \`accounts\` for live connection status.

| Account | ID | Number | AI access | Care | Actions per 10 min | Owner's notes |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n') || '| No accounts yet | | | | | | |'}

${counts} Blocked people and chats are hidden from reads or refused for sends. The list itself is private.
`;
}

export function skillText(connection) {
  const template = readFileSync(join(root, 'src', 'skill-template.md'), 'utf8').replaceAll('\r\n', '\n');
  const owner = config.settings.ownerName || 'the owner';
  const extra = config.settings.instructions
    ? `
## ${owner}'s own rules

These come from the owner in the Whatsgate app and add to the rules above.

${config.settings.instructions}
`
    : '';
  return template.replace('{{SETUP}}', () => setupSection(connection))
    .replaceAll('{{OWNER_POSSESSIVE}}', config.settings.ownerName ? `${owner}'s` : "the owner's")
    .replaceAll('{{OWNER}}', owner)
    .replace('{{INSTRUCTIONS}}', () => extra);
}

// On a PC, the skill is kept up to date for Claude Code and Codex when they are connected here.
const skillTargets = () => (process.env.BRIDGE_SKILL_DIRS
  ? process.env.BRIDGE_SKILL_DIRS.split(';')
  : mode === 'desktop' ? ['.claude', '.codex'].map((folder) => join(homedir(), folder, 'skills', 'whatsgate')) : [])
  .filter((folder) => existsSync(dirname(folder)));

export function syncSkills() {
  try {
    const files = [];
    for (const folder of skillTargets()) {
      const kind = folder.includes('.codex') ? 'codex' : 'claude-code';
      const connection = config.connections.find((c) => c.kind === kind && c.local) ??
        config.connections.find((c) => c.local);
      if (!connection && !process.env.BRIDGE_SKILL_DIRS) continue;
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'SKILL.md'), skillText(connection));
      files.push(join(folder, 'SKILL.md'));
    }
    Object.assign(skillSync, { at: Date.now(), files, error: undefined });
  } catch (error) {
    skillSync.error = error.message;
    log(`skill sync failed: ${error.message}`);
  }
  return skillSync;
}

if (!existsSync(path)) save();

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fail, log, root, state } from './common.mjs';

// Everything the owner sets in the app lives here. The bridge enforces it on every AI request.
const path = join(state, 'config.json');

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

export const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { accounts: [], blocklist: [] };
config.settings ??= { ownerName: '', instructions: '' };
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
function text(value, label, max) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw fail(400, `${label} is too long.`);
  return value.trim();
}
function limit(value) {
  if (value === undefined || value === '') return defaultLimit;
  const result = Number(value);
  if (!Number.isInteger(result) || result < 1 || result > 500) throw fail(400, 'The action limit must be 1 to 500 per 10 minutes.');
  return result;
}
function choice(value, options, label) {
  if (!Object.hasOwn(options, value)) throw fail(400, `Choose a valid ${label}.`);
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
  save();
  return config.settings;
}

// Settings move between PCs as a file. Linked sessions do not: each PC scans its own QR codes.
export function exportConfig() {
  return { app: 'whatsgate', version: 1, exported: new Date().toISOString(), ...config };
}

export function importConfig(data) {
  if (data?.app !== 'whatsgate' || !Array.isArray(data.accounts) || !Array.isArray(data.blocklist)) {
    throw fail(400, 'This is not a Whatsgate export file.');
  }
  const before = JSON.stringify(config);
  const backup = JSON.parse(before);
  try {
    config.accounts = [];
    config.blocklist = [];
    config.settings = { ownerName: '', instructions: '' };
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
    updateSettings(data.settings ?? {});
  } catch (error) {
    Object.assign(config, backup);
    save();
    throw error;
  }
  return { accounts: config.accounts.length, blocklist: config.blocklist.length };
}

// The profile every AI gets up front, so it knows the accounts without asking the bridge.
export function profile() {
  return config.accounts.map(({ id, label, number: phone, access, caution, notes, limit: max }) => ({
    id, label, number: '+' + phone, access: accessLevels[access], caution, notes, limit: max ?? defaultLimit,
  }));
}

const skillTargets = () => (process.env.BRIDGE_SKILL_DIRS
  ? process.env.BRIDGE_SKILL_DIRS.split(';')
  : ['.claude', '.codex'].map((folder) => join(homedir(), folder, 'skills', 'whatsgate')))
  .filter((folder) => existsSync(dirname(folder)));

function setupSection() {
  const cell = (value) => String(value || '-').replace(/\|/g, '/').replace(/\s+/g, ' ');
  const rows = config.accounts.map((account) => `| ${cell(account.label)} | \`${account.id}\` | +${account.number} | ` +
    `${accessLevels[account.access]} | ${account.caution} | ${account.limit ?? defaultLimit} | ${cell(account.notes)} |`);
  const counts = config.blocklist.length
    ? `${config.blocklist.length} blocklist entr${config.blocklist.length === 1 ? 'y is' : 'ies are'} enforced by the bridge.`
    : 'The blocklist is empty.';
  return `## Current setup

Written by the Whatsgate app on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. The app is the source of truth and rewrites this section whenever the owner changes something, so you do not need to call a tool to learn the accounts. Call \`accounts\` only for live connection status.

| Account | ID | Number | AI access | Care | Actions per 10 min | Owner's notes |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n') || '| No accounts yet | | | | | | |'}

${counts} Blocked people and chats are hidden from reads or refused for sends. The list itself is private.
`;
}

export function syncSkills() {
  try {
    const template = readFileSync(join(root, 'skill-template.md'), 'utf8').replaceAll('\r\n', '\n');
    const owner = config.settings.ownerName || 'the owner';
    const extra = config.settings.instructions
      ? `
## ${owner}'s own rules

These come from the owner in the Whatsgate app and add to the rules above.

${config.settings.instructions}
`
      : '';
    const skill = template.replace('{{SETUP}}', () => setupSection())
      .replaceAll('{{OWNER_POSSESSIVE}}', config.settings.ownerName ? `${owner}'s` : "the owner's")
      .replaceAll('{{OWNER}}', owner)
      .replace('{{INSTRUCTIONS}}', () => extra);
    const files = [];
    for (const folder of skillTargets()) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'SKILL.md'), skill);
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

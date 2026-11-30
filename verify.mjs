import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Runs a copy of the bridge on other ports against a simulated WhatsApp library.
const root = fileURLToPath(new URL('.', import.meta.url));
const fixture = await mkdtemp(join(root, 'verify-'));
const sample = join(tmpdir(), `bridge-sample-${process.pid}.txt`);
for (const file of ['bridge.mjs', 'mcp.mjs', 'common.mjs', 'accounts.mjs', 'operations.mjs', 'config.mjs', 'connect.mjs']) {
  const source = await readFile(join(root, file), 'utf8');
  await writeFile(join(fixture, file), source.replaceAll('48731', '48732'));
}
await copyFile(join(root, 'skill-template.md'), join(fixture, 'skill-template.md'));
await mkdir(join(fixture, 'state'), { recursive: true });
await writeFile(join(fixture, 'state', 'config.json'), JSON.stringify({
  accounts: [
    { id: 'personal', label: 'Personal', number: '15550000001', access: 'read', caution: 'strict', notes: '' },
    { id: 'business', label: 'Business', number: '15550000002', access: 'read_write', caution: 'strict', notes: 'Clients', limit: 13 },
    { id: 'temp', label: 'Temporary', number: '15550000005', access: 'read_write', caution: 'relaxed', notes: 'Agent number' },
  ],
  blocklist: [],
}));
const skillDir = join(fixture, 'skills', 'whatsgate');
await mkdir(join(fixture, 'skills'));
await writeFile(join(fixture, 'timing.mjs'), `export const timing = {
  tick: 100, retry: 100, maxRetry: 400, stuck: 5000, alertAfter: 600, step: 500,
  writeGap: 10, writeTimeout: 1000, rateWindow: 600000, rateLimit: 13,duplicateWindow: 120000,
};`);
await writeFile(join(fixture, 'notify.mjs'), `
  import { appendFileSync } from 'node:fs';
  export const notify = (title) => appendFileSync(new URL('./notify-log', import.meta.url), title + '\\n');
`);
await writeFile(join(fixture, 'test-whatsapp.mjs'), `
  import { EventEmitter } from 'node:events';
  import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
  import http from 'node:http';
  import { join } from 'node:path';
  const live = {};
  const users = { personal: '15550000001', business: '15550000002', temp: '15550000005', extra: '15550000006' };
  const record = (entry) => appendFileSync(new URL('./call-log', import.meta.url), JSON.stringify(entry) + '\\n');
  const chat = (id) => ({
    id: { _serialized: id }, name: 'Fixture ' + id, isGroup: id.endsWith('@g.us'), timestamp: 1,
    participants: [{ id: { _serialized: '15550000003@c.us' }, isAdmin: true }],
    fetchMessages: async () => [],
    leave: async () => record(['leave', id]),
    addParticipants: async (ids) => { record(['add', ids]); return {}; },
    removeParticipants: async (ids) => { record(['remove', ids]); return { status: 200 }; },
    promoteParticipants: async () => 'PromoteError: not an admin',
  });
  class Client extends EventEmitter {
    constructor({ authStrategy }) {
      super();
      this.authStrategy = authStrategy;
      this.name = authStrategy.id;
      this.dir = join(authStrategy.dataPath, 'session-' + this.name);
      const user = users[this.name];
      this.info = { wid: { user, _serialized: user + '@c.us' } };
      this.healthy = true;
    }
    async initialize() {
      live[this.name] = this;
      mkdirSync(this.dir, { recursive: true });
      if (existsSync(join(this.dir, 'linked'))) this.emit('ready');
      else this.emit('qr', 'fixture-qr');
    }
    scan() { writeFileSync(join(this.dir, 'linked'), ''); this.emit('authenticated'); this.emit('ready'); }
    async destroy() {}
    async getState() { return this.healthy ? 'CONNECTED' : null; }
    async getChats() { return [chat('15550000003@c.us'), chat('120000000000@g.us')]; }
    async getChatById(id) { return chat(id); }
    async getNumberId(number) { return { $1: number + '@c.us' }; }
    async getContactLidAndPhone([id]) { return [{ pn: id }]; }
    async getInviteInfo() { return { subject: 'Fixture group' }; }
    async acceptInvite(code) { record(['join', code]); return '120000000001@g.us'; }
    async createGroup(name, ids) { record(['create', name, ids]); return { gid: { _serialized: '120000000002@g.us' }, participants: {} }; }
    async sendSeen(id) { record(['seen', id]); return true; }
    async sendMessage(id, content) {
      if (content === 'unclear') throw new Error('Simulated network failure');
      record(['send', this.name, id, content]);
      return { id: { _serialized: 'fixture-message-id' } };
    }
    async getMessageById(id) {
      return {
        id: { _serialized: id, remote: '15550000003@c.us' }, fromMe: true, to: '15550000003@c.us', body: 'Old',
        react: async (emoji) => record(['react', emoji]),
        edit: async () => null,
        delete: async () => record(['delete', id]),
      };
    }
  }
  http.createServer((req, res) => {
    const [, command, name] = req.url.split('/');
    const client = live[name];
    if (command === 'scan') client.scan();
    if (command === 'stall') client.healthy = false;
    if (command === 'wrong') { users[name] = '15550000099'; client.info.wid.user = users[name]; client.emit('ready'); }
    if (command === 'logout') {
      // Mirrors the library: report the logout, delete the session, then fail on the closing page.
      client.emit('disconnected', 'LOGOUT');
      void client.authStrategy.logout().then(() => { throw new Error('Target closed'); });
    }
    res.end();
  }).listen(48733, '127.0.0.1');
  export default {
    Client,
    LocalAuth: class {
      constructor({ clientId, dataPath }) { this.id = clientId; this.dataPath = dataPath; }
      async logout() { throw new Error('EBUSY: resource busy or locked'); }
    },
    MessageMedia: { fromFilePath: (path) => ({ file: path }) },
  };
`);
await writeFile(join(fixture, 'loader.mjs'), `
  export function resolve(specifier, context, next) {
    if (specifier === 'whatsapp-web.js') return { url: new URL('./test-whatsapp.mjs', import.meta.url).href, shortCircuit: true };
    return next(specifier, context);
  }
`);
const gateway = spawn(process.execPath, ['--experimental-loader', pathToFileURL(join(fixture, 'loader.mjs')).href, join(fixture, 'bridge.mjs')], {
  stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, BRIDGE_SKILL_DIRS: skillDir },
});
const transport = new StdioClientTransport({ command: process.execPath, args: [join(fixture, 'mcp.mjs')] });
const client = new Client({ name: 'bridge-verification', version: '1.0.0' });
const port = 'http://127.0.0.1:48732';
const request = (route, op, args, token) => fetch(port + route, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: token.startsWith('Owner ') ? token : 'Bearer ' + token } : {}) },
  body: JSON.stringify({ op, args }),
});
let ownerKey;
async function owner(op, args = {}) {
  const response = await request('/owner', op, args, 'Owner ' + ownerKey);
  const body = await response.json();
  assert.ok(response.ok, `${op}: ${body.error}`);
  return body;
}
const live = async (id) => (await tool('accounts')).accounts.find((account) => account.id === id);
const control = (command, name) => fetch(`http://127.0.0.1:48733/${command}/${name}`);
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const body = result.content[0].text;
  return { error: result.isError, body };
}
async function tool(name, args) {
  const { error, body } = await call(name, args);
  assert.ok(!error, `${name}: ${body}`);
  return JSON.parse(body);
}
async function rejects(name, args, pattern) {
  const { error, body } = await call(name, args);
  assert.ok(error, `${name} should fail: ${body}`);
  assert.match(body, pattern);
}
async function until(check, label) {
  for (let remaining = 100; remaining > 0; remaining--) {
    if (await check().catch(() => false)) return;
    await sleep(50);
  }
  assert.fail('Timed out waiting for ' + label);
}
const lines = async (file) => (existsSync(join(fixture, file)) ? (await readFile(join(fixture, file), 'utf8')).trim().split('\n') : []);

try {
  await until(() => fetch(port).then(() => true), 'the bridge');
  await until(() => fetch('http://127.0.0.1:48733/').then(() => true), 'the simulator');
  const token = await readFile(join(fixture, 'state', 'agent-token'), 'utf8');
  ownerKey = await readFile(join(fixture, 'state', 'owner-key'), 'utf8');
  await client.connect(transport);

  // The AI starts out knowing every account, its access and care level.
  const instructions = client.getInstructions();
  assert.match(instructions, /personal: Personal, \+15550000001, AI access: Read only, care: strict/);
  assert.match(instructions, /temp: Temporary, \+15550000005, AI access: Read and send, care: relaxed, max 30 actions per 10 minutes\. Owner's notes: Agent number/);
  assert.match(instructions, /strict: do only what the user asked/);
  let skill = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
  assert.match(skill, /\| Temporary \| `temp` \| \+15550000005 \| Read and send \| relaxed \| 30 \| Agent number \|/);
  assert.ok(!skill.includes('{{SETUP}}'));

  // First pairing: a QR with next steps, and no alert because nothing was linked before.
  let business = await live('business');
  assert.match(business.nextSteps, /open_dashboard/);
  assert.equal(business.ready, false);
  for (const name of ['business', 'personal', 'temp']) await control('scan', name);
  await until(async () => (await tool('accounts')).accounts.every((account) => account.ready), 'all accounts');
  assert.deepEqual(await lines('notify-log'), []);

  // Tool surface, access levels and the app key.
  const tools = (await client.listTools()).tools;
  const writers = tools.filter((t) => t.inputSchema.properties?.approvedBy);
  assert.equal(writers.length, 10);
  assert.ok(writers.every((t) => t.inputSchema.properties.account));
  const approved = { approvedBy: 'user', approval: 'yes send it' };
  for (const action of ['send_message', 'send_file', 'edit_message', 'delete_message', 'react', 'mark_read', 'join_group', 'leave_group', 'create_group', 'group_members']) {
    const response = await request('/agent', 'write', { account: 'personal', action, ...approved }, token);
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /not allowed AI to send/);
  }
  assert.equal((await request('/agent', 'write', { account: 'business', action: 'send_message' })).status, 403);
  assert.equal((await request('/agent', 'write', { account: 'business', action: 'send_message', number: '+15550000004', text: 'x' }, token)).status, 400);
  assert.equal((await request('/owner', 'dashboard', {}, token)).status, 403);
  assert.equal((await request('/owner', 'dashboard', {})).status, 403);
  assert.deepEqual(await lines('call-log'), []);
  assert.equal((await tool('list_chats', { account: 'personal', query: 'g.us' })).length, 1);
  assert.equal((await tool('group_info', { account: 'business', chatId: '120000000000@g.us' })).members.length, 1);

  // Sending: acts once, identical repeats and parallel calls are blocked unless asked for.
  const b = { account: 'business', ...approved };
  const message = { ...b, number: '+15550000004', text: 'Fixture test message' };
  const parallel = await Promise.all([call('send_message', message), call('send_message', message)]);
  assert.deepEqual(parallel.map((r) => Boolean(r.error)).sort(), [false, true]);
  await rejects('send_message', message, /already submitted/);
  assert.equal((await lines('call-log')).length, 1);
  assert.equal((await tool('send_message', { ...message, repeat: true })).status, 'done');
  assert.equal((await tool('send_message', { ...b, chatId: '120000000000@g.us', text: 'Group note' })).status, 'done');
  await rejects('send_message', { ...b, text: 'No target' }, /exactly one/);
  const unclear = { ...b, chatId: '15550000003@c.us', text: 'unclear' };
  assert.equal((await tool('send_message', unclear)).status, 'uncertain');
  await rejects('send_message', unclear, /already submitted/);

  // Files: ordinary files send, bridge credentials do not.
  await writeFile(sample, 'sample');
  assert.equal((await tool('send_file', { ...b, number: '+15550000004', path: sample })).status, 'done');
  await rejects('send_file', { ...b, number: '+15550000004', path: join(fixture, 'state', 'owner-key') }, /protected/);
  await writeFile(sample + '.env', 'sample');
  await rejects('send_file', { ...b, number: '+15550000004', path: sample + '.env' }, /credential/);
  await rm(sample + '.env');

  // Messages and groups.
  const own = { ...b, chatId: '15550000003@c.us', messageId: 'true_15550000003@c.us_ABC' };
  assert.equal((await tool('react_message', { ...own, emoji: '👍' })).status, 'done');
  assert.equal((await tool('edit_message', { ...own, text: 'New' })).status, 'failed');
  assert.equal((await tool('delete_message', { ...own, forEveryone: false })).status, 'done');
  assert.equal((await tool('delete_message', { ...own, forEveryone: true })).status, 'uncertain');
  assert.equal((await tool('mark_chat_read', { ...b, chatId: own.chatId })).status, 'done');
  assert.equal((await tool('join_group', { ...b, invite: 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv' })).status, 'done');
  assert.equal((await tool('create_group', { ...b, name: 'Fixture', numbers: ['+15550000004'] })).status, 'done');
  const group = { ...b, chatId: '120000000000@g.us' };
  await rejects('update_group_members', { ...group, change: 'remove', members: ['+15550000009'] }, /not in this group/);
  assert.equal((await tool('update_group_members', { ...group, change: 'promote', members: ['+15550000003'] })).status, 'failed');
  assert.equal((await tool('update_group_members', { ...group, change: 'remove', members: ['+15550000003'] })).status, 'done');
  assert.equal((await tool('leave_group', group)).status, 'done');
  await rejects('send_message', { ...b, number: '+15550000008', text: 'Over the limit' }, /Safety limit/);
  // The limit is per account.
  const t = { account: 'temp', ...approved };
  assert.equal((await tool('send_message', { ...t, number: '+15550000008', text: 'Outreach' })).status, 'done');
  const history = await tool('action_history', { limit: 50 });
  assert.ok(history.every((entry) => entry.status !== 'sending' && entry.approval === 'yes send it'));
  assert.equal(history[0].account, 'temp');

  // Blocklist: one entry for every account that blocks messaging, one for business that hides a chat.
  await owner('add_block', { target: '+1 555 000 0004', name: 'Never', scope: 'all', block: 'send' });
  await owner('add_block', { target: '15550000003', scope: 'business', block: 'read' });
  await rejects('send_message', { ...t, number: '+15550000004', text: 'Hi' }, /blocked AI from messaging/);
  await rejects('create_group', { ...t, name: 'Sneaky', numbers: ['+15550000004'] }, /blocked AI from messaging/);
  assert.ok(!(await tool('list_chats', { account: 'business' })).some((chat) => chat.id === '15550000003@c.us'));
  assert.ok((await tool('list_chats', { account: 'temp' })).some((chat) => chat.id === '15550000003@c.us'));
  await rejects('read_messages', { account: 'business', chatId: '15550000003@c.us' }, /hidden this chat/);
  assert.equal((await tool('group_info', { account: 'business', chatId: '120000000000@g.us' })).members.length, 0);
  skill = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
  assert.match(skill, /2 blocklist entries are enforced/);
  assert.ok(!skill.includes('15550000004') && !skill.includes('15550000003'));
  const listed = await owner('dashboard');
  assert.equal(listed.blocklist.length, 2);
  await owner('remove_block', { id: listed.blocklist[0].id });
  assert.equal((await owner('dashboard')).blocklist.length, 1);

  // Access levels change immediately.
  await owner('update_account', { id: 'temp', access: 'read' });
  await rejects('send_message', { ...t, number: '+15550000007', text: 'Hi' }, /not allowed AI to send/);
  await owner('update_account', { id: 'temp', access: 'write' });
  await rejects('read_messages', { account: 'temp', chatId: '15550000003@c.us' }, /not allowed AI to read/);
  assert.ok((await tool('list_chats', { account: 'temp' })).length);
  await owner('update_account', { id: 'temp', access: 'off' });
  await rejects('list_chats', { account: 'temp' }, /not allowed AI to read/);
  assert.match(await readFile(join(skillDir, 'SKILL.md'), 'utf8'), /\| `temp` \| \+15550000005 \| No AI access \|/);
  assert.equal((await request('/owner', 'add_account', { label: 'Dup', number: '15550000005' }, 'Owner ' + ownerKey)).status, 409);

  // Owner settings reach the skill and new AI sessions; a per-account limit applies.
  await owner('update_settings', { ownerName: 'Alex', instructions: 'Never message after 9 pm.' });
  skill = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
  assert.match(skill, /The owner is \*\*Alex\*\*/);
  assert.match(skill, /## Alex's own rules[\s\S]*Never message after 9 pm\./);
  await owner('update_account', { id: 'temp', access: 'read_write', limit: 2 });
  assert.equal((await tool('send_message', { ...t, number: '+15550000010', text: 'One more' })).status, 'done');
  await rejects('send_message', { ...t, number: '+15550000011', text: 'Too many' }, /Safety limit reached: 2/);
  assert.equal((await request('/owner', 'update_account', { id: 'temp', limit: 0 }, 'Owner ' + ownerKey)).status, 400);

  // Export and import move everything except sessions.
  const exported = await owner('export');
  assert.equal(exported.app, 'whatsgate');
  await owner('update_settings', { ownerName: 'Changed' });
  assert.equal((await request('/owner', 'import', { data: { accounts: [] } }, 'Owner ' + ownerKey)).status, 400);
  assert.deepEqual(await owner('import', { data: exported }), { accounts: 3, blocklist: 1 });
  const restored = await owner('dashboard');
  assert.equal(restored.settings.ownerName, 'Alex');
  assert.deepEqual(restored.accounts.map((a) => a.id), ['personal', 'business', 'temp']);
  assert.equal(restored.accounts.find((a) => a.id === 'temp').limit, 2);
  await until(async () => (await tool('accounts')).accounts.every((account) => account.ready), 'accounts after import');

  // Adding and removing an account from the app.
  const extra = await owner('add_account', { label: 'Extra line', number: '+1 (555) 000-0006', access: 'read_write', caution: 'normal' });
  assert.equal(extra.id, 'extra-line');
  await until(async () => /QR/.test((await live('extra-line'))?.status), 'the new account QR');
  assert.ok((await owner('dashboard')).accounts.find((a) => a.id === 'extra-line').qr.startsWith('data:image/png'));
  await owner('remove_account', { id: 'extra-line' });
  assert.equal(await live('extra-line'), undefined);
  await until(async () => !existsSync(join(fixture, 'state', 'sessions', 'session-extra-line')), 'session removal');

  // Logout: the service survives, clears the old session, shows a new QR and alerts once.
  await control('logout', 'personal');
  await until(async () => /waiting for a QR scan/.test((await live('personal')).status), 'a new QR after logout');
  assert.ok(!existsSync(join(fixture, 'state', 'sessions', 'session-personal', 'linked')));
  await sleep(900);
  assert.deepEqual(await lines('notify-log'), ['Personal WhatsApp is logged out']);
  assert.equal((await live('business')).ready, true);
  await control('scan', 'personal');
  await until(async () => (await live('personal')).ready, 'the personal relink');

  // A silent stall restarts the connection and keeps the session.
  await control('stall', 'business');
  await until(async () => !(await live('business')).ready, 'stall detection');
  await until(async () => (await live('business')).ready, 'automatic reconnection');
  assert.equal((await tool('reconnect_account', { account: 'business' })).status, 'reconnecting');
  await until(async () => (await live('business')).ready, 'requested reconnection');

  // A mismatched phone blocks access and shows its number only in the app, which can adopt it.
  await control('wrong', 'business');
  await until(async () => /does not match/.test((await live('business')).status), 'mismatch detection');
  assert.ok(!JSON.stringify(await tool('accounts')).includes('15550000099'));
  await rejects('list_chats', { account: 'business' }, /does not match/);
  assert.equal((await owner('dashboard')).accounts.find((a) => a.id === 'business').linked, '15550000099');
  await owner('use_linked_number', { id: 'business' });
  await until(async () => (await live('business')).ready, 'adopting the linked number');
  assert.equal((await live('business')).number, '+15550000099');
  assert.ok(existsSync(join(fixture, 'state', 'sessions', 'session-business', 'linked')));
  assert.equal(gateway.exitCode, null);
  assert.match(await readFile(join(fixture, 'state', 'service.log'), 'utf8'), /business: ready/);
  console.log('PASS: access levels, blocklist, app accounts, skill sync, owner settings, per-account limits, export and import, actions, duplicate and rate limits, protected files, logout, stall and mismatch recovery (simulated WhatsApp).');
} finally {
  await client.close();
  if (gateway.exitCode === null && gateway.signalCode === null) {
    const exited = new Promise((resolve) => gateway.once('exit', resolve));
    gateway.kill();
    await exited;
  }
  await rm(sample, { force: true });
  await rm(fixture, { recursive: true, force: true, maxRetries: 5 });
}

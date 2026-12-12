import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Runs the real service against a simulated WhatsApp, with fast timings, on spare ports.
const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = await mkdtemp(join(tmpdir(), 'whatsgate-test-'));
const data = join(fixture, 'data');
const port = 48742;
const simPort = 48743;
const base = `http://127.0.0.1:${port}`;
const sample = join(fixture, 'sample.txt');

await writeFile(join(fixture, 'timing.mjs'), `export const timing = {
  tick: 100, retry: 100, maxRetry: 400, stuck: 5000, alertAfter: 600, step: 500,
  writeGap: 10, writeTimeout: 1000, rateWindow: 600000, rateLimit: 13, duplicateWindow: 120000,
};`);
await writeFile(join(fixture, 'notify.mjs'), `
  import { appendFileSync } from 'node:fs';
  import { join } from 'node:path';
  export const watchers = { count: 0 };
  export const notify = (title) => appendFileSync(join(process.env.SIM_DIR, 'notify-log'), title + '\\n');
  export const notifyApproval = (request) => notify('approval ' + request.tool);
`);
await writeFile(join(fixture, 'loader.mjs'), `
  const swap = { 'timing.mjs': ${JSON.stringify(pathToFileURL(join(fixture, 'timing.mjs')).href)}, 'notify.mjs': ${JSON.stringify(pathToFileURL(join(fixture, 'notify.mjs')).href)} };
  export function resolve(specifier, context, next) {
    if (specifier === 'whatsapp-web.js') return { url: ${JSON.stringify(pathToFileURL(join(root, 'test', 'fake-whatsapp.mjs')).href)}, shortCircuit: true };
    const name = specifier.split('/').pop();
    if (specifier.startsWith('./') && swap[name] && context.parentURL?.includes('/src/')) return { url: swap[name], shortCircuit: true };
    return next(specifier, context);
  }
`);
const { mkdir } = await import('node:fs/promises');
await mkdir(data, { recursive: true });
await writeFile(join(data, 'config.json'), JSON.stringify({
  accounts: [
    { id: 'personal', label: 'Personal', number: '15550000001', access: 'read', caution: 'strict', notes: '' },
    { id: 'business', label: 'Business', number: '15550000002', access: 'read_write', caution: 'strict', notes: 'Clients', limit: 14 },
    { id: 'temp', label: 'Temporary', number: '15550000005', access: 'read_write', caution: 'relaxed', notes: 'Agent number' },
  ],
  blocklist: [],
}));
const skillDir = join(fixture, 'skills', 'whatsgate');
await mkdir(join(fixture, 'skills'));

const env = {
  ...process.env, WHATSGATE_PORT: String(port), WHATSGATE_DATA: data, WHATSGATE_MODE: 'desktop', BRIDGE_SKILL_DIRS: skillDir,
  SIM_DIR: fixture, SIM_PORT: String(simPort), WHATSGATE_APPROVAL_WAIT: '2', NODE_NO_WARNINGS: '1',
};
const service = spawn(process.execPath, ['--experimental-loader', pathToFileURL(join(fixture, 'loader.mjs')).href, join(root, 'src', 'server.mjs')], {
  stdio: ['ignore', 'ignore', 'inherit'], env,
});

let ownerKey;
const ownerApi = (op, args = {}, headers = {}) => fetch(`${base}/api/owner`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Owner ' + ownerKey, ...headers }, body: JSON.stringify({ op, args }),
});
async function owner(op, args = {}) {
  const response = await ownerApi(op, args);
  const body = await response.json();
  assert.ok(response.ok, `${op}: ${body.error}`);
  return body;
}
const control = (command, name) => fetch(`http://127.0.0.1:${simPort}/${command}/${name}`);
async function until(check, label) {
  for (let remaining = 120; remaining > 0; remaining--) {
    if (await check().catch(() => false)) return;
    await sleep(50);
  }
  assert.fail('Timed out waiting for ' + label);
}
const lines = async (file) => (existsSync(join(fixture, file)) ? (await readFile(join(fixture, file), 'utf8')).trim().split('\n') : []);

async function mcpClient(key, headers = {}) {
  const client = new Client({ name: 'whatsgate-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}`, ...headers } } }));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { error: Boolean(result.isError), body: result.content[0].text };
  };
  return {
    client, call,
    tool: async (name, args) => { const { error, body } = await call(name, args); assert.ok(!error, `${name}: ${body}`); return JSON.parse(body); },
    rejects: async (name, args, pattern) => { const { error, body } = await call(name, args); assert.ok(error, `${name} should fail: ${body}`); assert.match(body, pattern); },
  };
}

const clients = [];
try {
  await until(() => fetch(`${base}/health`).then((r) => r.ok), 'the service');
  ownerKey = (await readFile(join(data, 'owner-key'), 'utf8')).trim();

  // ---- The app: sign-in and security basics ----
  const info = await (await fetch(`${base}/api/info`)).json();
  assert.equal(info.mode, 'desktop');
  assert.equal(info.authenticated, false);
  assert.equal((await fetch(`${base}/api/owner`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"op":"dashboard","args":{}}' })).status, 401);
  const http = await import('node:http');
  const rebound = await new Promise((done) => http.get({ host: '127.0.0.1', port, path: '/health', headers: { host: 'evil.example' } }, (res) => { res.resume(); done(res.statusCode); }));
  assert.equal(rebound, 403, 'other host names are refused (DNS rebinding)');
  assert.equal((await fetch(`${base}/auth/key`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"key":"nope"}' })).status, 403);
  const login = await fetch(`${base}/auth/key`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: ownerKey }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  const withCookie = (headers) => fetch(`${base}/api/owner`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: '{"op":"dashboard","args":{}}' });
  assert.equal((await withCookie({})).status, 401, 'cookie without the app header is refused');
  assert.equal((await withCookie({ 'x-whatsgate': '1', origin: 'http://evil.example' })).status, 401, 'cross-site requests are refused');
  assert.equal((await withCookie({ 'x-whatsgate': '1' })).status, 200);
  const page = await fetch(`${base}/`);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);

  // Accounts link by QR.
  let board = await owner('dashboard');
  assert.equal(board.accounts.length, 3);
  for (const name of ['business', 'personal', 'temp']) await control('scan', name);
  await until(async () => (await owner('dashboard')).accounts.every((account) => account.ready), 'all accounts');
  assert.deepEqual(await lines('notify-log'), []);

  // ---- AI connections and keys ----
  assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  const unauth = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer wg_wrong' }, body: '{}' });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get('www-authenticate'), /resource_metadata=".*oauth-protected-resource"/);

  const full = await owner('add_connection', { kind: 'claude-code', name: 'Tester', grants: { personal: 'full', business: 'full', temp: 'full' } });
  assert.match(full.key, /^wg_/);
  assert.ok(!JSON.stringify(await owner('dashboard')).includes(full.key), 'keys are never shown again');
  const ai = await mcpClient(full.key);
  clients.push(ai.client);
  const instructions = ai.client.getInstructions();
  assert.match(instructions, /You are connected as "Tester"/);
  assert.match(instructions, /personal: Personal, \+15550000001, your access: Read only, care: strict/);
  assert.match(instructions, /temp: Temporary, \+15550000005, your access: Read and send, care: relaxed, max 30 actions per 10 minutes\. Owner's notes: Agent number/);
  const tools = (await ai.client.listTools()).tools;
  const writers = tools.filter((t) => t.inputSchema.properties?.approvedBy);
  assert.equal(writers.length, 10);
  assert.deepEqual(writers[0].inputSchema.properties.account.enum, ['business', 'temp'], 'only accounts that allow sending');

  const approved = { approvedBy: 'user', approval: 'yes send it' };
  await ai.rejects('send_message', { account: 'personal', number: '+15550000004', text: 'x', ...approved }, /Invalid arguments|not allowed/);
  await ai.rejects('send_message', { account: 'business', number: '+15550000004', text: 'x' }, /Confirm with the user/);
  assert.deepEqual(await lines('call-log'), []);
  assert.equal((await ai.tool('list_chats', { account: 'personal', query: 'g.us' })).length, 1);
  assert.equal((await ai.tool('group_info', { account: 'business', chatId: '120000000000@g.us' })).members.length, 1);

  // A connection with no grants sees nothing.
  const none = await owner('add_connection', { kind: 'other', name: 'Nobody' });
  const nobody = await mcpClient(none.key);
  clients.push(nobody.client);
  const noneTools = (await nobody.client.listTools()).tools.map((t) => t.name);
  assert.ok(!noneTools.includes('send_message') && !noneTools.includes('read_messages'));
  assert.deepEqual((await nobody.tool('accounts')).accounts, []);
  assert.match(nobody.client.getInstructions(), /has not given this AI access to any account/);

  // ---- Sending: once, with duplicate, parallel and rate protection ----
  const b = { account: 'business', ...approved };
  const message = { ...b, number: '+15550000004', text: 'Fixture test message' };
  const parallel = await Promise.all([ai.call('send_message', message), ai.call('send_message', message)]);
  assert.deepEqual(parallel.map((r) => r.error).sort(), [false, true]);
  await ai.rejects('send_message', message, /already submitted/);
  assert.equal((await lines('call-log')).length, 1);
  assert.equal((await ai.tool('send_message', { ...message, repeat: true })).status, 'done');
  assert.equal((await ai.tool('send_message', { ...b, chatId: '120000000000@g.us', text: 'Group note' })).status, 'done');
  await ai.rejects('send_message', { ...b, text: 'No target' }, /exactly one/);
  const unclear = { ...b, chatId: '15550000003@c.us', text: 'unclear' };
  assert.equal((await ai.tool('send_message', unclear)).status, 'uncertain');
  await ai.rejects('send_message', unclear, /already submitted/);

  // Files: ordinary files and uploaded data send; Whatsgate's own secrets do not.
  await writeFile(sample, 'sample');
  assert.equal((await ai.tool('send_file', { ...b, number: '+15550000004', path: sample })).status, 'done');
  assert.equal((await ai.tool('send_file', { ...b, number: '+15550000004', data: Buffer.from('hello').toString('base64'), filename: 'note.txt' })).status, 'done');
  await writeFile(sample + '.env', 'sample');
  await ai.rejects('send_file', { ...b, number: '+15550000004', path: sample + '.env' }, /credential/);
  await rm(sample + '.env');

  // Messages and groups.
  const own = { ...b, chatId: '15550000003@c.us', messageId: 'true_15550000003@c.us_ABC' };
  assert.equal((await ai.tool('react_message', { ...own, emoji: '👍' })).status, 'done');
  assert.equal((await ai.tool('edit_message', { ...own, text: 'New' })).status, 'failed');
  assert.equal((await ai.tool('delete_message', { ...own, forEveryone: false })).status, 'done');
  assert.equal((await ai.tool('mark_chat_read', { ...b, chatId: own.chatId })).status, 'done');
  assert.equal((await ai.tool('join_group', { ...b, invite: 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv' })).status, 'done');
  assert.equal((await ai.tool('create_group', { ...b, name: 'Fixture', numbers: ['+15550000004'] })).status, 'done');
  const group = { ...b, chatId: '120000000000@g.us' };
  await ai.rejects('update_group_members', { ...group, change: 'remove', members: ['+15550000009'] }, /not in this group/);
  assert.equal((await ai.tool('update_group_members', { ...group, change: 'remove', members: ['+15550000003'] })).status, 'done');
  assert.equal((await ai.tool('leave_group', group)).status, 'done');
  assert.equal((await ai.tool('delete_message', { ...own, forEveryone: true })).status, 'uncertain');
  await ai.rejects('send_message', { ...b, number: '+15550000008', text: 'Over the limit' }, /Safety limit/);
  const history = await ai.tool('action_history', { limit: 50 });
  assert.ok(history.every((entry) => entry.status !== 'sending' && entry.connection === 'Tester'));

  // ---- Approvals: "ask before sending" and "ask every time" ----
  const asker = await owner('add_connection', { kind: 'chatgpt', name: 'Careful AI', grants: { business: 'ask_all', temp: 'ask_send', personal: 'read' } });
  const careful = await mcpClient(asker.key);
  clients.push(careful.client);
  assert.match(careful.client.getInstructions(), /temp: .*your access: Read; sends need the owner's approval/);
  // Reads on "ask_send" accounts are free, sends wait.
  assert.ok((await careful.tool('list_chats', { account: 'temp' })).length);
  const t = { account: 'temp' };
  const before = (await lines('call-log')).length;
  const waiting = await careful.tool('send_message', { ...t, number: '+15550000012', text: 'Needs approval' });
  assert.equal(waiting.status, 'waiting_for_owner');
  assert.equal((await lines('call-log')).length, before, 'nothing is sent before approval');
  assert.deepEqual((await lines('notify-log')).slice(-1), ['approval send_message']);
  board = await owner('dashboard');
  const pending = board.approvals.find((a) => a.id === waiting.requestId);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.summary.detail, 'Needs approval');
  assert.equal(board.pending, 1);
  assert.equal((await careful.tool('check_request', { requestId: waiting.requestId })).status, 'waiting_for_owner');
  await ai.rejects('check_request', { requestId: waiting.requestId }, /No such request/);
  const decided = await owner('decide', { id: waiting.requestId, approve: true });
  assert.equal(decided.status, 'approved');
  assert.equal((await lines('call-log')).length, before + 1, 'approval sends it');
  const checked = await careful.tool('check_request', { requestId: waiting.requestId });
  assert.equal(checked.result.status, 'done');
  assert.match((await owner('dashboard')).actions[0].approvedBy, /owner_app/);
  // Rejection.
  const second = await careful.tool('send_message', { ...t, number: '+15550000013', text: 'Reject me' });
  await owner('decide', { id: second.requestId, approve: false });
  assert.equal((await careful.tool('check_request', { requestId: second.requestId })).status, 'rejected');
  assert.equal((await ownerApi('decide', { id: second.requestId, approve: true })).status, 409);
  // Approval while the AI is still waiting returns the result directly.
  const live = careful.call('read_messages', { account: 'business', chatId: '15550000003@c.us' });
  await until(async () => (await owner('dashboard')).approvals.some((a) => a.status === 'pending' && a.tool === 'read_messages'), 'a read approval');
  const readRequest = (await owner('dashboard')).approvals.find((a) => a.status === 'pending' && a.tool === 'read_messages');
  await owner('decide', { id: readRequest.id, approve: true, minutes: 30 });
  const liveResult = await live;
  assert.ok(!liveResult.error, liveResult.body);
  assert.deepEqual(JSON.parse(liveResult.body), []);
  // "Approve for 30 minutes" lets further reads through without asking.
  assert.deepEqual(await careful.tool('read_messages', { account: 'business', chatId: '15550000003@c.us' }), []);
  // Changing the connection's levels clears those temporary approvals.
  await owner('update_connection', { id: asker.connection.id, grants: { business: 'ask_all' } });
  assert.equal((await careful.tool('read_messages', { account: 'business', chatId: '15550000003@c.us' })).status, 'waiting_for_owner');
  await owner('update_connection', { id: asker.connection.id, grants: { business: 'off' } });
  await careful.rejects('read_messages', { account: 'business', chatId: '15550000003@c.us' }, /Invalid arguments|not allowed/);

  // ---- REST API for agents without MCP ----
  const rest = (path, value, key = full.key) => fetch(`${base}/api/v1/${path}`, {
    method: value === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: value === undefined ? undefined : JSON.stringify(value),
  });
  assert.ok((await (await rest('tools')).json()).some((t) => t.name === 'send_message'));
  assert.equal((await (await rest('tools/accounts', {})).json()).accounts.length, 3);
  assert.equal((await rest('tools/read_messages', { account: 'business', chatId: '15550000003@c.us', extra: 1 })).status, 400);
  assert.match(await (await rest('skill')).text(), /You are connected|Current setup/);
  assert.equal((await rest('tools', undefined, 'wg_bad')).status, 401);

  // ---- OAuth sign-in (how ChatGPT and Claude.ai connect) ----
  const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(meta.token_endpoint, `${base}/oauth/token`);
  assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);
  const resourceMeta = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
  assert.equal(resourceMeta.resource, `${base}/mcp`);
  assert.equal((await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) })).status, 400);
  const registered = await (await fetch(`${base}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] }),
  })).json();
  assert.match(registered.client_id, /^wgc_/);
  const verifier = 'v'.repeat(64);
  const query = {
    response_type: 'code', client_id: registered.client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'xyz',
  };
  assert.equal((await fetch(`${base}/oauth/authorize?${new URLSearchParams(query)}`)).status, 200);
  const request = await owner('oauth_request', { query });
  assert.equal(request.kind, 'chatgpt');
  assert.equal((await ownerApi('oauth_request', { query: { ...query, redirect_uri: 'https://evil.example/' } })).status, 400);
  const denied = await owner('oauth_consent', { query, approve: false });
  assert.match(denied.redirect, /error=access_denied&?.*|state=xyz/);
  const consent = await owner('oauth_consent', { query, approve: true, grants: { temp: 'full' } });
  const code = new URL(consent.redirect).searchParams.get('code');
  assert.equal(new URL(consent.redirect).searchParams.get('state'), 'xyz');
  const token = async (params) => fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  assert.equal((await token({ grant_type: 'authorization_code', code, client_id: registered.client_id, code_verifier: 'wrong'.repeat(10), redirect_uri: query.redirect_uri })).status, 400);
  const consent2 = await owner('oauth_consent', { query, approve: true, grants: { temp: 'full' } });
  const code2 = new URL(consent2.redirect).searchParams.get('code');
  const tokens = await (await token({ grant_type: 'authorization_code', code: code2, client_id: registered.client_id, code_verifier: verifier, redirect_uri: query.redirect_uri })).json();
  assert.match(tokens.access_token, /^wga_/);
  assert.equal((await token({ grant_type: 'authorization_code', code: code2, client_id: registered.client_id, code_verifier: verifier })).status, 400, 'codes work once');
  const oauthAi = await mcpClient(tokens.access_token);
  clients.push(oauthAi.client);
  assert.deepEqual((await oauthAi.tool('accounts')).accounts.map((a) => a.id), ['temp']);
  const refreshed = await (await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: registered.client_id })).json();
  assert.match(refreshed.access_token, /^wga_/);
  assert.equal((await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: registered.client_id })).status, 400, 'refresh tokens rotate');
  const oauthConnection = (await owner('dashboard')).connections.find((c) => c.auth === 'oauth');
  assert.equal(oauthConnection.kind, 'chatgpt');
  await owner('remove_connection', { id: oauthConnection.id });
  assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${refreshed.access_token}` }, body: '{}' })).status, 401, 'removing a connection revokes its tokens');

  // ---- Local stdio relay (for AI apps without remote MCP) ----
  const relay = new Client({ name: 'relay-test', version: '1.0.0' });
  await relay.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'src', 'mcp.mjs'), '--url', base, '--key', full.key], env: { ...process.env, NODE_NO_WARNINGS: '1' } }));
  clients.push(relay);
  assert.match(relay.getInstructions(), /Tester/);
  assert.equal(JSON.parse((await relay.callTool({ name: 'accounts', arguments: {} })).content[0].text).accounts.length, 3);

  // ---- Blocklist ----
  await owner('add_block', { target: '+1 555 000 0004', name: 'Never', scope: 'all', block: 'send' });
  await owner('add_block', { target: '15550000003', scope: 'business', block: 'read' });
  const tt = { account: 'temp', ...approved };
  await ai.rejects('send_message', { ...tt, number: '+15550000004', text: 'Hi' }, /blocked AI from messaging/);
  await ai.rejects('create_group', { ...tt, name: 'Sneaky', numbers: ['+15550000004'] }, /blocked AI from messaging/);
  assert.ok(!(await ai.tool('list_chats', { account: 'business' })).some((chat) => chat.id === '15550000003@c.us'));
  assert.ok((await ai.tool('list_chats', { account: 'temp' })).some((chat) => chat.id === '15550000003@c.us'));
  await ai.rejects('read_messages', { account: 'business', chatId: '15550000003@c.us' }, /hidden this chat/);
  const listed = await owner('dashboard');
  assert.equal(listed.blocklist.length, 2);
  await owner('remove_block', { id: listed.blocklist[0].id });

  // ---- The account ceiling applies to every connection immediately ----
  await owner('update_account', { id: 'temp', access: 'read' });
  await ai.rejects('send_message', { ...tt, number: '+15550000007', text: 'Hi' }, /not allowed|Invalid arguments/);
  await owner('update_account', { id: 'temp', access: 'off' });
  await ai.rejects('list_chats', { account: 'temp' }, /not allowed|Invalid arguments/);
  assert.equal((await ownerApi('add_account', { label: 'Dup', number: '15550000005' })).status, 409);

  // ---- Owner settings, skill and export ----
  await owner('update_settings', { ownerName: 'Alex', instructions: 'Never message after 9 pm.' });
  const skill = (await owner('skill', { id: full.connection.id })).text;
  assert.match(skill, /The owner is \*\*Alex\*\*/);
  assert.match(skill, /## Alex's own rules[\s\S]*Never message after 9 pm\./);
  assert.match(skill, /check_request/);
  await owner('update_account', { id: 'temp', access: 'read_write', limit: 2 });
  const exported = await owner('export');
  assert.equal(exported.app, 'whatsgate');
  assert.ok(!JSON.stringify(exported).includes('keyHash'), 'exports never contain keys');
  await owner('update_settings', { ownerName: 'Changed' });
  assert.equal((await ownerApi('import', { data: { accounts: [] } })).status, 400);
  assert.deepEqual(await owner('import', { data: exported }), { accounts: 3, blocklist: 1 });
  assert.equal((await owner('dashboard')).settings.ownerName, 'Alex');

  // ---- Owner password and remote access rules ----
  assert.equal((await ownerApi('tunnel_start', { provider: 'quick' })).status, 400, 'remote access needs a password');
  await owner('set_password', { password: 'correct horse battery' });
  assert.equal((await ownerApi('set_password', { current: 'wrong', password: 'another password' })).status, 403);
  const pw = (password) => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal((await pw('nope')).status, 403);
  assert.equal((await pw('correct horse battery')).status, 200);

  // ---- Connection recovery ----
  const extra = await owner('add_account', { label: 'Extra line', number: '+1 (555) 000-0006', access: 'read_write', caution: 'normal' });
  assert.equal(extra.id, 'extra-line');
  await until(async () => (await owner('dashboard')).accounts.find((a) => a.id === 'extra-line')?.qr?.startsWith('data:image/png'), 'the new account QR');
  await owner('remove_account', { id: 'extra-line' });
  await until(async () => !existsSync(join(data, 'sessions', 'session-extra-line')), 'session removal');
  const status = async (id) => (await owner('dashboard')).accounts.find((a) => a.id === id);
  await until(async () => (await status('personal')).ready, 'personal after import');
  await control('logout', 'personal');
  await until(async () => /waiting for a QR scan/.test((await status('personal')).status), 'a new QR after logout');
  await sleep(900);
  assert.ok((await lines('notify-log')).includes('Personal WhatsApp is logged out'));
  await control('scan', 'personal');
  await until(async () => (await status('personal')).ready, 'the personal relink');
  await control('stall', 'business');
  await until(async () => !(await status('business')).ready, 'stall detection');
  await until(async () => (await status('business')).ready, 'automatic reconnection');
  await control('wrong', 'business');
  await until(async () => /does not match/.test((await status('business')).status), 'mismatch detection');
  await owner('use_linked_number', { id: 'business' });
  await until(async () => (await status('business')).ready, 'adopting the linked number');
  assert.equal(service.exitCode, null);
  console.log('PASS: sign-in and cookies, AI connections and keys, per-connection access, approvals (approve, reject, timed), REST, OAuth with PKCE and rotation, stdio relay, blocklist, account ceilings, skill, export and import, password, recovery (simulated WhatsApp).');
} finally {
  for (const client of clients) await client.close().catch(() => {});
  if (service.exitCode === null && service.signalCode === null) {
    const exited = new Promise((resolve) => service.once('exit', resolve));
    service.kill();
    await exited;
  }
  await rm(fixture, { recursive: true, force: true, maxRetries: 5 });
}

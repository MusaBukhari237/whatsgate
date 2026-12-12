import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fail, log, mode, state } from './common.mjs';

// Owner sign-in, sessions, OAuth tokens and remote-access secrets. Never exported, never shown to AI.
const path = join(state, 'auth.json');
const data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
data.sessions ??= {};
data.clients ??= {};
data.tokens ??= {};
data.secrets ??= {};

let saveTimer;
export function saveAuth() {
  clearTimeout(saveTimer);
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}
const hash = (value) => createHash('sha256').update(String(value)).digest('hex');
export function equal(left, right) {
  const digest = (value) => createHash('sha256').update(String(value)).digest();
  return timingSafeEqual(digest(left), digest(right));
}
export const random = (bytes = 32) => randomBytes(bytes).toString('base64url');

function secretFile(file) {
  const target = join(state, file);
  try { writeFileSync(target, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return readFileSync(target, 'utf8').trim();
}
// The desktop app opens with this key, so it needs no password on the owner's own PC.
export const ownerKey = secretFile('owner-key');

// ---- Owner password ----
export const hasPassword = () => Boolean(data.password);

export function setPassword(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) {
    throw fail(400, 'Use a password of at least 10 characters.');
  }
  const salt = randomBytes(16).toString('hex');
  data.password = { salt, hash: scryptSync(password, salt, 64, { N: 16384 }).toString('hex') };
  // A new password signs out every other browser.
  data.sessions = {};
  saveAuth();
}

export function checkPassword(password) {
  if (!data.password || typeof password !== 'string' || password.length > 200) return false;
  const attempt = scryptSync(password, data.password.salt, 64, { N: 16384 });
  return timingSafeEqual(attempt, Buffer.from(data.password.hash, 'hex'));
}

// First run on a server: whoever holds this code (printed in the server log) creates the password.
let setupCode;
export function getSetupCode() {
  if (hasPassword() || mode !== 'server') return undefined;
  setupCode ??= process.env.WHATSGATE_SETUP_CODE?.trim() || secretFile('setup-code').slice(0, 12).toUpperCase();
  return setupCode;
}

// Slows down password guessing: 5 failures per address in 10 minutes, 30 overall.
const failures = new Map();
export function loginAllowed(address) {
  const now = Date.now();
  for (const [key, times] of failures) failures.set(key, times.filter((t) => now - t < 10 * 60_000));
  const mine = failures.get(address)?.length ?? 0;
  const all = [...failures.values()].reduce((sum, times) => sum + times.length, 0);
  return mine < 5 && all < 30;
}
export function loginFailed(address) {
  failures.set(address, [...(failures.get(address) ?? []), Date.now()]);
  log(`owner sign-in failed from ${address}`);
}

// ---- Owner sessions (cookie) ----
const sessionDays = 30;
export function createSession(label) {
  const token = random();
  data.sessions[hash(token)] = { created: Date.now(), expires: Date.now() + sessionDays * 86_400_000, label: String(label).slice(0, 80) };
  saveAuth();
  return { token, maxAge: sessionDays * 86_400 };
}
export function validSession(token) {
  if (!token) return false;
  const session = data.sessions[hash(token)];
  if (!session) return false;
  if (session.expires < Date.now()) { delete data.sessions[hash(token)]; saveAuth(); return false; }
  return true;
}
export function endSession(token) {
  if (token) { delete data.sessions[hash(token)]; saveAuth(); }
}
export function endAllSessions() { data.sessions = {}; saveAuth(); }

// ---- OAuth 2.1 for AI apps that connect by signing in (ChatGPT, Claude.ai) ----
export function registerClient(input) {
  const uris = input?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10) throw fail(400, 'invalid_redirect_uri');
  for (const uri of uris) {
    let url;
    try { url = new URL(uri); } catch { throw fail(400, 'invalid_redirect_uri'); }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    // https anywhere, http only on this machine, or an app's own scheme (such as cursor://).
    if (url.protocol === 'http:' && !loopback) throw fail(400, 'invalid_redirect_uri');
    if (['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:'].includes(url.protocol)) throw fail(400, 'invalid_redirect_uri');
    if (url.hash) throw fail(400, 'invalid_redirect_uri');
  }
  // Clients that never finished signing in are forgotten after a day.
  const now = Date.now();
  for (const [id, client] of Object.entries(data.clients)) {
    if (!client.used && now - client.created > 86_400_000) delete data.clients[id];
  }
  if (Object.keys(data.clients).length >= 300) throw fail(429, 'Too many registered apps.');
  const id = 'wgc_' + random(18);
  const client = {
    id, created: now, redirectUris: uris.map(String),
    name: String(input.client_name ?? 'AI app').slice(0, 80),
    uri: typeof input.client_uri === 'string' ? input.client_uri.slice(0, 200) : undefined,
  };
  let secret;
  if (input.token_endpoint_auth_method && input.token_endpoint_auth_method !== 'none') {
    secret = random();
    client.secretHash = hash(secret);
    client.authMethod = input.token_endpoint_auth_method === 'client_secret_basic' ? 'client_secret_basic' : 'client_secret_post';
  }
  data.clients[id] = client;
  saveAuth();
  return {
    client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name: client.name,
    redirect_uris: client.redirectUris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    token_endpoint_auth_method: client.authMethod ?? 'none',
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
  };
}
export const oauthClient = (id) => (typeof id === 'string' ? data.clients[id] : undefined);
export function checkClientSecret(client, secret) {
  if (!client.secretHash) return true;
  return typeof secret === 'string' && equal(hash(secret), client.secretHash);
}
export function markClientUsed(id) { if (data.clients[id]) { data.clients[id].used = true; saveAuth(); } }

const codes = new Map();
export function issueCode(details) {
  const code = random();
  codes.set(hash(code), { ...details, expires: Date.now() + 5 * 60_000 });
  return code;
}
export function redeemCode(code) {
  const key = hash(code ?? '');
  const entry = codes.get(key);
  codes.delete(key);
  if (!entry || entry.expires < Date.now()) return undefined;
  return entry;
}

const accessSeconds = 3600;
const refreshDays = 60;
export function issueTokens(connectionId, clientId) {
  const access = 'wga_' + random();
  const refresh = 'wgr_' + random();
  const now = Date.now();
  for (const [key, token] of Object.entries(data.tokens)) if (token.expires < now) delete data.tokens[key];
  data.tokens[hash(access)] = { type: 'access', connection: connectionId, client: clientId, expires: now + accessSeconds * 1000 };
  data.tokens[hash(refresh)] = { type: 'refresh', connection: connectionId, client: clientId, expires: now + refreshDays * 86_400_000 };
  saveAuth();
  return { access_token: access, token_type: 'Bearer', expires_in: accessSeconds, refresh_token: refresh, scope: 'whatsgate' };
}
export function useRefreshToken(refresh, clientId) {
  const key = hash(refresh ?? '');
  const token = data.tokens[key];
  if (!token || token.type !== 'refresh' || token.expires < Date.now() || token.client !== clientId) return undefined;
  // Refresh tokens rotate: each one works once.
  delete data.tokens[key];
  return token.connection;
}
export function connectionForAccessToken(access) {
  if (typeof access !== 'string' || !access.startsWith('wga_')) return undefined;
  const token = data.tokens[hash(access)];
  if (!token || token.type !== 'access' || token.expires < Date.now()) return undefined;
  return token.connection;
}
export function revokeConnectionTokens(connectionId) {
  for (const [key, token] of Object.entries(data.tokens)) if (token.connection === connectionId) delete data.tokens[key];
  saveAuth();
}

// ---- Remote-access secrets (ngrok authtoken, Cloudflare tunnel token) ----
export const getSecret = (name) => data.secrets[name];
export function setSecret(name, value) {
  if (value) data.secrets[name] = value; else delete data.secrets[name];
  saveAuth();
}
export const hasSecret = (name) => Boolean(data.secrets[name]);

if (!existsSync(path)) saveAuth();

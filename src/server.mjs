import http from 'node:http';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { accounts, monitor, recheck, reconnect, summary, syncAccounts } from './accounts.mjs';
import { decide, events, list as approvalList, pendingCount, revokeAllowances } from './approvals.mjs';
import {
  checkClientSecret, checkPassword, createSession, endAllSessions, endSession, equal, getSetupCode, hasPassword, hasSecret,
  issueCode, issueTokens, loginAllowed, loginFailed, markClientUsed, oauthClient, ownerKey, redeemCode, registerClient,
  revokeConnectionTokens, setPassword, useRefreshToken, validSession, connectionForAccessToken,
} from './auth.mjs';
import { bind, configuredPublicUrl, fail, localHosts, localUrl, log, mode, port, root, version } from './common.mjs';
import {
  accessLevels, addAccount, addBlock, addConnection, blockModes, cautionLevels, config, connectionById, connectionForKey,
  connectionKinds, exportConfig, grantLevels, importConfig, publicConnection, regenerateKey, removeAccount, removeBlock,
  removeConnection, skillSync, skillText, syncSkills, touchConnection, updateAccount, updateConnection, updateSettings,
} from './config.mjs';
import { connectLocal, localApps } from './connect.mjs';
import { handleMcp } from './mcp-http.mjs';
import { watchers } from './notify.mjs';
import { history } from './operations.mjs';
import { runTool, toolsFor } from './tools.mjs';
import * as tunnel from './tunnel.mjs';

syncSkills();
const allowedHosts = (process.env.WHATSGATE_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

// ---- Request helpers ----
function hostAllowed(host) {
  if (!host) return false;
  host = host.toLowerCase();
  if (localHosts.includes(host) || allowedHosts.includes(host) || allowedHosts.includes('*')) return true;
  if (configuredPublicUrl && new URL(configuredPublicUrl).host === host) return true;
  if (tunnel.tunnelHost() === host || (config.tunnel.hostname && config.tunnel.hostname === host)) return true;
  // A server behind a reverse proxy without a configured address accepts the proxy's host names.
  return mode === 'server' && !configuredPublicUrl;
}

function baseUrl(req) {
  const host = (req.headers.host ?? '').toLowerCase();
  if (localHosts.includes(host)) return localUrl;
  if (configuredPublicUrl) return configuredPublicUrl;
  if (tunnel.status.url && tunnel.tunnelHost() === host) return tunnel.status.url;
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() || 'http';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}
// The address AI apps should use from elsewhere, if there is one.
function publicUrl(req) {
  if (configuredPublicUrl) return configuredPublicUrl;
  if (tunnel.status.state === 'on' && tunnel.status.url) return tunnel.status.url;
  if (mode === 'server' && req) return baseUrl(req);
  return undefined;
}

const cookies = (req) => Object.fromEntries(String(req.headers.cookie ?? '').split(';').map((part) => {
  const index = part.indexOf('=');
  return index < 0 ? [part.trim(), ''] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
}));
const secure = (req) => String(req.headers['x-forwarded-proto'] ?? '').startsWith('https') || baseUrl(req).startsWith('https');
const clientAddress = (req) => String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();

function setSessionCookie(req, res, label) {
  const { token, maxAge } = createSession(label);
  res.setHeader('Set-Cookie', `wg_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`);
}

function ownerAuthed(req) {
  const auth = req.headers.authorization ?? '';
  if (auth.startsWith('Owner ')) return equal(auth.slice(6), ownerKey);
  if (!validSession(cookies(req).wg_session)) return false;
  // Cookie requests must come from this app's own pages.
  if (req.method !== 'GET') {
    if (req.headers['x-whatsgate'] !== '1') return false;
    if (req.headers.origin && req.headers.origin !== new URL(baseUrl(req)).origin) return false;
  }
  return true;
}

async function body(req, max = 1_000_000) {
  req.setEncoding('utf8');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > max) throw fail(413, 'Request too large.');
  }
  return raw;
}
async function json(req, max) {
  const type = String(req.headers['content-type'] ?? '');
  if (!type.startsWith('application/json')) throw fail(415, 'Expected JSON.');
  try { return JSON.parse(await body(req, max) || '{}'); } catch (error) { throw error.status ? error : fail(400, 'Invalid JSON.'); }
}
async function formOrJson(req) {
  const type = String(req.headers['content-type'] ?? '');
  const raw = await body(req, 100_000);
  if (type.startsWith('application/json')) { try { return JSON.parse(raw); } catch { throw fail(400, 'invalid_request'); } }
  return Object.fromEntries(new URLSearchParams(raw));
}
function send(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(value));
}

// ---- Owner operations (the app) ----
async function accountList() {
  const status = summary();
  return Promise.all(config.accounts.map(async (settings) => {
    const account = accounts[settings.id];
    return {
      ...settings, ...status[settings.id],
      phase: account?.phase ?? 'setup',
      linked: account?.phase === 'wrong_number' ? account.linkedNumber : undefined,
      qr: account?.qr ? await QRCode.toDataURL(account.qr, { width: 280, margin: 2 }) : undefined,
    };
  }));
}

function connectionView(connection) {
  return { ...publicConnection(connection), tools: toolsFor(connection).length };
}

async function dashboard(req) {
  return {
    version, mode, hasPassword: hasPassword(), publicUrl: publicUrl(req), appUrl: baseUrl(req),
    accounts: await accountList(), blocklist: config.blocklist,
    connections: config.connections.map(connectionView),
    approvals: approvalList(), pending: pendingCount(),
    actions: history(50), skillSync, settings: config.settings,
    tunnel: { ...tunnel.status, provider: config.tunnel.provider, hostname: config.tunnel.hostname, autoStart: config.tunnel.autoStart, ngrokToken: hasSecret('ngrokToken'), cloudflareToken: hasSecret('cloudflareToken') },
    options: {
      access: accessLevels, caution: cautionLevels, block: blockModes, kinds: connectionKinds,
      grants: Object.fromEntries(Object.entries(grantLevels).map(([id, level]) => [id, { label: level.label, hint: level.hint }])),
      providers: Object.fromEntries(Object.entries(tunnel.providers).map(([id, p]) => [id, { label: p.label, permanent: p.permanent }])),
    },
  };
}

function kindFromClient(name) {
  if (/chatgpt|openai/i.test(name)) return 'chatgpt';
  if (/claude/i.test(name)) return 'claude-ai';
  if (/grok|xai/i.test(name)) return 'grok';
  return 'other';
}

function checkAuthorizeRequest(query) {
  const client = oauthClient(query.client_id);
  if (!client) throw fail(400, 'This app is not registered with Whatsgate. Remove the connector in the AI app and add it again.');
  const redirectUri = query.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) throw fail(400, 'The app sent an unknown return address.');
  if (query.response_type !== 'code') throw fail(400, 'Unsupported response type.');
  if (!query.code_challenge || query.code_challenge_method !== 'S256') throw fail(400, 'The app must use PKCE (S256).');
  return { client, redirectUri };
}

async function owner(req, op, args) {
  switch (op) {
    case 'dashboard': return dashboard(req);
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
    // AI connections
    case 'add_connection': return addConnection(args);
    case 'update_connection': {
      const connection = updateConnection(args);
      revokeAllowances(connection.id);
      return connection;
    }
    case 'regenerate_key': return regenerateKey(args.id);
    case 'remove_connection': revokeConnectionTokens(args.id); revokeAllowances(args.id); removeConnection(args.id); return { ok: true };
    case 'skill': {
      const connection = connectionById(args.id);
      if (!connection) throw fail(404, 'AI connection not found.');
      return { text: skillText(connection) };
    }
    case 'local_apps': return localApps();
    case 'connect_local': return connectLocal(args.app, args.grants);
    case 'decide': return decide(args.id, args.approve === true, args.minutes);
    // Owner sign-in
    case 'set_password': {
      if (hasPassword() && !checkPassword(args.current)) throw fail(403, 'Your current password is wrong.');
      setPassword(args.password);
      return { ok: true };
    }
    case 'sign_out_everywhere': endAllSessions(); return { ok: true };
    // Remote access
    case 'tunnel_start': return tunnel.start(args);
    case 'tunnel_stop': return tunnel.stop();
    case 'tunnel_tools': return tunnel.tools();
    // OAuth sign-in from an AI app
    case 'oauth_request': {
      const { client, redirectUri } = checkAuthorizeRequest(args.query ?? {});
      const existing = config.connections.find((c) => c.oauthClient === client.id);
      return { clientName: client.name, redirectHost: new URL(redirectUri).host || redirectUri, kind: kindFromClient(client.name), existing: existing ? connectionView(existing) : undefined };
    }
    case 'oauth_consent': {
      const query = args.query ?? {};
      const { client, redirectUri } = checkAuthorizeRequest(query);
      const target = new URL(redirectUri);
      if (query.state) target.searchParams.set('state', query.state);
      if (args.approve !== true) {
        target.searchParams.set('error', 'access_denied');
        return { redirect: target.href };
      }
      let connection = config.connections.find((c) => c.oauthClient === client.id);
      if (connection) updateConnection({ id: connection.id, grants: args.grants, name: args.name });
      else connection = connectionById(addConnection({ kind: args.kind ?? kindFromClient(client.name), name: args.name || client.name, grants: args.grants }, { oauthClient: client.id }).connection.id);
      markClientUsed(client.id);
      const code = issueCode({ client: client.id, redirectUri, challenge: query.code_challenge, connection: connection.id });
      target.searchParams.set('code', code);
      target.searchParams.set('iss', baseUrl(req));
      return { redirect: target.href };
    }
    default: throw fail(404, 'Unknown owner operation.');
  }
}

// ---- AI requests ----
function bearer(req) {
  const header = String(req.headers.authorization ?? '').trim();
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : (header && !header.includes(' ') ? header : String(req.headers['x-api-key'] ?? ''));
}
function agentConnection(req) {
  const token = bearer(req);
  const connection = connectionForKey(token) ?? connectionById(connectionForAccessToken(token));
  if (connection) touchConnection(connection);
  return connection;
}
function unauthorized(req, res) {
  const metadata = `${baseUrl(req)}/.well-known/oauth-protected-resource`;
  send(res, 401, { error: 'unauthorized', error_description: 'Use an API key from the Whatsgate app (Authorization: Bearer wg_...) or sign in with OAuth.' },
    { 'WWW-Authenticate': `Bearer resource_metadata="${metadata}"` });
}

function oauthMetadata(req) {
  const base = baseUrl(req);
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: ['whatsgate'],
    service_documentation: 'https://github.com/MusaBukhari237/whatsgate',
  };
}

function tokenEndpoint(req, params) {
  let clientId = params.client_id;
  let secret = params.client_secret;
  const basic = /^Basic\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
  if (basic) {
    const [id, pass] = Buffer.from(basic[1], 'base64').toString().split(':');
    clientId = decodeURIComponent(id ?? '');
    secret = decodeURIComponent(pass ?? '');
  }
  const client = oauthClient(clientId);
  if (!client || !checkClientSecret(client, secret)) throw Object.assign(fail(401, 'invalid_client'), { oauth: true });
  if (params.grant_type === 'authorization_code') {
    const entry = redeemCode(params.code);
    const challenge = createHash('sha256').update(String(params.code_verifier ?? '')).digest('base64url');
    if (!entry || entry.client !== client.id || (params.redirect_uri && entry.redirectUri !== params.redirect_uri) || entry.challenge !== challenge) {
      throw Object.assign(fail(400, 'invalid_grant'), { oauth: true });
    }
    if (!connectionById(entry.connection)) throw Object.assign(fail(400, 'invalid_grant'), { oauth: true });
    return issueTokens(entry.connection, client.id);
  }
  if (params.grant_type === 'refresh_token') {
    const connectionId = useRefreshToken(params.refresh_token, client.id);
    if (!connectionId || !connectionById(connectionId)) throw Object.assign(fail(400, 'invalid_grant'), { oauth: true });
    return issueTokens(connectionId, client.id);
  }
  throw Object.assign(fail(400, 'unsupported_grant_type'), { oauth: true });
}

// ---- Static app ----
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-maskable.png': ['icon-maskable.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/favicon.ico': ['icon.ico', 'image/x-icon'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/fonts/outfit.woff2': ['fonts/outfit.woff2', 'font/woff2'],
};
// Pictures for the app: only plain names from web/art.
for (const [folder, ext, type] of [['art', 'webp', 'image/webp'], ['logos', 'svg', 'image/svg+xml']]) {
  for (const file of readdirSync(join(root, 'web', folder))) {
    if (new RegExp(`^[a-z0-9-]+\\.${ext}$`).test(file)) staticFiles[`/${folder}/${file}`] = [`${folder}/${file}`, type];
  }
}
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, x-api-key', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'mcp-session-id, www-authenticate' };
const corsPaths = (path) => path === '/mcp' || path.startsWith('/.well-known/') || path.startsWith('/api/v1/') || path === '/oauth/token' || path === '/oauth/register';

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const url = new URL(req.url ?? '/', 'http://local');
  const path = url.pathname;
  try {
    if (!hostAllowed(req.headers.host)) throw fail(403, 'Invalid host.');
    if (corsPaths(path)) {
      for (const [key, value] of Object.entries(cors)) res.setHeader(key, value);
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    }

    // App pages
    if (req.method === 'GET' && (Object.hasOwn(staticFiles, path) || path === '/oauth/authorize')) {
      const [file, type] = staticFiles[path] ?? staticFiles['/'];
      res.setHeader('Content-Type', type);
      if (type.startsWith('text/html')) {
        res.setHeader('Content-Security-Policy', csp);
        res.setHeader('X-Frame-Options', 'DENY');
      }
      if (type.startsWith('image/') || type.startsWith('font/')) res.setHeader('Cache-Control', 'public, max-age=604800');
      res.end(readFileSync(join(root, 'web', file)));
      return;
    }
    if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true, version });
    if (req.method === 'GET' && path === '/api/info') {
      return send(res, 200, {
        app: 'whatsgate', version, mode, hasPassword: hasPassword(), needsSetup: mode === 'server' && !hasPassword(),
        authenticated: ownerAuthed(req), publicUrl: publicUrl(req),
      });
    }

    // Owner sign-in
    if (req.method === 'POST' && path.startsWith('/auth/')) {
      const input = await json(req);
      if (req.headers.origin && req.headers.origin !== new URL(baseUrl(req)).origin) throw fail(403, 'Invalid origin.');
      const address = clientAddress(req);
      if (path === '/auth/login') {
        if (!loginAllowed(address)) throw fail(429, 'Too many attempts. Wait 10 minutes.');
        if (!checkPassword(input.password)) { loginFailed(address); throw fail(403, 'Wrong password.'); }
        setSessionCookie(req, res, 'password');
        return send(res, 200, { ok: true });
      }
      if (path === '/auth/key') {
        if (!loginAllowed(address)) throw fail(429, 'Too many attempts. Wait 10 minutes.');
        if (typeof input.key !== 'string' || !equal(input.key, ownerKey)) { loginFailed(address); throw fail(403, 'This app link is out of date. Open Whatsgate again from the Start menu.'); }
        setSessionCookie(req, res, 'desktop');
        return send(res, 200, { ok: true });
      }
      if (path === '/auth/setup') {
        const code = getSetupCode();
        if (!code) throw fail(409, 'Whatsgate is already set up. Sign in instead.');
        if (!loginAllowed(address)) throw fail(429, 'Too many attempts. Wait 10 minutes.');
        if (typeof input.code !== 'string' || !equal(input.code.trim().toUpperCase(), code)) { loginFailed(address); throw fail(403, 'That setup code is wrong. Find it in the server log.'); }
        setPassword(input.password);
        log('owner password created');
        setSessionCookie(req, res, 'setup');
        return send(res, 200, { ok: true });
      }
      if (path === '/auth/logout') {
        endSession(cookies(req).wg_session);
        res.setHeader('Set-Cookie', 'wg_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
        return send(res, 200, { ok: true });
      }
      throw fail(404, 'Route unavailable.');
    }

    // Owner app API
    if (path === '/api/owner/events' && req.method === 'GET') {
      if (!ownerAuthed(req)) throw fail(401, 'Sign in first.');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const notifying = url.searchParams.get('notify') === '1';
      if (notifying) watchers.count++;
      const push = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
      events.on('change', push);
      push({ type: 'hello', pending: pendingCount() });
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => { clearInterval(ping); events.off('change', push); if (notifying) watchers.count--; });
      return;
    }
    if (path === '/api/owner' && req.method === 'POST') {
      if (!ownerAuthed(req)) throw fail(401, mode === 'desktop' && !hasPassword() ? 'Open Whatsgate from the Start menu.' : 'Sign in first.');
      const input = await json(req, 5_000_000);
      if (!input || typeof input.args !== 'object' || !input.args) throw fail(400, 'Expected operation arguments.');
      return send(res, 200, await owner(req, input.op, input.args) ?? { ok: true });
    }

    // OAuth for AI apps
    if (req.method === 'GET' && (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')) {
      return send(res, 200, { resource: `${baseUrl(req)}/mcp`, authorization_servers: [baseUrl(req)], bearer_methods_supported: ['header'], scopes_supported: ['whatsgate'], resource_name: 'Whatsgate' });
    }
    if (req.method === 'GET' && (path.startsWith('/.well-known/oauth-authorization-server') || path.startsWith('/.well-known/openid-configuration'))) {
      return send(res, 200, oauthMetadata(req));
    }
    if (req.method === 'POST' && path === '/oauth/register') {
      try { return send(res, 201, registerClient(await json(req, 50_000))); }
      catch (error) { return send(res, error.status ?? 400, { error: error.message === 'invalid_redirect_uri' ? 'invalid_redirect_uri' : 'invalid_client_metadata', error_description: error.message }); }
    }
    if (req.method === 'POST' && path === '/oauth/token') {
      try { return send(res, 200, tokenEndpoint(req, await formOrJson(req))); }
      catch (error) { return send(res, error.oauth ? error.status : 400, { error: error.oauth ? error.message : 'invalid_request' }); }
    }

    // MCP for AI apps
    if (path === '/mcp') {
      const connection = agentConnection(req);
      if (!connection) return unauthorized(req, res);
      if (req.method === 'GET' || req.method === 'DELETE') return send(res, 405, { error: 'This server is stateless. Use POST.' }, { Allow: 'POST' });
      if (req.method !== 'POST') throw fail(405, 'Use POST.');
      const input = await json(req, 25_000_000);
      await handleMcp(req, res, input, connection, publicUrl(req) ?? baseUrl(req));
      return;
    }

    // Plain REST for scripts and agents without MCP
    if (path.startsWith('/api/v1/')) {
      const connection = agentConnection(req);
      if (!connection) return unauthorized(req, res);
      if (req.method === 'GET' && path === '/api/v1/tools') {
        return send(res, 200, toolsFor(connection).map((tool) => ({ name: tool.name, description: tool.description, kind: tool.kind })));
      }
      const match = /^\/api\/v1\/tools\/([a-z_]+)$/.exec(path);
      if (req.method === 'POST' && match) {
        const input = await json(req, 25_000_000);
        return send(res, 200, await runTool(connection, match[1], input, { baseUrl: publicUrl(req) ?? baseUrl(req) }));
      }
      if (req.method === 'GET' && path === '/api/v1/skill') {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
        res.end(skillText(connection));
        return;
      }
      throw fail(404, 'Route unavailable.');
    }
    throw fail(404, 'Route unavailable.');
  } catch (error) {
    if (!error.status) log(`request failed: ${error.stack ?? error.message}`);
    if (res.headersSent) { res.end(); return; }
    send(res, error.status ?? 500, { error: error.status ? error.message : 'WhatsApp operation failed.' });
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
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { tunnel.stop({ keepWanted: true }).finally(() => process.exit(0)); });

server.listen(port, bind, () => {
  log(`Whatsgate ${version} (${mode}) listening on ${bind}:${port}`);
  const code = getSetupCode();
  if (code) log(`First-run setup code: ${code}  (enter it in the app to create your owner password)`);
  monitor();
  tunnel.restoreTunnel();
});

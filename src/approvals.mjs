import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { log } from './common.mjs';

// Requests an AI makes on an "ask me" level wait here until the owner decides in the app.
export const events = new EventEmitter();
events.setMaxListeners(100);

const requests = new Map();
const allowances = new Map();
const pendingMinutes = 30;
const keepMinutes = 60;

const allowanceKey = (connection, account, kind) => `${connection}|${account}|${kind}`;

// True when the owner approved this kind of request "for a while" from this AI on this account.
export function allowed(connection, account, kind) {
  const until = allowances.get(allowanceKey(connection, account, kind));
  return Boolean(until && until > Date.now());
}

function prune() {
  const now = Date.now();
  for (const [id, request] of requests) {
    if (request.status === 'pending' && now > request.expires) finish(request, 'expired');
    if (request.status !== 'pending' && now - (request.decided ?? request.created) > keepMinutes * 60_000) requests.delete(id);
  }
  for (const [key, until] of allowances) if (until < now) allowances.delete(key);
}
setInterval(prune, 30_000).unref();

function finish(request, status, extra = {}) {
  Object.assign(request, { status, decided: Date.now(), ...extra });
  request.resolve(status);
  events.emit('change', { type: 'approval', id: request.id, status });
}

// Creates a request and returns it. request.decision resolves to approved, rejected or expired.
export function ask({ connection, account, kind, tool, summary, run }) {
  let resolve;
  const decision = new Promise((done) => { resolve = done; });
  const request = {
    id: randomUUID().slice(0, 8),
    connection: connection.id, connectionName: connection.name, connectionKind: connection.kind,
    account, kind, tool, summary,
    created: Date.now(), expires: Date.now() + pendingMinutes * 60_000,
    status: 'pending', decision, resolve, run,
  };
  requests.set(request.id, request);
  log(`approval requested ${request.id}: ${connection.name} ${tool} on ${account}`);
  events.emit('change', { type: 'approval', id: request.id, status: 'pending', request: publicRequest(request) });
  return request;
}

// The owner's answer. Approving runs the action right away, even if the AI stopped waiting.
export async function decide(id, approve, minutes) {
  const request = requests.get(id);
  if (!request) throw Object.assign(new Error('This request is no longer available.'), { status: 404 });
  if (request.status !== 'pending') throw Object.assign(new Error(`This request was already ${request.status}.`), { status: 409 });
  if (!approve) {
    finish(request, 'rejected');
    return publicRequest(request);
  }
  if (Number.isInteger(minutes) && minutes > 0 && minutes <= 8 * 60) {
    allowances.set(allowanceKey(request.connection, request.account, request.kind), Date.now() + minutes * 60_000);
  }
  request.status = 'running';
  events.emit('change', { type: 'approval', id, status: 'running' });
  try {
    request.result = await request.run();
    finish(request, 'approved');
  } catch (error) {
    finish(request, 'approved', { error: error.status ? error.message : 'The action failed after approval. Check the chat before trying again.' });
    if (!error.status) log(`approved action ${id} failed: ${error.message}`);
  }
  return publicRequest(request);
}

export function find(id) { prune(); return requests.get(id); }

export function publicRequest(request) {
  const { decision, resolve, run, result, ...rest } = request;
  return rest;
}

export function list() {
  prune();
  return [...requests.values()].sort((a, b) => b.created - a.created).map(publicRequest);
}

export const pendingCount = () => [...requests.values()].filter((request) => request.status === 'pending').length;

export function revokeAllowances(connectionId) {
  for (const key of allowances.keys()) if (key.startsWith(connectionId + '|')) allowances.delete(key);
}

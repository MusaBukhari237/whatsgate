import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('.', import.meta.url));
export const state = join(root, 'state');
mkdirSync(state, { recursive: true });

export const appName = 'Whatsgate';
export const port = Number(process.env.WHATSGATE_PORT) || 48731;
export const host = `127.0.0.1:${port}`;
export const dashboardUrl = `http://${host}/`;

export const fail = (status, message) => Object.assign(new Error(message), { status });
export const idOf = (wid) => (typeof wid === 'string' ? wid : wid?._serialized ?? wid?.$1);

export function log(message) {
  appendFileSync(join(state, 'service.log'), `${new Date().toISOString()} ${message}\n`);
}

export function within(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out.')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export function required(value, label, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw fail(400, `Invalid ${label}.`);
  return value;
}

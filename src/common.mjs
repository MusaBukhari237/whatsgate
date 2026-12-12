import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const state = process.env.WHATSGATE_DATA || join(root, 'state');
mkdirSync(state, { recursive: true });

export const appName = 'Whatsgate';
export const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
export const port = Number(process.env.WHATSGATE_PORT) || 48731;
// desktop: runs on the owner's PC, opens without a password through the desktop app.
// server: runs on a VPS or in Docker, protected by the owner password.
export const mode = process.env.WHATSGATE_MODE === 'server' || (!process.env.WHATSGATE_MODE && process.platform !== 'win32') ? 'server' : 'desktop';
export const bind = process.env.WHATSGATE_BIND || (mode === 'server' ? '0.0.0.0' : '127.0.0.1');
export const localUrl = `http://127.0.0.1:${port}`;
export const localHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
const trimUrl = (value) => (value ? value.trim().replace(/\/+$/, '') : '');
export const configuredPublicUrl = trimUrl(process.env.WHATSGATE_PUBLIC_URL);
export const dashboardUrl = `${localUrl}/`;

export const fail = (status, message) => Object.assign(new Error(message), { status });
export const idOf = (wid) => (typeof wid === 'string' ? wid : wid?._serialized ?? wid?.$1);

export function log(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  try { appendFileSync(join(state, 'service.log'), line); } catch {}
  if (mode === 'server') process.stdout.write(line);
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

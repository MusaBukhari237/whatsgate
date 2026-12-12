// Starts Whatsgate with a simulated WhatsApp for trying the app: node test/dev.mjs [server]
// Scan a QR in the simulator with: curl http://127.0.0.1:48753/scan/<account-id>
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = join(tmpdir(), 'whatsgate-dev');
mkdirSync(join(dir, 'data'), { recursive: true });
writeFileSync(join(dir, 'loader.mjs'), `export function resolve(s, c, n) {
  if (s === 'whatsapp-web.js') return { url: ${JSON.stringify(pathToFileURL(join(root, 'test', 'fake-whatsapp.mjs')).href)}, shortCircuit: true };
  return n(s, c);
}`);
const server = process.argv[2] === 'server';
spawn(process.execPath, ['--experimental-loader', pathToFileURL(join(dir, 'loader.mjs')).href, join(root, 'src', 'server.mjs')], {
  stdio: 'inherit',
  env: { ...process.env, WHATSGATE_PORT: '48752', WHATSGATE_DATA: join(dir, 'data'), WHATSGATE_MODE: server ? 'server' : 'desktop', SIM_DIR: dir, SIM_PORT: '48753', WHATSGATE_SETUP_CODE: 'DEVCODE', NODE_NO_WARNINGS: '1' },
});

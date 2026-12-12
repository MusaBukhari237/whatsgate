import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fail, localUrl, mode } from './common.mjs';
import { addConnection, config, regenerateKey, save, syncSkills } from './config.mjs';

// One-click setup for Claude Code and Codex on the same PC as Whatsgate. Each gets its
// own AI connection and key, registered as a remote (HTTP) MCP server on 127.0.0.1.
const run = promisify(execFile);
const codexFile = join(homedir(), '.codex', 'config.toml');
const mcpUrl = `${localUrl}/mcp`;
const tomlString = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

async function claude(...args) {
  // Windows needs a shell to find claude.cmd or claude.exe on the PATH.
  return run('claude', args, { shell: true, windowsHide: true, timeout: 60_000 });
}

export async function localApps() {
  if (mode !== 'desktop') return { claude: 'unavailable', codex: 'unavailable' };
  const claudeState = await claude('mcp', 'get', 'whatsgate')
    .then(({ stdout }) => (stdout.includes(mcpUrl) ? 'connected' : 'other'), (error) => (/not found|No MCP server/i.test(`${error.stdout}${error.stderr}`) ? 'available' : 'missing'));
  const codexText = existsSync(codexFile) ? readFileSync(codexFile, 'utf8') : undefined;
  const codexState = codexText === undefined ? (existsSync(join(homedir(), '.codex')) ? 'available' : 'missing')
    : codexText.includes('[mcp_servers.whatsgate]') ? (codexText.includes(mcpUrl) ? 'connected' : 'other') : 'available';
  return { claude: claudeState, codex: codexState };
}

// Reuses this PC's connection for the app if there is one, with a fresh key.
function localConnection(kind, grants) {
  const existing = config.connections.find((c) => c.kind === kind && c.local);
  if (existing) {
    if (grants) existing.grants = { ...existing.grants, ...grants };
    return regenerateKey(existing.id);
  }
  const created = addConnection({ kind, name: `${kind === 'codex' ? 'Codex' : 'Claude Code'} on this PC`, grants });
  const stored = config.connections.find((c) => c.id === created.connection.id);
  stored.local = true;
  save();
  return created;
}

export async function connectLocal(app, grants) {
  if (mode !== 'desktop') throw fail(400, 'Automatic setup works only when Whatsgate runs on this PC. Use the setup steps instead.');
  if (app === 'claude') {
    const { connection, key } = localConnection('claude-code', grants);
    await claude('mcp', 'remove', 'whatsgate', '-s', 'user').catch(() => {});
    await claude('mcp', 'add', '--transport', 'http', '-s', 'user', 'whatsgate', mcpUrl, '--header', `"Authorization: Bearer ${key}"`)
      .catch((error) => { throw fail(500, `Claude Code could not be set up: ${(error.stderr || error.message).trim().slice(0, 300)}`); });
    mkdirSync(join(homedir(), '.claude', 'skills', 'whatsgate'), { recursive: true });
    syncSkills();
    return { connection, apps: await localApps() };
  }
  if (app === 'codex') {
    const { connection, key } = localConnection('codex', grants);
    mkdirSync(join(homedir(), '.codex', 'skills', 'whatsgate'), { recursive: true });
    const block = `[mcp_servers.whatsgate]\nurl = ${tomlString(mcpUrl)}\nhttp_headers = { Authorization = ${tomlString('Bearer ' + key)} }\n`;
    const textIn = existsSync(codexFile) ? readFileSync(codexFile, 'utf8').replaceAll('\r\n', '\n') : '';
    const without = textIn.replace(/\[mcp_servers\.whatsgate\]\n(?:(?!\[)[^\n]*\n?)*/, '');
    writeFileSync(codexFile, `${without.trimEnd()}${without.trim() ? '\n\n' : ''}${block}`);
    syncSkills();
    return { connection, apps: await localApps() };
  }
  throw fail(400, 'Choose claude or codex.');
}

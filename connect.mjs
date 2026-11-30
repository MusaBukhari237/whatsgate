import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fail, root } from './common.mjs';
import { syncSkills } from './config.mjs';

// Registers Whatsgate's MCP server with AI apps on this PC. T3 Code and other tools built on
// Claude Code or Codex pick it up from those registrations.
const run = promisify(execFile);
const node = process.execPath;
const server = join(root, 'mcp.mjs');
const codexFile = join(homedir(), '.codex', 'config.toml');
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
const codexBlock = `[mcp_servers.whatsgate]\ncommand = ${quote(node)}\nargs = [${quote(server)}]\n`;

async function claude(...args) {
  // Windows needs a shell to find claude.cmd or claude.exe on the PATH.
  return run('claude', args, { shell: true, windowsHide: true, timeout: 60_000 });
}

export async function connections() {
  const claudeState = await claude('mcp', 'get', 'whatsgate')
    .then(({ stdout }) => (stdout.includes(server) ? 'connected' : 'other'), (error) => (/not found|No MCP server/i.test(`${error.stdout}${error.stderr}`) ? 'available' : 'missing'));
  const codexText = existsSync(codexFile) ? readFileSync(codexFile, 'utf8') : undefined;
  const codexState = codexText === undefined ? (existsSync(join(homedir(), '.codex')) ? 'available' : 'missing')
    : codexText.includes('[mcp_servers.whatsgate]') ? (codexText.includes(server.replaceAll("'", "''")) ? 'connected' : 'other') : 'available';
  return {
    claude: claudeState,
    codex: codexState,
    manual: {
      command: node, args: [server],
      claudeCommand: `claude mcp add whatsgate -s user -- "${node}" "${server}"`,
      codexToml: codexBlock,
      json: JSON.stringify({ mcpServers: { whatsgate: { command: node, args: [server] } } }, null, 2),
    },
  };
}

export async function connect(app) {
  if (app === 'claude') {
    await claude('mcp', 'remove', 'whatsgate', '-s', 'user').catch(() => {});
    await claude('mcp', 'add', 'whatsgate', '-s', 'user', '--', `"${node}"`, `"${server}"`)
      .catch((error) => { throw fail(500, `Claude Code could not be set up: ${(error.stderr || error.message).trim().slice(0, 300)}`); });
    mkdirSync(join(homedir(), '.claude', 'skills', 'whatsgate'), { recursive: true });
  } else if (app === 'codex') {
    mkdirSync(join(homedir(), '.codex', 'skills', 'whatsgate'), { recursive: true });
    const text = existsSync(codexFile) ? readFileSync(codexFile, 'utf8').replaceAll('\r\n', '\n') : '';
    const without = text.replace(/\[mcp_servers\.whatsgate\]\n(?:(?!\[)[^\n]*\n?)*/, '');
    writeFileSync(codexFile, `${without.trimEnd()}${without.trim() ? '\n\n' : ''}${codexBlock}`);
  } else {
    throw fail(400, 'Choose claude or codex.');
  }
  syncSkills();
  return connections();
}

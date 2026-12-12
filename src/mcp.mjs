#!/usr/bin/env node
// Local (stdio) MCP for AI apps that cannot connect to a remote MCP server directly.
// It relays every message to a Whatsgate server:
//   node src/mcp.mjs --url https://whatsgate.example.com --key wg_...
// or set WHATSGATE_URL and WHATSGATE_KEY. The same relay is published as whatsgate-mcp.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const flag = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const base = (flag('url') ?? process.env.WHATSGATE_URL ?? `http://127.0.0.1:${Number(process.env.WHATSGATE_PORT) || 48731}`).replace(/\/+$/, '');
const key = flag('key') ?? process.env.WHATSGATE_KEY;
if (!key) {
  process.stderr.write('whatsgate-mcp: set WHATSGATE_KEY (or --key) to an API key from the Whatsgate app > AI connections.\n');
  process.exit(1);
}

const remote = new StreamableHTTPClientTransport(new URL(base.endsWith('/mcp') ? base : `${base}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${key}` } },
});
const local = new StdioServerTransport();
local.onmessage = (message) => remote.send(message).catch((error) => {
  if ('id' in message) {
    local.send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: `Whatsgate is unreachable at ${base}: ${error.message}` } });
  }
});
remote.onmessage = (message) => local.send(message);
remote.onerror = (error) => process.stderr.write(`whatsgate-mcp: ${error.message}\n`);
local.onclose = () => { remote.close().finally(() => process.exit(0)); };
await remote.start();
await local.start();

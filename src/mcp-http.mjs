import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { log, version } from './common.mjs';
import { instructionsFor, runTool, toolsFor } from './tools.mjs';

// Remote MCP (Streamable HTTP, stateless). Each request gets a server built for the
// calling AI connection, so it only sees its own accounts and tools.
export async function handleMcp(req, res, body, connection, baseUrl) {
  const server = new McpServer({ name: 'whatsgate', version }, { instructions: instructionsFor(connection, baseUrl) });
  for (const tool of toolsFor(connection)) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.shape, annotations: tool.annotations }, async (args) => {
      try {
        const result = await runTool(connection, tool.name, args, { baseUrl });
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        if (!error.status) log(`tool ${tool.name} failed: ${error.message}`);
        return {
          content: [{ type: 'text', text: error.status ? error.message : 'The WhatsApp operation failed. If you were changing something, check action_history before trying again.' }],
          isError: true,
        };
      }
    });
  }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

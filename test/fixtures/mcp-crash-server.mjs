// A stdio MCP server whose `crash` tool kills the process mid-call. Used by mcp-client.test.ts.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'crashy', version: '1.0.0' });
server.registerTool('crash', { description: 'Exits the process while answering.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () => {
  process.exit(1);
});
server.registerTool('ping', { description: 'Answers pong.', inputSchema: { n: z.string().optional() }, annotations: { readOnlyHint: true } }, async () => ({
  content: [{ type: 'text', text: 'pong' }],
}));
await server.connect(new StdioServerTransport());

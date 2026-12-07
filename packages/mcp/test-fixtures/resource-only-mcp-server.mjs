import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({ name: 'resource-only-fixture', version: '1.0.0' });
server.registerResource('fixture', 'fixture://item', {}, (uri) => ({
  contents: [{ uri: uri.href, text: 'fixture' }],
}));
await server.connect(new StdioServerTransport());

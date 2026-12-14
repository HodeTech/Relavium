import { Buffer } from 'node:buffer';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

// The two replies differ only in the size of the synthetic binary resource.
const server = new McpServer({ name: 'resource-fixture', version: '1.0.0' });
server.registerTool('sample', { inputSchema: { large: z.boolean() } }, ({ large }) => ({
  content: [
    { type: 'text', text: 'Attached sample' },
    {
      type: 'resource',
      resource: {
        uri: 'file:///fixture.bin',
        mimeType: 'application/octet-stream',
        blob: Buffer.alloc(large ? 8 * 1024 * 1024 : 1024).toString('base64'),
      },
    },
  ],
}));
await server.connect(new StdioServerTransport());

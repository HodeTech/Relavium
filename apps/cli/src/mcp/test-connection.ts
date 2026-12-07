import type { McpDiscovery } from '@relavium/mcp';
import { mcpServerNamespace } from '@relavium/shared';

import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import type { LocalMcpRegistration } from './registrations.js';

interface McpConnectionTestResult {
  readonly discovery: 'complete' | 'partial';
  readonly authentication: 'none' | 'bearer_sent';
  readonly tools: number;
  readonly skipped: number;
  readonly cached: boolean;
}

/** Open exactly one declared server and discover its tools. Never dispatch a tool. */
export async function testMcpConnection(
  selected: LocalMcpRegistration,
  options: Omit<ConnectAgentMcpOptions, 'registrations'>,
  retain?: (live: McpDiscovery, stillCurrent: () => boolean) => Promise<boolean>,
): Promise<McpConnectionTestResult> {
  const { registration } = selected;
  const client = await connectAgentMcp([{ ref: registration.name }], {
    ...options,
    captureDiscovery: retain !== undefined,
    registrations: [registration],
  });
  if (client === undefined) throw new Error('MCP connection preparation returned no client.');
  try {
    options.assertAdmitting?.();
    const read = () => client.readDiscovery?.(mcpServerNamespace(registration.name));
    const live = retain === undefined ? undefined : read();
    const cached =
      live === undefined || retain === undefined
        ? false
        : await retain(live, () => read() === live);
    return {
      discovery:
        client.skipped.length === 0 && (retain === undefined || read() !== undefined)
          ? 'complete'
          : 'partial',
      authentication: registration.auth === undefined ? 'none' : 'bearer_sent',
      tools: client.toolDefs.length,
      skipped: client.skipped.length,
      cached,
    };
  } finally {
    await closePreparedMcp(client, options.onCloseError, options.budget);
  }
}

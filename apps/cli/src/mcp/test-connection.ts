import type { McpDiscovery } from '@relavium/mcp';
import { mcpServerNamespace } from '@relavium/shared';

import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import type { LocalMcpRegistration } from './registrations.js';

export interface McpConnectionTestResult {
  readonly discovery: 'complete' | 'partial' | 'not_supported';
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
    captureDiscovery: true,
    registrations: [registration],
  });
  if (client === undefined) throw new Error('MCP connection preparation returned no client.');
  try {
    options.assertAdmitting?.();
    const id = mcpServerNamespace(registration.name);
    const read = () => client.readDiscovery?.(id);
    const live = read();
    const cached =
      live === undefined || retain === undefined
        ? false
        : await retain(live, () => read() === live);
    return {
      discovery:
        client.hasToolsCapability?.(id) === false
          ? 'not_supported'
          : client.skipped.length === 0 && read() !== undefined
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

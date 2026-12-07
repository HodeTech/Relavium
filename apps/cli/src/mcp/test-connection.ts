import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import type { LocalMcpRegistration } from './registrations.js';

interface McpConnectionTestResult {
  readonly discovery: 'complete' | 'partial';
  readonly authentication: 'none' | 'verified';
  readonly tools: number;
  readonly skipped: number;
}

/** Open exactly one declared server and discover its tools. Never dispatch a tool. */
export async function testMcpConnection(
  selected: LocalMcpRegistration,
  options: Omit<ConnectAgentMcpOptions, 'registrations'>,
): Promise<McpConnectionTestResult> {
  const { registration } = selected;
  const client = await connectAgentMcp([{ ref: registration.name }], {
    ...options,
    registrations: [registration],
  });
  if (client === undefined) throw new Error('MCP connection preparation returned no client.');
  try {
    options.assertAdmitting?.();
    return {
      discovery: client.skipped.length === 0 ? 'complete' : 'partial',
      authentication: registration.auth === undefined ? 'none' : 'verified',
      tools: client.toolDefs.length,
      skipped: client.skipped.length,
    };
  } finally {
    await closePreparedMcp(client, options.onCloseError, options.budget);
  }
}

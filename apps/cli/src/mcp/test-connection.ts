import { McpAuthorityDatabaseError } from '@relavium/db';
import type { McpDiscovery } from '@relavium/mcp';
import { mcpServerNamespace } from '@relavium/shared';

import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import { inspectMcpAttachment } from './attachment-authority.js';
import { currentMcpAttachmentTarget, type McpAttachmentTarget } from './attachment-target.js';
import type { LocalMcpRegistration } from './registrations.js';
import { mcpToolRetirements, reconcileMcpToolRetirements } from './tool-retirement.js';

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
  retain?: (
    live: McpDiscovery,
    stillCurrent: () => boolean,
    unsupported: boolean,
  ) => Promise<boolean>,
  program?: McpAttachmentTarget,
): Promise<McpConnectionTestResult> {
  const { registration } = selected;
  const approvals =
    program === undefined
      ? []
      : (['project', 'operator'] as const).flatMap((scope) => {
          if (scope === 'operator' && selected.source !== 'operator') return [];
          const approval = inspectMcpAttachment(program.context, registration.name, scope);
          return approval?.state === 'approved' &&
            approval.current &&
            approval.payload.proof === program.proof &&
            approval.payload.registrationRevision === program.registrationRevision
            ? [{ approval, scope }]
            : [];
        });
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
    if (live !== undefined && program !== undefined) {
      for (const { approval, scope } of approvals) {
        reconcileMcpToolRetirements(
          mcpToolRetirements(program.context, approval),
          approval.payload,
          id,
          live,
          () => {
            options.assertAdmitting?.();
            const current = inspectMcpAttachment(program.context, registration.name, scope);
            if (
              !currentMcpAttachmentTarget(program) ||
              current?.state !== 'approved' ||
              !current.current ||
              current.token !== approval.token ||
              read() !== live
            )
              throw new McpAuthorityDatabaseError('conflict');
          },
        );
      }
    }
    const unsupported = client.hasToolsCapability?.(id) === false;
    const cached =
      live === undefined || retain === undefined
        ? false
        : await retain(live, () => read() === live, unsupported);
    return {
      discovery: unsupported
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

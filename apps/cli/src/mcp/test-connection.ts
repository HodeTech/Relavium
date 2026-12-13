import { McpAuthorityDatabaseError } from '@relavium/db';
import type { McpDiscovery } from '@relavium/mcp';
import { mcpServerNamespace } from '@relavium/shared';

import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import { inspectMcpAttachment } from './attachment-authority.js';
import {
  currentMcpAttachmentTarget,
  registrationSnapshot,
  type McpAttachmentTarget,
} from './attachment-target.js';
import type { LocalMcpRegistration, McpRegistrationContext } from './registrations.js';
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
  context?: McpRegistrationContext,
): Promise<McpConnectionTestResult> {
  const { registration } = selected;
  // Explicit management checks can retire a permission even when activation
  // is gated. A complete observation does not depend on accepting a new grant.
  const observed =
    program?.context ??
    (registration.transport !== 'stdio' && context?.configPath === undefined ? context : undefined);
  const approvals = !observed
    ? []
    : (['project', 'operator'] as const).flatMap((scope) => {
        if (scope === 'operator' && selected.source !== 'operator') return [];
        const approval = inspectMcpAttachment(observed, registration.name, scope);
        if (approval?.state !== 'approved' || !approval.current) return [];
        const matches = program
          ? () =>
              approval.payload.proof === program.proof &&
              approval.payload.registrationRevision === program.registrationRevision &&
              currentMcpAttachmentTarget(program)
          : () =>
              approval.payload.networkPurpose !== undefined &&
              approval.payload.registrationSource === selected.source &&
              registrationSnapshot(observed, selected) === approval.payload.registrationRevision;
        return matches() ? [{ approval, scope, matches }] : [];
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
    if (live !== undefined && observed !== undefined) {
      for (const { approval, scope, matches } of approvals) {
        reconcileMcpToolRetirements(
          mcpToolRetirements(observed, approval),
          approval.payload,
          id,
          live,
          () => {
            options.assertAdmitting?.();
            const current = inspectMcpAttachment(observed, registration.name, scope);
            if (
              !matches() ||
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

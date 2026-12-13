import { McpAuthorityDatabaseError } from '@relavium/db';

import { StdioResolutionError } from '../engine/mcp-consent.js';
import {
  approveMcpAttachment,
  mcpAttachmentVersion,
  mcpLiveToolProofs,
  type McpAttachedTool,
} from './attachment-authority.js';
import { prepareMcpAttachmentTarget, type McpAttachmentScope } from './attachment-target.js';
import { prepareMcpConnectionReview } from './connection-review.js';
import { findMcpSelection, type McpRegistrationSelection } from './registration-review.js';
import type { McpRegistrationContext } from './registrations.js';

/** Home owns the separate spawn review, exact tool selection, and final attachment review. */
export async function prepareMcpAttachmentReview(
  context: McpRegistrationContext,
  selection: McpRegistrationSelection,
  scope: McpAttachmentScope,
  owner: Parameters<typeof prepareMcpConnectionReview>[2],
) {
  const row = findMcpSelection(context, selection);
  if (row?.registration.transport !== 'stdio' || selection.namespace.startsWith('legacy/'))
    throw new McpAuthorityDatabaseError('conflict');
  const target = await prepareMcpAttachmentTarget(context, row, scope).catch((error: unknown) => {
    if (error instanceof StdioResolutionError) throw new McpAuthorityDatabaseError('conflict');
    throw error;
  });
  if (target === undefined) throw new McpAuthorityDatabaseError('conflict');
  const version = mcpAttachmentVersion(target);
  const test = await prepareMcpConnectionReview(context, selection, owner);
  let discovered: readonly McpAttachedTool[] = [];
  let protocol: string | undefined;
  return {
    lines: [...test.lines, 'Attachment scope: ' + scope],
    async discover(signal: AbortSignal): Promise<readonly string[]> {
      await test.run(signal, (live, current) => {
        if (!current()) throw new McpAuthorityDatabaseError('conflict');
        discovered = mcpLiveToolProofs(target.id, live);
        protocol = live.identity.protocolVersion;
      });
      if (discovered.length === 0) throw new McpAuthorityDatabaseError('conflict');
      return discovered.map(({ id }) => id);
    },
    async publish(
      selected: readonly string[],
      signal: AbortSignal,
      onCommitted?: (token: string) => void,
    ): Promise<string> {
      const exact = new Map(discovered.map((tool) => [tool.id, tool]));
      let committed: string | undefined;
      await test
        .run(signal, (live, current) => {
          const fresh = new Map(mcpLiveToolProofs(target.id, live).map((tool) => [tool.id, tool]));
          if (
            selected.length === 0 ||
            live.identity.protocolVersion !== protocol ||
            selected.some((id) => {
              const before = exact.get(id);
              const now = fresh.get(id);
              return (
                before === undefined || now?.name !== before.name || now.schema !== before.schema
              );
            })
          )
            throw new McpAuthorityDatabaseError('conflict');
          committed = approveMcpAttachment(target, live, selected, version, () => {
            signal.throwIfAborted();
            owner.assertAdmitting();
            if (!current()) throw new McpAuthorityDatabaseError('conflict');
          });
          onCommitted?.(committed);
        })
        .catch((error: unknown) => {
          // Cache and transport cleanup happen after the durable approval.
          if (committed === undefined) throw error;
        });
      if (committed === undefined) throw new McpAuthorityDatabaseError('conflict');
      return committed;
    },
  };
}

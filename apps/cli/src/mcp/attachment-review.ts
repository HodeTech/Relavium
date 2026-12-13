import { McpAuthorityDatabaseError } from '@relavium/db';

import { StdioResolutionError } from '../engine/mcp-consent.js';
import {
  McpListingUnavailable,
  assertMcpAttachmentPurpose,
  inspectMcpAttachment,
  approveMcpAttachment,
  mcpAttachmentVersion,
  mcpLiveToolProofs,
  type McpAttachedTool,
} from './attachment-authority.js';
import { networkAutoPermission } from './network-permission.js';
import { networkReviewTools, networkScopeLines } from './network-review.js';
import {
  currentMcpAttachmentTarget,
  prepareNetworkAttachmentTarget,
  type NetworkMcpProfiles,
  type NetworkMcpPurpose,
  prepareMcpAttachmentTarget,
  type McpAttachmentScope,
} from './attachment-target.js';
import { prepareMcpConnectionReview } from './connection-review.js';
import {
  exactMcpReviewValue,
  findMcpSelection,
  type McpRegistrationSelection,
} from './registration-review.js';
import type { McpRegistrationContext } from './registrations.js';

/** Home owns the separate spawn review, exact tool selection, and final attachment review. */
export async function prepareMcpAttachmentReview(
  context: McpRegistrationContext,
  selection: McpRegistrationSelection,
  scope: McpAttachmentScope,
  owner: Parameters<typeof prepareMcpConnectionReview>[2],
  profiles?: NetworkMcpProfiles,
  purpose: NetworkMcpPurpose = 'tools',
) {
  const row = findMcpSelection(context, selection);
  if (
    !row ||
    selection.namespace.startsWith('legacy/') ||
    (purpose === 'guided-search' && row.registration.transport === 'stdio')
  )
    throw new McpAuthorityDatabaseError('conflict');
  const target =
    row.registration.transport !== 'stdio'
      ? profiles && prepareNetworkAttachmentTarget(context, row, scope, profiles, purpose)
      : await prepareMcpAttachmentTarget(context, row, scope).catch((error: unknown) => {
          if (error instanceof StdioResolutionError)
            throw new McpAuthorityDatabaseError('conflict');
          throw error;
        });
  if (target === undefined) throw new McpAuthorityDatabaseError('conflict');
  const version = mcpAttachmentVersion(target);
  const prior = version ? inspectMcpAttachment(context, target.name, scope) : undefined;
  if (prior?.state === 'approved') assertMcpAttachmentPurpose(target, prior.payload.networkPurpose);
  const autoVersion =
    'network' in target && version
      ? networkAutoPermission(context, target.name, scope).version
      : undefined;
  const test = await prepareMcpConnectionReview(context, selection, {
    ...owner,
    assertAdmitting() {
      owner.assertAdmitting();
      if ('network' in target && !currentMcpAttachmentTarget(target))
        throw new McpAuthorityDatabaseError('conflict');
    },
  });
  const summaries = new Map<string, string>();
  let omitted = 0;
  let discovered: readonly McpAttachedTool[] = [];
  let protocol: string | undefined;
  const scopeLines = [
    'Attachment scope: ' + scope,
    ...('network' in target
      ? [
          ...networkScopeLines(target),
          'Eligible chats can connect for discovery on startup or refresh. Auto requires a separate choice.',
        ]
      : []),
  ];
  return {
    lines: [...test.lines, ...scopeLines],
    attachLines: [
      ...test.destinationLines,
      ...scopeLines,
      'Check the listing again and grant the selected tools to built-in chat.',
      ...(version
        ? [
            'network' in target
              ? 'Replace any previous selection in this scope and end its dependent Auto access.'
              : 'Replace any previous selection in this scope.',
          ]
        : []),
    ],
    summary: (id: string) => summaries.get(id),
    omitted: () => omitted,
    async discover(signal: AbortSignal): Promise<readonly string[]> {
      discovered = [];
      protocol = undefined;
      summaries.clear();
      omitted = 0;
      await test.run(signal, (live, current) => {
        if (!current()) throw new McpAuthorityDatabaseError('conflict');
        if ('network' in target) {
          const review = networkReviewTools(target, live);
          discovered = review.tools;
          omitted = review.omitted;
          for (const tool of discovered)
            summaries.set(
              tool.id,
              exactMcpReviewValue(tool.name) + ' · ' + (review.summaries.get(tool.id) ?? ''),
            );
        } else discovered = mcpLiveToolProofs(target.id, live);
        protocol = live.identity.protocolVersion;
      });
      if (discovered.length === 0) {
        if ('network' in target) throw new McpListingUnavailable(protocol !== undefined, omitted);
        throw new McpAuthorityDatabaseError('conflict');
      }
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
          const fresh = new Map(
            ('network' in target
              ? networkReviewTools(target, live).tools
              : mcpLiveToolProofs(target.id, live)
            ).map((tool) => [tool.id, tool]),
          );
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
            if (
              autoVersion &&
              networkAutoPermission(context, target.name, scope).version !== autoVersion
            )
              throw new McpAuthorityDatabaseError('conflict');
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

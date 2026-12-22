import { classified } from '../diagnostics/source.js';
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
  type AttachmentTarget,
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

// The previous attachment determines the effect of a replacement. Its
// transport can differ from the current registration after a manual edit.
export function prepareMcpReplacement(target: AttachmentTarget) {
  const { context, name, scope } = target;
  const version = mcpAttachmentVersion(target);
  const prior = version ? inspectMcpAttachment(context, name, scope) : undefined;
  if (prior?.state === 'approved') {
    if (prior.token !== version) throw new McpAuthorityDatabaseError('conflict');
    assertMcpAttachmentPurpose(target, prior.payload.networkPurpose);
  }
  const auto =
    prior?.state === 'approved' && prior.payload.networkPurpose
      ? networkAutoPermission(context, name, scope)
      : undefined;
  const previous = prior?.state === 'approved' ? prior.payload.tools : [];
  const lines = version
    ? [
        'Replace any previous selection in this scope.',
        ...(auto && auto.state !== 'off' ? ['End its dependent Auto access.'] : []),
      ]
    : [];
  return {
    version,
    previous,
    lines,
    assertCurrent() {
      if (auto && networkAutoPermission(context, name, scope).version !== auto.version)
        throw new McpAuthorityDatabaseError('conflict');
    },
  };
}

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
            throw classified('mcp_failed', new McpAuthorityDatabaseError('conflict'));
          throw error;
        });
  if (target === undefined) throw new McpAuthorityDatabaseError('conflict');
  const replacement = prepareMcpReplacement(target);
  const test = await prepareMcpConnectionReview(context, selection, {
    ...owner,
    attachmentListing: true,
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
    destinationLines: test.destinationLines,
    replacementLines: replacement.lines,
    lines: [...test.lines, ...scopeLines],
    attachLines: [
      ...test.destinationLines,
      ...scopeLines,
      'Check the listing again and grant the selected tools to built-in chat.',
      ...replacement.lines,
    ],
    summary: (id: string) => summaries.get(id),
    previousIds: replacement.previous.map((tool) => tool.id),
    selectionLines(selected: readonly string[]) {
      const chosen = new Set(selected);
      const existing = new Map(replacement.previous.map((tool) => [tool.id, tool]));
      const lines = discovered
        .filter((tool) => chosen.has(tool.id))
        .map((tool) => {
          const old = existing.get(tool.id);
          const resolveAction = () => {
            if (!old) return 'Add';
            if (old.name === tool.name && old.schema === tool.schema) return 'Keep';
            return 'Replace changed tool';
          };
          const action = resolveAction();
          return action + ' · ' + exactMcpReviewValue(tool.name) + ' · ' + tool.id;
        });
      return [
        ...lines,
        ...replacement.previous
          .filter((tool) => !chosen.has(tool.id))
          .map((tool) => 'Remove · ' + exactMcpReviewValue(tool.name) + ' · ' + tool.id),
        ...(omitted ? ['Unavailable or outside scope · ' + omitted] : []),
        'Saving does not expand a running chat. Refresh tools when idle.',
      ];
    },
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
          if ('network' in target && target.network.purpose === 'guided-search' && fresh.size === 0)
            throw new McpListingUnavailable(true, live.tools.length);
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
          committed = approveMcpAttachment(target, live, selected, replacement.version, () => {
            signal.throwIfAborted();
            owner.assertAdmitting();
            replacement.assertCurrent();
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

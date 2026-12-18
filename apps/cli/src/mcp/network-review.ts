import { buildServerToolDefs, type McpDiscovery } from '@relavium/mcp';
import { resolveHomeDir } from '../config/load.js';
import { reviewedRecipients } from '../web/recipient-plan.js';
import type { WebRecipients } from '../web/project-search.js';
import { permissionConflict } from './anchored-permission.js';
import { inspectMcpAttachment, mcpLiveToolProofs } from './attachment-authority.js';
import {
  GUIDED_SEARCH_TOOL,
  prepareNetworkAttachmentTarget,
  type NetworkMcpProfiles,
  type McpAttachmentScope,
  type NetworkAttachmentTarget,
} from './attachment-target.js';
import {
  compatibleNetworkId,
  networkAutoForSubject,
  prepareNetworkAuto,
  withdrawNetworkAuto,
} from './network-permission.js';
import {
  exactMcpReviewValue,
  findMcpSelection,
  type McpRegistrationSelection,
} from './registration-review.js';
import type { McpRegistrationContext } from './registrations.js';

export interface NetworkReviewAccess {
  readonly profiles: NetworkMcpProfiles;
  readonly sources?: import('../web/live-sources.js').LiveSources | undefined;
  /** An explicit authored web_search grant does not include managed MCP. */
  readonly keyedOnly?: boolean;
  /** Display only. A namespaced tool ID alone cannot identify a guided attachment. */
  readonly networkTool?: ((id: string) => boolean) | undefined;
  readonly guidedVersion?: ((id: string) => string | undefined) | undefined;
  /** A local, display-only view of the active chat. The bare Home has no registry. */
  readonly chat?: (
    id: string,
  ) => Pick<
    import('../web/web-turn.js').SearchFacts,
    'mode' | 'toolModel' | 'inRegistry' | 'autoAccepted'
  >;
  /** One synchronous display projection per tool page. Never reused across reads. */
  readonly chatSnapshot?: () => NonNullable<NetworkReviewAccess['chat']>;
  readonly recipients: () => WebRecipients | undefined;
  readonly tty: { readonly isTTY?: boolean };
}

export interface ScopedMcpReview extends McpRegistrationSelection {
  readonly scope: McpAttachmentScope;
  readonly revision: string;
}

/** Filter the complete live listing through the same compiler used at dispatch.
 * Descriptions and property names are untrusted and do not supply review copy. */
export function networkReviewTools(target: NetworkAttachmentTarget, live: McpDiscovery) {
  const guided = target.network.purpose === 'guided-search';
  const { admitted } = buildServerToolDefs(
    target.id,
    live.tools,
    guided ? [GUIDED_SEARCH_TOOL] : undefined,
  );
  const proofs = mcpLiveToolProofs(target.id, live);
  const unique = new Map<string, number>();
  for (const proof of proofs) unique.set(proof.id, (unique.get(proof.id) ?? 0) + 1);
  const summaries = new Map<string, string>();
  for (const [def, tool] of admitted) {
    const schema = tool.inputSchema;
    const properties =
      typeof schema['properties'] === 'object' && schema['properties'] !== null
        ? Object.keys(schema['properties']).length
        : 0;
    const required = Array.isArray(schema['required']) ? schema['required'].length : 0;
    summaries.set(
      def.id,
      `${properties} input field${properties === 1 ? '' : 's'}, ${required} required`,
    );
  }
  const tools = proofs.filter(
    (tool) =>
      compatibleNetworkId(tool.id) &&
      unique.get(tool.id) === 1 &&
      summaries.has(tool.id) &&
      (!guided ||
        (tool.name === GUIDED_SEARCH_TOOL && tool.schema === target.network.guidedSchema)),
  );
  return { tools, summaries, omitted: (live.omittedCount ?? 0) + live.tools.length - tools.length };
}

export function networkScopeLines(target: NetworkAttachmentTarget) {
  return [
    target.scope === 'project'
      ? 'This project only · ' + exactMcpReviewValue(target.network.projectRoot)
      : 'Operator scope · Also applies in other projects without a project decision.',
    'Destination · ' + exactMcpReviewValue(target.network.endpoint),
    ...(target.network.continuationPath
      ? [
          'SSE POST · ' +
            exactMcpReviewValue(target.network.continuationPath) +
            ' · The server supplies the query.',
        ]
      : target.entry.registration.transport === 'sse'
        ? target.network.bindingVersion
          ? ['SSE POST · Exact stream URL only.']
          : ['SSE POST · Server selects a path on the same origin. It supplies the query.']
        : []),
    target.network.bindingVersion ? 'Uses the approved server key.' : 'No server key.',
    ...(target.network.local ? ['Local endpoint exception enabled.'] : []),
    ...(target.network.purpose === 'guided-search'
      ? [
          'Only for project Search. Exa receives each public phrase twice, as query and objective. Five results requested.',
        ]
      : []),
    'Tool IDs over 64 characters including the server name are unavailable in chat.',
    'Tools can send data or change remote state.',
    target.network.purpose === 'tools'
      ? 'The server may charge for calls, including queued Auto calls. Model budgets do not cap those charges.'
      : 'Limited account-free access. No automatic switch to paid search.',
    'Messages and terminal scrollback may retain facts and links.',
  ];
}

export function prepareMcpAutoReview(
  context: McpRegistrationContext,
  selected: ScopedMcpReview,
  access: NetworkReviewAccess,
) {
  const row = findMcpSelection(context, selected);
  if (!row) return permissionConflict();
  const decision = inspectMcpAttachment(context, row.registration.name, selected.scope);
  if (
    decision?.state !== 'approved' ||
    decision.token !== selected.revision ||
    !decision.payload.networkPurpose
  )
    return permissionConflict();
  const target = prepareNetworkAttachmentTarget(
    context,
    row,
    selected.scope,
    access.profiles,
    decision.payload.networkPurpose,
  );
  const recipients = reviewedRecipients(() => access.recipients());
  if (!target || !recipients) return permissionConflict();
  const prepared = prepareNetworkAuto(target, selected.revision, recipients, access.tty);
  if (!prepared.offered.length) return permissionConflict();
  const names = new Map(
    decision.payload.tools
      .filter((t) => prepared.offered.includes(t.id))
      .map((t) => [t.id, exactMcpReviewValue(t.name)]),
  );
  return {
    describe: (id: string) => id + ' · ' + (names.get(id) ?? permissionConflict()),
    lines: [
      'Registration · ' + exactMcpReviewValue(target.name) + ' · ' + row.source,
      ...networkScopeLines(target),
      'Results go to ' + recipients.labels.map(exactMcpReviewValue).join(', ') + '.',
      'In Auto these tools can run without a prompt, including on queued turns. Calls can incur charges or change remote data.',
      'This replaces the previous Auto selection for this scope. It persists across chats and restarts until stopped or invalidated.',
      'Auto also requires separate acceptance of its risks. Ask and Accept Edits still review every call.',
    ],
    ...prepared,
  };
}

export function stopMcpAuto(
  context: McpRegistrationContext,
  selected: ScopedMcpReview,
  expected: string,
  assertCurrent: () => void,
) {
  const row = findMcpSelection(context, selected);
  if (!row) return permissionConflict();
  const name = row.registration.name;
  return withdrawNetworkAuto(context, name, selected.scope, expected, () => {
    assertCurrent();
    const current = inspectMcpAttachment(context, name, selected.scope);
    if (
      current?.state !== 'approved' ||
      current.token !== selected.revision ||
      networkAutoForSubject(resolveHomeDir(context), current.subject).version !== expected
    )
      return permissionConflict();
  });
}

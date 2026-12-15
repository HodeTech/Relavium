import { randomUUID } from 'node:crypto';

import { McpAuthorityDatabaseError, type McpAuthorityDatabase } from '@relavium/db';
import { namespacedId, type McpDiscovery } from '@relavium/mcp';
import { canonicalJson } from '@relavium/shared';

import { resolveHomeDir } from '../config/load.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { withMcpOperatorClaim } from '../config/write.js';
import {
  currentMcpAttachmentTarget,
  mcpAttachmentSubject,
  mcpAttachmentProjectIdentity,
  type McpAttachmentScope,
  GUIDED_SEARCH_TOOL,
  type AttachmentTarget,
} from './attachment-target.js';
import {
  mcpAttachmentAnchorReader,
  publishMcpAttachmentAnchor,
  readMcpDecisionAnchor,
} from './attachment-anchor.js';
import {
  anchorDigest,
  autoSubject,
  attachmentSchema,
  attachmentSubject,
  publishWithdrawal,
  type McpAttachedTool,
} from './attachment-records.js';
import {
  inspectPermission,
  permissionDigest,
  withdrawDependentPermission,
} from './anchored-permission.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import type { McpRegistrationContext } from './registrations.js';

export type { McpAttachedTool } from './attachment-records.js';

export function mcpLiveToolProofs(server: string, live: McpDiscovery): readonly McpAttachedTool[] {
  const ambiguous = new Set(live.ambiguousIds);
  return live.tools.flatMap((tool) => {
    const id = namespacedId(server, tool.name);
    return id === undefined || ambiguous.has(id) || containsCredentialText(tool.name)
      ? []
      : [{ id, name: tool.name, schema: mcpDigest([canonicalJson(tool.inputSchema)]) }];
  });
}

function reviewToken(decision: string | undefined, marker: string | undefined): string | undefined {
  return decision === undefined && marker === undefined
    ? undefined
    : mcpDigest(['mcp-attachment-review-v1', decision ?? null, marker ?? null]);
}

function inspectSubject(
  home: string,
  store: McpAuthorityDatabase,
  subject: string,
  readMarker = (key: string) => readMcpDecisionAnchor(home, key),
) {
  const row = store.read(attachmentSubject(subject));
  if (row === undefined) return undefined;
  const digest = anchorDigest(subject, row.revision, row.state, row.payload);
  const marker = readMarker(subject);
  return {
    ...row,
    subject,
    token: mcpDigest(['mcp-attachment-review-v1', digest, marker ?? null]),
    current: marker === digest,
  };
}

/** Recovery cannot depend on the operator still having the registration
 * in TOML. A name from another project never supplies a project decision. */
export function guidedAutoDecisions(context: McpRegistrationContext, identity: string) {
  const home = resolveHomeDir(context);
  return (
    withLocalMcpAuthority(home, false, (store) => {
      const marker = mcpAttachmentAnchorReader(home, true);
      return store.guidedRegistrationNames().flatMap((name) => {
        try {
          const subject = mcpAttachmentSubject(context, name, 'project', identity);
          const decision = subject && inspectSubject(home, store, subject, marker);
          if (
            !decision ||
            decision.state !== 'approved' ||
            decision.payload.registrationName !== name ||
            decision.payload.networkPurpose !== 'guided-search' ||
            decision.payload.scope !== 'project' ||
            decision.payload.registrationSource !== 'operator'
          )
            return [];
          const auto = inspectPermission(
            home,
            autoSubject(permissionDigest.parse(decision.subject)),
            store,
            marker,
          );
          return auto.state === 'off'
            ? []
            : [
                {
                  name,
                  revision: decision.token,
                  version: auto.version,
                  needsReview: !decision.current || auto.state === 'review_required',
                },
              ];
        } catch {
          // A broken independent decision cannot hide a readable withdrawal.
          return [null];
        }
      });
    }) ?? []
  );
}

export function mcpAttachmentVersion(target: AttachmentTarget): string | undefined {
  const home = resolveHomeDir(target.context);
  return (
    withLocalMcpAuthority(
      home,
      false,
      (store) => inspectSubject(home, store, target.subject)?.token,
    ) ?? reviewToken(undefined, readMcpDecisionAnchor(home, target.subject))
  );
}

function markerWithoutDecision(marker: string | undefined) {
  return marker === undefined ? undefined : { state: 'repair_required' as const };
}

export function inspectMcpAttachment(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
  projectIdentity?: string,
) {
  const subject = mcpAttachmentSubject(context, name, scope, projectIdentity);
  if (subject === undefined) return undefined;
  const home = resolveHomeDir(context);
  return (
    withLocalMcpAuthority(home, false, (store) => inspectSubject(home, store, subject)) ??
    markerWithoutDecision(readMcpDecisionAnchor(home, subject))
  );
}

export function readMcpAttachmentDecisions(
  context: McpRegistrationContext,
  names: readonly string[],
  /** Collect related display facts synchronously while the read-only store
   * is open. Never retain its handle across the panel's asynchronous work. */
  inspectRelated?: (
    decision: NonNullable<ReturnType<typeof inspectSubject>>,
    store: McpAuthorityDatabase,
    readMarker: ReturnType<typeof mcpAttachmentAnchorReader>,
    project: string | null,
  ) => void,
) {
  const home = resolveHomeDir(context);
  const projectKey = mcpAttachmentProjectIdentity(context);
  type Decisions = Partial<
    Record<McpAttachmentScope, NonNullable<ReturnType<typeof inspectMcpAttachment>>>
  >;
  const result = new Map<string, Decisions>();
  if (names.length === 0) return result;
  const readMarker = mcpAttachmentAnchorReader(home, true);
  const inspect = (store?: McpAuthorityDatabase) => {
    for (const name of names) {
      const scopes: Decisions = {};
      for (const scope of ['operator', 'project'] as const) {
        const subject = mcpAttachmentSubject(context, name, scope, projectKey);
        if (subject === undefined) continue;
        try {
          const row =
            store === undefined ? undefined : inspectSubject(home, store, subject, readMarker);
          if (row?.state === 'approved' && store)
            inspectRelated?.(row, store, readMarker, projectKey);
          const decision = row ?? markerWithoutDecision(readMarker(subject));
          if (decision !== undefined) scopes[scope] = decision;
        } catch {
          // An unsafe subject stays fenced and still shadows a wider grant.
          scopes[scope] = { state: 'repair_required' };
        }
      }
      result.set(name, scopes);
    }
    return result;
  };
  return withLocalMcpAuthority(home, false, inspect) ?? inspect();
}

export class McpDetachRequired extends Error {
  constructor() {
    super(
      'Detach the current tools in this scope before changing between project Search and general tools.',
    );
  }
}

export function assertMcpAttachmentPurpose(
  target: AttachmentTarget,
  previous: 'guided-search' | 'tools' | undefined,
) {
  if (
    (previous === 'guided-search') !==
    ('network' in target && target.network.purpose === 'guided-search')
  )
    throw new McpDetachRequired();
}

export class McpListingUnavailable extends Error {
  readonly reason: 'discovery_incomplete' | 'no_eligible_tools';
  readonly omitted: number;
  constructor(complete: boolean, omitted: number) {
    super(
      complete
        ? 'No eligible tools. ' + omitted + ' unavailable or outside scope.'
        : 'The tool listing was incomplete. Check the connection and try again.',
    );
    this.reason = complete ? 'no_eligible_tools' : 'discovery_incomplete';
    this.omitted = omitted;
  }
}

export class McpAttachmentTooLargeError extends Error {
  constructor() {
    super('Select fewer MCP tools. The previous approval is unchanged.');
  }
}

export function approveMcpAttachment(
  target: AttachmentTarget,
  live: McpDiscovery,
  toolIds: readonly string[],
  expected: string | undefined,
  assertCurrent: () => void,
): string {
  const home = resolveHomeDir(target.context);
  if (!('network' in target) && target.testOnly === true)
    throw new McpAuthorityDatabaseError('conflict');
  const allowed = new Set(toolIds);
  const tools = mcpLiveToolProofs(target.id, live).filter(({ id }) => allowed.has(id));
  if (
    'network' in target &&
    target.network.purpose === 'guided-search' &&
    (tools.length !== 1 ||
      tools[0]?.name !== GUIDED_SEARCH_TOOL ||
      tools[0].schema !== target.network.guidedSchema)
  )
    throw new McpAuthorityDatabaseError('conflict');
  if (tools.length !== allowed.size || tools.length === 0 || toolIds.length !== allowed.size)
    throw new McpAuthorityDatabaseError('conflict');
  return withMcpOperatorClaim(
    home,
    (verify) => {
      const result = withLocalMcpAuthority(home, true, (store) => {
        const subject = attachmentSubject(target.subject);
        assertCurrent();
        verify();
        if (!currentMcpAttachmentTarget(target)) throw new McpAuthorityDatabaseError('conflict');
        const current = inspectSubject(home, store, target.subject);
        const token =
          current?.token ?? reviewToken(undefined, readMcpDecisionAnchor(home, target.subject));
        if (token !== expected) throw new McpAuthorityDatabaseError('conflict');
        // A dedicated search attachment must first be detached before it can
        // become a general tool attachment or replace one in this scope.
        if (current?.state === 'approved')
          assertMcpAttachmentPurpose(target, current.payload.networkPurpose);
        const previousRevision = current?.revision ?? 0;
        const payload = attachmentSchema.parse({
          decisionId: randomUUID(),
          registrationName: target.name,
          registrationSource: target.entry.source,
          scope: target.scope,
          ...('network' in target ? { networkPurpose: target.network.purpose } : {}),
          proof: target.proof,
          registrationRevision: target.registrationRevision,
          protocolVersion: live.identity.protocolVersion,
          tools: [...tools],
        });
        // Match mcp-authority-store.decisionRow before changing the independent marker.
        if (JSON.stringify(payload).length > 64 * 1024) throw new McpAttachmentTooLargeError();
        if (current?.payload.networkPurpose)
          withdrawDependentPermission(home, store, autoSubject(target.subject), verify);
        const anchor = anchorDigest(target.subject, previousRevision + 1, 'approved', payload);
        publishMcpAttachmentAnchor(home, target.subject, anchor, verify);
        store.append(subject, previousRevision, {
          state: 'approved',
          recordedAt: Date.now(),
          payload,
        });
        return mcpDigest(['mcp-attachment-review-v1', anchor, anchor]);
      });
      if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
      return result;
    },
    true,
  );
}

export function withdrawMcpAttachment(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
  revision: string,
  assertAdmitting: () => void,
): string {
  const home = resolveHomeDir(context);
  return withMcpOperatorClaim(home, (verify) => {
    const current = inspectMcpAttachment(context, name, scope);
    if (current === undefined || current.state === 'repair_required' || current.token !== revision)
      throw new McpAuthorityDatabaseError('conflict');
    const result = withLocalMcpAuthority(
      home,
      true,
      (store) => {
        verify();
        assertAdmitting();
        if (current.state === 'withdrawn' && current.current) return current.token;
        return publishWithdrawal(home, store, current, verify);
      },
      true,
    );
    if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
    return result;
  });
}

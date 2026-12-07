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
  type McpAttachmentTarget,
} from './attachment-target.js';
import { publishMcpAttachmentAnchor, readMcpAttachmentAnchor } from './attachment-anchor.js';
import {
  anchorDigest,
  attachmentSchema,
  attachmentSubject,
  publishWithdrawal,
  type McpAttachedTool,
} from './attachment-records.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import type { McpRegistrationContext } from './registrations.js';

export type { McpAttachedTool } from './attachment-records.js';

export function mcpLiveToolProofs(server: string, live: McpDiscovery): readonly McpAttachedTool[] {
  return live.tools.flatMap((tool) => {
    const id = namespacedId(server, tool.name);
    return id === undefined || containsCredentialText(tool.name)
      ? []
      : [{ id, name: tool.name, schema: mcpDigest([canonicalJson(tool.inputSchema)]) }];
  });
}

function reviewToken(decision: string | undefined, marker: string | undefined): string | undefined {
  return decision === undefined && marker === undefined
    ? undefined
    : mcpDigest(['mcp-attachment-review-v1', decision ?? null, marker ?? null]);
}

function inspectSubject(home: string, store: McpAuthorityDatabase, subject: string) {
  const row = store.read(attachmentSubject(subject));
  if (row === undefined) return undefined;
  const digest = anchorDigest(subject, row.revision, row.state, row.payload);
  const marker = readMcpAttachmentAnchor(home, subject);
  return {
    ...row,
    subject,
    token: mcpDigest(['mcp-attachment-review-v1', digest, marker ?? null]),
    current: marker === digest,
  };
}

export function mcpAttachmentVersion(target: McpAttachmentTarget): string | undefined {
  const home = resolveHomeDir(target.context);
  return (
    withLocalMcpAuthority(
      home,
      false,
      (store) => inspectSubject(home, store, target.subject)?.token,
    ) ?? reviewToken(undefined, readMcpAttachmentAnchor(home, target.subject))
  );
}

export function inspectMcpAttachment(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
) {
  const subject = mcpAttachmentSubject(context, name, scope);
  if (subject === undefined) return undefined;
  const home = resolveHomeDir(context);
  return withLocalMcpAuthority(home, false, (store) => inspectSubject(home, store, subject));
}

export function readMcpAttachmentDecisions(
  context: McpRegistrationContext,
  names: readonly string[],
) {
  const home = resolveHomeDir(context);
  const projectKey = mcpAttachmentProjectIdentity(context);
  type Decisions = Partial<
    Record<McpAttachmentScope, NonNullable<ReturnType<typeof inspectSubject>>>
  >;
  const result = new Map<string, Decisions>();
  return (
    withLocalMcpAuthority(home, false, (store) => {
      for (const name of names) {
        const scopes: Decisions = {};
        for (const scope of ['operator', 'project'] as const) {
          const subject = mcpAttachmentSubject(context, name, scope, projectKey);
          if (subject === undefined) continue;
          const row = inspectSubject(home, store, subject);
          if (row !== undefined) scopes[scope] = row;
        }
        result.set(name, scopes);
      }
      return result;
    }) ?? result
  );
}

export function approveMcpAttachment(
  target: McpAttachmentTarget,
  live: McpDiscovery,
  toolIds: readonly string[],
  expected: string | undefined,
  assertCurrent: () => void,
): string {
  const home = resolveHomeDir(target.context);
  if (target.testOnly === true) throw new McpAuthorityDatabaseError('conflict');
  const allowed = new Set(toolIds);
  const tools = mcpLiveToolProofs(target.id, live).filter(({ id }) => allowed.has(id));
  if (tools.length !== allowed.size || tools.length === 0)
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
          current?.token ?? reviewToken(undefined, readMcpAttachmentAnchor(home, target.subject));
        if (token !== expected) throw new McpAuthorityDatabaseError('conflict');
        const previousRevision = current?.revision ?? 0;
        const payload = attachmentSchema.parse({
          decisionId: randomUUID(),
          registrationName: target.name,
          registrationSource: target.entry.source,
          scope: target.scope,
          proof: target.proof,
          registrationRevision: target.registrationRevision,
          protocolVersion: live.identity.protocolVersion,
          tools: [...tools],
        });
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
    if (current === undefined || current.token !== revision)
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

import { McpAuthorityDatabaseError } from '@relavium/db';
import { INGRESS_BOUNDS, type McpDiscovery } from '@relavium/mcp';
import { canonicalJson, mcpServerNamespace } from '@relavium/shared';
import { z } from 'zod';

import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
import {
  currentMcpAttachmentTarget,
  mcpAttachmentSubject,
  type McpAttachmentScope,
  type McpAttachmentTarget,
} from './attachment-target.js';
import { publishMcpAttachmentAnchor, readMcpAttachmentAnchor } from './attachment-anchor.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import type { McpRegistrationContext } from './registrations.js';

const HEX = /^[0-9a-f]{64}$/u;
const toolSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(128),
    schema: z.string().regex(HEX),
  })
  .strict();
const attachmentSchema = z
  .object({
    proof: z.string().regex(HEX),
    registrationRevision: z.string().regex(HEX),
    protocolVersion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    tools: z.array(toolSchema).min(1).max(INGRESS_BOUNDS.toolsPerServer),
  })
  .strict()
  .refine(
    ({ tools }) =>
      new Set(tools.map(({ id }) => id)).size === tools.length &&
      new Set(tools.map(({ name }) => name)).size === tools.length,
  );
export type McpAttachedTool = z.infer<typeof toolSchema>;

function anchorDigest(
  subject: string,
  revision: number,
  state: string,
  payload: z.infer<typeof attachmentSchema>,
) {
  return mcpDigest(['mcp-attachment-anchor-v1', subject, revision, state, canonicalJson(payload)]);
}

function attachmentSubject(subject: string) {
  return { kind: 'attachment' as const, subject, schema: attachmentSchema };
}

export function mcpAttachmentRevision(subject: string, revision: number): string {
  return mcpDigest(['mcp-attachment-revision-v1', subject, revision]);
}

export function mcpLiveToolProofs(server: string, live: McpDiscovery): readonly McpAttachedTool[] {
  return live.tools.map((tool) => ({
    id: mcpAttachedToolId(server, tool.name),
    name: tool.name,
    schema: mcpDigest([canonicalJson(tool.inputSchema)]),
  }));
}

export function mcpAttachedToolId(server: string, name: string): string {
  return 'mcp_' + server + '_' + mcpServerNamespace(name);
}

export function inspectMcpAttachment(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
) {
  const subject = mcpAttachmentSubject(context, name, scope);
  if (subject === undefined) return undefined;
  const row = withLocalMcpAuthority(resolveHomeDir(context), false, (store) =>
    store.read(attachmentSubject(subject)),
  );
  return row === undefined
    ? undefined
    : {
        ...row,
        subject,
        token: mcpAttachmentRevision(subject, row.revision),
        current:
          readMcpAttachmentAnchor(resolveHomeDir(context), subject) ===
          anchorDigest(subject, row.revision, row.state, row.payload),
      };
}

export function approveMcpAttachment(
  target: McpAttachmentTarget,
  live: McpDiscovery,
  toolIds: readonly string[],
  expected: number,
  assertCurrent: () => void,
): string {
  const home = resolveHomeDir(target.context);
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
        if ((store.read(subject)?.revision ?? 0) !== expected)
          throw new McpAuthorityDatabaseError('conflict');
        const payload = attachmentSchema.parse({
          proof: target.proof,
          registrationRevision: target.registrationRevision,
          protocolVersion: live.identity.protocolVersion,
          tools: [...tools],
        });
        publishMcpAttachmentAnchor(
          home,
          target.subject,
          anchorDigest(target.subject, expected + 1, 'approved', payload),
          verify,
        );
        return store.append(subject, expected, {
          state: 'approved',
          recordedAt: Date.now(),
          payload,
        });
      });
      if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
      return mcpAttachmentRevision(target.subject, result);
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
        if (current.state === 'withdrawn' && current.current) return current.revision;
        publishMcpAttachmentAnchor(
          home,
          current.subject,
          anchorDigest(current.subject, current.revision + 1, 'withdrawn', current.payload),
          verify,
        );
        return store.append(attachmentSubject(current.subject), current.revision, {
          state: 'withdrawn',
          payload: current.payload,
          recordedAt: Date.now(),
        });
      },
      true,
    );
    if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
    return mcpAttachmentRevision(current.subject, result);
  });
}

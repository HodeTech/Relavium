import { randomUUID } from 'node:crypto';

import type { McpAuthorityDatabase, McpAuthorityDecision } from '@relavium/db';
import { INGRESS_BOUNDS } from '@relavium/mcp';
import { canonicalJson } from '@relavium/shared';
import { z } from 'zod';

import { publishMcpAttachmentAnchor } from './attachment-anchor.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';

const HEX = /^[0-9a-f]{64}$/u;
const toolSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(128),
    schema: z.string().regex(HEX),
  })
  .strict();
export const attachmentSchema = z
  .object({
    decisionId: z.string().uuid(),
    registrationName: z.string().min(1).max(128).optional(),
    registrationSource: z.enum(['operator', 'workspace', 'project']).optional(),
    scope: z.enum(['operator', 'project']).optional(),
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

export function anchorDigest(
  subject: string,
  revision: number,
  state: string,
  payload: z.infer<typeof attachmentSchema>,
) {
  return mcpDigest(['mcp-attachment-anchor-v1', subject, revision, state, canonicalJson(payload)]);
}

export function attachmentSubject(subject: string) {
  return { kind: 'attachment' as const, subject, schema: attachmentSchema };
}

export function readOperatorRegistrationAttachments(home: string, name: string) {
  return (
    withLocalMcpAuthority(home, false, (store) =>
      store.operatorRegistrationAttachments(name, attachmentSchema),
    ) ?? []
  );
}

export function publishWithdrawal(
  home: string,
  store: McpAuthorityDatabase,
  row: McpAuthorityDecision<z.infer<typeof attachmentSchema>> & { readonly subject: string },
  verify: () => void,
): string {
  const payload = { ...row.payload, decisionId: randomUUID() };
  const anchor = anchorDigest(row.subject, row.revision + 1, 'withdrawn', payload);
  publishMcpAttachmentAnchor(home, row.subject, anchor, verify);
  store.append(attachmentSubject(row.subject), row.revision, {
    state: 'withdrawn',
    payload,
    recordedAt: Date.now(),
  });
  return mcpDigest(['mcp-attachment-review-v1', anchor, anchor]);
}

/** The caller holds the operator registration claim through withdrawal and config publication. */
export function withdrawOperatorRegistrationAttachments(
  home: string,
  name: string,
  verify: () => void,
): void {
  withLocalMcpAuthority(
    home,
    true,
    (store) =>
      store.admit(() => {
        const rows = store.operatorRegistrationAttachments(name, attachmentSchema);
        for (const row of rows) {
          verify();
          publishWithdrawal(home, store, row, verify);
        }
      }),
    true,
  );
}

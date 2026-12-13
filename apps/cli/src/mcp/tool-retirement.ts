import { compareCodeUnits } from '@relavium/shared';
import { McpAuthorityDatabaseError, type McpAuthorityDatabase } from '@relavium/db';
import { INGRESS_BOUNDS, type McpDiscovery } from '@relavium/mcp';
import { z } from 'zod';

import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { mcpLiveToolProofs } from './attachment-authority.js';
import type { McpAttachedTool } from './attachment-records.js';
import { publishMcpAttachmentAnchor, readMcpAttachmentAnchor } from './attachment-anchor.js';
import { mcpAttachmentProjectIdentity } from './attachment-target.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import type { McpRegistrationContext } from './registrations.js';

const retirementSchema = z
  .object({
    ids: z.array(z.string().min(1).max(128)).max(INGRESS_BOUNDS.toolsPerServer),
  })
  .strict();

/** A live schema observation can restrict its exact approval only in the workspace that observed it. */
export function mcpToolRetirements(
  context: McpRegistrationContext,
  approval: { readonly subject: string; readonly token: string },
  heldClaim?: () => void,
) {
  const home = resolveHomeDir(context);
  const subject = {
    kind: 'attachment' as const,
    subject: mcpDigest([
      'mcp-tool-retirement-v1',
      approval.subject,
      approval.token,
      mcpAttachmentProjectIdentity(context),
    ]),
    schema: retirementSchema,
  };
  const digest = (revision: number, ids: readonly string[]) =>
    mcpDigest([subject.subject, revision, ids]);
  const checked = (store: McpAuthorityDatabase | undefined) => {
    const current = store?.read(subject);
    const marker = readMcpAttachmentAnchor(home, subject.subject);
    if (
      marker !== (current === undefined ? undefined : digest(current.revision, current.payload.ids))
    )
      throw new McpAuthorityDatabaseError('unavailable');
    return current;
  };
  return {
    read(): readonly string[] {
      const result = withLocalMcpAuthority(home, false, (store) => ({ current: checked(store) }));
      return (result === undefined ? checked(undefined) : result.current)?.payload.ids ?? [];
    },
    record(affected: readonly string[], assertCurrent: () => void): void {
      if (affected.length === 0) return;
      const write = (verify: () => void) => {
        verify();
        assertCurrent();
        const result = withLocalMcpAuthority(
          home,
          true,
          (store) => {
            const current = checked(store);
            const previous = current?.payload.ids ?? [];
            const ids = [...new Set([...previous, ...affected])].sort(compareCodeUnits);
            if (ids.length === previous.length) return previous.length;
            const revision = current?.revision ?? 0;
            publishMcpAttachmentAnchor(home, subject.subject, digest(revision + 1, ids), verify);
            store.append(subject, revision, {
              state: 'withdrawn',
              payload: { ids },
              recordedAt: Date.now(),
            });
            return ids.length;
          },
          true,
        );
        if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
      };
      if (heldClaim) write(heldClaim);
      else withMcpOperatorClaim(home, write);
    },
  };
}

/** Restrict a previously approved tool set using a complete live discovery. */
export function reconcileMcpToolRetirements(
  retirement: ReturnType<typeof mcpToolRetirements>,
  approval: { readonly protocolVersion: string; readonly tools: readonly McpAttachedTool[] },
  server: string,
  discovery: McpDiscovery,
  assertCurrent: () => void,
): Set<string> {
  assertCurrent();
  const observed = new Map<string, McpAttachedTool | undefined>();
  if (discovery.identity.protocolVersion === approval.protocolVersion) {
    for (const tool of mcpLiveToolProofs(server, discovery)) {
      observed.set(tool.id, observed.has(tool.id) ? undefined : tool);
    }
  }
  const affected = approval.tools.filter(({ id, name, schema }) => {
    const tool = observed.get(id);
    return tool?.name !== name || tool.schema !== schema;
  });
  retirement.record(
    affected.map(({ id }) => id),
    assertCurrent,
  );
  const retired = new Set(retirement.read());
  return new Set(approval.tools.flatMap(({ id }) => (retired.has(id) ? [] : [id])));
}

import { McpAuthorityDatabaseError, type McpAuthorityDatabase } from '@relavium/db';
import { INGRESS_BOUNDS } from '@relavium/mcp';
import { z } from 'zod';

import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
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
      withMcpOperatorClaim(home, (verify) => {
        assertCurrent();
        const result = withLocalMcpAuthority(
          home,
          true,
          (store) => {
            const current = checked(store);
            const previous = current?.payload.ids ?? [];
            const ids = [...new Set([...previous, ...affected])].sort();
            if (ids.length === previous.length) return true;
            const revision = current?.revision ?? 0;
            publishMcpAttachmentAnchor(home, subject.subject, digest(revision + 1, ids), verify);
            store.append(subject, revision, {
              state: 'withdrawn',
              payload: { ids },
              recordedAt: Date.now(),
            });
            return true;
          },
          true,
        );
        if (result !== true) throw new McpAuthorityDatabaseError('unavailable');
      });
    },
  };
}

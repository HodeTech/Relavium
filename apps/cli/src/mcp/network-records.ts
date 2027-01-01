import type { McpAuthorityDatabase } from '@relavium/db';
import { z } from 'zod';
import { mcpDigest } from './authority-store.js';

// Preserve the recorded endpoint exactly when checking its syntax.
const endpointSyntax = z.url();
export const destinationSchema = z
  .object({
    decisionId: z.string().uuid(),
    fingerprint: z.string().length(64),
    endpoint: z.string().refine((text) => endpointSyntax.safeParse(text).success),
    secretName: z.string().min(1).max(64),
    continuationPath: z.string().min(1).max(1024).optional(),
  })
  .strict();
export const credentialSchema = z
  .object({
    destinationRevision: z.number().int().positive(),
    fingerprint: z.string().length(64),
    currentId: z.string().uuid(),
  })
  .strict();

export function bindingSubject(source: string, project: string | undefined, name: string) {
  return mcpDigest(['mcp-bearer-v1', source, project ?? null, name]);
}

// The operator subject is independent of the TOML row and an attachment.
// The registration preview needs only a revision, never the account data.
export function operatorDestinationRevision(
  store: McpAuthorityDatabase,
  name: string,
): string | undefined {
  const subject = bindingSubject('operator', undefined, name);
  const destination = store.read({ kind: 'destination', subject, schema: destinationSchema });
  if (destination?.state !== 'approved') return undefined;
  const credential = store.read({ kind: 'credential', subject, schema: credentialSchema });
  return mcpDigest([
    subject,
    destination.revision,
    destination.payload.decisionId,
    credential?.revision ?? null,
    credential?.state ?? null,
    credential?.payload.currentId ?? null,
  ]);
}

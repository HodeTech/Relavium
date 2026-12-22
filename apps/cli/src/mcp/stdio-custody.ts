import { CliError } from '../process/cli-error.js';
import { classified } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';

import { McpAuthorityDatabaseError } from '@relavium/db';
import { z } from 'zod';

import { withMcpOperatorClaim } from '../config/write.js';
import { mcpSecretAccount } from '../secrets/mcp-secret.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { publishMcpAttachmentAnchor, readMcpAttachmentAnchor } from './attachment-anchor.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';

export const MAX_STDIO_SECRET_BYTES = 8192;

export function stdioSecretTooLong(value: string): boolean {
  return Buffer.byteLength(value) > MAX_STDIO_SECRET_BYTES;
}

const payload = z.object({ decisionId: z.string().uuid().optional() }).strict();

function subject(name: string) {
  return {
    kind: 'credential' as const,
    subject: mcpDigest(['mcp-stdio-v1', name]),
    schema: payload,
  };
}

function stdioSecretState(
  home: string,
  name: string,
  row:
    | {
        readonly revision: number;
        readonly state: string;
        readonly payload: z.infer<typeof payload>;
      }
    | undefined,
) {
  const id = subject(name).subject;
  const anchor = readMcpAttachmentAnchor(home, id);
  const decision = row?.payload.decisionId;
  const proof =
    row === undefined || decision === undefined
      ? undefined
      : mcpDigest([id, row.revision, row.state, decision]);
  return {
    state: row?.state,
    current: row === undefined ? anchor === undefined : proof !== undefined && proof === anchor,
    token: mcpDigest(['mcp-stdio-custody-v1', id, row ?? null, anchor ?? null]),
  };
}

export function inspectStdioSecret(home: string, name: string) {
  const row = withLocalMcpAuthority(home, false, (store) => store.read(subject(name)));
  return stdioSecretState(home, name, row);
}

/** Keep the established stdio keychain account and compare its managed revision before mutation. */
export function writeStdioSecret(
  home: string,
  name: string,
  secret: string | undefined,
  expected: string,
  keys: KeychainStore,
  assertAdmitting: () => void,
): string {
  if (secret !== undefined && stdioSecretTooLong(secret))
    throw new CliError(
      'invalid_invocation',
      `Use a credential of at most ${MAX_STDIO_SECRET_BYTES} bytes.`,
    );
  const result = withMcpOperatorClaim(
    home,
    (verify) =>
      withLocalMcpAuthority(home, true, (store) => {
        const id = subject(name);
        const previous = store.read(id);
        if (stdioSecretState(home, name, previous).token !== expected)
          throw new McpAuthorityDatabaseError('conflict');
        verify();
        assertAdmitting();
        const prev = previous?.revision ?? 0;
        const pendingDecision = randomUUID();
        publishMcpAttachmentAnchor(
          home,
          id.subject,
          mcpDigest([id.subject, prev + 1, 'pending', pendingDecision]),
          verify,
        );
        const pending = store.append(id, prev, {
          state: 'pending',
          payload: { decisionId: pendingDecision },
          recordedAt: Date.now(),
        });
        verify();
        assertAdmitting();
        const account = mcpSecretAccount(name);
        if (secret === undefined) keys.delete(account);
        else {
          keys.set(account, secret);
          if (keys.get(account) !== secret)
            throw classified('credential_failed', new McpAuthorityDatabaseError('unavailable'));
        }
        verify();
        const state = secret === undefined ? 'withdrawn' : 'approved';
        const payload = { decisionId: randomUUID() };
        publishMcpAttachmentAnchor(
          home,
          id.subject,
          mcpDigest([id.subject, pending + 1, state, payload.decisionId]),
          verify,
        );
        store.append(id, pending, { state, payload, recordedAt: Date.now() });
        return stdioSecretState(home, name, store.read(id)).token;
      }),
    true,
  );
  if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
  return result;
}

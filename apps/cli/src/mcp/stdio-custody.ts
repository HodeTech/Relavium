import { McpAuthorityDatabaseError } from '@relavium/db';
import { z } from 'zod';

import { withMcpOperatorClaim } from '../config/write.js';
import { mcpSecretAccount } from '../secrets/mcp-secret.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';

const payload = z.object({}).strict();

function subject(name: string) {
  return {
    kind: 'credential' as const,
    subject: mcpDigest(['mcp-stdio-v1', name]),
    schema: payload,
  };
}

export function inspectStdioSecret(home: string, name: string) {
  return withLocalMcpAuthority(home, false, (store) => store.read(subject(name)));
}

/** Keep the established stdio keychain account and compare its managed revision before mutation. */
export function writeStdioSecret(
  home: string,
  name: string,
  secret: string | undefined,
  expected: number,
  keys: KeychainStore,
  assertAdmitting: () => void,
): number {
  const result = withMcpOperatorClaim(
    home,
    (verify) =>
      withLocalMcpAuthority(home, true, (store) => {
        const id = subject(name);
        if ((store.read(id)?.revision ?? 0) !== expected)
          throw new McpAuthorityDatabaseError('conflict');
        verify();
        assertAdmitting();
        const pending = store.append(id, expected, {
          state: 'pending',
          payload: {},
          recordedAt: Date.now(),
        });
        verify();
        assertAdmitting();
        const account = mcpSecretAccount(name);
        if (secret === undefined) keys.delete(account);
        else {
          keys.set(account, secret);
          if (keys.get(account) !== secret) throw new McpAuthorityDatabaseError('unavailable');
        }
        verify();
        return store.append(id, pending, {
          state: secret === undefined ? 'withdrawn' : 'approved',
          payload: {},
          recordedAt: Date.now(),
        });
      }),
    true,
  );
  if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
  return result;
}

import { McpAuthorityDatabaseError } from '@relavium/db';
import { permissionConflict, type permissionSubject } from '../mcp/anchored-permission.js';
import { mcpDigest, withLocalMcpAuthority } from '../mcp/authority-store.js';

// ADR-0259/0261. Only the verified primary can identify this condition.
// Never recurse on a changed secondary or fall back on a generic read failure.
export function readSearchStore<T>(read: (scope: string | undefined) => T): T {
  try {
    return read(undefined);
  } catch (error) {
    if (!(error instanceof McpAuthorityDatabaseError) || !error.changedStore) throw error;
    return read(error.changedStore);
  }
}

// Independent markers for the separate account and its test receipts. The
// project selection deliberately keeps its original marker across stores.
export function accountSubject<T>(
  original: ReturnType<typeof permissionSubject<T>>,
  scope: string | undefined,
) {
  if (!scope) return original;
  return {
    ...original,
    subject: mcpDigest(['search-account-review-v1', original.subject, scope]),
    searchReviewScope: scope,
  };
}

// The secondary store verifies its own identity. Also verify that a
// restoration has not retired the scope during a keychain operation.
export function assertSearchScope(home: string, scope: string | undefined) {
  if (!scope) return;
  const current = readSearchStore(
    (changed) => changed ?? withLocalMcpAuthority(home, false, () => undefined),
  );
  if (current !== scope) return permissionConflict();
}

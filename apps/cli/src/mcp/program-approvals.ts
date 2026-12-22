import { basename } from 'node:path';

import { incident } from '../diagnostics/source.js';
import { mcpConsentPath } from '../engine/mcp-consent-gate.js';
import { appendRevocation, isMcpConsentDigest, readGrantLog } from '../engine/mcp-consent.js';
import { ISO_TIME } from '../permissions/file-state.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';

export type ForgetApproval =
  | 'absent'
  | 'changed'
  | 'unreadable'
  | 'uncertain'
  | 'approved'
  | 'forgotten';

/** No registration, program resolution, argument or environment data crosses this boundary. */
export function readProgramApprovals(home: string, read: 'requested' | 'reconcile' = 'requested') {
  const path = mcpConsentPath(home);
  const snapshot = readGrantLog(path);
  if (!snapshot) {
    if (read === 'requested') incident('mcp_consent_unreadable');
    return undefined;
  }
  return Array.from(snapshot.grants.values()).flatMap(({ digest, command, grantedAt }) => {
    if (!isMcpConsentDigest(digest)) return [];
    const candidate = basename(command);
    const label =
      /^[a-z0-9_.+-]{1,96}$/iu.test(candidate) && !containsCredentialText(candidate)
        ? candidate
        : 'Program name unavailable';
    return [
      {
        digest,
        label,
        date:
          ISO_TIME.test(grantedAt) && Number.isFinite(Date.parse(grantedAt))
            ? grantedAt
            : 'Date unavailable',
        forget(assertAdmitting: () => void): ForgetApproval {
          assertAdmitting();
          const current = readGrantLog(path);
          if (!current) {
            incident('mcp_consent_unreadable');
            return 'unreadable';
          }
          if (!current.grants.has(digest)) return 'absent';
          if (current.version !== snapshot.version) return 'changed';
          assertAdmitting();
          // ADR-0084 deliberately orders concurrent appends by file order. Never retry
          // a short or uncertain write. A later approval can win this very readback.
          let appended = true;
          try {
            appendRevocation(path, digest, new Date().toISOString());
          } catch {
            appended = false;
          }
          const after = readGrantLog(path);
          // An interrupted append and its failed readback describe one
          // uncertain change. A later explicit inspection is a new read.
          if (!appended || !after?.version) {
            incident('mcp_consent_unconfirmed');
            return 'uncertain';
          }
          return after.grants.has(digest) ? 'approved' : 'forgotten';
        },
      },
    ];
  });
}

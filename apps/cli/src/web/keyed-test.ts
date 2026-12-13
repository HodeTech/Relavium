import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withMcpOperatorClaim } from '../config/write.js';
import {
  permissionDigest,
  permissionConflict,
  permissionSubject,
  readPermission,
  replacePermission,
} from '../mcp/anchored-permission.js';
import type { KeyedProfile } from './keyed-account.js';
import type { KeyedSearchBinding } from './project-search.js';
import { prepareKeyedQuery } from './search-request.js';
import { sendKeyedSearch, searchOutcomes, searchSummary } from './keyed-transport.js';

const timestamp = z.number().int().safe().nonnegative();
const attempt = permissionSubject(
  'destination',
  ['management', 'exa-api-test'],
  z
    .object({
      id: z.string().uuid(),
      binding: permissionDigest,
      started: timestamp,
      checked: timestamp.nullable(),
      outcome: z.discriminatedUnion('phase', [
        z.object({ phase: z.literal('prepared') }).strict(),
        z
          .object({ phase: z.literal('settled'), sent: z.boolean(), state: z.enum(searchOutcomes) })
          .strict(),
      ]),
    })
    .strict(),
);

export const ACCOUNT_TEST_PHRASE = 'TypeScript documentation';
const uncertain = 'Previous test may have used credits. Check the account before testing again.';

/** A fresh confirmation can supersede a prepared attempt. It cannot
 * dispatch it again. The old row survives in the append-only journal. */
export function searchTestStatus(home: string, binding?: KeyedSearchBinding) {
  const row = readPermission(home, attempt);
  const prior = row.value;
  const same = !!prior && prior.binding === binding?.version;
  const last = prior?.outcome;
  const pending = row.state === 'review_required' || last?.phase === 'prepared';
  const summary = pending
    ? uncertain
    : last?.phase === 'settled' &&
        (same || (last.sent && ['timeout', 'cancelled', 'unavailable'].includes(last.state)))
      ? same
        ? searchSummary(last)
        : uncertain
      : undefined;
  return {
    version: row.version,
    checked: same ? (prior?.checked ?? undefined) : undefined,
    summary,
    pending,
  };
}

export function prepareSearchTest(
  home: string,
  profile: KeyedProfile,
  binding: KeyedSearchBinding,
  expected: string,
  assertCurrent: () => void,
) {
  const query = prepareKeyedQuery({ query: ACCOUNT_TEST_PHRASE, maxResults: 1 });
  if (!query || !binding.current()) return permissionConflict();
  let used = false;
  return async (signal: AbortSignal) => {
    if (used) return permissionConflict();
    used = true;
    const check = () => {
      signal.throwIfAborted();
      assertCurrent();
      if (!profile.current() || !binding.current()) return permissionConflict();
    };
    const prepared = withMcpOperatorClaim(home, (verify) => {
      const before = searchTestStatus(home, binding);
      if (before.version !== expected) return permissionConflict();
      const data = {
        id: randomUUID(),
        binding: binding.version,
        started: Date.now(),
        checked: before.checked ?? null,
        outcome: { phase: 'prepared' as const },
      };
      check();
      const version = replacePermission(home, attempt, expected, data, () => {
        verify();
        check();
      });
      return { data, version };
    });
    const current = () => {
      check();
      if (readPermission(home, attempt).version !== prepared.version) return permissionConflict();
    };
    const reply = await sendKeyedSearch({
      home,
      profile,
      binding,
      query,
      signal,
      current,
      admit: current,
      identify: () => 'test',
    });
    const settled = withMcpOperatorClaim(home, (verify) => {
      if (readPermission(home, attempt).version !== prepared.version) return false;
      let cancelled = signal.aborted;
      if (!cancelled) {
        try {
          check();
        } catch {
          cancelled = true;
        }
      }
      const state = cancelled ? ('cancelled' as const) : reply.state;
      const checked =
        reply.sent && (state === 'results' || state === 'empty')
          ? Date.now()
          : prepared.data.checked;
      replacePermission(
        home,
        attempt,
        prepared.version,
        { ...prepared.data, checked, outcome: { phase: 'settled', state, sent: reply.sent } },
        verify,
      );
      return !cancelled;
    });
    if (!settled || signal.aborted) return undefined;
    return searchSummary(reply);
  };
}

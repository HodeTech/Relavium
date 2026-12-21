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
import { accountSubject, assertSearchScope, readSearchStore } from './search-store.js';
import { prepareKeyedQuery } from './search-request.js';
import { sendKeyedSearch, searchOutcomes, searchSummary } from './keyed-transport.js';

const timestamp = z.number().int().safe().nonnegative().max(8640000000000000);
const maxOpen = 64;
const primary = permissionSubject(
  'destination',
  ['management', 'exa-api-test'],
  z
    .object({
      id: z.string().uuid(),
      binding: permissionDigest,
      started: timestamp,
      checked: timestamp.nullable(),
      // Preserve uncertain outcomes even if older records have fallen
      // outside the bounded set that can still settle individually.
      unresolved: z.boolean().optional(),
      previous: z.array(z.string().uuid()).max(maxOpen).optional(),
      // Each completion appends one revision. Keep the latest late receipt
      // alongside the current operation, linked to its own preparation.
      late: z
        .object({ id: z.string().uuid(), sent: z.boolean(), state: z.enum(searchOutcomes) })
        .strict()
        .optional(),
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
export function searchTestStatus(home: string, binding?: Pick<KeyedSearchBinding, 'version'>) {
  const { row, scope } = readSearchStore((scope) => ({
    row: readPermission(home, accountSubject(primary, scope)),
    scope,
  }));
  const prior = row.value;
  const same = !!prior && prior.binding === binding?.version;
  const last = prior?.outcome;
  const open = row.state === 'review_required' || last?.phase === 'prepared';
  const earlier = prior?.unresolved === true || !!prior?.previous?.length;
  const unknown =
    last?.phase === 'settled' &&
    last.sent &&
    ['timeout', 'cancelled', 'unavailable'].includes(last.state);
  const pending = open || earlier || unknown;
  const latest = open
    ? uncertain
    : last?.phase === 'settled'
      ? same
        ? searchSummary(last)
        : unknown
          ? uncertain
          : last.sent
            ? 'Previous key · Search sent. May use credits.'
            : 'Previous key · Search not sent.'
      : undefined;
  const late = prior?.late;
  const summary =
    [
      latest,
      late
        ? late.sent
          ? 'Earlier test · Search sent. May use credits.'
          : 'Earlier test · Search not sent.'
        : undefined,
      earlier ? 'Earlier test still unconfirmed. Check account credits.' : undefined,
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  return {
    version: row.version,
    searchReviewScope: scope,
    checked: same ? (prior?.checked ?? undefined) : undefined,
    summary,
    pending,
    outstanding: [
      ...(prior?.previous ?? []),
      ...(prior && last?.phase === 'prepared' ? [prior.id] : []),
    ],
    unresolved: row.state === 'review_required' || prior?.unresolved === true || unknown,
  };
}

export function prepareSearchTest(
  home: string,
  profile: KeyedProfile,
  binding: KeyedSearchBinding,
  expected: string,
  assertCurrent: () => void,
  work?: import('@relavium/db').EgressWorkOptions,
) {
  const scope = binding.searchReviewScope;
  const attempt = accountSubject(primary, scope);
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
      if (before.version !== expected || before.searchReviewScope !== scope)
        return permissionConflict();
      const data = {
        id: randomUUID(),
        binding: binding.version,
        started: Date.now(),
        checked: before.checked ?? null,
        previous: before.outstanding.slice(-maxOpen),
        unresolved: before.unresolved || before.outstanding.length > maxOpen,
        outcome: { phase: 'prepared' as const },
      };
      check();
      replacePermission(home, attempt, expected, data, () => {
        verify();
        check();
      });
      return data;
    });
    const current = () => {
      check();
      // Settling an older test can change the row while DNS is pending.
      // Only the exact confirmed attempt may still enter the opener.
      const head = readPermission(home, attempt).value;
      if (
        head?.id !== prepared.id ||
        head.binding !== prepared.binding ||
        head.started !== prepared.started ||
        head.outcome.phase !== 'prepared'
      )
        return permissionConflict();
    };
    const reply = await sendKeyedSearch({
      home,
      profile,
      binding,
      query,
      signal,
      work,
      current,
      admit: current,
      identify: () => 'test',
    });
    const settled = withMcpOperatorClaim(home, (verifyClaim) => {
      const verify = () => {
        verifyClaim();
        assertSearchScope(home, scope);
      };
      verify();
      const row = readPermission(home, attempt);
      const head = row.value;
      if (!head) return false;
      if (head.id !== prepared.id) {
        // A superseded caller can clear only its own pending entry. It
        // never verifies the account or changes the most recent outcome.
        if (!head.previous?.includes(prepared.id)) return false;
        const unknown = reply.sent && ['timeout', 'cancelled', 'unavailable'].includes(reply.state);
        replacePermission(
          home,
          attempt,
          row.version,
          {
            ...head,
            previous: head.previous.filter((id) => id !== prepared.id),
            late: { id: prepared.id, sent: reply.sent, state: reply.state },
            unresolved: head.unresolved === true || unknown,
          },
          verify,
        );
        return false;
      }
      if (head.outcome.phase !== 'prepared' || head.binding !== binding.version) return false;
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
        reply.sent && (state === 'results' || state === 'empty') ? Date.now() : prepared.checked;
      replacePermission(
        home,
        attempt,
        row.version,
        { ...head, checked, outcome: { phase: 'settled', state, sent: reply.sent } },
        verify,
      );
      return !cancelled;
    });
    if (!settled || signal.aborted) return undefined;
    return searchSummary(reply);
  };
}

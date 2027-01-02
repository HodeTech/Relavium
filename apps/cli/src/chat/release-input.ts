import {
  REVIEW_LIMITS,
  ReleaseReviewSchema,
  releaseTests,
  type ReleaseObservation,
} from '@relavium/shared';
import type { ToolHost, ReleaseLease } from '@relavium/core';
import { reviewGrant } from './review-grant.js';
import { ReviewReads } from './review-reads.js';
import { captureSuppliedReview, type ReviewSourceOwner } from './review-source.js';

// Bind the exact immutable pair, not a grant result. A decorated read
// may call out before the scope checks authority and needs its own guard.
type ReaderFs = NonNullable<ToolHost['fs']>;
const guardedReaders = new WeakMap<
  object,
  {
    readonly fs: ReaderFs;
    readonly live: () => boolean;
    readonly prepare: () => boolean;
    readonly check: () => boolean;
  }
>();

export function guardsReleaseRead(scope: object, fs: ReaderFs) {
  return guardedReaders.get(scope)?.fs === fs;
}

/** Always close the member and spending checks with the live lease.
 * Unknown scopes keep their own complete check as well. */
export function releaseDispatchReady(
  scope: ReturnType<ReleaseInput['scope']>,
  live: () => boolean,
  canSpend: () => boolean,
) {
  const guard = guardedReaders.get(scope);
  if (guard?.live === live) return guard.prepare() && canSpend() && guard.check();
  return scope.current() && canSpend() && live();
}

/** Only the independently supplied original collection can satisfy a read.
 * Never substitute a workspace read or reuse a previous reader's receipt. */
export function releaseInput(
  input: unknown,
  source: ReviewSourceOwner,
  reader: object,
  pages: unknown,
  offeredTests?: unknown,
) {
  const parsed = ReleaseReviewSchema.safeParse(input);
  if (!parsed.success) return;
  const plan = parsed.data;
  const tests = offeredTests === undefined ? undefined : releaseTests(plan, offeredTests);
  if (offeredTests !== undefined && !tests) return;
  // A lost origin invalidates the capture. A lost consumer retires that
  // exact reader, including a denial observed only inside ReviewReads.
  const authorized = reviewGrant();
  const consumers = new WeakMap<object, ReturnType<typeof reviewGrant>>();
  const captured = captureSuppliedReview(
    {
      get project() {
        return source.project;
      },
      get selector() {
        return source.selector;
      },
      get excluded() {
        return source.excluded;
      },
      current: () => authorized(() => source.current()),
      canRead: (path, version, recipient) => {
        const check = recipient === reader ? authorized : consumers.get(recipient);
        return !!check && check(() => source.canRead(path, version, recipient));
      },
    },
    reader,
    pages,
  );
  if (!captured) return;
  const order = plan.sections
    .flatMap((s) => [s.source, ...s.comparisons])
    .flatMap((row) => row.originals);
  if (tests) order.push(...tests);
  const valid =
    captured.inventory.members.length === order.length &&
    order.every((item, index) => {
      if (captured.inventory.members[index] !== item.member) return false;
      const member = captured.read(item.member, reader);
      return member?.version === item.version && member.text === JSON.stringify(item);
    });
  if (!valid || !captured.inventory.current()) {
    captured.release();
    return;
  }
  const reads = new ReviewReads(captured, {
    receiptCapacity:
      5 *
      Math.min(
        REVIEW_LIMITS.attempts,
        plan.sections.length * 10 + REVIEW_LIMITS.releaseReplacements + (tests ? 2 : 0),
      ),
    readBytes: 8388608,
  });
  // Keep the exact producing identity after its running scope closes.
  // Only recheck eligibility here. Reading still needs a live scope.
  const producers = new Set<ReleaseLease>();
  const permitted = (lease: ReleaseLease) =>
    lease.originals.every((o) => captured.eligible(o.member, lease));
  return Object.freeze({
    tests,
    get plan() {
      return structuredClone(plan);
    },
    current: () => captured.inventory.current(),
    withdrawn() {
      const lost: ReleaseLease[] = [];
      for (const lease of producers) {
        if (permitted(lease)) continue;
        producers.delete(lease);
        lost.push(lease);
      }
      return lost;
    },
    counts: () => reads.counts,
    release: () => {
      producers.clear();
      reads.close();
    },
    scope(lease: ReleaseLease, live: () => boolean) {
      if (!consumers.has(lease)) consumers.set(lease, reviewGrant());
      producers.add(lease);
      const allowed = new Map(lease.originals.map((item) => [item.member + '.json', item]));
      const seen = new Set<string>();
      const successful: Readonly<ReleaseObservation>[] = [];
      let invalid = false;
      // The book freezes the lease and every original. On each read, match
      // the receipt to those bytes before accepting it. Between reads,
      // recheck every member grant, including earlier observations, with
      // the same reader authority on both sides of the permission callbacks.
      // No receipt or route decision crosses from one lease to another.
      const active = reviewGrant();
      const check = () => !invalid && active(live) && !invalid;
      const prepare = () => check() && permitted(lease);
      const current = () => prepare() && check();
      const unavailable = () => Promise.reject(new Error('Unavailable release observation.'));
      const fs: ReaderFs = {
        writeFile: unavailable,
        listDirectory: unavailable,
        readFile: (path, options, signal) => {
          const item = allowed.get(path);
          if (
            !item ||
            signal?.aborted ||
            options.glob ||
            options.range ||
            seen.has(path) ||
            !prepare() ||
            signal?.aborted
          ) {
            invalid = true;
            return unavailable();
          }
          seen.add(path);
          // observe checks live before its first source callback. That is
          // the closing check for prepare, even for an unwrapped reader.
          const handle = reads.observe(item.member, { reader: lease, current: check }, signal);
          const member = handle && !signal?.aborted && reads.view(handle, lease);
          if (
            !handle ||
            !member ||
            signal?.aborted ||
            member.version !== item.version ||
            member.text !== JSON.stringify(item) ||
            !current() ||
            signal?.aborted
          ) {
            // Failed admission, receipt or permission is never evidence
            // of an unavailable original, even if a later check succeeds.
            invalid = true;
            return unavailable();
          }
          successful.push(item);
          return Promise.resolve({
            content: member.text,
            mimeType: 'application/json',
            sizeBytes: Buffer.byteLength(member.text),
            lastModified: '1970-01-01T00:00:00.000Z',
          });
        },
      };
      const scope = Object.freeze({
        host: { fs: Object.freeze(fs) },
        current,
        paths: [...allowed.keys()],
        observations: () => successful.slice(),
        omission: () => !invalid && successful.length === 4 && current(),
        complete: () => !invalid && seen.size === 5 && successful.length === 5 && current(),
      });
      guardedReaders.set(scope, { fs, live, prepare, check });
      return scope;
    },
  });
}
export type ReleaseInput = NonNullable<ReturnType<typeof releaseInput>>;

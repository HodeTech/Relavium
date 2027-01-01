/** ADR-0278. Text explicitly supplied to the foreground operation.
 * No filesystem lookup, path expansion or implicit workspace snapshot. */
import { reviewGrant } from './review-grant.js';
import { z } from 'zod';
import type { AdaptiveEvidence } from './adaptive-evidence.js';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';
import { randomUUID } from 'node:crypto';
import { REVIEW_LIMITS as cap, isAdaptiveReadPath } from '@relavium/shared';
import type { ReviewInventory } from '@relavium/core';

const identifier = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const memberSchema = z
  .object({
    id: identifier,
    path: z.string().min(1).max(512),
    version: identifier,
    text: z.string().max(cap.sourceBytes),
  })
  .strict();
const pageSchema = z
  .object({
    offset: z.number().int().min(0).max(cap.members),
    total: z.number().int().min(0).max(cap.members),
    final: z.boolean(),
    items: z.array(memberSchema).max(cap.members),
  })
  .strict();
export type SuppliedMember = Readonly<z.infer<typeof memberSchema>>;
const metadata = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((text) => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(text));

export interface ReviewSourceOwner {
  readonly project: string;
  readonly selector: string;
  readonly excluded: readonly string[];
  readonly current: () => boolean;
  readonly canRead: (path: string, version: string, reader: object) => boolean;
}

const normalized = (path: string) => path.normalize('NFKC').toLowerCase();
const literal = (path: string) =>
  path !== '.' &&
  isAdaptiveReadPath(path) &&
  !untrustedSecretMaskRanges(path).length &&
  normalized(path)
    .split('/')
    .every((part) => !/[. ]$/u.test(part));

function exclusionsValid(paths: readonly string[]) {
  return (
    Array.isArray(paths) &&
    paths.length <= cap.members &&
    paths.every((item) => typeof item === 'string' && literal(item))
  );
}

export function captureSuppliedReview(owner: ReviewSourceOwner, reader: object, pages: unknown) {
  const authorized = reviewGrant();
  if (
    !authorized(() => owner.current()) ||
    !metadata.safeParse(owner.project).success ||
    owner.project.length > 1024 ||
    !metadata.safeParse(owner.selector).success ||
    owner.selector.length > 1024 ||
    !Array.isArray(pages) ||
    !pages.length ||
    pages.length > cap.members ||
    !exclusionsValid(owner.excluded)
  )
    return;
  const { project, selector } = owner;
  const excluded = Object.freeze([...owner.excluded]);
  const omitted = new Set(excluded.map(normalized));
  if (omitted.size !== owner.excluded.length) return;
  const entries = new Map<string, SuppliedMember>();
  const paths = new Set<string>();
  const folders = new Set<string>();
  let total: number | undefined;
  let bytes = 0;
  for (let n = 0; n < pages.length; n++) {
    const raw: unknown = pages[n];
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('items' in raw) ||
      !Array.isArray(raw.items) ||
      entries.size + raw.items.length > cap.members
    )
      return;
    const parsed = pageSchema.safeParse(raw);
    if (!parsed.success) return;
    const page = parsed.data;
    total ??= page.total;
    if (
      page.offset !== entries.size ||
      page.total !== total ||
      page.final !== (n === pages.length - 1) ||
      (page.items.length === 0 && (total !== 0 || pages.length !== 1)) ||
      entries.size + page.items.length > total
    )
      return;
    for (const item of page.items) {
      const { id, path, version } = item;
      if (
        entries.has(id) ||
        !literal(path) ||
        !authorized(() => owner.canRead(path, version, reader))
      )
        return;
      const key = normalized(path);
      if (paths.has(key) || folders.has(key) || omitted.has(key)) return;
      for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
        const prefix = key.slice(0, i);
        if (omitted.has(prefix) || paths.has(prefix)) return;
        folders.add(prefix);
      }
      paths.add(key);
      const text = item.text;
      if (text.length > cap.sourceBytes || text.includes('\0') || /\p{Cs}/u.test(text)) return;
      bytes += Buffer.byteLength(text);
      if (bytes > cap.sourceBytes || untrustedSecretMaskRanges(text).length) return;
      entries.set(id, { id, path, version, text });
    }
  }
  if (entries.size !== total) return;
  let released = false;
  const current = () => {
    if (released) return false;
    if (
      !authorized(
        () =>
          owner.current() &&
          owner.project === project &&
          owner.selector === selector &&
          owner.excluded.length === excluded.length &&
          excluded.every((entry, i) => owner.excluded[i] === entry),
      )
    ) {
      released = true;
      entries.clear();
    }
    return !released;
  };
  if (!current()) return;
  const retained = ({ path, version }: SuppliedMember) => {
    if (authorized(() => owner.canRead(path, version, reader))) return true;
    // A new source grant cannot revive old receipts for this capture.
    released = true;
    entries.clear();
    return false;
  };
  const inventory: ReviewInventory = Object.freeze({
    id: randomUUID(),
    members: Object.freeze([...entries.keys()]),
    sizes: Object.freeze([...entries.values()].map((item) => Buffer.byteLength(item.text))),
    bytes,
    current: () => current() && [...entries.values()].every(retained) && current(),
  });
  const eligible = (id: string, recipient: object) => {
    const entry = entries.get(id);
    if (!entry || !current() || !retained(entry)) return false;
    if (recipient === reader) return current();
    try {
      return owner.canRead(entry.path, entry.version, recipient) && current();
    } catch {
      // A worker check cannot revoke a different reader's permission.
      // ReviewReads retires the affected receipt on any failed check.
      return false;
    }
  };
  return Object.freeze({
    inventory,
    eligible,
    project,
    selector,
    excluded,
    read(id: string, recipient: object) {
      if (!eligible(id, recipient)) return;
      const entry = entries.get(id);
      return entry && { ...entry };
    },
    release() {
      released = true;
      entries.clear();
    },
  });
}

/** A completed live read by the existing adaptive reader can attest to
 * specific observations only. A listing is limited to the visible scope of
 * list_directory. Neither a search nor a directory proves file contents. */
export function observedReview(
  source: 'worktree' | 'snapshot' | 'git',
  witness: AdaptiveEvidence,
  owner: {
    readonly finished: () => boolean;
    readonly current: () => boolean;
    readonly startedAt: number;
    readonly now: () => number;
  },
) {
  if (source !== 'worktree' || witness.prior || !witness.literalOnly) return;
  const authorized = reviewGrant();
  const live = () => owner.finished() && owner.current();
  if (!authorized(live)) return;
  const { tools, inputs } = witness.assignment;
  if (
    !inputs.length ||
    inputs.length > 32 ||
    tools.some((tool) => tool !== 'read_file' && tool !== 'list_directory') ||
    new Set(inputs.map((input) => input.id)).size !== inputs.length ||
    new Set(inputs.map((input) => normalized(input.path))).size !== inputs.length
  )
    return;
  const examined = new Set(witness.examined);
  if (!inputs.every((item) => examined.has(item.id))) return;
  const assignment = witness.assignment;
  let startedAt: number, last: number;
  try {
    startedAt = owner.startedAt;
    last = owner.now();
  } catch {
    return;
  }
  if (
    !Number.isSafeInteger(startedAt) ||
    !Number.isSafeInteger(last) ||
    startedAt < 0 ||
    last < startedAt
  )
    return;
  const lifetime = new AbortController();
  // A callback can revoke or close the observation synchronously.
  // Check the local guards after the last call into its owner.
  const active = (signal?: AbortSignal) => !lifetime.signal.aborted && !signal?.aborted;
  const current = (signal?: AbortSignal) =>
    active(signal) &&
    authorized(
      () => live() && owner.startedAt === startedAt && witness.assignment === assignment,
    ) &&
    active(signal);
  if (!current()) return;
  const reread = witness.claimObservation();
  if (!reread) return;
  const close = () => lifetime.abort();
  return Object.freeze({
    async recheck(caller: AbortSignal) {
      const signal = AbortSignal.any([lifetime.signal, caller]);
      // Cancellation retires concurrent readers immediately, even if
      // the pending filesystem operation is still unwinding.
      signal.addEventListener('abort', close, { once: true });
      try {
        if (current(signal) && (await reread(signal, () => current(signal))) && current(signal)) {
          const end = owner.now();
          if (Number.isSafeInteger(end) && end >= last && current(signal)) {
            last = end;
            return { source, startedAt, observedThrough: end, members: [...examined] } as const;
          }
        }
      } catch {
        // Without the witness or its clock we cannot establish the observation interval.
      } finally {
        signal.removeEventListener('abort', close);
      }
      close();
      return undefined;
    },
    close,
  });
}

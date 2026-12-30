/** ADR-0278. Text explicitly supplied to the foreground operation.
 * No filesystem lookup, path expansion or implicit workspace snapshot. */
import type { AdaptiveEvidence } from './adaptive-evidence.js';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';
import { randomUUID } from 'node:crypto';
import { REVIEW_LIMITS as cap, isAdaptiveReadPath } from '@relavium/shared';
import type { ReviewInventory } from '@relavium/core';

export interface SuppliedMember {
  readonly id: string;
  readonly path: string;
  readonly version: string;
  readonly text: string;
}
export interface SuppliedPage {
  readonly offset: number;
  readonly total: number;
  readonly final: boolean;
  readonly items: readonly SuppliedMember[];
}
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
const identifier = /^[a-z0-9][a-z0-9_-]{0,95}$/u;

export function captureSuppliedReview(
  owner: ReviewSourceOwner,
  reader: object,
  pages: readonly SuppliedPage[],
) {
  if (
    !owner.current() ||
    !owner.project ||
    !owner.selector ||
    !pages.length ||
    pages.length > cap.members ||
    owner.excluded.length > cap.members ||
    !owner.excluded.every(literal)
  )
    return;
  const omitted = new Set(owner.excluded.map(normalized));
  if (omitted.size !== owner.excluded.length) return;
  const entries = new Map<string, SuppliedMember>();
  const paths = new Set<string>();
  const folders = new Set<string>();
  const total = pages[0]?.total;
  if (total === undefined || !Number.isSafeInteger(total) || total < 0 || total > cap.members)
    return;
  let bytes = 0;
  for (const [n, page] of pages.entries()) {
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
        !identifier.test(id) ||
        entries.has(id) ||
        !literal(path) ||
        !identifier.test(version) ||
        !owner.canRead(path, version, reader)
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
  if (entries.size !== total || !owner.current()) return;
  let released = false;
  const current = () => !released && owner.current();
  const inventory: ReviewInventory = Object.freeze({
    id: randomUUID(),
    members: Object.freeze([...entries.keys()]),
    bytes,
    current: () =>
      current() &&
      [...entries.values()].every(({ path, version }) => owner.canRead(path, version, reader)) &&
      current(),
  });
  const eligible = (id: string, recipient: object) => {
    const entry = entries.get(id);
    return (
      !!entry &&
      current() &&
      owner.canRead(entry.path, entry.version, reader) &&
      owner.canRead(entry.path, entry.version, recipient) &&
      current()
    );
  };
  return Object.freeze({
    inventory,
    eligible,
    project: owner.project,
    selector: owner.selector,
    excluded: Object.freeze([...owner.excluded]),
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
  if (source !== 'worktree' || !owner.finished() || !owner.current() || witness.prior) return;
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
  const assignment = JSON.stringify(witness.assignment);
  const startedAt = owner.startedAt;
  let last = owner.now();
  if (
    !Number.isSafeInteger(startedAt) ||
    !Number.isSafeInteger(last) ||
    startedAt < 0 ||
    last < startedAt
  )
    return;
  let closed = false;
  const current = () =>
    !closed &&
    owner.current() &&
    owner.finished() &&
    JSON.stringify(witness.assignment) === assignment;
  return Object.freeze({
    async recheck(signal: AbortSignal) {
      if (!current() || signal.aborted || !(await witness.current(signal)) || !current()) {
        closed = true;
        return;
      }
      const end = owner.now();
      if (!Number.isSafeInteger(end) || end < last || signal.aborted || !current()) {
        closed = true;
        return;
      }
      last = end;
      return { source, startedAt, observedThrough: end, members: [...examined] } as const;
    },
    close() {
      closed = true;
    },
  });
}

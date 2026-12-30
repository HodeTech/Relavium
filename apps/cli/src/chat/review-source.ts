/** ADR-0278. Text explicitly supplied to the foreground operation.
 * No filesystem lookup, path expansion or implicit workspace snapshot. */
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
  path !== '.' && isAdaptiveReadPath(path) && path.split('/').every((part) => !/[. ]$/u.test(part));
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
        !version ||
        version.length > 128 ||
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
      if (bytes > cap.sourceBytes) return;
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
  return Object.freeze({
    inventory,
    project: owner.project,
    selector: owner.selector,
    excluded: Object.freeze([...owner.excluded]),
    read(id: string, recipient: object) {
      const entry = entries.get(id);
      if (
        !entry ||
        !current() ||
        !owner.canRead(entry.path, entry.version, reader) ||
        !owner.canRead(entry.path, entry.version, recipient) ||
        !current()
      )
        return;
      return { ...entry };
    },
    release() {
      released = true;
      entries.clear();
    },
  });
}

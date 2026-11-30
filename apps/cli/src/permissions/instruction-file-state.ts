import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type BigIntStats,
} from 'node:fs';
import { dirname, sep } from 'node:path';

import { isProtectedPath } from '../engine/tool-host/fs.js';

export const MAX_INSTRUCTION_BYTES = 256 * 1024;

export type InstructionReadFailure =
  | 'unreadable'
  | 'not_regular'
  | 'too_large'
  | 'outside_root'
  | 'changed_while_reading';

export type InstructionJail =
  | ProjectJail
  | { readonly kind: 'global'; readonly operatorDir: string };

interface ProjectJail {
  readonly kind: 'project';
  readonly root: string;
  readonly directory: BigIntStats;
}

export interface CheckedInstructionRoute {
  readonly kind: 'checked';
  readonly path: string;
  readonly real: string;
  readonly linked: boolean;
  readonly stat: BigIntStats;
}

export type InstructionRoute =
  | { readonly kind: 'absent' }
  | { readonly kind: 'skipped'; readonly reason: InstructionReadFailure }
  | CheckedInstructionRoute;

const uid = process.geteuid?.();

function operatorOwned(stat: BigIntStats): boolean {
  return uid === undefined || (stat.uid === BigInt(uid) && (stat.mode & 0o022n) === 0n);
}

function skipped(reason: InstructionReadFailure): {
  kind: 'skipped';
  reason: InstructionReadFailure;
} {
  return { kind: 'skipped', reason };
}

function inProject(root: string, canonicalTarget: string): boolean {
  // Both paths are native realpaths. Do not broaden this authority check by folding case or aliases.
  return canonicalTarget.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

export function inspectProjectJail(root: string): ProjectJail | undefined {
  try {
    const directory = lstatSync(root, { bigint: true });
    if (directory.isDirectory() && realpathSync.native(root) === root)
      return { kind: 'project', root, directory };
  } catch {
    // A missing or inaccessible root cannot establish a project boundary.
  }
  return undefined;
}

function sameIdentity(before: BigIntStats, after: BigIntStats): boolean {
  return before.dev === after.dev && before.ino === after.ino;
}

function sameRoot(jail: ProjectJail): boolean {
  const current = lstatSync(jail.root, { bigint: true });
  return current.isDirectory() && sameIdentity(jail.directory, current);
}

/** Resolve a regular source under its actual boundary, without opening the file or reading any bytes. */
export function inspectInstructionPath(path: string, jail: InstructionJail): InstructionRoute {
  try {
    const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (entry === undefined) return { kind: 'absent' };
    if (!entry.isFile() && !entry.isSymbolicLink()) return skipped('not_regular');
    if (jail.kind === 'project' && (!inProject(jail.root, path) || isProtectedPath(path)))
      return skipped('outside_root');
    let real: string;
    try {
      real = realpathSync.native(path);
    } catch {
      return skipped(entry.isSymbolicLink() ? 'outside_root' : 'unreadable');
    }
    if (jail.kind === 'project') {
      if (!inProject(jail.root, real) || isProtectedPath(real) || !sameRoot(jail))
        return skipped('outside_root');
    } else {
      const stateDir = lstatSync(jail.operatorDir, { bigint: true });
      if (
        entry.isSymbolicLink() ||
        path !== real ||
        dirname(real) !== jail.operatorDir ||
        !stateDir.isDirectory() ||
        !operatorOwned(stateDir) ||
        !operatorOwned(entry) ||
        entry.nlink !== 1n
      )
        return skipped('outside_root');
    }
    const stat =
      path === real && !entry.isSymbolicLink() ? entry : lstatSync(real, { bigint: true });
    if (!stat.isFile()) return skipped('not_regular');
    if (stat.nlink < 1n || (stat.nlink > 1n && stat.ino === 0n)) return skipped('outside_root');
    return { kind: 'checked', path, real, linked: entry.isSymbolicLink() || path !== real, stat };
  } catch {
    return skipped('unreadable');
  }
}

function unchanged(before: BigIntStats, after: BigIntStats): boolean {
  return (
    after.isFile() &&
    sameIdentity(before, after) &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs &&
    before.nlink === after.nlink
  );
}

function sameRoute(
  route: CheckedInstructionRoute,
  jail: InstructionJail,
  stat: BigIntStats,
): boolean {
  const observed = inspectInstructionPath(route.path, jail);
  return (
    observed.kind === 'checked' &&
    observed.real === route.real &&
    observed.linked === route.linked &&
    unchanged(stat, observed.stat)
  );
}

/** Open exactly once. Recheck the descriptor and the checked route before releasing the snapshot. */
export function readCheckedInstruction(
  route: CheckedInstructionRoute,
  jail: InstructionJail,
  links: readonly CheckedInstructionRoute[] = [],
): { kind: 'bytes'; bytes: Uint8Array } | { kind: 'skipped'; reason: InstructionReadFailure } {
  if (route.stat.size > MAX_INSTRUCTION_BYTES) return skipped('too_large');
  if (route.stat.nlink > 1n && BigInt(links.length) !== route.stat.nlink)
    return skipped('outside_root');
  let fd: number | undefined;
  try {
    fd = openSync(
      route.real,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    const before = fstatSync(fd, { bigint: true });
    if (!unchanged(route.stat, before) || links.some((link) => !sameRoute(link, jail, before)))
      return skipped('changed_while_reading');
    const size = Number(before.size);
    const buffer = Buffer.alloc(size + 1);
    let filled = 0;
    while (filled < buffer.length) {
      const count = readSync(fd, buffer, filled, buffer.length - filled, filled);
      if (count === 0) break;
      filled += count;
    }
    if (
      filled !== size ||
      !sameRoute(route, jail, before) ||
      links.some((link) => !sameRoute(link, jail, before)) ||
      !unchanged(before, fstatSync(fd, { bigint: true }))
    )
      return skipped('changed_while_reading');
    // Close failures are reported as a failed read. Do not retry close on a recycled descriptor.
    const opened = fd;
    fd = undefined;
    closeSync(opened);
    return { kind: 'bytes', bytes: buffer.subarray(0, size) };
  } catch {
    return skipped('unreadable');
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // The read has already been refused; no further file operation is possible here.
      }
    }
  }
}

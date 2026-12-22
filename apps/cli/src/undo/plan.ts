import { classified, incident } from '../diagnostics/source.js';
import { dirname, join } from 'node:path';

import type { AbortSignalLike } from '@relavium/shared';

import {
  type UndoEntry,
  type UndoFileState,
  type UndoIdentity,
  type UndoKeptReason,
  type UndoSettlement,
  type replayUndoIndex,
} from './index-codec.js';

export type UndoObservation =
  | { readonly kind: 'absent' }
  | ({ readonly kind: 'file'; readonly canonical: string } & UndoFileState)
  | {
      readonly kind: 'directory';
      readonly identity: UndoIdentity;
      readonly children: readonly string[] | undefined;
    }
  | { readonly kind: 'blocked'; readonly why: UndoKeptReason };

export type UndoEffect =
  | {
      readonly kind: 'restore';
      readonly path: string;
      readonly expected: UndoFileState;
      readonly entry: UndoEntry;
    }
  | { readonly kind: 'recreate'; readonly path: string; readonly entry: UndoEntry }
  | { readonly kind: 'remove_file'; readonly path: string; readonly expected: UndoFileState }
  | {
      readonly kind: 'move_back';
      readonly path: string;
      readonly to: string;
      readonly expected: UndoFileState;
    }
  | { readonly kind: 'remove_dir'; readonly path: string; readonly identity: UndoIdentity };

export interface UndoWorkspace {
  observe(path: string, signal?: AbortSignalLike): Promise<UndoObservation>;
  apply(
    effect: UndoEffect,
    image: Buffer | undefined,
    beforePublish: () => Promise<void>,
  ): Promise<UndoIdentity | undefined>;
}

// Observe fresh obstacles at the filesystem boundary. Repaint and
// replay may present the same reason again without inspecting anything.
export function observeUndoRefusal(reason: UndoKeptReason) {
  if (reason === 'unreadable now' || reason === 'in use') incident('access_failed');
  if (reason === 'copy damaged' || reason === 'copy missing') incident('storage_failed');
}

export class UndoApplyRefusal extends Error {
  readonly reason: UndoKeptReason;

  constructor(reason: UndoKeptReason) {
    super('The undo step could not be applied safely.');
    this.reason = reason;
  }
}

export interface UndoPlanRow {
  readonly entry: UndoEntry;
  readonly main: UndoEffect | 'already_restored' | 'kept';
  readonly directories: readonly Extract<UndoEffect, { kind: 'remove_dir' }>[];
  readonly why?: UndoKeptReason;
}

export interface UndoPlan {
  readonly from: number;
  readonly rows: readonly UndoPlanRow[];
}

type Ledger = ReturnType<typeof replayUndoIndex>;
const absent = { kind: 'absent' } as const;

export interface UndoLineage {
  readonly n: number;
  readonly path: string;
  readonly sha256: string;
  readonly pre: UndoIdentity;
  readonly actual: UndoIdentity;
}

export function knownUndoLineage(ledger: Ledger): UndoLineage[] {
  const lineage: UndoLineage[] = [];
  for (const revert of ledger.reverts.values()) {
    for (const outcome of revert.results.values()) {
      const entry = ledger.entries.get(outcome.n)?.intent;
      if (entry === undefined || outcome.step !== 0) continue;
      const proof = undoLineage(entry, outcome.result, outcome.identity);
      if (proof !== undefined) lineage.push(proof);
    }
  }
  return lineage;
}

export function undoLineage(
  entry: UndoEntry,
  outcome: string,
  actual: UndoIdentity | undefined,
): UndoLineage | undefined {
  if (actual === undefined) return undefined;
  if (
    outcome === 'moved_back' &&
    entry.from !== undefined &&
    entry.sourceIdentity !== undefined &&
    entry.post !== undefined
  ) {
    return {
      n: entry.n,
      path: entry.from,
      sha256: entry.post.sha256,
      pre: entry.sourceIdentity,
      actual,
    };
  }
  if (entry.pre !== undefined && (outcome === 'restored' || outcome === 'already_restored')) {
    return {
      n: entry.n,
      path: entry.path,
      sha256: entry.pre.sha256,
      pre: entry.pre.identity,
      actual,
    };
  }
  return undefined;
}

export function identitiesMatch(left: UndoIdentity, right: UndoIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthNs === right.birthNs;
}

function postState(entry: UndoEntry, settlement: UndoSettlement): UndoFileState | undefined {
  if (entry.post === undefined || settlement.identity === undefined) return undefined;
  return { ...entry.post, identity: settlement.identity };
}

function matches(state: UndoObservation, expected: UndoFileState | undefined): boolean {
  return (
    state.kind === 'file' &&
    expected !== undefined &&
    state.sha256 === expected.sha256 &&
    state.bytes === expected.bytes &&
    identitiesMatch(state.identity, expected.identity)
  );
}

function conflict(entry: UndoEntry, why: UndoKeptReason): UndoPlanRow {
  return { entry, main: 'kept', directories: [], why };
}

function mainAction(
  entry: UndoEntry,
  settlement: UndoSettlement,
  state: UndoObservation,
  source: UndoObservation | undefined,
  restored?: UndoLineage,
): UndoPlanRow {
  const accepted = (main: UndoPlanRow['main']): UndoPlanRow => ({ entry, main, directories: [] });
  if (state.kind === 'blocked') return conflict(entry, state.why);
  const post = postState(entry, settlement);
  switch (entry.op) {
    case 'write':
      if (state.kind === 'file' && matches(state, post) && entry.pre !== undefined)
        return accepted({ kind: 'restore', path: entry.path, expected: state, entry });
      if (matches(state, entry.pre)) return accepted('already_restored');
      return conflict(entry, state.kind === 'absent' ? 'gone now' : 'changed since');
    case 'create':
      if (state.kind === 'absent') return accepted('already_restored');
      if (state.kind === 'file' && matches(state, post))
        return accepted({ kind: 'remove_file', path: entry.path, expected: state });
      return conflict(entry, 'changed since');
    case 'delete':
      if (restored !== undefined && matches(state, entry.pre)) return accepted('already_restored');
      return state.kind === 'absent'
        ? accepted({ kind: 'recreate', path: entry.path, entry })
        : conflict(entry, 'exists now');
    case 'move': {
      if (entry.from === undefined || source === undefined)
        return conflict(entry, 'needs inspection');
      if (source.kind === 'blocked') return conflict(entry, source.why);
      if (
        source.kind === 'file' &&
        matches(source, post) &&
        source.canonical === entry.from &&
        (state.kind === 'absent' || (state.kind === 'file' && state.canonical === entry.from))
      )
        return accepted('already_restored');
      const caseAlias = source.kind === 'file' && source.canonical === entry.path;
      if (source.kind !== 'absent' && !caseAlias) return conflict(entry, 'exists now');
      if (state.kind !== 'file' || !matches(state, post))
        return conflict(entry, state.kind === 'absent' ? 'gone now' : 'changed since');
      return accepted({ kind: 'move_back', path: entry.path, to: entry.from, expected: state });
    }
    case 'mkdir':
      // The target and all created parents are checked through the same directory loop.
      return accepted('already_restored');
  }
}

export function pendingEffects(ledger: Ledger): Set<number> {
  const pending = new Set<number>();
  for (const revert of ledger.reverts.values()) {
    for (const [key, intent] of revert.steps) {
      const result = revert.results.get(key);
      if (result === undefined || (result.result === 'kept' && result.why === 'needs inspection'))
        pending.add(intent.n);
    }
  }
  return pending;
}

/** Check owns no workspace inspection. Confirm calls this bounded projection once. */
export async function planUndo(
  ledger: Ledger,
  from: number,
  workspace: Pick<UndoWorkspace, 'observe'>,
  signal?: AbortSignalLike,
): Promise<UndoPlan> {
  const pending = pendingEffects(ledger);
  const lineage = knownUndoLineage(ledger).reverse();
  const observations = new Map<string, UndoObservation>();
  const current = new Map<string, UndoObservation>();
  const renamedAliases = new Map<string, string>();
  const blocked = new Set<string>();
  const rows: UndoPlanRow[] = [];
  const entries = [...ledger.entries.values()]
    .reverse()
    .filter(
      ({ intent, settled }) =>
        intent.u >= from &&
        intent.u > ledger.releasedThrough &&
        settled !== 'void' &&
        !ledger.retired.has(intent.n),
    );
  const paths = [
    ...new Set(
      entries.flatMap(({ intent, settled, directories }) => [
        intent.path,
        ...(intent.from === undefined ? [] : [intent.from]),
        ...(settled === 'void' ? [] : (settled?.dirs ?? directories)).map(({ path }) => path),
      ]),
    ),
  ];
  let next = 0;
  const loaded = await Promise.allSettled(
    Array.from({ length: Math.min(12, paths.length) }, async () => {
      while (next < paths.length) {
        if (signal?.aborted === true) throw new Error('Undo check was cancelled.');
        const path = paths[next++];
        if (path !== undefined) {
          const observed = await workspace.observe(path, signal);
          if (!signal?.aborted && observed.kind === 'blocked') observeUndoRefusal(observed.why);
          current.set(path, observed);
        }
      }
    }),
  );
  const failure = loaded.find((result) => result.status === 'rejected');
  if (failure?.status === 'rejected') {
    const error = new Error('Undo could not inspect current files.');
    throw signal?.aborted ? error : classified('access_failed', error);
  }

  function see(path: string): UndoObservation {
    const cached = observations.get(path);
    if (cached !== undefined) return cached;
    if (signal?.aborted === true) throw new Error('Undo check was cancelled.');
    let actual = current.get(path) ?? ({ kind: 'blocked', why: 'unreadable now' } as const);
    if (actual.kind === 'file') {
      const renamed = renamedAliases.get(actual.canonical);
      const projected = renamed === undefined ? undefined : observations.get(renamed);
      if (projected !== undefined) return projected;
      for (const proof of lineage) {
        if (
          proof.path === path &&
          proof.sha256 === actual.sha256 &&
          identitiesMatch(proof.actual, actual.identity)
        )
          actual = { ...actual, identity: proof.pre };
      }
    }
    observations.set(path, actual);
    return actual;
  }

  for (const { intent: entry, settled, directories: forwardDirectories } of entries) {
    if (settled === 'void') continue;
    const paths = entry.from === undefined ? [entry.path] : [entry.path, entry.from];
    const keep = (why: UndoKeptReason) => {
      rows.push(conflict(entry, why));
      for (const path of paths) blocked.add(path);
    };
    if (paths.some((path) => blocked.has(path))) {
      keep('later change kept');
      continue;
    }
    if ((settled === undefined && forwardDirectories.length === 0) || pending.has(entry.n)) {
      keep('needs inspection');
      continue;
    }

    const state = see(entry.path);
    const source = entry.from === undefined ? undefined : see(entry.from);
    const main: UndoPlanRow =
      settled === undefined
        ? { entry, main: 'already_restored', directories: [] }
        : mainAction(
            entry,
            settled,
            state,
            source,
            lineage.find((proof) => proof.n === entry.n),
          );
    if (main.main === 'kept') {
      keep(main.why ?? 'failed');
      continue;
    }
    if (entry.op === 'write' || entry.op === 'delete') {
      if (entry.pre === undefined) {
        observeUndoRefusal('copy missing');
        keep('copy missing');
        continue;
      }
      observations.set(entry.path, { kind: 'file', canonical: entry.path, ...entry.pre });
    } else if (entry.op === 'create' && settled !== undefined) {
      observations.set(entry.path, absent);
    } else if (entry.op === 'move' && entry.from !== undefined && settled !== undefined) {
      const post = postState(entry, settled);
      if (post === undefined) {
        keep('needs inspection');
        continue;
      }
      observations.set(entry.path, absent);
      observations.set(entry.from, { kind: 'file', canonical: entry.from, ...post });
      if (source?.kind === 'file' && source.canonical === entry.path) {
        for (const [canonical, renamed] of renamedAliases) {
          if (renamed === entry.path) renamedAliases.set(canonical, entry.from);
        }
        renamedAliases.set(entry.path, entry.from);
      }
    }

    const directories: Extract<UndoEffect, { kind: 'remove_dir' }>[] = [];
    let directoryWhy: UndoKeptReason | undefined;
    for (const directory of [...(settled?.dirs ?? forwardDirectories)].reverse()) {
      const observed = see(directory.path);
      if (observed.kind === 'absent') continue;
      if (
        observed.kind !== 'directory' ||
        !identitiesMatch(observed.identity, directory.identity)
      ) {
        directoryWhy = observed.kind === 'blocked' ? observed.why : 'changed since';
        break;
      }
      // The selected file effect or an earlier planned folder removal can
      // leave this directory empty. Unobserved children are always retained.
      if (
        observed.children === undefined ||
        observed.children.some(
          (name) => observations.get(join(directory.path, name))?.kind !== 'absent',
        )
      ) {
        directoryWhy = 'not empty';
        break;
      }
      directories.push({ kind: 'remove_dir', path: directory.path, identity: directory.identity });
      observations.set(directory.path, absent);
    }
    rows.push({
      ...main,
      directories,
      ...(directoryWhy !== undefined
        ? { why: directoryWhy }
        : settled === undefined
          ? { why: 'needs inspection' }
          : {}),
    });
    if (directoryWhy !== undefined) blocked.add(dirname(entry.path));
  }
  return { from, rows };
}

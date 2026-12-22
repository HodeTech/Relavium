import { classified, incident } from '../diagnostics/source.js';
import { undoDigest } from './files.js';
import type { UndoEntry, UndoIdentity, UndoKeptReason, UndoReverseOutcome } from './index-codec.js';
import { UndoJournal, undoRevertAllowance } from './journal.js';
import {
  UndoApplyRefusal,
  identitiesMatch,
  knownUndoLineage,
  observeUndoRefusal,
  planUndo,
  undoLineage,
  type UndoEffect,
  type UndoLineage,
  type UndoPlan,
  type UndoWorkspace,
} from './plan.js';

export interface UndoResultRow {
  readonly entry: UndoEntry;
  readonly status: UndoReverseOutcome['result'];
  readonly why?: UndoKeptReason;
  readonly removedDirectories: readonly string[];
}

export interface UndoResult {
  readonly id: number;
  readonly turn: number;
  readonly rows: readonly UndoResultRow[];
  readonly files: number;
  readonly restored: number;
  readonly deleted: number;
  readonly skipped: number;
  readonly needsInspection: boolean;
}

function routes(effect: UndoEffect): string {
  return JSON.stringify([
    effect.kind,
    effect.path,
    effect.kind === 'move_back' ? effect.to : undefined,
  ]);
}

function translate(effect: UndoEffect, lineage: readonly UndoLineage[]): UndoEffect {
  if (!('expected' in effect)) return effect;
  const { expected } = effect;
  let identity = expected.identity;
  for (const row of lineage) {
    if (
      row.path === effect.path &&
      row.sha256 === expected.sha256 &&
      identitiesMatch(row.pre, identity)
    )
      identity = row.actual;
  }
  return identity === expected.identity
    ? effect
    : { ...effect, expected: { ...expected, identity } };
}

function status(effect: UndoEffect): UndoReverseOutcome['result'] {
  switch (effect.kind) {
    case 'restore':
    case 'recreate':
      return 'restored';
    case 'move_back':
      return 'moved_back';
    case 'remove_file':
      return 'deleted';
    case 'remove_dir':
      return 'removed_dir';
  }
}

/** Apply only effects present in the confirmed plan, with exact filesystem rechecks in the host. */
export async function applyUndo(
  journal: UndoJournal,
  confirmed: UndoPlan,
  workspace: UndoWorkspace,
  onMutation?: () => void,
): Promise<UndoResult> {
  const ledger = journal.readOnlyIndex;
  const fresh = await planUndo(ledger, confirmed.from, workspace);
  const proposals = new Map(confirmed.rows.map((row) => [row.entry.n, row]));
  const selected = fresh.rows.filter((row) => proposals.has(row.entry.n));
  if (selected.length === 0) throw new UndoApplyRefusal('gone now');
  if (
    selected.every(
      (row) =>
        row.main === 'kept' ||
        (row.main === 'already_restored' && row.directories.length === 0 && row.why !== undefined),
    )
  ) {
    return {
      id: 0,
      turn: confirmed.from,
      files: selected.length,
      restored: 0,
      deleted: 0,
      skipped: selected.length,
      needsInspection: false,
      rows: selected.map((row) => ({
        entry: row.entry,
        status: 'kept',
        why: row.why ?? 'failed',
        removedDirectories: [],
      })),
    };
  }
  if (
    !journal.canRecordRevert(
      512 + selected.reduce((sum, row) => sum + undoRevertAllowance(row.entry), 0),
    )
  )
    throw new UndoApplyRefusal('needs inspection');
  const id = ledger.reverts.size + 1;
  const rows: UndoResultRow[] = [];
  const blocked = new Set<string>();
  const lineage = knownUndoLineage(ledger);
  let restored = 0;
  let deleted = 0;
  let skipped = 0;
  let needsInspection = false;
  let marked = false;
  const markMutation = () => {
    if (marked) return;
    marked = true;
    onMutation?.();
  };
  let started = false;
  const startRevert = async () => {
    if (started) return;
    await journal.recordRevert({ t: 'revert', v: 1, id, from: confirmed.from, at: Date.now() });
    started = true;
  };

  const record = async (
    entry: UndoEntry,
    step: number,
    result: UndoReverseOutcome['result'],
    identity?: UndoIdentity,
    why?: UndoKeptReason,
  ) => {
    await startRevert();
    return journal.recordRevert({
      t: 'undone',
      v: 1,
      id,
      n: entry.n,
      step,
      result,
      ...(identity === undefined ? {} : { identity }),
      ...(why === undefined ? {} : { why }),
    });
  };

  async function perform(
    entry: UndoEntry,
    step: number,
    requested: UndoEffect,
    beforeIntent?: () => Promise<void>,
  ): Promise<{
    result: UndoReverseOutcome['result'];
    why?: UndoKeptReason;
    identity?: UndoIdentity;
  }> {
    let image: Buffer | undefined;
    if (requested.kind === 'restore' || requested.kind === 'recreate') {
      try {
        image = await journal.readImage(entry);
      } catch (error) {
        classified('storage_failed', error);
        return { result: 'kept', why: 'copy damaged' };
      }
      if (
        image === undefined ||
        image.length !== entry.pre?.bytes ||
        undoDigest(image) !== entry.pre.sha256
      ) {
        incident('storage_failed');
        return { result: 'kept', why: image === undefined ? 'copy missing' : 'copy damaged' };
      }
    }
    const effect = translate(requested, lineage);
    let applying = false;
    let admissionFailed = false;
    try {
      const identity = await workspace.apply(effect, image, async () => {
        try {
          await beforeIntent?.();
          await startRevert();
          await journal.recordRevert({
            t: 'reverse_intent',
            v: 1,
            id,
            n: entry.n,
            step,
            path: effect.path,
          });
          applying = true;
        } catch (error) {
          admissionFailed = true;
          throw error;
        }
      });
      markMutation();
      return { result: status(effect), ...(identity === undefined ? {} : { identity }) };
    } catch (error) {
      if (admissionFailed) throw error;
      if (!(error instanceof UndoApplyRefusal) || error.reason === 'needs inspection') {
        needsInspection = true;
        if (applying) {
          classified('write_uncertain', error, { delivery: 'unknown' });
          markMutation();
        } else classified('access_failed', error);
      } else observeUndoRefusal(error.reason);
      return {
        result: 'kept',
        why: error instanceof UndoApplyRefusal ? error.reason : 'needs inspection',
      };
    }
  }

  for (const row of selected) {
    const { entry, main } = row;
    const original = proposals.get(entry.n);
    if (original === undefined) continue;
    let result: UndoReverseOutcome['result'] = 'already_restored';
    let why: UndoKeptReason | undefined;
    let identity: UndoIdentity | undefined;
    const removedDirectories: string[] = [];
    if (blocked.has(entry.path) || (entry.from !== undefined && blocked.has(entry.from))) {
      result = 'kept';
      why = 'later change kept';
    } else if (main === 'kept') {
      result = 'kept';
      why = row.why ?? 'failed';
    } else if (
      main === 'already_restored' &&
      row.directories.length === 0 &&
      row.why !== undefined
    ) {
      result = 'kept';
      why = row.why;
    } else if (typeof main !== 'string') {
      if (typeof original.main === 'string' || routes(original.main) !== routes(main)) {
        result = 'kept';
        why = 'changed since';
      } else {
        ({ result, why, identity } = await perform(entry, 0, main));
        if (result === 'restored' || result === 'moved_back') restored++;
        if (result === 'deleted') deleted++;
      }
    } else if (entry.op === 'write' && entry.pre !== undefined) {
      const already = await workspace.observe(entry.path);
      if (already.kind === 'blocked') observeUndoRefusal(already.why);
      if (
        already.kind === 'file' &&
        already.sha256 === entry.pre.sha256 &&
        identitiesMatch(already.identity, entry.pre.identity)
      )
        identity = already.identity;
    }
    const approvedDirectories = new Set(original.directories.map(routes));
    const mainReason = why;
    let mainRecorded = false;
    const recordMain = async () => {
      if (mainRecorded) return;
      await record(entry, 0, result, identity, mainReason);
      mainRecorded = true;
    };

    if (result !== 'kept') {
      const proof = undoLineage(entry, result, identity);
      if (proof !== undefined) lineage.push(proof);
      for (const [index, directory] of row.directories.entries()) {
        if (!approvedDirectories.has(routes(directory))) {
          why = 'changed since';
          break;
        }
        const finished = await perform(entry, index + 1, directory, recordMain);
        await recordMain();
        await record(entry, index + 1, finished.result, finished.identity, finished.why);
        if (finished.result === 'kept') {
          why = finished.why ?? 'failed';
          break;
        }
        removedDirectories.push(directory.path);
        deleted++;
      }
      why ??= row.why;
    }

    await recordMain();
    if (why === undefined && result !== 'kept') {
      await journal.recordRevert({ t: 'retired', v: 1, id, n: entry.n });
      try {
        await journal.reclaim(entry);
      } catch (cause) {
        classified('cleanup_failed', cause, { stage: 'cleanup' });
        // The result is already durable. The owned-session sweep may reclaim a retained image.
      }
    } else {
      if (result === 'kept') skipped++;
      blocked.add(entry.path);
      if (entry.from !== undefined) blocked.add(entry.from);
    }
    if (result === 'already_restored' && removedDirectories.length > 0) result = 'removed_dir';
    rows.push({
      entry,
      status: result,
      ...(why === undefined ? {} : { why }),
      removedDirectories,
    });
  }

  await journal.recordRevert({
    t: 'finished',
    v: 1,
    id,
    files: rows.length,
    restored,
    deleted,
    skipped,
  });
  return {
    id,
    turn: confirmed.from,
    rows,
    files: rows.length,
    restored,
    deleted,
    skipped,
    needsInspection,
  };
}

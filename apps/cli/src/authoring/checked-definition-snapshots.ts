import { renameSync, unlinkSync, type BigIntStats } from 'node:fs';
import { join } from 'node:path';
import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  readStateFile,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';

export interface CheckedDefinitionSnapshot<State> {
  readonly state: State;
  readonly stat: BigIntStats;
  readonly digest: string;
}

interface SnapshotSpec<State> {
  readonly current: string;
  readonly pending: string;
  readonly maxBytes: number;
  readonly parse: (raw: unknown) => State;
  readonly unavailable: () => never;
  /** An additional namespace-specific admission check on recovery bytes. */
  readonly checkRecovery?: (
    current: CheckedDefinitionSnapshot<State> | undefined,
    pending: CheckedDefinitionSnapshot<State>,
  ) => void;
}

/** The checked, bounded snapshot publication protocol shared by definition
 * namespaces. Every caller must hold its namespace's exclusive writer claim. */
export function checkedDefinitionSnapshots<State extends { readonly before: string | null }>(
  spec: SnapshotSpec<State>,
) {
  type Stored = CheckedDefinitionSnapshot<State>;
  const staged = `${spec.pending}.stage`;
  function readSnapshot(folder: InstructionStateDirectory, name: string): Stored | undefined {
    return withStateFile(folder, name, 'read', (file) => {
      const { bytes, stat } = readStateFile(file, spec.maxBytes);
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      const raw: unknown = JSON.parse(text);
      return { state: spec.parse(raw), stat, digest: workflowSourceDigest(text) };
    });
  }
  function unchanged(
    folder: InstructionStateDirectory,
    name: string,
    snapshot: Stored | undefined,
  ): void {
    if (snapshot === undefined) {
      if (readSnapshot(folder, name) !== undefined) spec.unavailable();
    } else if (
      !sameStateFileSnapshot(
        snapshot.stat,
        assertStateFilePath(folder, join(folder.path, name), snapshot.stat),
      )
    )
      spec.unavailable();
  }

  function discardStage(folder: InstructionStateDirectory): void {
    withStateFile(folder, staged, 'read', (file) => {
      assertStateFilePath(folder, file.path, file.stat);
      unlinkSync(file.path);
      syncStateDirectory(folder);
    });
  }

  function settle(folder: InstructionStateDirectory, allowRecovery = true): Stored | undefined {
    if (allowRecovery) discardStage(folder);
    const current = readSnapshot(folder, spec.current);
    const pending = readSnapshot(folder, spec.pending);
    if (pending === undefined) return current;
    if (!allowRecovery || pending.state.before !== (current?.digest ?? null)) spec.unavailable();
    spec.checkRecovery?.(current, pending);
    syncStateDirectory(folder);
    unchanged(folder, spec.current, current);
    unchanged(folder, spec.pending, pending);
    assertStateDirectory(folder);
    renameSync(join(folder.path, spec.pending), join(folder.path, spec.current));
    syncStateDirectory(folder);
    const published = readSnapshot(folder, spec.current);
    if (published?.digest !== pending.digest) spec.unavailable();
    return published;
  }

  /** The caller owns its capacity calculation and state schema. The stage
   * itself is exclusive, flushed and verified again before replacement. */
  function stage(folder: InstructionStateDirectory, bytes: Uint8Array): void {
    // An interrupted write of these bytes is not a committed recovery intent.
    // Reuse only the checked stage name, under the namespace claim.
    discardStage(folder);
    const written = withStateFile(folder, staged, 'new', (file) =>
      appendStateFile(file, file.stat, [bytes]),
    );
    if (written === undefined) spec.unavailable();
    syncStateDirectory(folder);
    if (readSnapshot(folder, spec.pending) !== undefined) spec.unavailable();
    if (
      !sameStateFileSnapshot(
        written,
        assertStateFilePath(folder, join(folder.path, staged), written),
      )
    )
      spec.unavailable();
    renameSync(join(folder.path, staged), join(folder.path, spec.pending));
    syncStateDirectory(folder);
    settle(folder);
  }

  return { settle, stage };
}

import { classified, incident } from '../diagnostics/source.js';
import type { UndoCoverage } from '@relavium/core';

import type { ResolvedUndoConfig } from '../config/resolve.js';
import {
  changeUndoCharge,
  hasUndoCapacity,
  readUndoCharges,
  reconcileUndoCharge,
} from './capacity.js';
import { UNDO_FILE_LIMIT, undoDigest } from './files.js';
import {
  decodeUndoIndex,
  encodeUndoRecord,
  replayUndoIndex,
  UNDO_INDEX_LIMIT,
  UNDO_LINE_LIMIT,
  type UndoEntry,
  type UndoDirectory,
  type UndoRecord,
  type UndoSettlement,
} from './index-codec.js';
import { claimUndoSession, openUndoRoot, type UndoOwnership } from './owner.js';
import { pendingEffects } from './plan.js';
import {
  appendUndoRecord,
  joinUndoFlushes,
  readUndoFile,
  saveUndoImage,
  unlinkUndoImage,
} from './private-io.js';

const INDEX = 'index.ndjson';
const MIB = 1024 * 1024;
const covered: UndoCoverage = Object.freeze({ state: 'covered' });

function rethrowJournalFailure(cause: unknown): never {
  throw classified('persistence_failed', cause);
}

type Uncovered = Extract<UndoCoverage, { state: 'uncovered' }>;

export type UndoEntryInput = Omit<UndoEntry, 't' | 'v' | 'u' | 'n' | 'at'>;
export type UndoJournalOptions = {
  readonly home: string;
  readonly workspace: string;
  readonly sessionId: string;
  readonly config: ResolvedUndoConfig;
};

export function undoRevertAllowance(entry: UndoEntry): number {
  const paths = [entry.path, ...(entry.plannedDirs ?? [])];
  return (
    320 +
    paths.reduce((sum, path) => sum + Buffer.byteLength(JSON.stringify(path), 'utf8') + 420, 0)
  );
}

export interface UndoCapture {
  readonly entry: UndoEntry;
  createdDirectory(directory: UndoDirectory): Promise<void>;
  settle(outcome: Pick<UndoSettlement, 'identity' | 'dirs'>): Promise<void>;
  voidBeforeEffect(): Promise<void>;
  leaveUnsettled(): void;
}

function missingCoverage(reason: Uncovered['reason']): Uncovered {
  return { state: 'uncovered', reason };
}

/** A single session work owner serializes capture and revert; disk claims exclude other processes. */
export class UndoJournal {
  private readonly options: UndoJournalOptions;
  #ownership: UndoOwnership | undefined;
  #opening: Promise<UndoOwnership | undefined> | undefined;
  #index = replayUndoIndex([]);
  #indexBytes = 0;
  #turn = 0;
  #nextEntry = 1;
  #liveBytes = 0;
  #reservedReverse = 0;
  #reverseEntries = new Map<number, { turn: number; bytes: number }>();
  #failed = false;
  #active = false;
  #turnStarted = true;
  #tail: Promise<void> = Promise.resolve();

  constructor(options: UndoJournalOptions) {
    this.options = options;
  }

  nextTurn(): void {
    this.#turnStarted = true;
  }

  async openExisting(): Promise<void> {
    await this.#open(false);
  }

  async #open(create: boolean): Promise<UndoOwnership | undefined> {
    if (this.#opening !== undefined) {
      const previous = await this.#opening;
      if (previous !== undefined || !create || this.#failed) return previous;
    }
    const opening = this.#load(create);
    this.#opening = opening;
    try {
      return await opening;
    } finally {
      if (this.#opening === opening) this.#opening = undefined;
    }
  }

  async #load(create: boolean): Promise<UndoOwnership | undefined> {
    if (this.#failed || !this.options.config.enabled) return undefined;
    if (this.#ownership !== undefined) return this.#ownership;
    let ownership: UndoOwnership | undefined;
    try {
      const { home, workspace, sessionId } = this.options;
      ownership = claimUndoSession(home, workspace, sessionId, create);
      if (ownership === undefined) return undefined;
      const bytes = await readUndoFile(ownership.folder, INDEX, UNDO_INDEX_LIMIT);
      const records = bytes === undefined ? [] : decodeUndoIndex(bytes);
      const loaded = replayUndoIndex(records);
      this.#index = loaded;
      this.#indexBytes = bytes?.length ?? 0;
      this.#turn = loaded.turn;
      this.#nextEntry = loaded.entries.size + 1;
      for (const { intent, settled } of loaded.entries.values()) {
        if (
          settled === 'void' ||
          intent.u <= loaded.releasedThrough ||
          loaded.retired.has(intent.n)
        )
          continue;
        this.#reserveReverse(intent);
      }
      this.#liveBytes = [...loaded.entries.values()].reduce((sum, { intent, settled }) => {
        if (
          settled === 'void' ||
          intent.u <= loaded.releasedThrough ||
          loaded.retired.has(intent.n)
        )
          return sum;
        return sum + (intent.pre?.bytes ?? 0);
      }, 0);
      this.#ownership = ownership;
      // Capture serializes entry allocation. Only the next slot can contain a
      // published, unreferenced image from the previous owner.
      await unlinkUndoImage(ownership.folder, this.#nextEntry, true);
      await unlinkUndoImage(ownership.folder, this.#nextEntry);
      const last = loaded.entries.get(this.#nextEntry - 1);
      if (last?.settled === undefined && last !== undefined)
        await unlinkUndoImage(ownership.folder, last.intent.n, true);
      if ((readUndoCharges(ownership.root)[sessionId] ?? 0) !== this.#liveBytes) {
        for (const { intent, settled } of loaded.entries.values()) {
          if (
            intent.pre !== undefined &&
            (settled === 'void' ||
              intent.u <= loaded.releasedThrough ||
              loaded.retired.has(intent.n))
          )
            await unlinkUndoImage(ownership.folder, intent.n);
        }
        reconcileUndoCharge(ownership, sessionId, this.#liveBytes);
      }
      return ownership;
    } catch {
      incident('storage_failed');
      this.#failed = true;
      if (ownership !== undefined) this.#ownership = ownership;
      return undefined;
    }
  }

  coverageFor(bytes: number): UndoCoverage {
    const { enabled, maxSessionMb, maxStoreMb } = this.options.config;
    if (!enabled) return missingCoverage('undo_off');
    if (bytes > UNDO_FILE_LIMIT) return missingCoverage('file_over_8_mib');
    if (this.#failed) return missingCoverage('store_unavailable');
    if (this.indexFull || bytes > Math.min(maxSessionMb, maxStoreMb) * MIB)
      return missingCoverage('store_full');
    return covered;
  }

  /** Classify from the currently observed ledger before asking. Admission rechecks under the owner claim. */
  async coverageForEntry(
    input: UndoEntryInput,
    sourceBytes = input.pre?.bytes ?? 0,
  ): Promise<UndoCoverage> {
    const basic = this.coverageFor(sourceBytes);
    if (basic.state === 'uncovered') return basic;
    await this.openExisting();
    if (this.#failed) return missingCoverage('store_unavailable');
    const count = input.pre?.bytes ?? 0;
    if (this.#reservation(input, count) === undefined) return missingCoverage('store_full');
    try {
      const root = this.#ownership?.root ?? openUndoRoot(this.options.home, false);
      if (
        root !== undefined &&
        !hasUndoCapacity(root, count, this.options.config.maxStoreMb * MIB)
      ) {
        return missingCoverage('store_full');
      }
    } catch {
      incident('storage_failed');
      return missingCoverage('store_unavailable');
    }
    return covered;
  }

  get readOnlyIndex() {
    return this.#index;
  }

  get unavailable(): boolean {
    return this.#failed;
  }

  get indexFull(): boolean {
    return this.#indexBytes + this.#reservedReverse + UNDO_LINE_LIMIT * 2 > UNDO_INDEX_LIMIT;
  }

  canRecordRevert(bytes: number): boolean {
    return this.#indexBytes + bytes <= UNDO_INDEX_LIMIT;
  }

  #reserveReverse(entry: UndoEntry): void {
    const bytes = undoRevertAllowance(entry);
    this.#reverseEntries.set(entry.n, { turn: entry.u, bytes });
    this.#reservedReverse += bytes;
  }

  #forgetReverse(n: number): void {
    this.#reservedReverse -= this.#reverseEntries.get(n)?.bytes ?? 0;
    this.#reverseEntries.delete(n);
  }

  async readImage(entry: UndoEntry): Promise<Buffer | undefined> {
    const owner = this.#ownership;
    if (owner === undefined || entry.pre === undefined) return undefined;
    owner.assert();
    return readUndoFile(owner.folder, `${entry.n}.pre`, UNDO_FILE_LIMIT);
  }

  async recordRevert(record: UndoRecord): Promise<void> {
    await this.#serialize(async () => {
      if (record.t !== 'told' && this.#active)
        throw new Error('An undo capture is still being settled.');
      if (record.t === 'told' && this.#index.reverts.get(record.id)?.told === true) return;
      if (record.t === 'notice' && this.#index.notice) return;
      await this.#appendBatch([record]);
    }).catch(rethrowJournalFailure);
  }

  async reclaim(entry: UndoEntry): Promise<void> {
    if (entry.pre === undefined || this.#ownership === undefined) return;
    const owner = this.#ownership;
    owner.assert();
    await unlinkUndoImage(owner.folder, entry.n);
    this.#releaseCharge(owner, entry.pre.bytes);
  }

  #releaseCharge(owner: UndoOwnership, bytes: number): void {
    const { sessionId, config } = this.options;
    if (changeUndoCharge(owner, sessionId, -bytes, config.maxStoreMb * MIB))
      this.#liveBytes -= bytes;
    else incident('cleanup_failed', { stage: 'cleanup' });
  }

  #serialize(write: () => Promise<void>): Promise<void> {
    const done = this.#tail.then(write);
    this.#tail = done.catch(() => undefined);
    return done;
  }

  #append(record: UndoRecord): Promise<void> {
    return this.#serialize(() => this.#appendBatch([record]));
  }

  async #appendBatch(records: readonly UndoRecord[]): Promise<void> {
    const ownership = this.#ownership;
    if (ownership === undefined || this.#failed) throw new Error('Undo journal is unavailable.');
    ownership.assert();
    const bytes = Buffer.concat(records.map(encodeUndoRecord));
    if (bytes.length + this.#indexBytes > UNDO_INDEX_LIMIT)
      throw new Error('Undo journal is full.');
    try {
      await appendUndoRecord(ownership.folder, INDEX, bytes, this.#indexBytes);
      this.#indexBytes += bytes.length;
      this.#index = replayUndoIndex(records, this.#index);
      for (const record of records) {
        if (record.t === 'entry') this.#reserveReverse(record);
        if (record.t === 'void' || record.t === 'retired') this.#forgetReverse(record.n);
        if (record.t === 'release') {
          for (const [n, reservation] of this.#reverseEntries)
            if (reservation.turn <= record.through) this.#forgetReverse(n);
        }
      }
    } catch {
      this.#failed = true;
      throw new Error('The undo record could not be made durable.');
    }
  }

  #planRelease(
    turn: number,
    incoming: number,
  ): { through: number; entries: UndoEntry[] } | undefined {
    let needed = incoming + this.#liveBytes - this.options.config.maxSessionMb * MIB;
    if (needed <= 0) return { through: 0, entries: [] };
    const ledger = this.readOnlyIndex;
    const pending = pendingEffects(ledger);
    const turns = new Map<number, UndoEntry[]>();
    const unsettled = new Set<number>();
    for (const { intent, settled } of ledger.entries.values()) {
      if (intent.u >= turn || intent.u <= ledger.releasedThrough || ledger.retired.has(intent.n))
        continue;
      if (settled === undefined || pending.has(intent.n)) unsettled.add(intent.u);
      if (!turns.has(intent.u)) turns.set(intent.u, []);
      if (settled !== undefined && settled !== 'void' && intent.pre !== undefined)
        turns.get(intent.u)?.push(intent);
    }
    const entries: UndoEntry[] = [];
    for (const [through, old] of turns) {
      if (unsettled.has(through)) break;
      entries.push(...old);
      needed -= old.reduce((sum, entry) => sum + (entry.pre?.bytes ?? 0), 0);
      if (needed <= 0) return { through, entries };
    }
    return undefined;
  }

  #reservation(input: UndoEntryInput, count: number) {
    const turn = this.#turnStarted ? this.#turn + 1 : this.#turn;
    const entry: UndoEntry = {
      ...input,
      t: 'entry',
      v: 1,
      n: this.#nextEntry,
      u: turn,
      at: Date.now(),
    };
    const release = this.#planRelease(turn, count);
    if (release === undefined) return undefined;
    const records: UndoRecord[] = [entry];
    if (release.through > 0) records.push({ t: 'release', v: 1, through: release.through });
    let encodedBytes: number;
    try {
      encodedBytes = records.reduce((total, record) => total + encodeUndoRecord(record).length, 0);
    } catch {
      return undefined;
    }
    const directoryBytes = (entry.plannedDirs ?? []).reduce(
      (total, path) => total + Buffer.byteLength(JSON.stringify(path)) + 220,
      0,
    );
    if (directoryBytes > UNDO_LINE_LIMIT - 300) return undefined;
    if (
      this.#indexBytes +
        this.#reservedReverse +
        undoRevertAllowance(entry) +
        encodedBytes +
        directoryBytes +
        UNDO_LINE_LIMIT >
      UNDO_INDEX_LIMIT
    )
      return undefined;
    return { entry, release, records };
  }

  async begin(input: UndoEntryInput, bytes?: Buffer): Promise<UndoCapture | Uncovered> {
    const count = input.pre?.bytes ?? 0;
    const check = this.coverageFor(count);
    if (check.state === 'uncovered') return check;
    if (this.#active) return missingCoverage('store_unavailable');
    this.#active = true;
    let retain = false;
    try {
      const owner = await this.#open(true);
      if (owner === undefined) return missingCoverage('store_unavailable');
      owner.assert();
      if (
        (input.pre === undefined) !== (bytes === undefined) ||
        (bytes !== undefined && (bytes.length !== count || undoDigest(bytes) !== input.pre?.sha256))
      )
        throw new Error('Undo image does not match its prepared source.');
      const reservation = this.#reservation(input, count);
      if (reservation === undefined) return missingCoverage('store_full');
      const { entry, release, records } = reservation;
      if (
        !changeUndoCharge(
          owner,
          this.options.sessionId,
          count,
          this.options.config.maxStoreMb * MIB,
        )
      )
        return missingCoverage('store_full');
      if (release.entries.length > 0) {
        // Both capacity checks succeeded before a release became visible.
        await this.#serialize(() => this.#appendBatch(records));
        for (const old of release.entries) await this.reclaim(old);
        if (bytes !== undefined) await saveUndoImage(owner.folder, entry.n, bytes);
      } else {
        const intent = this.#serialize(() => this.#appendBatch(records));
        if (bytes === undefined) await intent;
        else await joinUndoFlushes([intent, saveUndoImage(owner.folder, entry.n, bytes)]);
      }
      this.#nextEntry++;
      this.#turn = entry.u;
      this.#turnStarted = false;
      this.#liveBytes += count;
      retain = true;
      const finish = async (record: UndoRecord) => {
        if (!retain) throw new Error('Undo capture was already settled.');
        retain = false;
        try {
          await this.#append(record);
          if (record.t === 'void' && bytes !== undefined) {
            await unlinkUndoImage(owner.folder, entry.n);
            this.#releaseCharge(owner, count);
          }
        } catch {
          this.#failed = true;
          throw classified('persistence_failed', new Error('The undo outcome needs inspection.'));
        } finally {
          this.#active = false;
        }
      };
      return {
        entry,
        createdDirectory: (directory) => {
          if (!retain) return Promise.reject(new Error('Undo capture was already settled.'));
          return this.#append({ t: 'directory', v: 1, n: entry.n, directory }).catch(
            rethrowJournalFailure,
          );
        },
        settle: (outcome) => finish({ ...outcome, t: 'settlement', v: 1, n: entry.n }),
        voidBeforeEffect: () => finish({ t: 'void', v: 1, n: entry.n }),
        leaveUnsettled: () => {
          if (!retain) throw new Error('Undo capture was already settled.');
          retain = false;
          this.#active = false;
        },
      };
    } catch {
      incident('persistence_failed');
      this.#failed = true;
      return missingCoverage('store_unavailable');
    } finally {
      if (!retain) this.#active = false;
    }
  }

  async close(): Promise<void> {
    await this.#opening;
    await this.#tail;
    if (this.#active) throw new Error('Undo capture is still active.');
    this.#ownership?.close();
    this.#ownership = undefined;
  }
}

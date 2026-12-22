import { propagateFailure } from '../diagnostics/source.js';
import { isAbsolute, relative, sep } from 'node:path';

import type { HostNotice } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { UndoJournal, type UndoJournalOptions } from './journal.js';
import { planUndo, type UndoPlan, type UndoWorkspace } from './plan.js';
import { applyUndo, type UndoResult } from './revert.js';
import { startUndoSweep, undoSweepIncomplete } from './sweep.js';

export const UNDO_SCOPE =
  'Undo covers file-tool changes with a saved snapshot. It never covers commands.';
export const UNDO_TEACHING_NOTICE = 'Undo is on for this chat · open /undo to see covered changes.';

export interface UndoTurn {
  readonly turn: number;
  readonly at: number;
  readonly count: number;
  readonly released: boolean;
  readonly operations: ReadonlyMap<string, number>;
  readonly label?: string;
}

type QueuedNote = {
  readonly ids: readonly number[];
  readonly notice: Extract<HostNotice, { kind: 'undo' }>;
};

/** The session owns one store and one local, user-started command port. */
export class ChatUndo {
  readonly journal: UndoJournal;
  private readonly options: UndoJournalOptions;
  #applying: Promise<UndoResult> | undefined;
  #workspace: UndoWorkspace | undefined;
  #surface: symbol | undefined;
  #reseating = false;
  #prompt: string | undefined;
  readonly #labels = new Map<number, string>();

  constructor(options: UndoJournalOptions) {
    this.options = options;
    this.journal = new UndoJournal(options);
  }

  matchesSession(
    sessionId: string,
    workspace: string,
    home: string,
    config: UndoJournalOptions['config'],
  ): boolean {
    return (
      this.options.sessionId === sessionId &&
      this.options.workspace === workspace &&
      this.options.home === home &&
      this.options.config.enabled === config.enabled &&
      this.options.config.retentionDays === config.retentionDays &&
      this.options.config.maxSessionMb === config.maxSessionMb &&
      this.options.config.maxStoreMb === config.maxStoreMb
    );
  }

  bind(workspace: UndoWorkspace | undefined): () => Promise<void> {
    const surface = Symbol();
    this.#surface = surface;
    this.#workspace = workspace;
    this.#reseating = false;
    return async () => {
      if (this.#surface !== surface) return;
      this.#surface = undefined;
      if (!this.#reseating) await this.journal.close();
    };
  }

  holdForReseat(): void {
    this.#reseating = true;
  }

  async abandonReseat(): Promise<void> {
    if (!this.#reseating) return;
    this.#reseating = false;
    if (this.#surface === undefined) await this.journal.close();
  }

  get enabled(): boolean {
    return this.options.config.enabled;
  }

  preparePromptLabel(prompt: string | undefined): void {
    this.#prompt = prompt?.trim().split(/\s+/u, 7).join(' ').slice(0, 80);
  }

  startSweep(): void {
    startUndoSweep(
      this.options.home,
      this.options.config.retentionDays,
      this.options.config.maxStoreMb,
    );
  }

  describe() {
    const ledger = this.journal.readOnlyIndex;
    const live = [...ledger.entries.values()].filter(
      ({ intent, settled }) =>
        settled !== 'void' && intent.u > ledger.releasedThrough && !ledger.retired.has(intent.n),
    );
    return {
      available: this.enabled && !this.journal.unavailable,
      status: !this.enabled ? 'off' : this.journal.unavailable ? 'unavailable' : 'on',
      files: live.length,
      turns: new Set(live.map(({ intent }) => intent.u)).size,
      bytes: live.reduce((total, { intent }) => total + (intent.pre?.bytes ?? 0), 0),
      maxSessionMb: this.options.config.maxSessionMb,
      maxStoreMb: this.options.config.maxStoreMb,
      retentionDays: this.options.config.retentionDays,
      indexFull: this.journal.indexFull,
      cleanupIncomplete: undoSweepIncomplete(this.options.home),
    };
  }

  get busy(): boolean {
    return this.#applying !== undefined;
  }

  async join(): Promise<void> {
    await this.#applying?.catch(() => undefined);
  }

  async list(): Promise<readonly UndoTurn[]> {
    const unavailable = this.journal.unavailable;
    await this.journal.openExisting();
    if (this.journal.unavailable) {
      const error = new Error('The undo record for this session cannot be read.');
      // The journal already observed a fresh failed open. A later explicit
      // request against a known unavailable journal is a separate failure.
      throw unavailable ? error : propagateFailure(error);
    }
    const ledger = this.journal.readOnlyIndex;
    const turns = new Map<number, UndoTurn>();
    for (const { intent, settled } of ledger.entries.values()) {
      if (settled === 'void' || ledger.retired.has(intent.n)) continue;
      const earlier = turns.get(intent.u);
      const operations = new Map(earlier?.operations);
      operations.set(intent.op, (operations.get(intent.op) ?? 0) + 1);
      const label = this.#labels.get(intent.u);
      turns.set(intent.u, {
        turn: intent.u,
        at: earlier?.at ?? intent.at,
        count: (earlier?.count ?? 0) + 1,
        released: intent.u <= ledger.releasedThrough,
        operations,
        ...(label === undefined ? {} : { label }),
      });
    }
    return [...turns.values()].reverse();
  }

  displayPath(path: string): string {
    const rel = relative(this.options.workspace, path);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return path;
    return rel.split(sep).join('/');
  }

  async preview(turn: number, signal?: AbortSignalLike): Promise<UndoPlan> {
    if (this.#workspace === undefined || !this.enabled) throw new Error('Undo is unavailable.');
    return planUndo(this.journal.readOnlyIndex, turn, this.#workspace, signal);
  }

  async revert(plan: UndoPlan, onMutation?: () => void): Promise<UndoResult> {
    if (this.#workspace === undefined || !this.enabled || this.busy)
      throw new Error('Undo is unavailable.');
    const applying = applyUndo(this.journal, plan, this.#workspace, onMutation);
    this.#applying = applying;
    try {
      return await applying;
    } finally {
      this.#applying = undefined;
    }
  }

  async firstTeachingNotice(): Promise<boolean> {
    const turn = this.journal.readOnlyIndex.turn;
    if (turn > 0 && this.#prompt !== undefined && !this.#labels.has(turn))
      this.#labels.set(turn, this.#prompt);
    if (this.journal.readOnlyIndex.notice) return false;
    await this.journal.recordRevert({ t: 'notice', v: 1 });
    return true;
  }

  pendingNote(): QueuedNote | undefined {
    const ledger = this.journal.readOnlyIndex;
    const ids: number[] = [];
    const turns = new Set<number>();
    const paths = new Set<string>();
    const keptPaths = new Set<string>();
    let changed = 0;
    let kept = 0;
    let uncertain = 0;
    let changedSince = true;
    for (const [id, revert] of ledger.reverts) {
      const done = revert.finished;
      if (done === undefined || revert.told) continue;
      const unconfirmed = [...revert.results.values()].filter(
        (row) => row.result === 'kept' && row.why === 'needs inspection',
      );
      if (done.restored + done.deleted + unconfirmed.length === 0) continue;
      ids.push(id);
      changed += done.restored + done.deleted;
      kept += Math.max(0, done.skipped - unconfirmed.filter((row) => row.step === 0).length);
      uncertain += unconfirmed.length;
      for (const row of revert.results.values()) {
        if (row.result === 'already_restored') continue;
        const entry = ledger.entries.get(row.n)?.intent;
        if (entry === undefined) continue;
        const path =
          row.result === 'moved_back' && entry.from !== undefined
            ? entry.from
            : (revert.steps.get(`${row.n}:${row.step}`)?.path ?? entry.path);
        if (row.result === 'kept') {
          keptPaths.add(this.displayPath(path));
          if (row.why === 'needs inspection') {
            if (entry.from !== undefined) keptPaths.add(this.displayPath(entry.from));
          } else changedSince &&= row.why === 'changed since';
        } else {
          turns.add(entry.u);
          paths.add(this.displayPath(path));
        }
      }
    }
    if (ids.length === 0) return undefined;
    const safe = (path: string) => !isAbsolute(path) && /^[A-Za-z0-9._/+@~-]{1,80}$/u.test(path);
    const shown = [...paths].filter(safe).slice(0, 8);
    const shownKept = [...keptPaths].filter(safe).slice(0, 8 - shown.length);
    return {
      ids,
      notice: {
        kind: 'undo',
        turns: turns.size,
        changed,
        kept,
        paths: shown,
        keptPaths: shownKept,
        withheld: paths.size + keptPaths.size - shown.length - shownKept.length,
        changedSince: kept > 0 && changedSince,
        ...(uncertain === 0 ? {} : { uncertain }),
      },
    };
  }

  async noteDelivered(ids: readonly number[]): Promise<void> {
    for (const id of ids) await this.journal.recordRevert({ t: 'told', v: 1, id });
  }
}

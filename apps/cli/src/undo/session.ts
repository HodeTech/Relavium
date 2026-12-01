import { isAbsolute, relative, sep } from 'node:path';

import type { HostNotice } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { UndoJournal, type UndoJournalOptions } from './journal.js';
import { planUndo, type UndoPlan, type UndoWorkspace } from './plan.js';
import { applyUndo, type UndoResult } from './revert.js';
import { startUndoSweep } from './sweep.js';

export const UNDO_SCOPE =
  'Undo covers file-tool changes with a saved snapshot. It never covers commands.';
export const UNDO_TEACHING_NOTICE = 'Undo is on for this chat · open /undo to see covered changes.';

export interface UndoTurn {
  readonly turn: number;
  readonly at: number;
  readonly count: number;
  readonly released: boolean;
}

type QueuedNote = { readonly id: number; readonly notice: Extract<HostNotice, { kind: 'undo' }> };

/** The session owns one store and one local, user-started command port. */
export class ChatUndo {
  readonly journal: UndoJournal;
  #applying: Promise<UndoResult> | undefined;
  #workspace: UndoWorkspace | undefined;

  constructor(private readonly options: UndoJournalOptions) {
    this.journal = new UndoJournal(options);
  }

  bind(workspace: UndoWorkspace | undefined): void {
    this.#workspace = workspace;
  }

  get enabled(): boolean {
    return this.options.config.enabled;
  }

  startSweep(): void {
    if (this.enabled)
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
    };
  }

  get busy(): boolean {
    return this.#applying !== undefined;
  }

  async join(): Promise<void> {
    await this.#applying?.catch(() => undefined);
  }

  async list(): Promise<readonly UndoTurn[]> {
    await this.journal.openExisting();
    if (this.journal.unavailable)
      throw new Error('The undo record for this session cannot be read.');
    const ledger = this.journal.readOnlyIndex;
    const turns = new Map<number, UndoTurn>();
    for (const { intent, settled } of ledger.entries.values()) {
      if (settled === 'void' || ledger.retired.has(intent.n)) continue;
      const earlier = turns.get(intent.u);
      turns.set(intent.u, {
        turn: intent.u,
        at: earlier?.at ?? intent.at,
        count: (earlier?.count ?? 0) + 1,
        released: intent.u <= ledger.releasedThrough,
      });
    }
    return [...turns.values()].reverse();
  }

  displayPath(path: string): string {
    const rel = relative(this.options.workspace, path);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return path;
    return rel;
  }

  async preview(turn: number, signal?: AbortSignalLike): Promise<UndoPlan> {
    if (this.#workspace === undefined || !this.enabled) throw new Error('Undo is unavailable.');
    return planUndo(this.journal.readOnlyIndex, turn, this.#workspace, signal);
  }

  async revert(plan: UndoPlan): Promise<UndoResult> {
    if (this.#workspace === undefined || !this.enabled || this.busy)
      throw new Error('Undo is unavailable.');
    const applying = applyUndo(this.journal, plan, this.#workspace);
    this.#applying = applying;
    try {
      return await applying;
    } finally {
      this.#applying = undefined;
    }
  }

  async firstTeachingNotice(): Promise<boolean> {
    if (this.journal.readOnlyIndex.notice) return false;
    await this.journal.recordRevert({ t: 'notice', v: 1 });
    return true;
  }

  pendingNote(): QueuedNote | undefined {
    const ledger = this.journal.readOnlyIndex;
    for (const [id, revert] of ledger.reverts) {
      const done = revert.finished;
      if (done === undefined || revert.told || done.restored + done.deleted === 0) continue;
      const kept = [...revert.results.values()].filter((row) => row.result === 'kept');
      const unique = new Set<string>();
      let withheld = 0;
      for (const n of new Set([...revert.results.values()].map((row) => row.n))) {
        const entry = ledger.entries.get(n)?.intent;
        if (entry === undefined) continue;
        const path = this.displayPath(entry.path);
        if (unique.size >= 8 || isAbsolute(path) || !/^[A-Za-z0-9._/+@~-]{1,80}$/u.test(path)) {
          withheld++;
        } else {
          unique.add(path);
        }
      }
      return {
        id,
        notice: {
          kind: 'undo',
          changed: done.restored + done.deleted,
          kept: done.skipped,
          paths: [...unique],
          withheld,
          changedSince: kept.length > 0 && kept.every((row) => row.why === 'changed since'),
        },
      };
    }
    return undefined;
  }

  noteDelivered(id: number): Promise<void> {
    return this.journal.recordRevert({ t: 'told', v: 1, id });
  }
}

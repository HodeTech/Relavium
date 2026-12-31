import type { AbortSignalLike } from '@relavium/shared';
import { randomBytes } from 'node:crypto';
import type { AdaptiveAssignment, AdaptiveAttemptGuard } from '@relavium/core';
import type { AgentRetention } from '../delegation/agent-retention.js';
import type { WorkerRoute } from '../delegation/worker-choices.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';

export interface ProjectContext {
  readonly assignment: AdaptiveAssignment;
  readonly history: NonNullable<AdaptiveAttemptGuard['history']>;
  readonly route: WorkerRoute;
  readonly current: () => boolean;
  readonly sources: readonly import('./adaptive-evidence.js').AdaptiveEvidence[];
}
export interface ProjectResult {
  readonly job: string;
  readonly revision: number;
  readonly attempt: number;
  readonly text: string;
  readonly sources: ProjectContext['sources'];
  readonly current: () => boolean;
}
export interface ProjectRecord {
  readonly results?: readonly ProjectResult[];
  readonly brief: string;
  readonly contexts: readonly ProjectContext[];
  readonly fixed?: { readonly yaml: string; readonly current: () => boolean };
  readonly fixedIssue?: 'linked' | 'session' | 'scope' | 'validation' | 'expired';
}
export type ProjectSelection =
  | {
      kind: 'follow';
      context: ProjectContext;
      instruction: string;
      independent: boolean;
      owned: () => boolean;
      finish: (completed?: boolean) => void;
    }
  | { kind: 'save'; yaml: string; current: () => boolean }
  | { kind: 'expired' };

export interface ProjectActions {
  readonly brief: string;
  readonly results: readonly { job: string; id: string; revision: number; attempt: number }[];
  readonly reviewers: readonly {
    id: string;
    recipient: string;
    available: boolean;
    release?: () => boolean;
  }[];
  readonly fixed: boolean;
  readonly fixedIssue?: ProjectRecord['fixedIssue'] | 'stale';
  readonly select: (id: string, mode: 'follow' | 'independent' | 'save') => boolean;
}
export class ProjectMemory {
  readonly #rows = new Map<string, ProjectRecord & { contexts: ProjectContext[] }>();
  readonly #results = new Map<
    string,
    { run: string; result: ProjectResult; bytes: number; pins: number; parked: boolean }
  >();
  readonly #idle = new Set<ProjectContext>();
  readonly #running = new Set<ProjectContext>();
  #expired = false;
  #selection:
    | {
        row: ProjectRecord & { contexts: ProjectContext[] };
        context?: ProjectContext;
        mode: 'follow' | 'independent' | 'save';
      }
    | undefined;
  constructor(readonly ledger: AgentRetention) {}
  hasRecord(id: string) {
    return this.#rows.has(id);
  }
  add(id: string, record: ProjectRecord) {
    if (this.#selection) this.#expire();
    // A skipped or failed follow-up can leave no report, context or
    // reusable plan. Its Activity summary already owns the outcome.
    if (!record.brief && !record.fixed && !record.contexts.length && !record.results?.length)
      return;
    const replacing = this.#rows.has(id);
    if (replacing || this.#rows.size >= 8) {
      // Match the chat ledger. A checked-out conversation stays held
      // until finish, and a report pin can outlive its parked bytes.
      const pinned = new Set<string>();
      for (const item of this.#results.values()) if (item.pins) pinned.add(item.run);
      const first = [...this.#rows].find(
        ([key, row]) =>
          (!replacing || key === id) &&
          !pinned.has(key) &&
          !row.contexts.some((c) => this.#running.has(c)),
      );
      if (!first) return;
      this.#drop(first[0]);
    }
    const contexts: ProjectContext[] = [];
    const { results, ...rest } = record;
    const row = { ...rest, contexts };
    if (results?.length || row.brief || row.fixed) {
      const keys: string[] = [];
      for (const result of results ?? []) {
        const key = 'report-' + randomBytes(16).toString('hex');
        const bytes =
          Buffer.byteLength(result.text) + result.sources.reduce((n, s) => n + s.retainedBytes, 0);
        this.#results.set(key, { run: id, result, bytes, pins: 0, parked: true });
        keys.push(key);
      }
      const bytes = keys.reduce(
        (n, k) => n + (this.#results.get(k)?.bytes ?? 0),
        Buffer.byteLength(row.brief) + Buffer.byteLength(row.fixed?.yaml ?? ''),
      );
      const rows = this.#results;
      this.ledger.park(row, bytes, () => {
        row.brief = '';
        if (row.fixed) row.fixedIssue = 'expired';
        delete row.fixed;
        if (this.#selection?.row === row && this.#selection.mode === 'save') this.#expire();
        for (const key of keys) {
          const entry = rows.get(key);
          if (!entry) continue;
          entry.parked = false;
          if (!entry.pins) rows.delete(key);
        }
      });
    }
    this.#rows.set(id, row);
    for (const context of record.contexts) {
      contexts.push(context);
      this.#idle.add(context);
      this.ledger.park(
        context,
        Buffer.byteLength(JSON.stringify([context.history, context.assignment])) +
          context.sources.reduce((bytes, s) => bytes + s.retainedBytes, 0),
        () => {
          this.#idle.delete(context);
          const index = contexts.indexOf(context);
          if (index >= 0) contexts.splice(index, 1);
          if (this.#selection?.context === context) this.#expire();
        },
      );
    }
  }
  #expire() {
    this.#selection = undefined;
    this.#expired = true;
  }
  #release(context: ProjectContext) {
    this.ledger.take(context);
    this.#running.delete(context);
    this.#idle.delete(context);
    for (const row of this.#rows.values()) {
      const index = row.contexts.indexOf(context);
      if (index >= 0) {
        row.contexts.splice(index, 1);
        if (this.#selection?.context === context) this.#expire();
      }
    }
  }
  result(id: string, revision: number) {
    const item = this.#results.get(id)?.result;
    return item?.revision === revision && item.current() ? item : undefined;
  }
  async fresh(id: string, revision: number, signal?: AbortSignalLike) {
    const result = this.result(id, revision);
    if (!result) return false;
    for (const reader of result.sources)
      if (!result.current() || !(await reader.current(signal))) return false;
    return !signal?.aborted && this.result(id, revision) === result;
  }
  pin(id: string, revision: number) {
    const entry = this.#results.get(id);
    if (!entry || !this.result(id, revision)) return;
    const pin = {};
    if (!this.ledger.hold(pin, entry.bytes, () => {})) return;
    entry.pins++;
    return () => {
      if (!this.ledger.take(pin)) return;
      entry.pins--;
      if (!entry.parked && !entry.pins) this.#results.delete(id);
    };
  }
  #drop(id: string) {
    const row = this.#rows.get(id);
    this.#rows.delete(id);
    if (row) this.ledger.take(row);
    if (row && this.#selection?.row === row) this.#expire();
    for (const [key, entry] of this.#results) if (entry.run === id) this.#results.delete(key);
    if (row) for (const context of row.contexts) this.#release(context);
  }
  close() {
    this.#selection = undefined;
    for (const id of this.#rows.keys()) this.#drop(id);
  }
  actions(id: string): ProjectActions | undefined {
    const row = this.#rows.get(id);
    if (!row) return;
    const checks = new Map<() => boolean, boolean>();
    const available = (check: () => boolean) => {
      const prior = checks.get(check);
      if (prior !== undefined) return prior;
      const live = check();
      checks.set(check, live);
      return live;
    };
    const fixed = !!row.fixed && available(row.fixed.current);
    return {
      brief: row.brief,
      results: [...this.#results].flatMap(([key, { run, result }]) =>
        run === id && available(result.current)
          ? [{ job: result.job, id: key, revision: result.revision, attempt: result.attempt }]
          : [],
      ),
      fixed,
      fixedIssue: row.fixed && !fixed ? 'stale' : row.fixedIssue,
      reviewers: row.contexts.map((c) => ({
        id: c.assignment.id,
        recipient: c.route.recipient,
        available: this.#idle.has(c) && available(c.current) && available(c.route.valid),
        ...(this.#idle.has(c)
          ? {
              release: () => {
                if (this.#rows.get(id) !== row || !row.contexts.includes(c) || !this.#idle.has(c))
                  return false;
                this.#release(c);
                return true;
              },
            }
          : {}),
      })),
      select: (job, mode) => {
        if (this.#rows.get(id) !== row) return false;
        if (this.#selection) this.#expire();
        if (mode === 'save') {
          if (!row.fixed?.current()) return false;
          this.#selection = { row, mode };
          return true;
        }
        const context = row.contexts.find((item) => item.assignment.id === job);
        if (!context || !this.#idle.has(context)) return false;
        if (!context.current() || !context.route.valid()) return false;
        this.#selection = { row, context, mode };
        return true;
      },
    };
  }
  /** Selection is host state, never an ID parsed out of user prose.
   * Consume only on a new, direct instruction. */
  consume(text: string, direct = true): ProjectSelection | undefined {
    const item = this.#selection;
    this.#selection = undefined;
    const match = /^(?:follow up|devam|new reviewer|yeni incelemeci)\s*:(.+)$/isu.exec(text);
    const save = /^(?:save fixed workflow|sabit iş akışını kaydet)$/iu.test(text);
    const stale = this.#expired;
    this.#expired = false;
    const expired = { kind: 'expired' } as const;
    if (!match && !save) return;
    if (!item) return stale ? expired : undefined;
    if (!direct) return expired;
    if (![...this.#rows.values()].includes(item.row)) return expired;
    if (save)
      return item.mode === 'save' && item.row.fixed?.current()
        ? { kind: 'save', ...item.row.fixed }
        : expired;
    const context = item.context;
    const independent = /^(?:new reviewer|yeni incelemeci)/iu.test(text);
    const instruction = match?.[1]?.trim();
    if (
      !context ||
      independent !== (item.mode === 'independent') ||
      !instruction ||
      instruction.length > 2000 ||
      containsCredentialText(instruction) ||
      !this.#idle.has(context) ||
      !context.current() ||
      !context.route.valid()
    )
      return expired;
    const restore = this.ledger.activate(context);
    if (!restore) return expired;
    this.#idle.delete(context);
    this.#running.add(context);
    return {
      kind: 'follow',
      context,
      instruction,
      independent,
      owned: () => this.#running.has(context),
      finish: (completed) => {
        if (completed && !independent && this.#running.has(context)) {
          this.#release(context);
          return;
        }
        if (this.#running.delete(context)) {
          this.#idle.add(context);
          restore();
        }
      },
    };
  }
}

import type { AdaptiveAssignment, AdaptiveAttemptGuard } from '@relavium/core';
import type { AgentRetention } from '../delegation/agent-retention.js';
import type { WorkerRoute } from '../delegation/worker-choices.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';

export interface ProjectContext {
  readonly assignment: AdaptiveAssignment;
  readonly history: NonNullable<AdaptiveAttemptGuard['history']>;
  readonly route: WorkerRoute;
  readonly current: () => boolean;
}
export interface ProjectRecord {
  readonly brief: string;
  readonly contexts: readonly ProjectContext[];
  readonly fixed?: { readonly yaml: string; readonly current: () => boolean };
}
export type ProjectSelection =
  | { kind: 'follow'; context: ProjectContext; instruction: string; independent: boolean }
  | { kind: 'save'; yaml: string; current: () => boolean }
  | { kind: 'expired' };

export interface ProjectActions {
  readonly brief: string;
  readonly reviewers: readonly { id: string; recipient: string; available: boolean }[];
  readonly fixed: boolean;
  readonly select: (id: string, mode: 'follow' | 'independent' | 'release' | 'save') => boolean;
}
export class ProjectMemory {
  readonly #rows = new Map<string, ProjectRecord>();
  readonly #idle = new Set<ProjectContext>();
  #selection:
    | { row: ProjectRecord; context?: ProjectContext; mode: 'follow' | 'independent' | 'save' }
    | undefined;
  constructor(readonly ledger: AgentRetention) {}
  add(id: string, record: ProjectRecord) {
    this.#selection = undefined;
    if (this.#rows.size >= 8) {
      const first = this.#rows.keys().next().value;
      if (first) this.#drop(first);
    }
    const contexts: ProjectContext[] = [];
    const row = { ...record, contexts };
    this.#rows.set(id, row);
    for (const context of record.contexts) {
      contexts.push(context);
      this.#idle.add(context);
      this.ledger.park(
        context,
        Buffer.byteLength(JSON.stringify([context.history, context.assignment])),
        () => {
          this.#idle.delete(context);
          const index = contexts.indexOf(context);
          if (index >= 0) contexts.splice(index, 1);
          if (this.#selection?.context === context) this.#selection = undefined;
        },
      );
    }
  }
  #release(context: ProjectContext) {
    this.ledger.take(context);
    this.#idle.delete(context);
    for (const [id, row] of this.#rows) {
      if (row.contexts.includes(context)) {
        this.#rows.set(id, { ...row, contexts: row.contexts.filter((item) => item !== context) });
        if (this.#selection?.row === row) this.#selection = undefined;
      }
    }
  }
  #drop(id: string) {
    const row = this.#rows.get(id);
    this.#rows.delete(id);
    if (row) for (const context of row.contexts) this.#release(context);
  }
  close() {
    this.#selection = undefined;
    for (const id of this.#rows.keys()) this.#drop(id);
  }
  actions(id: string): ProjectActions | undefined {
    const row = this.#rows.get(id);
    if (!row) return;
    return {
      brief: row.brief,
      fixed: !!row.fixed?.current(),
      reviewers: row.contexts.map((c) => ({
        id: c.assignment.id,
        recipient: c.route.recipient,
        available: c.current(),
      })),
      select: (job, mode) => {
        if (this.#rows.get(id) !== row) return false;
        this.#selection = undefined;
        if (mode === 'save') {
          if (!row.fixed?.current()) return false;
          this.#selection = { row, mode };
          return true;
        }
        const context = row.contexts.find((item) => item.assignment.id === job);
        if (!context || !this.#idle.has(context)) return false;
        if (mode === 'release') {
          this.#release(context);
          return true;
        }
        if (!context.current()) return false;
        this.#selection = { row, context, mode };
        return true;
      },
    };
  }
  /** Selection is host state, never an ID parsed out of user prose.
   * Consume only on a new, direct instruction. */
  consume(text: string): ProjectSelection | undefined {
    const item = this.#selection;
    this.#selection = undefined;
    const match = /^(?:follow up|devam|new reviewer|yeni incelemeci)\s*:\s*(.+)$/isu.exec(text);
    const save = /^(?:save fixed workflow|sabit iş akışını kaydet)$/iu.test(text);
    if (!match && !save) return;
    const expired = { kind: 'expired' } as const;
    if (!item || ![...this.#rows.values()].includes(item.row)) return expired;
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
      !context.current()
    )
      return expired;
    return { kind: 'follow', context, instruction, independent };
  }
  advance(context: ProjectContext) {
    this.#release(context);
  }
}

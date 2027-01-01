import { DELEGATION_STATUS_MAX_IDS } from '@relavium/shared';

export interface WaitTarget {
  readonly id: string;
  readonly revision?: number;
}
export type WaitMember = WaitTarget &
  (
    | {
        readonly state:
          | 'delivering'
          | 'timeout'
          | 'running'
          | 'missing'
          | 'changed'
          | 'withdrawn'
          | 'failed'
          | 'stopped'
          | 'expired'
          | 'incomplete'
          | 'uncertain';
      }
    | { readonly state: 'question'; readonly questionRevision: number }
    | { readonly state: 'ready'; readonly result: string }
  );
export interface WaitSummary {
  readonly token: number;
  readonly count: number;
  readonly pending: number;
  readonly questions: number;
  readonly deadline: number;
}
export interface WaitControls {
  current(): WaitSummary | undefined;
  start(targets: readonly WaitTarget[]): boolean;
  leave(token: number): boolean;
  subscribe(listener: () => void): () => void;
}

type End = 'settled' | 'timeout' | 'left';
export interface SiblingWait {
  readonly token: number;
  readonly deadline: number;
  /** No provider permit, tool read or message delivery. Service the
   * existing question relay before calling this again. */
  untilYield(): Promise<End | 'question'>;
  /** Recheck at use. A partial observation cannot supply a required input. */
  read(): { readonly members: readonly WaitMember[]; readonly complete: boolean };
  leave(): boolean;
}
type Inspect = (check: object) => WaitMember;
type RecordState = Exclude<WaitMember, { state: 'ready' }> | (WaitTarget & { state: 'ready' });

function position(member: WaitMember): RecordState {
  if (member.state !== 'ready') return member;
  return {
    id: member.id,
    state: 'ready',
    ...(member.revision === undefined ? {} : { revision: member.revision }),
  };
}
function pending(row: RecordState) {
  return row.state === 'running' || row.state === 'question' || row.state === 'delivering';
}

/** One live observation per parent. A question yields control, but the
 * original timer and exact assignment revisions remain in force. */
export class SiblingWaits {
  readonly #listeners = new Set<() => void>();
  #token = 0;
  #active:
    | { summary: WaitSummary; ids: ReadonlySet<string>; wake: () => void; leave: () => boolean }
    | undefined;
  #closed = false;
  readonly #now: () => number;
  readonly #capture: (target: WaitTarget) => Inspect;
  readonly #progress: (text: string) => void;
  constructor(
    now: () => number,
    capture: (target: WaitTarget) => Inspect,
    progress: (text: string) => void,
  ) {
    this.#now = now;
    this.#capture = capture;
    this.#progress = progress;
  }
  readonly controls: WaitControls = {
    current: () => this.#active?.summary,
    start: (targets) => !!this.begin(targets, 30000),
    leave: (token) => this.#active?.summary.token === token && this.#active.leave(),
    subscribe: (listener) => {
      this.#listeners.add(listener);
      return () => {
        this.#listeners.delete(listener);
      };
    },
  };
  #notify() {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch {
        this.#listeners.delete(listener);
      }
    }
  }
  changed(id: string) {
    if (this.#active?.ids.has(id)) this.#active.wake();
  }
  close() {
    this.#closed = true;
    this.#active?.leave();
    this.#listeners.clear();
  }

  begin(targets: readonly WaitTarget[], ms: number, signal?: AbortSignal): SiblingWait | undefined {
    if (
      this.#closed ||
      this.#active ||
      signal?.aborted ||
      !targets.length ||
      targets.length > DELEGATION_STATUS_MAX_IDS ||
      !Number.isInteger(ms) ||
      ms < 0 ||
      ms > 30000
    )
      return;
    const started = this.#now();
    const deadline = started + ms;
    const ids = new Set<string>();
    const readers: Inspect[] = [];
    for (const target of targets) {
      if (!target.id || target.id.length > 128) return;
      if (ids.has(target.id)) continue;
      ids.add(target.id);
      readers.push(this.#capture({ ...target }));
    }
    const targetsById = [...ids];
    const token = ++this.#token;
    let end: End | undefined;
    let rows: RecordState[] = [];
    let queued = false;
    let wake: (() => void) | undefined;
    let waiting: Promise<void> | undefined;
    const inspect = (readyOnly = false) => {
      const check = {};
      return readers.map((reader, index) => {
        const old = rows[index];
        // Never fill a missing position with a later assignment. Preserve
        // any deadline or refusal already observed for this revision.
        // Even after local settlement an automatic send may begin.
        // Withhold the result until that exact send has a receipt.
        if (old && old.state !== 'ready' && (readyOnly || !pending(old))) return old;
        try {
          return reader(check);
        } catch {
          const id = targetsById[index];
          if (!id) throw new Error('Missing wait position.');
          return { id, state: 'withdrawn' as const };
        }
      });
    };
    const yieldParent = () => {
      wake?.();
      wake = undefined;
      waiting = undefined;
    };
    const stop = (reason: End) => {
      if (end) return false;
      end = reason;
      if (reason === 'timeout')
        rows = inspect(true)
          .map(position)
          .map((row) =>
            pending(row)
              ? {
                  id: row.id,
                  state: 'timeout',
                  ...(row.revision === undefined ? {} : { revision: row.revision }),
                }
              : row,
          );
      clearTimeout(timer);
      signal?.removeEventListener('abort', leave);
      this.#active = undefined;
      yieldParent();
      this.#notify();
      if (reason !== 'left' && !this.#closed) {
        const ready = rows.filter((row) => row.state === 'ready').length;
        try {
          this.#progress(
            (reason === 'timeout' ? 'Wait timed out. ' : 'Wait ended. ') +
              String(ready) +
              ' of ' +
              String(rows.length) +
              ' results ready. Check /activity.',
          );
        } catch {
          /* A closed output must not hold the wait. */
        }
      }
      return true;
    };
    const leave = () => stop('left');
    const update = (initial = false) => {
      if (end) return;
      const now = this.#now();
      if (!initial && (now >= deadline || now < started)) {
        stop('timeout');
        return;
      }
      rows = inspect().map(position);
      const remaining = rows.filter(pending).length;
      if (!remaining) {
        stop('settled');
        return;
      }
      if (!ms) {
        stop('timeout');
        return;
      }
      const questions = rows.filter((row) => row.state === 'question').length;
      if (questions) yieldParent();
      const active = this.#active;
      if (
        active &&
        (initial || remaining !== active.summary.pending || questions !== active.summary.questions)
      ) {
        active.summary = Object.freeze({
          token,
          count: rows.length,
          pending: remaining,
          questions,
          deadline,
        });
        this.#notify();
      }
    };
    const schedule = () => {
      if (queued || end) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        update();
      });
    };
    this.#active = {
      summary: { token, count: ids.size, pending: ids.size, questions: 0, deadline },
      ids,
      wake: schedule,
      leave,
    };
    signal?.addEventListener('abort', leave, { once: true });
    const timer = setTimeout(() => stop('timeout'), Math.max(0, deadline - this.#now()));
    timer.unref?.();
    update(true);
    return {
      token,
      deadline,
      leave,
      untilYield: async () => {
        for (;;) {
          update();
          if (this.#closed || signal?.aborted) return 'left';
          if (end) return end;
          if (rows.some((row) => row.state === 'question')) return 'question';
          waiting ??= new Promise<void>((resolve) => {
            wake = resolve;
          });
          await waiting;
        }
      },
      read: () => {
        update();
        if (end === 'left' || this.#closed || signal?.aborted)
          return { members: [], complete: false };
        const members = inspect();
        rows = members.map(position);
        return {
          members: members.map((row) => ({ ...row })),
          complete: end === 'settled' && members.every((row) => row.state === 'ready'),
        };
      },
    };
  }
}

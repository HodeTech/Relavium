import { incident } from '../diagnostics/source.js';
import type { DelegatedOutcome } from './host.js';
import { deliveryLabel, type WorkerDeliveryUpdate } from '../chat/session-activity.js';
import type { AgentRetention } from './agent-retention.js';

// Only a terminal transition owns an observation. Preserve the actual
// delivery when it is the excerpt, response or local frame that is partial.
export function observeDelivery(
  details: Pick<WorkerDeliveryUpdate, 'state' | 'clipped' | 'response' | 'frame'>,
  root: boolean,
) {
  if (details.state === 'dropped') incident('child_report_failed', { delivery: 'not_sent' });
  if (details.state === 'unknown') incident('child_report_unknown', { delivery: 'unknown' });
  if (details.state !== 'sent') return;
  if (details.clipped) incident('child_report_clipped', { delivery: 'sent' });
  if (details.response === 'interrupted')
    incident('child_response_interrupted', { delivery: 'sent' });
  if (root && details.frame === 'missing') incident('child_frame_missing', { delivery: 'sent' });
}

export interface PreviousReport {
  readonly task: string;
  readonly revision: number;
  readonly delivery: string;
  readonly endedAt: number;
  readonly result: string;
  readonly truncated: boolean;
}

interface RecordEntry {
  readonly frame: DelegatedOutcome;
  readonly revision: number;
  readonly bytes: number;
  /** Released reports and local inspection details share capacity
   * with earlier versions, without duplicating the visible row. */
  readonly details?: {
    readonly bytes: number;
    readonly pinned: () => boolean;
    readonly release: () => void;
  };
  label: string;
  collected: boolean;
  promise?: ReturnWatch & {
    readonly additional: boolean;
    stage: 'held' | 'ready' | 'in-flight';
  };
}

export interface ReturnWindow {
  readonly deadline: number;
  elapsedUntil: number;
  checkedThrough: number;
}

export function returnWindow(start: number, deadline: number): ReturnWindow {
  return {
    deadline,
    checkedThrough: start,
    elapsedUntil: performance.now() + Math.min(300000, deadline - start),
  };
}

// A transfer cannot reset either the last wall-clock check or the
// original elapsed-time limit if the system clock has moved.
function remainingReturn(hold: ReturnWindow, now: number) {
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isSafeInteger(hold.deadline) ||
    !Number.isSafeInteger(hold.checkedThrough) ||
    now < hold.checkedThrough
  )
    return 0;
  const tick = performance.now();
  const remaining = Math.min(hold.deadline - now, hold.elapsedUntil - tick);
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;
  hold.checkedThrough = now;
  hold.elapsedUntil = Math.min(hold.elapsedUntil, tick + remaining);
  return Math.ceil(remaining);
}

export type ReturnWatch = ReturnType<typeof watchReturn>;

// A newly observed shorter interval also releases capacity earlier
// when no further read or acknowledgement arrives.
export function watchReturn(window: ReturnWindow, expire: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alarm = Infinity;
  return {
    window,
    current(now: number) {
      const left = remainingReturn(window, now);
      if (!left) return false;
      const target = Math.ceil(window.elapsedUntil);
      if (target < alarm) {
        if (timer !== undefined) clearTimeout(timer);
        alarm = target;
        timer = setTimeout(expire, left);
        timer.unref?.();
      }
      return true;
    },
    close() {
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

const expired = 'Return expired · Read explicitly';

/** Live only. The current answer belongs to its worker. Previous successful
 * versions compete for a single bounded history across all parent levels.
 * A promised return also holds its own slot on the chat retention ledger. */
export class ReportHistory {
  readonly #rows = new Map<DelegatedOutcome, RecordEntry>();
  readonly #ledger: AgentRetention;
  #bytes = 0;
  constructor(ledger: AgentRetention) {
    this.#ledger = ledger;
  }

  #owned(id: string) {
    return [...this.#rows.values()].filter((row) => !row.details && row.frame.worker.id === id);
  }

  summaries(id: string): PreviousReport[] {
    return this.#owned(id).map(({ frame, revision, label, collected }) => ({
      revision,
      task: frame.worker.task,
      delivery: label + (collected ? ' · Collected by tool' : ''),
      endedAt: frame.worker.endedAt ?? frame.worker.startedAt,
      result: frame.result ?? '',
      truncated: frame.truncated,
    }));
  }

  find(id: string, revision: number) {
    return this.#owned(id).find((entry) => entry.revision === revision);
  }

  archive(
    owner: object,
    prior: DelegatedOutcome,
    revision: number,
    label: string,
    now: number,
    pending?: { deadline: number; additional: boolean; window?: ReturnWindow },
    details?: RecordEntry['details'],
  ): boolean {
    // A new callback identity fences old inbox entries, restores and late receipts.
    const frame = { ...prior, revision };
    const frameBytes = Buffer.byteLength(JSON.stringify(frame));
    const bytes = frameBytes + 1024 + (details?.bytes ?? 0);
    const row: RecordEntry = {
      frame,
      revision,
      bytes,
      label,
      collected: false,
      ...(details ? { details } : {}),
    };
    const evictionPlan = () => {
      const victims: RecordEntry[] = [];
      const owned = this.#owned(frame.worker.id);
      if (!details && owned.length >= 8) {
        const first = owned.find((entry) => !entry.promise);
        if (!first) return false;
        victims.push(first);
      }
      let space = this.#bytes + bytes - (victims[0]?.bytes ?? 0);
      for (const entry of this.#rows.values()) {
        if (space <= 4 * 1024 * 1024 && this.#rows.size - victims.length < 64) break;
        if (!entry.promise && !entry.details?.pinned() && !victims.includes(entry)) {
          victims.push(entry);
          space -= entry.bytes;
        }
      }
      if (space > 4 * 1024 * 1024 || this.#rows.size - victims.length >= 64) return false;
      return victims;
    };
    const victims = evictionPlan();
    if (!victims) return false;
    const clock = pending && (pending.window ?? returnWindow(now, pending.deadline));
    const watch =
      clock &&
      watchReturn({ ...clock }, () => this.#finish(row, expired, row.promise?.stage === 'ready'));
    if (pending && watch?.current(now)) {
      if (!this.#ledger.narrow(owner, frame, frameBytes)) {
        watch.close();
        return false;
      }
      row.promise = { ...watch, additional: pending.additional, stage: 'held' };
      row.label = 'Paused during follow-up';
    } else if (pending) row.label = expired;
    for (const victim of victims) this.#remove(victim);
    this.#rows.set(frame, row);
    this.#bytes += bytes;
    return true;
  }

  /** A later additional task cannot replace the answer of an earlier
   * transition. Resolve that pair before starting the next assignment. */
  replacement(id: string, revision: number, valid: boolean, now: number) {
    const prior = this.find(id, revision - 1);
    const hold = prior?.promise;
    if (!prior || hold?.stage !== 'held' || hold.additional) return;
    this.#finish(
      prior,
      !hold.current(now) ? expired : valid ? 'Superseded' : 'Earlier report · Read explicitly',
    );
  }
  /** Only an accepted answer can replace its predecessor. Distinct
   * deliverables rejoin the FIFO ahead of the newly settled result. */
  settle(id: string, valid: boolean, now: number, post: (frame: DelegatedOutcome) => void) {
    for (const row of this.#owned(id)) {
      const promise = row.promise;
      if (promise?.stage !== 'held') continue;
      if (!promise.current(now)) this.#finish(row, expired);
      else if (!valid || !promise.additional) this.#finish(row, 'Earlier report · Read explicitly');
      else {
        promise.stage = 'ready';
        row.label = 'Ready for parent';
        post(row.frame);
      }
    }
  }

  pending(frame: DelegatedOutcome, now: number) {
    const row = this.#rows.get(frame);
    if (!row?.promise || row.promise.stage === 'held') return false;
    if (!row.promise.current(now)) {
      this.#finish(row, expired, row.promise?.stage === 'ready');
      return false;
    }
    return true;
  }
  withdraw(frame: DelegatedOutcome) {
    const row = this.#rows.get(frame);
    if (row?.promise) this.#finish(row, 'Delivery dropped', true);
  }
  begin(frame: DelegatedOutcome, now: number) {
    if (!this.pending(frame, now)) return;
    const row = this.#rows.get(frame);
    if (row?.promise?.stage === 'ready') row.promise.stage = 'in-flight';
  }
  record(
    frame: DelegatedOutcome,
    details: Omit<WorkerDeliveryUpdate, 'id' | 'revision' | 'parentId'>,
    now: number,
    parentId?: string,
  ) {
    if (!this.pending(frame, now)) return;
    const row = this.#rows.get(frame);
    if (!row?.promise) return;
    const label = deliveryLabel({
      ...details,
      id: frame.worker.id,
      revision: row.revision,
      ...(parentId ? { parentId } : {}),
    });
    observeDelivery(details, parentId === undefined);
    row.promise.stage = 'ready';
    if (row.collected || (details.state !== 'ready' && details.state !== 'paused'))
      this.#finish(row, label);
    else row.label = label;
  }
  collect(id: string, revision: number, frame: DelegatedOutcome) {
    const row = this.find(id, revision);
    if (!row || row.collected || row.frame !== frame) return false;
    row.collected = true;
    if (row.promise && row.promise.stage !== 'in-flight')
      this.#finish(row, 'Automatic return cancelled');
    return true;
  }
  /** Losing an immediate parent ends automatic delivery. Keep the
   * reports for local history. #finish preserves in-flight uncertainty. */
  releaseReturns(id: string) {
    for (const row of this.#owned(id)) this.#finish(row, 'Delivery dropped', true);
  }
  held(id: string) {
    return this.#owned(id).some((row) => row.promise !== undefined);
  }
  clear() {
    for (const row of this.#rows.values()) this.#remove(row);
  }
  untrack(id: string) {
    for (const row of this.#rows.values())
      if (row.details && row.frame.worker.id === id) {
        if (this.#rows.delete(row.frame)) this.#bytes -= row.bytes;
      }
  }
  close(id: string) {
    this.untrack(id);
    for (const row of this.#owned(id)) this.#remove(row);
  }
  #remove(row: RecordEntry) {
    this.#finish(row, 'Closed');
    if (this.#rows.delete(row.frame)) {
      this.#bytes -= row.bytes;
      row.details?.release();
    }
  }
  #finish(row: RecordEntry, label: string, dropped = false) {
    if (!row.promise) return;
    if (row.promise.stage === 'in-flight') observeDelivery({ state: 'unknown' }, false);
    else if (dropped) observeDelivery({ state: 'dropped' }, false);
    this.#ledger.take(row.frame);
    row.promise.close();
    row.label = row.promise.stage === 'in-flight' ? 'Delivery unknown' : label;
    delete row.promise;
  }
}

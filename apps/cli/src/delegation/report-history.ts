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
  promise?: {
    readonly deadline: number;
    checkedThrough: number;
    readonly timer: ReturnType<typeof setTimeout>;
    readonly additional: boolean;
    stage: 'held' | 'ready' | 'in-flight';
  };
}

function inWindow(hold: NonNullable<RecordEntry['promise']>, now: number) {
  if (!Number.isSafeInteger(now) || now < hold.checkedThrough || now >= hold.deadline) return false;
  hold.checkedThrough = now;
  return true;
}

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
    pending?: { deadline: number; additional: boolean },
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
    if (
      pending &&
      Number.isSafeInteger(now) &&
      now >= 0 &&
      Number.isSafeInteger(pending.deadline) &&
      pending.deadline > now
    ) {
      if (!this.#ledger.narrow(owner, frame, frameBytes)) return false;
      const timer = setTimeout(
        () => this.#finish(row, 'Return expired · Read explicitly', row.promise?.stage === 'ready'),
        pending.deadline - now,
      );
      timer.unref?.();
      row.promise = { ...pending, timer, stage: 'held', checkedThrough: now };
      row.label = 'Paused during follow-up';
    } else if (pending) row.label = 'Return expired · Read explicitly';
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
      valid && inWindow(hold, now) ? 'Superseded' : 'Earlier report · Read explicitly',
    );
  }
  /** Only an accepted answer can replace its predecessor. Distinct
   * deliverables rejoin the FIFO ahead of the newly settled result. */
  settle(id: string, valid: boolean, now: number, post: (frame: DelegatedOutcome) => void) {
    for (const row of this.#owned(id)) {
      const promise = row.promise;
      if (promise?.stage !== 'held') continue;
      if (!valid || !inWindow(promise, now)) this.#finish(row, 'Earlier report · Read explicitly');
      else if (!promise.additional) this.#finish(row, 'Earlier report · Read explicitly');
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
    if (!inWindow(row.promise, now)) {
      this.#finish(row, 'Return expired · Read explicitly', row.promise?.stage === 'ready');
      return false;
    }
    return true;
  }
  begin(frame: DelegatedOutcome) {
    const row = this.#rows.get(frame);
    if (row?.promise?.stage === 'ready') row.promise.stage = 'in-flight';
  }
  record(
    frame: DelegatedOutcome,
    details: Omit<WorkerDeliveryUpdate, 'id' | 'revision' | 'parentId'>,
    parentId?: string,
  ) {
    const row = this.#rows.get(frame);
    if (!row?.promise || row.promise.stage === 'held') return;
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
    clearTimeout(row.promise.timer);
    row.label = row.promise.stage === 'in-flight' ? 'Delivery unknown' : label;
    delete row.promise;
  }
}

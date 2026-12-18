import type { DelegatedOutcome } from './host.js';
import { deliveryLabel, type WorkerDeliveryUpdate } from '../chat/session-activity.js';
import type { AgentRetention } from './agent-retention.js';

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
  label: string;
  collected: boolean;
  promise?: {
    readonly deadline: number;
    readonly timer: ReturnType<typeof setTimeout>;
    readonly additional: boolean;
    stage: 'held' | 'ready' | 'in-flight';
  };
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
    return [...this.#rows.values()].filter((row) => row.frame.worker.id === id);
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
  ): boolean {
    // A new callback identity fences old inbox entries, restores and late receipts.
    const frame = { ...prior, revision };
    const bytes = Buffer.byteLength(JSON.stringify(frame)) + 1024;
    const row: RecordEntry = { frame, revision, bytes, label, collected: false };
    const victims: RecordEntry[] = [];
    const owned = this.#owned(frame.worker.id);
    if (owned.length >= 8) {
      const first = owned.find((entry) => !entry.promise);
      if (!first) return false;
      victims.push(first);
    }
    let space = this.#bytes + bytes - (victims[0]?.bytes ?? 0);
    for (const entry of this.#rows.values()) {
      if (space <= 4 * 1024 * 1024 && this.#rows.size - victims.length < 64) break;
      if (!entry.promise && !victims.includes(entry)) {
        victims.push(entry);
        space -= entry.bytes;
      }
    }
    if (space > 4 * 1024 * 1024 || this.#rows.size - victims.length >= 64) return false;
    if (pending && pending.deadline > now) {
      if (!this.#ledger.narrow(owner, frame, Buffer.byteLength(JSON.stringify(prior))))
        return false;
      const timer = setTimeout(
        () => this.#finish(row, 'Return expired · Read explicitly'),
        pending.deadline - now,
      );
      timer.unref?.();
      row.promise = { ...pending, timer, stage: 'held' };
      row.label = 'Paused during follow-up';
    } else if (pending) row.label = 'Return expired · Read explicitly';
    for (const victim of victims) this.#remove(victim);
    this.#rows.set(frame, row);
    this.#bytes += bytes;
    return true;
  }

  /** Only an accepted answer can replace its predecessor. Distinct
   * deliverables rejoin the FIFO ahead of the newly settled result. */
  settle(id: string, valid: boolean, now: number, post: (frame: DelegatedOutcome) => void) {
    for (const row of this.#owned(id)) {
      const promise = row.promise;
      if (promise?.stage !== 'held') continue;
      if (!valid || promise.deadline <= now) this.#finish(row, 'Earlier report · Read explicitly');
      else if (!promise.additional) this.#finish(row, 'Superseded');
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
    if (now >= row.promise.deadline) {
      this.#finish(row, 'Return expired · Read explicitly');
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
  held(id: string) {
    return this.#owned(id).some((row) => row.promise !== undefined);
  }
  clear() {
    for (const row of this.#rows.values()) this.#remove(row);
  }
  close(id: string) {
    for (const row of this.#owned(id)) this.#remove(row);
  }
  #remove(row: RecordEntry) {
    this.#finish(row, 'Closed');
    if (this.#rows.delete(row.frame)) this.#bytes -= row.bytes;
  }
  #finish(row: RecordEntry, label: string) {
    if (!row.promise) return;
    this.#ledger.take(row.frame);
    clearTimeout(row.promise.timer);
    row.label = row.promise.stage === 'in-flight' ? 'Delivery unknown' : label;
    delete row.promise;
  }
}

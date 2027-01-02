import { CorruptRunEventError } from './run-history-errors.js';
import type { RunEvent } from './run-event.js';
import type {
  UsageCoverage,
  UsageCoverageBasis,
  UsageDisposition,
  UsageInvocation,
} from './usage-coverage.js';

interface MutableCoverage {
  unverified: boolean;
  pendingInvocations: number;
  unknownCalls: number;
}
type Opening = Extract<RunEvent, { type: 'cost:usage_pending' }>;
type ReceiptOwner = Pick<Opening, 'nodeId' | 'runId' | 'sessionId'>;
type Completion = Extract<
  RunEvent,
  { type: 'cost:attempt_settled' | 'cost:updated' | 'media_job:submitted' | 'node:completed' }
>;
interface PendingEntry {
  readonly model: string;
  readonly invocation: UsageInvocation;
  readonly nodeId: string | undefined;
  readonly runId: string | undefined;
  readonly sessionId: string | undefined;
  readonly media: boolean;
  state: 'pending' | 'unknown';
}
export interface UsageCoverageSnapshot {
  readonly coverage: UsageCoverage;
  readonly models: readonly { readonly model: string; readonly coverage: UsageCoverage }[];
  readonly started: boolean;
  readonly highWater: number;
}
const empty = (unverified: boolean): MutableCoverage => ({
  unverified,
  pendingInvocations: 0,
  unknownCalls: 0,
});
const keyOf = (invocation: UsageInvocation): string =>
  JSON.stringify([invocation.producerId, invocation.ordinal]);
const matches = (a: UsageInvocation, b: UsageInvocation): boolean =>
  a.producerId === b.producerId &&
  a.ordinal === b.ordinal &&
  a.dispatchId === b.dispatchId &&
  a.round === b.round &&
  a.chainAttempt === b.chainAttempt;

/** Only these fold invariants classify inconsistent persisted event sequences. */
class UsageCoverageInvariantError extends Error {
  override readonly name = 'UsageCoverageInvariantError';
  readonly code = 'usage_coverage_invariant' as const;
}

/** Incremental accounting only. Persisted correlation never grants permission to invoke or charge. */
export class UsageCoverageFold {
  readonly #total: MutableCoverage = empty(true);
  readonly #models = new Map<string, MutableCoverage>();
  readonly #pending = new Map<string, PendingEntry>();
  // One generative send per node at a time. Its accepted job or synchronous
  // result takes ownership without inventing token counts (ADR-0104).
  readonly #media = new Map<string, string>();
  #started = false;
  #highWater = 0;

  constructor(snapshot?: UsageCoverageSnapshot) {
    if (snapshot === undefined) return;
    Object.assign(this.#total, snapshot.coverage);
    this.#started = snapshot.started;
    this.#highWater = snapshot.highWater;
    for (const entry of snapshot.models) this.#models.set(entry.model, { ...entry.coverage });
  }

  get retainedInvocations(): number {
    return this.#pending.size;
  }
  get highWater(): number {
    return this.#highWater;
  }
  get started(): boolean {
    return this.#started;
  }
  start(basis: UsageCoverageBasis): void {
    if (this.#started)
      throw new UsageCoverageInvariantError('Usage coverage basis already established');
    this.#started = true;
    this.#total.unverified = basis === 'legacy_unverified';
  }
  #model(model: string): MutableCoverage {
    let coverage = this.#models.get(model);
    if (coverage === undefined) {
      coverage = empty(this.#total.unverified);
      this.#models.set(model, coverage);
    }
    return coverage;
  }
  pending(model: string, invocation: UsageInvocation, event?: Opening): void {
    // The acknowledged event can later reach mutable public subscribers. Retained correlation
    // must own its scalars so those observations cannot change private settlement identity.
    const ownedInvocation: UsageInvocation = {
      producerId: invocation.producerId,
      ordinal: invocation.ordinal,
      dispatchId: invocation.dispatchId,
      round: invocation.round,
      chainAttempt: invocation.chainAttempt,
    };
    // The owner-wide ordinal is monotonically minted at the durable pending boundary. Retired
    // identities cannot be reintroduced and need no completed-identity tombstones.
    if (ownedInvocation.ordinal <= this.#highWater)
      throw new UsageCoverageInvariantError('Usage invocation ordinal is not increasing');
    this.#highWater = ownedInvocation.ordinal;
    this.#pending.set(keyOf(ownedInvocation), {
      model,
      invocation: ownedInvocation,
      nodeId: event?.nodeId,
      runId: event?.runId,
      sessionId: event?.sessionId,
      media: event?.mediaSubmission === true,
      state: 'pending',
    });
    if (event?.mediaSubmission) this.#media.set(event.nodeId, keyOf(ownedInvocation));
    this.#total.pendingInvocations++;
    this.#model(model).pendingInvocations++;
  }
  // Session writers use scalar correlation throughout. An event-based opening
  // additionally requires its original envelope and producing node, even after
  // cancellation. Keep only these scalars for the lifetime of the receipt.
  #matching(model: string, invocation: UsageInvocation, owner?: ReceiptOwner) {
    const entry = this.#pending.get(keyOf(invocation));
    if (
      entry?.model === model &&
      entry.nodeId === owner?.nodeId &&
      entry.runId === owner?.runId &&
      entry.sessionId === owner?.sessionId &&
      matches(entry.invocation, invocation)
    )
      return entry;
    return undefined;
  }
  disposition(
    model: string,
    invocation: UsageInvocation,
    disposition: UsageDisposition,
    receiptPending = false,
    owner?: ReceiptOwner,
  ): boolean {
    const entry = this.#matching(model, invocation, owner);
    if (!entry || (entry.media && receiptPending)) return false;
    if (entry.state === 'unknown') {
      if (disposition.kind !== 'incomplete' || receiptPending) return false;
      this.#pending.delete(keyOf(invocation));
      return true;
    }
    const perModel = this.#model(model);
    this.#total.pendingInvocations--;
    perModel.pendingInvocations--;
    if (disposition.kind === 'incomplete') {
      this.#total.unknownCalls++;
      perModel.unknownCalls++;
      entry.state = 'unknown';
      if (receiptPending) return true;
    }
    if (
      entry.media &&
      entry.nodeId !== undefined &&
      this.#media.get(entry.nodeId) === keyOf(invocation)
    )
      this.#media.delete(entry.nodeId);
    this.#pending.delete(keyOf(invocation));
    return true;
  }
  complete(model: string, invocation: UsageInvocation, event?: Completion): boolean {
    const entry = this.#matching(model, invocation, event);
    const media = event?.type === 'media_job:submitted' || event?.type === 'node:completed';
    if (!entry || entry.media !== media) return false;
    const perModel = this.#model(model);
    if (entry.state === 'pending') {
      this.#total.pendingInvocations--;
      perModel.pendingInvocations--;
    } else {
      this.#total.unknownCalls--;
      perModel.unknownCalls--;
    }
    this.#pending.delete(keyOf(invocation));
    return true;
  }
  /** Fencing a producer drops correlation state, preserving all aggregate uncertainty. */
  retire(): void {
    this.#pending.clear();
    this.#media.clear();
  }
  /**
   * Replay the ledger, returning whether this row may contribute to its totals.
   * Legacy rows and resumed slices without an observed opening remain readable.
   * A transient cost update must never consume the durable settlement's opening.
   */
  applyDurable(event: RunEvent): boolean {
    if (event.type === 'cost:updated') return false;
    if (event.type === 'cost:attempt_settled' || event.type === 'cost:usage_disposition') {
      if (event.usageCoverage !== undefined) return false; // Failed ledger append (ADR-0078).
      // A basis marker identifies a tracked stream even before its first
      // opening. Preserve legacy and mid-stream slices without that marker.
      return (!this.#started && this.#highWater === 0) || this.#applyReceipt(event);
    }
    this.apply(event);
    return true;
  }
  #applyReceipt(
    event: Extract<
      RunEvent,
      { type: 'cost:updated' | 'cost:attempt_settled' | 'cost:usage_disposition' }
    >,
  ): boolean {
    if (event.type === 'cost:usage_disposition')
      return this.disposition(
        event.model,
        event.invocation,
        event.disposition,
        event.receiptPending,
        event,
      );
    return event.invocation === undefined || this.complete(event.model, event.invocation, event);
  }
  apply(event: RunEvent): void {
    try {
      this.#apply(event);
    } catch (cause) {
      // A discovery read may degrade this run, while strict checkpoint reconstruction still
      // refuses it. Unrelated runtime/database/observer faults retain their original identity.
      if (!(cause instanceof UsageCoverageInvariantError) || event.runId === undefined) throw cause;
      throw new CorruptRunEventError(event.runId, event.sequenceNumber, event.type, cause);
    }
  }
  #apply(event: RunEvent): void {
    switch (event.type) {
      case 'cost:coverage_started':
        this.start(event.basis);
        return;
      case 'cost:usage_pending':
        this.pending(event.model, event.invocation, event);
        return;
      case 'media_job:submitted':
      case 'node:completed': {
        const key = this.#media.get(event.nodeId);
        if (key === undefined) return;
        const entry = this.#pending.get(key);
        if (
          entry?.state === 'pending' &&
          (event.type === 'node:completed' || entry.model === event.model) &&
          this.complete(entry.model, entry.invocation, event)
        )
          this.#media.delete(event.nodeId);
        return;
      }
      case 'cost:usage_disposition':
      case 'cost:updated':
      case 'cost:attempt_settled':
        this.#applyReceipt(event);
        return;
      default:
        return;
    }
  }
  snapshot(): UsageCoverageSnapshot {
    return {
      coverage: { ...this.#total },
      models: [...this.#models].map(([model, coverage]) => ({ model, coverage: { ...coverage } })),
      started: this.#started,
      highWater: this.#highWater,
    };
  }
}

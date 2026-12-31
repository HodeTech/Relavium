import { byCodeUnit } from '@relavium/shared';
import type {
  DelegationResult,
  DelegationSnapshot,
  DelegationTranscriptEntry,
  LlmRequestEvidence,
  StopReason,
  ReasoningEffort,
} from '@relavium/shared';
import { countWorkers } from './worker-counts.js';
import { WorkerAssignments, displayText, type WorkerAssignment } from './worker-assignment.js';

export type { WorkerAssignment };
export const ACTIVITY_PAGE_SIZE = 100;
// Keep two pages of released summaries, plus any ancestors still needed
// to reach live workers. Report bodies have their own retention ledger.
const RELEASED_ROWS = 2 * ACTIVITY_PAGE_SIZE;
type Counts = Readonly<ReturnType<typeof countWorkers>>;

export interface ActivityWorker extends DelegationSnapshot {
  readonly parentId?: string;
  readonly rootId: string;
  readonly depth: number;
  /** Result revision, independent of the page's change counter. */
  readonly revision: number;
  readonly toolRead?: true;
  readonly reducedGrant?: true;
  readonly descendants: Counts;
  /** Live alerts below this worker, separate from the recorded status counts. */
  readonly descendantAlerts?: number;
  readonly provider: string;
  readonly model: string;
  readonly effort?: ReasoningEffort;
  readonly usageComplete: boolean;
  readonly turns: number;
  readonly turnModels: readonly (string | undefined)[];
  readonly calls: number;
  readonly successes: number;
  readonly errors: number;
}

export interface WorkerAlert {
  readonly id: string;
  readonly revision: number;
  readonly reason: string;
}
export interface WorkerPage {
  /** Unacknowledged outcomes. Live questions are counted separately. */
  readonly unresolved?: number;
  /** Distinct workers waiting or carrying an unacknowledged alert. */
  readonly attention?: number;
  readonly revision: number;
  readonly workers: readonly ActivityWorker[];
  readonly counts: Counts;
  readonly latestEndedAt?: number;
  readonly offset: number;
  readonly omitted: number;
}

export interface WorkerStopPreview {
  readonly id: string;
  readonly revision: number;
  readonly activeDescendants: number;
}

/** The live host issues a frozen review and accepts only that exact object.
 * Inspection never collects or dispatches a result. */
export type WorkerIntent = 'continue' | 'independent' | 'handoff';
export interface WorkerAttachmentPreview {
  readonly workflow?: string;
  readonly privateResult?: {
    readonly kind: 'agent' | 'workflow';
    readonly current: () => boolean;
  };
  readonly intent?: WorkerIntent;
  readonly id: string;
  readonly revision: number;
  readonly excerpt: string;
  readonly clipped: boolean;
  readonly destination: string;
  readonly workerDestination?: string;
  readonly delivery: string;
  readonly mayHaveSeen: boolean;
  readonly mode: 'ask' | 'plan';
}

export interface WorkerAttachmentPort {
  readonly workflow?: (
    id: string,
    revision: number,
    signal: AbortSignal,
  ) => Promise<WorkerAttachmentPreview | { readonly reason: string }>;
  readonly preview: (
    id: string,
    revision: number,
    intent?: WorkerIntent,
  ) => WorkerAttachmentPreview | { readonly reason: string };
  /** Revalidate the issuing session, source, revision, route and policy.
   * Success changes only the local draft. */
  readonly attach: (
    preview: WorkerAttachmentPreview,
  ) => { readonly ok: true } | { readonly ok: false; readonly reason: string };
}

export type ContextStatus = 'idle' | 'pending' | 'released' | 'no-history' | 'summary' | 'partial';
export interface ForgetPreview {
  readonly id: string;
  readonly scope: readonly { readonly id: string; readonly revision: number }[];
}
export interface WorkerTime {
  readonly activeMs: number;
  readonly waitingMs: number;
  readonly elapsedMs: number;
}
export interface LaunchEffort {
  readonly reasoningFacts?: import('../chat/effort-notice.js').ReasoningFacts;
  readonly requested?: ReasoningEffort;
  readonly source: 'catalog' | 'inherited' | 'review' | 'choice' | 'default';
}
export interface WorkerAttempt {
  stopReason?: StopReason;
  controls?: LlmRequestEvidence;
  maxTokens?: number;
  ordinal: number;
  purpose: string;
  effort: string;
  model?: string;
  provider?: string;
  revision?: number;
}
export interface WorkerActivity {
  readonly integration?: import('../chat/integration-host.js').IntegrationHost;
  readonly release?: import('../chat/release-host.js').ReleaseHost;
  readonly comparison?: Pick<
    import('../chat/comparison-host.js').ComparisonHost,
    'review' | 'confirm' | 'decide' | 'current' | 'dismiss' | 'discard' | 'subscribe' | 'maxReaders'
  >;
  readonly wait?: import('./sibling-wait.js').WaitControls;
  readonly time?: (id: string) => WorkerTime | undefined;
  readonly choices?: import('./worker-choices.js').ChoiceActions;
  readonly launchEffort?: (id: string) => LaunchEffort | undefined;
  readonly attempts?: (id: string) => readonly WorkerAttempt[];
  readonly recipient?: (id: string) => string | undefined;
  readonly holdReview?: (id: string, revision: number) => (() => void) | undefined;
  readonly previewForget?: (id: string) => ForgetPreview | undefined;
  readonly confirmForget?: (preview: ForgetPreview) => boolean;
  readonly history?: (id: string) => readonly import('./report-history.js').PreviousReport[];
  readonly shareRefusal?: (id: string) => string | undefined;
  readonly continuationRefusal?: (id: string) => string | undefined;
  readonly contextStatus?: (id: string) => ContextStatus | undefined;
  readonly attachment?: WorkerAttachmentPort;
  /** One stable root order per inspector. Later arrivals append without moving a selection. */
  readonly openRoots?: () => (offset: number) => WorkerPage;
  readonly alert?: (id: string) => WorkerAlert | undefined;
  readonly acknowledge?: (alert: WorkerAlert) => boolean;
  readonly branch?: (parentId: string | undefined, offset?: number) => WorkerPage;
  readonly delivery?: (id: string, revision: number) => string | undefined;
  readonly snapshot: (offset?: number) => WorkerPage;
  readonly worker: (id: string) => ActivityWorker | undefined;
  readonly inspect: (id: string) => WorkerAssignment | undefined;
  readonly result: (id: string) => DelegationResult;
  readonly transcript: (id: string) => readonly DelegationTranscriptEntry[] | undefined;
  readonly previewStop: (id: string) => WorkerStopPreview | undefined;
  readonly confirmStop: (preview: WorkerStopPreview) => 'requested' | 'changed' | 'finished';
  readonly subscribe: (listener: () => void) => () => void;
}

interface Owner {
  readonly time?: () => WorkerTime;
  readonly launchEffort?: () => LaunchEffort;
  readonly attempts?: () => readonly WorkerAttempt[];
  readonly recipient?: () => string;
  readonly holdReview?: () => (() => void) | undefined;
  readonly forgetScope?: () => ForgetPreview['scope'] | undefined;
  readonly forget?: () => void;
  readonly shareRefusal?: () => string | undefined;
  readonly continuationRefusal?: () => string | undefined;
  readonly contextStatus?: () => ContextStatus | undefined;
  readonly result: () => DelegationResult;
  readonly transcript: () => readonly DelegationTranscriptEntry[];
  readonly stop: () => boolean;
  readonly canStop: () => boolean;
}

type WorkerUpdate = Omit<
  ActivityWorker,
  'rootId' | 'descendants' | 'descendantAlerts' | 'parentId'
>;
interface Entry {
  delivery?: { revision: number; label: string; warning: boolean };
  seen?: WorkerAlert;
  readonly parent: Entry | undefined;
  readonly children: Entry[];
  row: ActivityWorker;
  owner: Owner | undefined;
  stopGeneration: number;
}

function adjust(counts: Counts, before: Counts, after: Counts): Counts {
  return Object.freeze({
    current: counts.current - before.current + after.current,
    running: counts.running - before.running + after.running,
    waiting: counts.waiting - before.waiting + after.waiting,
    finished: counts.finished - before.finished + after.finished,
    failed: counts.failed - before.failed + after.failed,
    idle: counts.idle - before.idle + after.idle,
  });
}

const empty = Object.freeze(countWorkers([]));

/** Keep every mutable model-facing array outside a published operator snapshot. */
function immutable(row: ActivityWorker): ActivityWorker {
  const copy = structuredClone(row);
  Object.freeze(copy.tokens);
  Object.freeze(copy.tools);
  Object.freeze(copy.wiredTools);
  Object.freeze(copy.descendants);
  Object.freeze(copy.turnModels);
  if (copy.grant) {
    Object.freeze(copy.grant.granted);
    for (const omission of copy.grant.omitted) Object.freeze(omission);
    Object.freeze(copy.grant.omitted);
    Object.freeze(copy.grant);
  }
  return Object.freeze(copy);
}

/** One per root host. Only the host wiring passes this registry to nested owners.
 * Each new id can attach to one existing parent, so no cycles or cross-root links.
 * The operator gets only the frozen read/confirmation interface, never the registry. */
export class WorkerProjection {
  readonly assignments = new WorkerAssignments();
  readonly #entries = new Map<string, Entry>();
  readonly #released = new Set<Entry>();
  readonly #order: Entry[] = [];
  #roots: Entry[] = [];
  readonly #alerts = new Map<string, WorkerAlert>();
  readonly #listeners = new Set<() => void>();
  readonly #history: import('./report-history.js').ReportHistory | undefined;
  constructor(history?: import('./report-history.js').ReportHistory) {
    this.#history = history;
  }
  readonly #forget = new WeakMap<ForgetPreview, Entry>();
  readonly #previews = new WeakMap<WorkerStopPreview, { entry: Entry; generation: number }>();
  #counts: Counts = empty;
  #attentionCount = 0;
  #revision = 0;
  #latestEndedAt: number | undefined;
  #firstPage: WorkerPage | undefined;
  #page: WorkerPage | undefined;
  #scheduled = false;

  readonly operator: WorkerActivity = Object.freeze({
    snapshot: (offset = 0) => this.#snapshot(offset),
    openRoots: () => this.#openRoots(),
    alert: (id: string) => this.#alerts.get(id),
    acknowledge: (alert: WorkerAlert) => {
      const entry = this.#entries.get(alert.id);
      if (!entry || this.#alerts.get(alert.id) !== alert) return false;
      entry.seen = alert;
      this.#setAlert(entry, undefined, entry.row);
      this.#invalidate();
      return true;
    },
    branch: (parentId: string | undefined, offset = 0) =>
      this.#snapshot(
        offset,
        parentId === undefined ? this.#roots : (this.#entries.get(parentId)?.children ?? []),
      ),
    worker: (id: string) => this.#entries.get(id)?.row,
    delivery: (id: string, revision: number) => {
      const entry = this.#entries.get(id);
      return entry?.row.revision === revision && entry.delivery?.revision === revision
        ? entry.delivery.label
        : undefined;
    },
    time: (id: string) => this.#entries.get(id)?.owner?.time?.(),
    launchEffort: (id: string) => this.#entries.get(id)?.owner?.launchEffort?.(),
    attempts: (id: string) => this.#entries.get(id)?.owner?.attempts?.() ?? [],
    history: (id: string) => (this.#entries.has(id) ? (this.#history?.summaries(id) ?? []) : []),
    recipient: (id: string) => this.#entries.get(id)?.owner?.recipient?.(),
    holdReview: (id: string, revision: number) => {
      const entry = this.#entries.get(id);
      if (entry?.row.revision !== revision || !entry.owner) return;
      return entry.owner.holdReview ? entry.owner.holdReview() : () => {};
    },
    previewForget: (id: string) => {
      const entry = this.#entries.get(id);
      const scope = entry?.owner?.forgetScope?.();
      if (!entry || !scope?.length) return;
      const preview = Object.freeze({
        id,
        scope: Object.freeze(scope.map((row) => Object.freeze(row))),
      });
      this.#forget.set(preview, entry);
      return preview;
    },
    confirmForget: (preview: ForgetPreview) => {
      if (this.#forget.get(preview) !== this.#entries.get(preview.id)) return false;
      if (!this.#forget.delete(preview)) return false;
      const owner = this.#entries.get(preview.id)?.owner;
      const current = owner?.forgetScope?.();
      if (
        !owner?.forget ||
        current?.length !== preview.scope.length ||
        !current.every(
          ({ id, revision }, i) =>
            id === preview.scope[i]?.id && revision === preview.scope[i]?.revision,
        )
      )
        return false;
      owner.forget();
      return true;
    },
    shareRefusal: (id: string) => this.#entries.get(id)?.owner?.shareRefusal?.(),
    continuationRefusal: (id: string) => this.#entries.get(id)?.owner?.continuationRefusal?.(),
    contextStatus: (id: string) => {
      const entry = this.#entries.get(id);
      return entry && !entry.owner ? 'released' : entry?.owner?.contextStatus?.();
    },
    inspect: (id: string) => this.assignments.get(id),
    result: (id: string) => this.#result(id),
    transcript: (id: string) =>
      this.#entries
        .get(id)
        ?.owner?.transcript()
        .map((entry) => ({
          ...entry,
          text: displayText(entry.text),
          ...(entry.toolId === undefined ? {} : { toolId: displayText(entry.toolId) }),
        })),
    previewStop: (id: string) => this.#preview(id),
    confirmStop: (preview: WorkerStopPreview) => this.#confirm(preview),
    subscribe: (listener: () => void) => {
      this.#listeners.add(listener);
      return () => {
        this.#listeners.delete(listener);
      };
    },
  });

  #openRoots() {
    let roots = this.#roots;
    // One rank per root on explicit open. Do not copy worker records,
    // descendant trees, or transcripts. Refresh reads just the visible page.
    const priority = (entry: Entry) => {
      const row = entry.row;
      return Number(
        this.#alerts.has(row.id) ||
          (row.descendantAlerts ?? 0) > 0 ||
          row.status === 'failed' ||
          row.question !== undefined ||
          row.descendants.waiting + row.descendants.failed > 0,
      );
    };
    let initial = roots
      .slice()
      .sort(
        (a, b) =>
          priority(b) - priority(a) ||
          a.row.startedAt - b.row.startedAt ||
          byCodeUnit(a.row.id, b.row.id),
      );
    return (offset: number) => {
      if (roots !== this.#roots) {
        // Eviction must not replace the inspector's priority order with
        // admission order, or leave an old id pointing at a new worker.
        const surviving = initial.filter((row) => this.#entries.get(row.row.id) === row);
        const seen = new Set(surviving);
        roots = this.#roots;
        initial = [...surviving, ...roots.filter((row) => !seen.has(row))];
      }
      return this.#snapshot(offset, roots, initial);
    };
  }
  #snapshot(start: number, entries = this.#order, initial?: readonly Entry[]): WorkerPage {
    // Admission order and sibling membership are indexed once. A branch
    // lookup never walks the tree or evicts the dock's stable snapshot.
    const cache = entries === this.#order;
    const offset = Number.isSafeInteger(start) ? Math.max(0, Math.min(entries.length, start)) : 0;
    if (cache && offset === 0 && this.#firstPage) return this.#firstPage;
    if (cache && this.#page?.offset === offset) return this.#page;
    const workers = Object.freeze(
      entries
        .slice(offset, offset + ACTIVITY_PAGE_SIZE)
        .map((entry, index) => (initial?.[offset + index] ?? entry).row),
    );
    const page = Object.freeze({
      revision: this.#revision,
      workers,
      counts: this.#counts,
      unresolved: this.#alerts.size,
      attention: this.#attentionCount,
      offset,
      omitted: entries.length - workers.length,
      ...(this.#latestEndedAt === undefined ? {} : { latestEndedAt: this.#latestEndedAt }),
    });
    if (cache) {
      this.#page = page;
      if (offset === 0) this.#firstPage = page;
    }
    return page;
  }

  register(row: WorkerUpdate, parentId: string | undefined, owner: Owner): boolean {
    if (this.#entries.has(row.id)) return false;
    const parent = parentId === undefined ? undefined : this.#entries.get(parentId);
    if (
      parentId !== undefined &&
      (!parent?.owner || !parent.owner.canStop() || row.depth !== parent.row.depth + 1)
    )
      return false;
    const entry: Entry = {
      parent,
      children: [],
      owner,
      stopGeneration: 0,
      row: immutable({
        ...row,
        rootId: parent?.row.rootId ?? row.id,
        ...(parentId === undefined ? {} : { parentId }),
        descendants: empty,
      }),
    };
    this.#entries.set(row.id, entry);
    this.#order.push(entry);
    (parent?.children ?? this.#roots).push(entry);
    this.#publish(entry, undefined);
    return true;
  }

  // Update only this worker and the path to its root, even when a delivery
  // changes after settlement or the operator marks a hidden alert seen.
  #setAlert(entry: Entry, alert: WorkerAlert | undefined, previous: ActivityWorker | undefined) {
    const { id } = entry.row;
    const had = this.#alerts.has(id);
    const has = alert !== undefined;
    const waiting = (row: ActivityWorker | undefined) =>
      row?.question !== undefined && (row.status === 'running' || row.status === 'starting');
    this.#attentionCount += Number(has || waiting(entry.row)) - Number(had || waiting(previous));
    if (alert) this.#alerts.set(id, alert);
    else this.#alerts.delete(id);
    if (had === has) return;
    for (let ancestor = entry.parent; ancestor; ancestor = ancestor.parent) {
      ancestor.row = Object.freeze({
        ...ancestor.row,
        descendantAlerts: (ancestor.row.descendantAlerts ?? 0) + (has ? 1 : -1),
      });
    }
  }

  #attention(entry: Entry, previous: ActivityWorker | undefined) {
    const { id, revision, status, reducedGrant } = entry.row;
    const receipt = entry.delivery?.revision === revision ? entry.delivery : undefined;
    const reason = [
      ...(status === 'failed' ? ['worker failed'] : []),
      ...(reducedGrant ? ['grant reduced'] : []),
      ...(receipt?.warning ? ['check delivery'] : []),
    ].join(' · ');
    let alert = this.#alerts.get(id);
    const prior = alert ?? entry.seen;
    if (prior?.revision !== revision || prior.reason !== reason) {
      delete entry.seen;
      alert = reason ? Object.freeze({ id, revision, reason }) : undefined;
    }
    this.#setAlert(entry, alert, previous);
  }
  recordDelivery(id: string, revision: number, label: string, warning = false): boolean {
    const entry = this.#entries.get(id);
    if (entry?.row.revision !== revision) return false;
    entry.delivery = { revision, label, warning };
    this.#attention(entry, entry.row);
    this.#invalidate();
    return true;
  }

  update(row: WorkerUpdate): void {
    const entry = this.#entries.get(row.id);
    if (!entry || entry.row.revision > row.revision) return;
    if (!entry.owner) {
      // Only the final settlement of an outstanding shutdown may reach a detached row.
      if (
        entry.row.endedAt !== undefined ||
        row.endedAt === undefined ||
        row.revision !== entry.row.revision
      )
        return;
      row = { ...row, resultAvailable: false };
    }
    const previous = entry.row;
    entry.row = immutable({
      ...row,
      rootId: previous.rootId,
      descendants: previous.descendants,
      ...(previous.descendantAlerts ? { descendantAlerts: previous.descendantAlerts } : {}),
      ...(previous.parentId === undefined ? {} : { parentId: previous.parentId }),
    });
    this.#publish(entry, previous);
    if (!entry.owner) this.#trimReleased();
  }

  #publish(entry: Entry, previous: ActivityWorker | undefined): void {
    const row = entry.row;
    this.#attention(entry, previous);
    const before = previous ? countWorkers([previous]) : empty;
    const after = countWorkers([row]);
    this.#counts = adjust(this.#counts, before, after);
    if (row.endedAt !== undefined)
      this.#latestEndedAt = Math.max(this.#latestEndedAt ?? 0, row.endedAt);
    const changed =
      previous?.revision !== row.revision ||
      row.status !== previous.status ||
      before.waiting !== after.waiting;
    if (changed) {
      entry.stopGeneration++;
      for (let ancestor = entry.parent; ancestor; ancestor = ancestor.parent) {
        ancestor.stopGeneration++;
        ancestor.row = Object.freeze({
          ...ancestor.row,
          descendants: adjust(ancestor.row.descendants, before, after),
        });
      }
    }
    this.#invalidate();
  }

  #invalidate(): void {
    this.#revision++;
    this.#firstPage = undefined;
    this.#page = undefined;
    if (!this.#listeners.size || this.#scheduled) return;
    this.#scheduled = true;
    // Never re-enter an incomplete host transition from the display.
    queueMicrotask(() => {
      this.#scheduled = false;
      for (const listener of this.#listeners) {
        try {
          listener();
        } catch {
          // A failed display must not break settlement or suppress other observers.
          this.#listeners.delete(listener);
        }
      }
    });
  }

  #result(id: string): DelegationResult {
    const entry = this.#entries.get(id);
    if (!entry) return { status: 'refused', reason: 'Worker unavailable.' };
    const read = entry.owner?.result();
    if (read?.status === 'ok' && read.result !== undefined)
      return {
        status: 'ok',
        worker: entry.row,
        result: displayText(read.result),
        ...(read.truncated ? { truncated: true } : {}),
      };
    return { status: 'ok', worker: entry.row };
  }

  #preview(id: string): WorkerStopPreview | undefined {
    const entry = this.#entries.get(id);
    if (!entry?.owner?.canStop()) return undefined;
    const { revision, descendants } = entry.row;
    const preview = Object.freeze({
      id,
      revision,
      activeDescendants: descendants.running + descendants.waiting,
    });
    this.#previews.set(preview, { entry, generation: entry.stopGeneration });
    return preview;
  }

  #confirm(preview: WorkerStopPreview): 'requested' | 'changed' | 'finished' {
    const entry = this.#entries.get(preview.id);
    if (!entry?.owner?.canStop()) return 'finished';
    const issued = this.#previews.get(preview);
    if (
      issued?.entry !== entry ||
      issued.generation !== entry.stopGeneration ||
      entry.row.revision !== preview.revision
    )
      return 'changed';
    this.#previews.delete(preview);
    return entry.owner.stop() ? 'requested' : 'finished';
  }

  detach(id: string): void {
    this.assignments.remove(id);
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.owner = undefined;
    entry.row = Object.freeze({ ...entry.row, resultAvailable: false });
    this.#released.add(entry);
    this.#trimReleased();
    this.#invalidate();
  }

  #oldestReleased() {
    for (const entry of this.#released) {
      if (
        entry.children.length === 0 &&
        (entry.row.endedAt !== undefined ||
          ['failed', 'completed', 'stopped'].includes(entry.row.status))
      ) {
        return entry;
      }
    }
    return undefined;
  }
  #removeReleased(oldest: Entry) {
    const index = this.#order.indexOf(oldest);
    const siblings = oldest.parent?.children ?? this.#roots;
    const siblingIndex = siblings.indexOf(oldest);
    if (index < 0 || siblingIndex < 0) throw new Error('Worker activity order is inconsistent.');
    this.#released.delete(oldest);
    this.#entries.delete(oldest.row.id);
    this.#order.splice(index, 1);
    // Open inspectors use root list identity to invalidate their saved ranking.
    if (oldest.parent) siblings.splice(siblingIndex, 1);
    else this.#roots = this.#roots.filter((root) => root !== oldest);
    this.#setAlert(oldest, undefined, oldest.row);
    const before = countWorkers([oldest.row]);
    this.#counts = adjust(this.#counts, before, empty);
    for (let ancestor = oldest.parent; ancestor; ancestor = ancestor.parent) {
      ancestor.stopGeneration++;
      ancestor.row = Object.freeze({
        ...ancestor.row,
        descendants: adjust(ancestor.row.descendants, before, empty),
      });
    }
    if (this.#latestEndedAt === oldest.row.endedAt) {
      this.#latestEndedAt = undefined;
      for (const { row } of this.#order)
        if (row.endedAt !== undefined)
          this.#latestEndedAt = Math.max(this.#latestEndedAt ?? 0, row.endedAt);
    }
  }
  #trimReleased() {
    while (this.#released.size > RELEASED_ROWS) {
      const oldest = this.#oldestReleased();
      if (!oldest) return;
      this.#removeReleased(oldest);
    }
  }

  clear(): void {
    this.#entries.clear();
    this.#released.clear();
    this.#order.length = 0;
    this.#roots = [];
    this.#alerts.clear();
    this.#attentionCount = 0;
    this.#counts = empty;
    this.#latestEndedAt = undefined;
    this.#invalidate();
    this.#listeners.clear();
  }
}

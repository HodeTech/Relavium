import { USAGE_HOLD } from '../render/usage-summary.js';
import { HOSTED_RUN_EXIT_SETTLE_MS } from '../render/tui/tui-constants.js';
import { reviewRelease, type ReleaseContext, type ReleaseRun } from './release-run.js';
import type { ReleaseInput } from './release-input.js';

/** Explicit foreground capability. A project file cannot turn on a pilot
 * or supply a host method. Each capture belongs to this local operator. */
export interface ReleasePilot {
  readonly readerMs?: number;
  readonly readerCeilingMs?: number;
  readonly recovery?: (
    sessionId: string,
    project: string,
  ) => import('./review-recovery.js').RecoveryAccess;
  readonly enabled: ReleaseContext['enabled'];
  readonly capture: (sessionId: string, project: string) => ReleaseInput | undefined;
}
type Offer = NonNullable<ReturnType<typeof reviewRelease>>;
export type ReleaseView = Offer['view'] & { readonly plan: ReleaseInput['plan'] };

export class ReleaseHost {
  readonly #listeners = new Set<() => void>();
  #pending: { source: ReleaseInput; offer: Offer; view: ReleaseView } | undefined;
  #active: ReleaseRun | undefined;
  #joining: { run: ReleaseRun; done: Promise<boolean> } | undefined;
  #expired: string | undefined;
  #storageFailed = false;
  #lastCostUncertain = false;
  get lastCostUncertain() {
    return this.#lastCostUncertain;
  }
  get storageFailed() {
    return this.#active?.storageFailed ?? this.#storageFailed;
  }
  get expired() {
    return this.#expired;
  }
  #closed = false;
  #watch: ReturnType<typeof setInterval> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  // A quick group may finish between two ordinary progress frames.
  // Publish the launch on the next tick so it can make the next
  // terminal frame. Coalesce seven more updates at a shorter interval
  // before returning to the steady rate. No polling while quiet.
  #earlyFrames = 0;
  constructor(
    private readonly context: Omit<ReleaseContext, 'publish'>,
    private readonly capture: ReleasePilot['capture'],
  ) {
    const { host, storage } = context;
    if (!storage) return;
    const { db, access } = storage;
    const { sessionId, project, recipient } = access;
    const cwd = host.cwd;
    // A pilot may serve multiple chats in the same operator database.
    // Keep even an already open page bound to its original chat.
    if (!sessionId || host.parentUsage?.sessionId !== sessionId) return;
    const bound = () =>
      !this.#closed &&
      context.host === host &&
      host.cwd === cwd &&
      host.parentUsage?.sessionId === sessionId &&
      context.storage === storage &&
      storage.db === db &&
      storage.access === access &&
      access.sessionId === sessionId &&
      access.project === project &&
      access.recipient === recipient;
    const profile = Object.freeze({
      db,
      access: Object.freeze({
        sessionId,
        project,
        recipient,
        now: access.now.bind(access),
        policyRevision: access.policyRevision.bind(access),
        permits: access.permits.bind(access),
        current: () => bound() && access.current() && bound(),
      }),
    });
    this.#history = () => (bound() ? profile : undefined);
  }
  readonly #history?: () => ReleaseContext['storage'];
  get storage() {
    return this.#history?.();
  }
  get current() {
    return this.#active;
  }
  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #publish() {
    if (this.#timer || this.#closed) return;
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined;
        if (this.#earlyFrames) this.#earlyFrames--;
        for (const listener of [...this.#listeners]) {
          try {
            listener();
          } catch {
            this.#listeners.delete(listener);
            this.#active?.stop();
          }
        }
      },
      this.#earlyFrames === 8 ? 1 : this.#earlyFrames ? 24 : 80,
    );
    this.#timer.unref?.();
  }
  discard() {
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.source.release();
  }
  #refusal: string | undefined;
  get refusalNotice() {
    return this.usageNotice ?? this.#refusal;
  }
  get usageNotice() {
    return this.context.host.parentUsage?.usageStop?.stopped() ? USAGE_HOLD : undefined;
  }
  review(save = false) {
    this.#refusal = undefined;
    this.discard();
    const session = this.context.host.parentUsage?.sessionId;
    if (
      !session ||
      this.#active ||
      this.#closed ||
      this.context.host.parentUsage?.usageStop?.stopped()
    )
      return;
    let source: ReleaseInput | undefined;
    try {
      source = this.capture(session, this.context.host.cwd);
      if (!source) return;
      const { storage: configured, ...context } = this.context;
      const storage = save && this.storage;
      if (save && (!configured || !storage)) return;
      const offer = reviewRelease(
        {
          ...context,
          ...(save && storage ? { storage } : {}),
          publish: () => this.#publish(),
          refused: (reason) => {
            this.#refusal = {
              storage:
                'Cannot save this review. Check storage access and the 8 MiB limit. No readers started.',
              budget:
                'Insufficient review budget. Check /cost and worker limits. No readers started.',
              time: 'These readers cannot finish within the review window. Check the group size and reader time limit. No readers started.',
              route:
                'This provider connection or review size is unavailable. Check the model and connection. No readers started.',
            }[reason];
          },
        },
        source,
      );
      if (!offer?.current() || this.#closed || this.#active) return;
      const plan = source.plan;
      for (const section of plan.sections) {
        for (const row of [section.source, ...section.comparisons]) {
          row.originals.forEach((item) => Object.freeze(item));
          Object.freeze(row.originals);
          Object.freeze(row);
        }
        Object.freeze(section.comparisons);
        Object.freeze(section);
      }
      Object.freeze(plan.sections);
      const view = Object.freeze({ ...offer.view, plan: Object.freeze(plan) });
      this.#pending = { source, offer, view };
      return view;
    } catch {
      return;
    } finally {
      if (source && this.#pending?.source !== source) source.release();
    }
  }
  currentView(view: ReleaseView) {
    try {
      const p = this.#pending;
      return !!p && !this.#closed && p.view === view && p.offer.current();
    } catch {
      return false;
    }
  }
  confirm(view: ReleaseView, consent?: ReleaseView['storage']) {
    const pending = this.#pending;
    if (!pending || this.#active || !this.currentView(view)) return;
    this.#pending = undefined;
    try {
      this.#active = pending.offer.confirm(pending.offer.view, consent);
      const active = this.#active;
      if (active) {
        // Replace any queued dismissal frame with the new job's first update.
        clearTimeout(this.#timer);
        this.#timer = undefined;
        this.#earlyFrames = 8;
        this.#expired = undefined;
        this.#storageFailed = false;
        this.#lastCostUncertain = false;
        this.#watch = setInterval(() => {
          if (active !== this.#active) return;
          const status = active.inspect();
          if (status.remainingMs) return;
          const summary = status.expiredSummary;
          if (summary)
            this.#expired =
              '0 s left · unresolved sections ' +
              summary.unresolvedSections +
              ' · undecided ' +
              summary.undecided +
              ' · unchecked ' +
              summary.unchecked;
          void this.dismiss(active);
        }, 1000);
        this.#watch.unref?.();
      }
      this.#publish();
      return this.#active;
    } finally {
      if (!this.#active) pending.source.release();
    }
  }
  dismiss(active: ReleaseRun): Promise<boolean> {
    if (active !== this.#active) return Promise.resolve(false);
    if (this.#joining?.run === active) return this.#joining.done;
    // Publish can synchronously reenter dismissal. Install the join first
    // while still fencing new work in this turn.
    const done = Promise.resolve()
      .then(() => this.#dismiss(active))
      .finally(() => {
        if (this.#joining?.run === active) this.#joining = undefined;
      });
    this.#joining = { run: active, done };
    active.stop('withdrawn');
    return done;
  }
  async #dismiss(active: ReleaseRun) {
    clearInterval(this.#watch);
    // The last physical join can outlive the evidence. Refresh Activity
    // now while retaining ownership and refusing another launch.
    this.#publish();
    await active.close();
    if (this.#active !== active) return false;
    // Keep a content-free reminder after live authorization and the
    // storage writer are gone. Only a new confirmed review replaces it.
    this.#storageFailed = active.storageFailed;
    this.#lastCostUncertain = active.inspect().unknownExposure;
    this.#active = undefined;
    this.#publish();
    return true;
  }
  async close() {
    this.#closed = true;
    this.#listeners.clear();
    clearTimeout(this.#timer);
    this.discard();
    const active = this.#active;
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const closed = await Promise.race([
        this.dismiss(active).then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), HOSTED_RUN_EXIT_SETTLE_MS);
        }),
      ]);
      if (!closed) {
        const line = 'Release shutdown unconfirmed. Check /cost before starting again.';
        this.context.host.workOwner?.cleanupUncertain(new Error(line));
        return { kind: 'abandoned' as const, runId: active.operation, line };
      }
      return;
    } finally {
      clearTimeout(timer);
    }
  }
}

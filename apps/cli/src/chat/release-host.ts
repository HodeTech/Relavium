import { reviewRelease, type ReleaseContext, type ReleaseRun } from './release-run.js';
import type { ReleaseInput } from './release-input.js';

/** Explicit foreground capability. A project file cannot turn on a pilot
 * or supply a host method. Each capture belongs to this local operator. */
export interface ReleasePilot {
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
  #closed = false;
  #watch: ReturnType<typeof setInterval> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly context: Omit<ReleaseContext, 'publish'>,
    private readonly capture: ReleasePilot['capture'],
  ) {}
  get storage() {
    return this.context.storage;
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
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      for (const listener of [...this.#listeners]) {
        try {
          listener();
        } catch {
          this.#listeners.delete(listener);
          this.#active?.stop();
        }
      }
    }, 80);
    this.#timer.unref?.();
  }
  discard() {
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.source.release();
  }
  review() {
    this.discard();
    const session = this.context.host.parentUsage?.sessionId;
    if (!session || this.#active || this.#closed) return;
    let source: ReleaseInput | undefined;
    try {
      source = this.capture(session, this.context.host.cwd);
      if (!source) return;
      const offer = reviewRelease({ ...this.context, publish: () => this.#publish() }, source);
      if (!offer || !offer.current() || this.#closed || this.#active) return;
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
        this.#watch = setInterval(() => {
          if (active === this.#active && !active.inspect().remainingMs) void this.dismiss(active);
        }, 1000);
        this.#watch.unref?.();
      }
      this.#publish();
      return this.#active;
    } finally {
      if (!this.#active) pending.source.release();
    }
  }
  async dismiss(active: ReleaseRun) {
    if (active !== this.#active) return false;
    clearInterval(this.#watch);
    await active.close();
    if (this.#active !== active) return false;
    this.#active = undefined;
    this.#publish();
    return true;
  }
  async close() {
    this.#closed = true;
    this.#listeners.clear();
    clearTimeout(this.#timer);
    this.discard();
    if (this.#active) await this.dismiss(this.#active);
  }
}

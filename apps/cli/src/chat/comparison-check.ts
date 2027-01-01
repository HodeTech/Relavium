import { randomUUID } from 'node:crypto';
import {
  comparisonInstruction,
  type RootComparisonCheck,
  type RootComparisonResult,
} from '@relavium/core';
import type { ComparisonPort } from './comparison-run.js';

export interface RootCheckPort {
  readonly ceiling: number;
  readonly inputBound: number;
  readonly output: number;
  readonly effort?: RootComparisonCheck['reasoningEffort'];
  readonly execute: (input: RootComparisonCheck) => Promise<RootComparisonResult>;
  readonly enabled: () => boolean;
  readonly retain: (work: () => Promise<void>) => Promise<void>;
}
export interface Selection {
  readonly exceptions: readonly string[];
  readonly user: string;
  readonly answer: string;
  readonly required: number;
  readonly supported: number;
}
export interface CheckPreview {
  readonly exceptions: readonly string[];
  readonly id: string;
  readonly user: string;
  readonly instruction: string;
  readonly provider: string;
  readonly model: string;
  readonly effort: string;
  readonly deadline: number;
  readonly timeout: number;
  readonly inputBound: number;
  readonly output: number;
  readonly ceiling: number;
  readonly required: number;
  readonly supported: number;
}
type Result = {
  readonly state: 'refused' | 'unconfirmed' | 'agrees' | 'unverified';
  readonly cost?: number;
};
type CheckState =
  | Result
  | { readonly state: 'available' | 'settling' }
  | { readonly state: 'waiting'; readonly held: boolean; readonly until: number };
const timeout = 30000;

/** Authorize a complete packet. Never consume individual local receipts. */
export class ComparisonCheck {
  #until = 0;
  #canRelease: (() => boolean) | undefined;
  #pending: CheckPreview | undefined;
  #control: AbortController | undefined;
  #result: Result | undefined;
  #charge: { cost?: number; unconfirmed: boolean } | undefined;
  #claim: CheckPreview | undefined;
  #closed = false;
  #pause: { wait: Promise<void>; release: () => void } | undefined;
  #done: Promise<void> = Promise.resolve();
  constructor(
    private readonly host: ComparisonPort,
    private readonly root: RootCheckPort,
    private readonly select: (id: string) => Selection | undefined,
    private readonly publish: () => void,
  ) {}
  get done() {
    return this.#done;
  }
  get busy() {
    return !!this.#control;
  }
  /** No packet, member, verdict or permission survives withdrawal. */
  usage() {
    return { busy: this.busy, ...this.#charge };
  }
  inspect(): CheckState | undefined {
    if (!this.authorized()) return;
    if (this.#control)
      return this.#control.signal.aborted
        ? { state: 'settling' }
        : { state: 'waiting', held: !!this.#pause, until: this.#until };
    const claim = this.#claim;
    if (claim && this.select(claim.id)?.user !== claim.user) {
      this.close();
      return;
    }
    return this.#result ? { ...this.#result } : { state: 'available' };
  }
  authorized() {
    if (this.#closed) return false;
    try {
      if (this.root.enabled()) return true;
    } catch {
      // A failed ownership check cannot preserve a shareable selection.
    }
    this.close();
    return false;
  }
  #fits(now = this.host.now()) {
    return Number.isSafeInteger(now) && now + timeout < this.host.deadline;
  }
  preview(): CheckPreview | string {
    this.discard();
    if (this.host.usageStopped?.())
      return 'Usage unconfirmed. Inspect the readings locally and check /cost. Do not retry.';
    if (this.#closed || this.busy || this.#claim || !this.authorized())
      return 'This model check is unavailable.';
    if (!this.#fits()) return 'Less than 30 seconds remain. Inspect the readings locally.';
    const id = randomUUID();
    const packet = this.select(id);
    if (!packet) return 'Complete the readings and verify at least one observation first.';
    const { ceiling, inputBound, output, effort } = this.root;
    const { model, provider } = this.host.quote;
    const instruction = comparisonInstruction();
    if (
      !Number.isSafeInteger(ceiling) ||
      ceiling <= 0 ||
      Buffer.byteLength(instruction) + Buffer.byteLength(packet.user) + 512 > inputBound ||
      Buffer.byteLength(packet.answer) + 1 > output
    )
      return 'The complete check exceeds this model’s limits. Inspect the readings locally.';
    this.#pending = Object.freeze({
      id,
      user: packet.user,
      exceptions: Object.freeze([...packet.exceptions]),
      instruction,
      model,
      provider,
      effort: effort ?? 'default',
      deadline: this.host.deadline,
      timeout,
      inputBound,
      output,
      ceiling,
      required: packet.required,
      supported: packet.supported,
    });
    return this.#pending;
  }
  discard() {
    this.#pending = undefined;
  }
  #release() {
    const pause = this.#pause;
    this.#pause = undefined;
    pause?.release();
  }
  hold(value: boolean) {
    const control = this.#control;
    if (
      !control ||
      control.signal.aborted ||
      !this.authorized() ||
      this.#control !== control ||
      control.signal.aborted ||
      value === !!this.#pause
    )
      return false;
    if (!(this.host.now() < this.#until) || (!value && this.#canRelease?.() === false)) {
      this.stop();
      return false;
    }
    if (value) {
      let release = () => {};
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      this.#pause = { wait, release };
    } else this.#release();
    this.publish();
    return true;
  }
  stop() {
    if (!this.#control || this.#control.signal.aborted) return;
    this.#control.abort();
    this.#release();
    this.publish();
  }
  close() {
    this.#closed = true;
    this.discard();
    this.#result = undefined;
    this.#claim = undefined;
    this.#control?.abort();
    this.#release();
  }
  confirm(view: CheckPreview) {
    if (this.host.usageStopped?.()) {
      this.discard();
      return false;
    }
    if (!view || view !== this.#pending || this.#closed || this.busy || this.#claim) return false;
    this.discard();
    const start = this.host.now();
    if (!this.#fits(start)) return false;
    this.#until = start + timeout;
    this.#claim = view;
    this.#result = undefined;
    const control = new AbortController();
    this.#control = control;
    const timer = setTimeout(() => this.stop(), timeout);
    timer.unref?.();
    // Install the drain before invoking any host callback.
    this.#done = Promise.resolve()
      .then(() => this.root.retain(() => this.#invoke(view, control)))
      .catch(() => {
        this.#settled({ state: 'unconfirmed' });
      })
      .finally(() => {
        clearTimeout(timer);
        this.#release();
        this.#control = undefined;
        this.publish();
      });
    this.publish();
    return true;
  }
  #settled(result: Result) {
    this.#charge =
      result.state === 'refused'
        ? undefined
        : {
            unconfirmed: result.state === 'unconfirmed',
            ...(result.cost === undefined ? {} : { cost: result.cost }),
          };
    if (this.#closed) return;
    if (result.state === 'refused') this.#claim = undefined;
    this.#result = result;
  }
  async #invoke(view: CheckPreview, control: AbortController) {
    const { root, host } = this;
    const { window, now, deadline } = host;
    const { id, user, ceiling, provider, model, inputBound } = view;
    const live = () => {
      if (this.#closed || control.signal.aborted || !this.authorized()) return;
      const fresh = this.select(id);
      return fresh && fresh.user === user && !control.signal.aborted ? fresh : undefined;
    };
    const refuse = () => this.#settled({ state: 'refused' });
    const until = this.#until;
    const canSpend = () => !host.usageStopped?.();
    if (!live() || !canSpend() || !(now() < until)) return refuse();
    const acquired = window.acquire({
      comparison: true,
      now: now(),
      deadline,
      current: true,
      held: false,
      priced: true,
    });
    if (acquired.state !== 'ready') return refuse();
    const { permit } = acquired;
    let outcome: 'success' | 'uncertain' | 'cancelled' = 'cancelled';
    let funds: ReturnType<ComparisonPort['reserve']>;
    try {
      if (!canSpend()) return refuse();
      funds = host.reserve({ provider, model, perAttempt: ceiling, attempts: 0, close: ceiling });
      const reservation = funds?.close?.reservation;
      if (!funds || !reservation) return refuse();
      const active = funds;
      const current = () => !!live() && active.current() && window.current(permit) && now() < until;
      this.#canRelease = current;
      // An approval can be paused before the session is even entered.
      // Once inside, every physical handoff consults the same hold.
      while (this.#pause) await this.#pause.wait;
      if (!current() || !canSpend()) return refuse();
      outcome = 'uncertain';
      const result = await root.execute({
        user,
        dispatchHold: () => this.#pause?.wait,
        model,
        maxOutputTokens: view.output,
        signal: control.signal,
        ceiling,
        inputBound,
        reservation,
        ...(root.effort ? { reasoningEffort: root.effort } : {}),
        canSpend,
        current,
        pressure: () => window.throttle(now()),
      });
      if (result.kind === 'refused') {
        outcome = 'cancelled';
        return refuse();
      }
      const receipt = live();
      const cost = result.cost;
      if (
        result.kind === 'unconfirmed' ||
        !receipt ||
        now() >= until ||
        !Number.isSafeInteger(cost) ||
        cost === undefined ||
        cost < 0 ||
        cost > ceiling
      ) {
        this.#settled({
          state: 'unconfirmed',
          ...(cost !== undefined && Number.isSafeInteger(cost) && cost >= 0 ? { cost } : {}),
        });
        return;
      }
      const agrees = result.reply === receipt.answer || result.reply === receipt.answer + '\n';
      outcome = 'success';
      this.#settled({ state: agrees ? 'agrees' : 'unverified', cost });
    } finally {
      this.#canRelease = undefined;
      funds?.release();
      window.release(permit, outcome);
    }
  }
}

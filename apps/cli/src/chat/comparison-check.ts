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
type CheckState = Result | { readonly state: 'available' | 'waiting' | 'settling' };
const timeout = 30000;

/** Authorize a complete packet. Never consume individual local receipts. */
export class ComparisonCheck {
  #pending: CheckPreview | undefined;
  #control: AbortController | undefined;
  #result: Result | undefined;
  #charge: { cost?: number; unconfirmed: boolean } | undefined;
  #claim: CheckPreview | undefined;
  #closed = false;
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
    if (this.#control) return { state: this.#control.signal.aborted ? 'settling' : 'waiting' };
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
  #fits() {
    return this.host.now() + timeout < this.host.deadline;
  }
  preview(): CheckPreview | string {
    this.discard();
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
  stop() {
    if (!this.#control || this.#control.signal.aborted) return;
    this.#control.abort();
    this.publish();
  }
  close() {
    this.#closed = true;
    this.discard();
    this.#result = undefined;
    this.#claim = undefined;
    this.#control?.abort();
  }
  confirm(view: CheckPreview) {
    if (!view || view !== this.#pending || this.#closed || this.busy || this.#claim) return false;
    this.discard();
    this.#claim = view;
    this.#result = undefined;
    const control = new AbortController();
    this.#control = control;
    // Install the drain before invoking any host callback.
    this.#done = Promise.resolve()
      .then(() => this.root.retain(() => this.#invoke(view, control)))
      .catch(() => {
        this.#settled({ state: 'unconfirmed' });
      })
      .finally(() => {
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
    if (!live() || !this.#fits()) return refuse();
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      funds = host.reserve({ provider, model, perAttempt: ceiling, attempts: 0, close: ceiling });
      const reservation = funds?.close?.reservation;
      if (!reservation || !live() || !this.#fits()) return refuse();
      const until = now() + timeout;
      timer = setTimeout(() => this.stop(), timeout);
      timer.unref?.();
      outcome = 'uncertain';
      const result = await root.execute({
        user,
        model,
        maxOutputTokens: view.output,
        signal: control.signal,
        ceiling,
        inputBound,
        reservation,
        ...(root.effort ? { reasoningEffort: root.effort } : {}),
        current: () => !!live() && now() < until && window.current(permit),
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
      clearTimeout(timer);
      funds?.release();
      window.release(permit, outcome);
    }
  }
}

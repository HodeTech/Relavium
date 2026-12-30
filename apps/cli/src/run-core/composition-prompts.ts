import { formatUsdExact } from '../render/notation.js';
import type { ChildProgress } from './composition-run.js';
import type { GateDecision, HumanGatePausedEvent } from '@relavium/shared';
import type { GatePrompter } from '../gate/prompter.js';
import { budgetPromptContext } from '../gate/budget.js';
import { CliError } from '../process/errors.js';

export interface TreeReview {
  readonly action?: string;
  readonly message: string;
  readonly details: readonly string[];
}

export interface CompositionInteraction {
  readonly choose?: (
    choices: readonly { label: string; value: string }[],
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly review: (card: TreeReview, signal: AbortSignal) => Promise<boolean>;
  readonly prompter: GatePrompter;
}
interface Ticket {
  readonly event: HumanGatePausedEvent;
  readonly signal: AbortSignal;
  readonly answer: (result: GateDecision | 'park' | undefined) => void;
}

/** A child never reads the terminal directly. The same drive loop that
 * suspends and restores the root renderer owns the queue for every leg. */
export class CompositionPrompts {
  readonly #waiting = new Set<Ticket>();
  // A display-only stream. Nothing here mutates the parent's event
  // sequence, accounting, gate identity or durable run outcome.
  readonly #children = new Map<string, ChildProgress>();
  #show: ((rows: readonly string[]) => void) | undefined;
  #rows: readonly string[] = ['Child usage is recorded under each child run.'];
  attach(show: ((rows: readonly string[]) => void) | undefined) {
    this.#show = show;
    show?.(this.#rows);
  }
  report = (item: ChildProgress) => {
    if (this.#closed) return;
    const previous = this.#children.get(item.runId);
    this.#children.set(item.runId, { ...previous, ...item });
    let done = 0,
      waiting = 0,
      stopped = 0,
      paid = 0,
      warnings = 0;
    for (const child of this.#children.values()) {
      if (child.status === 'completed') done++;
      if (child.status === 'waiting') waiting++;
      if (child.status === 'failed' || child.status === 'cancelled') stopped++;
      if (child.warning) warnings++;
      paid += child.paid ?? 0;
    }
    const active = this.#children.size - done - waiting - stopped;
    const total = Number.isSafeInteger(paid) ? formatUsdExact(paid) : 'see history';
    const id = /^[a-f0-9-]+$/u.test(item.runId) ? item.runId.slice(0, 8) : 'child';
    this.#rows = [
      'Children here · ' +
        String(done) +
        ' done · ' +
        String(active) +
        ' active · ' +
        String(waiting) +
        ' waiting · ' +
        String(stopped) +
        ' stopped',
      id +
        ' ' +
        item.status +
        ' · child charges recorded ' +
        total +
        (warnings ? ' · budget warnings ' + String(warnings) : ''),
    ];
    this.#show?.(this.#rows);
  };
  #wake: (() => void) | undefined;
  #closed = false;
  #parked = false;
  readonly prompter: GatePrompter;
  constructor(prompter: GatePrompter) {
    this.prompter = prompter;
  }
  listen(wake: () => void) {
    this.#wake = wake;
  }
  ask = (
    event: HumanGatePausedEvent,
    signal: AbortSignal,
  ): Promise<GateDecision | 'park' | undefined> => {
    if (this.#closed || signal.aborted) return Promise.resolve(undefined);
    if (this.#parked) return Promise.resolve('park');
    return new Promise((resolve) => {
      const finish = (answer: GateDecision | 'park' | undefined) => {
        if (!this.#waiting.delete(ticket)) return;
        signal.removeEventListener('abort', retire);
        resolve(answer);
        this.#wake?.();
      };
      const retire = () => finish(undefined);
      const ticket: Ticket = { event, signal, answer: finish };
      signal.addEventListener('abort', retire, { once: true });
      this.#waiting.add(ticket);
      this.#wake?.();
    });
  };
  next() {
    const ticket = this.#waiting.values().next().value;
    if (!ticket) return;
    const { event, signal } = ticket;
    return {
      event,
      signal,
      budget: event.allowanceQuote
        ? budgetPromptContext({ kind: 'frozen', quote: event.allowanceQuote })
        : undefined,
      resume: async (runId: string, gateId: string, decision: GateDecision) => {
        if (event.runId !== runId || event.gateId !== gateId)
          throw new CliError('invalid_invocation', 'The child question changed. Review it again.');
        if (!signal.aborted) ticket.answer(decision);
        await Promise.resolve();
      },
    };
  }
  park() {
    this.#parked = true;
    for (const ticket of this.#waiting) ticket.answer('park');
  }
  close() {
    this.#closed = true;
    this.#show = undefined;
    this.#wake = undefined;
    for (const ticket of this.#waiting) ticket.answer(undefined);
  }
}

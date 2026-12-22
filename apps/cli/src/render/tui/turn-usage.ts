import type { SessionStreamHandleEvent } from '@relavium/core';
import type { KnownUsageQuantities, UsageInvocation } from '@relavium/shared';

export type TurnComponents = Pick<
  KnownUsageQuantities,
  'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'reasoningTokens'
>;
export type TurnEvent = SessionStreamHandleEvent & {
  readonly outsideTurn?: true;
  readonly incomplete?: TurnComponents;
};
const key = (id: UsageInvocation) => JSON.stringify([id.producerId, id.ordinal]);

/** Only the foreground invocations opened in this turn can qualify its
 * summary. In particular the root ledger can publish a worker's disposition
 * for the very same agent and model. A late refinement replaces its own
 * partial components until the turn closes. Static transcript rows never
 * change afterwards. */
export class TurnUsage {
  readonly #open = new Map<string, TurnComponents | undefined>();

  project(event: SessionStreamHandleEvent, foreground: boolean): TurnEvent {
    switch (event.type) {
      case 'session:turn_started':
      case 'session:cancelled':
        this.#open.clear();
        break;
      case 'cost:usage_pending':
        if (foreground && !event.titlePurpose) this.#open.set(key(event.invocation), undefined);
        break;
      case 'cost:usage_disposition': {
        const id = key(event.invocation);
        if (!this.#open.has(id)) break;
        if (event.disposition.kind !== 'incomplete') this.#open.delete(id);
        else if (event.disposition.evidence.kind === 'partial') {
          const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens } =
            event.disposition.evidence.known;
          this.#open.set(id, {
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens,
            reasoningTokens,
          });
        }
        break;
      }
      case 'cost:updated':
        if (event.titlePurpose) return { ...event, outsideTurn: true };
        if (event.delegated || !event.invocation || this.#open.delete(key(event.invocation)))
          return event;
        return { ...event, outsideTurn: true };
      case 'session:turn_completed':
        if (this.#open.size) return { ...event, incomplete: this.#finish() };
    }
    return event;
  }

  #finish(): TurnComponents {
    const known: TurnComponents = {};
    for (const row of this.#open.values()) {
      if (!row) continue;
      for (const field of [
        'inputTokens',
        'outputTokens',
        'cacheReadTokens',
        'cacheWriteTokens',
        'reasoningTokens',
      ] as const) {
        const value = row[field];
        if (value !== undefined) known[field] = (known[field] ?? 0) + value;
      }
    }
    this.#open.clear();
    return known;
  }
}

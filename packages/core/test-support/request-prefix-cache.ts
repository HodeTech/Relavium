import { createHash } from 'node:crypto';

import { estimateTextTokens, type LlmRequest } from '@relavium/llm';

export type MarkerPolicy = 'none' | 'stable' | 'full';

type PromptBlock = {
  readonly key: string;
  readonly tokens: number;
  readonly marked: boolean;
};

function block(value: unknown, marked = false): PromptBlock {
  const key = JSON.stringify(value);
  return { key, tokens: estimateTextTokens(key), marked };
}

function providerOrder(request: LlmRequest): PromptBlock[] {
  const blocks = (request.tools ?? []).map((tool) => block(['tool', tool]));
  if (request.system !== undefined && request.system !== '')
    blocks.push(block(['system', request.system]));
  for (const message of request.messages) {
    for (const part of message.content) {
      if (part.type === 'text') {
        if (part.text !== '')
          blocks.push(block([message.role, 'text', part.text], part.cacheBreakpoint === true));
      } else blocks.push(block([message.role, part]));
    }
  }
  return blocks;
}

export function measureProviderPrefix(previous: LlmRequest | undefined, request: LlmRequest) {
  const earlier = previous === undefined ? [] : providerOrder(previous);
  const next = providerOrder(request);
  let sharedTokens = 0;
  let index = 0;
  while (index < next.length && next[index]?.key === earlier[index]?.key) {
    sharedTokens += next[index]?.tokens ?? 0;
    index++;
  }
  let previousTurnBoundary = 0;
  let previousTokens = 0;
  for (const block of earlier) {
    previousTokens += block.tokens;
    if (block.marked) previousTurnBoundary = previousTokens;
  }
  return {
    sharedTokens,
    previousTokens,
    previousTurnBoundary,
    rewrittenTokens: next.reduce((sum, block) => sum + block.tokens, 0) - sharedTokens,
  };
}

/** An offline model of cache boundaries, lifetime and the 20-position lookup in the Messages API. */
export class RequestPrefixCacheSimulator {
  readonly #expiresAt = new Map<string, number>();
  readonly #minimum: number;
  readonly #now: () => number;

  constructor(minimum: number, now: () => number) {
    this.#minimum = minimum;
    this.#now = now;
  }

  observe(request: LlmRequest, policy: MarkerPolicy) {
    let hash = request.model;
    let total = 0;
    const positions = providerOrder(request).map((entry) => {
      total += entry.tokens;
      hash = createHash('sha256').update(hash).update(entry.key).digest('hex');
      return { ...entry, position: hash, cumulative: total };
    });
    if (policy === 'none' || request.cache?.enabled !== true) {
      return { read: 0, written: 0, input: total };
    }
    const now = this.#now();
    const explicit = positions.flatMap((position, index) => (position.marked ? [index] : []));
    const chosen =
      policy === 'stable' ? (explicit[0] === undefined ? [] : [explicit[0]]) : explicit.slice(0, 3);
    const boundaries = new Set([...chosen, positions.length - 1]);
    const eligible = [...boundaries].filter(
      (index) => (positions[index]?.cumulative ?? 0) >= this.#minimum,
    );
    let read = 0;
    const ttl = request.cache.ttl === '1h' ? 3_600_000 : 300_000;
    for (const index of eligible) {
      for (let candidate = index; candidate > index - 20 && candidate >= 0; candidate--) {
        const prefix = positions[candidate];
        if (prefix !== undefined && (this.#expiresAt.get(prefix.position) ?? -1) > now) {
          read = Math.max(read, prefix.cumulative);
          this.#expiresAt.set(prefix.position, now + ttl);
          break;
        }
      }
    }
    let throughWrite = read;
    for (const index of eligible) {
      const prefix = positions[index];
      if (prefix !== undefined && prefix.cumulative >= read) {
        this.#expiresAt.set(prefix.position, now + ttl);
        throughWrite = Math.max(throughWrite, prefix.cumulative);
      }
    }
    return { read, written: throughWrite - read, input: total - throughWrite };
  }
}

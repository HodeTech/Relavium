import type { ContentPart } from '@relavium/shared';
import { LlmProviderError, makeLlmError } from './llm-error.js';
import type { LlmProvider, LlmRequest } from './types.js';

/** The adapter alone owns the bytes. An epoch belongs to one exact adapter and binding. */
export class InteractionEpoch {
  #closed = false;
  #pinned = false;
  #layout: (number | 'tool_call' | 'reasoning')[] | undefined;

  /** Some protocols interleave text, reasoning and calls. Keep only the order and lengths. */
  recordLayout(content: readonly ContentPart[]): void {
    this.#layout = content.map((part) => {
      if (part.type === 'text') return part.text.length;
      if (part.type === 'tool_call' || part.type === 'reasoning') return part.type;
      throw new Error('Unexpected assistant content in the response.');
    });
  }

  consumeLayout(parts: ContentPart[]): ContentPart[] {
    const layout = this.#layout;
    this.#layout = undefined;
    if (layout === undefined) return parts;
    const calls = parts.filter((part) => part.type === 'tool_call');
    const reasoning = parts.filter((part) => part.type === 'reasoning');
    const text = parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('');
    let call = 0;
    let thought = 0;
    let offset = 0;
    const result: ContentPart[] = [];
    for (const slot of layout) {
      if (typeof slot === 'number') {
        result.push({ type: 'text', text: text.slice(offset, offset + slot) });
        offset += slot;
      } else {
        const part = slot === 'reasoning' ? reasoning[thought++] : calls[call++];
        if (part === undefined) throw new Error('The response item order is incomplete.');
        result.push(part);
      }
    }
    if (offset !== text.length || call !== calls.length || thought !== reasoning.length)
      throw new Error('The response item order disagrees with the stream.');
    return result;
  }
  readonly #release = new Set<() => void>();

  get active() {
    return !this.#closed;
  }

  get pinned() {
    return this.#pinned;
  }

  pin(): void {
    this.#pinned = true;
  }

  retain(release: () => void): void {
    if (this.#closed) release();
    else this.#release.add(release);
  }

  close(): void {
    this.#closed = true;
    for (const release of this.#release) release();
    this.#release.clear();
  }
}

const requests = new WeakMap<LlmRequest, InteractionEpoch>();

export function requestInteraction(request: LlmRequest): InteractionEpoch | undefined {
  return requests.get(request);
}

interface Issuer {
  readonly provider: LlmProvider;
  readonly binding: string | undefined;
  readonly model: string;
  readonly epoch: InteractionEpoch;
}

const issuers = new WeakMap<ModelInteraction, Issuer>();

function matchesIssuer(issuer: Issuer, provider: LlmProvider, model: string): boolean {
  return (
    issuer.provider === provider &&
    issuer.model === model &&
    issuer.binding === provider.attemptBinding
  );
}

/** Inspect a candidate without making a hop. Rotation of the issuer itself is terminal. */
export function allowsInteractionEntry(
  interaction: ModelInteraction,
  provider: LlmProvider,
  model: string,
): boolean {
  const issuer = issuers.get(interaction);
  if (!issuer?.epoch.pinned) return true;
  if (matchesIssuer(issuer, provider, model)) return issuer.epoch.active;
  if (issuer.provider === provider && issuer.binding !== provider.attemptBinding)
    interaction.close();
  return false;
}

/**
 * One tool loop. Attempts can have unrelated deadlines. A recipient change retires
 * all old handles even when the next attempt subsequently fails before transport.
 */
export class ModelInteraction {
  #closed = false;

  enter(request: LlmRequest, provider: LlmProvider): void {
    let current = issuers.get(this);
    if (current !== undefined && !matchesIssuer(current, provider, request.model)) {
      if (current.epoch.pinned) this.#closed = true;
      current.epoch.close();
      issuers.delete(this);
      current = undefined;
    }
    if (this.#closed)
      throw new LlmProviderError(
        makeLlmError({
          provider: provider.id,
          kind: 'bad_request',
          message:
            'This tool interaction cannot continue on the selected destination. Start a new turn.',
        }),
      );
    if (current === undefined) {
      current = {
        provider,
        binding: provider.attemptBinding,
        model: request.model,
        epoch: new InteractionEpoch(),
      };
      issuers.set(this, current);
    }
    requests.set(request, current.epoch);
  }

  orderedParts(parts: ContentPart[]): ContentPart[] {
    return issuers.get(this)?.epoch.consumeLayout(parts) ?? parts;
  }

  close(): void {
    this.#closed = true;
    issuers.get(this)?.epoch.close();
    issuers.delete(this);
  }
}

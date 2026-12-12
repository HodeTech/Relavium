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

/**
 * One tool loop. Attempts can have unrelated deadlines. A recipient change retires
 * all old handles even when the next attempt subsequently fails before transport.
 */
export class ModelInteraction {
  #closed = false;
  #current:
    | {
        provider: LlmProvider;
        binding: string | undefined;
        model: string;
        epoch: InteractionEpoch;
      }
    | undefined;

  enter(request: LlmRequest, provider: LlmProvider): void {
    const previous = this.#current;
    if (
      previous !== undefined &&
      (previous.provider !== provider ||
        previous.model !== request.model ||
        previous.binding !== provider.attemptBinding)
    ) {
      if (previous.epoch.pinned) this.#closed = true;
      previous.epoch.close();
      this.#current = undefined;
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
    this.#current ??= {
      provider,
      binding: provider.attemptBinding,
      model: request.model,
      epoch: new InteractionEpoch(),
    };
    requests.set(request, this.#current.epoch);
  }

  orderedParts(parts: ContentPart[]): ContentPart[] {
    return this.#current?.epoch.consumeLayout(parts) ?? parts;
  }

  close(): void {
    this.#closed = true;
    this.#current?.epoch.close();
    this.#current = undefined;
  }
}

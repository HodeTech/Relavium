import {
  defaultProviders,
  type LlmProvider,
  type LlmRequest,
  type ProviderId,
  type StreamChunk,
} from '@relavium/llm';
import type { SessionHandle, SessionStreamHandleEvent } from '@relavium/core';

import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import type { ProviderResolver } from '../engine/providers.js';

/**
 * Chat-surface test fixtures (2.M) — a scripted streaming {@link LlmProvider} + the turn-chunk builders the
 * `AgentSession` host tests and the chat e2e replay, mirroring the `@relavium/core` m5 harness's
 * `scriptedProvider`. NOT shipped: imported only by `*.test.ts`, so it stays out of the engine-inlined bundle.
 */

/** When preserving real host metadata and key policy, replace both adapter paths together. */
export function offlineResolution(
  resolveProvider: ProviderResolver['resolveProvider'],
): Pick<ProviderResolver, 'resolveProvider' | 'resolveModelEntry'> {
  return {
    resolveProvider,
    resolveModelEntry: ({ entry, selected }) =>
      resolveProvider(entry.provider, entry.model, selected),
  };
}

const FIXED_USAGE = { inputTokens: 10, outputTokens: 5 } as const;

/** A terminal stream chunk — `stop` ends a plain turn, `tool_use` hands control to the tool loop. */
export const stop = (reason: 'stop' | 'tool_use' = 'stop'): StreamChunk => ({
  type: 'stop',
  stopReason: reason,
  usage: { kind: 'complete', usage: FIXED_USAGE },
});

/** A one-shot text turn: stream `text` then stop. */
export const textTurn = (text: string): StreamChunk[] => [
  { type: 'text_delta', text },
  stop('stop'),
];

export const listingTurn = (id: string): StreamChunk[] => [
  { type: 'tool_call_start', id, name: 'list_directory' },
  { type: 'tool_call_delta', id, argsJsonDelta: '{"path":"."}' },
  { type: 'tool_call_end', id },
  stop('tool_use'),
];

/** A tool-calling turn: emit a `name` tool call (id `callId`) then a `tool_use` stop. */
export const toolUseTurn = (callId: string, name: string): StreamChunk[] => [
  { type: 'tool_call_start', id: callId, name },
  { type: 'tool_call_end', id: callId },
  stop('tool_use'),
];

async function* streamOf(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  await Promise.resolve();
  for (const chunk of chunks) yield chunk;
}

/**
 * A provider that replays a different chunk list per `stream()` call (call N → `scripts[N]`). An
 * unscripted call throws — an unintended extra LLM invocation is a test bug, not a silent empty turn.
 */
export function scriptedProvider(
  scripts: StreamChunk[][],
  id: ProviderId = 'anthropic',
  onRequest?: (request: LlmRequest) => void,
): LlmProvider {
  let call = 0;
  return {
    id,
    supports: CHAT_TEXT_CAPABILITY_FLAGS,
    generate: () => {
      throw new Error('scriptedProvider.generate is not used (the session path streams)');
    },
    stream: (request) => {
      onRequest?.(request);
      const chunks = scripts[call];
      call += 1;
      if (chunks === undefined) {
        throw new Error(
          `scriptedProvider: unexpected stream call #${call} (only ${scripts.length} scripted)`,
        );
      }
      return streamOf(chunks);
    },
  };
}

/** A {@link ProviderResolver} that returns the scripted provider for its id and a fixed dummy key. */
export function scriptedResolver(
  scripts: StreamChunk[][],
  id: ProviderId = 'anthropic',
  onRequest?: (request: LlmRequest) => void,
  options?: { readonly parallelToolCalls: boolean },
): ProviderResolver {
  const scripted = scriptedProvider(scripts, id, onRequest);
  const provider = options
    ? { ...scripted, supports: { ...scripted.supports, ...options } }
    : scripted;
  return {
    resolveProvider: (requested) => (requested === id ? provider : undefined),
    keyFor: () => 'test-key',
  };
}

/** Offline transport for installed-SDK wire checks through a real CLI entry. */
export function captureAnthropicTextTurns(
  replies: readonly (
    | string
    | { readonly id: string; readonly name: string; readonly args: object }
  )[],
): {
  readonly fetch: typeof globalThis.fetch;
  readonly resolver: () => ProviderResolver;
  readonly requests: readonly LlmRequest[];
  readonly bodies: readonly string[];
} {
  const requests: LlmRequest[] = [];
  const bodies: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.href !== 'https://api.anthropic.com/v1/messages' || typeof init?.body !== 'string')
      throw new Error('Expected an Anthropic Messages request');
    const reply = replies[bodies.length];
    if (reply === undefined) throw new Error('An unexpected request reached the fixture');
    bodies.push(init.body);
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_fixture',
          type: 'message',
          role: 'assistant',
          model: 'fixture',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: 10,
            output_tokens: 0,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        },
      },
      {
        type: 'content_block_start',
        index: 0,
        content_block:
          typeof reply === 'string'
            ? { type: 'text', text: '' }
            : { type: 'tool_use', id: reply.id, name: reply.name, input: {} },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta:
          typeof reply === 'string'
            ? { type: 'text_delta', text: reply }
            : { type: 'input_json_delta', partial_json: JSON.stringify(reply.args) },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: {
          stop_reason: typeof reply === 'string' ? 'end_turn' : 'tool_use',
          stop_sequence: null,
        },
        usage: { output_tokens: 5 },
      },
      { type: 'message_stop' },
    ];
    return Promise.resolve(
      new Response(
        events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
  };
  const resolver = (): ProviderResolver => {
    const adapter = defaultProviders().anthropic;
    const provider: LlmProvider = {
      ...adapter,
      stream: (request, key, options) => {
        requests.push(request);
        return adapter.stream(request, key, options);
      },
    };
    return {
      resolveProvider: (id) => (id === 'anthropic' ? provider : undefined),
      keyFor: () => 'test-key',
    };
  };
  return { fetch, resolver, requests, bodies };
}

/** A resolver with no wired provider — every turn fails fast as an `internal` host-wiring gap (counts toward the cap). */
export function unresolvedResolver(): ProviderResolver {
  return { resolveProvider: () => undefined, keyFor: () => 'test-key' };
}

/** Attach before production, as CLI consumers do; resolve on the live cancellation boundary. */
export function collectSubscribedSessionEvents(
  handle: SessionHandle,
): Promise<SessionStreamHandleEvent[]> {
  const collected: SessionStreamHandleEvent[] = [];
  return new Promise((resolve) => {
    const off = handle.subscribe((event) => {
      collected.push(event);
      if (event.type === 'session:cancelled') {
        off();
        resolve(collected);
      }
    });
  });
}

import { expect, it } from 'vitest';
import { createAnthropicAdapter } from '@relavium/llm/adapters';
import { unwiredEffectJournal } from '@relavium/shared';
import { markUntrusted } from '../tools/untrusted.js';
import { runAgentTurn, DEFAULT_AGENT_TURN_LIMITS, NETWORK_RESULT_WITHHELD } from './agent-turn.js';

const model = 'claude-sonnet-4-6';
/** The native streaming adapter and its final binding check run against an in-memory response. */
function modelStream() {
  const events = [
    {
      type: 'message_start',
      message: {
        id: 'fixture',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'a', name: 'http_request', input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify({ url: 'https://docs.example/', method: 'POST' }),
      },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'tool_use', stop_sequence: null },
      usage: { output_tokens: 5 },
    },
    { type: 'message_stop' },
  ];
  return new Response(
    events
      .map((event) => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

it.each(['before lookup', 'during final binding check', 'after dispatch'] as const)(
  'reports actual Web result delivery when a recipient changes %s',
  async (stage) => {
    let current = true;
    let sends = 0;
    let writes = 0;
    let checks = 0;
    let lookups = 0;
    const adapter = createAnthropicAdapter({
      fetch: () => {
        sends++;
        if (sends === 1) return Promise.resolve(modelStream());
        current = false;
        return Promise.resolve(
          new Response(
            JSON.stringify({ error: { type: 'authentication_error', message: 'fixture' } }),
            { status: 401, headers: { 'content-type': 'application/json' } },
          ),
        );
      },
    });
    const provider = {
      ...adapter,
      credentialCurrent: () => {
        checks++;
        if (checks === 2 && stage === 'during final binding check') current = false;
        return current;
      },
    };
    const turn = runAgentTurn({
      nodeId: 'network',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'offline' }] }],
      planEntries: [{ provider, model, maxAttempts: 1 }],
      chainCapabilities: {
        keyFor: () => {
          lookups++;
          return 'offline-synthetic-key';
        },
        sleep: () => Promise.resolve(),
      },
      signal: new AbortController().signal,
      emit: () => {},
      registry: {
        has: () => true,
        list: () => ['http_request'],
        dispatch: (call) => {
          expect(call.name).toBe('http_request');
          writes++;
          if (stage === 'before lookup') current = false;
          return Promise.resolve({
            output: 'ok',
            mediaAttachments: markUntrusted([]),
            toolResult: markUntrusted({ type: 'tool_result', toolCallId: call.id, result: 'ok' }),
            truncated: false,
            events: {
              call: { toolId: call.name, toolInput: {} },
              result: { toolId: call.name, success: true, outputSummary: 'OK' },
            },
          });
        },
      },
      dispatchContext: {
        nodeId: 'network',
        grantedToolIds: new Set(['http_request']),
        config: {},
        toolPolicy: {},
        fsScope: 'sandboxed',
        gateApproved: false,
        effects: unwiredEffectJournal(),
        effectSlot: 0,
      },
      limits: DEFAULT_AGENT_TURN_LIMITS,
      networkRecipientsCurrent: () => current,
    });
    await expect(turn).rejects.toMatchObject(
      stage === 'after dispatch'
        ? { code: 'provider_auth' }
        : { code: 'validation', message: NETWORK_RESULT_WITHHELD },
    );
    expect(writes).toBe(1);
    expect(lookups).toBe(stage === 'before lookup' ? 1 : 2);
    expect(checks).toBe(lookups);
    expect(sends).toBe(stage === 'after dispatch' ? 2 : 1);
  },
);

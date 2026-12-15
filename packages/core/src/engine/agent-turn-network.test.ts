import { expect, it } from 'vitest';
import { createAnthropicAdapter } from '@relavium/llm/adapters';
import { unwiredEffectJournal } from '@relavium/shared';
import { ToolDeniedByUserError } from '../tools/errors.js';
import { markUntrusted } from '../tools/untrusted.js';
import { runAgentTurn, DEFAULT_AGENT_TURN_LIMITS, NETWORK_RESULT_WITHHELD } from './agent-turn.js';

const model = 'claude-sonnet-4-6';
/** The native streaming adapter and its final binding check run against an in-memory response. */
function modelStream(name = 'http_request', id = 'a') {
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
      content_block: { type: 'tool_use', id, name, input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify(
          name === 'read_file'
            ? { path: 'fixture.txt' }
            : { url: 'https://docs.example/', method: 'POST' },
        ),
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

it.each([
  'after a network MCP call',
  'after a remote error and reused ID',
  'before lookup',
  'pre-key guard',
  'throwing guard',
  'during final binding check',
  'during final credential check without a metadata change',
  'after dispatch',
  'after denial and reused ID',
  'after denial and new ID',
  'after write and reused ID',
] as const)('reports actual Web result delivery when a recipient changes %s', async (stage) => {
  const remoteError = stage === 'after a remote error and reused ID';
  const web =
    stage === 'after a network MCP call' || remoteError ? 'mcp_team_lookup' : 'http_request';
  const declined = stage === 'after denial and reused ID' || stage === 'after denial and new ID';
  const readNext = declined || remoteError || stage === 'after write and reused ID';
  let current = true;
  let sends = 0;
  let writes = 0;
  let checks = 0;
  let guard = 0;
  let auth = 0;
  let lookups = 0;
  const adapter = createAnthropicAdapter({
    fetch: () => {
      sends++;
      if (sends === 1) return Promise.resolve(modelStream(web));
      if (sends === 2 && readNext)
        return Promise.resolve(
          modelStream('read_file', stage === 'after denial and new ID' ? 'b' : 'a'),
        );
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
      if (checks === 2 && stage === 'during final credential check without a metadata change')
        return false;
      return current;
    },
  };
  const turn = runAgentTurn({
    nodeId: 'network',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'offline' }] }],
    planEntries: [{ provider, model, maxAttempts: 1 }],
    chainCapabilities: {
      onAuthError: () => {
        auth++;
        return false;
      },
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
      list: () => [web, 'read_file'],
      dispatch: (call) => {
        if (call.name === 'read_file') current = false;
        else {
          expect(call.name).toBe(web);
          if (declined) throw new ToolDeniedByUserError(call.name, 'user_rejected', 'declined');
          writes++;
          if (stage === 'before lookup' || stage === 'after a network MCP call') current = false;
        }
        const failed = remoteError && call.name === web;
        return Promise.resolve({
          output: 'ok',
          mediaAttachments: markUntrusted([]),
          toolResult: markUntrusted({
            type: 'tool_result',
            toolCallId: call.id,
            result: 'ok',
            ...(failed ? { isError: true } : {}),
          }),
          truncated: false,
          events: {
            call: { toolId: call.name, toolInput: {} },
            result: {
              toolId: call.name,
              success: !failed,
              outputSummary: failed ? 'Remote error' : 'OK',
            },
          },
        });
      },
    },
    dispatchContext: {
      nodeId: 'network',
      grantedToolIds: new Set([web, 'read_file']),
      config: {},
      toolPolicy: {},
      fsScope: 'sandboxed',
      gateApproved: false,
      effects: unwiredEffectJournal(),
      effectSlot: 0,
    },
    limits: { ...DEFAULT_AGENT_TURN_LIMITS, recoverToolFailures: true },
    networkTool: (id) => id === 'mcp_team_lookup',
    networkRecipientsCurrent: () => {
      if (stage === 'throwing guard') throw new Error('private recipient details');
      return current && (stage !== 'pre-key guard' || ++guard < 2);
    },
  });
  await expect(turn).rejects.toMatchObject(
    declined
      ? {
          code: 'tool_denied',
          message:
            'Network request details withheld from the next model attempt because a destination changed. Review /models before continuing.',
        }
      : stage === 'after dispatch'
        ? { code: 'provider_auth' }
        : { code: 'validation', message: NETWORK_RESULT_WITHHELD },
  );
  expect(writes).toBe(declined ? 0 : 1);
  if (stage !== 'after dispatch') expect(auth).toBe(0);
  expect(lookups).toBe(
    ['before lookup', 'after a network MCP call', 'pre-key guard', 'throwing guard'].includes(stage)
      ? 1
      : 2,
  );
  expect(checks).toBe(lookups);
  expect(sends).toBe(stage === 'after dispatch' || readNext ? 2 : 1);
});

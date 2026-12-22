import { expect, it, vi } from 'vitest';

import { ModelInteraction, requestInteraction } from './interaction.js';
import { withChatDispatchObserver } from './adapters/invocation-work.js';
import { FallbackChain } from './fallback-chain.js';
import { createResponsesPilot } from './adapters/openai-responses.js';
import type { LlmRequest } from './types.js';

const model = 'gpt-5.4-mini';
const request: LlmRequest = {
  model,
  maxTokens: 128,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
  tools: [{ name: 'echo', description: 'echo', parameters: { type: 'object' } }],
};
const call = { type: 'function_call', id: 'fc', name: 'echo', arguments: '{}', call_id: 'call' };
const reply = {
  id: 'resp1',
  model,
  status: 'completed',
  usage: {
    input_tokens: 8,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 4,
    output_tokens_details: { reasoning_tokens: 1 },
    total_tokens: 12,
  },
  output: [{ type: 'reasoning', id: 'r1', summary: [], encrypted_content: 'private' }, call],
};

function fixture() {
  const exchange = vi.fn(() => Promise.resolve(Response.json(reply)));
  const make = () => {
    const adapter = createResponsesPilot({
      model,
      toolAccess: 'authored',
      routeKey: 'e'.repeat(64),
      bindingRevision: 'd'.repeat(64),
      current: () => true,
      exchange,
    });
    if (!adapter) throw new Error('Expected fixture');
    return adapter;
  };
  return { exchange, make };
}

it('releases an old issuer on a failed hop and does not resurrect it when returning', () => {
  const interaction = new ModelInteraction();
  const { make } = fixture();
  const a = make();
  interaction.enter(request, a);
  const original = requestInteraction(request);
  const release = vi.fn();
  original?.retain(release);
  interaction.enter({ ...request }, make());
  const back = { ...request };
  interaction.enter(back, a);
  expect(requestInteraction(back)).not.toBe(original);
  expect(original?.active).toBe(false);
  expect(release).toHaveBeenCalledTimes(1);
  interaction.close();
  expect(requestInteraction(back)?.active).toBe(false);
});

it('refuses a missing required item, replacement issuer and cancelled interaction before a second send', async () => {
  const { make, exchange } = fixture();
  const adapter = make();
  const first = { ...request };
  const interaction = new ModelInteraction();
  interaction.enter(first, adapter);
  const reply = await adapter.generate(first, '');
  const result: LlmRequest = {
    ...request,
    messages: [
      ...request.messages,
      { role: 'assistant', content: reply.content },
      { role: 'tool', content: [{ type: 'tool_result', toolCallId: 'call', result: 'done' }] },
    ],
  };
  const lost = { ...request };
  interaction.enter(lost, adapter);
  await expect(adapter.generate(lost, '')).rejects.toThrow();
  expect(() => interaction.enter(result, make())).toThrow();
  expect(() => interaction.enter(result, adapter)).toThrow();
  const next = new ModelInteraction();
  next.enter(result, adapter);
  await expect(adapter.generate(result, '')).rejects.toThrow();
  next.close();
  await expect(adapter.generate(result, '')).rejects.toThrow();
  expect(exchange).toHaveBeenCalledTimes(1);
});

it('skips lookalike destinations and retires a pinned issuer when its binding rotates', async () => {
  const { make, exchange } = fixture();
  const issuer = { ...make(), attemptBinding: 'original' };
  const interaction = new ModelInteraction();
  const first = { ...request };
  interaction.enter(first, issuer);
  await issuer.generate(first, '');
  const epoch = requestInteraction(first);
  expect(epoch?.pinned).toBe(true);
  const keyFor = vi.fn(() => '');
  const options = { interaction, keyFor, sleep: () => Promise.resolve() };
  const replacements = new FallbackChain(
    [
      { provider: { ...issuer }, model, maxAttempts: 1 },
      { provider: issuer, model: 'another-model', maxAttempts: 1 },
    ],
    options,
  );
  await expect(replacements.generate(request)).rejects.toMatchObject({
    llmError: { kind: 'bad_request' },
  });
  expect(epoch?.active).toBe(true);
  issuer.attemptBinding = 'rotated';
  const rotated = new FallbackChain([{ provider: issuer, model, maxAttempts: 1 }], options);
  await expect(rotated.generate(request)).rejects.toMatchObject({
    llmError: { kind: 'bad_request' },
  });
  expect(epoch?.active).toBe(false);
  issuer.attemptBinding = 'original';
  expect(() => interaction.enter(request, issuer)).toThrow();
  expect(keyFor).not.toHaveBeenCalled();
  expect(exchange).toHaveBeenCalledTimes(1);
});

it.each(['resume', 'withdraw', 'cancel', 'cancel-on-release'])(
  'checks the Responses pilot hold before consuming admission on %s',
  async (action) => {
    const signal = new AbortController();
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const exchange = vi.fn(() => Promise.resolve(Response.json(reply)));
    const current = vi.fn(() => action !== 'withdraw');
    const adapter = createResponsesPilot({
      model,
      toolAccess: 'authored',
      routeKey: 'e'.repeat(64),
      bindingRevision: 'd'.repeat(64),
      current,
      exchange,
    });
    if (!adapter) throw new Error('Expected fixture');
    const req = { ...request, signal: signal.signal };
    const interaction = new ModelInteraction();
    interaction.enter(req, adapter);
    const dispatched = vi.fn();
    const hold = vi.fn<() => Promise<void> | undefined>().mockReturnValueOnce(gate);
    const options = withChatDispatchObserver(
      { retainWork: (factory) => factory() },
      dispatched,
      undefined,
      undefined,
      hold,
    );
    const call = adapter.generate(req, '', options);
    const result = call.catch(() => undefined);
    await Promise.resolve();
    expect(current).not.toHaveBeenCalled();
    expect(dispatched).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    if (action === 'cancel') signal.abort();
    else {
      resume();
      if (action === 'cancel-on-release') signal.abort();
    }
    const cancelled = action.startsWith('cancel');
    if (cancelled) await expect(call).rejects.toMatchObject({ llmError: { kind: 'cancelled' } });
    if (action === 'resume')
      await expect(result).resolves.toMatchObject({ stopReason: 'tool_use' });
    else await expect(result).resolves.toBeUndefined();
    expect(hold).toHaveBeenCalledTimes(cancelled ? 1 : 2);
    expect(current).toHaveBeenCalledTimes(cancelled ? 0 : 1);
    expect(exchange).toHaveBeenCalledTimes(action === 'resume' ? 1 : 0);
    expect(dispatched).toHaveBeenCalledTimes(action === 'resume' ? 1 : 0);
    resume();
    interaction.close();
  },
);

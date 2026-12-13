import { describe, expect, it, vi } from 'vitest';
import { createOpenAiAdapter } from './adapters/openai.js';
import { chatDispatchObserver, trackNativeInvocation } from './adapters/invocation-work.js';
import { FallbackChain, type AttemptRecord } from './fallback-chain.js';
import { makeLlmError } from './llm-error.js';
import type { LlmProvider, StreamChunk } from './types.js';

const req = { model: 'attempt-fixture', messages: [], temperature: 0.7 };
const options = { keyFor: () => 'offline', sleep: () => Promise.resolve() };
const stop: StreamChunk = {
  type: 'stop',
  stopReason: 'stop',
  usage: { kind: 'missing', reason: 'not_reported' },
};
function entry(provider: LlmProvider, maxAttempts = 1) {
  return { provider, model: req.model, maxAttempts };
}

function target(attemptBinding: string, status: number, code?: string) {
  const fetch = vi.fn(() =>
    Promise.resolve(
      Response.json(
        status === 200
          ? {
              choices: [
                { message: { role: 'assistant', content: 'answer' }, finish_reason: 'stop' },
              ],
            }
          : { error: { message: 'refused', code, param: 'temperature' } },
        { status },
      ),
    ),
  );
  const provider = { ...createOpenAiAdapter({ fetch, maxRetries: 3 }), attemptBinding };
  return { fetch, provider };
}

describe('outcome before retry (ADR-0211)', () => {
  it.each(['empty', 'duplicate'] as const)(
    'holds %s after a physical start, without advancing or retrying',
    async (terminal) => {
      const starts = vi.fn();
      const first = trackNativeInvocation({
        ...createOpenAiAdapter(),
        attemptBinding: 'a',
        async *stream(_request, _key, work) {
          chatDispatchObserver(work)?.();
          starts();
          await Promise.resolve();
          if (terminal === 'duplicate') {
            yield stop;
            yield stop;
          }
        },
      });
      const other = target('b', 200);
      const records: AttemptRecord[] = [];
      const chain = new FallbackChain([entry(first, 3), entry(first), entry(other.provider)], {
        ...options,
        onAttempt: (record) => records.push(record),
      });
      const chunks = [];
      for await (const chunk of chain.stream(req)) chunks.push(chunk);
      expect(chunks).toMatchObject([
        { type: 'error', error: { code: 'outcome_unknown', retryable: false } },
      ]);
      expect(records).toMatchObject([
        { providerInvoked: true, deliveryUncertain: true, usage: { kind: 'missing' } },
      ]);
      expect(starts).toHaveBeenCalledOnce();
      expect(other.fetch).not.toHaveBeenCalled();
    },
  );
  it('skips a second copy of a known broken target but permits a distinct binding', async () => {
    const refused = vi.fn();
    const first = trackNativeInvocation({
      ...createOpenAiAdapter(),
      attemptBinding: 'a',
      async *stream() {
        refused();
        await Promise.resolve();
        yield {
          type: 'error' as const,
          error: makeLlmError({ provider: 'openai', kind: 'protocol', message: 'preflight' }),
        };
      },
    });
    const rescue = trackNativeInvocation({
      ...createOpenAiAdapter(),
      attemptBinding: 'b',
      async *stream(_request, _key, work) {
        chatDispatchObserver(work)?.();
        await Promise.resolve();
        yield stop;
      },
    });
    const records: AttemptRecord[] = [];
    const chain = new FallbackChain([entry(first, 2), entry({ ...first }), entry(rescue)], {
      ...options,
      onAttempt: (r) => records.push(r),
    });
    for await (const chunk of chain.stream(req)) expect(chunk).toEqual(stop);
    expect(records.map((r) => r.outcome)).toEqual(['failed', 'skipped', 'succeeded']);
    expect(refused).toHaveBeenCalledOnce();
  });
  it('applies cooldown to only the matching binding for the same provider and model', async () => {
    const a = target('a', 429),
      other = target('b', 200);
    const chain = new FallbackChain(
      [entry(a.provider), entry({ ...a.provider }), entry(other.provider)],
      { ...options, now: () => 0 },
    );
    await chain.generate(req);
    await chain.generate(req);
    expect(a.fetch).toHaveBeenCalledOnce();
    expect(other.fetch).toHaveBeenCalledTimes(2);
  });
  it.each([402, 403, 500, 503, 408])(
    'stops on status %s without SDK retries, fallback or refresh',
    async (status) => {
      const a = target('a', status),
        other = target('b', 200);
      const onAuthError = vi.fn(() => true);
      const chain = new FallbackChain([entry(a.provider, 3), entry(other.provider)], {
        ...options,
        onAuthError,
      });
      await expect(chain.generate(req)).rejects.toMatchObject({ llmError: { retryable: false } });
      expect(a.fetch).toHaveBeenCalledOnce();
      expect(other.fetch).not.toHaveBeenCalled();
      expect(onAuthError).not.toHaveBeenCalled();
    },
  );
  it('refreshes only once for a pre-content 401 and rechecks the original binding', async () => {
    const a = target('a', 401);
    let active = true;
    const onAuthError = vi.fn(() => {
      active = false;
      return true;
    });
    const chain = new FallbackChain(
      [entry({ ...a.provider, credentialCurrent: () => active }, 3)],
      { ...options, onAuthError },
    );
    await expect(chain.generate(req)).rejects.toMatchObject({
      llmError: { code: 'binding_changed' },
    });
    expect(onAuthError).toHaveBeenCalledOnce();
    expect(a.fetch).toHaveBeenCalledOnce();
  });
  it('exhausted account quota differs from a temporary request limit', async () => {
    const a = target('a', 429, 'insufficient_quota');
    const chain = new FallbackChain([entry(a.provider, 3)], options);
    await expect(chain.generate(req)).rejects.toMatchObject({
      llmError: { retryable: false, code: 'quota_exhausted' },
    });
    expect(a.fetch).toHaveBeenCalledOnce();
  });
  it('limits tuning rejection to one request across distinct bindings on the same adapter', async () => {
    const temperatures: unknown[] = [];
    const provider = createOpenAiAdapter({
      fetch: (_url, init) => {
        if (typeof init?.body !== 'string') throw new Error('Missing request body');
        const body: unknown = JSON.parse(init.body);
        temperatures.push(
          typeof body === 'object' && body !== null && 'temperature' in body
            ? body.temperature
            : undefined,
        );
        if (temperatures.length === 1)
          return Promise.resolve(
            Response.json(
              { error: { message: 'unsupported', param: 'temperature' } },
              { status: 400 },
            ),
          );
        return Promise.resolve(
          Response.json({
            choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          }),
        );
      },
    });
    for (const attemptBinding of ['one', 'two'])
      await new FallbackChain([entry({ ...provider, attemptBinding }, 2)], options).generate(req);
    expect(temperatures).toEqual([0.7, undefined, 0.7]);
  });

  it('counts a compatibility start against the authored budget', async () => {
    const a = target('a', 400);
    await expect(
      new FallbackChain([entry(a.provider)], options).generate(req),
    ).rejects.toMatchObject({ llmError: { status: 400 } });
    expect(a.fetch).toHaveBeenCalledOnce();
  });
  it('retains the selected effort when a repair would otherwise discard it', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(
        Response.json(
          { error: { message: 'unsupported', param: 'reasoning_effort' } },
          { status: 400 },
        ),
      ),
    );
    const chain = new FallbackChain(
      [{ provider: createOpenAiAdapter({ fetch }), model: 'gpt-5.6-terra', maxAttempts: 2 }],
      options,
    );
    await expect(chain.generate({ ...req, reasoningEffort: 'medium' })).rejects.toMatchObject({
      llmError: { status: 400 },
    });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('refuses a changed binding at the last native boundary and releases the unsent admission', async () => {
    const a = target('a', 200);
    const records: AttemptRecord[] = [];
    const chain = new FallbackChain([entry({ ...a.provider, credentialCurrent: () => false }, 3)], {
      ...options,
      onAttempt: (r) => records.push(r),
    });
    await expect(chain.generate(req)).rejects.toMatchObject({
      llmError: { code: 'binding_changed' },
    });
    expect(records).toMatchObject([{ providerInvoked: false }]);
    const error = records[0]?.error;
    expect(error && FallbackChain.isLocalBindingRefusal(error)).toBe(true);
    const upstream = makeLlmError({
      provider: 'openai',
      kind: 'bad_request',
      code: 'binding_changed',
      message: 'refused',
    });
    expect(FallbackChain.isLocalBindingRefusal(upstream)).toBe(false);
    expect(a.fetch).not.toHaveBeenCalled();
  });
});

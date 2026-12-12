import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnthropicAdapter } from './anthropic.js';
import { createOpenAiAdapter } from './openai.js';
import { createGeminiAdapter } from './gemini.js';
import type { LlmProvider } from '../types.js';

afterEach(() => vi.unstubAllGlobals());

describe.each([createAnthropicAdapter, createOpenAiAdapter])(
  'native SDK inventory checks the account at fetch',
  (create) => {
    for (const when of ['before', 'during'] as const) {
      it('discards the inventory on a change ' + when + ' the request', async () => {
        let current = true;
        let starts = 0;
        const adapter: LlmProvider = {
          ...create({
            fetch: () => {
              starts++;
              current = false;
              return Promise.resolve(
                Response.json({
                  data: [
                    {
                      id: 'gpt-4o',
                      display_name: 'Example',
                      type: 'model',
                      created_at: '2026-01-01',
                    },
                  ],
                  has_more: false,
                }),
              );
            },
          }),
          credentialCurrent: () => current,
        };
        const reading = adapter.listModels?.('synthetic');
        if (when === 'before') current = false;
        await expect(reading).rejects.toMatchObject({ llmError: { kind: 'auth' } });
        expect(starts).toBe(when === 'before' ? 0 : 1);
      });
    }
  },
);

it('checks Anthropic credentials before requesting another page', async () => {
  let starts = 0;
  const adapter: LlmProvider = {
    ...createAnthropicAdapter({
      fetch: () => {
        starts++;
        return Promise.resolve(
          Response.json({
            data: [{ id: 'model-' + starts }],
            has_more: starts === 1,
            last_id: 'model-' + starts,
          }),
        );
      },
    }),
    credentialCurrent: () => starts === 0,
  };
  await expect(adapter.listModels?.('synthetic')).rejects.toMatchObject({
    llmError: { kind: 'auth' },
  });
  expect(starts).toBe(1);
});

function inventory(token: (page: number) => string | undefined, invalidateAfter?: number) {
  let current = true;
  let starts = 0;
  const adapter: LlmProvider = { ...createGeminiAdapter(), credentialCurrent: () => current };
  vi.stubGlobal('fetch', () => {
    starts++;
    const nextPageToken = token(starts);
    const models = [
      { name: 'models/item-' + starts, supportedGenerationMethods: ['generateContent'] },
    ];
    if (starts === invalidateAfter) current = false;
    return Promise.resolve(Response.json({ models, nextPageToken }));
  });
  return {
    async list() {
      return adapter.listModels?.('synthetic');
    },
    change() {
      current = false;
    },
    get starts() {
      return starts;
    },
  };
}

describe('native Gemini discovery uses the installed SDK with bounded pagination', () => {
  it('refuses a credential change during SDK loading before the first page', async () => {
    const host = inventory(() => undefined);
    const reading = host.list();
    host.change();
    await expect(reading).rejects.toMatchObject({ llmError: { kind: 'auth' } });
    expect(host.starts).toBe(0);
  });
  it('rechecks on subsequent pages and discards partial observations', async () => {
    const host = inventory((p) => (p === 1 ? 'more' : undefined), 1);
    await expect(host.list()).rejects.toMatchObject({ llmError: { kind: 'auth' } });
    expect(host.starts).toBe(1);
  });
  it('refuses repeated tokens and stops before request eleven', async () => {
    const repeated = inventory((p) => (p < 15 ? 'duplicate' : undefined));
    await expect(repeated.list()).rejects.toThrow();
    expect(repeated.starts).toBe(2);
    const long = inventory((p) => (p < 15 ? String(p) : undefined));
    await expect(long.list()).rejects.toThrow();
    expect(long.starts).toBe(10);
  });
  it('returns all rows at the page limit', async () => {
    const host = inventory((p) => (p < 10 ? String(p) : undefined));
    const rows = await host.list();
    expect(rows?.map((row) => row.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => 'item-' + (i + 1)),
    );
    expect(host.starts).toBe(10);
  });
});

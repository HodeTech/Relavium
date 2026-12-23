import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnthropicAdapter } from './anthropic.js';
import { createOpenAiAdapter } from './openai.js';
import { createGeminiAdapter } from './gemini.js';
import type { LlmProvider } from '../types.js';

afterEach(() => vi.unstubAllGlobals());

describe.each(['gemini', 'anthropic', 'openai'] as const)('%s native listing', (kind) => {
  const body = kind === 'gemini' ? { models: [] } : { data: [], has_more: false };
  function listing(serve: (n: number) => Response, check = () => true) {
    let starts = 0;
    vi.stubGlobal('fetch', () => Promise.resolve(serve(++starts)));
    const create =
      kind === 'gemini'
        ? createGeminiAdapter
        : kind === 'anthropic'
          ? createAnthropicAdapter
          : createOpenAiAdapter;
    const adapter: LlmProvider = { ...create(), credentialCurrent: check };
    return {
      read: (controller?: AbortController) => adapter.listModels?.('synthetic', controller?.signal),
      count: () => starts,
    };
  }
  it('rejects a missing collection or an oversized envelope and accepts explicit empty lists', async () => {
    await expect(listing(() => Response.json({})).read()).rejects.toHaveProperty('llmError');
    await expect(
      listing(() => Response.json({ ...body, extra: 'x'.repeat(2 * 1024 * 1024) })).read(),
    ).rejects.toHaveProperty('llmError');
    await expect(listing(() => Response.json(body)).read()).resolves.toEqual([]);
  });
  it.each(['before', 'during'] as const)(
    'rejects cancellation %s a fetch even if the response succeeds',
    async (when) => {
      const control = new AbortController();
      const host = listing(
        () => {
          if (when === 'during') control.abort();
          return Response.json(body);
        },
        () => {
          if (when === 'before') control.abort();
          return true;
        },
      );
      await expect(host.read(control)).rejects.toMatchObject({ llmError: { kind: 'cancelled' } });
      expect(host.count()).toBe(when === 'before' ? 0 : 1);
    },
  );
  it('cancels the body reader and discards buffered data on a late stop', async () => {
    const controller = new AbortController();
    let stopped = false;
    const host = listing(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(stream) {
              stream.enqueue(new TextEncoder().encode('{"partial":'));
              queueMicrotask(() => controller.abort());
            },
            cancel() {
              stopped = true;
            },
          }),
        ),
    );
    await expect(host.read(controller)).rejects.toMatchObject({ llmError: { kind: 'cancelled' } });
    expect(stopped).toBe(true);
    expect(host.count()).toBe(1);
  });
  it('reports cancellation before a slow reader acknowledges it', async () => {
    const controller = new AbortController();
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const page = new ReadableStream<Uint8Array>(
      {
        pull(stream) {
          stream.enqueue(new TextEncoder().encode('{"partial":'));
          queueMicrotask(() => controller.abort());
        },
        cancel() {
          return pending;
        },
      },
      { highWaterMark: 0 },
    );
    const host = listing(() => new Response(page));
    try {
      await expect(host.read(controller)).rejects.toMatchObject({
        llmError: { kind: 'cancelled' },
      });
      expect(page.locked).toBe(true);
    } finally {
      release?.();
    }
  });

  it('keeps HTTP refusals classified without a provider response body', async () => {
    const host = listing(() => Response.json({ error: 'private-server-detail' }, { status: 401 }));
    const result = host.read();
    await expect(result).rejects.toMatchObject({ llmError: { kind: 'auth' } });
    await expect(result).rejects.not.toThrow('private-server-detail');
  });
  it('discards partial HTTP responses and unknown continuation schemes', async () => {
    for (const status of [200, 206]) {
      await expect(
        listing(() =>
          Response.json(body, { status, headers: { 'content-range': 'items 0-0/2' } }),
        ).read(),
      ).rejects.toHaveProperty('llmError');
    }
    for (const field of ['next_cursor', 'next_page', 'next_page_token', 'nextCursor']) {
      await expect(
        listing(() => Response.json({ ...body, [field]: 'continue' })).read(),
      ).rejects.toHaveProperty('llmError');
    }
    await expect(
      listing(() => Response.json({ ...body, has_more: true })).read(),
    ).rejects.toHaveProperty('llmError');
  });
  it('rejects an incomplete listing before returning any rows', async () => {
    const host = listing((n) =>
      Response.json(
        n === 1
          ? kind === 'gemini'
            ? {
                models: [{ name: 'models/item', supportedGenerationMethods: ['generateContent'] }],
                nextPageToken: 'next',
              }
            : { data: [{ id: 'gpt-4o' }], has_more: true }
          : {},
      ),
    );
    await expect(host.read()).rejects.toHaveProperty('llmError');
    expect(host.count()).toBe(kind === 'gemini' ? 2 : 1);
  });
});

it('applies the same row drift rule to REST and injected Gemini lists', async () => {
  const good = { name: 'models/text', supportedGenerationMethods: ['generateContent'] };
  const adapter = createGeminiAdapter();
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ models: [null, good] })));
  await expect(adapter.listModels?.('synthetic')).resolves.toEqual([{ id: 'text' }]);
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ models: [null] })));
  await expect(adapter.listModels?.('synthetic')).rejects.toMatchObject({
    llmError: { kind: 'bad_request' },
  });
});
it('sends Gemini discovery only to the fixed origin with a header and an opaque cursor', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe('synthetic');
    urls.push(url);
    return Promise.resolve(
      Response.json({
        models: [{ name: 'models/item', supportedGenerationMethods: ['generateContent'] }],
        nextPageToken: urls.length === 1 ? 'a+b&more=x' : undefined,
      }),
    );
  });
  const adapter = createGeminiAdapter();
  await expect(adapter.listModels?.('synthetic')).resolves.toMatchObject([{ id: 'item' }]);
  const base = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=500';
  expect(urls).toEqual([base, base + '&pageToken=a%2Bb%26more%3Dx']);
});

it.each(['OpenAI', 'Anthropic'] as const)(
  'keeps validated %s data across misleading transport headers',
  async (kind) => {
    let starts = 0;
    const fetch = () => {
      const id = ++starts === 1 ? 'gpt-4o' : 'gpt-4o-mini';
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [{ id }],
            last_id: id,
            has_more: kind === 'Anthropic' && starts === 1,
          }),
          {
            headers: {
              'content-type': 'text/plain',
              'content-length': '0',
              'content-encoding': 'gzip',
            },
          },
        ),
      );
    };
    const adapter =
      kind === 'Anthropic' ? createAnthropicAdapter({ fetch }) : createOpenAiAdapter({ fetch });
    const rows = await adapter.listModels?.('synthetic');
    expect(rows?.map((row) => row.id)).toEqual(
      kind === 'Anthropic' ? ['gpt-4o', 'gpt-4o-mini'] : ['gpt-4o'],
    );
    expect(starts).toBe(kind === 'Anthropic' ? 2 : 1);
  },
);

it('stops Anthropic at a repeated pagination cursor', async () => {
  let starts = 0;
  const adapter = createAnthropicAdapter({
    fetch: () =>
      Promise.resolve(
        Response.json({ data: [{ id: 'same' }], last_id: 'same', has_more: ++starts < 3 }),
      ),
  });
  await expect(adapter.listModels?.('synthetic')).rejects.toHaveProperty('llmError');
  expect(starts).toBe(2);
});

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

describe('native Gemini discovery uses bounded pagination', () => {
  it('refuses a credential change before the first page', async () => {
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

import { describe, expect, it, vi } from 'vitest';
import {
  JSONRPCMessageSchema,
  isJSONRPCRequest,
  isJSONRPCNotification,
  type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js';
import { openSseConnection, type SseServerSpec } from './index.js';
import type { ToolHostCallOptions } from '@relavium/core';

type McpFetch = SseServerSpec['fetch'];
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const tick = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
function parent() {
  const admitted: Promise<unknown>[] = [];
  const options: ToolHostCallOptions = {
    retainWork: <T>(factory: () => Promise<T>): Promise<T> => {
      const raw = factory();
      admitted.push(raw);
      return raw;
    },
  };
  return { admitted, options };
}
interface Send {
  readonly message: JSONRPCMessage;
  readonly options: Parameters<McpFetch>[2];
  reply(this: void, result: unknown): void;
}
const textResult = { content: [{ type: 'text', text: 'legacy-ok' }] };
function wire(onCall: (send: Send) => Promise<Response>, getNative = Promise.resolve()) {
  const encoder = new TextEncoder();
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let streamClosed = false;
  let getAborted = false;
  let gets = 0;
  const sent: JSONRPCMessage[] = [];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
      controller.enqueue(encoder.encode('event: endpoint\ndata: /messages\n\n'));
    },
  });
  const end = () => {
    if (streamClosed) return;
    streamClosed = true;
    stream?.close();
  };
  const reply = (id: string | number, result: unknown) => {
    if (streamClosed) throw new Error('late fixture server reply');
    stream?.enqueue(
      encoder.encode('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n'),
    );
  };
  const fetch: McpFetch = (_url, init, options) => {
    if (init?.method !== 'POST') {
      gets += 1;
      if (options?.retainWork === undefined) throw new Error('missing manager GET scope');
      void options.retainWork(() => getNative);
      init?.signal?.addEventListener(
        'abort',
        () => {
          getAborted = true;
          end();
        },
        { once: true },
      );
      return Promise.resolve(
        new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      );
    }
    if (typeof init.body !== 'string') throw new Error('missing SDK POST envelope');
    const message = JSONRPCMessageSchema.parse(JSON.parse(init.body));
    sent.push(message);
    if (isJSONRPCRequest(message) && message.method === 'initialize') {
      reply(message.id, {
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'legacy-offline', version: '1' },
      });
      return Promise.resolve(new Response(null, { status: 202 }));
    }
    if (isJSONRPCNotification(message) && message.method === 'notifications/initialized')
      return Promise.resolve(new Response(null, { status: 202 }));
    if (isJSONRPCRequest(message) && message.method === 'tools/list') {
      reply(message.id, {
        tools: ['lookup', 'hold-tail', 'sibling', 'echo'].map((name) => ({
          name,
          inputSchema: { type: 'object' },
        })),
      });
      return Promise.resolve(new Response(null, { status: 202 }));
    }
    return onCall({
      message,
      options,
      reply: (result) => {
        if (!isJSONRPCRequest(message)) throw new Error('reply requires actual request');
        reply(message.id, result);
      },
    });
  };
  return { fetch, sent, end, gets: () => gets, getAborted: () => getAborted };
}

describe('actual installed legacy SSE session lifetime', () => {
  it.each([
    [503, 'text/event-stream'],
    [200, 'text/plain'],
  ] as const)(
    'stops a rejected GET even after EventSource closed itself (%i %s)',
    async (status, type) => {
      const host = parent();
      const released = deferred<void>();
      let stops = 0;
      try {
        const opening = openSseConnection(
          'sse',
          {
            url: 'https://legacy.example/events',
            fetch(_url, init, options) {
              if (!init?.signal || !options?.retainWork) throw new Error('missing GET lifetime');
              void options.retainWork(() => released.promise);
              init.signal.addEventListener(
                'abort',
                () => {
                  stops++;
                  released.resolve();
                },
                { once: true },
              );
              return Promise.resolve(
                new Response(new ReadableStream<Uint8Array>(), {
                  status,
                  headers: { 'content-type': type },
                }),
              );
            },
          },
          undefined,
          host.options,
        );
        await expect(opening).rejects.toMatchObject({ name: 'McpConnectError' });
        await tick();
        expect(stops).toBe(1);
        await Promise.all(host.admitted);
      } finally {
        released.resolve();
      }
    },
  );
  it.each([
    'pending fetch',
    'waiting for endpoint',
    'stream abort',
    'connection deadline',
  ] as const)(
    'settles SDK startup after early close with %s and joins independent work',
    async (scenario) => {
      const host = parent();
      const stop = new AbortController();
      const native = deferred<void>();
      const started = deferred<void>();
      let gets = 0;
      let releases = 0;
      const open = openSseConnection(
        'sse',
        {
          url: 'https://legacy.example/events',
          connectTimeoutMs: scenario === 'connection deadline' ? 120 : 2000,
          fetch(_url, init, options) {
            gets++;
            if (!init?.signal || !options?.retainWork) throw new Error('missing GET lifetime');
            void options.retainWork(() => native.promise);
            const signal = init.signal;
            started.resolve();
            if (scenario === 'pending fetch')
              return new Promise<Response>((_resolve, reject) => {
                signal.addEventListener(
                  'abort',
                  () => {
                    releases++;
                    reject(new DOMException('Stopped', 'AbortError'));
                  },
                  { once: true },
                );
              });
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                signal.addEventListener(
                  'abort',
                  () => {
                    releases++;
                    controller.error(
                      scenario === 'stream abort'
                        ? new DOMException('Stopped', 'AbortError')
                        : new Error('GET closed'),
                    );
                  },
                  { once: true },
                );
              },
            });
            return Promise.resolve(
              new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
            );
          },
        },
        stop.signal,
        host.options,
      );
      const result = expect(open).rejects.toMatchObject({
        name: scenario === 'connection deadline' ? 'McpDeadlineError' : 'McpAbortedError',
        phase: 'connect',
      });
      try {
        await started.promise;
        await tick();
        if (scenario !== 'connection deadline') stop.abort();
        await result;
        let joined = false;
        void Promise.all(host.admitted).then(() => {
          joined = true;
        });
        await tick();
        expect(releases).toBe(1);
        expect(joined).toBe(false);
        native.resolve();
        await vi.waitFor(() => expect(joined).toBe(true), { timeout: 500, interval: 10 });
        expect(gets).toBe(1);
      } finally {
        stop.abort();
        native.resolve();
      }
    },
  );

  it('declines network admission for a legacy transport without a guarded fetch', async () => {
    const fixture = wire(() => {
      throw new Error('unexpected call');
    });
    const connection = await openSseConnection('sse', {
      url: 'https://legacy.example/events',
      fetch: fixture.fetch,
    });
    try {
      expect(connection.installNetworkToolAdmission?.(() => {})).toBe(false);
    } finally {
      await connection.close();
    }
  });
  it('rechecks the exact reviewed request at the legacy POST boundary', async () => {
    const calls: string[] = [];
    const fixture = wire(({ message, reply }) => {
      if (!isJSONRPCRequest(message)) throw new Error('unexpected control');
      calls.push(message.method);
      reply(textResult);
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    const setup = new AbortController();
    let streamSignal: AbortSignal | undefined;
    const fetch: McpFetch = (url, init, options) => {
      if (init?.method !== 'POST') streamSignal = options?.signal;
      return fixture.fetch(url, init, options);
    };
    const guarded: NonNullable<McpFetch['guarded']> = (url, init, options) => {
      expect(init).not.toHaveProperty('body');
      const body = options.assertDispatch();
      if (!body) throw new Error('missing body');
      return fixture.fetch(url, { ...init, body }, options);
    };
    const connection = await openSseConnection(
      'sse',
      {
        url: 'https://legacy.example/events',
        fetch: Object.assign(fetch, { guarded }),
      },
      setup.signal,
    );
    try {
      await connection.listTools();
      setup.abort();
      expect(streamSignal?.aborted).toBe(false);
      expect(
        connection.installNetworkToolAdmission?.((name, args, check) => {
          if (!check) throw new Error('no approval');
          check(name, args, false);
        }),
      ).toBe(true);
      const checkRequest = vi.fn();
      await connection.callTool('lookup', { query: 'one' }, undefined, { checkRequest });
      expect(checkRequest).toHaveBeenCalledWith(
        'lookup',
        { query: 'one' },
        false,
        expect.any(Function),
      );
      checkRequest.mockImplementationOnce(() => {
        throw new Error('withdrawn');
      });
      await expect(
        connection.callTool('lookup', { query: 'two' }, undefined, { checkRequest }),
      ).rejects.toThrow();
      let elapsed = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
      try {
        checkRequest.mockImplementationOnce(() => {
          elapsed = 60_001;
        });
        await expect(
          connection.callTool('lookup', { query: 'late' }, undefined, { checkRequest }),
        ).rejects.toThrow();
        expect(checkRequest).toHaveBeenCalledTimes(3);
      } finally {
        clock.mockRestore();
      }
      expect(calls).toEqual(['tools/call']);
    } finally {
      await connection.close();
    }
  });
  it('binds root SDK POST identities and retains a tail without capturing a sibling', async () => {
    const native = deferred<void>();
    const host = parent();
    const sibling = parent();
    let firstSignal: AbortSignal | undefined;
    const fixture = wire(({ message, options, reply }) => {
      if (!isJSONRPCRequest(message)) throw new Error('unexpected control');
      if (message.params?.['name'] === 'hold-tail') {
        if (options?.retainWork === undefined) throw new Error('missing POST lifetime');
        firstSignal = options.signal;
        void options.retainWork(() => native.promise);
      }
      reply(textResult);
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    const connection = await openSseConnection('sse', {
      url: 'https://legacy.example/events',
      fetch: fixture.fetch,
    });
    let complete = false;
    try {
      await connection.listTools();
      expect(
        (
          await connection.callTool(
            'hold-tail',
            { id: 900, requestId: 'forged', method: 'initialize' },
            undefined,
            host.options,
          )
        ).content,
      ).toEqual(textResult.content);
      const joined = Promise.all(host.admitted).then(() => {
        complete = true;
      });
      await tick();
      expect(complete).toBe(false);
      expect(firstSignal?.aborted).toBe(true);
      expect(
        (await connection.callTool('sibling', {}, undefined, sibling.options)).content,
      ).toEqual(textResult.content);
      await Promise.all(sibling.admitted);
      expect(complete).toBe(false);
      expect(fixture.gets()).toBe(1);
      expect(
        fixture.sent.filter(
          (message) => isJSONRPCRequest(message) && message.method === 'initialize',
        ),
      ).toHaveLength(1);
      native.resolve();
      await joined;
      expect(complete).toBe(true);
    } finally {
      native.resolve();
      await connection.close();
      fixture.end();
    }
  });

  it('same-tick retirement vetoes ordinary POST and independently joins cancellation work', async () => {
    const cancellation = deferred<void>();
    const host = parent();
    const abort = new AbortController();
    const methods: string[] = [];
    let controlSignalAborted: boolean | undefined;
    const fixture = wire(({ message, options }) => {
      if ('method' in message) methods.push(message.method);
      if (options?.retainWork === undefined) throw new Error('missing cancellation lifetime');
      controlSignalAborted = options.signal?.aborted;
      void options.retainWork(() => cancellation.promise);
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    const connection = await openSseConnection('sse', {
      url: 'https://legacy.example/events',
      fetch: fixture.fetch,
    });
    let complete = false;
    try {
      await connection.listTools();
      const call = connection.callTool('echo', {}, abort.signal, host.options);
      const outcome = call.catch((error: unknown) => error);
      abort.abort();
      expect(await outcome).toMatchObject({ name: 'McpAbortedError' });
      await tick();
      expect(methods).toEqual(['notifications/cancelled']);
      expect(controlSignalAborted).toBe(false);
      const joined = Promise.all(host.admitted).then(() => {
        complete = true;
      });
      await tick();
      expect(complete).toBe(false);
      cancellation.resolve();
      await joined;
      expect(complete).toBe(true);
    } finally {
      cancellation.resolve();
      await connection.close();
      fixture.end();
    }
  });

  it('close waits for the independent GET tail after actual SDK abort and prevents reconnect', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const native = deferred<void>();
    const fixture = wire(() => {
      throw new Error('unexpected ordinary POST');
    }, native.promise);
    let connection: Awaited<ReturnType<typeof openSseConnection>> | undefined;
    try {
      connection = await openSseConnection('sse', {
        url: 'https://legacy.example/events',
        fetch: fixture.fetch,
      });
      let quiet = false;
      const closing = connection.close().then(() => {
        quiet = true;
      });
      await tick();
      expect(fixture.getAborted()).toBe(true);
      expect(quiet).toBe(false);
      native.resolve();
      await closing;
      expect(quiet).toBe(true);
      await vi.advanceTimersByTimeAsync(10000);
      expect(fixture.gets()).toBe(1);
    } finally {
      native.resolve();
      await connection?.close();
      fixture.end();
      vi.useRealTimers();
    }
  });
});

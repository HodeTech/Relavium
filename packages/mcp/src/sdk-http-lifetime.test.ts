import { describe, expect, it, vi } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import {
  JSONRPCMessageSchema,
  isJSONRPCRequest,
  isJSONRPCNotification,
  type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js';
import { openHttpConnection, startMcpClient, type HttpServerSpec } from './index.js';
type McpFetch = HttpServerSpec['fetch'];
import type { ToolHostCallOptions } from '@relavium/core';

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
  let complete = false;
  return {
    admitted,
    options,
    observe: () => {
      void Promise.all(admitted).then(() => {
        complete = true;
      });
    },
    complete: () => complete,
  };
}
function jsonReply(id: string | number, result: unknown) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    headers: { 'content-type': 'application/json', 'mcp-session-id': 'offline-session' },
  });
}
interface Send {
  readonly message: JSONRPCMessage;
  readonly headers: Headers;
  readonly options: Parameters<McpFetch>[2];
}
function wire(onCall: (send: Send) => Promise<Response>) {
  const sent: Send[] = [];
  const fetch: McpFetch = (_url, init, options) => {
    if (init?.method === 'GET') return Promise.resolve(new Response(null, { status: 405 }));
    if (init?.method === 'DELETE') throw new Error('unexpected session deletion');
    if (typeof init?.body !== 'string') throw new Error('missing SDK envelope');
    const message = JSONRPCMessageSchema.parse(JSON.parse(init.body));
    const send = { message, headers: new Headers(init.headers), options };
    sent.push(send);
    if (isJSONRPCRequest(message) && message.method === 'initialize') {
      return Promise.resolve(
        jsonReply(message.id, {
          protocolVersion: '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'offline', version: '1' },
        }),
      );
    }
    if (isJSONRPCNotification(message) && message.method === 'notifications/initialized')
      return Promise.resolve(new Response(null, { status: 202 }));
    return onCall(send);
  };
  return { fetch, sent };
}
const textResult = { content: [{ type: 'text', text: 'ok' }] };
function requestId(message: JSONRPCMessage) {
  if (!isJSONRPCRequest(message)) throw new Error('expected SDK request');
  return message.id;
}

describe('SDK output contracts (ADR-0238)', () => {
  function openWithOutput(outputSchema: Record<string, unknown>) {
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      const result =
        message.method === 'tools/list'
          ? { tools: [{ name: 'read', inputSchema: { type: 'object' }, outputSchema }] }
          : { ...textResult, structuredContent: { pattern: 'wrong' } };
      return Promise.resolve(jsonReply(message.id, result));
    });
    return openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
  }

  it.each([
    ...['properties', 'definitions', '$defs'].map((field) => ({
      type: 'object',
      dependencies: { [field]: { patternProperties: { '^label$': { type: 'number' } } } },
    })),
    { type: 'object', $async: true },
    { type: 'string', format: 'unsupported-server-format' },
    { type: 'string', pattern: 'abc' },
    { type: 'array', items: { type: 'string', format: 'regex' } },
    { type: 'object', patternProperties: { abc: { type: 'string' } } },
    { $ref: 'https://example.invalid/schema' },
    { $ref: 'http://json-schema.org/draft-07/schema#' },
    { type: 'string', description: 'x'.repeat(4097) },
    { type: 'object', $ref: '#/properties', properties: { patternProperties: { type: 'string' } } },
    { type: 'string', enum: Array.from({ length: 2001 }, (_, i) => String(i)) },
    { $id: 'https://example.invalid/schema', type: 'number' },
  ])('refuses a nested output assertion before SDK compilation (%#)', async (nested) => {
    const connection = await openWithOutput({ type: 'object', properties: { value: nested } });
    const compile = vi.spyOn(AjvJsonSchemaValidator.prototype, 'getValidator');
    try {
      await expect(connection.listTools()).rejects.toThrow(
        /MCP discovery stopped for this group.*fixture/,
      );
      expect(compile).not.toHaveBeenCalled();
    } finally {
      compile.mockRestore();
      await connection.close();
    }
  });

  it('bounds SDK compilation across a listing and resets the count on refresh', async () => {
    let count = 256;
    const fixture = wire(({ message }) =>
      Promise.resolve(
        jsonReply(requestId(message), {
          tools: Array.from({ length: count }, (_, index) => ({
            name: `read${String(index)}`,
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object' },
          })),
        }),
      ),
    );
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      expect(await connection.listTools()).toHaveLength(count);
      count++;
      await expect(connection.listTools()).rejects.toThrow(/MCP discovery stopped/);
      count = 1;
      expect(await connection.listTools()).toHaveLength(count);
    } finally {
      await connection.close();
    }
  });

  it('accepts a local pointer to an inspected definition', async () => {
    const connection = await openWithOutput({
      type: 'object',
      definitions: { value: { type: 'string' } },
      properties: { pattern: { $ref: '#/definitions/value' } },
    });
    try {
      expect(await connection.listTools()).toHaveLength(1);
      expect((await connection.callTool('read', {})).content).toEqual(textResult.content);
    } finally {
      await connection.close();
    }
  });

  it('blocks calls after a partial validator rebuild until successful rediscovery', async () => {
    const read = {
      name: 'read',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object', properties: { count: { type: 'number' } } },
    };
    const refused = {
      ...read,
      name: 'refused',
      outputSchema: { type: 'object', properties: { value: { type: 'string', pattern: 'x' } } },
    };
    let rejectListing = false;
    let calls = 0;
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      if (message.method === 'tools/list') {
        const tools = rejectListing ? [{ ...read, name: 'first' }, refused, read] : [read];
        return Promise.resolve(jsonReply(message.id, { tools }));
      }
      calls++;
      return Promise.resolve(
        jsonReply(message.id, { ...textResult, structuredContent: { count: 'bad' } }),
      );
    });
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await connection.listTools();
      rejectListing = true;
      await expect(connection.listTools()).rejects.toThrow(/MCP discovery stopped/);
      await expect(connection.callTool('read', {})).rejects.toThrow(/discovery/i);
      await expect(connection.callTool('first', {})).rejects.toThrow(/discovery/i);
      expect(calls).toBe(0);
      rejectListing = false;
      await connection.listTools();
      await expect(connection.callTool('read', {})).rejects.toThrow(/structured|schema/i);
      expect(calls).toBe(1);
    } finally {
      await connection.close();
    }
  });

  it('blocks calls during a refresh and discards results that crossed it', async () => {
    const started = deferred<string | number>();
    const reply = deferred<Response>();
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      if (message.method === 'tools/list')
        return Promise.resolve(jsonReply(message.id, { tools: [] }));
      started.resolve(message.id);
      return reply.promise;
    });
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await connection.listTools();
      const call = connection.callTool('read', {});
      const id = await started.promise;
      const refresh = connection.listTools();
      await expect(connection.callTool('read', {})).rejects.toThrow(/discovery/i);
      await refresh;
      reply.resolve(jsonReply(id, textResult));
      await expect(call).rejects.toThrow(/check the outcome/i);
    } finally {
      await connection.close();
    }
  });

  it('retains structural validation for ordinary field names', async () => {
    const connection = await openWithOutput({
      type: 'object',
      properties: {
        pattern: { type: 'number' },
        patternProperties: { type: 'string' },
        format: { type: 'boolean' },
      },
    });
    try {
      expect(await connection.listTools()).toHaveLength(1);
      await expect(connection.callTool('read', {})).rejects.toThrow(/structured|schema/i);
    } finally {
      await connection.close();
    }
  });
});

describe('one initialized SDK HTTP session, independent request ownership', () => {
  it.each([true, false])(
    'withholds exact tools from an ordinary fetch (reviewed %s)',
    async (reviewed) => {
      const fixture = wire(({ message }) =>
        Promise.resolve(
          jsonReply(requestId(message), {
            tools: [{ name: 'lookup', inputSchema: { type: 'object' } }],
          }),
        ),
      );
      const client = await startMcpClient([
        {
          id: 'fixture',
          ...(reviewed ? { reviewedNetwork: true as const } : { authenticated: true as const }),
          open: () =>
            openHttpConnection('fixture', {
              url: 'https://offline.example/mcp',
              fetch: fixture.fetch,
            }),
        },
      ]);
      try {
        expect(client.toolDefs).toEqual([]);
        await expect(
          client.capability.call({ server: 'fixture', tool: 'lookup', args: {} }),
        ).rejects.toThrow();
        expect(
          fixture.sent.filter(
            ({ message }) => isJSONRPCRequest(message) && message.method === 'tools/call',
          ),
        ).toHaveLength(0);
      } finally {
        await client.close();
      }
    },
  );

  it.each(['before', 'during', 'continuation'] as const)(
    'withholds a late dispatch %s admission without waiting for the timer',
    async (when) => {
      const fixture = wire(() => {
        throw new Error('unexpected unguarded call');
      });
      const controller = new AbortController();
      let now = 100;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
      const released: string[] = [];
      let reached = false;
      const guarded: NonNullable<McpFetch['guarded']> = (_url, init, options) => {
        if (when === 'before' || init.method === 'GET') now += 60_001;
        reached = true;
        if (init.method === 'GET') queueMicrotask(() => controller.abort());
        options.assertDispatch();
        released.push(init.method ?? 'unknown');
        if (when === 'continuation' && init.method === 'POST') {
          reached = false;
          return Promise.resolve(
            new Response('retry: 1\nid: resume\ndata:\n\n', {
              headers: { 'content-type': 'text/event-stream' },
            }),
          );
        }
        throw new Error('unexpected late dispatch');
      };
      const connection = await openHttpConnection('fixture', {
        url: 'https://offline.example/mcp',
        fetch: Object.assign(fixture.fetch, { guarded }),
      });
      try {
        expect(
          connection.installNetworkToolAdmission?.(() => {
            if (when === 'during') now += 60_001;
          }),
        ).toBe(true);
        await expect(connection.callTool('lookup', {}, controller.signal)).rejects.toThrow();
        expect(reached).toBe(true);
        expect(released).toEqual(when === 'continuation' ? ['POST'] : []);
      } finally {
        clock.mockRestore();
        await connection.close();
      }
    },
  );

  it('never gives the envelope to a guarded fetch that skips admission', async () => {
    const fixture = wire(() => {
      throw new Error('unexpected unguarded call');
    });
    let late: (() => string | undefined) | undefined;
    const guarded: NonNullable<McpFetch['guarded']> = (_url, init, options) => {
      expect(init).not.toHaveProperty('body');
      late = options.assertDispatch;
      return Promise.resolve(new Response(null, { status: 202 }));
    };
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: Object.assign(fixture.fetch, { guarded }),
    });
    try {
      expect(connection.installNetworkToolAdmission?.(() => {})).toBe(true);
      await expect(connection.callTool('lookup', {})).rejects.toThrow();
      expect(late).toBeDefined();
      expect(late).toThrow();
    } finally {
      await connection.close();
    }
  });
  it.each([true, false])(
    'keeps concurrent reviewed admissions separate with authentication %s',
    async (authenticated) => {
      const waiting = deferred<void>();
      const release = deferred<void>();
      const sent: string[] = [];
      const fixture = wire(({ message }) => {
        if (!isJSONRPCRequest(message) || message.method !== 'tools/list')
          throw new Error('unexpected unguarded call');
        return Promise.resolve(
          jsonReply(message.id, {
            tools: [
              {
                name: 'lookup',
                inputSchema: {
                  type: 'object',
                  properties: { query: { type: 'string' } },
                  required: ['query'],
                },
              },
            ],
          }),
        );
      });
      let waitingFirst = true;
      let resume: { id: string | number; dispatchId: object } | undefined;
      const guarded: NonNullable<McpFetch['guarded']> = async (_url, init, options) => {
        expect(init).not.toHaveProperty('body');
        const event = (body: string) =>
          new Response(body, { headers: { 'content-type': 'text/event-stream' } });
        if (init.method === 'GET') {
          if (!resume) throw new Error('no POST');
          expect(options.dispatchId).toBe(resume.dispatchId);
          expect(new Headers(init.headers).get('last-event-id')).toBe('resume');
          expect(options.assertDispatch()).toBeUndefined();
          return event(
            'data: ' +
              JSON.stringify({ jsonrpc: '2.0', id: resume.id, result: textResult }) +
              '\n\n',
          );
        }
        if (waitingFirst) {
          waitingFirst = false;
          waiting.resolve();
          await release.promise;
        }
        const body = options.assertDispatch();
        if (!body) throw new Error('missing POST');
        expect(options.assertDispatch).toThrow();
        const message = JSONRPCMessageSchema.parse(JSON.parse(body));
        if (!isJSONRPCRequest(message)) throw new Error('unexpected message');
        sent.push(JSON.stringify(message.params?.['arguments']));
        resume = { id: message.id, dispatchId: options.dispatchId };
        return event('retry: 1\nid: resume\ndata:\n\n');
      };
      const client = await startMcpClient([
        {
          id: 'fixture',
          reviewedNetwork: true,
          ...(authenticated ? { authenticated: true as const } : {}),
          open: () =>
            openHttpConnection('fixture', {
              url: 'https://offline.example/mcp',
              fetch: Object.assign(fixture.fetch, { guarded }),
            }),
        },
      ]);
      try {
        const [def] = client.toolDefs;
        if (!def) throw new Error('no discovered definition');
        const input = (query: string) => ({ server: 'fixture', tool: 'lookup', args: { query } });
        const call = client.capability.callDiscovered?.bind(client.capability);
        if (!call) throw new Error('missing call');
        const admitted: string[] = [];
        let allowed = true;
        const review = (id: string) => ({
          current: () => {
            if (!allowed && id === 'first') throw new Error('revoked');
          },
          admit: () => {
            admitted.push(id);
          },
        });
        await expect(client.capability.call(input('generic'))).rejects.toThrow();
        await expect(call(def, input('missing'))).rejects.toThrow();
        await expect(
          call({ ...def }, input('copy'), undefined, undefined, review('copy')),
        ).rejects.toThrow();
        class Parent {
          entered = 0;
          constructor(readonly deny: boolean) {}
          retainWork<T>(factory: () => Promise<T>) {
            this.entered++;
            if (this.deny) throw new Error('declined work');
            return factory();
          }
        }
        for (const preempt of [true, false]) {
          const abort = new AbortController();
          if (preempt) abort.abort();
          await expect(
            call(def, input('cancelled'), abort.signal, undefined, {
              current() {
                abort.abort();
              },
              admit() {
                admitted.push('cancelled');
              },
            }),
          ).rejects.toMatchObject({ name: 'McpAbortedError', phase: 'call', serverId: 'fixture' });
          expect(
            fixture.sent.filter(
              (row) => isJSONRPCRequest(row.message) && row.message.method === 'tools/call',
            ),
          ).toHaveLength(0);
        }
        const denied = new Parent(true);
        await expect(
          call(def, input('not admitted'), undefined, denied, review('denied')),
        ).rejects.toThrow('declined work');
        expect(denied.entered).toBe(1);
        const owner = new Parent(false);
        const first = call(def, input('first'), undefined, owner, review('first'));
        void first.catch(() => {});
        await waiting.promise;
        expect(owner.entered).toBe(1);
        class Review {
          checks = 0;
          current() {
            this.checks++;
          }
          admit() {
            expect(this.checks).toBe(2);
            admitted.push('second');
          }
        }
        const second = new Review();
        await expect(
          call(def, input('second'), undefined, undefined, second),
        ).resolves.toBeDefined();
        expect(second.checks).toBe(3);
        allowed = false;
        release.resolve();
        await expect(first).rejects.toThrow();
        expect(admitted).toEqual(['second']);
        expect(sent).toEqual([JSON.stringify({ query: 'second' })]);
      } finally {
        release.resolve();
        await client.close();
      }
    },
  );
  it('success keeps an independently retained transport tail and reuses handshake/session', async () => {
    const native = deferred<void>();
    const host = parent();
    const fixture = wire(({ message, options }) => {
      if (options?.retainWork === undefined) throw new Error('missing HTTP scope');
      void options.retainWork(() => native.promise);
      return Promise.resolve(jsonReply(requestId(message), textResult));
    });
    const setup = new AbortController();
    const connection = await openHttpConnection(
      'http',
      {
        url: 'https://offline.example/mcp',
        fetch: fixture.fetch,
      },
      setup.signal,
    );
    try {
      setup.abort();
      expect(fixture.sent[0]?.options?.signal?.aborted).toBe(false);
      expect((await connection.callTool('echo', {}, undefined, host.options)).content).toEqual(
        textResult.content,
      );
      host.observe();
      await tick();
      expect(host.complete()).toBe(false);
      const call = fixture.sent.find(
        ({ message }) => isJSONRPCRequest(message) && message.method === 'tools/call',
      );
      expect(call?.headers.get('mcp-session-id')).toBe('offline-session');
      expect(call?.headers.get('mcp-protocol-version')).toBe('2025-11-25');
      expect(
        fixture.sent.filter(
          ({ message }) => isJSONRPCRequest(message) && message.method === 'initialize',
        ),
      ).toHaveLength(1);
      native.resolve();
      await Promise.all(host.admitted);
      await tick();
      expect(host.complete()).toBe(true);
    } finally {
      native.resolve();
      await connection.close();
    }
  });

  it('cancellation has independent live scope after ordinary retirement and leaves a sibling usable', async () => {
    const entered = deferred<void>();
    const cancellation = deferred<void>();
    const host = parent();
    const abort = new AbortController();
    let cancellationSignalAborted: boolean | undefined;
    const fixture = wire(({ message, options }) => {
      if (isJSONRPCNotification(message) && message.method === 'notifications/cancelled') {
        cancellationSignalAborted = options?.signal?.aborted;
        if (options?.retainWork === undefined) throw new Error('missing cancellation scope');
        void options.retainWork(() => cancellation.promise);
        return Promise.resolve(new Response(null, { status: 202 }));
      }
      if (isJSONRPCRequest(message) && message.params?.['name'] === 'hold') {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            options?.signal?.addEventListener(
              'abort',
              () => {
                controller.close();
              },
              { once: true },
            );
          },
        });
        entered.resolve();
        return Promise.resolve(
          new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
        );
      }
      return Promise.resolve(jsonReply(requestId(message), textResult));
    });
    const connection = await openHttpConnection('http', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      const call = connection.callTool('hold', {}, abort.signal, host.options);
      const outcome = call.catch((error: unknown) => error);
      await entered.promise;
      abort.abort();
      expect(await outcome).toMatchObject({ name: 'McpAbortedError' });
      expect((await connection.callTool('echo', {})).content).toEqual(textResult.content);
      await tick();
      expect(cancellationSignalAborted).toBe(false);
      host.observe();
      await tick();
      expect(host.complete()).toBe(false);
      cancellation.resolve();
      await Promise.all(host.admitted);
      await tick();
      expect(host.complete()).toBe(true);
      expect(
        fixture.sent.filter(
          ({ message }) => isJSONRPCRequest(message) && message.method === 'initialize',
        ),
      ).toHaveLength(1);
    } finally {
      cancellation.resolve();
      await connection.close();
    }
  });

  it.each(['ping', 'unknown/method'])(
    'owns the SDK server %s reply independently of the tools/call response',
    async (method) => {
      const native = deferred<void>();
      const host = parent();
      let replies = 0;
      const fixture = wire(({ message, options }) => {
        if (!isJSONRPCRequest(message)) {
          replies += 1;
          if (options?.retainWork === undefined) throw new Error('missing server reply scope');
          void options.retainWork(() => native.promise);
          return Promise.resolve(new Response(null, { status: 202 }));
        }
        // The peer may reuse an outgoing ID in the opposite direction; it grants no outgoing authority.
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'data: ' +
                  JSON.stringify({ jsonrpc: '2.0', id: message.id, method }) +
                  '\n\n' +
                  'data: ' +
                  JSON.stringify({ jsonrpc: '2.0', id: message.id, result: textResult }) +
                  '\n\n',
              ),
            );
            controller.close();
          },
        });
        return Promise.resolve(
          new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
        );
      });
      const connection = await openHttpConnection('http', {
        url: 'https://offline.example/mcp',
        fetch: fixture.fetch,
      });
      try {
        expect((await connection.callTool('echo', {}, undefined, host.options)).content).toEqual(
          textResult.content,
        );
        await tick();
        expect(replies).toBe(1);
        host.observe();
        await tick();
        expect(host.complete()).toBe(false);
        native.resolve();
        await Promise.all(host.admitted);
        await tick();
        expect(host.complete()).toBe(true);
      } finally {
        native.resolve();
        await connection.close();
      }
    },
  );

  it('same-tick retirement before SDK headers forbids ordinary POST while cancellation remains owned', async () => {
    const host = parent();
    const abort = new AbortController();
    const methods: string[] = [];
    const fixture = wire(({ message }) => {
      if ('method' in message) methods.push(message.method);
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    const connection = await openHttpConnection('http', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      const call = connection.callTool('echo', {}, abort.signal, host.options);
      const outcome = call.catch((error: unknown) => error);
      abort.abort();
      expect(await outcome).toMatchObject({ name: 'McpAbortedError' });
      await Promise.all(host.admitted);
      await tick();
      expect(methods).toEqual(['notifications/cancelled']);
    } finally {
      await connection.close();
    }
  });
  it.each([
    {
      label: 'ordinary',
      task: false,
      id: 'cancelled-peer',
      cancelId: 'cancelled-peer',
      reason: 'cancelled',
      replies: 0,
    },
    {
      label: 'task refusal',
      task: true,
      id: 'cancelled-peer',
      cancelId: 'cancelled-peer',
      reason: 'cancelled',
      replies: 0,
    },
    {
      label: 'zero ID ignored by SDK',
      task: true,
      id: 0,
      cancelId: 0,
      reason: 'cancelled',
      replies: 1,
    },
    {
      label: 'empty ID ignored by SDK',
      task: true,
      id: '',
      cancelId: '',
      reason: 'cancelled',
      replies: 1,
    },
    {
      label: 'missing ID ignored by SDK',
      task: true,
      id: 'queued-peer',
      cancelId: undefined,
      reason: 'cancelled',
      replies: 1,
    },
    {
      label: 'unmatched ID leaves another reply live',
      task: true,
      id: 'queued-peer',
      cancelId: 'other-peer',
      reason: 'cancelled',
      replies: 1,
    },
    {
      label: 'malformed cancellation ignored by SDK',
      task: true,
      id: 'cancelled-peer',
      cancelId: 'cancelled-peer',
      reason: 7,
      replies: 1,
    },
  ])(
    'peer $label cancellation releases only its queued reply while the session stays usable',
    async ({ task, id, cancelId, reason, replies: expectedReplies }) => {
      const host = parent();
      let replies = 0;
      let calls = 0;
      const fixture = wire(({ message }) => {
        if (!isJSONRPCRequest(message)) {
          replies += 1;
          return Promise.resolve(new Response(null, { status: 202 }));
        }
        calls += 1;
        if (calls > 1) return Promise.resolve(jsonReply(message.id, textResult));
        const messages: JSONRPCMessage[] = [
          {
            jsonrpc: '2.0',
            id,
            method: 'ping',
            ...(task ? { params: { task: { ttl: 1000 } } } : {}),
          },
          {
            jsonrpc: '2.0',
            method: 'notifications/cancelled',
            params: { requestId: cancelId, reason },
          },
          { jsonrpc: '2.0', id: message.id, result: textResult },
        ];
        const bytes = new TextEncoder().encode(
          messages.map((entry) => 'data: ' + JSON.stringify(entry) + '\n\n').join(''),
        );
        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(bytes);
                controller.close();
              },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        );
      });
      const connection = await openHttpConnection('http', {
        url: 'https://offline.example/mcp',
        fetch: fixture.fetch,
      });
      try {
        expect((await connection.callTool('echo', {}, undefined, host.options)).content).toEqual(
          textResult.content,
        );
        host.observe();
        await tick();
        expect(host.complete()).toBe(true);
        expect(replies).toBe(expectedReplies);
        expect((await connection.callTool('echo', {})).content).toEqual(textResult.content);
        expect(calls).toBe(2);
        await connection.close();
      } finally {
        // A failed original ghost-reservation assertion must stay a semantic failure, not
        // turn into a timeout by awaiting the known unresolved close in test cleanup.
        if (host.complete()) await connection.close();
      }
    },
  );
});

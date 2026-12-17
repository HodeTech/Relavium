import { describe, expect, it, vi } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import {
  ErrorCode,
  JSONRPCMessageSchema,
  isJSONRPCRequest,
  isJSONRPCNotification,
  type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js';
import { openHttpConnection, startMcpClient, type HttpServerSpec } from './index.js';
import { McpDiscoveryStateError } from './errors.js';
import { INGRESS_BOUNDS } from './ingress-bounds.js';
import { MAX_DEPTH, MAX_NODES } from './schema-compiler.js';
import { sdkOutputValidator } from './sdk-output-validator.js';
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
  const refusal = {
    name: 'McpDiscoveryStateError',
    reason: 'unsupported_output',
    serverId: 'fixture',
    message:
      'MCP discovery stopped for this group. Remove unsupported or oversized tool output schemas on "fixture" or disable that server.',
  };
  const read = {
    name: 'read',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object', properties: { count: { type: 'number' } } },
  };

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
    { pattern: ['private'] },
    { patternProperties: null },
    { format: ['private'] },
    { id: 'private' },
    { dependentRequired: { $id: 'private' } },
    { type: 'object', $ref: '#/properties/value/type' },
    { $ref: '#/properties/value' },
    {
      $ref: '#/properties/value/definitions/a',
      definitions: { a: { $ref: '#/properties/value' } },
    },
    { $ref: '#/properties/value/const', const: { pattern: 'private' } },
    { $ref: '#/properties/value/examples/0', examples: [{ format: 'regex' }] },
    {
      $ref: '#/properties/value/%70roperties',
      properties: { patternProperties: { type: 'string' } },
    },
    { $ref: '#/properties/value/default', default: { $async: true } },
    {
      $ref: '#/properties/value/default/child',
      default: { $id: 'private', child: { type: 'string' } },
    },
    { $ref: '#/properties/value/default/%2', default: {} },
    ...['\u2028', '\u2029', '\ud800', '\udfff'].map((suffix) => ({
      $ref: '#/properties/value/default/a' + suffix,
      default: { a: { type: 'number' }, ['a' + suffix]: true, 'a\ufffd': true },
    })),
    ...['allOf', 'anyOf', 'oneOf'].map((keyword) => ({
      [keyword]: [{ $ref: '#/properties/value' }],
    })),
    { not: { $ref: '#/properties/value' } },
    { if: { type: 'object' }, then: { $ref: '#/properties/value' } },
    { dependencies: { name: { $ref: '#/properties/value' } } },
    ...['#', '#/'].map((suffix) => ({
      $ref: '#/properties/value/default/a' + suffix,
      default: { a: { type: 'number' }, 'a#': { type: 'string', '': { type: 'string' } } },
    })),
    { $ref: '#/properties/value/enum/0', enum: [{ patternProperties: {} }] },
    {
      $ref: '#/properties/value/x',
      x: { $ref: '#/properties/value/const' },
      const: { pattern: 'private' },
    },
    { $ref: '#/properties/value/missing' },
    { type: 'string', description: 'é'.repeat(2049) },
    { type: 'string', format: 'unsupported-server-format' },
    { type: 'string', pattern: 'abc' },
    { type: 'array', items: { type: 'string', format: 'regex' } },
    { type: 'object', patternProperties: { abc: { type: 'string' } } },
    { $ref: 'https://example.invalid/schema' },
    { $ref: 'http://json-schema.org/draft-07/schema#' },
    { type: 'string', description: 'x'.repeat(4097) },
    {
      type: 'object',
      $ref: '#/properties/value/properties',
      properties: { patternProperties: { type: 'string' } },
    },
    { type: 'string', enum: Array.from({ length: 2001 }, (_, i) => String(i)) },
    { $id: 'https://example.invalid/schema', type: 'number' },
  ])('refuses a nested output assertion before SDK compilation (%#)', async (nested) => {
    const connection = await openWithOutput({ type: 'object', properties: { value: nested } });
    const compile = vi.spyOn(AjvJsonSchemaValidator.prototype, 'getValidator');
    try {
      await expect(connection.listTools()).rejects.toMatchObject(refusal);
      expect(compile).not.toHaveBeenCalled();
    } finally {
      compile.mockRestore();
      await connection.close();
    }
  });

  it('refuses validation outside an owned discovery walk', () => {
    expect(() => sdkOutputValidator.getValidator({ type: 'object' })).toThrow(
      McpDiscoveryStateError,
    );
  });

  it.each([
    { type: 'invalid-private' },
    { type: 'object', properties: { private: { type: 'invalid-private' } } },
  ])('normalizes SDK parsing and compilation errors without server data (%#)', async (schema) => {
    const connection = await openWithOutput(schema);
    try {
      const listing = connection.listTools();
      await expect(listing).rejects.toMatchObject(refusal);
      await expect(listing).rejects.not.toHaveProperty('cause');
    } finally {
      await connection.close();
    }
  });

  it('refuses ambiguous tool validators instead of replacing one by name', async () => {
    const fixture = wire(({ message }) =>
      Promise.resolve(
        jsonReply(requestId(message), {
          tools: [read, { ...read, outputSchema: { type: 'object' } }],
        }),
      ),
    );
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await expect(connection.listTools()).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        serverId: 'fixture',
        reason: 'duplicate_tool',
      });
    } finally {
      await connection.close();
    }
  });

  it.each([
    {
      label: 'depth',
      create: (delta: number) => {
        let nested: object = { type: 'object' };
        for (let i = 1; i < MAX_DEPTH * 2 + delta; i++) nested = { type: 'object', items: nested };
        return nested;
      },
    },
    ...['a', 'é'].map((char) => ({
      label: 'key ' + char,
      create: (delta: number) => ({
        type: 'object',
        properties: {
          [char.repeat(INGRESS_BOUNDS.schemaPropertyNameBytes / Buffer.byteLength(char)) +
          'a'.repeat(delta)]: { type: 'string' },
        },
      }),
    })),
  ])('checks the exact $label bound before invoking the compiler', async ({ create }) => {
    for (const delta of [0, 1]) {
      const connection = await openWithOutput({ ...create(delta) });
      const compile = vi.spyOn(AjvJsonSchemaValidator.prototype, 'getValidator');
      try {
        if (delta) {
          await expect(connection.listTools()).rejects.toMatchObject(refusal);
          expect(compile).not.toHaveBeenCalled();
        } else {
          await expect(connection.listTools()).resolves.toHaveLength(1);
          expect(compile).toHaveBeenCalledTimes(1);
        }
      } finally {
        compile.mockRestore();
        await connection.close();
      }
    }
  });

  it.each(['validators', 'entries', 'bytes'] as const)(
    'charges %s across two pages and resets the budget on refresh',
    async (bound) => {
      let overflow = false;
      const fixture = wire(({ message }) => {
        if (!isJSONRPCRequest(message)) throw new Error('expected request');
        const second = message.params?.['cursor'] === 'next';
        const extra = second && overflow ? 1 : 0;
        const count = bound === 'validators' ? (second ? (overflow ? 100 : 56) : 200) : 1;
        const outputSchema =
          bound === 'entries'
            ? {
                type: 'object',
                examples: Array.from({ length: MAX_NODES / 2 - 2 + extra }, () => 1),
              }
            : bound === 'bytes'
              ? {
                  type: 'object',
                  examples: Array.from({ length: 127 + extra * 2 }, () => 'é'.repeat(2048)),
                }
              : { type: 'object' };
        const tools = Array.from({ length: count }, (_, i) => ({
          ...read,
          name: (second ? 'last' : 'first') + String(i),
          outputSchema,
        }));
        return Promise.resolve(
          jsonReply(message.id, second ? { tools } : { tools, nextCursor: 'next' }),
        );
      });
      const connection = await openHttpConnection('fixture', {
        url: 'https://offline.example/mcp',
        fetch: fixture.fetch,
      });
      try {
        const expected = bound === 'validators' ? 256 : 2;
        await expect(connection.listTools()).resolves.toHaveLength(expected);
        overflow = true;
        await expect(connection.listTools()).rejects.toMatchObject(refusal);
        overflow = false;
        await expect(connection.listTools()).resolves.toHaveLength(expected);
      } finally {
        await connection.close();
      }
    },
  );

  it('refuses an output schema whose JSON escapes take it over the walk limit', async () => {
    const connection = await openWithOutput({
      type: 'object',
      examples: Array.from({ length: 129 }, () => '"'.repeat(4096)),
    });
    const compile = vi.spyOn(AjvJsonSchemaValidator.prototype, 'getValidator');
    try {
      await expect(connection.listTools()).rejects.toMatchObject(refusal);
      expect(compile).not.toHaveBeenCalled();
    } finally {
      compile.mockRestore();
      await connection.close();
    }
  });

  it('retains both pages of validators and required-task metadata, then replaces them on refresh', async () => {
    let refresh = false;
    let result: object = textResult;
    let calls = 0;
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      if (message.method === 'tools/list') {
        if (refresh)
          return Promise.resolve(
            jsonReply(message.id, { tools: [{ name: 'read', inputSchema: read.inputSchema }] }),
          );
        return Promise.resolve(
          jsonReply(
            message.id,
            message.params?.['cursor'] === 'next'
              ? { tools: [{ ...read, name: 'last' }] }
              : {
                  tools: [read, { ...read, name: 'task', execution: { taskSupport: 'required' } }],
                  nextCursor: 'next',
                },
          ),
        );
      }
      calls++;
      return Promise.resolve(jsonReply(message.id, result));
    });
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await expect(connection.listTools()).resolves.toHaveLength(3);
      await expect(connection.callTool('task', {})).rejects.toMatchObject({
        code: ErrorCode.InvalidRequest,
      });
      expect(calls).toBe(0);
      for (const name of ['read', 'last']) {
        result = textResult;
        await expect(connection.callTool(name, {})).rejects.toMatchObject({
          code: ErrorCode.InvalidRequest,
        });
        result = { ...textResult, isError: true };
        await expect(connection.callTool(name, {})).resolves.toMatchObject({ isError: true });
        result = { ...textResult, structuredContent: { count: 'bad' } };
        const revision = connection.discoveryIdentity?.()?.toolListRevision;
        await expect(connection.callTool(name, {})).rejects.toMatchObject({
          code: ErrorCode.InvalidParams,
        });
        expect(connection.discoveryIdentity?.()?.toolListRevision).not.toBe(revision);
        result = { ...result, isError: true };
        await expect(connection.callTool(name, {})).rejects.toMatchObject({
          code: ErrorCode.InvalidParams,
        });
        result = { ...textResult, structuredContent: { count: 1 } };
        await expect(connection.callTool(name, {})).resolves.toMatchObject(textResult);
      }
      refresh = true;
      await connection.listTools();
      result = textResult;
      await expect(connection.callTool('read', {})).resolves.toMatchObject(textResult);
      expect(calls).toBe(11);
    } finally {
      await connection.close();
    }
  });

  it('allows literal data and ordinary field names beside a recursive local pointer', async () => {
    const connection = await openWithOutput({
      type: 'object',
      $async: false,
      dependentRequired: { pattern: ['patternProperties'] },
      properties: {
        pattern: { type: 'string' },
        patternProperties: { $ref: '#' },
        email: { type: 'string', format: 'email' },
        payload: {
          const: { pattern: 'data' },
          enum: [{ patternProperties: true }],
          default: { pattern: 'data' },
          examples: [{ format: 'regex', pattern: 'data' }],
        },
      },
    });
    try {
      await expect(connection.listTools()).resolves.toHaveLength(1);
      await expect(connection.callTool('read', {})).resolves.toMatchObject(textResult);
    } finally {
      await connection.close();
    }
  });

  it('shares failure across overlapping walks until a new listing succeeds', async () => {
    const started = deferred<string | number>();
    const reply = deferred<Response>();
    let listings = 0;
    let calls = 0;
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      if (message.method === 'tools/list') {
        listings++;
        if (listings === 1) {
          started.resolve(message.id);
          return reply.promise;
        }
        const outputSchema =
          listings === 2 ? { type: 'object', pattern: 'bad' } : read.outputSchema;
        return Promise.resolve(jsonReply(message.id, { tools: [{ ...read, outputSchema }] }));
      }
      calls++;
      return Promise.resolve(
        jsonReply(message.id, { ...textResult, structuredContent: { count: 1 } }),
      );
    });
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      const first = connection.listTools();
      const id = await started.promise;
      await expect(connection.listTools()).rejects.toMatchObject(refusal);
      reply.resolve(jsonReply(id, { tools: [read] }));
      await expect(first).resolves.toHaveLength(1);
      await expect(connection.callTool('read', {})).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        serverId: 'fixture',
        reason: 'failed',
      });
      expect(calls).toBe(0);
      await connection.listTools();
      await expect(connection.callTool('read', {})).resolves.toMatchObject(textResult);
      expect(calls).toBe(1);
    } finally {
      await connection.close();
    }
  });

  it.each([true, false, { type: 'string' }])(
    'counts the last edge in a local reference chain ending in %j',
    async (terminal) => {
      for (const length of [32, 33]) {
        const definitions = Object.fromEntries(
          Array.from({ length }, (_, index) => [
            'n' + index,
            index === length - 1 ? terminal : { $ref: '#/definitions/n' + (index + 1) },
          ]),
        );
        const connection = await openWithOutput({
          type: 'object',
          definitions,
          properties: { value: { $ref: '#/definitions/n0' } },
        });
        try {
          if (length === 32) await expect(connection.listTools()).resolves.toHaveLength(1);
          else await expect(connection.listTools()).rejects.toMatchObject(refusal);
        } finally {
          await connection.close();
        }
      }
    },
  );

  it('accepts a local pointer to an inspected definition', async () => {
    const connection = await openWithOutput({
      type: 'object',
      definitions: {
        'value/with~escapes': { type: 'string' },
        allow: true,
        'a#': true,
        'a\u2028': true,
        'a\u{1f680}': true,
      },
      properties: {
        pattern: { $ref: '#/definitions/value~1with~0escapes' },
        $id: { $ref: '#/definitions/allow' },
        hash: { $ref: '#/definitions/a%23' },
        separator: { $ref: '#/definitions/a%E2%80%A8' },
        pair: { $ref: '#/definitions/a\u{1f680}' },
      },
    });
    try {
      expect(await connection.listTools()).toHaveLength(1);
      expect((await connection.callTool('read', {})).content).toEqual(textResult.content);
    } finally {
      await connection.close();
    }
  });

  it('blocks calls after a partial validator rebuild until successful rediscovery', async () => {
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
      await expect(connection.listTools()).rejects.toMatchObject(refusal);
      await expect(connection.callTool('read', {})).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        serverId: 'fixture',
        reason: 'failed',
      });
      await expect(connection.callTool('first', {})).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        serverId: 'fixture',
        reason: 'failed',
      });
      expect(calls).toBe(0);
      rejectListing = false;
      await connection.listTools();
      await expect(connection.callTool('read', {})).rejects.toThrow(/structured|schema/i);
      expect(calls).toBe(1);
    } finally {
      await connection.close();
    }
  });

  it('requires initial discovery even for a tool with no output schema', async () => {
    let calls = 0;
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      if (message.method === 'tools/list')
        return Promise.resolve(
          jsonReply(message.id, { tools: [{ name: 'read', inputSchema: read.inputSchema }] }),
        );
      calls++;
      return Promise.resolve(jsonReply(message.id, textResult));
    });
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await expect(connection.callTool('read', {})).rejects.toBeInstanceOf(McpDiscoveryStateError);
      expect(calls).toBe(0);
      await connection.listTools();
      await expect(connection.callTool('read', {})).resolves.toMatchObject(textResult);
      expect(calls).toBe(1);
    } finally {
      await connection.close();
    }
  });

  it.each(['schema', 'task', 'plain'])(
    'rejects duplicate tool names across discovery pages (%s)',
    async (kind) => {
      const plain = { name: read.name, inputSchema: read.inputSchema };
      const second =
        kind === 'schema'
          ? read
          : kind === 'task'
            ? { ...plain, execution: { taskSupport: 'required' } }
            : plain;
      const fixture = wire(({ message }) => {
        if (!isJSONRPCRequest(message) || message.method !== 'tools/list')
          throw new Error('expected listing');
        return Promise.resolve(
          jsonReply(
            message.id,
            message.params?.['cursor'] === 'next'
              ? { tools: [second] }
              : { tools: [plain], nextCursor: 'next' },
          ),
        );
      });
      const connection = await openHttpConnection('fixture', {
        url: 'https://offline.example/mcp',
        fetch: fixture.fetch,
      });
      try {
        await expect(connection.listTools()).rejects.toMatchObject({
          name: 'McpDiscoveryStateError',
          reason: 'duplicate_tool',
        });
        await expect(connection.callTool('read', {})).rejects.toMatchObject({
          name: 'McpDiscoveryStateError',
          reason: 'failed',
        });
      } finally {
        await connection.close();
      }
    },
  );

  it('does not invalidate a new listing when an older validator rejects a late reply', async () => {
    const started = deferred<string | number>();
    const reply = deferred<Response>();
    let refreshed = false;
    const result = { ...textResult, structuredContent: { count: 'one' } };
    const fixture = wire(({ message }) => {
      if (!isJSONRPCRequest(message)) throw new Error('expected request');
      if (message.method === 'tools/list') {
        const current = refreshed
          ? { ...read, outputSchema: { type: 'object', properties: { count: { type: 'string' } } } }
          : read;
        return Promise.resolve(jsonReply(message.id, { tools: [current] }));
      }
      if (refreshed) return Promise.resolve(jsonReply(message.id, result));
      started.resolve(message.id);
      return reply.promise;
    });
    const connection = await openHttpConnection('fixture', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await connection.listTools();
      const old = connection.callTool('read', {});
      const id = await started.promise;
      refreshed = true;
      await connection.listTools();
      const identity = connection.discoveryIdentity?.();
      reply.resolve(jsonReply(id, result));
      await expect(old).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        reason: 'changed',
      });
      expect(connection.discoveryIdentity?.()).toEqual(identity);
      await expect(connection.callTool('read', {})).resolves.toMatchObject(textResult);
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
      await expect(connection.callTool('read', {})).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        serverId: 'fixture',
        reason: 'pending',
      });
      await refresh;
      reply.resolve(jsonReply(id, textResult));
      await expect(call).rejects.toMatchObject({
        name: 'McpDiscoveryStateError',
        serverId: 'fixture',
        reason: 'changed',
      });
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

// Lifetime fixtures exercise calls after an ordinary text-only listing.
function callWire(onCall: (send: Send) => Promise<Response>) {
  return wire((send) => {
    const { message } = send;
    if (isJSONRPCRequest(message) && message.method === 'tools/list')
      return Promise.resolve(
        jsonReply(message.id, {
          tools: ['lookup', 'echo', 'hold'].map((name) => ({
            name,
            inputSchema: { type: 'object' },
          })),
        }),
      );
    return onCall(send);
  });
}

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
      const fixture = callWire(() => {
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
        await connection.listTools();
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
    const fixture = callWire(() => {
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
      await connection.listTools();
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
    const fixture = callWire(({ message, options }) => {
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
      await connection.listTools();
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
    const fixture = callWire(({ message, options }) => {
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
      await connection.listTools();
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
      const fixture = callWire(({ message, options }) => {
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
        await connection.listTools();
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
    const fixture = callWire(({ message }) => {
      if ('method' in message) methods.push(message.method);
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    const connection = await openHttpConnection('http', {
      url: 'https://offline.example/mcp',
      fetch: fixture.fetch,
    });
    try {
      await connection.listTools();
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
      const fixture = callWire(({ message }) => {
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
        await connection.listTools();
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

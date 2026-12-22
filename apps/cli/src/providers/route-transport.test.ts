import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { nodeEgressDeps, type EgressDeps, type HopResponse } from '@relavium/db';
import {
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
} from '@relavium/shared/provider-definition';

import { createProviderRouteTransport, ProviderRouteDiagnosticsError } from './route-transport.js';

const diagnostics = vi.hoisted(() => new Set<string>());
vi.mock('node:util', async (original) => {
  const util = await original<typeof import('node:util')>();
  return {
    ...util,
    debuglog: (section: string, callback?: Parameters<typeof util.debuglog>[1]) => {
      const logger = util.debuglog(section, callback);
      Object.defineProperty(logger, 'enabled', { get: () => diagnostics.has(section) });
      return logger;
    },
  };
});

function coordinates(
  baseUrl = 'https://relay.example.com/v1',
  mode: 'api-key' | 'none' = 'api-key',
) {
  const parsed = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'fixture-relay',
    name: 'Fixture relay',
    protocol: 'openai-chat',
    base_url: baseUrl,
    auth: { mode },
  });
  const route = providerRouteCoordinates(parsed, 'default');
  if (route === undefined) throw new Error('Missing fixture route.');
  return route;
}

function fakeTransport(
  options: { readonly address?: string; readonly response?: HopResponse } = {},
) {
  const bytes = new TextEncoder().encode('{"data":[]}');
  const defaultResponse = {
    status: 200,
    location: undefined,
    headers: { 'content-type': 'application/json' },
    body: {
      async *[Symbol.asyncIterator]() {
        yield await Promise.resolve(bytes);
      },
    },
    dispose: vi.fn(),
  };
  return {
    resolveHost: vi.fn<EgressDeps['resolveHost']>(() =>
      Promise.resolve([options.address ?? '93.184.216.34']),
    ),
    openConnection: vi.fn<EgressDeps['openConnection']>(() =>
      Promise.resolve(options.response ?? defaultResponse),
    ),
  };
}

describe('reviewed provider HTTP transport', () => {
  it('refuses plaintext credentials even on an exact loopback destination', () => {
    const readCredential = vi.fn(() => Promise.resolve('synthetic-key'));
    expect(() =>
      createProviderRouteTransport({
        route: coordinates('http://127.0.0.1:4000/v1'),
        operations: [{ method: 'GET', path: '/models' }],
        assertCurrent: () => undefined,
        readCredential,
      }),
    ).toThrow(/approved provider route/);
    expect(readCredential).not.toHaveBeenCalled();
  });

  it.each(['http', 'stream'])(
    'refuses authenticated native traffic with %s debugging',
    async (category) => {
      const readCredential = vi.fn(() => Promise.resolve('synthetic-fixture-key'));
      const enteredConnection = vi.fn();
      const transport = createProviderRouteTransport({
        route: coordinates('https://127.0.0.1:4000/v1'),
        operations: [{ method: 'GET', path: '/models' }],
        assertCurrent: () => undefined,
        readCredential,
        startConnection: (_signal, start) => {
          enteredConnection();
          return start();
        },
      });
      diagnostics.add(category);
      try {
        await expect(transport('https://127.0.0.1:4000/v1/models')).rejects.toBeInstanceOf(
          ProviderRouteDiagnosticsError,
        );
        expect(readCredential).not.toHaveBeenCalled();
        expect(enteredConnection).not.toHaveBeenCalled();
      } finally {
        diagnostics.delete(category);
      }
    },
  );

  it('uses the pinned native address for a named fixture without resolving its name again', async () => {
    const server = createServer((request, response) => {
      response.end(request.headers.host);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('Missing fixture.');
      const hostname = 'native-fixture.invalid';
      const origin = `http://${hostname}:${address.port}`;
      const hop = await nodeEgressDeps.openConnection(
        {
          url: origin + '/models',
          hostname,
          pinnedIp: '127.0.0.1',
          scheme: 'http',
          port: address.port,
          method: 'GET',
        },
        AbortSignal.timeout(1_000),
      );
      try {
        const chunks: Uint8Array[] = [];
        for await (const part of hop.body) chunks.push(part);
        expect(Buffer.concat(chunks).toString()).toBe(`${hostname}:${address.port}`);
      } finally {
        hop.dispose();
      }
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });
  it('pins the approved hop and attaches only the bound header after validation', async () => {
    const deps = fakeTransport();
    const observations: string[] = [];
    deps.resolveHost.mockImplementation(() => {
      observations.push('resolve');
      return Promise.resolve(['93.184.216.34']);
    });
    const readCredential = vi.fn(() => {
      observations.push('credential');
      return Promise.resolve('synthetic-key');
    });
    const transport = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'GET', path: '/models', queryKeys: ['cursor'] }],
        assertCurrent: () => {
          observations.push('verify');
        },
        readCredential,
      },
      deps,
    );
    const protectResponseCredential = vi.fn();
    const response = await transport(
      'https://relay.example.com/v1/models?cursor=second',
      { headers: { accept: 'application/json', cookie: 'never', authorization: 'unbound' } },
      { protectResponseCredential },
    );
    expect(protectResponseCredential).toHaveBeenCalledWith('synthetic-key');
    expect(await response.text()).toBe('{"data":[]}');
    expect(observations).toEqual(['verify', 'resolve', 'verify', 'credential', 'verify']);
    expect(deps.openConnection.mock.calls[0]?.[0]).toMatchObject({
      hostname: 'relay.example.com',
      pinnedIp: '93.184.216.34',
      method: 'GET',
      headers: { accept: 'application/json', 'api-key': 'synthetic-key' },
    });
    expect(Object.keys(deps.openConnection.mock.calls[0]?.[0].headers ?? {}).sort()).toEqual([
      'accept',
      'api-key',
    ]);
  });

  it('refuses unmatched paths and unsafe address answers before credential access', async () => {
    const deps = fakeTransport({ address: '127.0.0.1' });
    const readCredential = vi.fn(() => Promise.resolve('synthetic-key'));
    const transport = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'GET', path: '/models' }],
        assertCurrent: () => undefined,
        readCredential,
      },
      deps,
    );
    for (const url of [
      'https://other.example.com/v1/models',
      'https://relay.example.com/v2/models',
      'https://relay.example.com/v1/models?cursor=unapproved',
    ]) {
      await expect(transport(url)).rejects.toThrow(/approved provider route/u);
    }
    expect(deps.resolveHost).not.toHaveBeenCalled();
    await expect(transport('https://relay.example.com/v1/models')).rejects.toThrow(
      /private\/loopback/u,
    );
    expect(deps.openConnection).not.toHaveBeenCalled();
    expect(readCredential).not.toHaveBeenCalled();
  });

  it('disposes redirects without opening a second hop', async () => {
    const dispose = vi.fn();
    const deps = fakeTransport({
      response: {
        status: 302,
        location: 'https://other.example.com/v1/models',
        headers: { location: 'https://other.example.com/v1/models' },
        body: {
          async *[Symbol.asyncIterator]() {
            yield await Promise.reject(new Error('redirect body must stay unread'));
          },
        },
        dispose,
      },
    });
    const transport = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'GET', path: '/models' }],
        assertCurrent: () => undefined,
        readCredential: () => Promise.resolve('synthetic-key'),
      },
      deps,
    );
    await expect(transport('https://relay.example.com/v1/models')).rejects.toThrow(
      /may not redirect/u,
    );
    expect(deps.openConnection).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('admits an exact TLS intranet set and rejects a changed DNS answer before reading credentials', async () => {
    const deps = fakeTransport({ address: 'fd12:0:0:0:0:0:0:9' });
    const readCredential = vi.fn(() => Promise.resolve('synthetic-key'));
    const transport = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'GET', path: '/models' }],
        intranetAddresses: ['fd12::9'],
        assertCurrent: () => undefined,
        readCredential,
      },
      deps,
    );
    const endpoint = 'https://relay.example.com/v1/models';
    const response = await transport(endpoint);
    expect(await response.json()).toEqual({ data: [] });
    expect(deps.openConnection.mock.calls[0]?.[0]).toMatchObject({
      scheme: 'https',
      hostname: 'relay.example.com',
      pinnedIp: 'fd12:0:0:0:0:0:0:9',
    });
    deps.resolveHost.mockResolvedValue(['fd12::9', 'fd12::10']);
    await expect(transport(endpoint)).rejects.toThrow(/approved provider route/u);
    expect(readCredential).toHaveBeenCalledOnce();
    expect(deps.openConnection).toHaveBeenCalledOnce();
  });

  it('keeps a route concurrency permit while a cancelled connection is still owed', async () => {
    const deps = fakeTransport();
    const native = deps.openConnection.getMockImplementation();
    if (native === undefined) throw new Error('Missing connection fixture.');
    let release: () => void = () => undefined;
    let started: () => void = () => undefined;
    const admitted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const closed = new Promise<void>((resolve) => {
      release = resolve;
    });
    deps.openConnection.mockImplementationOnce(async (...args) => {
      started();
      await closed;
      return native(...args);
    });
    const transport = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'GET', path: '/models' }],
        assertCurrent: () => undefined,
        readCredential: () => Promise.resolve('synthetic-key'),
        limits: { maxConcurrency: 1 },
      },
      deps,
    );
    const controller = new AbortController();
    const endpoint = 'https://relay.example.com/v1/models';
    const first = transport(endpoint, { signal: controller.signal });
    const cancelled = expect(first).rejects.toThrow(/cancelled/u);
    try {
      await admitted;
      controller.abort();
      await cancelled;
      await expect(transport(endpoint)).rejects.toThrow(/route is busy/u);
      expect(deps.openConnection).toHaveBeenCalledOnce();
    } finally {
      release();
    }
    await vi.waitFor(async () => {
      const response = await transport(endpoint);
      expect(await response.json()).toEqual({ data: [] });
    });
  });

  it('queues generation in order, drops cancelled waiters and rechecks before DNS', async () => {
    const deps = fakeTransport();
    const entered: string[] = [];
    const send = (label: string, signal?: AbortSignal) => {
      const route = createProviderRouteTransport(
        {
          route: coordinates(),
          operations: [{ method: 'POST', path: '/chat/completions' }],
          waitForCapacity: true,
          limits: { maxConcurrency: 1 },
          assertCurrent: () => {
            if (!entered.includes(label)) entered.push(label);
            if (label === 'withdrawn') throw new Error('withdrawn');
          },
          readCredential: () => Promise.resolve('synthetic-key'),
        },
        deps,
      );
      return route('https://relay.example.com/v1/chat/completions', {
        method: 'POST',
        body: '{}',
        signal: signal ?? null,
      });
    };
    const first = await send('first');
    const controller = new AbortController();
    const second = send('second');
    const cancelled = expect(send('cancel', controller.signal)).rejects.toThrow(/cancelled/u);
    const withdrawn = expect(send('withdrawn')).rejects.toThrow();
    const last = send('last');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(entered).toEqual(['first']);
    expect(deps.resolveHost).toHaveBeenCalledOnce();
    controller.abort();
    await cancelled;
    await first.text();
    await (await second).text();
    await withdrawn;
    await (await last).text();
    expect(entered).toEqual(['first', 'second', 'withdrawn', 'last']);
    expect(deps.openConnection).toHaveBeenCalledTimes(3);
    expect(deps.resolveHost).toHaveBeenCalledTimes(3);
  });

  it('bounds the generation queue and recovers every cancelled place', async () => {
    const deps = fakeTransport();
    const send = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'POST', path: '/chat/completions' }],
        waitForCapacity: true,
        limits: { maxConcurrency: 1 },
        assertCurrent: () => {},
        readCredential: () => Promise.resolve('synthetic-key'),
      },
      deps,
    );
    const url = 'https://relay.example.com/v1/chat/completions';
    const init = { method: 'POST', body: '{}' };
    const first = await send(url, init);
    const controllers = Array.from({ length: 16 }, () => new AbortController());
    const waiting = controllers.map(({ signal }) =>
      expect(send(url, { ...init, signal })).rejects.toThrow(/cancelled/u),
    );
    await expect(send(url, init)).rejects.toThrow(/route is busy/u);
    expect(deps.openConnection).toHaveBeenCalledOnce();
    for (const controller of controllers) controller.abort();
    await Promise.all(waiting);
    const next = send(url, init);
    await first.text();
    await (await next).text();
    expect(deps.openConnection).toHaveBeenCalledTimes(2);
  });

  it('keeps a real local no-key hop on its literal port and bounds streaming bytes and idle time', async () => {
    const observed: Array<{ authorization: string | undefined; url: string | undefined }> = [];
    const server = createServer((request, response) => {
      observed.push({ authorization: request.headers.authorization, url: request.url });
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if (request.url === '/v1/chat/completions?mode=stall') {
        response.flushHeaders();
      } else {
        response.end('one two three');
      }
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('Missing listener.');
      const origin = `http://127.0.0.1:${address.port}`;
      const readCredential = vi.fn(() => Promise.resolve('synthetic-key'));
      const transport = createProviderRouteTransport({
        route: coordinates(origin + '/v1', 'none'),
        operations: [{ method: 'POST', path: '/chat/completions', queryKeys: ['mode'] }],
        assertCurrent: () => undefined,
        readCredential,
        limits: { maxBytes: 8, idleMs: 45, deadlineMs: 1_000 },
      });
      const request = { method: 'POST', headers: { authorization: 'ambient' }, body: '{}' };
      const bounded = await transport(origin + '/v1/chat/completions', request);
      await expect(bounded.text()).rejects.toThrow(/configured limit/u);
      const stalled = await transport(origin + '/v1/chat/completions?mode=stall', request);
      await expect(stalled.text()).rejects.toThrow(/stopped arriving/u);
      expect(readCredential).not.toHaveBeenCalled();
      expect(observed).toEqual([
        { authorization: undefined, url: '/v1/chat/completions' },
        { authorization: undefined, url: '/v1/chat/completions?mode=stall' },
      ]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      });
    }
  });
});

it.each([undefined, 8 * 1024 * 1024])(
  'respects the explicit Responses wire ceiling %s',
  async (maxBytes) => {
    const size = 8 * 1024 * 1024 + 1;
    const deps = fakeTransport({
      response: {
        status: 200,
        location: undefined,
        headers: { 'content-type': 'text/event-stream' },
        body: {
          async *[Symbol.asyncIterator]() {
            yield await Promise.resolve(new Uint8Array(size));
          },
        },
        dispose: vi.fn(),
      },
    });
    const send = createProviderRouteTransport(
      {
        route: coordinates(),
        operations: [{ method: 'POST', path: '/responses' }],
        assertCurrent: () => undefined,
        readCredential: () => Promise.resolve('fixture-key'),
        ...(maxBytes === undefined ? {} : { limits: { maxBytes } }),
      },
      deps,
    );
    const response = await send('https://relay.example.com/v1/responses', {
      method: 'POST',
      body: '{}',
    });
    if (maxBytes === undefined) expect((await response.arrayBuffer()).byteLength).toBe(size);
    else await expect(response.arrayBuffer()).rejects.toThrow(/configured limit/u);
  },
);

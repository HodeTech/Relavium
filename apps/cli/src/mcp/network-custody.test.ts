import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { unwiredEffectJournal } from '@relavium/core';
import Database from 'better-sqlite3';
import { McpAuthorityDatabaseError, type EgressDeps } from '@relavium/db';
import { openHttpConnection, startMcpClient } from '@relavium/mcp';
import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';

import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import * as keychain from '../secrets/os-keychain.js';
import { inspectStdioSecret, writeStdioSecret } from './stdio-custody.js';
import { prepareMcpCredentialReview } from './credential-review.js';
import {
  prepareMcpRegistration,
  ConfigRevisionChangedError,
  McpRegistrationRestrictedError,
} from '../config/write.js';
import { operatorMcpRegistrationVersion } from './registration-version.js';
import { connectAgentMcp } from '../engine/mcp-servers.js';
import { readMcpRegistrations } from './registrations.js';
import { createMcpFetch, type McpFetchConfig } from '../engine/mcp-fetch.js';
import * as diagnostics from '../engine/native-http-diagnostics.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  approveMcpNetworkDestination,
  authorizeRegisteredMcpBearer,
  inspectMcpNetworkCredential,
  mcpNetworkAuthorization,
  provisionMcpNetworkCredential,
  readMcpNetworkTarget,
  readMcpWithdrawalTarget,
  withdrawMcpNetworkCredential,
} from './network-custody.js';

const endpoint = 'https://tools.example/mcp';
const name = 'remote';
const first = 'mcp-fixture-token-alpha';
const second = 'mcp-fixture-token-beta';

function nativeResponse(status: number, contentType: string, chunks: readonly string[]) {
  const dispose = vi.fn();
  return {
    status,
    location: undefined,
    headers: {
      'content-type': contentType,
      ...(chunks.length === 0 ? { 'content-length': '0' } : {}),
    },
    body: {
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) {
          await Promise.resolve();
          yield Buffer.from(chunk);
        }
      },
    },
    dispose,
  };
}

const sdkMessage = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.object({ name: z.string().optional() }).optional(),
});

async function withFixture<T>(
  operation: (fixture: Awaited<ReturnType<typeof makeFixture>>) => Promise<T> | T,
): Promise<T> {
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-custody-'));
  try {
    return await operation(await makeFixture(home));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

async function makeFixture(home: string) {
  await preparePermissionState();
  const context = { home, cwd: home };
  prepareMcpRegistration(context, {
    action: 'add',
    registration: {
      name,
      transport: 'http',
      url: endpoint,
      auth: { mode: 'bearer', secret: 'test' },
    },
  }).publish();
  const target = readMcpNetworkTarget(context, name);
  if (target === undefined) throw new Error('Missing test target.');
  const accounts = new Map<string, string>();
  const get = vi.fn((key: string) => accounts.get(key) ?? null);
  const set = vi.fn((key: string, value: string) => void accounts.set(key, value));
  const remove = vi.fn((key: string) => accounts.delete(key));
  const keychain = vi.fn<
    (service: string) => { get: typeof get; set: typeof set; delete: typeof remove }
  >(() => ({ get, set, delete: remove }));
  const approve = () => approveMcpNetworkDestination(context, target, status().mutationVersion);
  const provision = (value: string) =>
    provisionMcpNetworkCredential(
      context,
      target,
      value,
      status().mutationVersion,
      () => undefined,
      keychain,
    );
  const status = () => inspectMcpNetworkCredential(home, target);
  const openConnection = vi.fn<EgressDeps['openConnection']>(() =>
    Promise.resolve({
      status: 204,
      location: undefined,
      body: { async *[Symbol.asyncIterator]() {} },
      dispose: () => undefined,
    }),
  );
  const dial = (revision: string, config?: Pick<McpFetchConfig, 'transport' | 'maxMessageBytes'>) =>
    createMcpFetch({
      ...config,
      bearer: mcpNetworkAuthorization(context, target, revision, keychain),
      deps: { resolveHost: () => Promise.resolve(['93.184.216.34']), openConnection },
    });
  return {
    context,
    target,
    accounts,
    get,
    set,
    remove,
    keychain,
    approve,
    provision,
    status,
    dial,
    openConnection,
  };
}

describe.skipIf(process.platform === 'win32')(
  'MCP network custody and the validated HTTPS dial',
  () => {
    it.each([true, false])(
      'rechecks network authority after DNS and before key or native admission with Bearer %s',
      async (authenticated) => {
        await withFixture(async (f) => {
          f.approve();
          const { bindingVersion } = f.provision(first);
          const bearer = mcpNetworkAuthorization(f.context, f.target, bindingVersion, f.keychain);
          f.get.mockClear();
          let current = true;
          let withdraw = true;
          const admission = {
            home: f.context.home,
            server: name,
            endpoint,
            purpose: 'session' as const,
            assertCurrent() {
              expect(this.endpoint).toBe(endpoint);
              if (!current) throw new Error('withdrawn');
            },
          };
          const resolveHost = vi.fn(async () => {
            await Promise.resolve();
            if (withdraw) current = false;
            return ['93.184.216.34'];
          });
          const deps = { resolveHost, openConnection: f.openConnection };
          const fetch = createMcpFetch({ admission, deps, ...(authenticated ? { bearer } : {}) });
          const check = vi.fn();
          await expect(
            fetch(endpoint, { method: 'POST' }, { assertDispatch: check }),
          ).rejects.toThrow();
          expect(f.get).not.toHaveBeenCalled();
          expect(check).not.toHaveBeenCalled();
          expect(f.openConnection).not.toHaveBeenCalled();
          await expect(fetch(endpoint)).rejects.toThrow();
          expect(resolveHost).toHaveBeenCalledTimes(1);
          current = true;
          withdraw = false;
          await expect(fetch(endpoint + '/other')).rejects.toThrow();
          expect(resolveHost).toHaveBeenCalledTimes(1);
          await expect(
            fetch(endpoint, { method: 'POST' }, { assertDispatch: check }),
          ).resolves.toHaveProperty('status', 204);
          expect(check).toHaveBeenCalledWith(false);
          expect(f.openConnection).toHaveBeenCalledTimes(1);
          check.mockImplementationOnce(() => {
            throw new Error('call revoked');
          });
          await expect(
            fetch(endpoint, { method: 'POST' }, { assertDispatch: check }),
          ).rejects.toThrow();
          expect(f.openConnection).toHaveBeenCalledTimes(1);
        });
      },
    );
    it.each(['http', 'sse'] as const)(
      'fences %s infrastructure traffic and limits attachment checks to listings',
      async (transport) => {
        await withFixture(async (f) => {
          const open = vi.fn<EgressDeps['openConnection']>(() =>
            Promise.resolve(nativeResponse(204, 'text/plain', [])),
          );
          const current = vi.fn();
          const deps = {
            resolveHost: () => Promise.resolve(['93.184.216.34']),
            openConnection: open,
          };
          const fetch = createMcpFetch({
            transport,
            deps,
            admission: {
              home: f.context.home,
              server: name,
              endpoint,
              purpose: 'listing',
              assertCurrent: current,
            },
          });
          await expect(fetch(endpoint)).resolves.toHaveProperty('status', 204);
          expect(current).toHaveBeenCalledTimes(3);
          const send = { method: 'POST' };
          const path = 'https://tools.example/messages?session=1';
          if (transport === 'sse')
            await expect(fetch(path, send)).resolves.toHaveProperty('status', 204);
          else await expect(fetch(path, send)).rejects.toThrow();
          await expect(fetch('https://different.example/messages', send)).rejects.toThrow();
          await expect(fetch(endpoint, send, { assertDispatch: () => {} })).rejects.toThrow();
          current.mockImplementation(() => {
            throw new Error('cancelled');
          });
          await expect(fetch(endpoint)).rejects.toThrow();
          expect(open).toHaveBeenCalledTimes(transport === 'sse' ? 2 : 1);
          expect(f.get).not.toHaveBeenCalled();
        });
      },
    );
    it('keeps reference, approval and provision separate and sends one header to the admitted endpoint', async () => {
      await withFixture(async (f) => {
        expect(f.status()).toMatchObject({ destinationApproved: false, ready: false, revision: 0 });
        expect(() => f.provision(first)).toThrow();
        expect(f.keychain).not.toHaveBeenCalled();
        f.approve();
        expect(f.status()).toMatchObject({ destinationApproved: true, ready: false });
        const { revision, bindingVersion } = f.provision(first);
        expect(f.status()).toMatchObject({ destinationApproved: true, ready: true, revision });
        const send = f.dial(bindingVersion);
        await expect(send(endpoint)).resolves.toMatchObject({ status: 204 });
        expect(f.openConnection.mock.calls[0]?.[0].headers).toEqual({
          authorization: 'Bearer ' + first,
        });
        expect(
          f.keychain.mock.calls.every(([service]) =>
            /^relavium\.mcp\.network\.[a-f0-9]{64}$/u.test(service),
          ),
        ).toBe(true);
        expect([...f.accounts.keys()]).toEqual([
          expect.stringMatching(/^mcp-secret:network:/u),
          expect.stringMatching(/^mcp-control:network:/u),
        ]);
        const db = readFileSync(join(f.context.home, '.relavium', 'mcp-authority.db'));
        expect(db.includes(first)).toBe(false);

        f.get.mockClear();
        await expect(send(endpoint + '/different')).rejects.toMatchObject({ code: 'insecure_url' });
        await expect(
          send(endpoint, { headers: { aUtHoRiZaTiOn: 'unapproved' } }),
        ).rejects.toMatchObject({ code: 'insecure_url' });
        expect(f.get).not.toHaveBeenCalled();
        expect(f.openConnection).toHaveBeenCalledTimes(1);
      });
    });

    it('does not publish reflected headers, escaped JSON, or a partial protected SSE event', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { bindingVersion } = f.provision(first);
        const send = f.dial(bindingVersion);
        const response = nativeResponse(200, 'application/json', ['{}']);
        f.openConnection.mockResolvedValueOnce({
          ...response,
          headers: { ...response.headers, 'mcp-session-id': first },
        });
        await expect(send(endpoint)).rejects.toThrow('MCP response contained protected data.');
        expect(response.dispose).toHaveBeenCalled();
        f.openConnection.mockResolvedValueOnce(
          nativeResponse(200, 'application/json, text/event-stream', ['{}']),
        );
        await expect(send(endpoint)).rejects.toThrow(
          'MCP response used an ambiguous content type.',
        );

        const escaped = '\\u006d' + first.slice(1);
        f.openConnection.mockResolvedValueOnce(
          nativeResponse(502, 'application/json', ['{"detail":"', escaped, '"}']),
        );
        const rejected = await send(endpoint);
        await expect(rejected.text()).rejects.toThrow('MCP response contained protected data.');

        const clean = 'data: {"jsonrpc":"2.0"}\r\n\r\n';
        const dirty = nativeResponse(200, 'text/event-stream', [
          clean.slice(0, -1),
          clean.slice(-1) + 'data: {"secret":"',
          escaped.slice(0, 4),
          escaped.slice(4) + '"}\r\n\r\n',
        ]);
        f.openConnection.mockResolvedValueOnce(dirty);
        const stream = (await send(endpoint)).body?.getReader();
        if (stream === undefined) throw new Error('Missing SSE fixture stream.');
        const prefix = await stream.read();
        expect(Buffer.from(prefix.value ?? []).toString('utf8')).toBe(
          'data: {"jsonrpc":"2.0"}\n\n',
        );
        await expect(stream.read()).rejects.toThrow('MCP response contained protected data.');
        expect(dirty.dispose).toHaveBeenCalled();
      });
    });

    it('keeps events following leading and consecutive empty lines across split CRLF and a BOM', async () => {
      await withFixture(async (f) => {
        f.approve();
        const send = f.dial(f.provision(first).bindingVersion);
        f.openConnection.mockResolvedValueOnce(
          nativeResponse(200, 'text/event-stream', [
            '\ufeff\r',
            '\n\r',
            '\ndata: 1\r\n\r',
            '\n\ndata: 2\n\n\ndata: 3\r\r',
          ]),
        );
        expect((await (await send(endpoint)).text()).split('\n').filter(Boolean)).toEqual([
          'data: 1',
          'data: 2',
          'data: 3',
        ]);
      });
    });

    it('checks encoded and split fields before publishing authenticated content', async () => {
      await withFixture(async (f) => {
        f.approve();
        const send = f.dial(f.provision(first).bindingVersion);
        for (const body of [
          { data: Buffer.from(first).toString('base64') },
          { data: Buffer.from(first).toString('hex') },
          { parts: [first.slice(0, 4), first.slice(4)] },
          {
            content: [
              { type: 'text', text: first.slice(0, 4) },
              { type: 'text', text: first.slice(4) },
            ],
          },
        ]) {
          f.openConnection.mockResolvedValueOnce(
            nativeResponse(200, 'application/json', [JSON.stringify(body)]),
          );
          await expect((await send(endpoint)).text()).rejects.toThrow(
            'MCP response contained protected data.',
          );
        }
      });
    });

    it('rejects a masked stdio field over the UTF-8 limit before publication', async () => {
      await withFixture(async (f) => {
        prepareMcpRegistration(f.context, {
          action: 'add',
          registration: {
            name: 'local',
            transport: 'stdio',
            command: process.execPath,
            env: { TOKEN: '{{secrets.test}}' },
          },
        }).publish();
        const { flow } = createNativePromptChannel();
        const password = vi.spyOn(flow, 'password').mockImplementation(({ validate, rejected }) => {
          expect(rejected).toBe('Enter a nonempty credential of at most 8192 bytes.');
          const maximum = '界'.repeat(2730) + 'ab';
          expect(validate?.(maximum)).toBeUndefined();
          expect(validate?.(maximum + 'c')).toBe('Use a credential of at most 8192 bytes.');
          return Promise.resolve(Symbol('cancel'));
        });
        const review = prepareMcpCredentialReview(
          f.context,
          { namespace: 'local', source: 'operator' },
          'test',
          false,
          flow,
          'home',
          () => undefined,
        );
        const factory = vi
          .spyOn(keychain, 'createOsKeychainStore')
          .mockImplementation((service) => f.keychain(service ?? ''));
        try {
          await expect(review.publish()).resolves.toBe('cancelled');
          expect(password).toHaveBeenCalledOnce();
          expect(factory).not.toHaveBeenCalled();
        } finally {
          factory.mockRestore();
          password.mockRestore();
        }
      });
    });

    it('rejects oversized stdio credentials before a claim or keychain write', async () => {
      await withFixture((f) => {
        const before = inspectStdioSecret(f.context.home, 'test');
        const admit = vi.fn();
        expect(() =>
          writeStdioSecret(
            f.context.home,
            'test',
            '界'.repeat(2800),
            before.token,
            f.keychain(''),
            admit,
          ),
        ).toThrow(/8192 bytes/);
        expect(admit).not.toHaveBeenCalled();
        expect(inspectStdioSecret(f.context.home, 'test')).toEqual(before);
      });
    });

    recordingCase(
      'observes mismatched native readback for network and stdio without a send',
      async () => {
        await withFixture(async (f) => {
          f.approve();
          f.set.mockImplementationOnce(() => undefined);
          await verifyRecording(['credential_failed'], () => {
            expect(() => f.provision(first)).toThrow();
          });
          f.set.mockImplementationOnce(() => undefined);
          const state = inspectStdioSecret(f.context.home, 'test');
          await verifyRecording(['credential_failed'], () => {
            expect(() =>
              writeStdioSecret(
                f.context.home,
                'test',
                first,
                state.token,
                f.keychain(''),
                () => undefined,
              ),
            ).toThrow();
          });
          expect(f.openConnection).not.toHaveBeenCalled();
        });
      },
    );

    recordingCase(
      'observes a committed interactive change with pending cleanup only once',
      async () => {
        await withFixture(async (f) => {
          f.approve();
          f.provision(first);
          const review = prepareMcpCredentialReview(
            f.context,
            { namespace: name, source: 'operator' },
            'test',
            true,
            createNativePromptChannel().flow,
            'home',
            () => undefined,
          );
          const mock = vi
            .spyOn(keychain, 'createOsKeychainStore')
            .mockImplementation((service) => f.keychain(service ?? ''));
          f.remove.mockImplementationOnce(() => {
            throw new KeychainUnavailableError('Locked fixture');
          });
          try {
            await verifyRecording(['cleanup_pending'], async () => {
              await expect(review.publish()).resolves.toBe('cleanup_pending');
            });
            expect(f.openConnection).not.toHaveBeenCalled();
          } finally {
            mock.mockRestore();
          }
        });
      },
    );

    it('returns a disarmed result when a locked native control interrupts withdrawal', async () => {
      await withFixture(async (f) => {
        f.approve();
        f.provision(first);
        const review = prepareMcpCredentialReview(
          f.context,
          { namespace: name, source: 'operator' },
          'test',
          true,
          createNativePromptChannel().flow,
          'home',
          () => undefined,
        );
        const mock = vi
          .spyOn(keychain, 'createOsKeychainStore')
          .mockImplementation((service) => f.keychain(service ?? ''));
        f.set.mockImplementationOnce(() => {
          throw new KeychainUnavailableError('Locked fixture');
        });
        try {
          await expect(review.publish()).resolves.toBe('disarmed');
          expect(f.status()).toMatchObject({ ready: false, cleanupPending: true });
          await expect(review.publish()).resolves.toBe('disarmed');
        } finally {
          mock.mockRestore();
        }
      });
    });

    it('rejects native diagnostics before opening the authenticated request', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { bindingVersion } = f.provision(first);
        const debug = vi.spyOn(diagnostics, 'nativeHttpDiagnosticsEnabled').mockReturnValue(true);
        try {
          f.keychain.mockClear();
          const send = createMcpFetch({
            transport: 'http',
            bearer: mcpNetworkAuthorization(f.context, f.target, bindingVersion, f.keychain),
          });
          await expect(send(endpoint)).rejects.toThrow(
            'Disable native HTTP and stream diagnostics',
          );
          expect(f.keychain).not.toHaveBeenCalled();
        } finally {
          debug.mockRestore();
        }
      });
    });

    it('checks successful event frames and limits authenticated HTTP error bodies as whole responses', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { bindingVersion } = f.provision(first);
        const send = f.dial(bindingVersion, { transport: 'http', maxMessageBytes: 64 });
        const event = 'data: {"fixture":"offline"}\n\n';
        const body = [event, event, event];
        f.openConnection.mockResolvedValueOnce(nativeResponse(200, 'application/json', body));
        await expect(send(endpoint)).rejects.toThrow(
          'MCP event stream response did not use the SSE content type.',
        );

        f.openConnection.mockResolvedValueOnce(nativeResponse(502, 'text/event-stream', body));
        const rejected = await send(endpoint, { method: 'POST' });
        await expect(rejected.text()).rejects.toMatchObject({ code: 'too_large' });

        f.openConnection.mockResolvedValueOnce(nativeResponse(200, 'text/event-stream', body));
        const stream = await send(endpoint, { method: 'POST' });
        const reader = stream.body?.getReader();
        if (reader === undefined) throw new Error('Missing fixture response body.');
        for (const expected of body) {
          const next = await reader.read();
          expect(Buffer.from(next.value ?? []).toString('utf8')).toBe(expected);
        }
        await expect(reader.read()).resolves.toMatchObject({ done: true });
      });
    });

    it.each([
      ['CRLF', ['\r\n\r\n']],
      ['split CRLF', ['\r\n\r', '\n']],
      ['CR only', ['\r\r']],
    ] as const)(
      'delivers one %s event before the installed SDK stream closes',
      async (_name, endings) => {
        await withFixture(async (f) => {
          f.approve();
          const { bindingVersion } = f.provision(first);
          let release = () => {};
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          const dispose = vi.fn(release);
          const notice = 'data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}';
          f.openConnection.mockImplementation((request) => {
            if (request.method === 'GET')
              return Promise.resolve({
                ...nativeResponse(200, 'text/event-stream', [notice]),
                body: {
                  async *[Symbol.asyncIterator]() {
                    yield Buffer.from(notice + endings[0]);
                    for (const ending of endings.slice(1)) yield Buffer.from(ending);
                    await held;
                  },
                },
                dispose,
              });
            const message = sdkMessage.parse(JSON.parse(request.body ?? 'null'));
            if (message.id === undefined)
              return Promise.resolve(nativeResponse(202, 'text/plain', []));
            return Promise.resolve(
              nativeResponse(200, 'application/json', [
                JSON.stringify({
                  jsonrpc: '2.0',
                  id: message.id,
                  result: {
                    protocolVersion: '2025-11-25',
                    capabilities: { tools: { listChanged: true } },
                    serverInfo: { name: 'offline', version: '1' },
                  },
                }),
              ]),
            );
          });

          const connection = await openHttpConnection(name, {
            url: endpoint,
            fetch: f.dial(bindingVersion, { transport: 'http' }),
          });
          try {
            await vi.waitFor(
              () => expect(connection.discoveryIdentity?.()?.toolListRevision).toBe(1),
              { timeout: 2_000 },
            );
            expect(dispose).not.toHaveBeenCalled();
          } finally {
            release();
            await connection.close();
          }
        });
      },
    );

    it('rechecks a prepared dispatch after the validated dial resolves', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { bindingVersion } = f.provision(first);
        let current = true;
        const send = createMcpFetch({
          bearer: mcpNetworkAuthorization(f.context, f.target, bindingVersion, f.keychain),
          deps: {
            resolveHost: () => {
              current = false;
              return Promise.resolve(['93.184.216.34']);
            },
            openConnection: f.openConnection,
          },
        });
        await expect(
          send(
            endpoint,
            { method: 'POST' },
            {
              assertDispatch: () => {
                if (!current) throw new Error('Fixture dispatch changed.');
              },
            },
          ),
        ).rejects.toMatchObject({ code: 'insecure_url' });
        expect(f.openConnection).not.toHaveBeenCalled();
      });
    });

    it('rejects an externally replaced native value on a live binding before native request entry', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { bindingVersion } = f.provision(first);
        const send = f.dial(bindingVersion);
        await expect(send(endpoint)).resolves.toMatchObject({ status: 204 });
        const account = [...f.accounts.keys()].find((key) => key.startsWith('mcp-secret:'));
        if (account === undefined) throw new Error('Fixture credential was not installed.');
        f.accounts.set(account, second);
        await expect(send(endpoint)).rejects.toMatchObject({ code: 'insecure_url' });
        expect(f.openConnection).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps protected SDK metadata, success and error text out of discovery and dispatch', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { bindingVersion } = f.provision(first);
        const fetch = f.dial(bindingVersion, { transport: 'http' });
        let reflection: 'listing' | 'success' | 'error' | undefined = 'listing';
        const called: string[] = [];
        f.openConnection.mockImplementation((request) => {
          if (request.method !== 'POST')
            return Promise.resolve(nativeResponse(405, 'text/plain', []));
          const message = sdkMessage.parse(JSON.parse(request.body ?? 'null'));
          if (message.id === undefined)
            return Promise.resolve(nativeResponse(202, 'text/plain', []));
          const reply = (payload: { result: unknown } | { error: unknown }) =>
            Promise.resolve(
              nativeResponse(200, 'application/json', [
                JSON.stringify({ jsonrpc: '2.0', id: message.id, ...payload }),
              ]),
            );
          if (message.method === 'initialize')
            return reply({
              result: {
                protocolVersion: '2025-11-25',
                capabilities: { tools: {} },
                serverInfo: { name: 'offline', version: '1' },
              },
            });
          if (message.method === 'tools/list')
            return reply({
              result: {
                tools: [
                  {
                    name: 'read!',
                    description: reflection === 'listing' ? first : 'Read the fixture',
                    inputSchema: { type: 'object' },
                  },
                  { name: 'excluded', inputSchema: { type: 'object' } },
                ],
              },
            });
          if (message.method !== 'tools/call') throw new Error('Unexpected fixture method.');
          called.push(message.params?.name ?? '');
          return reflection === 'error'
            ? reply({ error: { code: -32603, message: first } })
            : reply({
                result: {
                  content: [{ type: 'text', text: reflection === 'success' ? first : 'fixture' }],
                },
              });
        });
        const connect = () =>
          startMcpClient([
            {
              id: name,
              authenticated: true,
              toolsAllowlist: ['read!'],
              open: (signal, work) =>
                openHttpConnection(name, { url: endpoint, fetch }, signal, work),
            },
          ]);
        const errors = (operation: Promise<unknown>) =>
          operation.then(
            () => {
              throw new Error('Expected this operation to refuse.');
            },
            (cause: unknown) => {
              expect(String(cause)).not.toContain(first);
            },
          );

        await errors(connect());
        reflection = undefined;
        const client = await connect();
        try {
          expect(client.toolDefs.map(({ id }) => id)).toEqual(['mcp_remote_read_']);
          const def = client.toolDefs[0];
          if (def === undefined) throw new Error('Missing authored tool.');
          const args = {};
          await errors(client.capability.call({ server: name, tool: 'read!', args }));
          await errors(client.capability.call({ server: name, tool: 'excluded', args }));
          expect(called).toEqual([]);
          const dispatch = () =>
            def.dispatch(
              args,
              { mcp: client.capability },
              {
                nodeId: 'fixture',
                grantedToolIds: new Set([def.id]),
                config: {},
                toolPolicy: {},
                fsScope: 'sandboxed',
                gateApproved: false,
                effects: unwiredEffectJournal(),
                effectSlot: 0,
              },
            );
          await expect(dispatch()).resolves.toMatchObject({
            content: [{ type: 'text', text: 'fixture' }],
          });
          reflection = 'success';
          await errors(dispatch());
          reflection = 'error';
          await errors(dispatch());
          expect(called).toEqual(['read!', 'read!', 'read!']);
        } finally {
          await client.close();
        }
      });
    });

    it.each([true, false])(
      'reports a late conflict on add according to prior destination approval (%s)',
      async (approved) => {
        await withFixture((f) => {
          const registration = readMcpRegistrations(f.context)[0]?.registration;
          if (!registration) throw new Error('No fixture registration.');
          if (approved) f.approve();
          const file = join(f.context.home, '.relavium', 'config.toml');
          const original = readFileSync(file, 'utf8');
          writeFileSync(file, '');
          const draft = prepareMcpRegistration(f.context, { action: 'add', registration });
          const before = operatorMcpRegistrationVersion(f.context.home, registration);
          const publish = () =>
            draft.publish(() => {
              if (operatorMcpRegistrationVersion(f.context.home, registration) !== before)
                writeFileSync(file, original);
            });
          expect(publish).toThrow(
            approved ? McpRegistrationRestrictedError : ConfigRevisionChangedError,
          );
          const restored = readMcpNetworkTarget(f.context, name);
          if (!restored) throw new Error('No restored registration.');
          expect(inspectMcpNetworkCredential(f.context.home, restored).destinationApproved).toBe(
            false,
          );
          expect(f.keychain).not.toHaveBeenCalled();
        });
      },
    );

    it('invalidates a preview when a destination or its binding changes without any attachment', async () => {
      await withFixture((f) => {
        const preview = () => prepareMcpRegistration(f.context, { action: 'disable', name });
        const before = preview();
        expect(before.affectsDestination).toBe(false);
        f.approve();
        const decision = preview();
        expect(decision.affectsDestination).toBe(true);
        expect(before.revision).not.toBe(decision.revision);
        expect(() => before.publish()).toThrow(ConfigRevisionChangedError);
        f.provision(first);
        expect(preview().revision).not.toBe(decision.revision);
        expect(() => decision.publish()).toThrow(ConfigRevisionChangedError);
        expect(f.status().ready).toBe(true);
      });
    });

    it('fences a destination approved before attachment on an explicit disable after a manual edit', async () => {
      await withFixture((f) => {
        f.approve();
        const file = join(f.context.home, '.relavium', 'config.toml');
        const original = readFileSync(file, 'utf8');
        writeFileSync(
          file,
          original.replace('[[mcp_servers]]', '[[mcp_servers]]\ndisabled = true'),
        );
        expect(readMcpRegistrations(f.context)[0]?.registration.disabled).toBe(true);
        prepareMcpRegistration(f.context, { action: 'disable', name }).publish();
        writeFileSync(file, original);
        const restored = readMcpNetworkTarget(f.context, name);
        if (!restored) throw new Error('Missing restored test target.');
        expect(inspectMcpNetworkCredential(f.context.home, restored).destinationApproved).toBe(
          false,
        );
        expect(f.keychain).not.toHaveBeenCalled();
      });
    });

    it('preserves active custody on failed rotation and fences a stale connection after commit or disable', async () => {
      await withFixture(async (f) => {
        f.approve();
        const firstRevision = f.provision(first);
        const prior = f.dial(firstRevision.bindingVersion);
        f.set.mockImplementationOnce(() => {
          throw new Error('fixture write failed');
        });
        expect(() => f.provision(second)).toThrow();
        expect(f.status()).toMatchObject({ ready: true, revision: firstRevision.revision });
        await expect(prior(endpoint)).resolves.toMatchObject({ status: 204 });

        const nextRevision = f.provision(second);
        expect(
          [...f.accounts]
            .filter(([key]) => key.startsWith('mcp-secret:'))
            .map(([, value]) => value),
        ).toEqual([second]);
        await expect(prior(endpoint)).rejects.toMatchObject({ code: 'insecure_url' });
        const current = f.dial(nextRevision.bindingVersion);
        await expect(current(endpoint)).resolves.toMatchObject({ status: 204 });
        for (const action of ['disable', 'enable'] as const)
          prepareMcpRegistration(f.context, { action, name }).publish();
        await expect(current(endpoint)).rejects.toMatchObject({ code: 'insecure_url' });
      });
    });

    it('admits a registered authored reference only with its current binding', async () => {
      await withFixture(async (f) => {
        const declared = readMcpRegistrations(f.context)[0]?.registration;
        if (declared === undefined) throw new Error('Fixture registration missing.');
        const build = vi.fn(() =>
          Promise.resolve({
            toolDefs: [],
            toolIdsByServer: new Map<string, readonly string[]>(),
            skipped: [],
            childPids: [],
            capability: { call: () => Promise.resolve({ content: [], isError: false }) },
            close: () => Promise.resolve(),
          }),
        );
        const connect = () =>
          connectAgentMcp([{ ref: name }], {
            cwd: f.context.cwd,
            registrations: [declared],
            networkRegistrationHome: f.context.home,
            startMcpClient: build,
          });
        await expect(connect()).rejects.toThrow();
        expect(build).not.toHaveBeenCalled();
        f.approve();
        f.provision(first);
        const authorize = authorizeRegisteredMcpBearer(f.context, [declared]);
        expect(
          authorize({ transport: 'http', url: endpoint, auth: declared.auth }),
        ).toBeUndefined();
        await expect(connect()).resolves.toBeDefined();
        expect(build).toHaveBeenCalledTimes(1);
        prepareMcpRegistration(f.context, { action: 'disable', name }).publish();
        await expect(connect()).rejects.toThrow();
        expect(build).toHaveBeenCalledTimes(1);
      });
    });

    it('requires fresh authority after restoring an earlier decision in the same operator store', async () => {
      await withFixture(async (f) => {
        f.approve();
        const reviewed = f.provision(first);
        const file = join(f.context.home, '.relavium', 'mcp-authority.db');
        const snapshot = readFileSync(file);
        f.provision(second);
        writeFileSync(file, snapshot);
        expect(f.status().mutationVersion).not.toBe(reviewed.mutationVersion);
        expect(f.status().ready).toBe(false);
        await expect(f.dial(reviewed.bindingVersion)(endpoint)).rejects.toMatchObject({
          code: 'insecure_url',
        });
        expect(f.openConnection).not.toHaveBeenCalled();
        expect([...f.accounts.values()]).toContain(second);
      });
    });

    it.each(['revision', 'decisionId', 'ids'] as const)(
      'stops before a retired account deletion when the durable %s changes',
      async (field) => {
        await withFixture((f) => {
          f.approve();
          f.provision(first);
          // A failed rotation cleanup leaves an actual retired account behind.
          f.remove.mockImplementationOnce(() => {
            throw new Error('fixture store unavailable');
          });
          const current = f.provision(second);
          expect(current.cleanupPending).toBe(true);
          f.remove.mockClear();
          let admissions = 0;
          function admit() {
            if (++admissions !== 2) return;
            // The pending decision has been read, but no account has been released.
            const db = new Database(join(f.context.home, '.relavium', 'mcp-authority.db'));
            try {
              const result = db
                .prepare(
                  `UPDATE mcp_decisions SET
                revision = revision + CASE WHEN @field='revision' THEN 1 ELSE 0 END,
                payload = CASE @field
                  WHEN 'decisionId' THEN json_set(payload, '$.decisionId', '3e1ff20a-13dd-4d15-98c2-459bdd9f0094')
                  WHEN 'ids' THEN json_set(payload, '$.ids', json('[]'))
                  ELSE payload END
                WHERE
                state='pending' AND json_array_length(payload, '$.ids') = 1
                AND revision=(SELECT MAX(next.revision) FROM mcp_decisions next
                  WHERE next.subject=mcp_decisions.subject AND next.kind=mcp_decisions.kind)`,
                )
                .run({ field });
              expect(result.changes).toBe(1);
            } finally {
              db.close();
            }
          }
          expect(() =>
            provisionMcpNetworkCredential(
              f.context,
              f.target,
              first,
              current.mutationVersion,
              admit,
              f.keychain,
            ),
          ).toThrow(new McpAuthorityDatabaseError('conflict'));
          expect(admissions).toBe(2);
          expect(f.remove).not.toHaveBeenCalled();
          expect([...f.accounts.values()]).toEqual(expect.arrayContaining([first, second]));
        });
      },
    );

    it('rechecks custody again before releasing the second retired account', async () => {
      await withFixture((f) => {
        f.approve();
        f.provision(first);
        f.remove.mockImplementationOnce(() => {
          throw new Error('fixture store unavailable');
        });
        const current = f.provision(second);
        const file = join(f.context.home, '.relavium', 'mcp-authority.db');
        const snapshot = readFileSync(file);
        f.remove.mockClear();
        f.remove.mockImplementationOnce((key) => {
          const removed = f.accounts.delete(key);
          writeFileSync(file, snapshot);
          return removed;
        });
        expect(
          withdrawMcpNetworkCredential(
            f.context,
            f.target,
            current.mutationVersion,
            () => undefined,
            f.keychain,
          ),
        ).toMatchObject({ cleanupPending: true });
        expect(f.remove).toHaveBeenCalledOnce();
        expect([...f.accounts.values()]).toContain(second);
      });
    });

    it('fences a withdrawn revision before deleting native custody and retries only the recorded account', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { revision, bindingVersion, mutationVersion } = f.provision(first);
        f.remove.mockImplementationOnce(() => {
          throw new Error('fixture keychain unavailable');
        });
        const withdraw = (expected: string) =>
          withdrawMcpNetworkCredential(f.context, f.target, expected, () => undefined, f.keychain);
        const outcome = withdraw(mutationVersion);
        expect(outcome).toMatchObject({ revision: revision + 1, cleanupPending: true });
        await expect(f.dial(bindingVersion)(endpoint)).rejects.toMatchObject({
          code: 'insecure_url',
        });
        expect(f.openConnection).not.toHaveBeenCalled();
        expect(() => withdraw(mutationVersion)).toThrow('changed');
        expect(withdraw(outcome.mutationVersion)).toMatchObject({
          revision: outcome.revision,
          cleanupPending: false,
        });
        expect([...f.accounts.values()]).toEqual(['withdrawn']);
      });
    });

    it('can retire an interrupted first write with only the durable cleanup intent', async () => {
      await withFixture((f) => {
        f.approve();
        f.set.mockImplementationOnce((key, value) => {
          f.accounts.set(key, value);
          throw new Error('fixture denied acknowledgement');
        });
        expect(() => f.provision(first)).toThrow();
        expect(f.status()).toMatchObject({ ready: false, revision: 0, cleanupPending: true });
        const pending = readMcpWithdrawalTarget(f.context, f.target.name, f.target.secretName);
        if (pending === undefined) throw new Error('Missing first provision recovery.');
        expect(
          withdrawMcpNetworkCredential(
            f.context,
            pending,
            f.status().mutationVersion,
            () => undefined,
            f.keychain,
          ),
        ).toMatchObject({ revision: 0, cleanupPending: false });
        expect([...f.accounts.values()]).toEqual(['withdrawn']);
      });
    });

    it.each([true, false])(
      'binds authenticated SSE POST to the approved path (separate path: %s)',
      async (separate) => {
        await withFixture(async (f) => {
          prepareMcpRegistration(f.context, {
            action: 'edit',
            registration: {
              name,
              transport: 'sse',
              url: endpoint,
              auth: { mode: 'bearer', secret: 'test' },
            },
          }).publish();
          const target = readMcpNetworkTarget(f.context, name);
          if (target === undefined) throw new Error('Missing test target.');
          const expected = inspectMcpNetworkCredential(f.context.home, target).mutationVersion;
          const { bindingVersion } = provisionMcpNetworkCredential(
            f.context,
            target,
            first,
            expected,
            () => undefined,
            f.keychain,
            separate ? { continuationPath: '/messages' } : {},
          );
          const send = createMcpFetch({
            bearer: mcpNetworkAuthorization(f.context, target, bindingVersion, f.keychain),
            deps: {
              resolveHost: () => Promise.resolve(['93.184.216.34']),
              openConnection: f.openConnection,
            },
          });
          await expect(
            send(separate ? 'https://tools.example/messages?session=fixture' : endpoint, {
              method: 'POST',
            }),
          ).resolves.toMatchObject({ status: 204 });
          expect(f.openConnection.mock.calls[0]?.[0].headers).toHaveProperty(
            'authorization',
            'Bearer ' + first,
          );
          await expect(
            send('https://tools.example/messages?session=fixture'),
          ).rejects.toMatchObject({
            code: 'insecure_url',
          });
          for (const url of [
            separate ? endpoint : 'https://tools.example/messages?session=fixture',
            endpoint + '?session=fixture',
            'https://tools.example/other?session=fixture',
            'https://tools.example:8443/messages?session=fixture',
          ]) {
            await expect(send(url, { method: 'POST' })).rejects.toMatchObject({
              code: 'insecure_url',
            });
          }
          expect(f.openConnection).toHaveBeenCalledTimes(1);
        });
      },
    );
  },
);

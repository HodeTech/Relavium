import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { EgressDeps } from '@relavium/db';
import { describe, expect, it, vi } from 'vitest';

import { prepareMcpRegistration } from '../config/write.js';
import { createMcpFetch } from '../engine/mcp-fetch.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  approveMcpNetworkDestination,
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
  const approve = () => approveMcpNetworkDestination(context, target);
  const provision = (value: string) =>
    provisionMcpNetworkCredential(
      context,
      target,
      value,
      status().revision,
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
  const dial = (revision: number) =>
    createMcpFetch({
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
    it('keeps reference, approval and provision separate and sends one header to the admitted endpoint', async () => {
      await withFixture(async (f) => {
        expect(f.status()).toMatchObject({ destinationApproved: false, ready: false, revision: 0 });
        expect(() => f.provision(first)).toThrow();
        expect(f.keychain).not.toHaveBeenCalled();
        f.approve();
        expect(f.status()).toMatchObject({ destinationApproved: true, ready: false });
        const { revision } = f.provision(first);
        expect(f.status()).toMatchObject({ destinationApproved: true, ready: true, revision });
        const send = f.dial(revision);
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

    it('preserves active custody on failed rotation and fences a stale connection after commit or disable', async () => {
      await withFixture(async (f) => {
        f.approve();
        const firstRevision = f.provision(first).revision;
        const prior = f.dial(firstRevision);
        f.set.mockImplementationOnce(() => {
          throw new Error('fixture write failed');
        });
        expect(() => f.provision(second)).toThrow();
        expect(f.status()).toMatchObject({ ready: true, revision: firstRevision });
        await expect(prior(endpoint)).resolves.toMatchObject({ status: 204 });

        const nextRevision = f.provision(second).revision;
        expect(
          [...f.accounts]
            .filter(([key]) => key.startsWith('mcp-secret:'))
            .map(([, value]) => value),
        ).toEqual([second]);
        await expect(prior(endpoint)).rejects.toMatchObject({ code: 'insecure_url' });
        const current = f.dial(nextRevision);
        await expect(current(endpoint)).resolves.toMatchObject({ status: 204 });
        for (const action of ['disable', 'enable'] as const)
          prepareMcpRegistration(f.context, { action, name }).publish();
        await expect(current(endpoint)).rejects.toMatchObject({ code: 'insecure_url' });
      });
    });

    it('fences a withdrawn revision before deleting native custody and retries only the recorded account', async () => {
      await withFixture(async (f) => {
        f.approve();
        const { revision } = f.provision(first);
        f.remove.mockImplementationOnce(() => {
          throw new Error('fixture keychain unavailable');
        });
        const withdraw = (expected: number) =>
          withdrawMcpNetworkCredential(f.context, f.target, expected, () => undefined, f.keychain);
        const outcome = withdraw(revision);
        expect(outcome).toEqual({ revision: revision + 1, cleanupPending: true });
        await expect(f.dial(revision)(endpoint)).rejects.toMatchObject({ code: 'insecure_url' });
        expect(f.openConnection).not.toHaveBeenCalled();
        expect(() => withdraw(revision)).toThrow('changed');
        expect(withdraw(outcome.revision)).toEqual({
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
          withdrawMcpNetworkCredential(f.context, pending, 0, () => undefined, f.keychain),
        ).toEqual({ revision: 0, cleanupPending: false });
        expect([...f.accounts.values()]).toEqual(['withdrawn']);
      });
    });

    it('permits an approved same-origin SSE POST path with the live connection’s query', async () => {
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
        approveMcpNetworkDestination(f.context, target, '/messages');
        const { revision } = provisionMcpNetworkCredential(
          f.context,
          target,
          first,
          0,
          () => undefined,
          f.keychain,
          '/messages',
        );
        const send = createMcpFetch({
          bearer: mcpNetworkAuthorization(f.context, target, revision, f.keychain),
          deps: {
            resolveHost: () => Promise.resolve(['93.184.216.34']),
            openConnection: f.openConnection,
          },
        });
        await expect(
          send('https://tools.example/messages?session=fixture', { method: 'POST' }),
        ).resolves.toMatchObject({ status: 204 });
        expect(f.openConnection.mock.calls[0]?.[0].headers).toHaveProperty(
          'authorization',
          'Bearer ' + first,
        );
        await expect(send('https://tools.example/messages?session=fixture')).rejects.toMatchObject({
          code: 'insecure_url',
        });
        expect(f.openConnection).toHaveBeenCalledTimes(1);
      });
    });
  },
);

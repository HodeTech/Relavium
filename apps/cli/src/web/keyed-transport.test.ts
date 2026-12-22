import { renameSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { formatDateTime } from '../render/notation.js';
import { nodeEgressDeps, SafeEgressError, type HopResponse } from '@relavium/db';
import * as diagnostics from '../engine/native-http-diagnostics.js';
import { offlineWebEgress } from './offline-egress.test-support.js';
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { searchAccount, keyedBinding } from './keyed-account.js';
import { prepareSearchTest, searchTestStatus, ACCOUNT_TEST_PHRASE } from './keyed-test.js';
import { sendKeyedSearch } from './keyed-transport.js';
import { prepareKeyedQuery } from './search-request.js';

const secret = 'offline-key-not-live';
const phrase = 'Türkçe “sürüm” C++ / Paths?';
const payload = {
  results: [
    { title: 'Directory', url: 'https://docs.example/pages', highlights: ['Offline page'] },
  ],
};
const reply = (status: number, body: string, dispose = vi.fn()): HopResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  location: undefined,
  body: {
    async *[Symbol.asyncIterator]() {
      await Promise.resolve();
      yield Buffer.from(body);
    },
  },
  dispose,
});
const accept = () => {};

describe.skipIf(process.platform === 'win32')(
  'keyed POST and independent management attempts',
  () => {
    let home: string;
    const keys = new Map<string, string>();
    const egress = offlineWebEgress();
    const profile = {
      egress,
      current: () => true,
      noninteractive: () => true,
      keychain: () => ({
        get: (account: string) => keys.get(account) ?? null,
        set: (account: string, value: string) => {
          keys.set(account, value);
        },
        delete: (account: string) => keys.delete(account),
      }),
    };
    const active = () => {
      const binding = keyedBinding(home, profile);
      if (!binding) throw new Error('no binding');
      return binding;
    };
    const test = () =>
      prepareSearchTest(home, profile, active(), searchTestStatus(home).version, accept);
    const request = (signal?: AbortSignal) => {
      const query = prepareKeyedQuery({ query: phrase });
      if (!query) throw new Error('no query');
      return sendKeyedSearch({
        home,
        profile,
        binding: active(),
        query,
        signal,
        current: accept,
        admit: accept,
        identify: (index) => 'S' + String(index),
      });
    };
    beforeEach(async () => {
      await preparePermissionState();
      home = mkdtempSync(join(tmpdir(), 'relavium-account-attempt-'));
      keys.clear();
      searchAccount(home, profile).change('save', accept, secret);
      egress.resolveHost.mockReset().mockResolvedValue(['93.184.216.34']);
      egress.openConnection.mockReset().mockRejectedValue(new Error('Unexpected send'));
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      rmSync(home, { recursive: true, force: true });
    });
    it.each(['chat', 'test'])(
      'counts synchronous custody time before %s admission',
      async (path) => {
        vi.useFakeTimers({ toFake: ['performance'] });
        const read = keys.get.bind(keys);
        vi.spyOn(keys, 'get').mockImplementation((id) => {
          if (id.startsWith('search:')) vi.advanceTimersByTime(15001);
          return read(id);
        });
        if (path === 'chat') expect(await request()).toEqual({ state: 'timeout', sent: false });
        else expect(await test()(new AbortController().signal)).toBe('Timed out. Search not sent.');
        expect(egress.openConnection).not.toHaveBeenCalled();
      },
    );
    it('blocks native diagnostics before search DNS and credential entry', async () => {
      const binding = active();
      const query = prepareKeyedQuery({ query: phrase });
      if (!query) throw new Error('missing query');
      vi.spyOn(diagnostics, 'nativeHttpDiagnosticsEnabled').mockReturnValue(true);
      const dns = vi
        .spyOn(nodeEgressDeps, 'resolveHost')
        .mockRejectedValue(new Error('no network'));
      const entry = vi
        .spyOn(nodeEgressDeps, 'openConnection')
        .mockRejectedValue(new Error('no network'));
      const keychain = vi.fn(profile.keychain);
      const result = await sendKeyedSearch({
        home,
        profile: { ...profile, egress: nodeEgressDeps, keychain },
        binding,
        query,
        current: accept,
        admit: accept,
        identify: String,
      });
      expect(result.sent).toBe(false);
      expect(dns).not.toHaveBeenCalled();
      expect(entry).not.toHaveBeenCalled();
      expect(keychain).not.toHaveBeenCalled();
    });
    it.each([true, false])(
      'honors native pre-connect evidence on a paid POST (%s)',
      async (proven) => {
        const error = new SafeEgressError('network', 'offline');
        vi.spyOn(error, 'failedBeforeConnect', 'get').mockReturnValue(proven);
        egress.openConnection.mockRejectedValueOnce(error);
        expect(await request()).toEqual({ state: 'unavailable', sent: !proven });
      },
    );
    it('includes synchronous response completion in the deadline', async () => {
      vi.useFakeTimers({ toFake: ['performance'] });
      const dispose = vi.fn(() => {
        vi.advanceTimersByTime(15000);
      });
      vi.mocked(egress.openConnection).mockResolvedValue(
        reply(200, JSON.stringify(payload), dispose),
      );
      expect(await request()).toEqual({ state: 'timeout', sent: true });
      expect(dispose).toHaveBeenCalledOnce();
    });
    it('sends the exact UTF-8 POST only once without following hits', async () => {
      const mock = vi
        .mocked(egress.openConnection)
        .mockResolvedValue(reply(200, JSON.stringify(payload)));
      const result = await request();
      expect(result).toMatchObject({
        state: 'results',
        sent: true,
        evidence: { results: [{ id: 'S0', snippet: 'Offline page' }] },
      });
      expect(mock).toHaveBeenCalledOnce();
      expect(mock.mock.calls[0]?.[0]).toMatchObject({
        method: 'POST',
        url: 'https://api.exa.ai/search',
        port: 443,
        hostname: 'api.exa.ai',
        pinnedIp: '93.184.216.34',
        body: JSON.stringify({
          query: phrase,
          numResults: 5,
          type: 'auto',
          contents: { highlights: true },
        }),
      });
      expect(mock.mock.calls[0]?.[0].headers).toEqual({
        'content-type': 'application/json',
        accept: 'application/json',
        'x-api-key': secret,
      });
      expect(JSON.stringify(result)).not.toContain(secret);
    });
    it.each([
      [401, 'key'],
      [402, 'budget'],
      [403, 'access'],
      [429, 'throttle'],
      [503, 'service'],
      [307, 'service'],
    ] as const)(
      'maps status %i without returning a body or following the route',
      async (status, state) => {
        const dispose = vi.fn();
        const mock = vi.mocked(egress.openConnection).mockResolvedValue({
          ...reply(status, secret, dispose),
          location: 'https://other.example/',
        });
        expect(await request()).toEqual({ state, sent: true });
        expect(mock).toHaveBeenCalledOnce();
        expect(dispose).toHaveBeenCalledOnce();
      },
    );
    it.each([
      ['malformed', '{', 'invalid'],
      ['missing', '{}', 'invalid'],
      ['empty', '{"results":[]}', 'empty'],
      ['no sources', '{"results":[{"url":"invalid"}]}', 'unusable'],
      ['reflected', JSON.stringify({ ...payload, metadata: secret }), 'invalid'],
      [
        'encoded',
        JSON.stringify({ ...payload, metadata: secret }).replace('offline', 'off\\u006cine'),
        'invalid',
      ],
      ['oversize', 'x'.repeat(1048577), 'oversize'],
    ] as const)('distinguishes %s', async (_name, body, state) => {
      const dispose = vi.fn();
      vi.mocked(egress.openConnection).mockResolvedValue(reply(200, body, dispose));
      expect(await request()).toMatchObject({ state, sent: true });
      expect(dispose).toHaveBeenCalledOnce();
    });
    it('blocks a rotation during lookup', async () => {
      vi.mocked(egress.resolveHost).mockImplementationOnce(() => {
        searchAccount(home, profile).change('save', accept, 'new-example');
        return Promise.resolve(['93.184.216.34']);
      });
      expect(await request()).toEqual({ state: 'changed', sent: false });
      expect(egress.openConnection).not.toHaveBeenCalled();
    });
    it('keeps a separate account test and stops before send when the original store returns', async () => {
      const signal = new AbortController().signal;
      const file = join(home, '.relavium', 'mcp-authority.db');
      const originalTest = test();
      renameSync(file, file + '.original');
      copyFileSync(file + '.original', file);
      const old = readFileSync(file);
      await expect(originalTest(signal)).rejects.toThrow();
      searchAccount(home, profile).change('save', accept, 'separate-offline-key');
      const mock = vi
        .mocked(egress.openConnection)
        .mockResolvedValue(reply(200, JSON.stringify(payload)));
      expect(await test()(signal)).toContain('Exa search results');
      expect(searchTestStatus(home, active()).checked).toBeTypeOf('number');
      expect(readFileSync(file)).toEqual(old);
      vi.mocked(egress.resolveHost).mockImplementationOnce(() => {
        renameSync(file + '.original', file);
        return Promise.resolve(['93.184.216.34']);
      });
      expect(await request()).toMatchObject({ sent: false, state: 'changed' });
      expect(mock).toHaveBeenCalledOnce();
      expect(searchTestStatus(home, active()).checked).toBeUndefined();
    });
    it('keeps a pending receipt if the original journal returns after test admission', async () => {
      const file = join(home, '.relavium', 'mcp-authority.db');
      renameSync(file, file + '.original');
      copyFileSync(file + '.original', file);
      searchAccount(home, profile).change('save', accept, 'separate-offline-key');
      const run = test();
      const open = vi.mocked(egress.openConnection).mockImplementationOnce(() => {
        renameSync(file, file + '.changed');
        renameSync(file + '.original', file);
        return Promise.resolve(reply(200, JSON.stringify(payload)));
      });
      const signal = new AbortController().signal;
      await expect(run(signal)).rejects.toThrow();
      expect(searchTestStatus(home, active()).pending).toBe(false);
      renameSync(file, file + '.original');
      renameSync(file + '.changed', file);
      expect(searchTestStatus(home, active()).pending).toBe(true);
      await expect(run(signal)).rejects.toThrow();
      expect(open).toHaveBeenCalledOnce();
    });
    it('journals before admission and never reuses a confirmation', async () => {
      const run = test();
      const signal = new AbortController().signal;
      const mock = vi.mocked(egress.openConnection).mockImplementationOnce(() => {
        expect(searchTestStatus(home, active()).pending).toBe(true);
        return Promise.resolve(reply(200, JSON.stringify(payload)));
      });
      expect(mock).not.toHaveBeenCalled();
      expect(await run(signal)).toContain('Exa search results');
      expect(mock.mock.calls[0]?.[0].body).toBe(
        JSON.stringify({
          query: ACCOUNT_TEST_PHRASE,
          numResults: 1,
          type: 'auto',
          contents: { highlights: true },
        }),
      );
      expect(searchTestStatus(home, active()).checked).toBeTypeOf('number');
      await expect(run(signal)).rejects.toThrow();
      expect(mock).toHaveBeenCalledOnce();
      const journal = readFileSync(join(home, '.relavium', 'mcp-authority.db'));
      for (const content of [ACCOUNT_TEST_PHRASE, secret, 'Offline page', 'https://docs.example'])
        expect(journal.includes(content)).toBe(false);
    });
    it('keeps the last dated check when a cancelled response arrives late', async () => {
      const mock = vi
        .mocked(egress.openConnection)
        .mockResolvedValueOnce(reply(200, '{"results":[]}'));
      await test()(new AbortController().signal);
      const prior = searchTestStatus(home, active()).checked;
      expect(prior).toBeTypeOf('number');
      const cancel = new AbortController();
      mock.mockImplementationOnce(() => {
        cancel.abort();
        return Promise.resolve(reply(200, JSON.stringify(payload)));
      });
      expect(await test()(cancel.signal)).toBeUndefined();
      expect(searchTestStatus(home, active()).checked).toBe(prior);
      expect(searchTestStatus(home, active()).summary).toContain('Outcome unknown');
      mock.mockResolvedValueOnce(reply(200, '{"results":[]}'));
      await test()(new AbortController().signal);
      expect(searchTestStatus(home, active()).summary).toContain('Earlier test');
      searchAccount(home, profile).change('save', accept, 'new-example');
      expect(searchTestStatus(home, active()).checked).toBeUndefined();
    });
    async function settings(
      work?: import('@relavium/db').EgressWorkOptions,
      offline = false,
      current = () => true,
      keyed = profile,
    ) {
      const { readGuidedSetup } = await import('./guided-setup.js');
      return readGuidedSetup(
        { home, cwd: home },
        { assertAdmitting: accept, ...(work ? { work } : {}) },
        offline
          ? undefined
          : {
              tty: { isTTY: true },
              profiles: { keyed, current, enabled: () => false },
              recipients: () => ({
                labels: ['Primary'],
                proof: 'd'.repeat(64),
                current: () => true,
              }),
            },
      ).keyed;
    }
    it('retains a successful check on the active key while retired key cleanup is pending', async () => {
      const erase = vi.spyOn(keys, 'delete').mockImplementationOnce(() => {
        throw new Error('cleanup pending');
      });
      expect(() =>
        searchAccount(home, profile).change('save', accept, 'synthetic-replacement'),
      ).toThrow();
      erase.mockRestore();
      egress.openConnection.mockResolvedValueOnce(reply(200, '{"results":[]}'));
      await test()(new AbortController().signal);
      const checked = searchTestStatus(home, active()).checked;
      if (checked === undefined) throw new Error('missing check');
      const view = await settings();
      for (const lines of [
        view?.lines,
        ...['test', 'use'].map((id) => view?.actions.find((action) => action.id === id)?.lines),
      ]) {
        expect(lines?.join(' ')).toContain('cleanup pending');
        expect(lines?.join(' ')).toContain(formatDateTime(new Date(checked).toISOString()));
      }
    });
    it('shows prior checks and continuing charges during local repair of a staged replacement', async () => {
      egress.openConnection.mockResolvedValueOnce(reply(200, '{"results":[]}'));
      await test()(new AbortController().signal);
      const checked = searchTestStatus(home, active()).checked;
      if (checked === undefined) throw new Error('missing check');
      const stage = vi.spyOn(keys, 'set').mockImplementationOnce(() => {
        throw new Error('incomplete');
      });
      expect(() =>
        searchAccount(home, profile).change('save', accept, 'replacement-fixture'),
      ).toThrow();
      stage.mockRestore();
      expect(searchAccount(home, profile).state).toBe('staged');
      for (const view of [
        await settings(undefined, true),
        await settings(undefined, false, () => false),
      ]) {
        expect(view?.status).toContain('Local key management only');
        expect(view?.actions.map((action) => action.id)).toEqual(['discard', 'remove']);
        expect(view?.lines.join(' ')).toContain(
          'Previous key · Checked · ' + formatDateTime(new Date(checked).toISOString()),
        );
        expect(view?.lines.join(' ')).toContain('can still use credits on the previous key');
      }
      expect(egress.openConnection).toHaveBeenCalledOnce();
    });
    it('does not lend an earlier verification to a replacement while setup loads', async () => {
      egress.openConnection.mockResolvedValueOnce(reply(200, '{"results":[]}'));
      await test()(new AbortController().signal);
      const rotate = vi
        .fn(() => true)
        .mockImplementationOnce(() => {
          searchAccount(home, profile).change('save', accept, 'replacement-fixture');
          return true;
        });
      const view = await settings(undefined, false, () => true, { ...profile, current: rotate });
      expect(rotate).toHaveBeenCalled();
      expect(view?.actions.some((action) => action.id === 'test' || action.id === 'use')).toBe(
        false,
      );
      expect(view?.tag).toBe('Needs review');
      expect((await settings())?.lines.join(' ')).toContain('not checked');
      expect(egress.openConnection).toHaveBeenCalledOnce();
    });
    it('closes a test on host withdrawal but keeps local repair', async () => {
      let eligible = true;
      const read = () => settings(undefined, false, () => eligible);
      const action = (await read())?.actions.find((row) => row.id === 'test');
      if (!action) throw new Error('Test not offered');
      egress.resolveHost.mockImplementationOnce(() => {
        eligible = false;
        return Promise.resolve(['93.184.216.34']);
      });
      await action.run('home', new AbortController().signal);
      expect(egress.openConnection).not.toHaveBeenCalled();
      const local = await read();
      expect(local?.actions.map((a) => a.id)).toEqual(['remove']);
      expect(local?.lines.join(' ')).toContain('Search not sent');
    });
    it('preserves a stopped test receipt for an earlier binding after rotation', async () => {
      egress.resolveHost.mockImplementationOnce(() => {
        searchAccount(home, profile).change('save', accept, 'replacement-fixture');
        return Promise.resolve(['93.184.216.34']);
      });
      await test()(new AbortController().signal);
      expect(egress.openConnection).not.toHaveBeenCalled();
      const status = searchTestStatus(home, active());
      expect(status.checked).toBeUndefined();
      expect(status.summary).toContain('Previous key · Search not sent');
      expect(status.pending).toBe(false);
    });
    it('keeps a dated observation and unresolved charge visible without a profile or key', async () => {
      egress.openConnection.mockResolvedValueOnce(reply(200, '{"results":[]}'));
      await test()(new AbortController().signal);
      const local = await settings(undefined, true);
      expect(local?.lines.join(' ')).toContain('Checked');
      expect(local?.lines.join(' ')).not.toContain('not checked');
      expect(local?.actions.map((a) => a.id)).toEqual(['remove']);
      egress.openConnection.mockRejectedValueOnce(new Error('sent with no response'));
      await test()(new AbortController().signal);
      searchAccount(home, profile).change('remove', accept);
      const after = await settings(undefined, true);
      expect(after?.lines.join(' ')).toContain('may have used credits');
      expect(after?.actions).toEqual([]);
      expect(egress.openConnection).toHaveBeenCalledTimes(2);
    });
    it.each(['lookup', 'close'])(
      'retains account-test %s until the raw work finishes',
      async (phase) => {
        const { EgressWorkScope } = await import('../engine/egress-work.js');
        const scope = new EgressWorkScope();
        let release: () => void = () => {};
        const tail = new Promise<void>((resolve) => {
          release = resolve;
        });
        const account = await settings(scope);
        const action = account?.actions.find((item) => item.id === 'test');
        if (!action) throw new Error('No account test.');
        const stop = new AbortController();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
        if (phase === 'lookup')
          egress.resolveHost.mockImplementationOnce(async () => {
            await tail;
            return ['93.184.216.34'];
          });
        else
          egress.openConnection.mockImplementationOnce((_hop, _signal, work) => {
            void work?.retainWork?.(() => tail);
            return Promise.resolve(reply(200, '{"results":[]}'));
          });
        try {
          const run = action.run('home', stop.signal);
          await vi.advanceTimersByTimeAsync(15001);
          const summary = await run;
          if (phase === 'lookup') expect(summary).toContain('Search not sent');
          else expect(summary).toContain('no matches');
          scope.seal();
          expect(scope.isComplete).toBe(false);
        } finally {
          release();
          scope.seal();
          await scope.done;
        }
        expect(scope.isComplete).toBe(true);
        expect(egress.openConnection).toHaveBeenCalledTimes(phase === 'close' ? 1 : 0);
      },
    );
    it('records a superseded test stopped before send separately from a newer paid attempt', async () => {
      const signal = new AbortController().signal;
      let lookup: (hosts: readonly string[]) => void = () => {};
      egress.resolveHost.mockImplementationOnce(
        () =>
          new Promise((done) => {
            lookup = done;
          }),
      );
      egress.openConnection.mockResolvedValueOnce(reply(402, ''));
      const first = test()(signal);
      await vi.waitFor(() => expect(egress.resolveHost).toHaveBeenCalledOnce());
      await test()(signal);
      lookup(['93.184.216.34']);
      expect(await first).toBeUndefined();
      const status = searchTestStatus(home, active());
      expect(status.summary).toContain('credits unavailable');
      expect(status.summary).toContain('Earlier test · Search not sent');
      expect(egress.openConnection).toHaveBeenCalledOnce();
    });
    it('can settle an older attempt during DNS without disarming the current test', async () => {
      const signal = new AbortController().signal;
      let respond: (value: HopResponse) => void = () => {
        throw new Error('No first send');
      };
      let lookup: (hosts: readonly string[]) => void = () => {
        throw new Error('No second lookup');
      };
      const mock = vi
        .mocked(egress.openConnection)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              respond = resolve;
            }),
        )
        .mockResolvedValueOnce(reply(200, '{"results":[]}'));
      const first = test()(signal);
      await vi.waitFor(() => expect(mock).toHaveBeenCalledOnce());
      const resolve = vi.mocked(egress.resolveHost).mockImplementationOnce(
        () =>
          new Promise((done) => {
            lookup = done;
          }),
      );
      const second = test()(signal);
      await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
      respond(reply(402, ''));
      expect(await first).toBeUndefined();
      expect(searchTestStatus(home, active()).pending).toBe(true);
      lookup(['93.184.216.34']);
      expect(await second).toContain('no matches');
      expect(mock).toHaveBeenCalledTimes(2);
      expect(searchTestStatus(home, active()).pending).toBe(false);
    });
    it('does not overwrite a newer result or retry a superseded attempt', async () => {
      const signal = new AbortController().signal;
      let respond: (response: HopResponse) => void = () => {
        throw new Error('no send');
      };
      const mock = vi
        .mocked(egress.openConnection)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              respond = resolve;
            }),
        )
        .mockResolvedValueOnce(reply(402, ''));
      const first = test()(signal);
      await vi.waitFor(() => expect(mock).toHaveBeenCalledOnce());
      expect(searchTestStatus(home, active()).summary).toContain('Previous test');
      expect(await test()(signal)).toContain('credits unavailable');
      expect(searchTestStatus(home, active()).pending).toBe(true);
      expect(searchTestStatus(home, active()).summary).toContain('Earlier test');
      respond(reply(200, JSON.stringify(payload)));
      expect(await first).toBeUndefined();
      expect(searchTestStatus(home, active()).summary).toContain('credits unavailable');
      expect(mock).toHaveBeenCalledTimes(2);
      expect(searchTestStatus(home, active()).pending).toBe(false);
      expect(searchTestStatus(home, active()).summary).toContain('Earlier test · Search sent');
      expect(searchTestStatus(home, active()).checked).toBeUndefined();
    });
  },
);

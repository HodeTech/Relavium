import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCliInvocation } from '../process/invocation.js';
import { admitProviderRoute } from '../providers/approved-route.js';
import { readProviderDefinition } from '../providers/definition-file.js';
import { previewProviderRoute } from '../providers/route-preview.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import * as terminalSecret from '../secrets/terminal-secret.js';
import { captureIo, OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import type { CommandInput, DispatchContext } from './input.js';
import { executeLazyCommand } from './lazy-dispatch.js';

vi.mock('../secrets/os-keychain.js', () => ({ createOsKeychainStore: vi.fn() }));
vi.mock('../secrets/read-secret.js', () => ({ readSecretFromStdin: vi.fn() }));

const provider = 'key-example';
const firstKey = 'synthetic-registry-key-a447';
const secondKey = 'synthetic-registry-key-b992';
let home: string;
let workspace: string;
let policy: string;
let stored: Map<string, string>;
let remove: ReturnType<typeof vi.fn<(ref: string) => boolean>>;

beforeEach(() => {
  vi.clearAllMocks();
  home = mkdtempSync(join(tmpdir(), 'relavium-route-key-'));
  workspace = join(home, 'work');
  mkdirSync(join(workspace, '.git'), { recursive: true });
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  writeFileSync(
    join(workspace, 'provider.toml'),
    `schema_version = 1
id = "${provider}"
name = "Key Example"
protocol = "openai-chat"
base_url = "https://api.example.com/v1"
[auth]
mode = "bearer"
[[routes]]
id = "adopted"
protocol = "openai-chat"
base_url = "https://region.example.com/api"
[routes.auth]
mode = "api-key"
`,
  );
  policy = join(home, 'policy.toml');
  stored = new Map();
  remove = vi.fn((ref: string) => stored.delete(ref));
  vi.mocked(createOsKeychainStore).mockReturnValue({
    get: (ref) => stored.get(ref) ?? null,
    set: (ref, key) => {
      stored.set(ref, key);
    },
    delete: remove,
  });
  vi.mocked(readSecretFromStdin).mockResolvedValue(firstKey);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { force: true, recursive: true });
});

async function invoke(
  id: string,
  arg: string,
  options: CommandInput['options'] = {},
  invocation?: DispatchContext['invocation'],
) {
  const captured = captureIo();
  const code = await executeLazyCommand(
    id,
    { positionals: [arg], options },
    {
      io: captured.io,
      ...(invocation === undefined ? {} : { invocation }),
      global: {
        cwd: workspace,
        json: true,
        color: false,
        configPath: undefined,
        verbosity: 'normal',
      },
    },
  );
  expect(captured.err()).toBe('');
  const outcome: unknown = JSON.parse(captured.out());
  for (const key of [firstKey, secondKey]) expect(captured.out()).not.toContain(key);
  return { code, outcome };
}

async function approve(generate = false) {
  const source = readProviderDefinition('provider.toml', workspace);
  if (!source.valid) throw new Error('Expected the fixture definition.');
  const preview = previewProviderRoute(source.definition, 'adopted');
  if (preview === undefined) throw new Error('Expected the fixture route.');
  writeFileSync(
    policy,
    `schema_version = 1
[[bindings]]
provider = "${provider}"
route = "adopted"
route_key = "${preview.routeKey}"
definition_sha256 = "${source.definitionSha256}"
credential_source = "keychain"
expires_at = "2090-01-01T00:00:00Z"
allow_operations = ["bind"${generate ? ', "generate"' : ''}]
`,
    { mode: 0o600 },
  );
  expect(
    await invoke('provider.rebind', provider, { route: 'adopted', bindingPolicy: policy }),
  ).toMatchObject({ code: 0 });
}

function setKey() {
  return invoke('provider.set-key', provider, { route: 'adopted', bindingPolicy: policy });
}

describe.skipIf(process.platform === 'win32')('custom provider key custody', () => {
  it('pins the first observed credential even when the keychain reference remains unchanged', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve(true);
    expect(await setKey()).toMatchObject({ code: 0 });
    const connection = admitProviderRoute({
      home,
      cwd: workspace,
      directory: join(home, '.relavium'),
      operation: 'generate',
      provider,
      route: 'adopted',
      policyFile: policy,
      env: {},
    });
    const signal = new AbortController().signal;
    await expect(connection.readCredential?.(signal)).resolves.toBe(firstKey);
    const account = stored.keys().next().value;
    if (account === undefined) throw new Error('Missing fixture binding');
    stored.set(account, secondKey);
    const start = vi.fn(() => Promise.resolve());
    expect(() => connection.startConnection(signal, start)).toThrow(/authorized/);
    expect(start).not.toHaveBeenCalled();
    await expect(connection.readCredential?.(signal)).rejects.toMatchObject({
      reason: 'route_changed',
    });
    stored.set(account, firstKey);
    await expect(connection.readCredential?.(signal)).rejects.toMatchObject({
      reason: 'route_changed',
    });
  });

  it('refuses unapproved routes and missing policy before opening the keychain or reading a key', async () => {
    await invoke('provider.import', 'provider.toml');
    expect(await setKey()).toMatchObject({ code: 2, outcome: { reason: 'route_review_required' } });
    await approve();
    expect(await invoke('provider.set-key', provider, { route: 'adopted' })).toMatchObject({
      code: 2,
      outcome: { reason: 'binding_policy_required' },
    });
    expect(
      await invoke('provider.set-key', provider, { route: 'default', bindingPolicy: policy }),
    ).toMatchObject({ code: 2, outcome: { reason: 'route_review_required' } });
    expect(readSecretFromStdin).not.toHaveBeenCalled();
    expect(createOsKeychainStore).not.toHaveBeenCalled();
  });

  it.each(['provider', 'route'])(
    'omits a credential-shaped %s from machine refusals',
    async (field) => {
      const synthetic = 'sk-' + 'fixtureonlyabcdefghi';
      const result = await invoke(
        'provider.remove-key',
        field === 'provider' ? synthetic : provider,
        { route: field === 'route' ? synthetic : 'adopted', force: true, ifDraft: 'invalid' },
      );
      expect(result).toMatchObject({ code: 2, outcome: { reason: 'invalid_definition' } });
      expect(JSON.stringify(result.outcome)).not.toContain(synthetic);
      expect(result.outcome).not.toHaveProperty(field);
      expect(createOsKeychainStore).not.toHaveBeenCalled();
    },
  );

  it('keeps the previous key until readback and never places key values in the registry', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    expect(await setKey()).toMatchObject({
      code: 0,
      outcome: { state: 'draft', bindingRevision: 1 },
    });
    const [original] = stored.keys();
    if (original === undefined) throw new Error('Expected a keychain account.');
    vi.mocked(readSecretFromStdin).mockResolvedValue(secondKey);
    vi.mocked(createOsKeychainStore).mockReturnValue({
      get: (ref) => {
        expect(stored.get(original)).toBe(firstKey);
        return stored.get(ref) ?? null;
      },
      set: (ref, key) => {
        expect(ref).not.toBe(original);
        stored.set(ref, key);
      },
      delete: remove,
    });
    expect(await setKey()).toMatchObject({
      code: 0,
      outcome: { bindingRevision: 2, credentialState: 'stored' },
    });
    expect(stored.has(original)).toBe(false);
    expect(await invoke('provider.explain', provider, { route: 'adopted' })).toMatchObject({
      outcome: { keyCustody: { state: 'recorded', revision: 2 } },
    });
    expect([...stored.values()]).toEqual([secondKey]);
    expect(remove).toHaveBeenCalledExactlyOnceWith(original);
    const history = readFileSync(join(home, '.relavium', 'history.db'));
    expect(history.includes(firstKey)).toBe(false);
    expect(history.includes(secondKey)).toBe(false);
  });

  recordingCase(
    'distinguishes failed readback, successful retry and deferred removal',
    async () => {
      await invoke('provider.import', 'provider.toml');
      await approve();
      vi.mocked(createOsKeychainStore).mockReturnValueOnce({
        get: () => null,
        set: (ref, key) => {
          stored.set(ref, key);
        },
        delete: remove,
      });
      await verifyRecording(['credential_failed'], async () => {
        expect(await setKey()).toMatchObject({
          code: 2,
          outcome: { reason: 'credential_unavailable' },
        });
      });
      await verifyRecording([], async () => {
        expect(await setKey()).toMatchObject({ code: 0 });
      });
      remove.mockImplementationOnce(() => {
        throw new KeychainUnavailableError('simulated locked keychain');
      });
      await verifyRecording(['cleanup_pending'], async () => {
        expect(
          await invoke('provider.remove-key', provider, { route: 'adopted', force: true }),
        ).toMatchObject({ code: 0, outcome: { cleanupPending: true } });
      });
    },
  );

  it('keeps the last complete binding after readback failure and reclaims the unused key on retry', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    await setKey();
    const [original] = stored.keys();
    vi.mocked(readSecretFromStdin).mockResolvedValue(secondKey);
    vi.mocked(createOsKeychainStore).mockReturnValueOnce({
      get: () => null,
      set: (ref, key) => {
        stored.set(ref, key);
      },
      delete: remove,
    });
    expect(await setKey()).toMatchObject({
      code: 2,
      outcome: { reason: 'credential_unavailable' },
    });
    expect(stored.size).toBe(2);
    expect(remove).not.toHaveBeenCalled();
    expect(await setKey()).toMatchObject({ code: 0, outcome: { bindingRevision: 2 } });
    expect(stored.size).toBe(1);
    expect(stored.has(original ?? '')).toBe(false);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('keeps old custody dormant when the operator replaces the approved definition', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    await setKey();
    const before = readProviderDefinition('provider.toml', workspace);
    if (!before.valid) throw new Error('Expected the original provider draft.');
    const fixture = join(workspace, 'provider.toml');
    writeFileSync(
      fixture,
      readFileSync(fixture, 'utf8').replace('region.example.com', 'alternate.example.com'),
    );
    expect(
      await invoke('provider.import', 'provider.toml', { replace: '1:' + before.definitionSha256 }),
    ).toMatchObject({ code: 0, outcome: { revision: 2 } });
    const current = await invoke('provider.explain', provider, { route: 'adopted' });
    expect(current.outcome).not.toHaveProperty('keyCustody');
    expect(current.outcome).not.toHaveProperty('routeApproval');
    expect(await setKey()).toMatchObject({ code: 2, outcome: { reason: 'route_review_required' } });
    expect([...stored.values()]).toEqual([firstKey]);
    expect(remove).not.toHaveBeenCalled();
  });

  it('removes former keys only from the reviewed draft when given a version', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    await setKey();
    const before = readProviderDefinition('provider.toml', workspace);
    if (!before.valid) throw new Error('Expected the original provider draft.');
    const fixture = join(workspace, 'provider.toml');
    const original = readFileSync(fixture, 'utf8');
    const reduced = original.slice(0, original.indexOf('[[routes]]'));
    writeFileSync(fixture, reduced);
    const after = readProviderDefinition('provider.toml', workspace);
    if (!after.valid) throw new Error('Expected the reduced provider draft.');
    expect(
      await invoke('provider.import', 'provider.toml', { replace: '1:' + before.definitionSha256 }),
    ).toMatchObject({ code: 0, outcome: { revision: 2, removedRoutes: ['adopted'] } });
    expect(await setKey()).toMatchObject({ code: 2, outcome: { reason: 'route_not_found' } });
    const oldChallenge = '2:' + after.definitionSha256;
    writeFileSync(fixture, original);
    expect(
      await invoke('provider.import', 'provider.toml', { replace: oldChallenge }),
    ).toMatchObject({
      code: 0,
      outcome: { revision: 3 },
    });
    await approve();
    vi.mocked(readSecretFromStdin).mockResolvedValue(secondKey);
    await setKey();
    const removal = (ifDraft: string) =>
      invoke('provider.remove-key', provider, { route: 'adopted', force: true, ifDraft });
    expect(await removal(oldChallenge)).toMatchObject({ code: 2, outcome: { reason: 'conflict' } });
    expect([...stored.values()]).toEqual([secondKey]);

    writeFileSync(fixture, reduced);
    expect(
      await invoke('provider.import', 'provider.toml', { replace: '3:' + before.definitionSha256 }),
    ).toMatchObject({ code: 0, outcome: { revision: 4 } });
    expect(await removal(oldChallenge)).toMatchObject({ code: 2, outcome: { reason: 'conflict' } });
    expect(await removal('4:' + after.definitionSha256)).toMatchObject({
      code: 0,
      outcome: { credentialState: 'removed' },
    });
    expect(stored.size).toBe(0);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('reports an expired policy in terminal and JSON with a recorded key', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    await setKey();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2090, 0, 2));
    try {
      const captured = captureIo();
      expect(
        await executeLazyCommand(
          'provider.explain',
          { positionals: [provider], options: { route: 'adopted' } },
          {
            io: captured.io,
            global: {
              cwd: workspace,
              json: false,
              color: false,
              configPath: undefined,
              verbosity: 'normal',
            },
          },
        ),
      ).toBe(0);
      expect(captured.out()).toContain(
        'Route policy expired. Renew it and review the route again.',
      );
      expect(captured.out()).not.toContain('Route approved');
      expect(await invoke('provider.explain', provider, { route: 'adopted' })).toMatchObject({
        outcome: {
          routeApproval: { state: 'expired' },
          keyCustody: { state: 'recorded', revision: 1 },
        },
      });
    } finally {
      clock.mockRestore();
    }
  });

  it.each(['cancel', 'escape', 'eof', 'close', 'abort', 'confirm'])(
    'holds custody through an interactive built-in removal: %s',
    async (action) => {
      const input = new OwnedTtyInput();
      const output = new OwnedTtyOutput();
      const terminal = vi.spyOn(terminalSecret, 'isSameSecretTerminal').mockReturnValue(true);
      const captured = captureIo({});
      const invocation = createCliInvocation({ setExitCode: vi.fn(), exit: vi.fn() });
      const close = vi.fn();
      stored.set('anthropic:default', firstKey);
      vi.mocked(createOsKeychainStore).mockReturnValue({
        get: (ref) => stored.get(ref) ?? null,
        set: vi.fn(),
        delete: remove,
        claimBuiltIn: () => Promise.resolve({ verify: () => true, close }),
      });
      try {
        const pending = executeLazyCommand(
          'provider.remove-key',
          { positionals: ['anthropic'], options: {} },
          {
            invocation,
            io: {
              ...captured.io,
              stdin: input,
              nativeStdin: input,
              nativeStdout: output,
              stdinIsTty: true,
              stdoutIsTty: true,
            },
            global: {
              cwd: workspace,
              json: false,
              color: false,
              configPath: undefined,
              verbosity: 'normal',
            },
          },
        );
        await vi.waitFor(
          () => expect(output.frames.join('')).toContain('Remove the stored API key'),
          { timeout: 3000, interval: 15 },
        );
        expect(remove).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
        if (action !== 'cancel')
          input.emit('keypress', undefined, { name: 'down', sequence: '\x1b[B' });
        if (action === 'escape')
          input.emit('keypress', '\x1b', { name: 'escape', sequence: '\x1b' });
        else if (action === 'eof') input.push(null);
        else if (action === 'close') input.destroy();
        else if (action === 'abort') invocation.finiteExit.signal(2);
        else input.emit('keypress', '\r', { name: 'return', sequence: '\r' });
        const exit = await pending;
        if (action === 'abort') expect(invocation.registry.observations.exitCode()).toBe(130);
        else expect(exit).toBe(0);
        expect(close).toHaveBeenCalledOnce();
        expect(input.isRaw).toBe(false);
        expect(input.listenerCount('keypress')).toBe(0);
        expect(output.listenerCount('resize')).toBe(0);
        expect(output.frames.join('') + captured.out() + captured.err()).not.toContain(firstKey);
        if (action === 'confirm') {
          expect(remove).toHaveBeenCalledOnce();
          expect(stored.has('anthropic:default')).toBe(false);
        } else {
          expect(remove).not.toHaveBeenCalled();
          expect(stored.get('anthropic:default')).toBe(firstKey);
        }
      } finally {
        terminal.mockRestore();
        input.destroy();
        output.destroy();
      }
    },
  );

  it.each([false, true])(
    'requires explicit removal of a built-in key through the real dispatcher, JSON %s',
    async (json) => {
      const captured = captureIo({});
      const context = {
        io: { ...captured.io, stdinIsTty: json, stdoutIsTty: json },
        global: {
          cwd: workspace,
          json,
          color: false,
          configPath: undefined,
          verbosity: 'normal' as const,
        },
      };
      const dispatch = (force: boolean) =>
        executeLazyCommand(
          'provider.remove-key',
          {
            positionals: ['anthropic'],
            options: force ? { force: true } : {},
          },
          context,
        );
      stored.set('anthropic:default', firstKey);
      await expect(dispatch(false)).rejects.toThrow('--force');
      expect(createOsKeychainStore).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      vi.mocked(createOsKeychainStore).mockReturnValue({
        get: () => null,
        set: () => {},
        delete: remove,
        claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
      });
      expect(await dispatch(true)).toBe(0);
      expect(remove).toHaveBeenCalledWith('anthropic:default');
      expect(remove).toHaveBeenCalledOnce();
      expect(captured.out() + captured.err()).not.toContain(firstKey);
    },
  );

  it('keeps both key commands headless in CI even when it receives a pseudo-terminal', async () => {
    const invocation = createCliInvocation({ setExitCode: vi.fn(), exit: vi.fn() });
    for (const action of ['set-key', 'remove-key'] as const) {
      const captured = captureIo({ CI: 'true' });
      const code = await executeLazyCommand(
        `provider.${action}`,
        { positionals: [provider], options: {} },
        {
          invocation,
          io: { ...captured.io, stdinIsTty: true, stdoutIsTty: true },
          global: {
            cwd: workspace,
            json: false,
            color: false,
            configPath: undefined,
            verbosity: 'normal',
          },
        },
      );
      expect(code).toBe(2);
      expect(captured.out()).toBe('');
      expect(captured.err()).toContain(action === 'set-key' ? 'through a pipe' : '--force');
    }
    expect(readSecretFromStdin).not.toHaveBeenCalled();
    expect(createOsKeychainStore).not.toHaveBeenCalled();
  });

  it('does not give a copied registry custody or cleanup authority over the original', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    await setKey();
    const originalService = vi.mocked(createOsKeychainStore).mock.calls.at(-1)?.[0];
    const originalHome = home;
    const copy = join(originalHome, 'copy');
    mkdirSync(join(copy, '.relavium'), { mode: 0o700, recursive: true });
    copyFileSync(join(home, '.relavium', 'history.db'), join(copy, '.relavium', 'history.db'));
    vi.stubEnv('HOME', copy);
    vi.stubEnv('USERPROFILE', copy);
    const explained = await invoke('provider.explain', provider, { route: 'adopted' });
    expect(explained.outcome).not.toHaveProperty('keyCustody');
    expect(
      await invoke('provider.remove-key', provider, { route: 'adopted', force: true }),
    ).toMatchObject({ code: 0, outcome: { credentialState: 'removed' } });
    const copiedService = vi.mocked(createOsKeychainStore).mock.calls.at(-1)?.[0];
    expect(copiedService).toBeDefined();
    expect(copiedService).not.toEqual(originalService);
    expect(remove).not.toHaveBeenCalled();
    expect([...stored.values()]).toEqual([firstKey]);
    vi.stubEnv('HOME', originalHome);
    vi.stubEnv('USERPROFILE', originalHome);
    expect(await invoke('provider.explain', provider, { route: 'adopted' })).toMatchObject({
      outcome: { keyCustody: { state: 'recorded', revision: 1 } },
    });
  });

  it.each(['set-key', 'remove-key'] as const)(
    'reports committed %s if cleanup is interrupted',
    async (action) => {
      await invoke('provider.import', 'provider.toml');
      await approve();
      await setKey();
      const invocation = createCliInvocation({ setExitCode: vi.fn(), exit: vi.fn() });
      remove.mockImplementationOnce((ref) => {
        invocation.finiteExit.signal(2);
        return stored.delete(ref);
      });
      vi.mocked(readSecretFromStdin).mockResolvedValue(secondKey);
      const result = await invoke(
        `provider.${action}`,
        provider,
        action === 'set-key'
          ? { route: 'adopted', bindingPolicy: policy }
          : { route: 'adopted', force: true },
        invocation,
      );
      expect(invocation.registry.termination).toBeDefined();
      expect(result.outcome).toMatchObject({
        status: 'ok',
        credentialState: action === 'set-key' ? 'stored' : 'removed',
        cleanupPending: true,
      });
    },
  );

  it('requires explicit removal and retries a deferred keychain cleanup', async () => {
    await invoke('provider.import', 'provider.toml');
    await approve();
    await setKey();
    expect(await invoke('provider.remove-key', provider, { route: 'adopted' })).toMatchObject({
      code: 2,
      outcome: { reason: 'confirmation_required' },
    });
    expect(remove).not.toHaveBeenCalled();
    remove.mockImplementationOnce(() => {
      throw new KeychainUnavailableError('simulated locked keychain');
    });
    expect(
      await invoke('provider.remove-key', provider, { route: 'adopted', force: true }),
    ).toMatchObject({ code: 0, outcome: { credentialState: 'removed', cleanupPending: true } });
    expect(stored.size).toBe(1);
    expect(
      await invoke('provider.remove-key', provider, { route: 'adopted', force: true }),
    ).toMatchObject({ code: 0, outcome: { credentialState: 'unchanged' } });
    expect(stored.size).toBe(0);
  });
});

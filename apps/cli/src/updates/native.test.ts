import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { helperEnvironment, nativeDelivery, pendingRequest } from './native.js';
import {
  editNativePreferences,
  editPreferences,
  readNativePreferences,
  readPreferences,
  type NativeSummary,
  type Preferences,
} from './preferences.js';
import { UpdateError } from './release.js';
import { createNativeUpdates, updateErrorMessage } from './service.js';

const current = '0.2.0';
const stable: NativeSummary = {
  version: '0.3.0',
  bytes: 56_000_000,
  compatibility: 'compatible',
  notes: 'Large update',
};
const line: NativeSummary = { ...stable, version: '0.2.8', notes: 'Fixes a bug' };
const day = 86_400_000;
function fixture() {
  let stamp = 100;
  let prefs: Preferences = { mode: 'manual' };
  let local: ReturnType<ReturnType<typeof nativeDelivery>['inspect']> = {
    managed: true,
    selected: current,
  };
  const verify = vi.fn(() => Promise.resolve('helper'));
  const check = vi
    .fn<ReturnType<typeof nativeDelivery>['check']>()
    .mockResolvedValue({ state: 'checked', stable, line });
  const stage = vi.fn<ReturnType<typeof nativeDelivery>['stage']>((version, automatic) => {
    local = { ...local, pending: version, pendingAutomatic: automatic, downloaded: version };
    return Promise.resolve();
  });
  const cancel = vi.fn<ReturnType<typeof nativeDelivery>['cancel']>(() => {
    local = { managed: true, selected: current };
    return Promise.resolve();
  });
  const store = {
    current,
    delivery: { inspect: () => local, verify, check, stage, cancel },
    read: () => prefs,
    edit: (change: (before: Preferences) => Preferences) => {
      prefs = change(prefs);
      return prefs;
    },
    now: () => stamp,
  };
  const service = createNativeUpdates(store);
  return {
    service,
    second: createNativeUpdates(store),
    check,
    verify,
    cancel,
    stage,
    setLocal: (state: typeof local) => {
      local = state;
    },
    preferences: store.read,
    setRequest: (id: string) => {
      local = { ...local, [pendingRequest]: id };
    },
    advance: () => {
      stamp += day;
    },
  };
}

it('uses a shared daily reservation even during failed checks and keeps the last good result', async () => {
  const { service, second, check, stage, advance } = fixture();
  expect(service.readStatus()).toMatchObject({
    source: 'native',
    current,
    mode: 'manual',
    selected: current,
  });
  await service.background();
  await service.changeMode('notify');
  expect(check).not.toHaveBeenCalled();
  const notices = await Promise.all([service.background(), second.background()]);
  expect(notices.filter(Boolean)).toEqual(['Relavium 0.3.0 available · /update']);
  expect(check).toHaveBeenCalledTimes(1);
  advance();
  check.mockRejectedValueOnce(new UpdateError('clock'));
  expect(await second.background()).toContain('/update');
  await service.background();
  expect(check).toHaveBeenCalledTimes(2);
  expect(service.readStatus()).toMatchObject({ checkedAt: 100, stable, line, failure: 'clock' });
  await service.checkNow();
  expect(second.readStatus().failure).toBeUndefined();
  expect(stage).not.toHaveBeenCalled();
});

it('only stages the current-line patch, then revokes a queued automatic activation across sessions', async () => {
  const { service, second, stage, cancel } = fixture();
  await service.changeMode('automatic');
  expect(await service.background()).toContain('0.2.8 ready for next start');
  expect(stage).toHaveBeenCalledTimes(1);
  expect(second.readStatus()).toMatchObject({
    current,
    selected: current,
    pending: '0.2.8',
    pendingAutomatic: true,
    downloaded: '0.2.8',
    available: '0.3.0',
  });
  await expect(second.cancel({ ...second.readStatus(), pending: '0.3.0' })).rejects.toThrow(
    'ownership',
  );
  await second.changeMode('manual');
  expect(cancel).toHaveBeenCalledWith('0.2.8', true, undefined, undefined);
  expect(service.readStatus().pending).toBeUndefined();
});

it.each([
  [line.version, stable.version],
  [stable.version, line.version],
])('keeps independent skips for %s then %s across sessions', async (first, last) => {
  const { service, second, stage, advance } = fixture();
  await service.changeMode('automatic');
  await service.checkNow();
  await service.skip(first);
  await second.skip(last);
  advance();
  expect(await service.background()).toBeUndefined();
  expect(stage).not.toHaveBeenCalled();
  expect(second.readStatus().skippedVersions).toEqual([first, last]);
  expect((await service.install('latest')).pending).toBe(line.version);
});

it('skips a queued patch but still offers a manual install without revoking it on a mode change', async () => {
  const { service, second, stage, cancel, advance } = fixture();
  await service.changeMode('automatic');
  await service.background();
  await second.skip(line.version);
  expect(cancel).toHaveBeenCalledTimes(1);
  advance();
  expect(await service.background()).toContain(stable.version);
  expect(stage).toHaveBeenCalledTimes(1);
  expect((await service.checkNow()).line).toEqual(line);
  expect((await service.install('latest')).pending).toBe(line.version);
  await second.changeMode('manual');
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(service.readStatus().pendingAutomatic).toBe(false);
  await service.cancel(service.readStatus());
  expect(cancel).toHaveBeenCalledTimes(2);
});

it.each(['migration', 'launcher'] as const)(
  'holds %s releases for review',
  async (compatibility) => {
    const { service, check, stage } = fixture();
    await service.changeMode('automatic');
    check.mockResolvedValue({ state: 'checked', stable, line: { ...line, compatibility } });
    await service.background();
    expect(stage).not.toHaveBeenCalled();
    await expect(service.install('0.1.1')).rejects.toThrow('older');
    check.mockResolvedValue({ state: 'checked', stable, line: null });
    await expect(service.install('latest')).rejects.toThrow('review');
    expect((await service.install(stable.version)).pending).toBe(stable.version);
  },
);

it('checks consent again after asynchronous helper verification', async () => {
  const { service, second, check, verify } = fixture();
  await service.changeMode('automatic');
  check.mockImplementationOnce(async (_signal, authorized) => {
    await second.changeMode('manual');
    expect(authorized?.()).toBe(false);
    throw new UpdateError('cancelled');
  });
  expect(await service.background()).toBeUndefined();
  verify.mockRejectedValueOnce(new UpdateError('ownership'));
  await expect(service.changeMode('automatic')).rejects.toThrow('ownership');
  expect(service.readStatus().mode).toBe('manual');
});

it.each(['manual', 'notify', 'automatic'] as const)(
  'refuses a stale opt-in even when Manual was re-saved over %s',
  async (initial) => {
    const { service, second, verify, preferences } = fixture();
    if (initial !== 'manual') await service.changeMode(initial);
    verify.mockImplementationOnce(async () => {
      await second.changeMode('manual');
      return 'helper';
    });
    await expect(service.changeMode('automatic')).rejects.toThrow('preference-changed');
    expect(preferences()).toEqual({ mode: 'manual', revision: initial === 'manual' ? 1 : 2 });
    expect(await service.background()).toBeUndefined();
  },
);

it('preserves unrelated concurrent cache writes during verification', async () => {
  const { service, second, verify, preferences } = fixture();
  verify.mockImplementationOnce(async () => {
    await second.checkNow();
    return 'helper';
  });
  await service.changeMode('notify');
  expect(preferences()).toMatchObject({
    mode: 'notify',
    revision: 1,
    checkedAt: 100,
    native: { stable, line },
  });
});

it.each(['check', 'install', 'latest', 'cancel', 'manual'])(
  'stops the background writer and waits for exit before %s',
  async (action) => {
    const { service, check, stage, cancel } = fixture();
    await service.changeMode('automatic');
    if (action === 'cancel') await service.install(line.version);
    stage.mockClear();
    let release: () => void = () => {
      throw new Error('No check started');
    };
    check.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          release = () => {
            reject(new UpdateError('cancelled'));
          };
        }),
    );
    const work = service.background();
    const explicit = new AbortController();
    const user =
      action === 'check'
        ? service.checkNow(explicit.signal)
        : action === 'manual'
          ? service.changeMode('manual')
          : action === 'cancel'
            ? service.cancel(service.readStatus())
            : service.install(action === 'latest' ? 'latest' : line.version);
    expect(check.mock.calls[0]?.[0]?.aborted).toBe(true);
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(1);
    expect(stage).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    release();
    expect(await work).toBeUndefined();
    const state = await user;
    expect(state.failure).toBeUndefined();
    if (action === 'manual') expect(check.mock.calls[0]?.[1]?.()).toBe(false);
    if (action === 'cancel') expect(cancel).toHaveBeenCalledOnce();
    if (action === 'install' || action === 'latest') expect(stage).toHaveBeenCalledOnce();
    if (action === 'check') {
      expect(check.mock.calls[1]).toEqual([explicit.signal, undefined]);
      expect(explicit.signal.aborted).toBe(false);
      expect(state.stable).toEqual(stable);
    }
  },
);

it('does not spend a reservation on a damaged installation or a superseded session', async () => {
  const { service, setLocal, check, preferences } = fixture();
  await service.changeMode('notify');
  setLocal({ managed: false });
  expect(await service.background()).toContain('repair');
  expect(preferences().attemptedAt).toBeUndefined();
  setLocal({ managed: false, selected: line.version });
  await expect(service.checkNow()).rejects.toThrow('restart');
  expect(await service.background()).toContain('Restart');
  expect(check).not.toHaveBeenCalled();
  setLocal({ managed: true, selected: current });
  await service.background();
  expect(check).toHaveBeenCalledOnce();
});

it('reports pending updates offline and distinguishes a different pending target', async () => {
  const { service, check, stage } = fixture();
  const staged = await service.install(line.version);
  expect(await service.install('latest')).toEqual(staged);
  expect(await service.install(line.version)).toEqual(staged);
  await expect(service.install(stable.version)).rejects.toThrow('pending');
  expect(stage).toHaveBeenCalledOnce();
  expect(check).not.toHaveBeenCalled();
});

it('accepts concurrent cancellation of the same intent but never cancels its replacement', async () => {
  const { service, second, cancel } = fixture();
  const staged = await service.install(line.version);
  cancel.mockImplementationOnce(async () => {
    await second.cancel(staged);
    throw new UpdateError('ownership');
  });
  expect((await service.cancel(staged)).pending).toBeUndefined();
  expect((await second.cancel(staged)).pending).toBeUndefined();
  expect(cancel).toHaveBeenCalledTimes(2);
});

it('waits for a cancelled transfer to retract its own publication before reconciling', async () => {
  const { service, setLocal, stage, cancel } = fixture();
  await service.changeMode('automatic');
  stage.mockImplementationOnce(
    (_version, _automatic, signal) =>
      new Promise((_, reject) => {
        setLocal({
          managed: true,
          selected: current,
          pending: line.version,
          pendingAutomatic: true,
          [pendingRequest]: 'a'.repeat(32),
        });
        signal?.addEventListener(
          'abort',
          () =>
            queueMicrotask(() => {
              setLocal({ managed: true, selected: current });
              reject(new UpdateError('cancelled'));
            }),
          { once: true },
        );
      }),
  );
  const pending = service.background();
  await vi.waitFor(() => expect(service.readStatus().pending).toBe(line.version));
  expect((await service.changeMode('manual')).pending).toBeUndefined();
  expect(await pending).toBeUndefined();
  expect(cancel).not.toHaveBeenCalled();
});

it('publishes automatic download start, progress and completion until unsubscribe', async () => {
  const { service, stage, advance } = fixture();
  await service.changeMode('automatic');
  const finish = stage.getMockImplementation();
  if (!finish) throw new Error('No fixture stage');
  stage.mockImplementationOnce((...args) => {
    args[4]?.(30);
    args[4]?.(100);
    return finish(...args);
  });
  const frames: (string | number | undefined)[] = [];
  const unsubscribe = service.subscribe(() => {
    const state = service.readStatus();
    frames.push(state.pending ?? state.progress ?? state.downloading);
  });
  await service.background();
  unsubscribe();
  advance();
  await service.background();
  expect(frames).toEqual([line.version, 30, 100, line.version]);
});

it('cannot cancel a replacement request for the same version and mode', async () => {
  const { service, second, setRequest, cancel } = fixture();
  await service.install(line.version);
  const original = service.readStatus();
  setRequest('a'.repeat(32));
  const reviewed = service.readStatus();
  expect(JSON.stringify(reviewed)).not.toContain('a'.repeat(32));
  await expect(service.cancel(original)).rejects.toThrow('ownership');
  setRequest('b'.repeat(32));
  await expect(second.cancel(reviewed)).rejects.toThrow('ownership');
  expect(cancel).not.toHaveBeenCalled();
  await second.cancel(second.readStatus());
  expect(cancel).toHaveBeenCalledWith(line.version, false, undefined, 'b'.repeat(32));
});

it('clears the previous failure only when retrying the exact install succeeds', async () => {
  const { service, stage } = fixture();
  stage.mockRejectedValueOnce(new UpdateError('space'));
  await expect(service.install(line.version)).rejects.toThrow('space');
  expect(service.readStatus().failure).toBe('space');
  const next = await service.install(line.version);
  expect(next.pending).toBe(line.version);
  expect(next.failure).toBeUndefined();
  expect(next.held).toBeUndefined();
});

it('keeps a concurrent failure with the same code and timestamp on another successful retry', async () => {
  const { service, second, stage, check } = fixture();
  const finish = stage.getMockImplementation();
  if (!finish) throw new Error('No fixture stage');
  stage.mockRejectedValueOnce(new UpdateError('space'));
  await expect(service.install(line.version)).rejects.toThrow('space');
  stage.mockImplementationOnce(async (...args) => {
    check.mockRejectedValueOnce(new UpdateError('space'));
    await expect(second.checkNow()).rejects.toThrow('space');
    await finish(...args);
  });
  expect((await service.install(line.version)).failure).toBe('space');
  expect(second.readStatus().failure).toBe('space');
});

it('keeps a failed check separate from an actual change to the pending recommendation', async () => {
  const { service, second, check } = fixture();
  await service.changeMode('automatic');
  await service.background();
  check.mockRejectedValueOnce(new UpdateError('connectivity'));
  await expect(second.checkNow()).rejects.toThrow('connectivity');
  expect(service.readStatus()).toMatchObject({ pending: line.version, failure: 'connectivity' });
  expect(service.readStatus().held).toBeUndefined();
  check.mockResolvedValueOnce({ state: 'checked', stable, line: { ...line, version: '0.2.9' } });
  expect(await second.checkNow()).toMatchObject({ pending: line.version, held: 'changed' });
  expect((await service.cancel(service.readStatus())).pending).toBeUndefined();
});

it('passes both Windows installation locations without leaking credentials into alias repair', () => {
  const source = {
    APPDATA: 'roaming',
    LOCALAPPDATA: 'local',
    HTTPS_PROXY: 'https://proxy.invalid',
    PROVIDER_SECRET: 'private',
    PATH: 'project',
  };
  expect(helperEnvironment('home', false, source, true)).toEqual({
    HOME: 'home',
    USERPROFILE: 'home',
    APPDATA: 'roaming',
    LOCALAPPDATA: 'local',
  });
});

it('only passes absolute trust inputs online and a private scratch location on Unix', () => {
  const base = tmpdir();
  const source = {
    TMPDIR: base,
    SSL_CERT_FILE: join(base, 'cert'),
    SSL_CERT_DIR: base,
    NODE_EXTRA_CA_CERTS: join(base, 'ca'),
  };
  expect(helperEnvironment('home', true, source, false)).toEqual({ HOME: 'home', ...source });
  expect(helperEnvironment('home', false, source, false)).toEqual({ HOME: 'home', TMPDIR: base });
  expect(helperEnvironment('home', true, { SSL_CERT_FILE: './cert', TMPDIR: '.' }, false)).toEqual({
    HOME: 'home',
  });
});

describe.skipIf(process.platform === 'win32')('native maintenance protocol', () => {
  let home: string;
  let folder: string;
  let root: string;
  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-native-updates-')));
    root = join(home, '.local', 'share', 'relavium-native');
    folder = join(root, 'versions', current);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    mkdirSync(join(home, '.local', 'bin'), { mode: 0o700 });
    writeFileSync(join(home, '.local', 'bin', 'relavium'), 'launcher', { mode: 0o755 });
    vi.stubEnv('SUDO_USER', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  function helper(command: string) {
    const data = '#!/bin/sh\n' + command + '\n';
    writeFileSync(join(folder, 'maintain'), data, { mode: 0o755 });
    const manifest = JSON.stringify({
      protocol: 1,
      version: current,
      files: { maintain: hash(data) },
    });
    writeFileSync(join(folder, 'files.json'), manifest, { mode: 0o600 });
    writeFileSync(
      join(root, 'selection.json'),
      JSON.stringify({
        protocol: 1,
        current: { version: current, manifest: hash(manifest) },
        launcher: hash('launcher'),
        npmBackup: hash('previous npm launcher'),
      }),
      { mode: 0o600 },
    );
    return nativeDelivery(current, folder, home);
  }
  it('keeps npm consent and data separate and only spawns the verified helper with a clean environment', async () => {
    vi.stubEnv('PROVIDER_SECRET', 'do-not-pass');
    vi.stubEnv('HTTPS_PROXY', 'https://proxy.invalid');
    vi.stubEnv('npm_config_proxy', 'ignored');
    editPreferences(() => ({ mode: 'automatic', latest: '0.3.2' }), home);
    expect(readNativePreferences(home)).toEqual({ mode: 'manual' });
    const response = JSON.stringify({
      state: 'checked',
      stable: { ...stable, notes: 'A\u001b[31mB\nC\u202e' },
      line,
    });
    const delivery = helper(
      'echo "$*|$PROVIDER_SECRET|$HTTPS_PROXY|$npm_config_proxy" > "$HOME/action"\nprintf "%s" \'' +
        response +
        "'",
    );
    const service = createNativeUpdates({
      current,
      delivery,
      read: () => readNativePreferences(home),
      edit: (change) => editNativePreferences(change, home),
      now: () => 100,
    });
    expect(service.readStatus()).toMatchObject({ mode: 'manual', managed: true });
    await service.background();
    expect(() => readFileSync(join(home, 'action'))).toThrow();
    const checked = await service.checkNow();
    expect(checked.stable?.notes).toBe('AB C');
    expect(readFileSync(join(home, 'action'), 'utf8')).toBe(
      'check 0.2.0||https://proxy.invalid|\n',
    );
    expect(readPreferences(home)).toEqual({ mode: 'automatic', latest: '0.3.2' });
    expect(readNativePreferences(home).native?.line).toEqual(line);
    writeFileSync(join(folder, 'maintain'), '#!/bin/sh\nexit 0');
    await expect(service.changeMode('automatic')).rejects.toThrow('ownership');
    await expect(service.checkNow()).rejects.toThrow('ownership');
    expect(service.readStatus().mode).toBe('manual');
  });
  it('rejects stale manifests, unexpected output, oversized replies and leaked error strings', async () => {
    const delivery = helper('echo PRIVATE; exit 1');
    await expect(delivery.check()).rejects.toThrow('trust');
    writeFileSync(join(folder, 'files.json'), '{}');
    await expect(delivery.check()).rejects.toThrow('ownership');
    await expect(helper('echo ' + 'x'.repeat(8193)).check()).rejects.toThrow();
    await expect(
      helper('echo \'{"state":"error","reason":"space"}\'; exit 1').check(),
    ).rejects.toThrow('space');
    expect(updateErrorMessage(new Error('PRIVATE'))).not.toContain('PRIVATE');
  });

  it('rejects an unexecutable helper and clears the staging timers', async () => {
    const delivery = helper('exit 0');
    chmodSync(join(folder, 'maintain'), 0o600);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await expect(delivery.stage(line.version, false)).rejects.toThrow('ownership');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it('accepts a migrated selection and reports the persisted hold on the queued release', () => {
    const delivery = helper('exit 1');
    writeFileSync(
      join(root, 'pending.json'),
      JSON.stringify({
        from: {
          version: current,
          manifest: hash(readFileSync(join(folder, 'files.json'), 'utf8')),
        },
        to: { version: line.version, manifest: hash('patch') },
        automatic: true,
        request: 'd'.repeat(32),
        held: 'withdrawn',
      }),
    );
    expect(delivery.inspect()).toMatchObject({
      managed: true,
      pending: line.version,
      held: 'withdrawn',
    });
  });
  it('streams only structured transfer progress without forwarding stderr', async () => {
    const progress = vi.fn();
    const result = 'echo \'{"state":"pending","version":"0.2.8"}\'';
    const delivery = helper(
      [
        "printf '{\"prog' >&2",
        "echo 'ress\":10}' >&2",
        'echo \'{"progress":50}\' >&2',
        'echo \'{"progress":100}\' >&2',
        result,
      ].join('\n'),
    );
    await delivery.stage(line.version, false, undefined, undefined, progress);
    expect(progress.mock.calls).toEqual([[10], [50], [100]]);
    progress.mockClear();
    await expect(
      helper('echo \'{"progress":123,"private":"SECRET"}\' >&2\n' + result).stage(
        line.version,
        false,
        undefined,
        undefined,
        progress,
      ),
    ).rejects.toThrow('trust');
    expect(progress).not.toHaveBeenCalled();
  });

  it('uses the background grant and waits for the helper to observe revocation', async () => {
    const delivery = helper(
      [
        'echo "$*" > "$HOME/action"',
        'if read -r line; then exit 2; fi',
        'echo stopped > "$HOME/stopped"',
      ].join('\n'),
    );
    const controller = new AbortController();
    const check = delivery.check(controller.signal, () => true);
    await vi.waitFor(() =>
      expect(readFileSync(join(home, 'action'), 'utf8')).toBe('check 0.2.0 background\n'),
    );
    expect(() => readFileSync(join(home, 'stopped'))).toThrow();
    controller.abort();
    await expect(check).rejects.toThrow('cancelled');
    expect(readFileSync(join(home, 'stopped'), 'utf8')).toBe('stopped\n');
  });

  it.each(['matched', 'replaced', 'busy', 'permissions'])(
    'waits for cooperative shutdown and retracts only its own published intent (%s)',
    async (outcome) => {
      const match = outcome !== 'replaced';
      const script = [
        'echo "$*" >> "$HOME/action"',
        'if [ "$1" = cancel ] && [ ! -f "$HOME/retried" ]; then',
        '  echo retry > "$HOME/retried"',
        ...(outcome === 'busy' || outcome === 'permissions'
          ? ['  echo \'{"state":"error","reason":"' + outcome + '"}\'; exit 1']
          : []),
        'fi',
        'if [ "$1" = cancel ]; then echo \'{"state":"cancelled"}\'; exit 0; fi',
        'echo \'{"progress":50}\' >&2',
        'if read -r line; then exit 2; fi',
        'echo stopped > "$HOME/stopped"',
        'request=' + (match ? '"$5"' : '"00000000000000000000000000000000"'),
        'echo \'{"from":{"version":"0.2.0","manifest":"' +
          hash('current') +
          '"},"to":{"version":"0.2.8","manifest":"' +
          hash('patch') +
          '"},"automatic":false,"request":"\'"$request"\'"}\' > ../../pending.json',
        'echo \'{"state":"pending","version":"0.2.8"}\'',
      ].join('\n');
      const controller = new AbortController();
      await expect(
        helper(script).stage(line.version, false, controller.signal, undefined, () =>
          controller.abort(),
        ),
      ).rejects.toThrow(outcome === 'permissions' ? 'cancel-unconfirmed' : 'cancelled');
      expect(readFileSync(join(home, 'stopped'), 'utf8')).toBe('stopped\n');
      const calls = readFileSync(join(home, 'action'), 'utf8').trim().split('\n');
      expect(calls).toHaveLength(outcome === 'busy' ? 3 : match ? 2 : 1);
      const request = calls[0]?.split(' ').at(-1);
      expect(request).toMatch(/^[0-9a-f]{32}$/u);
      if (match) expect(calls[1]).toBe('cancel 0.2.0 0.2.8 manual ' + request);
      if (outcome === 'busy') expect(calls[2]).toBe(calls[1]);
    },
  );

  it('binds stage and cancel to the exact version and authority, and honours cancellation', async () => {
    const delivery = helper(
      'echo "$*" > "$HOME/action"\nprintf "%s" \'{"state":"pending","version":"0.2.8"}\'',
    );
    await delivery.stage('0.2.8', true);
    expect(readFileSync(join(home, 'action'), 'utf8')).toMatch(
      /^stage 0\.2\.0 0\.2\.8 automatic [0-9a-f]{32}\n$/u,
    );
    await expect(delivery.stage('0.2.9', true)).rejects.toThrow('ownership');
    await helper('echo "$*" > "$HOME/action"\nprintf "%s" \'{"state":"cancelled"}\'').cancel(
      '0.2.8',
      false,
    );
    expect(readFileSync(join(home, 'action'), 'utf8')).toBe('cancel 0.2.0 0.2.8 manual none\n');
    const controller = new AbortController();
    const pending = helper('echo ready > "$HOME/started"\nexec /bin/sleep 30').check(
      controller.signal,
    );
    await vi.waitFor(() => expect(readFileSync(join(home, 'started'), 'utf8')).toBe('ready\n'));
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
  });
});

it('aborts an in-flight automatic download when the operator skips the patch', async () => {
  const { service, stage } = fixture();
  await service.changeMode('automatic');
  stage.mockImplementationOnce(
    (_version, _automatic, signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new UpdateError('cancelled')), {
          once: true,
        });
      }),
  );
  const pending = service.background();
  await vi.waitFor(() => expect(service.readStatus().downloading).toBe(line.version));
  await service.skip(line.version);
  expect(await pending).toBeUndefined();
  expect(service.readStatus().downloading).toBeUndefined();
  expect(service.readStatus().skipped).toBe(line.version);
});

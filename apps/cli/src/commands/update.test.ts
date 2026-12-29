import { beforeEach, expect, it, vi } from 'vitest';
import { resolveGlobalOptions } from '../process/options.js';
import { captureIo, OwnedTtyOutput } from '../test-support.js';
import { UpdateError } from '../updates/release.js';
import { checkForUpdate, installUpdate, type UpdateStatus } from '../updates/service.js';
import { updateCommand } from './update.js';

const channel = vi.hoisted(() => ({ native: true }));
vi.mock('../updates/service.js', async (original) => ({
  ...(await original<typeof import('../updates/service.js')>()),
  get nativeInstallation() {
    return channel.native;
  },
  checkForUpdate: vi.fn(),
  installUpdate: vi.fn(),
}));

beforeEach(() => {
  channel.native = true;
  vi.clearAllMocks();
});

const status: UpdateStatus = {
  current: '0.2.0',
  selected: '0.2.0',
  mode: 'manual',
  managed: true,
  source: 'native',
  available: '0.3.0',
  stable: {
    version: '0.3.0',
    bytes: 56_000_000,
    compatibility: 'migration',
    notes: 'Changes data.',
  },
  line: { version: '0.2.1', bytes: 55_000_000, compatibility: 'compatible', notes: 'Bug fixes.' },
};
async function invoke(options: Record<string, string | boolean>, json = false) {
  const { io, out, err } = captureIo();
  expect(
    await updateCommand(
      { positionals: [], options },
      { io, global: resolveGlobalOptions({ json }, process.cwd()) },
    ),
  ).toBe(0);
  expect(err()).toBe('');
  return out();
}
it('shows the native recommendation and offers a current-line patch without activating it', async () => {
  vi.mocked(checkForUpdate).mockResolvedValue(status);
  const checked = await invoke({ check: true });
  expect(checked.split('\n')[0]).toContain('0.2.1 available (55.0 MB · Compatible). Bug fixes.');
  expect(checked.split('\n')[0]).toContain('Run relavium update for 0.2.1');
  expect(checked.split('\n')[1]).toContain(
    'New release line 0.3.0 (56.0 MB · History migration required). Changes data.',
  );
  vi.mocked(installUpdate).mockResolvedValue({
    ...status,
    downloaded: '0.2.1',
    pending: '0.2.1',
    pendingAutomatic: false,
  });
  const result = await invoke({});
  expect(result).toContain('pending activation');
  expect(result).not.toContain(' installed');
  expect(installUpdate).toHaveBeenCalledWith('latest', undefined);
});
it('emits one JSON record with the running, selected and pending versions', async () => {
  const pending = { ...status, pending: '0.2.1', pendingAutomatic: false, downloaded: '0.2.1' };
  vi.mocked(installUpdate).mockResolvedValue(pending);
  const result = await invoke({ version: '0.2.1' }, true);
  expect(result.trim().split('\n')).toHaveLength(1);
  expect(JSON.parse(result)).toEqual(pending);
  expect(installUpdate).toHaveBeenCalledWith('0.2.1', undefined);
});
it('reports an activation hold without restart instructions', async () => {
  vi.mocked(checkForUpdate).mockResolvedValue({ ...status, pending: '0.2.1', held: 'migration' });
  const result = await invoke({ check: true });
  expect(result).toContain('on hold');
  expect(result).toContain('history migration');
  expect(result).not.toContain('next start');
});

it.each([
  [true, 'Checking signed Relavium releases…'],
  [false, 'Checking the npm registry…'],
] as const)(
  'identifies the release source during an interactive check (native %s)',
  async (native, notice) => {
    channel.native = native;
    const { io, err } = captureIo();
    const local: UpdateStatus = { current: '0.2.0', managed: true, mode: 'manual' };
    vi.mocked(checkForUpdate).mockResolvedValueOnce(native ? status : local);
    await updateCommand(
      { positionals: [], options: { check: true } },
      {
        io: { ...io, nativeStderr: new OwnedTtyOutput(), stdinIsTty: true, stdoutIsTty: true },
        global: resolveGlobalOptions({}, process.cwd()),
      },
    );
    expect(err()).toBe(notice + '\n');
    expect(installUpdate).not.toHaveBeenCalled();
  },
);

it.each([true, false])(
  'only writes native transfer progress to an interactive non-JSON stderr (json %s)',
  async (json) => {
    vi.mocked(installUpdate).mockImplementationOnce((_version, _signal, report) => {
      report?.(50);
      report?.(100);
      return Promise.resolve({ ...status, pending: '0.2.1' });
    });
    const { io, out, err } = captureIo();
    const nativeStderr = new OwnedTtyOutput();
    await updateCommand(
      { positionals: [], options: {} },
      {
        io: { ...io, nativeStderr, stdoutIsTty: true, stdinIsTty: true },
        global: resolveGlobalOptions({ json }, process.cwd()),
      },
    );
    expect(out()).not.toContain('50%');
    if (json) expect(err()).toBe('');
    else {
      expect(err()).toContain('50%');
      expect(err()).toContain('100%');
    }
  },
);

it('only recommends a compatible native patch and otherwise explains the prerequisite', async () => {
  vi.mocked(checkForUpdate).mockResolvedValueOnce({
    ...status,
    line: { version: '0.2.1', compatibility: 'launcher', bytes: 1_000_000, notes: 'New helper' },
  });
  const result = await invoke({ check: true });
  expect(result).toContain('history migration');
  expect(result).not.toContain('Run relavium update for');
});

it('describes npm checks, unmanaged copies, exact installs and new lines', async () => {
  channel.native = false;
  const local: UpdateStatus = { current: '0.2.0', managed: true, mode: 'manual' };
  const available = { ...local, available: '0.2.1' };
  vi.mocked(checkForUpdate)
    .mockResolvedValueOnce(local)
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce({ ...available, managed: false })
    .mockResolvedValueOnce({ ...local, available: '0.3.0' });
  expect(await invoke({ check: true })).toContain('is up to date');
  expect(await invoke({ check: true })).toContain('Run relavium update to install it.');
  expect(await invoke({ check: true })).toContain('original installation method');
  expect(await invoke({ check: true })).toContain('relavium update --version 0.3.0');
  expect(installUpdate).not.toHaveBeenCalled();
  const installed = { ...local, managed: false, installed: '0.2.1' };
  vi.mocked(installUpdate).mockResolvedValueOnce(local).mockResolvedValue(installed);
  expect(await invoke({ version: '0.2.0' })).toContain('already installed');
  expect(await invoke({})).toContain('0.2.1 installed. Restart');
  expect(JSON.parse(await invoke({ version: '0.2.1' }, true))).toEqual(installed);
  expect(installUpdate).toHaveBeenLastCalledWith('0.2.1', undefined);
});

it('explains the native preview cutoff before requesting a release', async () => {
  await expect(invoke({ version: '1.0.0' })).rejects.toThrow('only 0.x releases');
  expect(installUpdate).not.toHaveBeenCalled();
  channel.native = false;
  vi.mocked(installUpdate).mockResolvedValueOnce({
    current: '0.2.0',
    mode: 'manual',
    managed: false,
    installed: '1.0.0',
  });
  expect(await invoke({ version: '1.0.0' })).toContain('1.0.0 installed');
});

it.each([{ version: '1.0.0', check: true }, { version: 'beta' }, { version: true }])(
  'rejects %o without doing any work',
  async (options) => {
    await expect(invoke(options)).rejects.toMatchObject({
      code: 'invalid_invocation',
      exitCode: 2,
    });
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(installUpdate).not.toHaveBeenCalled();
  },
);

it.each([
  [false, 'not-found', 1, 'not found on npm'],
  [false, 'network', 1, 'npm registry'],
  [false, 'signature', 1, 'verify the npm release'],
  [false, 'installer', 1, 'did not complete'],
  [false, 'version', 2, 'Development builds'],
  [false, 'older', 2, 'downgrade'],
  [false, 'review', 2, 'release line'],
  [false, 'changed', 2, 'original installation method'],
  [true, 'pending', 1, 'different version is pending'],
  [true, 'ownership', 1, 'maintain verify'],
  [true, 'restart', 1, 'Close Relavium'],
  [true, 'trust', 1, 'signed update data'],
] as const)(
  'classifies an update refusal on native=%s (%s)',
  async (native, reason, exitCode, text) => {
    channel.native = native;
    const cause = new UpdateError(reason, { cause: new Error('PRIVATE') });
    vi.mocked(installUpdate).mockRejectedValueOnce(cause);
    const { io, out, err } = captureIo();
    const result = updateCommand(
      { positionals: [], options: {} },
      {
        io: { ...io, nativeStderr: new OwnedTtyOutput(), stdinIsTty: true, stdoutIsTty: true },
        global: resolveGlobalOptions({}, process.cwd()),
      },
    );
    await expect(result).rejects.toMatchObject({ cause, exitCode });
    await expect(result).rejects.toThrow(text);
    await expect(result).rejects.not.toThrow('PRIVATE');
    expect(out()).toBe('');
    expect(err()).not.toMatch(/PRIVATE|staging/iu);
  },
);
it.each([false, true])('redacts unexpected check errors in native=%s', async (native) => {
  channel.native = native;
  const cause = new Error('PRIVATE');
  vi.mocked(checkForUpdate).mockRejectedValueOnce(cause);
  const result = invoke({ check: true }, true);
  await expect(result).rejects.toMatchObject({ cause, code: 'internal', exitCode: 1 });
  await expect(result).rejects.not.toThrow('PRIVATE');
});

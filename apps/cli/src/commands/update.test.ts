import { expect, it, vi } from 'vitest';
import { resolveGlobalOptions } from '../process/options.js';
import { captureIo } from '../test-support.js';
import { checkForUpdate, installUpdate, type UpdateStatus } from '../updates/service.js';
import { updateCommand } from './update.js';

vi.mock('../updates/service.js', () => ({
  nativeInstallation: true,
  checkForUpdate: vi.fn(),
  installUpdate: vi.fn(),
}));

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
  expect(await invoke({ check: true })).toContain('Run relavium update for 0.2.1');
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

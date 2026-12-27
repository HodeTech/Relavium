import { expect, it, vi } from 'vitest';
import { checkRelease } from './release.js';
import { readPreferences } from './preferences.js';
import { checkForUpdate, installUpdate, readUpdateStatus, runBackgroundUpdate } from './service.js';

vi.mock('../version.js', () => ({ CLI_VERSION: '0.2.0' }));
vi.mock('../native-path.js', () => ({ nativePath: () => '/native/versions/0.2.0' }));
vi.mock('./preferences.js', async (original) => ({
  ...(await original<typeof import('./preferences.js')>()),
  readNativePreferences: vi.fn(() => ({ mode: 'manual' })),
  readPreferences: vi.fn(() => ({ mode: 'automatic' })),
}));
vi.mock('./release.js', async (original) => ({
  ...(await original<typeof import('./release.js')>()),
  checkRelease: vi.fn(),
}));

it('does not inherit an npm installation’s network permission at native startup', async () => {
  expect(await runBackgroundUpdate()).toBeUndefined();
  expect(readUpdateStatus()).toMatchObject({ source: 'native', managed: false, mode: 'manual' });
  await expect(checkForUpdate()).rejects.toThrow('ownership');
  await expect(installUpdate('latest')).rejects.toThrow('ownership');
  expect(readPreferences).not.toHaveBeenCalled();
  expect(checkRelease).not.toHaveBeenCalled();
});

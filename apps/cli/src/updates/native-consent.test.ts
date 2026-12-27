import { expect, it, vi } from 'vitest';
import { checkRelease } from './release.js';
import { readPreferences } from './preferences.js';
import { runBackgroundUpdate } from './service.js';

vi.mock('../native-path.js', () => ({ nativePath: () => '/native/versions/0.2.0' }));
vi.mock('./preferences.js', async (original) => ({
  ...(await original<typeof import('./preferences.js')>()),
  readPreferences: vi.fn(() => ({ mode: 'automatic' })),
}));
vi.mock('./release.js', async (original) => ({
  ...(await original<typeof import('./release.js')>()),
  checkRelease: vi.fn(),
}));

it('does not inherit an npm installation’s network permission at native startup', async () => {
  expect(await runBackgroundUpdate()).toBeUndefined();
  expect(readPreferences).not.toHaveBeenCalled();
  expect(checkRelease).not.toHaveBeenCalled();
});

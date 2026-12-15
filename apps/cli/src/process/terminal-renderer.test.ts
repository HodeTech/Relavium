import { expect, it, vi } from 'vitest';
import { terminalRendererPreparation } from './terminal-renderer.js';

it('loads the production renderer once and restores the inherited environment before dispatch', async () => {
  const env: NodeJS.ProcessEnv = { WORKSPACE: 'sample' };
  const load = vi.fn(async () => {
    await Promise.resolve();
    expect(env['NODE_ENV']).toBe('production');
  });
  const prepare = terminalRendererPreparation(env, load);
  await Promise.all([prepare(), prepare()]);
  await prepare();
  expect(load).toHaveBeenCalledOnce();
  expect(env).toEqual({ WORKSPACE: 'sample' });
});

it('restores the environment when loading fails', async () => {
  const env: NodeJS.ProcessEnv = {};
  const prepare = terminalRendererPreparation(env, () => Promise.reject(new Error('failed')));
  await expect(prepare()).rejects.toThrow('failed');
  expect(env).toEqual({});
});

it.each(['test', 'development', 'production', ''])(
  'preserves an explicit profile (%s)',
  async (profile) => {
    const env = { NODE_ENV: profile };
    const load = vi.fn(() => Promise.resolve());
    await terminalRendererPreparation(env, load)();
    expect(env).toEqual({ NODE_ENV: profile });
    expect(load).not.toHaveBeenCalled();
  },
);

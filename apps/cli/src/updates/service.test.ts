import { expect, it, vi } from 'vitest';

import type { Preferences } from './preferences.js';
import { UpdateError } from './release.js';
import { createUpdates, updateErrorMessage } from './service.js';

function fixture(managed = true, version = '0.2.1') {
  let prefs: Preferences = { mode: 'manual' };
  let time = 100;
  const check = vi.fn(() => Promise.resolve({ version, integrity: 'test' }));
  const stage = vi.fn(async () => {});
  const updates = createUpdates({
    current: '0.2.0',
    managed: () => managed,
    read: () => prefs,
    edit: (fn) => {
      prefs = fn(prefs);
      return prefs;
    },
    check,
    stage,
    claim: (run) => run(),
    now: () => time,
  });
  return {
    updates,
    stage,
    check,
    advance: () => {
      time += 86_400_000;
    },
  };
}

it('starts offline, never rewrites unmanaged installations, permits manual checks', async () => {
  const { updates, stage, check } = fixture(false);
  expect(updates.readStatus()).toEqual({ current: '0.2.0', managed: false, mode: 'manual' });
  expect(await updates.background()).toBeUndefined();
  expect(() => updates.changeMode('automatic')).toThrow('changed');
  await expect(updates.install('latest')).rejects.toThrow('changed');
  expect(check).not.toHaveBeenCalled();
  expect((await updates.checkNow()).available).toBe('0.2.1');
  expect(stage).not.toHaveBeenCalled();
});
it('keeps a failed npm check distinct from the last good result and clears it on retry', async () => {
  const { updates, check, advance } = fixture();
  const changed = vi.fn();
  const unsubscribe = updates.subscribe(changed);
  updates.changeMode('notify');
  await updates.checkNow();
  advance();
  check.mockRejectedValueOnce(new UpdateError('network'));
  expect(await updates.background()).toContain('Could not reach npm');
  expect(changed).toHaveBeenCalledOnce();
  unsubscribe();
  expect(updates.readStatus()).toMatchObject({
    failure: 'network',
    checkedAt: 100,
    available: '0.2.1',
  });
  expect((await updates.checkNow()).failure).toBeUndefined();
  check.mockRejectedValueOnce(new UpdateError('not-found'));
  await expect(updates.install('0.2.9')).rejects.toThrow('not-found');
  expect(updates.readStatus().failure).toBe('not-found');
});

it.each(['latest', '0.2.1'])(
  'keeps confirmed npm activation if cache cleanup is busy for %s',
  async (target) => {
    let committed = false;
    let cleanup = 0;
    let prefs: Preferences = { mode: 'manual', failure: 'network', failureId: 'previous' };
    const updates = createUpdates({
      current: '0.2.0',
      managed: () => true,
      read: () => prefs,
      edit: (change) => {
        if (committed) {
          cleanup += 1;
          throw new UpdateError('busy');
        }
        prefs = change(prefs);
        return prefs;
      },
      stage: () => {
        committed = true;
        return Promise.resolve();
      },
      check: () => Promise.resolve({ version: '0.2.1', integrity: 'test' }),
      claim: (run) => run(),
      now: () => 100,
    });
    const result = await updates.install(target);
    expect(result.installed).toBe('0.2.1');
    expect(result.failure).toBeUndefined();
    expect(cleanup).toBe(target === 'latest' ? 0 : 1);
  },
);
it('preserves a concurrent npm failure when a retry succeeds', async () => {
  const { updates, check } = fixture();
  check.mockRejectedValueOnce(new UpdateError('signature'));
  await expect(updates.checkNow()).rejects.toThrow('signature');
  check.mockImplementationOnce(async () => {
    check.mockRejectedValueOnce(new UpdateError('signature'));
    await expect(updates.checkNow()).rejects.toThrow('signature');
    return { version: '0.2.1', integrity: 'test' };
  });
  expect((await updates.checkNow()).failure).toBe('signature');
  check.mockImplementationOnce(async () => {
    check.mockRejectedValueOnce(new UpdateError('network'));
    await expect(updates.checkNow()).rejects.toThrow('network');
    return { version: '0.2.1', integrity: 'test' };
  });
  expect((await updates.install('latest')).failure).toBe('network');
});
it('reserves one background request per day, also on errors and concurrent starts', async () => {
  const { updates, check, advance, stage } = fixture();
  updates.changeMode('notify');
  check.mockRejectedValueOnce(new Error('unavailable'));
  await Promise.all([updates.background(), updates.background()]);
  updates.changeMode('automatic');
  await updates.background();
  updates.changeMode('manual');
  updates.changeMode('notify');
  await updates.background();
  expect(check).toHaveBeenCalledTimes(1);
  advance();
  expect(await updates.background()).toContain('/update');
  updates.skip('0.2.1');
  advance();
  expect(await updates.background()).toBeUndefined();
  expect(check).toHaveBeenCalledTimes(3);
  expect(() => updates.skip('0.2.2')).toThrow('changed');
  expect(stage).not.toHaveBeenCalled();
});
it('installs a patch exactly once and keeps the original running revision visible', async () => {
  const { updates, stage, advance } = fixture();
  updates.changeMode('automatic');
  expect(await updates.background()).toContain('Restart');
  expect(updates.readStatus()).toMatchObject({
    current: '0.2.0',
    installed: '0.2.1',
    managed: false,
  });
  advance();
  await updates.background();
  expect(stage).toHaveBeenCalledTimes(1);
});
it.each(['manual', 'skip'])(
  'does not automatically activate or report a broken launcher after %s during staging',
  async (choice) => {
    let authorized = true;
    const f = fixture();
    const service = createUpdates({
      current: '0.2.0',
      managed: () => true,
      read: () => prefs,
      edit: (fn) => {
        prefs = fn(prefs);
        return prefs;
      },
      check: f.check,
      claim: (run) => run(),
      now: () => 10,
      stage: (_r, _s, canActivate) => {
        if (choice === 'manual') service.changeMode('manual');
        else service.skip('0.2.1');
        authorized = canActivate();
        return Promise.reject(new UpdateError('changed'));
      },
    });
    let prefs: Preferences = { mode: 'automatic' };
    expect(await service.background()).toBeUndefined();
    expect(service.readStatus().failure).toBeUndefined();
    expect(authorized).toBe(false);
    expect(service.readStatus().installed).toBeUndefined();
  },
);
it('requires a reviewed version for a new release line and refuses downgrades', async () => {
  const { updates, stage, check } = fixture(true, '0.3.0');
  updates.changeMode('automatic');
  await expect(updates.install('0.1.1')).rejects.toThrow('older');
  expect(check).not.toHaveBeenCalled();
  expect(await updates.background()).toContain('/update');
  await expect(updates.install('latest')).rejects.toThrow('review');
  expect(stage).not.toHaveBeenCalled();
  expect((await updates.install('0.3.0')).installed).toBe('0.3.0');
});
it('never presents arbitrary subprocess errors or stores an interrupted check', async () => {
  const { updates, check } = fixture();
  const controller = new AbortController();
  check.mockImplementationOnce(() => {
    controller.abort();
    return Promise.resolve({ version: '0.2.1', integrity: 'test' });
  });
  await expect(updates.checkNow(controller.signal)).rejects.toThrow('cancelled');
  expect(updates.readStatus().checkedAt).toBeUndefined();
  expect(updateErrorMessage(new Error('PRIVATE'))).not.toContain('PRIVATE');
});

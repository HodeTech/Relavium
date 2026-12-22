import { describe, expect, it, vi } from 'vitest';
import { isolationSummary, previewIsolation } from '../engine/tool-host/confinement/isolation.js';
import { offlineProfile } from '../engine/tool-host/confinement/offline-profile.js';
import type { ConfinementState } from '../engine/tool-host/confinement/state.js';
import { readDoctorConfinement } from '../popups/doctor-confinement.js';
import { homeConfinementReadiness } from './home-confinement.js';

const active: ConfinementState = {
  kind: 'active',
  currentProject: true,
  mechanism: 'seatbelt',
  version: '1',
};
const disabled: ConfinementState = { kind: 'unavailable', reason: 'node-test-opt-in' };

function probe(state: ConfinementState) {
  return {
    detect: vi.fn(() => Promise.resolve(state)),
    refresh: vi.fn(() => Promise.resolve(state)),
    peek: () => state,
    close: vi.fn(() => Promise.resolve(undefined)),
    nodeSetup: {
      profile: () => ({ home: '/home', versions: ['24.16.0'] }),
      check: () => Promise.resolve({ kind: 'unknown' as const }),
    },
  };
}

describe('Home confinement readiness for new chats', () => {
  it('follows the active offline profile when Home applies a saved choice', async () => {
    let preference: 'standard' | 'protected' | 'isolated' = 'standard';
    const read = () => ({ commandIsolation: preference });
    const createProfile = () =>
      offlineProfile({
        workspace: '/project',
        home: '/home',
        interactive: false,
        fs: () => {
          throw new Error('no project reads for a preference change');
        },
      });
    const profiles: ReturnType<typeof createProfile>[] = [];
    const home = homeConfinementReadiness('/project', read(), read, () => {
      const offline = createProfile();
      profiles.push(offline);
      return {
        ...probe(disabled),
        offline,
        close: async () => {
          offline.close();
          await Promise.resolve();
        },
      };
    });
    try {
      expect(home.offline).toBe(profiles[0]);
      preference = 'protected';
      await home.refresh();
      expect(home.offline === profiles[1]).toBe(true);
      preference = 'isolated';
      await home.refresh();
      expect(home.offline === profiles[2]).toBe(true);
    } finally {
      await home.close();
    }
    expect(home.offline).toBeUndefined();
  });

  it('warms once, rechecks both switches and retires replaced probes without losing a prior grant', async () => {
    let prefs: { nodeTestConfinement: boolean; confinement: 'auto' | 'off' } = {
      nodeTestConfinement: false,
      confinement: 'auto',
    };
    const read = vi.fn(() => prefs);
    const checks: ReturnType<typeof probe>[] = [];
    const home = homeConfinementReadiness('/project', prefs, read, (chat, observation) => {
      if (checks.length === 0) observation.granted = true;
      expect(observation.granted).toBe(true);
      const selected =
        chat.confinement === 'off'
          ? { kind: 'off' as const }
          : chat.nodeTestConfinement
            ? active
            : disabled;
      const result = probe({ ...selected, currentProjectRequired: true });
      checks.push(result);
      return result;
    });
    expect(await home.warm()).toMatchObject(disabled);
    expect(read).not.toHaveBeenCalled();
    prefs = { ...prefs, nodeTestConfinement: true };
    expect(await home.refresh()).toMatchObject(active);
    expect(checks[0]?.close).toHaveBeenCalledTimes(1);
    expect(home.peek()).toEqual({ ...active, currentProjectRequired: true });
    await home.refresh();
    expect(checks).toHaveLength(2);
    expect(checks[1]?.refresh).toHaveBeenCalledTimes(2);
    prefs = { ...prefs, nodeTestConfinement: false };
    expect(await home.detect()).toMatchObject(disabled);
    prefs = { ...prefs, confinement: 'off' };
    expect(await home.detect()).toEqual({ kind: 'off', currentProjectRequired: true });
    await home.close();
    expect(checks).toHaveLength(4);
    for (const check of checks) expect(check.close).toHaveBeenCalledTimes(1);
  });

  it('distinguishes new chats from an open chat after confirmed withdrawal', async () => {
    const previous: ConfinementState = {
      kind: 'unavailable',
      reason: 'current-project-grant-required',
      currentProjectRequired: true,
    };
    const control = probe(previous);
    const home = homeConfinementReadiness(
      '/project',
      {},
      () => ({}),
      () => ({
        ...control,
        currentProject: {
          root: '/project',
          status: () => ({ kind: 'off', identity: 'same' }),
          enterUnconfined: (run) => run(),
          requiresConfinement: () => true,
          save: () => Promise.resolve(),
          resolveRuntime: (path) => path,
        },
      }),
    );
    const detail = await readDoctorConfinement(home, 'home', true, new AbortController().signal);
    expect(detail.check.detail).toContain('New chats may run Auto commands without isolation');
    expect(detail.check.detail).toContain('Chats that saw the grant');
    expect(home.peek()?.currentProjectRequired).toBeUndefined();
    expect(control.peek().currentProjectRequired).toBe(true);
    await home.close();
  });

  it('forwards Git guidance and invalidates an open download when Home replaces the probe', async () => {
    const prefs = { nodeTestConfinement: false };
    const home = homeConfinementReadiness(
      '/project',
      prefs,
      () => ({ nodeTestConfinement: true }),
      (current) => {
        const result = probe(active);
        return {
          ...result,
          nodeSetup: {
            ...result.nodeSetup,
            prepareDownload: () =>
              Promise.resolve(current.nodeTestConfinement ? ('git-missing' as const) : () => true),
          },
        };
      },
    );
    const signal = new AbortController().signal;
    const ready = await home.nodeSetup?.prepareDownload?.(signal);
    if (typeof ready !== 'function') throw new Error('Expected a ready probe');
    expect(ready()).toBe(true);
    const pending = home.nodeSetup?.prepareDownload?.(signal);
    await home.refresh();
    expect(await pending).toBeUndefined();
    expect(ready()).toBe(false);
    expect(await home.nodeSetup?.prepareDownload?.(signal)).toBe('git-missing');
    await home.close();
    expect(await home.nodeSetup?.prepareDownload?.(signal)).toBeUndefined();
  });

  it('withholds the mode and the local route after a failed settings read until recovery', async () => {
    const preferences = { commandIsolation: 'protected' as const };
    const read = vi.fn(() => preferences);
    const home = homeConfinementReadiness('/project', preferences, read, () =>
      probe({ ...disabled, ...preferences, offlineTools: 'withdrawn' }),
    );
    const preview = () =>
      previewIsolation('pnpm test', 'protected', home.peek(), home.offline?.state()).join(' ');
    await home.warm();
    expect(preview()).toContain('cannot start');
    read.mockImplementationOnce(() => {
      throw new Error('changed checkout');
    });
    const failed = await home.refresh();
    expect(isolationSummary(failed)).toContain('settings unavailable');
    expect(isolationSummary(failed)).not.toContain('Standard');
    expect(preview()).toContain('Nothing ran');
    expect(preview()).not.toMatch(/Local approval|Local access|Standard/u);
    expect(home.offline).toBeUndefined();
    await home.refresh();
    expect(preview()).toContain('cannot start');
    expect(preview()).toContain('Protected');
    await home.close();
  });

  it('withholds an old green result and the setup profile after a failed read', async () => {
    const read = vi.fn(() => ({}));
    const home = homeConfinementReadiness('/project', {}, read, () => probe(active));
    await home.warm();
    read.mockImplementationOnce(() => {
      throw new Error('changed checkout');
    });
    expect(await home.refresh()).toMatchObject({ reason: 'current-project-unverified' });
    expect(home.nodeSetup?.profile()).toBeUndefined();
    expect(home.peek()?.kind).toBe('unavailable');
    expect(await home.refresh()).toEqual(active);
    await home.close();
  });

  it('discards a result for an obsolete preference and waits for outstanding cleanup on exit', async () => {
    const old = probe(active);
    const read = vi
      .fn(() => ({ nodeTestConfinement: false }))
      .mockReturnValueOnce({ nodeTestConfinement: true });
    let retire = () => {};
    old.close.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          retire = () => resolve(undefined);
        }),
    );
    const home = homeConfinementReadiness('/project', { nodeTestConfinement: true }, read, (p) =>
      p.nodeTestConfinement ? old : probe(disabled),
    );
    expect(await home.refresh()).toMatchObject({ kind: 'unavailable' });
    expect(await home.detect()).toEqual(disabled);
    const done = vi.fn();
    const closing = home.close().then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    retire();
    await closing;
    expect(done).toHaveBeenCalledOnce();
  });

  it('does not replace a sticky launch failure when settings change', async () => {
    const create = vi.fn(() => probe({ kind: 'unavailable', reason: 'start-failed' }));
    const home = homeConfinementReadiness(
      '/project',
      {},
      () => ({ nodeTestConfinement: true }),
      create,
    );
    expect(await home.refresh()).toMatchObject({ reason: 'start-failed' });
    expect(create).toHaveBeenCalledOnce();
    await home.close();
  });
});

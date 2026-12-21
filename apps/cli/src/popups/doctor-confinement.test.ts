import { describe, expect, it, vi } from 'vitest';
import type {
  ConfinementAvailability,
  ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { readDoctorConfinement } from './doctor-confinement.js';
import type { DoctorSurface } from './doctor-port.js';
import { doctorRig, DOWN, ENTER, ESC, settleWork, stubProbes } from './doctor.test-support.js';
import { nodePlatformLimit } from './node-platform.js';
import { currentStep } from './popup-reducer.js';

const scan = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({
      current: '/private/runtime/node',
      project: '/private/project',
      choices: [],
      versions: ['24.16.0'],
      incomplete: false,
      granted: true,
    }),
  ),
);
vi.mock('../engine/tool-host/confinement/node-setup.js', () => ({
  createNodeSetup: () => ({ scan }),
  nodeSetupFailure: () => 'Local check unavailable',
}));

const rejected: ConfinementState = {
  kind: 'unavailable',
  reason: 'node-launch-unverified',
  currentProjectRequired: true,
  nodeIssue: { kind: 'signature' },
};
const ready: ConfinementState = {
  kind: 'active',
  mechanism: 'seatbelt',
  version: '1',
  currentProject: true,
  nodeTestMajor: '24',
};

function fixture(state: ConfinementState = rejected) {
  return {
    peek: () => state,
    detect: vi.fn(() => Promise.resolve(state)),
    refresh: vi.fn(() => Promise.resolve(ready)),
    nodeSetup: {
      profile: () => ({ versions: ['24.16.0', '22.22.1'], home: '/private/operator' }),
      check: vi.fn(() => Promise.resolve({ kind: 'unknown' as const })),
    },
    currentProject: {
      root: '/private/project',
      status: () => ({
        kind: 'granted' as const,
        revision: '1',
        identity: 'project',
        runtime: '/private/runtime/node',
      }),
      requiresConfinement: () => true,
      enterUnconfined: (run) => run(),
      resolveRuntime: (path) => path,
      save: vi.fn(() => Promise.resolve(undefined)),
    },
  } satisfies ConfinementAvailability;
}

async function open(surface: DoctorSurface, confinement: ConfinementAvailability, inline = false) {
  const rig = doctorRig({ placement: inline ? 'replace' : 'overlay' });
  const deepProviders = vi.fn(() => Promise.resolve([]));
  const copied: string[] = [];
  rig.open({
    surface,
    probes: stubProbes(undefined, { interactiveConfinement: confinement, deepProviders }),
    clipboard: (text) => {
      copied.push(text);
      return { kind: 'written', characters: text.length };
    },
  });
  rig.show();
  await settleWork();
  rig.clock.advance(600);
  const showConfinement = () => {
    for (let i = 0; i < 3; i++) rig.press('', DOWN);
    rig.press('', ENTER);
    rig.show();
    rig.clock.advance(600);
  };
  return { rig, deepProviders, copied, showConfinement };
}

describe('Doctor local Node setup (ADR-0263)', () => {
  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'opens one child from %s and refreshes the selected detail on return',
    async (surface) => {
      scan.mockClear();
      const confinement = fixture();
      const { rig, deepProviders, copied, showConfinement } = await open(
        surface,
        confinement,
        surface === 'standalone-chat',
      );
      rig.press('c');
      await settleWork();
      expect(copied[0]).toContain('official Node.js signature check');
      expect(copied[0]).not.toContain('/private/');
      showConfinement();
      expect(rig.words()).toContain('Auto can’t run isolated Node tests');
      expect(rig.words()).toContain('Chat still works.');
      expect(rig.words()).toContain('Nothing will be downloaded.');
      expect(scan).not.toHaveBeenCalled();
      const frame = rig.host.getSnapshot().frame;
      if (!frame) throw new Error('missing detail');
      expect(currentStep(frame).spec.enter).toBe('find Node');
      rig.press('', ENTER);
      rig.show();
      expect(rig.host.getSnapshot().frame?.spec.id).toBe('node-setup');
      expect(rig.host.getSnapshot().frame?.spec.origin).toBe(surface === 'home' ? 'home' : 'chat');
      await vi.waitFor(() => expect(scan).toHaveBeenCalledOnce());
      rig.clock.advance(600);
      rig.press('', ESC);
      await settleWork();
      expect(rig.host.getSnapshot().frame?.spec.id).toBe('doctor');
      expect(rig.step()).toBe(1);
      expect(rig.words()).toContain('ready for');
      expect(rig.words()).not.toContain('signature');
      rig.press('', ESC);
      expect(rig.step()).toBe(0);
      expect(rig.words()).toContain(
        surface === 'home'
          ? 'Confinement New chats are ready for'
          : 'Confinement This chat is ready for',
      );
      expect(rig.host.getSnapshot().frame?.steps[0]?.selected).toBe(3);
      expect(confinement.refresh).toHaveBeenCalledOnce();
      expect(confinement.currentProject.save).not.toHaveBeenCalled();
      expect(deepProviders).not.toHaveBeenCalled();
    },
  );

  it.each([
    'windows-platform',
    'platform',
    'macos-version',
    'seatbelt-missing',
    'current-project-qualification-pending',
  ] as const)('explains %s without a dead-end setup action', async (reason) => {
    const result = await readDoctorConfinement(
      fixture({ kind: 'unavailable', reason, currentProjectRequired: true }),
      'home',
      false,
      new AbortController().signal,
    );
    expect(result.find).toBeUndefined();
    expect(result.check.detail).toContain('Changing Node won’t enable isolation');
    expect(result.check.detail).toContain('Eligible Auto commands stop');
    expect(result.check.detail).not.toContain('find Node');
  });
  it.each(['windows-platform', 'platform'] as const)(
    'keeps %s informational without project access',
    async (reason) => {
      const state = { kind: 'unavailable', reason } as const;
      const result = await readDoctorConfinement(
        { peek: () => state, detect: () => Promise.resolve(state) },
        'home',
        false,
        new AbortController().signal,
      );
      expect(result.check.status).toBe('ok');
      expect(result.check.detail).toContain('Isolated Node tests are unavailable');
      expect(result.check.detail).not.toContain('Eligible Auto commands stop');
      expect(result.find).toBeUndefined();
    },
  );

  it('explains a strict startup failure once', async () => {
    const result = await readDoctorConfinement(
      fixture({ kind: 'unavailable', reason: 'start-failed', commandIsolation: 'protected' }),
      'home',
      false,
      new AbortController().signal,
    );
    expect(result.check.detail.match(/Protected ·/gu)).toHaveLength(1);
  });

  it('distinguishes unavailable Linux publication from a missing Node installation', () => {
    expect(nodePlatformLimit('qualification-pending', 'linux')).toContain(
      'apply isolated test changes on Linux',
    );
    expect(nodePlatformLimit('qualification-pending', 'darwin')).toBeUndefined();
    expect(nodePlatformLimit('windows-platform', 'win32')).toContain('Windows');
  });

  it('offers a local recheck for an inconclusive result, coalesces retries and never starts a deep check', async () => {
    const confinement = fixture({ ...rejected, nodeIssue: { kind: 'unknown' } });
    const { rig, deepProviders, showConfinement } = await open('home', confinement);
    showConfinement();
    expect(rig.words()).toContain('Couldn’t finish checking Node');
    expect(rig.words()).not.toMatch(/signature|download/u);
    expect(rig.words()).toContain('[r]');
    rig.press('', ENTER);
    expect(rig.host.getSnapshot().frame?.spec.id).toBe('doctor');
    rig.press('', ESC);
    rig.press('r');
    rig.press('r');
    await settleWork();
    expect(confinement.refresh).toHaveBeenCalledOnce();
    expect(rig.words()).toContain('Confinement New chats are ready for');
    expect(deepProviders).not.toHaveBeenCalled();
  });

  it('does not show a late recheck on a different detail or closed popup', async () => {
    const confinement = fixture();
    let finish = () => {};
    confinement.refresh.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(ready);
        }),
    );
    const { rig, showConfinement } = await open('home', confinement);
    showConfinement();
    rig.press('', ENTER);
    rig.show();
    rig.clock.advance(600);
    rig.press('', ESC);
    expect(rig.words()).toContain('Checking local confinement');
    rig.press('', ESC);
    rig.press('', DOWN);
    rig.press('', ENTER);
    expect(rig.words()).toContain('provider keys');
    finish();
    await settleWork();
    expect(rig.words()).toContain('provider keys');
    expect(rig.words()).not.toContain('ready for');
  });

  it('only shows an observed version and approved versions, never a raw path', async () => {
    const detail = async (version: string) =>
      readDoctorConfinement(
        fixture({ ...rejected, nodeIssue: { kind: 'version', version } }),
        'home',
        false,
        new AbortController().signal,
      );
    const valid = await detail('22.12.0');
    expect(valid.check.detail).toContain('22.12.0');
    expect(valid.check.detail).toContain('24.16.0 or 22.22.1');
    expect((await detail('/private/node')).check.detail).not.toContain('/private/');
  });

  it('explains missing access, frozen switches and carried restrictions separately from runtime checks', async () => {
    const read = (state: ConfinementState) =>
      readDoctorConfinement(fixture(state), 'home-chat', false, new AbortController().signal);
    const inactive = await read({ kind: 'unavailable', reason: 'current-project-grant-required' });
    expect(inactive.check.detail).toContain('Project access is off');
    expect(inactive.check.detail).not.toContain('stop until');
    expect(inactive.find).toBeUndefined();
    const stopped = await read({
      kind: 'unavailable',
      reason: 'node-test-opt-in',
      currentProjectRequired: true,
    });
    expect(stopped.check.detail).toContain('in this chat');
    expect(stopped.check.detail).toContain('stop until');
    expect(stopped.check.detail).toContain('start a new chat');
    expect((await read({ kind: 'off' })).check.status).toBe('ok');
    expect((await read({ kind: 'off', currentProjectRequired: true })).check.status).toBe('warn');
    expect(
      (await read({ kind: 'unavailable', reason: 'current-project-git-unverified' })).find,
    ).toBeUndefined();
  });

  it.each([
    [{ kind: 'off', replaced: true, identity: 'new' }, 'Review access for this checkout'],
    [{ kind: 'unavailable' }, 'Couldn’t read project access'],
  ] as const)('resolves %j before offering Node setup', async (status, message) => {
    const local = fixture();
    const blocked = { ...local, currentProject: { ...local.currentProject, status: () => status } };
    const result = await readDoctorConfinement(
      blocked,
      'home',
      false,
      new AbortController().signal,
    );
    expect(result.check.detail).toContain(message);
    expect(result.check.detail).not.toContain('signature');
    expect(result.find).toBeUndefined();
  });

  it('gives a sheet priority and never starts a recheck for a dismissed parent', async () => {
    const confinement = fixture();
    const { rig, showConfinement } = await open('home-chat', confinement);
    showConfinement();
    rig.press('', ENTER);
    expect(rig.host.getSnapshot().frame?.spec.id).toBe('node-setup');
    rig.host.sheetArrived();
    await settleWork();
    expect(rig.host.getSnapshot().frame).toBeUndefined();
    expect(confinement.refresh).not.toHaveBeenCalled();
  });

  it('offers setup for a missing file even before project access, subject to current qualification', async () => {
    const local = fixture({
      ...rejected,
      reason: 'current-project-runtime-required',
      nodeIssue: { kind: 'file' },
    });
    const currentProject = {
      ...local.currentProject,
      status: () => ({ kind: 'off' as const, identity: 'project' }),
    };
    const result = await readDoctorConfinement(
      { ...local, currentProject },
      'home',
      false,
      new AbortController().signal,
    );
    expect(result.check.detail).toContain('missing');
    expect(result.check.detail).toContain('Review project access');
    expect(result.find).toBe(true);
    const nodeSetup = { ...local.nodeSetup, profile: () => undefined };
    const blocked = await readDoctorConfinement(
      { ...local, currentProject, nodeSetup },
      'home',
      false,
      new AbortController().signal,
    );
    expect(blocked.find).toBeUndefined();
    expect(blocked.check.detail).toContain('/settings safeguards');
  });

  it('offers recovery when the host cannot refresh, without recycling an old answer', async () => {
    const { detect, peek } = fixture(ready);
    const result = await readDoctorConfinement(
      { detect, peek },
      'home',
      true,
      new AbortController().signal,
    );
    expect(result.check.detail).toContain('Restart Relavium');
    expect(result.check.detail).not.toContain('ready for');
    expect(detect).not.toHaveBeenCalled();
  });
});

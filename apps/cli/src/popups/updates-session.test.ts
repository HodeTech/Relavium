import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as updates from '../updates/service.js';
import { UpdateError } from '../updates/release.js';
import { popupBody } from './frame-model.js';
import { popupGeometry } from './geometry.js';
import { currentStep } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';
import { openUpdates } from './updates-session.js';

vi.mock('../updates/service.js', async (original) => ({
  ...(await original<typeof import('../updates/service.js')>()),
  readUpdateStatus: vi.fn(),
  setUpdateMode: vi.fn(),
  checkForUpdate: vi.fn(),
  installUpdate: vi.fn(),
  skipUpdate: vi.fn(),
  cancelUpdate: vi.fn(),
  subscribeBackgroundUpdates: vi.fn(),
  updateErrorMessage: () => 'Could not access update settings.',
}));

const local: updates.UpdateStatus = { current: '0.2.0', mode: 'manual', managed: true };
const available = { ...local, available: '0.2.1', checkedAt: Date.UTC(2026, 11, 25) };

function open(placement: 'overlay' | 'replace' = 'overlay') {
  const ui = settingsRig(placement);
  const back = vi.fn();
  const failure = vi.fn();
  const shutdown = new AbortController();
  const work = {
    failure,
    signal: shutdown.signal,
    enter: <T>(operation: () => Promise<T>) => operation(),
  };
  const entered = vi.spyOn(work, 'enter');
  const geometry = popupGeometry({
    columns: 80,
    rows: 24,
    kind: 'standard',
    placement,
    rail: true,
    otherRows: 8,
  });
  if (!geometry.fits) throw new Error('Expected room for updates');
  ui.host.bindPageRows(() => geometry.bodyRows);
  ui.host.bindInnerWidth(() => geometry.innerWidth);
  expect(
    openUpdates({
      host: ui.host,
      origin: 'home',
      command: 'operator',
      port: { surface: 'home', announce: vi.fn(), workOwner: work },
      returnToSettings: back,
    }).opened,
  ).toBe(true);
  const state = () => {
    const frame = ui.host.getSnapshot().frame;
    if (!frame) throw new Error('No updates popup');
    return currentStep(frame).state;
  };
  const shown = () => {
    const current = state();
    return popupBody(current.content, current, geometry)
      .lines.map((line) => line.text)
      .join(' ')
      .replace(/\s+/gu, ' ');
  };
  const press = (input: string, key: Parameters<typeof ui.press>[1]) => {
    ui.settle();
    ui.press(input, key);
  };
  const enter = () => press('', ENTER);
  const select = (id: string) => {
    for (let i = 0; i < 8 && ui.rows().highlighted !== id; i++) press('', DOWN);
    expect(ui.rows().highlighted).toBe(id);
    enter();
  };
  const arm = () => {
    const { content } = state();
    if (content.kind !== 'report') throw new Error('Expected review');
    for (let n = geometry.bodyRows; n < content.lines.length; n += geometry.bodyRows)
      press('', { pageDown: true });
    enter();
    expect(state().chordArmed).toBe(true);
  };
  return {
    ...ui,
    state,
    shown,
    enter,
    select,
    arm,
    back,
    entered,
    failure,
    shutdown,
    esc: () => press('', ESC),
    confirm: () => press('y', { ctrl: true }),
    deny: () => press('n', { ctrl: true }),
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('CLI updates', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(updates.readUpdateStatus).mockReturnValue(local);
    vi.mocked(updates.setUpdateMode).mockImplementation((mode) => ({ ...local, mode }));
    vi.mocked(updates.checkForUpdate).mockResolvedValue(available);
    vi.mocked(updates.installUpdate).mockResolvedValue({
      ...local,
      installed: '0.2.1',
      managed: false,
    });
  });

  it.each(['overlay', 'replace'] as const)(
    'opens offline and reviews an exact update before installing at 80×24 in %s',
    async (placement) => {
      const t = open(placement);
      expect(t.shown()).toContain('Running 0.2.0');
      expect(t.shown()).toContain('Not checked yet');
      expect(t.shown()).toContain('registry.npmjs.org');
      expect(t.shown()).toContain('Nothing is installed');
      expect(t.rows().highlighted).toBe('check');
      expect(updates.checkForUpdate).not.toHaveBeenCalled();
      t.enter();
      expect(t.shown()).toContain('Esc cancels');
      await flush();
      expect(t.shown()).toContain('0.2.1 available');
      expect(t.rows().highlighted).toBe('install');
      t.enter();
      expect(t.shown()).toContain('from 0.2.0 to 0.2.1');
      expect(t.shown()).toContain('github.com/HodeTech/Relavium/releases');
      t.arm();
      expect(updates.installUpdate).not.toHaveBeenCalled();
      t.deny();
      expect(t.rows().highlighted).toBe('install');
      t.enter();
      expect(t.state().chordArmed).toBeUndefined();
      t.arm();
      t.confirm();
      await flush();
      expect(updates.installUpdate).toHaveBeenCalledWith('0.2.1', expect.any(AbortSignal));
      expect(t.entered).toHaveBeenCalledTimes(2);
      expect(t.shown()).toContain('0.2.1 is ready');
      t.esc();
      expect(t.shown()).toContain('Restart Relavium');
      expect(t.shown()).not.toContain('Self-update unavailable');
      t.esc();
      expect(t.back).toHaveBeenCalledTimes(1);
    },
  );

  it('applies Manual even if another terminal opted in after the preferences opened', () => {
    const t = open();
    t.select('preferences');
    vi.mocked(updates.readUpdateStatus).mockReturnValue({ ...local, mode: 'automatic' });
    t.select('manual');
    expect(updates.setUpdateMode).toHaveBeenCalledWith('manual');
    expect(updates.checkForUpdate).not.toHaveBeenCalled();
  });

  it('rereads the current choice before claiming an unchanged opt-in', () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue({ ...local, mode: 'notify' });
    const t = open();
    t.select('preferences');
    vi.mocked(updates.readUpdateStatus).mockReturnValue(local);
    t.select('notify');
    expect(t.shown()).toContain('Manual');
    expect(updates.setUpdateMode).not.toHaveBeenCalled();
  });

  it.each(['notify', 'automatic'] as const)(
    'reviews %s, cancels, opts in, then stops without triggering a network request',
    (mode) => {
      const t = open();
      t.select('preferences');
      t.select(mode);
      expect(t.shown()).toContain('registry.npmjs.org');
      if (mode === 'automatic') expect(t.shown()).toContain('patches automatically');
      t.arm();
      t.esc();
      expect(updates.setUpdateMode).not.toHaveBeenCalled();
      t.select(mode);
      t.arm();
      t.confirm();
      expect(updates.setUpdateMode).toHaveBeenCalledWith(mode);
      t.select('preferences');
      expect(t.rows().highlighted).toBe(mode);
      t.press('', { upArrow: true });
      if (mode === 'automatic') t.press('', { upArrow: true });
      t.enter();
      expect(updates.setUpdateMode).toHaveBeenLastCalledWith('manual');
      expect(updates.checkForUpdate).not.toHaveBeenCalled();
      expect(updates.installUpdate).not.toHaveBeenCalled();
    },
  );

  it('never presents a cached check for another install as a development build comparison', () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue({
      ...local,
      current: '0.0.0-dev',
      managed: false,
      checkedAt: available.checkedAt,
    });
    const t = open();
    expect(t.shown()).toContain('Development build');
    expect(t.shown()).not.toContain('No newer version found');
  });

  it('keeps externally managed copies on their existing installation path', () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue({ ...available, managed: false });
    const t = open();
    expect(t.rows().highlighted).toBe('external');
    expect(t.shown()).not.toContain('Review 0.2.1');
    t.enter();
    expect(t.shown()).toContain('original package manager');
    t.esc();
    t.select('preferences');
    t.press('', DOWN);
    t.press('', DOWN);
    expect(t.rows().highlighted).not.toBe('automatic');
    expect(t.shown()).toContain('Requires a website installation');
  });

  it('keeps the existing preference selected when a different copy cannot self-update', () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue({
      ...available,
      managed: false,
      mode: 'automatic',
    });
    const t = open();
    t.select('preferences');
    expect(t.rows().highlighted).toBe('automatic');
    expect(t.shown()).toContain('Only website installations');
    t.enter();
    expect(updates.setUpdateMode).not.toHaveBeenCalled();
  });

  it('skips only the reviewed release, leaving the manual install available', () => {
    const status: updates.UpdateStatus = { ...available, mode: 'notify' };
    vi.mocked(updates.readUpdateStatus).mockReturnValue(status);
    vi.mocked(updates.skipUpdate).mockReturnValue({ ...status, skipped: '0.2.1' });
    const t = open();
    t.select('skip');
    expect(updates.skipUpdate).toHaveBeenCalledWith('0.2.1');
    expect(t.shown()).toContain('0.2.1 skipped');
    expect(t.rows().highlighted).toBe('install');
    expect(t.rows().all).not.toContain('Skip 0.2.1');
  });

  it.each(['back', 'shutdown'] as const)(
    'aborts work on %s and ignores a late response',
    async (reason) => {
      let finish: ((result: updates.UpdateStatus) => void) | undefined;
      vi.mocked(updates.checkForUpdate).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const t = open();
      t.enter();
      await flush();
      const signal = vi.mocked(updates.checkForUpdate).mock.calls[0]?.[0];
      expect(signal?.aborted).toBe(false);
      if (reason === 'back') t.esc();
      else t.shutdown.abort();
      expect(signal?.aborted).toBe(true);
      finish?.(available);
      await flush();
      expect(t.shown()).not.toContain('0.2.1');
      expect(t.failure).not.toHaveBeenCalled();
    },
  );

  it('keeps error details private on an unreadable preference store and on a failed check', async () => {
    const failure = new Error('private directory');
    vi.mocked(updates.readUpdateStatus).mockImplementationOnce(() => {
      throw failure;
    });
    const unreadable = open();
    expect(unreadable.shown()).toContain('Could not access update settings.');
    expect(unreadable.shown()).not.toContain('private');
    expect(updates.checkForUpdate).not.toHaveBeenCalled();
    vi.mocked(updates.checkForUpdate).mockRejectedValueOnce(failure);
    const t = open();
    t.enter();
    await flush();
    expect(t.shown()).not.toContain('private');
    expect(t.failure).not.toHaveBeenCalled();
    t.esc();
    expect(t.rows().highlighted).toBe('check');
  });
  const native: updates.UpdateStatus = { ...local, source: 'native', selected: '0.2.0' };
  const offer: updates.UpdateStatus = {
    ...native,
    checkedAt: available.checkedAt,
    available: '0.3.0',
    stable: {
      version: '0.3.0',
      bytes: 62_000_000,
      compatibility: 'migration',
      notes: 'Major changes',
    },
    line: {
      version: '0.2.4',
      bytes: 52_000_000,
      compatibility: 'compatible',
      notes: 'Patch for your current line',
    },
  };

  it.each(['overlay', 'replace'] as const)(
    'shows an offline native view and reviews the exact patch in %s',
    async (placement) => {
      vi.mocked(updates.readUpdateStatus).mockReturnValue(native);
      vi.mocked(updates.checkForUpdate).mockResolvedValue(offer);
      vi.mocked(updates.installUpdate).mockResolvedValue({
        ...offer,
        pending: '0.2.4',
        pendingAutomatic: false,
        downloaded: '0.2.4',
      });
      vi.mocked(updates.cancelUpdate).mockResolvedValue({ ...offer, downloaded: '0.2.4' });
      const t = open(placement);
      expect(t.shown()).toContain('Native · Running 0.2.0 · Selected 0.2.0');
      expect(t.shown()).toContain('updates.relavium.ai');
      expect(t.shown()).toContain('downloads.relavium.ai');
      expect(t.shown()).toContain('IP address');
      expect(t.shown()).not.toContain('npm');
      expect(updates.checkForUpdate).not.toHaveBeenCalled();
      t.enter();
      await flush();
      expect(t.shown()).toContain('Last successful check');
      expect(t.shown()).toContain('History migration required');
      t.enter();
      expect(t.shown()).toContain('Major changes');
      expect(updates.installUpdate).not.toHaveBeenCalled();
      t.esc();
      t.select('patch');
      expect(t.shown()).toContain('to 0.2.4');
      expect(t.shown()).toContain('52.0 MB');
      expect(t.shown()).toContain('Patch for your current line');
      t.arm();
      t.confirm();
      expect(t.shown()).toContain('Esc cancels');
      await flush();
      expect(updates.installUpdate).toHaveBeenCalledWith(
        '0.2.4',
        expect.any(AbortSignal),
        expect.any(Function),
      );
      expect(t.shown()).toContain('Ready for next start');
      t.esc();
      t.select('cancel');
      await flush();
      expect(updates.cancelUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ pending: '0.2.4', pendingAutomatic: false }),
        expect.any(AbortSignal),
      );
      expect(t.shown()).toContain('0.2.4 downloaded');
    },
  );

  it('requires explicit native opt-in, and does not infer it from a previous npm setting', async () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue(native);
    vi.mocked(updates.setUpdateMode).mockResolvedValue({ ...native, mode: 'automatic' });
    const t = open();
    t.select('preferences');
    t.select('automatic');
    expect(t.shown()).toContain('updates.relavium.ai');
    expect(t.shown()).not.toContain('npm');
    t.arm();
    expect(updates.setUpdateMode).not.toHaveBeenCalled();
    t.confirm();
    await flush();
    expect(updates.setUpdateMode).toHaveBeenCalledWith('automatic', expect.any(AbortSignal));
    expect(updates.checkForUpdate).not.toHaveBeenCalled();
    expect(t.shown()).toContain('Automatic patches');
  });

  it('shows progress until Esc and ignores any late transfer event or success', async () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue(offer);
    let finish: ((status: updates.UpdateStatus) => void) | undefined;
    vi.mocked(updates.installUpdate).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const t = open();
    t.select('patch');
    t.arm();
    t.confirm();
    await flush();
    const stage = vi.mocked(updates.installUpdate).mock.calls[0];
    if (!stage?.[2]) throw new Error('Missing progress listener');
    stage[2](40);
    expect(t.shown()).toContain('40%');
    expect(t.shown()).toContain('Esc cancels');
    t.esc();
    expect(stage[1]?.aborted).toBe(true);
    stage[2](100);
    finish?.({ ...offer, pending: '0.2.4' });
    await flush();
    expect(t.shown()).not.toContain('100%');
    expect(t.shown()).not.toContain('Ready for next start');
  });

  it('updates the open popup during automatic transfers and keeps the highlighted action', () => {
    const unsubscribe = vi.fn();
    vi.mocked(updates.subscribeBackgroundUpdates).mockReturnValue(unsubscribe);
    const start = { ...native, mode: 'automatic' } as const;
    vi.mocked(updates.readUpdateStatus).mockReturnValue(start);
    const t = open();
    const changed = vi.mocked(updates.subscribeBackgroundUpdates).mock.calls[0]?.[0];
    if (!changed) throw new Error('Missing automatic update listener');
    t.settle();
    t.press('', DOWN);
    expect(t.rows().highlighted).toBe('preferences');
    const transfer = { ...start, downloading: '0.2.4' };
    vi.mocked(updates.readUpdateStatus).mockReturnValue(transfer);
    changed();
    expect(t.shown()).toContain('Cancel download and skip 0.2.4');
    changed(60);
    expect(t.shown()).toContain('60%');
    expect(updates.readUpdateStatus).toHaveBeenCalledTimes(2);
    expect(t.rows().highlighted).toBe('preferences');
    t.enter();
    vi.mocked(updates.readUpdateStatus).mockReturnValue({
      ...start,
      pending: '0.2.4',
      pendingAutomatic: true,
    });
    changed();
    expect(t.rows().highlighted).toBe('automatic');
    t.esc();
    expect(t.shown()).toContain('ready for next start');
    expect(t.shown()).not.toContain('Cancel download');
    t.esc();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('reports an unconfirmed cancellation even if the operator closed the popup', async () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue(offer);
    let rejectStage: ((error: UpdateError) => void) | undefined;
    vi.mocked(updates.installUpdate).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectStage = reject;
        }),
    );
    const t = open();
    const warning = vi.spyOn(t.host, 'handoffFailed');
    t.select('patch');
    t.arm();
    t.confirm();
    await flush();
    t.esc();
    t.esc();
    rejectStage?.(new UpdateError('cancel-unconfirmed'));
    await flush();
    expect(warning).toHaveBeenCalledOnce();
  });

  it('can stop an automatic download that started after the popup opened', async () => {
    const start = { ...offer, mode: 'automatic' } as const;
    vi.mocked(updates.readUpdateStatus).mockReturnValue(start);
    const t = open();
    const changed = vi.mocked(updates.subscribeBackgroundUpdates).mock.calls[0]?.[0];
    if (!changed) throw new Error('Missing automatic update listener');
    vi.mocked(updates.readUpdateStatus).mockReturnValue({ ...start, downloading: '0.2.4' });
    vi.mocked(updates.skipUpdate).mockResolvedValue({ ...start, skipped: '0.2.4' });
    changed();
    t.select('stop');
    await flush();
    expect(updates.skipUpdate).toHaveBeenCalledWith('0.2.4', expect.any(AbortSignal));
    expect(t.shown()).not.toContain('Cancel download');
    expect(t.shown()).toContain('0.2.4 · skipped');
  });

  it('retires a failed automatic download and shows the failure without reopening', () => {
    const start = { ...offer, mode: 'automatic' } as const;
    vi.mocked(updates.readUpdateStatus).mockReturnValue({
      ...start,
      downloading: '0.2.4',
      progress: 50,
    });
    const t = open();
    expect(t.shown()).toContain('50%');
    vi.mocked(updates.readUpdateStatus).mockReturnValue({ ...start, failure: 'space' });
    const changed = vi.mocked(updates.subscribeBackgroundUpdates).mock.calls[0]?.[0];
    if (!changed) throw new Error('Missing automatic update listener');
    changed();
    expect(t.shown()).toContain('Last update attempt failed');
    expect(t.shown()).not.toContain('50%');
    expect(t.rows().all).not.toContain('Cancel download and skip 0.2.4');
    expect(t.shown()).not.toContain('ready for next start');
  });

  it('keeps held releases cancellable and never calls them ready', async () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue({
      ...offer,
      pending: '0.2.4',
      pendingAutomatic: true,
      held: 'withdrawn',
    });
    vi.mocked(updates.cancelUpdate).mockResolvedValue(offer);
    const t = open();
    expect(t.shown()).toContain('on hold');
    expect(t.shown()).not.toContain('ready for next start');
    t.enter();
    expect(t.shown()).toContain('unavailable');
    t.esc();
    t.select('cancel');
    await flush();
    expect(updates.cancelUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ pending: '0.2.4', pendingAutomatic: true }),
      expect.any(AbortSignal),
    );
  });
  it('labels both skipped releases and keeps their manual review actions', () => {
    vi.mocked(updates.readUpdateStatus).mockReturnValue({
      ...offer,
      mode: 'notify',
      skipped: '0.3.0',
      skippedVersions: ['0.3.0', '0.2.4'],
    });
    const t = open();
    expect(t.shown()).toContain('0.2.4 · skipped');
    expect(t.shown()).toContain('0.3.0 · skipped');
    expect(t.rows().all).not.toContain('Skip 0.2.4');
    t.select('patch');
    expect(t.shown()).toContain('to 0.2.4');
  });
});

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, runMigrations } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Key } from 'ink';
import { captureIo } from '../test-support.js';
import { createProviderResolver } from '../engine/providers.js';
import { createCliInvocation } from '../process/invocation.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { draftDestination, makeStarterDraft, saveDraft } from './draft.js';
import { launchStandaloneDraft, waitForLeg } from './standalone-launch.js';
import { RunNotices } from '../home/run-notices.js';

const key: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};
describe('standalone authoring uses the normal run launch', () => {
  let root: string, cwd: string, home: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-standalone-author-'));
    cwd = join(root, 'project');
    home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('runs the reviewed no-provider starter only after independent launch confirmation', async () => {
    const draft = makeStarterDraft({ cwd, home });
    const saved = await saveDraft(
      draft,
      draftDestination(draft, { cwd, home }),
      { cwd, home },
      new AbortController().signal,
    );
    const client = createClient(':memory:');
    runMigrations(client.db);
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const shown = () => {
      now += 2000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 2000;
    };
    const { io } = captureIo();
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    const cleanupUncertain = vi.fn();
    const notice = vi.fn();
    const notices = vi
      .spyOn(RunNotices.prototype, 'snapshot')
      .mockReturnValue(['A workflow advisory.']);
    const run = launchStandaloneDraft(saved, {
      invocation,
      db: client.db,
      io,
      global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
      home,
      providers: createProviderResolver({}),
      mcpSecretResolver: () => {
        throw new Error('not used');
      },
      flow: channel.flow,
      assertAdmitting: () => undefined,
      cleanupUncertain,
      notice,
    });
    try {
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('text'));
      shown();
      channel.ui.paste('hello');
      channel.ui.input('', { ...key, return: true });
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 0 });
      shown();
      channel.ui.input('y', { ...key, ctrl: true });
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'), {
        timeout: 3000,
      });
      expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 1 });
      shown();
      channel.ui.input('', { ...key, return: true });
      await run;
      expect(cleanupUncertain).not.toHaveBeenCalled();
      expect(notice).toHaveBeenCalledExactlyOnceWith('A workflow advisory.');
    } finally {
      notices.mockRestore();
      channel.ui.dispose();
      client.sqlite.close();
    }
  });
});

it('requests cancellation immediately and releases the modal wait timer', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const snapshot = vi.fn(() => ({
      active: { leg: 'start' as const, runId: 'fixture-run', cancelling: false },
      launching: false,
      last: undefined,
    }));
    const waiting = waitForLeg({ snapshot, cancel }, controller.signal);
    controller.abort();
    await waiting;
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('settles a finished leg without cancellation or retaining a timer', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const snapshot = vi.fn(() => ({ active: undefined, launching: false, last: undefined }));
    await waitForLeg({ snapshot, cancel }, controller.signal);
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('settles an active leg on observation of its normal completion', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    let active = true;
    const snapshot = () => ({
      active: active
        ? { leg: 'start' as const, runId: 'fixture-run', cancelling: false }
        : undefined,
      launching: false,
      last: undefined,
    });
    const waiting = waitForLeg({ snapshot, cancel }, controller.signal);
    active = false;
    await vi.advanceTimersByTimeAsync(80);
    await waiting;
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('joins the observation failure without retaining its timer or listener', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const failure = new Error('fixture observation failure');
    await expect(
      waitForLeg(
        {
          snapshot: () => {
            throw failure;
          },
          cancel,
        },
        controller.signal,
      ),
    ).rejects.toBe(failure);
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

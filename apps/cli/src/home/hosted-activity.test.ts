import { createClient, runMigrations } from '@relavium/db';
import type { Key } from 'ink';
import { describe, expect, it, vi } from 'vitest';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { createHostedActivityPort } from './hosted-activity.js';
import type { RunHostSnapshot } from './run-host.js';
import { RunNotices } from './run-notices.js';

const selection = { runId: 'run-fixture', leg: 'start' as const };

function fixture() {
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
  let state: RunHostSnapshot = {
    launching: false,
    active: { ...selection, cancelling: false },
    last: undefined,
  };
  const cancel = vi.fn(() => true);
  const notice = vi.fn();
  const port = createHostedActivityPort({
    host: { snapshot: () => state, cancel, notices: new RunNotices() },
    db: client.db,
    flow: channel.flow,
    assertAdmitting: vi.fn(),
    notice,
  });
  return {
    port,
    cancel,
    channel,
    shown,
    notice,
    setState: (next: RunHostSnapshot) => {
      state = next;
    },
    close: () => {
      channel.ui.dispose();
      client.sqlite.close();
    },
  };
}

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

describe('operator workflow activity controls', () => {
  it('forwards the chat’s delegated workers and inline runs beside the hosted workflow', () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const channel = createNativePromptChannel({ now: () => 0 });
    const worker = {
      id: 'work-1',
      name: 'reviewer',
      agentId: 'reviewer',
      source: 'catalog' as const,
      status: 'completed' as const,
      task: 'review',
      startedAt: 1,
      elapsedMs: 2,
      costMicrocents: 3,
      tokens: { input: 4, output: 5 },
      pendingMessages: 0,
      resultAvailable: true,
    };
    const run = {
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'completed' as const,
      startedAt: 1,
      endedAt: 2,
      elapsedMs: 1,
      costMicrocents: 6,
      tokens: { input: 7, output: 8 },
      summary: [],
    };
    try {
      const port = createHostedActivityPort({
        host: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          cancel: () => true,
          notices: new RunNotices(),
        },
        db: client.db,
        flow: channel.flow,
        assertAdmitting: () => undefined,
        notice: () => undefined,
        delegations: {
          list: () => [worker],
          result: () => ({ status: 'ok', worker, result: 'done' }),
          stop: () => true,
        },
        inline: { list: () => [run], detail: () => run, stop: () => true },
      });
      expect(port.delegations?.list()).toEqual([worker]);
      expect(port.inline?.list()).toEqual([run]);
    } finally {
      channel.ui.dispose();
      client.sqlite.close();
    }
  });

  it('stops only after the painted native chord confirms the running workflow', async () => {
    const f = fixture();
    try {
      const first = f.port.stop(selection);
      expect(f.channel.ui.getSnapshot().kind).toBe('chord');
      f.shown();
      f.channel.ui.input('n', { ...key, ctrl: true });
      await first;
      expect(f.cancel).not.toHaveBeenCalled();
      const second = f.port.stop(selection);
      f.shown();
      f.channel.ui.input('y', { ...key, ctrl: true });
      await second;
      expect(f.cancel).toHaveBeenCalledOnce();
      expect(f.notice).toHaveBeenCalledWith('Workflow stop requested. Its history is retained.');
    } finally {
      f.close();
    }
  });

  it('rejects a confirmation when another resume replaced the same run and leg kind', async () => {
    const f = fixture();
    try {
      const leg = { runId: 'same', leg: 'resume' as const };
      const state = { launching: false, active: { ...leg, cancelling: false }, last: undefined };
      f.setState({ ...state, generation: 2 });
      const pending = f.port.stop({ ...leg, generation: 2 });
      f.shown();
      f.setState({ ...state, generation: 3 });
      f.channel.ui.input('y', { ...key, ctrl: true });
      await pending;
      expect(f.cancel).not.toHaveBeenCalled();
      expect(f.notice).toHaveBeenCalledWith(expect.stringContaining('Nothing was stopped'));
    } finally {
      f.close();
    }
  });

  it('closes an ordinary completed run confirmation without stopping anything', async () => {
    const f = fixture();
    try {
      const pending = f.port.stop(selection);
      f.shown();
      f.setState({ launching: false, active: undefined, last: undefined });
      f.channel.ui.input('y', { ...key, ctrl: true });
      await pending;
      expect(f.cancel).not.toHaveBeenCalled();
      expect(f.notice).toHaveBeenCalledWith(
        'The selected workflow is no longer running. Nothing was stopped.',
      );
    } finally {
      f.close();
    }
  });

  it('closes the actual native live progress view without cancelling its run', async () => {
    const f = fixture();
    try {
      const viewing = f.port.watch(selection);
      expect(f.channel.ui.getSnapshot().kind).toBe('busy');
      expect(f.channel.ui.getSnapshot().escape).toBe('back');
      f.shown();
      f.channel.ui.input('', { ...key, escape: true });
      await viewing;
      expect(f.cancel).not.toHaveBeenCalled();
      expect(f.channel.ui.getSnapshot().active).toBe(false);
      expect(f.notice).toHaveBeenCalledWith(
        'Workflow result view closed. Its history is available from Home.',
      );
    } finally {
      f.close();
    }
  });
});

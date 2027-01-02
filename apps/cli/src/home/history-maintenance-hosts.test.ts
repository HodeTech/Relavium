import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createClient, createChatHistoryStore, createActivityHistoryStore } from '@relavium/db';
import {
  activityHistoryLabel,
  consistentHistoryWorkers,
  recordWorkerActivity,
} from '../chat/session-activity.js';
import { reserveHistoryWriter, sessionWriterHeld } from '../history/session-writer.js';
import { expect, it, vi } from 'vitest';
import { currentStep, highlightedRow } from '../popups/popup-reducer.js';
import { fixture } from './starting-mode.test-support.js';

it.each([false, true])(
  'suppresses a stale exit hint after Home archives the last saved chat (inline %s)',
  async (inline) => {
    const f = await fixture({ inline });
    const clock = vi.spyOn(performance, 'now');
    const advance = (ms: number) => clock.mockReturnValue(performance.now() + ms);
    const popups = f.props.popups;
    const shown = popups && vi.spyOn(popups, 'shown');
    let id = '';
    try {
      if (!popups || !shown) throw new Error('Missing popup host');
      // A published preview may still be waiting for Ink. Start the
      // dwell only after the host has seen this exact frame.
      const untilShown = async (check: () => void) =>
        vi.waitFor(
          () => {
            check();
            expect(shown.mock.lastCall?.[0]).toBe(popups.getSnapshot());
          },
          { timeout: 5000 },
        );
      const frame = () => popups.getSnapshot().frame;
      const state = () => {
        const current = frame();
        return current && currentStep(current).state;
      };
      const row = () => {
        const current = frame();
        return current && highlightedRow(current)?.id;
      };
      f.command('test');
      id = (await f.ready()).sessionId;
      await f.exitToHome();
      f.command('/settings maintenance');
      await untilShown(() => expect(row()).toBe('chat-history'));
      advance(550);
      for (const next of ['workflow-history', 'activity-history', 'archive-history']) {
        f.input.push('\x1b[B');
        await untilShown(() => expect(row()).toBe(next));
      }
      f.input.push('\r');
      await untilShown(() => {
        expect(frame()?.spec.id).toBe('history-maintenance-archive');
        expect(state()?.content.kind).toBe('report');
      });
      advance(550);
      f.input.push('\r');
      await untilShown(() => expect(state()?.chordArmed).toBe(true));
      advance(1550);
      f.input.push('\x19');
      await untilShown(() =>
        expect(JSON.stringify(state()?.content)).toContain('Archived 1 conversation'),
      );
      expect(f.store.loadSession(id)).toBeUndefined();
    } finally {
      shown?.mockRestore();
      clock.mockRestore();
      popups?.closeAll('escape');
      await f.close();
    }
    expect(f.stdout.frames.join('')).not.toContain('relavium chat resume ' + id);
  },
  30000,
);

it.each([true, false])(
  'orders a peer removal after chat retirement and suppresses the stale exit hint (owned %s)',
  async (owned) => {
    const f = await fixture({ claimWriter: true, fileHistory: true, owned });
    const peer = createClient(f.client.path);
    const writerHeld = (id: string) => sessionWriterHeld(join(f.home, '.relavium'), id);
    const history = createChatHistoryStore(peer.db, f.cwd, {
      uuid: randomUUID,
      now: Date.now,
      heldSessions: () => new Set(),
      writerHeld,
      reserveWriter: (id) => reserveHistoryWriter(join(f.home, '.relavium'), id),
    });
    let id = '';
    try {
      f.command('test');
      id = (await f.ready()).sessionId;
      expect(writerHeld(id)).toBe(true);
      expect(history.list('move').rows).toContainEqual(
        expect.objectContaining({ id, blocked: 'inUse' }),
      );
      f.command('/exit');
      await vi.waitFor(
        () => {
          expect(f.props.controller.getSnapshot().mode).toBe('home');
          expect(writerHeld(id)).toBe(false);
        },
        { timeout: 5000 },
      );
      const review = await history.prepare('move', 'all');
      expect(review.publish().count).toBe(1);
      expect(f.store.loadSession(id)).toBeUndefined();
    } finally {
      peer.sqlite.close();
      await f.close();
    }
    expect(f.stdout.frames.join('')).not.toContain('relavium chat resume ' + id);
  },
  30000,
);

it.each(['move', 'restore'] as const)(
  'loads Activity after a peer %s immediately before adoption',
  async (action) => {
    let publish: (() => void) | undefined;
    const f = await fixture({
      owned: true,
      fileHistory: true,
      claimWriter: true,
      beforeClaim: () => publish?.(),
    });
    const peer = createClient(f.client.path);
    const root = join(f.home, '.relavium');
    try {
      f.command('test');
      const id = (await f.ready()).sessionId;
      recordWorkerActivity(f.client.db, id, {
        worker: {
          id: 'work-1',
          name: 'Reviewer',
          agentId: 'reviewer',
          source: 'ephemeral',
          status: 'completed',
          task: 'Review the diff',
          startedAt: 10,
          endedAt: 20,
          elapsedMs: 10,
          costMicrocents: 12,
          tokens: { input: 10, output: 4 },
          pendingMessages: 0,
          resultAvailable: true,
        },
        result: 'saved summary',
      });
      f.command('/exit');
      await vi.waitFor(
        () => {
          expect(f.props.controller.getSnapshot().mode).toBe('home');
          expect(sessionWriterHeld(root, id)).toBe(false);
        },
        { timeout: 5000 },
      );
      const history = createActivityHistoryStore(peer.db, f.cwd, {
        uuid: randomUUID,
        now: Date.now,
        heldSessions: () => new Set(),
        writerHeld: (id) => sessionWriterHeld(root, id),
        reserveWriter: (id) => reserveHistoryWriter(root, id),
        inspect: activityHistoryLabel,
        consistentWorkers: consistentHistoryWorkers,
      });
      if (action === 'restore') (await history.prepare('move', 'all')).publish();
      const review = await history.prepare(action, 'all');
      publish = () => {
        expect(review.publish().count).toBe(1);
        publish = undefined;
      };
      const resumed = await f.resume();
      expect(publish).toBeUndefined();
      const result = resumed.reports?.activity?.delegations?.result('work-1');
      if (action === 'move') expect(result?.status).not.toBe('ok');
      else expect(result).toMatchObject({ status: 'ok', result: 'saved summary' });
    } finally {
      peer.sqlite.close();
      await f.close();
    }
  },
  30000,
);

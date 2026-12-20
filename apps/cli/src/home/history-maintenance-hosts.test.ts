import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createClient, createChatHistoryStore } from '@relavium/db';
import { sessionWriterHeld } from '../history/session-writer.js';
import { expect, it, vi } from 'vitest';
import { currentStep, highlightedRow } from '../popups/popup-reducer.js';
import { fixture } from './starting-mode.test-support.js';

it.each([false, true])(
  'suppresses a stale exit hint after Home archives the last saved chat (inline %s)',
  async (inline) => {
    const f = await fixture({ inline });
    const clock = vi.spyOn(performance, 'now');
    const advance = (ms: number) => clock.mockReturnValue(performance.now() + ms);
    const until = async (check: () => void) => vi.waitFor(check, { timeout: 5000 });
    const popups = f.props.popups;
    let id = '';
    try {
      if (!popups) throw new Error('Missing popup host');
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
      f.command('/exit');
      await until(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
      f.command('/settings maintenance');
      await until(() => expect(row()).toBe('chat-history'));
      advance(550);
      for (const next of ['workflow-history', 'activity-history', 'archive-history']) {
        f.input.push('\x1b[B');
        await until(() => expect(row()).toBe(next));
      }
      f.input.push('\r');
      await until(() => {
        expect(frame()?.spec.id).toBe('history-maintenance-archive');
        expect(state()?.content.kind).toBe('report');
      });
      advance(550);
      f.input.push('\r');
      await until(() => expect(state()?.chordArmed).toBe(true));
      advance(1550);
      f.input.push('\x19');
      await until(() =>
        expect(JSON.stringify(state()?.content)).toContain('Archived 1 conversation'),
      );
      expect(f.store.loadSession(id)).toBeUndefined();
    } finally {
      clock.mockRestore();
      popups?.closeAll('escape');
      await f.close();
    }
    expect(f.stdout.frames.join('')).not.toContain('relavium chat resume ' + id);
  },
  30000,
);

it('orders a peer removal after chat retirement and suppresses the stale exit hint', async () => {
  const f = await fixture({ claimWriter: true, fileHistory: true });
  const peer = createClient(f.client.path);
  const writerHeld = (id: string) => sessionWriterHeld(join(f.home, '.relavium'), id);
  const history = createChatHistoryStore(peer.db, f.cwd, {
    uuid: randomUUID,
    now: Date.now,
    heldSessions: () => new Set(),
    writerHeld,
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
}, 30000);

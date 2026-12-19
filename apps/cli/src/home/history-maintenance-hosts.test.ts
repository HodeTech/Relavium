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

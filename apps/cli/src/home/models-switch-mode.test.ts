import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { answerModelsPopup } from './models-popup.test-support.js';
import { fixture, plain } from './starting-mode.test-support.js';

it.each([false, true])(
  'discloses the startup policy before replacing Plan and rechecks Auto acceptance (revoked=%s)',
  async (revoked) => {
    const f = await fixture({ mode: 'auto' });
    try {
      f.command('first');
      const prior = await f.ready();
      f.command('/mode plan');
      await f.ready();
      expect(prior.store.getSnapshot().mode).toBe('plan');
      expect(f.fresh[0]?.policy()?.advertise?.('write_file')).toBe(false);
      if (revoked) writeFileSync(f.configPath, '[preferences]\ndefault_mode="auto"\n');

      const start = f.stdout.frames.length;
      await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
      const reseated = await f.ready(prior);
      const frames = f.stdout.frames.slice(start).map(plain);
      expect(
        frames.some(
          (frame) => frame.includes('This chat') && frame.includes('startup mode may be Auto'),
        ),
      ).toBe(true);
      expect(reseated.sessionId).toBe(prior.sessionId);
      const expected = revoked ? 'ask' : 'auto';
      expect(f.publications[1]?.mode).toBe(expected);
      expect(f.firstFrames.get(reseated)).toContain(expected + ' mode');
    } finally {
      await f.close();
    }
  },
);

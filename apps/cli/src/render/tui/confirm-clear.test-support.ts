import { expect, vi } from 'vitest';
import type { HomeController } from './home-controller.js';

/** Complete the displayed guard before exercising the actual swap lifetime. */
export function confirmClear(controller: HomeController): void {
  const review = controller.discard.getSnapshot();
  expect(review?.question).toBe('Start a new chat?');
  if (!review) throw new Error('Missing departure review');
  controller.discard.shown(review, () => true);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 3000);
  try {
    controller.handleKey('y', { ctrl: true });
  } finally {
    clock.mockRestore();
  }
}

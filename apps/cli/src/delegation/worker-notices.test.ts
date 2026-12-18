import { expect, it, vi } from 'vitest';
import { workerNotices } from './worker-notices.js';

it('coalesces only simultaneous identical worker notices and retains each reason', async () => {
  const publish = vi.fn();
  const worker = workerNotices(publish);
  worker('Report unavailable');
  worker('Worker stopped');
  worker('Report unavailable');
  await Promise.resolve();
  expect(publish.mock.calls).toEqual([
    ['Report unavailable (2 times). See /activity.'],
    ['Worker stopped'],
  ]);
  worker('Report unavailable');
  await Promise.resolve();
  expect(publish.mock.calls[2]).toEqual(['Report unavailable']);
});
it('keeps an existing activity action and does not lose a reentrant notice', async () => {
  const output: string[] = [];
  const worker = workerNotices((value) => {
    output.push(value);
    if (output.length === 1) worker('Separate');
  });
  worker('Stopped. Open /activity.');
  worker('Stopped. Open /activity.');
  await Promise.resolve();
  await Promise.resolve();
  expect(output).toEqual(['Stopped. Open /activity. (2 times)', 'Separate']);
});

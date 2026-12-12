import { expect, it, vi } from 'vitest';
import { providerServerEvents } from './provider-event-stream.js';

it.each([false, true])(
  'joins a pending read on abort even if stream cleanup rejects (%s)',
  async (fails) => {
    const controller = new AbortController();
    let finish = () => {};
    const cancel = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          finish = () => (fails ? reject(new Error('cleanup failed')) : resolve());
        }),
    );
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const response = new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    const events = providerServerEvents(response, () => false, controller.signal);
    const pending = events.next();
    expect(stream.locked).toBe(true);
    controller.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(stream.locked).toBe(true);
    finish();
    await expect(pending).rejects.toBe(controller.signal.reason);
    expect(stream.locked).toBe(false);
    expect(cancel).toHaveBeenCalledTimes(1);
  },
);

it('retains a cancellation failure after a clean terminal event', async () => {
  const failure = new Error('cleanup failed');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: done\n\n'));
    },
    cancel: () => Promise.reject(failure),
  });
  const response = new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  let complete = false;
  const events = providerServerEvents(response, () => complete, new AbortController().signal);
  await expect(events.next()).resolves.toMatchObject({ value: { data: 'done' } });
  complete = true;
  await expect(events.next()).rejects.toBe(failure);
  expect(stream.locked).toBe(false);
});

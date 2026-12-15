import { expect, it, vi } from 'vitest';
import { ProviderInvocationWork } from './invocation-work.js';
import { providerServerEvents } from './provider-event-stream.js';

it('bounds a large delivered batch without dropping or reordering visible text', async () => {
  const parts = Array.from({ length: 1024 }, (_, i) => '字' + i);
  const response = new Response(parts.map((part) => 'data: ' + part + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
  const work = new ProviderInvocationWork(undefined, undefined);
  const chunks: string[] = [];
  try {
    for await (const chunk of providerServerEvents(
      () => Promise.resolve(response),
      () => false,
      work,
      ({ data }, emit) => emit({ type: 'text_delta', text: data }),
    )) {
      if (chunk.type !== 'text_delta') throw new Error('Unexpected chunk');
      chunks.push(chunk.text);
    }
    expect(chunks.length).toBeLessThanOrEqual(256);
    expect(chunks.join('')).toBe(parts.join(''));
  } finally {
    work.retire();
    await work.done;
  }
});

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
    const work = new ProviderInvocationWork(undefined, controller.signal);
    const events = providerServerEvents(
      () => Promise.resolve(response),
      () => false,
      work,
      (event, emit) => emit({ type: 'text_delta', text: event.data }),
    );
    const pending = events.next();
    await Promise.resolve();
    expect(stream.locked).toBe(true);
    controller.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(stream.locked).toBe(true);
    finish();
    await expect(pending).rejects.toBe(work.signal.reason);
    work.retire();
    await work.done;
    expect(stream.locked).toBe(false);
    expect(cancel).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  'never waits on a partial frame after a terminal (optional marker=%s)',
  async (optional) => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: done\n\ndata: [D'));
      },
      cancel,
    });
    const work = new ProviderInvocationWork(undefined, undefined);
    let terminal = false;
    const events = providerServerEvents(
      () =>
        Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/event-stream' } })),
      () => terminal,
      work,
      () => {
        terminal = true;
      },
      undefined,
      () => optional,
    );
    try {
      if (optional) await expect(events.next()).resolves.toMatchObject({ done: true });
      else await expect(events.next()).rejects.toThrow('inside a stream frame');
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      work.retire();
      await work.done;
    }
  },
  2000,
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
  const events = providerServerEvents(
    () => Promise.resolve(response),
    () => complete,
    new ProviderInvocationWork(undefined, undefined),
    (event, emit) => emit({ type: 'text_delta', text: event.data }),
  );
  await expect(events.next()).resolves.toMatchObject({ value: { text: 'done' } });
  complete = true;
  await expect(events.next()).rejects.toBe(failure);
  expect(stream.locked).toBe(false);
});

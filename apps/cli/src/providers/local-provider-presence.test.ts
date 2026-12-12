import { expect, it, vi } from 'vitest';

import { findLocalProviderHints } from './local-provider-presence.js';

it('checks only the known defaults in parallel and keeps stable order', async () => {
  const answers = new Map<number, (available: boolean) => void>();
  const check = vi.fn(
    (port: number) => new Promise<boolean>((resolve) => answers.set(port, resolve)),
  );
  const result = findLocalProviderHints(new AbortController().signal, undefined, check);
  expect([...answers.keys()]).toEqual([11434, 1234, 9931, 8080, 4891]);
  for (const [port, resolve] of [...answers].reverse()) resolve(port === 11434 || port === 4891);

  await expect(result).resolves.toMatchObject([
    { id: 'ollama', base: 'http://127.0.0.1:11434/v1' },
    { id: 'gpt4all', base: 'http://127.0.0.1:4891/v1' },
  ]);
});

it('rejects results after cancellation and skips new connections for an already closed wizard', async () => {
  const controller = new AbortController();
  const check = vi.fn(
    (_port: number, signal: AbortSignal) =>
      new Promise<boolean>((resolve) => signal.addEventListener('abort', () => resolve(true))),
  );
  const result = findLocalProviderHints(controller.signal, undefined, check);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(check).toHaveBeenCalledTimes(5);
  await expect(findLocalProviderHints(controller.signal, undefined, check)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(check).toHaveBeenCalledTimes(5);
});

import { expect, it, vi } from 'vitest';

import { createClient } from './client.js';
import { withRestoration, withoutBusyWait } from './connection-settings.js';

it('reports a restore fault after success and still runs every later restore', () => {
  const cause = new Error('first');
  const last = vi.fn();
  expect(() =>
    withRestoration(
      () => 1,
      () => {
        throw cause;
      },
      last,
    ),
  ).toThrow(cause);
  expect(last).toHaveBeenCalledOnce();
});

it.each([true, false])(
  'retains ordered restore failures alongside the primary fault (%s)',
  (fail) => {
    const primary = new Error('operation');
    const first = new Error('first');
    const second = new Error('second');
    try {
      withRestoration(
        () => {
          if (fail) throw primary;
        },
        () => {
          throw first;
        },
        () => {
          throw second;
        },
      );
      expect.unreachable('Expected an aggregate failure.');
    } catch (error) {
      if (!(error instanceof AggregateError)) throw error;
      expect(error.cause).toBe(fail ? primary : first);
      expect(error.errors).toEqual(fail ? [primary, first, second] : [first, second]);
    }
  },
);

it.each([true, false])(
  'restores the original timeout after an interrupted operation (early restore %s)',
  (early) => {
    const { db, sqlite } = createClient();
    const timeout = () => sqlite.pragma('busy_timeout', { simple: true });
    try {
      sqlite.pragma('busy_timeout = 1234');
      expect(() =>
        withoutBusyWait(
          db,
          () => {
            throw new Error('bad timeout');
          },
          (restore) => {
            expect(timeout()).toBe(0);
            if (early) {
              restore();
              expect(timeout()).toBe(1234);
            }
            throw new Error('interrupted');
          },
        ),
      ).toThrow('interrupted');
      expect(timeout()).toBe(1234);
    } finally {
      sqlite.close();
    }
  },
);

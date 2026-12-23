import { describe, expect, it } from 'vitest';
import {
  captureInvocationOptions,
  withChatDispatchObserver,
  ProviderInvocationWork,
  retiringStream,
} from './invocation-work.js';

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const tick = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
function owner() {
  const admitted: Promise<unknown>[] = [];
  return {
    admitted,
    options: {
      retainWork: <T>(factory: () => Promise<T>): Promise<T> => {
        const raw = factory();
        admitted.push(raw);
        return raw;
      },
    },
  };
}

describe('invocation-local SDK producer lifetime', () => {
  it.each([true, false])(
    'holds a local SDK dispatch without a second observer notification (cancel %s)',
    async (cancel) => {
      const caller = new AbortController();
      const gate = deferred<void>();
      let paused = true;
      let sent = 0;
      let dispatches = 0;
      const options = withChatDispatchObserver(
        owner().options,
        () => {
          dispatches++;
        },
        undefined,
        undefined,
        () => (paused ? gate.promise : undefined),
      );
      const work = new ProviderInvocationWork(captureInvocationOptions(options), caller.signal);
      const send = work.bindFetch(() => {
        sent++;
        return Promise.resolve(new Response());
      });
      const result = send('https://fixture.invalid/');
      await tick();
      expect({ sent, dispatches }).toEqual({ sent: 0, dispatches: 0 });
      if (cancel) caller.abort();
      paused = false;
      gate.resolve();
      if (cancel) await expect(result).rejects.toThrow();
      else await result;
      work.retire();
      await work.done;
      expect({ sent, dispatches }).toEqual(
        cancel ? { sent: 0, dispatches: 0 } : { sent: 1, dispatches: 1 },
      );
    },
  );

  it.each([false, true])(
    'keeps opaque parent refusal outside all SDK work (post entry=%s)',
    async (entered) => {
      let reflected = 0;
      const opaque = new Proxy(new Error('opaque host refusal'), {
        get() {
          reflected += 1;
          throw new Error('reflection');
        },
        getPrototypeOf() {
          reflected += 1;
          throw new Error('reflection');
        },
      });
      let admitted: Promise<unknown> | undefined;
      let seen: unknown;
      try {
        new ProviderInvocationWork(
          {
            retainWork: (factory) => {
              if (entered) admitted = factory();
              throw opaque;
            },
          },
          undefined,
        );
      } catch (error) {
        seen = error;
      }
      expect(Object.is(seen, opaque)).toBe(true);
      expect(reflected).toBe(0);
      if (admitted !== undefined) await admitted;
    },
  );

  it('keeps raw work and transport children joined after retirement and vetoes fresh fetches', async () => {
    const parent = owner();
    const work = new ProviderInvocationWork(parent.options, undefined);
    const sdk = deferred<void>();
    const transport = deferred<void>();
    expect(work.retainWork(() => sdk.promise)).toBe(sdk.promise);
    void work.retainWork(() => transport.promise);
    let complete = false;
    void work.done.then(() => {
      complete = true;
    });
    work.retire();
    await tick();
    expect(complete).toBe(false);
    let calls = 0;
    expect(() =>
      work.bindFetch(() => {
        calls += 1;
        return Promise.resolve(new Response());
      })('https://example.invalid'),
    ).toThrow('cancelled');
    sdk.resolve();
    await tick();
    expect(complete).toBe(false);
    transport.resolve();
    await work.done;
    expect(calls).toBe(0);
  });

  it('captures native Promise observation despite a forged then property', async () => {
    const work = new ProviderInvocationWork(undefined, undefined);
    const raw = deferred<void>();
    void Object.defineProperty(raw.promise, 'then', {
      value: () => {
        throw new Error('forged then');
      },
    });
    expect(work.retainWork(() => raw.promise)).toBe(raw.promise);
    work.retire();
    raw.resolve();
    await work.done;
  });

  it('observes actual native settlement after the Promise prototype is detached', async () => {
    const work = new ProviderInvocationWork(undefined, undefined);
    const raw = deferred<void>();
    Object.setPrototypeOf(raw.promise, null);
    // The raw Promise stays pending: premature ACK and a missing native observer must both fail.
    expect(work.retainWork(() => raw.promise)).toBe(raw.promise);
    let complete = false;
    void work.done.then(() => {
      complete = true;
    });
    work.retire();
    await tick();
    expect(complete).toBe(false);
    raw.resolve();
    await tick();
    expect(complete).toBe(true);
    await work.done;
  });

  it('requests stream retirement immediately while both raw next and return remain owed', async () => {
    const parent = owner();
    const next = deferred<IteratorResult<number>>();
    const returned = deferred<IteratorResult<number>>();
    let work: ProviderInvocationWork | undefined;
    let returns = 0;
    const stream = retiringStream<number>(async function* (setWork) {
      work = new ProviderInvocationWork(parent.options, undefined);
      setWork(work);
      try {
        yield* work.ownIterator({
          [Symbol.asyncIterator]: () => ({
            next: () => next.promise,
            return: () => {
              returns += 1;
              return returned.promise;
            },
          }),
        });
      } finally {
        work.retire();
      }
    });
    const iterator = stream[Symbol.asyncIterator]();
    const pending = iterator.next();
    await tick();
    const closing = iterator.return?.();
    expect(work?.signal.aborted).toBe(true);
    let complete = false;
    void parent.admitted[0]?.then(() => {
      complete = true;
    });
    next.resolve({ done: false, value: 1 });
    await pending;
    await tick();
    expect(returns).toBe(1);
    expect(complete).toBe(false);
    returned.resolve({ done: true, value: undefined });
    await closing;
    await Promise.all(parent.admitted);
  });

  it('owns actual iterator cleanup after a rejected raw read', async () => {
    const work = new ProviderInvocationWork(undefined, undefined);
    const returned = deferred<IteratorResult<number>>();
    let returns = 0;
    const iterator = work
      .ownIterator({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new Error('SDK read')),
          return: () => {
            returns += 1;
            return returned.promise;
          },
        }),
      })
      [Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toThrow('SDK read');
    work.retire();
    let complete = false;
    void work.done.then(() => {
      complete = true;
    });
    await tick();
    expect(returns).toBe(1);
    expect(complete).toBe(false);
    returned.resolve({ done: true, value: undefined });
    await work.done;
  });
});

it.each([false, true])(
  'acknowledges retired work after a caller detach fault, held=%s',
  async (held) => {
    const raw = deferred<void>();
    const failure = new Error('private caller detach failure');
    let removals = 0;
    const work = new ProviderInvocationWork(undefined, {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => {
        removals++;
        throw failure;
      },
    });
    if (held) void work.retainWork(() => raw.promise);
    let acknowledged = false;
    void work.done.then(() => {
      acknowledged = true;
    });
    expect(() => work.retire()).toThrow(failure);
    expect(work.signal.aborted).toBe(true);
    expect(() => work.retainWork(() => Promise.resolve())).toThrow('cancelled');
    work.retire();
    expect(removals).toBe(1);
    await tick();
    expect(acknowledged).toBe(!held);
    raw.resolve();
    await work.done;
    expect(acknowledged).toBe(true);
  },
);

it.each(['parent', 'attach'] as const)(
  'retires a partially constructed invocation after %s setup refuses',
  async (where) => {
    const original = new Error('original setup failure');
    const detach = new Error('secondary detach failure');
    let admitted: Promise<unknown> | undefined;
    let removed = 0;
    let observed: unknown;
    try {
      new ProviderInvocationWork(
        {
          retainWork: (factory) => {
            const raw = factory();
            admitted = raw;
            if (where === 'parent') throw original;
            return raw;
          },
        },
        {
          aborted: false,
          addEventListener: () => {
            if (where === 'attach') throw original;
          },
          removeEventListener: () => {
            removed++;
            throw detach;
          },
        },
      );
    } catch (error) {
      observed = error;
    }
    expect(observed).toBe(original);
    expect(removed).toBe(where === 'attach' ? 1 : 0);
    if (admitted === undefined) throw new Error('missing transferred invocation');
    let quiet = false;
    void admitted.then(() => {
      quiet = true;
    });
    await tick();
    expect(quiet).toBe(true);
  },
);

for (const faulty of [false, true])
  for (const held of [false, true])
    it(`public throw preserves original failure after mandatory cleanup: faulty=${faulty}, held=${held}`, async () => {
      const close = deferred<IteratorResult<string>>();
      const parent = owner();
      const original = new Error('offline consumer failure');
      const cleanup = new Error('offline detach failure');
      let closed = 0;
      let received: unknown;
      const signal = {
        aborted: false,
        addEventListener: () => undefined,
        removeEventListener: () => {
          if (faulty) throw cleanup;
        },
      };
      const iterable = retiringStream<string>(async function* (setWork) {
        const work = new ProviderInvocationWork(parent.options, signal);
        setWork(work);
        const raw = work
          .ownIterator({
            [Symbol.asyncIterator]: () => ({
              next: () => Promise.resolve({ done: false, value: 'one' }),
              return: () => {
                closed++;
                return held ? close.promise : Promise.resolve({ done: true, value: undefined });
              },
            }),
          })
          [Symbol.asyncIterator]();
        try {
          yield (await raw.next()).value;
        } catch (error) {
          received = error;
          throw error;
        } finally {
          await raw.return?.();
          work.retire();
        }
      });
      const reader = iterable[Symbol.asyncIterator]();
      await reader.next();
      const result = reader.throw?.(original).then(
        () => ({ error: undefined }),
        (error: unknown) => ({ error }),
      );
      try {
        await tick();
        expect(closed).toBe(1);
        expect(Object.is(received, original)).toBe(true);
        if (held) {
          let acknowledged = false;
          void Promise.all(parent.admitted).then(() => {
            acknowledged = true;
          });
          await tick();
          expect(acknowledged).toBe(false);
        }
        close.resolve({ done: true, value: undefined });
        expect(Object.is((await result)?.error, original)).toBe(true);
      } finally {
        close.resolve({ done: true, value: undefined });
        await result;
        await reader.return?.().catch(() => undefined);
        await Promise.all(parent.admitted);
      }
    });

it('aborts a held fetch without waiting for permission or dispatching later', async () => {
  const waiter = deferred<void>();
  const parent = owner();
  const work = new ProviderInvocationWork(
    withChatDispatchObserver(parent.options, undefined, undefined, undefined, () => waiter.promise),
    undefined,
  );
  let sent = false;
  const request = work.bindFetch(() => {
    sent = true;
    return Promise.resolve(new Response());
  })('https://example.test');
  work.retire();
  await expect(request).rejects.toBeInstanceOf(Error);
  await Promise.all(parent.admitted);
  waiter.resolve();
  await tick();
  expect(sent).toBe(false);
});

it('preserves a prior cancellation when consumer return encounters a detach fault', async () => {
  const parent = owner();
  const signal = new AbortController();
  let finalized = false;
  const iterable = retiringStream<string>(async function* (setWork) {
    const work = new ProviderInvocationWork(parent.options, {
      aborted: false,
      addEventListener: (type, listener) => signal.signal.addEventListener(type, listener),
      removeEventListener: () => {
        throw new Error('foreign detach');
      },
    });
    setWork(work);
    try {
      await Promise.resolve();
      yield 'item';
    } finally {
      finalized = work.signal.aborted;
      work.retireAfterOutcome();
    }
  });
  const reader = iterable[Symbol.asyncIterator]();
  await reader.next();
  signal.abort();
  await expect(reader.return?.()).resolves.toMatchObject({ done: true });
  await Promise.all(parent.admitted);
  expect(finalized).toBe(true);
});

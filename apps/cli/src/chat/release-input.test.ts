import { ReleaseBook } from '@relavium/core';
import { expect, it, vi } from 'vitest';
import { originals } from './release-run.test-support.js';
import { releaseBatch } from './release-batch.js';
import { releaseDispatchReady, releaseInput } from './release-input.js';

function setup() {
  const { plan, pages } = originals(1);
  const live = vi.fn(() => true);
  const reader = new ReleaseBook(plan, {
    now: 0,
    expires: 300000,
    residents: 4,
    attempts: 10,
  }).claim(1);
  if (!reader) throw Error('No source reader');
  const allowed = vi.fn<(path: string) => boolean>(() => true);
  const input = releaseInput(
    plan,
    {
      project: '/project',
      selector: 'release',
      excluded: [],
      current: () => true,
      canRead: (path, _version, actor) => actor !== reader || allowed(path),
    },
    {},
    pages,
  );
  if (!input) throw Error('No review input');
  const scope = input.scope(reader, live);
  const fs = scope.host.fs;
  if (!fs) throw Error('No reader filesystem');
  return { input, scope, reader, allowed, live, fs };
}

it('checks the same lease before and after all member grants regardless of progress', async () => {
  const { scope, input, reader, allowed, live, fs } = setup();
  expect(Object.isFrozen(reader.originals)).toBe(true);
  expect(reader.originals.every((row) => Object.isFrozen(row))).toBe(true);
  for (const path of scope.paths) {
    await fs.readFile(path, {});
    live.mockClear();
    allowed.mockClear();
    expect(scope.current()).toBe(true);
    expect(live).toHaveBeenCalledTimes(2);
    expect(allowed.mock.calls.flat()).toEqual(scope.paths);
  }
  expect(input.counts()).toMatchObject({ logical: 5, physical: 5 });
  expect(scope.complete()).toBe(true);
  scope.observations().pop();
  expect(scope.observations()).toEqual(reader.originals);
  input.release();
  expect(scope.complete()).toBe(false);
});

it.each([0, 4])('rejects a withdrawn member at index %i after the last read', async (index) => {
  const { scope, allowed, fs, input } = setup();
  for (const path of scope.paths) await fs.readFile(path, {});
  allowed.mockImplementation((path) => path !== scope.paths[index]);
  expect(scope.complete()).toBe(false);
  allowed.mockReturnValue(true);
  expect(scope.current()).toBe(false);
  expect(input.withdrawn()).toHaveLength(1);
  expect(input.current()).toBe(true);
});

it('sees a retired reader before returning from the last permission callback', () => {
  const { scope, allowed, live } = setup();
  allowed.mockImplementation((path) => {
    if (path === scope.paths.at(-1)) live.mockReturnValue(false);
    return true;
  });
  expect(scope.current()).toBe(false);
  expect(allowed.mock.calls.flat()).toEqual(scope.paths);
});

it('refuses the first read if a permission callback retires the reader', async () => {
  const { scope, allowed, live, fs, input } = setup();
  allowed.mockImplementationOnce(() => {
    live.mockReturnValue(false);
    return true;
  });
  await expect(fs.readFile('s0-c0-m0.json', {})).rejects.toThrow('Unavailable');
  expect(scope.current()).toBe(false);
  expect(input.counts().logical).toBe(0);
});

it.each([0, 1, 2, 3, 4])(
  'keeps an explicit unavailable slot %i and its four receipts',
  async (slot) => {
    const { scope, fs, reader, input } = setup();
    const batch = releaseBatch(scope);
    const readFile = vi.fn<typeof fs.readFile>((path, options, signal) =>
      path === scope.paths[slot]
        ? Promise.reject(new Error('Temporary'))
        : fs.readFile(path, options, signal),
    );
    const view = batch.bind({ fs: { ...fs, readFile } }).fs;
    if (!view) throw Error('Missing view');
    const result = await view.readFile(batch.filename, {});
    expect(result.content).toBe(
      JSON.stringify(reader.originals.map((item, i) => (slot === i ? null : item))),
    );
    expect(readFile.mock.calls.map(([path]) => path)).toEqual(scope.paths);
    expect(input.counts()).toMatchObject({ logical: 4, physical: 4 });
    expect(batch.usable()).toBe(true);
    await expect(view.readFile(batch.filename, {})).rejects.toThrow();
    expect(batch.usable()).toBe(false);
    expect(readFile).toHaveBeenCalledTimes(5);
  },
);
it.each(['content', 'receipt', 'revoked', 'aborted', 'multiple'])(
  'discards a partial batch on %s',
  async (fault) => {
    const { scope, fs, live } = setup();
    const signal = new AbortController();
    const batch = releaseBatch(scope);
    const readFile = vi.fn<typeof fs.readFile>(async (path, options, stop) => {
      if (fault === 'multiple' && path !== scope.paths[0]) throw Error('Missing');
      const result = await fs.readFile(path, options, stop);
      if (path === scope.paths[1]) {
        if (fault === 'revoked') live.mockReturnValue(false);
        if (fault === 'aborted') signal.abort();
        if (fault === 'content') return { ...result, content: 'other' };
        if (fault === 'receipt') throw Error('Already read');
      }
      return result;
    });
    const view = batch.bind({ fs: { ...fs, readFile } }).fs;
    if (!view) throw Error('Missing view');
    await expect(view.readFile(batch.filename, {}, signal.signal)).rejects.toThrow(
      'Unavailable release set',
    );
    expect(readFile).toHaveBeenCalledTimes(fault === 'multiple' ? 5 : 2);
    expect(batch.usable()).toBe(false);
  },
);
it('requires a dedicated scope and refuses ordinary paths, globs and ranges without reading', async () => {
  const { scope, input } = setup();
  expect(() => releaseBatch(scope).bind({})).toThrow();
  for (const field of ['path', 'glob', 'range']) {
    const batch = releaseBatch(scope);
    const view = batch.bind(scope.host).fs;
    if (!view) throw Error('Missing view');
    const path = field === 'path' ? 's0-c0-m0.json' : batch.filename;
    await expect(
      view.readFile(path, {
        ...(field === 'glob' ? { glob: true } : {}),
        ...(field === 'range' ? { range: { unit: 'bytes', start: 0, end: 1 } } : {}),
      }),
    ).rejects.toThrow('Unavailable release set');
    await expect(view.readFile(batch.filename, {})).rejects.toThrow();
    expect(batch.usable()).toBe(false);
  }
  expect(input.counts()).toMatchObject({ logical: 0, physical: 0 });
});

it('lets the original reader check each slot once without trusting a decorated host', async () => {
  const counts: number[] = [];
  for (const wrap of [false, true]) {
    const { scope, fs, live, input, reader } = setup();
    const batch = releaseBatch(scope);
    const view = batch.bind({ fs: wrap ? { ...fs } : fs }).fs;
    if (!view) throw Error('Missing view');
    const result = await view.readFile(batch.filename, {});
    expect(result.content).toBe(JSON.stringify(reader.originals));
    expect(input.counts()).toMatchObject({ logical: 5, physical: 5 });
    counts.push(live.mock.calls.length);
  }
  // The extra six full guards in the decorated path each check the
  // live reader on both sides of the member permission callbacks.
  expect(counts[1]).toBe((counts[0] ?? 0) + 12);
});

it('checks a decorated reader before invoking any external read', async () => {
  const { scope, fs, live } = setup();
  const readFile = vi.fn(fs.readFile);
  const batch = releaseBatch(scope);
  const view = batch.bind({ fs: { ...fs, readFile } }).fs;
  if (!view) throw Error('Missing view');
  live.mockReturnValue(false);
  await expect(view.readFile(batch.filename, {})).rejects.toThrow();
  expect(readFile).not.toHaveBeenCalled();
});

it.each(['revoke', 'abort'])(
  'withholds the native set on final publication · %s',
  async (fault) => {
    const { scope, input, allowed, live } = setup();
    const controller = new AbortController();
    const batch = releaseBatch(scope);
    const view = batch.bind(scope.host).fs;
    if (!view) throw Error('Missing view');
    allowed.mockImplementation(() => {
      if (scope.observations().length === 5) {
        if (fault === 'abort') controller.abort();
        else live.mockReturnValue(false);
      }
      return true;
    });
    await expect(view.readFile(batch.filename, {}, controller.signal)).rejects.toThrow();
    expect(input.counts().physical).toBe(5);
    expect(batch.usable()).toBe(false);
  },
);

it.each(['initial', 'before physical read', 'receipt'])(
  'stops the native reader on cancellation during %s checks',
  async (phase) => {
    const { scope, input, allowed } = setup();
    const controller = new AbortController();
    const batch = releaseBatch(scope);
    const view = batch.bind(scope.host).fs;
    if (!view) throw Error('Missing view');
    let grants = 0;
    allowed.mockImplementation(() => {
      grants++;
      if (
        phase === 'initial' ||
        (phase === 'before physical read' && grants === 6) ||
        input.counts().logical > 0
      )
        controller.abort();
      return true;
    });
    await expect(view.readFile(batch.filename, {}, controller.signal)).rejects.toThrow();
    expect(scope.observations()).toEqual([]);
    expect(batch.usable()).toBe(false);
    if (phase !== 'receipt') expect(input.counts()).toMatchObject({ physical: 0, logical: 0 });
  },
);

it('shares the final permission check with receipt admission for each native original', async () => {
  const { scope, live, input } = setup();
  const batch = releaseBatch(scope);
  const fs = batch.bind(scope.host).fs;
  if (!fs) throw Error('Missing view');
  await fs.readFile(batch.filename, {});
  expect(live).toHaveBeenCalledTimes(32);
  expect(input.counts()).toMatchObject({ logical: 5, physical: 5, rechecked: 5 });
});

it('processes a pending stop between originals even when every read resolves immediately', async () => {
  const { scope, input, allowed } = setup();
  const stop = new AbortController();
  const batch = releaseBatch(scope);
  const fs = batch.bind(scope.host).fs;
  if (!fs) throw Error('Missing view');
  allowed.mockImplementationOnce(() => {
    setImmediate(() => stop.abort());
    return true;
  });
  await expect(fs.readFile(batch.filename, {}, stop.signal)).rejects.toThrow();
  expect(input.counts().physical).toBe(1);
  expect(batch.usable()).toBe(false);
});

it('does not count a transient loss of authority as an ordinary missing original', async () => {
  const { scope, live, input } = setup();
  const batch = releaseBatch(scope);
  const fs = batch.bind(scope.host).fs;
  if (!fs) throw Error('Missing view');
  live.mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(fs.readFile(batch.filename, {})).rejects.toThrow();
  expect(input.counts().physical).toBe(0);
  expect(scope.current()).toBe(false);
  expect(scope.omission()).toBe(false);
  expect(batch.usable()).toBe(false);
});

it.each(['exact', 'different owner', 'decorated'])(
  'checks the live account on both sides of the member grants before dispatch · %s',
  (kind) => {
    const { scope, live, allowed } = setup();
    const check = kind === 'different owner' ? () => live() : live;
    const target = kind === 'decorated' ? { ...scope } : scope;
    const canSpend = () => true;
    expect(releaseDispatchReady(target, check, canSpend)).toBe(true);
    expect(live).toHaveBeenCalledTimes(kind === 'exact' ? 2 : 3);
    allowed.mockImplementation((path) => {
      if (path === scope.paths.at(-1)) live.mockReturnValue(false);
      return true;
    });
    expect(releaseDispatchReady(target, check, canSpend)).toBe(false);
  },
);

it('checks the lease again if a spending check retires the reader', () => {
  const { scope, live } = setup();
  expect(
    releaseDispatchReady(scope, live, () => {
      live.mockReturnValue(false);
      return true;
    }),
  ).toBe(false);
});

it.each([1, 2, 5, 6])('latches a transient authority exception at guard %i', async (failure) => {
  for (const decorated of [false, true]) {
    const { scope, input, live, fs } = setup();
    let calls = 0;
    live.mockImplementation(() => {
      if (++calls === failure + (decorated ? 2 : 0)) throw Error('Authority unavailable');
      return true;
    });
    const batch = releaseBatch(scope);
    const view = batch.bind({ fs: decorated ? { ...fs } : fs }).fs;
    if (!view) throw Error('Missing view');
    await expect(view.readFile(batch.filename, {})).rejects.toThrow();
    expect(input.counts().physical).toBe(failure > 2 ? 1 : 0);
    expect(scope.current()).toBe(false);
    expect(batch.usable()).toBe(false);
  }
});

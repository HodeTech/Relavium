import { ReleaseBook } from '@relavium/core';
import { expect, it, vi } from 'vitest';
import { originals } from './release-run.test-support.js';
import { releaseInput } from './release-input.js';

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

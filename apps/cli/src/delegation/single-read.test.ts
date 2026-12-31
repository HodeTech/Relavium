import { describe, expect, it } from 'vitest';

import { SingleRead } from './single-read.js';

describe('single-read assignment', () => {
  const name = 'read_file';
  it('consumes the authorized call once even before a delayed result', () => {
    const read = new SingleRead(name);
    expect(read.check([{ name }])).toBeUndefined();
    read.dispatch(name);
    expect(read.complete).toBe(false);
    expect(() => read.dispatch(name)).toThrow();
    read.result(true, false);
    expect(read.complete).toBe(false);
  });
  it('rejects a substituted dispatch and refuses a subsequent valid proposal', () => {
    const read = new SingleRead(name);
    expect(read.check([{ name }])).toBeUndefined();
    expect(() => read.dispatch('find_files')).toThrow();
    expect(read.check([{ name }])).toBeDefined();
  });
  it.each([
    [false, false],
    [true, true],
  ])('does not accept success=%s truncated=%s', (ok, clipped) => {
    const read = new SingleRead(name);
    read.check([{ name }]);
    read.dispatch(name);
    read.result(ok, clipped);
    expect(read.complete).toBe(false);
    expect(read.check([{ name }])).toBeDefined();
  });
});

import { describe, expect, it } from 'vitest';

import { SingleRead } from './single-read.js';

describe('single-read assignment', () => {
  const name = 'read_file';
  it.each([
    ['read_file', { content: 'ok' }, true],
    ['read_file', { content: 'ok', media: {} }, false],
    ['read_file', { content: 'ok', media: null }, false],
    ['read_file', { content: '', range: { omittedBytes: 5 } }, true],
    ['read_file', { content: '', range: { requestedEnd: 7 } }, false],
    ['list_directory', { entries: [], omittedEntries: null }, false],
    ['list_directory', { entries: [] }, true],
    ['find_files', { files: [], stats: { incomplete: true } }, false],
    ['find_files', { files: [], stats: { incomplete: false } }, true],
    ['search_files', { matches: [], stats: { incomplete: true } }, false],
    ['search_files', { matches: [{ omittedBytes: 1 }], stats: { incomplete: false } }, false],
    ['search_files', { matches: [{ omittedBytes: 0 }], stats: { incomplete: false } }, true],
    ['git_status', { exitCode: 0, stdout: '', omittedPaths: 1 }, false],
    ['git_inspect', { exitCode: 128, stdout: '' }, false],
    ['git_inspect', { exitCode: 0, stdout: '' }, true],
  ] as const)('checks %s completeness · %j', (tool, output, expected) => {
    const read = new SingleRead(tool);
    read.check([{ name: tool }]);
    read.dispatch(tool);
    read.result(true, false, output);
    expect(read.complete).toBe(expected);
  });
  it.each([
    ['read_file', true],
    ['list_directory', '*.ts'],
    ['search_files', '*.md'],
  ] as const)('refuses a filtered %s before dispatch and spends no retry', (tool, glob) => {
    const read = new SingleRead(tool);
    expect(read.check([{ name: tool, args: { glob } }])).toContain('filtered');
    expect(read.check([{ name: tool }])).toBeDefined();
    expect(() => read.dispatch(tool)).toThrow();
  });
  it('consumes the authorized call once even before a delayed result', () => {
    const read = new SingleRead(name);
    expect(read.check([{ name }])).toBeUndefined();
    read.dispatch(name);
    expect(read.complete).toBe(false);
    expect(() => read.dispatch(name)).toThrow();
    read.result(true, false, { content: 'ok' });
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
    read.result(ok, clipped, { content: 'ok' });
    expect(read.complete).toBe(false);
    expect(read.check([{ name }])).toBeDefined();
  });
});

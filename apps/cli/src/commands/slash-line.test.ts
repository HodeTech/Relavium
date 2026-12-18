import { describe, it, expect } from 'vitest';
import { renameArgument } from './slash-line.js';

describe('the local name command consumes only its literal suffix', () => {
  it.each([
    ['/rename', ''],
    [' /rename   ', ''],
    ['/rename   A   B!?  ', 'A   B!?  '],
    ['/rename @file /help', '@file /help'],
    ['/rename\n', '\n'],
    ['/rename\tX', '\tX'],
    ['/rename X\r\n', 'X\r\n'],
    ['/rename.md', undefined],
    ['/rename/dir', undefined],
    ['/renamed A', undefined],
    ['/skills rename', undefined],
  ] as const)('resolves %j without re-parsing or hiding controls', (raw, argument) => {
    expect(renameArgument(raw)).toBe(argument);
  });
});

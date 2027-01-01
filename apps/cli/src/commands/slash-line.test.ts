import { describe, it, expect } from 'vitest';
import { workerRequest } from '../delegation/operator-request.js';
import { workerCommand, renameArgument } from './slash-line.js';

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

describe('a literal worker command', () => {
  it('preserves the recipient and the full message, including punctuation and mentions', () => {
    expect(workerCommand('  /tell  work-1   @notes incele')).toEqual({
      kind: 'tell',
      raw: 'work-1   @notes incele',
    });
    expect(workerRequest('tell', 'work-1   @notes incele')).toEqual({
      kind: 'tell',
      target: 'work-1',
      text: '@notes incele',
    });
    expect(workerRequest('spawn', 'öğrenci oku')).toBeUndefined();
    expect(workerRequest('spawn', 'reader İş akışını incele.')).toMatchObject({
      target: 'reader',
      text: 'İş akışını incele.',
    });
    for (const other of ['/spawn.md', '/tell/child', '/teller', '/spawned x'])
      expect(workerCommand(other)).toBeUndefined();
  });
  it.each([
    'reader missing ID',
    'work-1',
    'work-1   ',
    'work-1' + ' '.repeat(64000) + '\nnext',
    'work-1  \ttext',
    'work-' + 'q'.repeat(124) + ' text',
    'work-1 x\n',
    'work-1\tbad',
    'work-1 x\u2028y',
    'work-1 Ctrl+Y',
    'work-1 ' + 'q'.repeat(1001),
    'work-1 sk-proj-' + 'z9A3'.repeat(14),
  ])('rejects an ambiguous or unsafe request %#', (text) => {
    expect(workerRequest('tell', text)).toBeUndefined();
  });
});

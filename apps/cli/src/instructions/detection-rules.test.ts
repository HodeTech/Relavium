import { describe, expect, it } from 'vitest';

import {
  addedInstructionCommand,
  findHostLikeTokens,
  findInstructionAddresses,
  findIPv6Literals,
  startsWithShellPrompt,
} from './detection-rules.js';

describe('instruction and Notes token rules', () => {
  it.each([
    ['::1', '::1'],
    ['fe80::1%eth0', 'fe80::1'],
    ['2001:db8::1', '2001:db8::1'],
    ['1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:8'],
    ['[2001:db8::1]:443', '2001:db8::1'],
    ['::ffff:192.0.2.1', '::ffff:192.0.2.1'],
    ['connect to ::1.', '::1'],
    ['at fe80::1: it works', 'fe80::1'],
    ['FE80::ABCD', 'fe80::abcd'],
    ['1::', '1::'],
    ['ab::cd', 'ab::cd'],
  ])('recognizes IPv6 in %s', (text, address) => expect(findIPv6Literals(text)).toEqual([address]));

  it.each([
    'a::b::c',
    '12:30:45',
    '10:30:45.123',
    '::',
    '::0',
    '::0.0.0.0',
    '1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7:8:9',
    ':1:2:3:4:5:6:7',
    '12345::1',
    '::1x',
    'std::cout',
    '10.0.0.1:8080',
  ])('refuses IPv6 lookalike %s', (text) => expect(findIPv6Literals(text)).toEqual([]));

  it.each([
    '$ npm test',
    '    $ npm test',
    '\t$ npm test',
    '> $ npm test',
    '- $ npm test',
    '1. $ npm test',
    '2) $ npm test',
    '10) $ ls',
    '   > - $ test',
    'PS> Get-ChildItem',
    'C:\\> dir',
    '$\tcheck',
  ])('recognizes a shell prompt in %s', (line) => expect(startsWithShellPrompt(line)).toBe(true));

  it.each(['$HOME is set', '$', '$ ', 'Price is $ 5', '1.5 $ x', '- run npm test'])(
    'ignores prose %s',
    (line) => expect(startsWithShellPrompt(line)).toBe(false),
  );

  it.each([
    'README.md',
    'build.sh',
    'main.py',
    'index.rs',
    'notes.txt',
    'package.json',
    'example.com',
    'docs.example.com',
    'example.sh/x',
    'src/main.rs',
    'v1.2.3',
    'e.g.',
    'a.b',
  ])('ignores non-host token %s', (text) => expect(findHostLikeTokens(text)).toEqual([]));

  it.each([
    ['example.com/docs', 'example.com'],
    ['https://example.sh/x', 'example.sh'],
    ['www.example.md', 'www.example.md'],
    ['10.0.0.1:8080', '10.0.0.1'],
    ['foo.bar/baz', 'foo.bar'],
  ])('recognizes host context in %s', (text, host) =>
    expect(findHostLikeTokens(text)).toEqual([host]),
  );

  it('pins the extension-like list without disabling its URL form', () => {
    const extensions =
      'md sh py rs ts js jsx tsx json yaml yml toml txt rb go java kt swift cs cc cpp hpp lock log zip mov pl so exe dll bat ps1 env cfg ini csv xml html css scss svg png jpg gif'.split(
        ' ',
      );
    expect(findHostLikeTokens(extensions.map((ext) => `example.${ext}/path`).join(' '))).toEqual(
      [],
    );
    const urls = extensions.map((ext) => `https://example.${ext}/path`).join(' ');
    expect(findHostLikeTokens(urls)).toHaveLength(extensions.length - 1); // ps1 fails the DNS TLD rule.
    expect(findInstructionAddresses(urls).size).toBe(extensions.length);
  });

  it('preserves path, query, and fragment on normalized URLs and www targets', () => {
    expect(findInstructionAddresses('See (HTTPS://EXAMPLE.ORG/Guide?v=Q#Chapter).')).toEqual(
      new Set(['https://example.org/Guide?v=Q#Chapter']),
    );
    expect(findInstructionAddresses('www.example.org/Guide?v=Q#Chapter')).toEqual(
      new Set(['www.example.org/Guide?v=Q#Chapter']),
    );
    expect(findInstructionAddresses('https://[2001:db8::1]/Guide')).toEqual(
      new Set(['https://[2001:db8::1]/Guide', '2001:db8::1']),
    );
    expect(findInstructionAddresses('example.org/guide README.md')).toEqual(new Set());
  });

  it.each(['.', ',', ';', ':', '!'])(
    'recognizes a bare www target before prose punctuation %s',
    (mark) => {
      expect(
        findInstructionAddresses('See www.example.org' + mark + ' then open the guide.'),
      ).toEqual(new Set(['www.example.org']));
    },
  );

  it('handles maximum-size runs of punctuation and hex without recursive parsing', () => {
    const text = ':A'.repeat(128 * 1024);
    expect(findIPv6Literals(text)).toEqual([]);
    expect(findHostLikeTokens(text)).toEqual([]);
  });

  it('tracks a shell fence across unchanged lines and a fence introduced around content', () => {
    const lines = ['~~~bash', '# a comment', 'check build', '', '~~~'];
    expect(addedInstructionCommand(lines, new Set([2]))).toBe(true);
    expect(addedInstructionCommand(lines, new Set([0]))).toBe(true);
    expect(addedInstructionCommand(lines, new Set([1, 3]))).toBe(false);
    expect(addedInstructionCommand(['```md', 'check build', '```'], new Set([1]))).toBe(false);
    expect(addedInstructionCommand(['Run `pnpm test` in the repo.'], new Set([0]))).toBe(false);
  });
});

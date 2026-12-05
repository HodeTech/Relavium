/**
 * The system temporary directory counts as inside the project in the hard stops (everything strictly under it), so a host that reports
 * a `TMPDIR` of `/` or of the home directory must not hand it to them (ADR-0174 §2, outside-the-project rule).
 */
import { describe, expect, it } from 'vitest';

import { usableTempDir } from './chat-mode-host.js';
import { commandStop, type StopFacts } from './command-stops.js';

const posix = process.platform !== 'win32';

describe.skipIf(!posix)('a temporary directory the stops may count as inside the project', () => {
  it.each([
    ['/var/folders/ab/T', '/Users/me', true],
    ['/tmp', '/Users/me', true],
    ['/private/var/folders/ab/T', '/Users/me', true],
    ['/', '/Users/me', false],
    ['/Users', '/Users/me', false],
    ['/Users/me', '/Users/me', false],
    ['/Users/me/', '/Users/me', false],
    ['/Users/me/tmp', '/Users/me', true],
    ['/Users/me/../me', '/Users/me', false],
  ] as const)('%s with the home %s: %s', (dir, home, usable) => {
    expect(usableTempDir(dir, home)).toBe(usable);
  });
});

describe.skipIf(!posix)('both spellings of the temporary directory are inside', () => {
  const facts: StopFacts = {
    cwd: '/work/proj',
    workRoot: '/work/proj',
    authorisedRoots: ['/work/proj'],
    tempDir: '/private/var/folders/ab/T',
    tempAliases: ['/var/folders/ab/T'],
  };

  it('reads a path under either as inside, and the directory itself as outside', () => {
    expect(commandStop(['cp', 'a', '/private/var/folders/ab/T/x'], facts)).toBeUndefined();
    expect(commandStop(['cp', 'a', '/var/folders/ab/T/x'], facts)).toBeUndefined();
    expect(commandStop(['cp', 'a', '/var/folders/ab/T'], facts)).toBe('outside');
    expect(commandStop(['cp', 'a', '/var/folders/ab/other'], facts)).toBe('outside');
  });

  it('reads the lexical spelling as outside when the host reports only the real one', () => {
    expect(commandStop(['cp', 'a', '/var/folders/ab/T/x'], { ...facts, tempAliases: [] })).toBe(
      'outside',
    );
  });
});

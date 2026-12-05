/**
 * The verb a command's transcript row may show is a closed table entry and nothing else (plan 2.2, OD-U9-40): the table is lowercase words only, so
 * no entry can be a path, a URL, a flag or a credential, and the lookup matches the first argument exactly on a bare program.
 */
import { describe, expect, it } from 'vitest';

import { ROW_VERBS, rowVerb } from './command-row-verbs.js';

describe('the row verb table', () => {
  it('holds lowercase words only, without a duplicate in a program’s list, and is frozen', () => {
    expect(Object.isFrozen(ROW_VERBS)).toBe(true);
    for (const [program, verbs] of Object.entries(ROW_VERBS)) {
      expect(program, 'a bare lowercase program').toMatch(/^[a-z]+$/u);
      expect(Object.isFrozen(verbs), program).toBe(true);
      expect(new Set(verbs).size, `${program} has a duplicate`).toBe(verbs.length);
      for (const verb of verbs) expect(verb, `${program} ${verb}`).toMatch(/^[a-z][a-z-]*$/u);
    }
  });

  it('names the verbs the plan’s examples need', () => {
    expect(rowVerb('git', 'commit')).toBe('commit');
    expect(rowVerb('git', 'push')).toBe('push');
    expect(rowVerb('pnpm', 'test')).toBe('test');
    expect(rowVerb('pnpm', 'build')).toBe('build');
  });

  it('shows nothing for a first argument that is not an entry, for no argument, and for a program not in the table', () => {
    expect(rowVerb('git', undefined)).toBeUndefined();
    expect(rowVerb('git', '--force')).toBeUndefined();
    expect(rowVerb('git', 'Commit')).toBeUndefined();
    expect(rowVerb('git', 'commit ')).toBeUndefined();
    expect(rowVerb('rm', 'test')).toBeUndefined();
    expect(rowVerb('/usr/bin/git', 'commit')).toBeUndefined();
  });

  it('is not fooled by the names an object inherits', () => {
    for (const program of ['constructor', 'toString', '__proto__', 'hasOwnProperty'])
      expect(rowVerb(program, 'commit'), program).toBeUndefined();
  });
});

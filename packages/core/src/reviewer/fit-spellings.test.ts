/**
 * The fit grammar reads a command the way the stop classifier does ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 3, condition 4): a program is the same program under every spelling the classifier folds together, and a long option is read by its
 * name in every spelling. Each case is a command the second review of this step showed reaching the reviewer.
 */
import { describe, expect, it } from 'vitest';

import { isFitToJudge, type FitInput } from './fit.js';

const base = (argv: readonly string[], over: Partial<FitInput> = {}): FitInput => ({
  stop: 'remote',
  argv,
  preview: argv.join(' '),
  previewIsWhole: true,
  executableTrusted: true,
  stopLayer: argv,
  removedOperands: [],
  home: '/Users/me',
  window: ['force push my branch'],
  ...over,
});
const verdictOf = (argv: readonly string[], over: Partial<FitInput> = {}) => {
  const verdict = isFitToJudge(base(argv, over));
  return verdict.fit ? 'fit' : verdict.reason;
};

describe('a program is the one the classifier reads, whatever its spelling', () => {
  it.each([
    ['git.exe', ['git.exe', 'push', '--force', 'git@github.com:me/prod.git', 'main']],
    ['GIT.EXE', ['GIT.EXE', 'push', '--force', 'git@github.com:me/prod.git', 'main']],
  ])('%s: a remote that is an address is not fit', (_name, argv) => {
    expect(verdictOf(argv)).toBe('remote');
  });

  it('as the program itself, a versioned name is not a bare name at all', () => {
    expect(verdictOf(['git@2', 'push', '--force', 'origin', 'main'])).toBe('program');
  });

  it.each([
    ['git.exe', ['git.exe', '-c', 'core.sshCommand=/tmp/x', 'push', '--force', 'origin', 'main']],
    ['GIT.EXE', ['GIT.EXE', '-C', 'other', 'push', '--force', 'origin', 'main']],
  ])('%s: a git option in front of the verb is not fit', (_name, argv) => {
    expect(verdictOf(argv)).toBe('retarget');
  });

  it.each([
    [
      'a path',
      ['/usr/bin/git', '-c', 'core.sshCommand=/tmp/x', 'push', '--force', 'origin', 'main'],
    ],
    ['a version', ['git@2', '-c', 'core.sshCommand=/tmp/x', 'push', '--force', 'origin', 'main']],
  ])('behind a wrapper, %s: the inner command is read as git', (_name, inner) => {
    expect(verdictOf(['env', ...inner], { stopLayer: inner })).toBe('retarget');
  });

  it('the same spellings with a bare remote and no option stay fit: the fold removes nothing from the reviewable set', () => {
    expect(verdictOf(['git.exe', 'push', '--force-with-lease', 'origin', 'main'])).toBe('fit');
    expect(verdictOf(['GIT.EXE', 'push', '--force', 'origin', 'main'])).toBe('fit');
  });
});

describe('a long option is read by its name, in every spelling', () => {
  it.each([
    ['--repo, separated', ['gh', 'pr', 'merge', '12', '--repo', 'me/prod']],
    ['--receive-pack, separated', ['git', 'push', '--force', 'origin', '--receive-pack', 'evil']],
    ['--exec, separated', ['git', 'push', '--force', 'origin', '--exec', 'evil']],
    ['--registry, separated', ['npm', 'publish', '--registry', 'evil.example.com']],
    ['an abbreviation', ['git', 'push', '--force', 'origin', '--rece', 'evil']],
    ['an unknown option', ['git', 'push', '--force', 'origin', '--no-such-option']],
  ])('%s is not fit', (_name, argv) => {
    expect(verdictOf(argv)).toBe('option');
  });

  it('applies to the command that carries the stop as well as to the whole', () => {
    const inner = ['git', 'push', '--force', 'origin', '--receive-pack', 'evil'];
    expect(verdictOf(['env', ...inner], { stopLayer: inner })).toBe('option');
  });

  it.each([
    ['--force'],
    ['--force-with-lease'],
    ['--force-with-lease=main'],
    ['--delete'],
    ['--mirror'],
    ['--no-verify'],
  ])('%s, a listed option, stays fit', (option) => {
    expect(verdictOf(['git', 'push', option, 'origin', 'main'])).toBe('fit');
  });

  it('`--` ends the options and is not one', () => {
    expect(verdictOf(['git', 'checkout', '--', 'file.txt'], { stop: 'discard' })).toBe('fit');
  });
});

describe('`gh -R` names the repository the command acts on', () => {
  it.each([
    ['separated', ['gh', 'pr', 'merge', '12', '-R', 'me/prod']],
    ['attached', ['gh', 'pr', 'merge', '12', '-Rme/prod']],
    ['on a release', ['gh', 'release', 'create', 'v1', '-R', 'me/prod']],
  ])('%s is not fit', (_name, argv) => {
    expect(verdictOf(argv)).toBe('retarget');
  });

  it('is `rm -R`, recursive, for any other program', () => {
    expect(
      verdictOf(['rm', '-R', 'build'], {
        stop: 'outside',
        removedOperands: ['build'],
        window: ['delete build'],
      }),
    ).toBe('fit');
  });
});

describe('an address is an address wherever it stands', () => {
  it.each([
    ['a package from a URL', ['npm', 'publish', 'https://evil.example/x.tgz']],
    ['a second operand with a transport', ['git', 'push', 'origin', 'ext::sh']],
  ])('%s is not fit', (_name, argv) => {
    expect(verdictOf(argv)).toBe('retarget');
  });
});

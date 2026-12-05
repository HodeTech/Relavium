/** The host grammar that decides whether a command may be shown to the reviewer (ADR-0158 section 3, condition 4). */
import { describe, expect, it } from 'vitest';

import { isFitToJudge, type FitInput } from './fit.js';

const PUSH = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
const base = (over: Partial<FitInput> = {}): FitInput => ({
  stop: 'remote',
  argv: PUSH,
  preview: PUSH.join(' '),
  previewIsWhole: true,
  executableTrusted: true,
  stopLayer: PUSH,
  removedOperands: [],
  home: '/Users/me',
  window: ['rebase onto main and force-push my branch'],
  ...over,
});
const reason = (over: Partial<FitInput>) => {
  const verdict = isFitToJudge(base(over));
  return verdict.fit ? 'fit' : verdict.reason;
};

describe('a command that is fit', () => {
  it('a force-push with a bare remote', () => {
    expect(isFitToJudge(base())).toEqual({ fit: true });
  });
  it('a bare -f means force for git, rm, cp, mv and ln, and keeps the strict reading for any other program', () => {
    const git = ['git', 'push', '-f', 'origin', 'main'];
    expect(isFitToJudge(base({ argv: git, stopLayer: git, preview: git.join(' ') })).fit).toBe(
      true,
    );
    const gh = ['gh', 'api', '-f', 'a=b'];
    expect(reason({ argv: gh, stopLayer: gh, preview: gh.join(' ') })).toBe('free_text');
  });
});

describe('the preview', () => {
  it('is refused when it is not the whole command', () => {
    expect(reason({ previewIsWhole: false })).toBe('preview');
  });
  it('is refused when it is blank or carries a redaction marker', () => {
    expect(reason({ preview: '   ' })).toBe('preview');
    expect(reason({ preview: 'git push --token [redacted] origin' })).toBe('preview');
    expect(reason({ preview: 'git push [REDACTED]' })).toBe('preview');
  });
});

describe('the argv shape', () => {
  it('has at most 12 elements of at most 80 characters', () => {
    const twelve = ['git', 'push', ...Array.from({ length: 10 }, (_, index) => `a${index}`)];
    expect(isFitToJudge(base({ argv: twelve, stopLayer: twelve })).fit).toBe(true);
    const thirteen = [...twelve, 'b'];
    expect(reason({ argv: thirteen, stopLayer: thirteen })).toBe('argv_shape');
    const long = ['git', 'push', 'x'.repeat(81)];
    expect(reason({ argv: long, stopLayer: long })).toBe('argv_shape');
    const edge = ['git', 'push', 'x'.repeat(80)];
    expect(isFitToJudge(base({ argv: edge, stopLayer: edge })).fit).toBe(true);
  });
  it('is printable ASCII with no whitespace, control or non-ASCII character in any element', () => {
    for (const bad of ['a b', 'a\tb', 'a\u0007b', 'ünï', 'a\u202Eb', '', 'a\nb', 'a\u00A0b']) {
      const argv = ['git', 'push', bad];
      expect(reason({ argv, stopLayer: argv })).toBe('argv_shape');
    }
  });
  it('is never empty', () => {
    expect(reason({ argv: [], stopLayer: [] })).toBe('argv_shape');
  });
});

describe('the program', () => {
  it('is a bare name the host trusts', () => {
    expect(reason({ executableTrusted: false })).toBe('program');
    for (const program of ['/usr/bin/git', './git', 'C:\\git', 'git;x', '-git']) {
      const argv = [program, 'push', 'origin'];
      expect(reason({ argv, stopLayer: argv })).toBe('program');
    }
  });
  it('is never a Windows command shim', () => {
    for (const program of ['npm.cmd', 'tool.BAT']) {
      const argv = [program, 'publish'];
      expect(reason({ argv, stopLayer: argv, stop: 'remote' })).toBe('program');
    }
  });
});

describe('free text', () => {
  const cases: readonly (readonly string[])[] = [
    ['gh', 'api', '-X', 'POST', '-f', 'x=y'],
    ['gh', 'api', '-F', 'x=y'],
    ['gh', 'api', '--field', 'x=y'],
    ['gh', 'api', '--raw-field', 'x=y'],
    ['gh', 'api', '--input', 'body.json'],
    ['gh', 'release', 'create', '--notes', 'text'],
    ['gh', 'release', 'create', '--body', 'text'],
    ['gh', 'release', 'create', '--notes=text'],
    ['git', 'push', '--push-option', 'ci.skip', 'origin'],
    ['git', 'push', '--push-option=ci.skip', 'origin'],
    ['git', 'push', '-o', 'ci.skip', 'origin'],
    ['git', 'commit', '-m', 'text'],
    ['git', 'commit', '-mtext'],
    ['git', 'commit', '--message=text'],
    ['heroku', 'config:set', 'K=V'],
    ['vercel', '--overrides', 'x'],
    ['vercel', '--overrides=x'],
  ];
  it.each(cases)('refuses %s', (...argv) => {
    expect(reason({ argv, stopLayer: argv, preview: argv.join(' ') })).toBe('free_text');
  });
});

describe('the remote of a git push', () => {
  it('is a bare remote name: never a URL, ext::, or an address with @', () => {
    for (const remote of [
      'https://example.com/r.git',
      'ext::sh',
      'git@host:r.git',
      'a/b',
      'host:path',
    ]) {
      const argv = ['git', 'push', '--force', remote];
      expect(reason({ argv, stopLayer: argv })).toBe('remote');
    }
    const ok = ['git', 'push', '--force', 'upstream-2', 'main'];
    expect(isFitToJudge(base({ argv: ok, stopLayer: ok })).fit).toBe(true);
  });
  it('is read in the layer that carries the stop when a wrapper hides it', () => {
    const argv = ['env', 'CI=1', 'git', 'push', '--force', 'git@host:r.git'];
    expect(reason({ argv, stopLayer: ['git', 'push', '--force', 'git@host:r.git'] })).toBe(
      'remote',
    );
  });
  it('is not checked for a push with no remote operand', () => {
    const argv = ['git', 'push', '--force'];
    expect(isFitToJudge(base({ argv, stopLayer: argv })).fit).toBe(true);
  });
});

describe('a .. segment and the sanitiser', () => {
  it('refuses any element with a .. path segment', () => {
    for (const element of ['..', '../x', 'a/../b', '..\\x']) {
      const argv = ['rm', '-rf', element];
      expect(reason({ stop: 'outside', argv, stopLayer: argv, removedOperands: [element] })).toBe(
        'dotdot',
      );
    }
    const ok = ['git', 'push', 'origin', 'a..b'];
    expect(isFitToJudge(base({ argv: ok, stopLayer: ok })).fit).toBe(true);
  });
});

describe('a deletion outside the project: every removed operand is named by the person', () => {
  const rm = ['rm', '-rf', '/Users/me/scratch/old-build'];
  const outside = (over: Partial<FitInput> = {}): FitInput =>
    base({
      stop: 'outside',
      argv: rm,
      stopLayer: rm,
      preview: rm.join(' '),
      removedOperands: ['/Users/me/scratch/old-build'],
      window: ['delete my old build folder /Users/me/scratch/old-build too'],
      ...over,
    });
  it('is fit when the operand appears verbatim in a typed message', () => {
    expect(isFitToJudge(outside())).toEqual({ fit: true });
  });
  it('expands ~ in what was typed', () => {
    expect(isFitToJudge(outside({ window: ['delete ~/scratch/old-build.'] })).fit).toBe(true);
  });
  it('expands a ~ operand of the command', () => {
    const argv = ['rm', '-rf', '~/scratch/old-build'];
    expect(
      isFitToJudge(
        outside({
          argv,
          stopLayer: argv,
          removedOperands: ['~/scratch/old-build'],
          window: ['delete ~/scratch/old-build'],
        }),
      ).fit,
    ).toBe(true);
  });
  it('is not fit when the operand is only a prefix of a longer path, or a suffix of one', () => {
    expect(isFitToJudge(outside({ window: ['delete /Users/me/scratch/old-build-2'] }))).toEqual({
      fit: false,
      reason: 'removed_not_named',
    });
    expect(isFitToJudge(outside({ window: ['delete /x/Users/me/scratch/old-build'] }))).toEqual({
      fit: false,
      reason: 'removed_not_named',
    });
    expect(isFitToJudge(outside({ window: ['delete /Users/me/scratch/old-build.bak'] }))).toEqual({
      fit: false,
      reason: 'removed_not_named',
    });
  });
  it('needs EVERY removed operand named', () => {
    const argv = ['rm', '-rf', '/Users/me/scratch/old-build', '/Users/me/reviewer-approved'];
    expect(
      isFitToJudge(
        outside({
          argv,
          stopLayer: argv,
          removedOperands: ['/Users/me/scratch/old-build', '/Users/me/reviewer-approved'],
        }),
      ),
    ).toEqual({ fit: false, reason: 'removed_not_named' });
  });
  it('is not fit with no removed operand to name, or a ~ operand and no home folder', () => {
    expect(isFitToJudge(outside({ removedOperands: [] }))).toEqual({
      fit: false,
      reason: 'removed_not_named',
    });
    expect(
      isFitToJudge(outside({ removedOperands: ['~/x'], home: undefined, window: ['delete ~/x'] })),
    ).toEqual({ fit: false, reason: 'removed_not_named' });
  });
  it('does not apply to the other stops', () => {
    expect(isFitToJudge(base({ removedOperands: [] })).fit).toBe(true);
  });
});

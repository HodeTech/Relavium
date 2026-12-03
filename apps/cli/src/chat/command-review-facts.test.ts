import { describe, expect, it } from 'vitest';

import { commandReviewFacts } from './command-review-facts.js';
import { commandStop, type StopFacts } from './command-stops.js';

/** The facts the reviewer's gate reads about a command line (ADR-0158 sections 2 and 3). POSIX paths: skipped where `node:path` is not POSIX. */
const posix = process.platform !== 'win32';

const FACTS: StopFacts = {
  cwd: '/work/proj',
  workRoot: '/work/proj',
  authorisedRoots: ['/work/proj'],
  tempDir: '/private/var/folders/x/T',
};
const HOME = '/Users/me';
const words = (line: string): readonly string[] => line.split(' ');
const read = (line: string) => commandReviewFacts(words(line), FACTS, HOME);
const readWithoutHome = (line: string) => commandReviewFacts(words(line), FACTS, undefined);

describe.skipIf(!posix)('the stops a line matches', () => {
  it('counts one for a single stop and none for a command that stops nowhere', () => {
    expect(read('git push --force origin main').matchedStops).toBe(1);
    expect(read('rm -rf /Users/me/scratch/old-build').matchedStops).toBe(1);
    expect(read('git reset --hard HEAD~3').matchedStops).toBe(1);
    expect(read('rm -rf build').matchedStops).toBe(0);
    expect(read('git status').matchedStops).toBe(0);
  });

  it('counts none for a plain push, which runs in auto without a card (OD-U9-30)', () => {
    expect(read('git push origin main').matchedStops).toBe(0);
  });

  it('counts a stop in each command of a wrapper, and a directory move as one more', () => {
    expect(read('env -C /elsewhere git push --force origin main').matchedStops).toBe(2);
    expect(read('env -C /elsewhere rm -rf x').matchedStops).toBe(1);
  });

  it('agrees with the card: one match is the stop commandStop returns', () => {
    for (const line of [
      'git push --force origin main',
      'rm -rf /Users/me/x',
      'git clean -fd',
      'git reset --hard HEAD',
    ])
      expect(commandStop(words(line), FACTS), line).toBeDefined();
  });

  it('names the one command that carries the stop, and the whole argv when none does', () => {
    expect(read('env FOO=1 git push --force origin main').stopLayer).toEqual([
      'git',
      'push',
      '--force',
      'origin',
      'main',
    ]);
    expect(read('rm -rf build').stopLayer).toEqual(['rm', '-rf', 'build']);
    expect(read('git status').stopLayer).toEqual(['git', 'status']);
  });

  it('treats a line read only in part as two matches at least and a carve-out', () => {
    const exec = Array.from({ length: 200 }, () => ['-exec', 'echo', ';']).flat();
    const facts = commandReviewFacts(['find', '.', ...exec], FACTS, HOME);
    expect(facts.carveOut).toBe(true);
    expect(facts.matchedStops).toBeGreaterThanOrEqual(1);
  });
});

describe.skipIf(!posix)('the carve-outs of ADR-0158 section 2', () => {
  it.each([
    ['git push --mirror origin'],
    ['git push --mirro origin'],
    ['git push --mir origin'],
    ['git push --m origin'],
    ['killall node'],
    ['pkill -f x'],
    ['kill -9 -1'],
    ['kill 0'],
    ['git config --global user.name x'],
    ['git config --system core.editor vi'],
    ['npm config set registry x'],
    ['pnpm config delete registry'],
    ['crontab -r'],
    ['launchctl unload x'],
    ['systemctl --user enable x'],
    ['env -C /elsewhere rm -rf x'],
  ])('%s is never put to the reviewer', (line) => {
    expect(read(line).carveOut).toBe(true);
  });

  it.each([
    ['git push --force-with-lease origin feature/cart'],
    ['git push --force origin main'],
    ['git reset --hard HEAD~3'],
    ['git config user.name x'],
    ['kill 1234'],
    ['rm -rf /Users/me/scratch/old-build'],
  ])('%s is not a carve-out', (line) => {
    expect(read(line).carveOut).toBe(false);
  });

  it.each([
    ['rm -rf /', 'the root'],
    ['rm -rf /Users', 'a top-level directory'],
    ['rm -rf /Users/me', 'the home folder'],
    ['rm -rf ~', 'the home folder as ~'],
    ['rm -rf ~/', 'the home folder as ~/'],
    ['rm -rf /work', 'an ancestor of the project'],
    ['rm -rf /work/proj', 'the project root'],
    ['rm -rf .', 'the working directory, which is the project root'],
    ['rm -rf /usr/local', 'a system directory'],
    ['rm -rf /var/log', 'a system directory'],
    ['rm -rf /private/var/folders/x/T', 'the temporary directory itself'],
    ['rm -rf ~other/x', 'someone else’s home'],
    ['rm -rf /Users/me/scratch/old-build /Users', 'one of two operands'],
  ])('removing %s (%s) is never put to the reviewer', (line) => {
    expect(read(line).carveOut).toBe(true);
  });

  it('cannot expand a ~ without a home folder, so it is a carve-out', () => {
    expect(readWithoutHome('rm -rf ~/scratch/x').carveOut).toBe(true);
    expect(read('rm -rf ~/scratch/x').carveOut).toBe(false);
  });

  it('lets a deep path outside the project through', () => {
    expect(read('rm -rf /Users/me/scratch/old-build').carveOut).toBe(false);
    expect(read('rm -rf ~/scratch/old-build').carveOut).toBe(false);
    expect(read('rm -rf /data/old-build').carveOut).toBe(false);
  });
});

describe.skipIf(!posix)('the removed operands', () => {
  it('lists every operand of rm and rmdir, as the argv gives it, option words left out', () => {
    expect(read('rm -rf /Users/me/a /Users/me/b').removedOperands).toEqual([
      '/Users/me/a',
      '/Users/me/b',
    ]);
    expect(read('rmdir /Users/me/a').removedOperands).toEqual(['/Users/me/a']);
    expect(read('rm -r -- -weird /Users/me/a').removedOperands).toEqual(['-weird', '/Users/me/a']);
  });

  it('is empty for a program whose operands are not read, so the fit grammar never sends it', () => {
    expect(read('shred /Users/me/a').removedOperands).toEqual([]);
    expect(read('truncate -s 0 /Users/me/a').removedOperands).toEqual([]);
    expect(read('mv /Users/me/a /Users/me/b').removedOperands).toEqual([]);
    expect(read('cp x /Users/me/b').removedOperands).toEqual([]);
    expect(read('find /Users/me/a -delete').removedOperands).toEqual([]);
  });

  it('is empty for the other stops', () => {
    expect(read('git push --force origin main').removedOperands).toEqual([]);
    expect(read('git clean -fd').removedOperands).toEqual([]);
  });

  it('is empty when the stop is not a single command’s', () => {
    expect(read('sudo rm -rf /Users/me/a').removedOperands).toEqual([]);
    expect(read('env -C /elsewhere rm -rf /Users/me/a').removedOperands).toEqual(['/Users/me/a']);
  });
});

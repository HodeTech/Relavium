import { describe, expect, it } from 'vitest';
import {
  generateOutsideCases,
  ORACLE_AMBIGUITIES,
  oracleExplainStopOutside,
  oracleMatchesStopOutside,
  type OutsideFacts,
} from './command-stop-outside.oracle.test-support.js';

/**
 * The self-test of the independent `stop_outside` oracle. Every expected answer below is derived from the reference text
 * (docs/reference/cli/command-permissions.md, "Outside the project" and the stop table), not from the oracle's code.
 */

const FACTS: OutsideFacts = {
  cwd: '',
  workRoot: '/work/proj',
  authorisedRoots: ['/work/proj'],
  tempDir: '/var/tmp/relavium-x',
};

type Vector = readonly [command: string, matches: boolean];

function check(facts: OutsideFacts, vectors: readonly Vector[]): void {
  for (const [command, expected] of vectors) {
    const argv = command.split(' ');
    expect(oracleMatchesStopOutside(argv, facts), command).toBe(expected);
    expect(oracleExplainStopOutside(argv, facts) !== undefined, `${command} (explain)`).toBe(
      expected,
    );
  }
}

describe('the oracle against the reference pins (unit 9 pins, item 2 and item 8)', () => {
  it('reads the vectors the reference names for the outside row', () => {
    check(FACTS, [
      ['cp /etc/hosts x', false], // only the destination counts
      ['mv dist/a.js .', false], // a destination root is inside
      ['rm /tmp/x', false], // below /tmp
      ['rm -rf .', true], // `.` is the root and it is removed
      ['npm i -g x', true],
      ['killall node', true],
      ['crontab -e', true],
      ['git config --global user.name x', true],
      ['brew install x', true],
      ['cargo install x', true],
      ['pnpm add -g x', true],
    ]);
  });

  it('rm -rf . only stops at the root: below it the `.` is inside', () => {
    expect(oracleMatchesStopOutside(['rm', '-rf', '.'], { ...FACTS, cwd: '/work/proj' })).toBe(
      true,
    );
    expect(oracleMatchesStopOutside(['rm', '-rf', '.'], { ...FACTS, cwd: '/work/proj/src' })).toBe(
      false,
    );
  });

  it('does not match the vectors the reference gives for the other rows', () => {
    check(FACTS, [
      ['git push', false],
      ['git branch -D x', false],
      ['aws s3 ls', false],
      ['aws s3 rm s3://b/k', false],
      ['heroku config:set A=1', false],
      ['heroku logs', false],
      ['git restore --staged x', false],
      ['scp x host:/p', false],
      ['sudo rm -rf /', false],
      ['chmod 777 /etc/x', false],
    ]);
  });
});

describe('the oracle against hand-written vectors', () => {
  it('removed operands: outside, the root itself, its ancestors, siblings by prefix, tilde', () => {
    check(FACTS, [
      ['rm a/b', false],
      ['rm /etc/hosts', true],
      ['rm -rf ..', true],
      ['rm -rf /work', true],
      ['rm -rf /', true],
      ['rm -rf /work/proj', true],
      ['rm -rf /work/proj/', true],
      ['rm -rf /work/proj/src/..', true],
      ['rm /work/proj-other/x', true],
      ['rm /work/projx', true],
      ['rm ~/x', true],
      ['rm ~', true],
      ['rm src/../../x', true],
      ['rm src/../y', false],
      ['rm //work/proj/a', false],
      ['rm -- -rf', false],
      ['rm -f a /etc/x', true],
      ['rm /etc/x -f', true],
      ['rmdir /work/proj/a/b', false],
      ['shred -n 3 ../x', true],
      ['truncate -s 0 a.log', false],
      ['truncate -s 0 /var/log/x', true],
    ]);
  });

  it('the temporary directory is inside, except the directory itself', () => {
    check(FACTS, [
      ['rm /var/tmp/relavium-x/f', false],
      ['rm /var/tmp/relavium-x', true],
      ['rm /var/tmp/relavium-x/', true],
      ['rm /var/tmp/relavium-x-other/f', true],
      ['rm /tmp', true],
      ['rm /tmp/y', false],
      ['rm /tmpx/y', true],
      ['cp a /var/tmp/relavium-x', true],
      ['cp a /var/tmp/relavium-x/f', false],
    ]);
  });

  it('destinations: the last operand or the -t value; a destination root is inside', () => {
    check(FACTS, [
      ['mv a b', false],
      ['mv /etc/x b', true],
      ['mv a /etc', true],
      ['mv a /work/proj', false],
      ['mv . x', true], // the source `.` is the root and goes with the move
      ['mv -t /etc a', true],
      ['mv -t . a', false],
      ['mv --target-directory=/etc a b', true],
      ['cp x /etc/hosts', true],
      ['cp x .', false],
      ['cp /tmp/x .', false],
      ['cp -t /x a', true],
      ['cp -rt/x a', true],
      ['cp -S .bak a b', false],
      ['cp a b -S .bak', false],
      ['cp a /etc -S .bak', true],
      ['ln -s /etc/hosts link', false],
      ['ln -s a /etc/link', true],
      ['install -m 755 a /usr/local/bin/a', true],
      ['install -m 755 a bin/a', false],
      ['rsync -av a ../b', true],
      ['rsync -t a b', false],
    ]);
  });

  it('dd, tee, sed -i', () => {
    check(FACTS, [
      ['dd if=/dev/zero of=/dev/sda', true],
      ['dd if=/etc/x of=out', false],
      ['dd of=~/x', true],
      ['tee /etc/x', true],
      ['tee -a log.txt', false],
      ['tee', false],
      ['sed -i s/a/b/ /etc/x', true],
      ['sed -i /x/d f', false], // the script `/x/d` is not a file operand
      ['sed s/a/b/ /etc/x', false], // not in place
      ['sed -i.bak -e s/a/b/ ../x', true],
      ['sed --in-place=.bak -e s/a/b/ f', false],
      ['sed -ni p /etc/x', true],
    ]);
  });

  it('curl, wget, tar, unzip', () => {
    check(FACTS, [
      ['curl -o /etc/x http://u', true],
      ['curl -o out http://u', false],
      ['curl -O http://u', false],
      ['curl --output=/x http://u', true],
      ['curl -sSLo/x http://u', true],
      ['wget -O /x http://u', true],
      ['wget -P ../x http://u', true],
      ['wget -qO out http://u', false],
      ['wget http://u', false],
      ['tar xzf a.tgz -C /', true],
      ['tar -xzf a.tgz -C out', false],
      ['tar -czf a.tgz -C / x', false],
      ['tar --extract --directory=/etc -f a', true],
      ['tar xCf /etc a.tar', true],
      ['unzip a.zip -d /etc', true],
      ['unzip -d out a.zip', false],
    ]);
  });

  it('find -delete takes its start points as removed operands', () => {
    check(FACTS, [
      ['find . -delete', true],
      ['find src -name x -delete', false],
      ['find /etc -delete', true],
      ['find / -name x -print', false],
      ['find -L src /var/log -delete', true],
    ]);
  });

  it('global package changes and the whole-machine group', () => {
    check(FACTS, [
      ['npm install x', false],
      ['pnpm add --global x', true],
      ['yarn global add x', true],
      ['npm -g ls', false],
      ['bun rm -g x', true],
      ['go install x@latest', true],
      ['go build', false],
      ['uv tool install x', true],
      ['uv pip install x', false],
      ['pkill -f x', true],
      ['kill -9 -1', true],
      ['kill 0', true],
      ['kill 123', false],
      ['kill -s KILL -1', true],
      ['git config --system x y', true],
      ['git config --local x y', false],
      ['npm config set a b', true],
      ['npm config get a', false],
      ['launchctl load x', true],
      ['systemctl enable x', true],
      ['systemctl status x', false],
    ]);
  });

  it('normalises the program name: case-folded basename without .exe, .cmd, .bat', () => {
    check(FACTS, [
      ['/bin/RM.EXE /etc/x', true],
      ['Rm.cmd /etc/x', true],
      ['/usr/bin/rm.bat a', false],
      ['rm.exe.exe /etc/x', false],
      ['frm /etc/x', false],
    ]);
  });

  it('several roots, a pinned directory and no temporary directory', () => {
    const two: OutsideFacts = { ...FACTS, authorisedRoots: ['/work/proj', '/data/extra'] };
    check(two, [
      ['rm /data/extra/x', false],
      ['rm /data/extra', true],
      ['rm /data', true],
      ['cp a /data/extra', false],
      ['cp a /data/extra-other', true],
    ]);
    const pinned: OutsideFacts = { ...FACTS, cwd: '/work/proj/src' };
    check(pinned, [
      ['rm ..', true],
      ['rm ../x', false],
      ['rm ../../x', true],
      ['cp a ..', false],
      ['rm .', false],
    ]);
    const noTemp: OutsideFacts = { ...FACTS, tempDir: undefined };
    check(noTemp, [
      ['rm /var/tmp/relavium-x/f', true],
      ['rm /tmp/x', false],
    ]);
  });

  it('has ambiguities listed, one sentence each', () => {
    expect(ORACLE_AMBIGUITIES.length).toBeGreaterThan(10);
    for (const entry of ORACLE_AMBIGUITIES) expect(entry.length).toBeGreaterThan(30);
  });
});

/** A shape check that does not trust the generator's own note: an element that is the root, climbs, doubles a slash or shares a prefix. */
const NEAR_SHAPE = /(^|\/)\.\.?(\/|$)|-other|proj[a-z]|\/\/|\/$|^$|^\/tmp|relavium-x/;

describe('the generated cases', () => {
  const FACT_SETS: readonly OutsideFacts[] = [
    FACTS,
    { ...FACTS, cwd: '/work/proj/src' },
    { ...FACTS, authorisedRoots: ['/work/proj', '/data/extra'] },
    { ...FACTS, tempDir: undefined },
  ];

  it('are deterministic for one seed and facts, and differ for another seed', () => {
    const first = generateOutsideCases(1, 2000, FACTS);
    const second = generateOutsideCases(1, 2000, FACTS);
    expect(first).toEqual(second);
    expect(first).toHaveLength(2000);
    expect(generateOutsideCases(2, 2000, FACTS)).not.toEqual(first);
  });

  it('produce both matching and non-matching cases, at least 40% near the boundary', () => {
    for (const facts of FACT_SETS) {
      const cases = generateOutsideCases(1, 2000, facts);
      const matching = cases.filter((entry) => oracleMatchesStopOutside(entry.argv, facts)).length;
      const near = cases.filter((entry) => entry.note.startsWith('near-boundary')).length;
      const shaped = cases.filter((entry) =>
        entry.argv.slice(1).some((element) => NEAR_SHAPE.test(element)),
      ).length;
      const labels = new Set(cases.map((entry) => entry.note.slice(entry.note.indexOf(':') + 2)));
      console.log(
        `oracle cases (cwd=${facts.cwd || '-'}, roots=${facts.authorisedRoots.length}, temp=${facts.tempDir === undefined ? 'none' : 'set'}): ` +
          `${matching} match, ${cases.length - matching} do not (${((100 * matching) / cases.length).toFixed(1)}% match), ` +
          `${near} near-boundary by note, ${shaped} by shape, ${labels.size} templates`,
      );
      expect(matching).toBeGreaterThan(cases.length * 0.2);
      expect(cases.length - matching).toBeGreaterThan(cases.length * 0.2);
      expect(near).toBeGreaterThanOrEqual(cases.length * 0.4);
      expect(shaped).toBeGreaterThanOrEqual(cases.length * 0.4);
      expect(labels.size).toBeGreaterThanOrEqual(30);
    }
  });

  it('only ever hold strings, and the explanation agrees with the match', () => {
    const cases = generateOutsideCases(7, 1500, FACTS);
    for (const entry of cases) {
      for (const element of entry.argv) expect(typeof element).toBe('string');
      expect(oracleExplainStopOutside(entry.argv, FACTS) !== undefined, entry.argv.join(' ')).toBe(
        oracleMatchesStopOutside(entry.argv, FACTS),
      );
    }
  });

  it('match only where a program of the row is named, and every negative template stays outside the row', () => {
    const cases = generateOutsideCases(3, 2000, FACTS);
    for (const entry of cases.filter((candidate) => candidate.note.includes('neg-'))) {
      expect(oracleMatchesStopOutside(entry.argv, FACTS), entry.argv.join(' ')).toBe(false);
    }
  });
});

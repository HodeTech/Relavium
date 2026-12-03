import { describe, expect, it } from 'vitest';

import { matchesStopOutside, stopProgramName, type StopFacts } from './command-stops.js';
import {
  generateOutsideCases,
  oracleExplainStopOutside,
  oracleMatchesStopOutside,
} from './command-stop-outside.oracle.test-support.js';

/**
 * A differential test of the `stop_outside` row: an independent second implementation, written from the reference text alone
 * (`command-stop-outside.oracle.test-support.ts`), is run against the production one over a generated set of commands. Every disagreement is a
 * defect of one of the two, or a place where the reference leaves a choice (listed in the oracle's `ORACLE_AMBIGUITIES`).
 */
const posix = process.platform !== 'win32';

const FACTS_SETS: readonly StopFacts[] = [
  {
    cwd: '',
    workRoot: '/work/proj',
    authorisedRoots: ['/work/proj'],
    tempDir: '/var/tmp/relavium-x',
  },
  {
    cwd: '/work/proj/src',
    workRoot: '/work/proj',
    authorisedRoots: ['/work/proj', '/data/extra'],
    tempDir: '/var/tmp/relavium-x',
  },
  { cwd: '', workRoot: '/work/proj', authorisedRoots: ['/work/proj'], tempDir: undefined },
];

/**
 * The three places where the production row is stricter than the oracle on purpose; every other disagreement fails. Each is narrow, and each is stated
 * in the reference's table, so the oracle's literal reading is the one that gives way.
 */
function adjudicated(
  argv: readonly string[],
  production: boolean,
  oracle: boolean,
): string | undefined {
  if (!production || oracle) return undefined;
  const program = stopProgramName(argv[0] ?? '');
  // `find -delete` with no start point deletes from the working directory, as `find . -delete` does: it is not a form the row may skip.
  if (program === 'find' && argv.includes('-delete')) return 'find with an implicit start point';
  // `killall -u me` and `pkill -u me` end every process of a user: the value of an option is an argument that counts.
  if ((program === 'killall' || program === 'pkill') && argv.some((arg) => !arg.startsWith('-')))
    return 'killall and pkill with any argument';
  // `install -d a b` creates every operand, not only the last.
  if (program === 'install' && argv.some((arg) => /^-[A-Za-z]*d/u.test(arg)))
    return 'install -d creates every operand';
  return undefined;
}

describe.skipIf(!posix)('stop_outside: the production row against the independent oracle', () => {
  for (const [index, facts] of FACTS_SETS.entries()) {
    it(`agrees over 2000 generated commands (facts set ${index + 1})`, () => {
      const disagreements: string[] = [];
      for (const { argv, note } of generateOutsideCases(index + 1, 2000, facts)) {
        const production = matchesStopOutside(argv, facts);
        const oracle = oracleMatchesStopOutside(argv, facts);
        if (production !== oracle && adjudicated(argv, production, oracle) === undefined)
          disagreements.push(
            `${production ? 'PROD' : 'ORACLE'} stops: ${JSON.stringify(argv)} [${note}] ${oracleExplainStopOutside(argv, facts) ?? ''}`,
          );
      }
      expect(disagreements).toEqual([]);
    });
  }
});

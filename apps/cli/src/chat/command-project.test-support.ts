import type { CommandProject } from './command-classifier.js';

/** The project the unit tests of the command policy measure "outside" against: one root, no system temporary directory. */
export const TEST_COMMAND_PROJECT: CommandProject = Object.freeze({
  workRoot: '/work',
  authorisedRoots: Object.freeze(['/work']),
  tempDir: undefined,
});

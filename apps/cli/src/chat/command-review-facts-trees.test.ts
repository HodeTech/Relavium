import { describe, expect, it } from 'vitest';

import { commandReviewFacts } from './command-review-facts.js';
import type { StopFacts } from './command-stops.js';

/**
 * A removal the reviewer is never asked about ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 2): the project root or anything above it, the home folder, and the machine's own directories, whatever the person typed. "A system
 * directory" is the directory and everything under it, not only the names a list happens to hold. POSIX paths.
 */
const posix = process.platform !== 'win32';

const FACTS: StopFacts = {
  cwd: '/work/proj',
  workRoot: '/work/proj',
  authorisedRoots: ['/work/proj'],
  tempDir: '/private/var/folders/x/T',
};
const HOME = '/Users/me';
const carveOut = (line: string): boolean =>
  commandReviewFacts(line.split(' '), FACTS, HOME).carveOut;

describe.skipIf(!posix)('a removal inside the machine’s own trees', () => {
  it.each([
    'rm -rf /usr/local/bin',
    'rm -rf /usr/local/lib/node_modules/x',
    'rm -rf /etc/ssh',
    'rm -rf /etc/nginx/conf.d',
    'rm -rf /var/lib/docker/overlay2',
    'rm -rf /var/log/nginx',
    'rm -rf /System/Library/Caches',
    'rm -rf /Library/Preferences/x',
    'rm -rf /opt/../etc/passwd.d',
  ])('%s is never put to the reviewer', (line) => {
    expect(carveOut(line)).toBe(true);
  });

  it.each(['rm -rf /', 'rm -rf /etc', 'rm -rf /usr', 'rm -rf /var', 'rm -rf /Users'])(
    'the top level itself, %s, is not either',
    (line) => {
      expect(carveOut(line)).toBe(true);
    },
  );
});

describe.skipIf(!posix)('a removal that is the person’s own to make', () => {
  it.each([
    'rm -rf /Users/me/scratch/old-build',
    'rm -rf /var/data/export',
    'rm -rf /opt/acme/old',
    'rm -rf /private/var/folders/x/T/old-run',
    'rm -rf /srv/site/old',
  ])('%s may be put to the reviewer, when the person named it', (line) => {
    expect(carveOut(line)).toBe(false);
  });
});

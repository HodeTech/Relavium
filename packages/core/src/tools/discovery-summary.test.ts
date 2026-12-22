import { expect, it } from 'vitest';

import { discoverySummary, GLOB_EXAMPLE, LIST_GLOB_EXAMPLE } from './discovery-summary.js';

it('shows only measured counts and relative glob scope for a partial directory page', () => {
  expect(
    discoverySummary(
      'list_directory',
      { glob: '**/private.md', recursive: true },
      { entries: ['private.md'], truncated: true, entryLimit: 1 },
      true,
    ),
  ).toBe(
    'Recursive listing. Partial listing. Entry limit 1. Entries returned 1. Model-facing result shortened. Glob matches relative paths. ' +
      LIST_GLOB_EXAMPLE,
  );
});

it('omits malformed counts, filters and untrusted values from discovery feedback', () => {
  expect(discoverySummary('list_directory', { recursive: 'private' }, { entries: [] }, false)).toBe(
    'Counts unavailable. ' + LIST_GLOB_EXAMPLE,
  );
  expect(discoverySummary('find_files', {}, { stats: { filesScanned: -1 } }, false)).toBe(
    'Counts unavailable. ' + GLOB_EXAMPLE,
  );
  expect(discoverySummary('read_file', {}, {}, false)).toBeUndefined();
});

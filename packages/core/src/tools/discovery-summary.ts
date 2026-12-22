import { z } from 'zod';

export const GLOB_EXAMPLE =
  'SKILL.md matches only in the selected directory. **/SKILL.md also matches in subdirectories.';
export const LIST_GLOB_EXAMPLE =
  'SKILL.md matches only in the selected directory. To include subdirectories, set recursive to true and use **/SKILL.md.';

const count = z.number().int().nonnegative();
const filter = z.object({ glob: z.string().optional(), recursive: z.boolean().optional() });
const listing = z.object({
  entries: z.custom<readonly unknown[]>(Array.isArray),
  truncated: z.boolean().optional(),
  incomplete: z.boolean().optional(),
  entryLimit: count.optional(),
});
const scan = z.object({
  stats: z.object({
    filesScanned: count,
    bytesScanned: count,
    filesReturned: count.optional(),
    matchingFiles: count.optional(),
    matchingLines: count.optional(),
    textFilesSearched: count.optional(),
    incomplete: z.boolean(),
    limit: z
      .enum(['entries', 'directories', 'depth', 'files', 'bytes', 'matches', 'ignore', 'work'])
      .optional(),
    skippedBinary: count,
    skippedOversize: count,
    skippedHardLink: count.optional(),
    skippedSymlink: count.optional(),
    skippedVanished: count.optional(),
    unreadable: count,
  }),
});

function scanCounts(stats: z.infer<typeof scan>['stats'], find: boolean): string[] {
  const parts = [stats.incomplete ? 'Partial scan' : 'Scan finished within scope'];
  if (stats.limit) parts.push('Stopped on ' + stats.limit);
  parts.push('Candidates ' + stats.filesScanned);
  if (find) {
    if (stats.filesReturned !== undefined) parts.push('Files returned ' + stats.filesReturned);
  } else {
    if (stats.textFilesSearched !== undefined)
      parts.push('Text files fully searched ' + stats.textFilesSearched);
    if (stats.matchingLines !== undefined)
      parts.push('Matching lines returned ' + stats.matchingLines);
    if (stats.matchingFiles !== undefined)
      parts.push('Distinct files in those lines ' + stats.matchingFiles);
    parts.push('Bytes read ' + stats.bytesScanned);
  }
  const appendSkippedCounts = () => {
    if (stats.skippedBinary) parts.push('Binary or invalid UTF-8 ' + stats.skippedBinary);
    if (stats.skippedOversize) parts.push('Oversize ' + stats.skippedOversize);
    if (stats.skippedHardLink) parts.push('Hard links skipped ' + stats.skippedHardLink);
    if (stats.skippedSymlink) parts.push('Symlinks skipped ' + stats.skippedSymlink);
    if (stats.skippedVanished) parts.push('Vanished ' + stats.skippedVanished);
    if (stats.unreadable) parts.push('Unreadable ' + stats.unreadable);
  };
  appendSkippedCounts();
  return parts;
}

/** Live details only. Use closed labels and measured counts from the host result before mapping or clipping. */
export function discoverySummary(
  id: string,
  args: unknown,
  result: unknown,
  clipped: boolean,
): string | undefined {
  const list = id === 'list_directory';
  if (!list && id !== 'find_files' && id !== 'search_files') return undefined;
  const example = list ? LIST_GLOB_EXAMPLE : GLOB_EXAMPLE;
  try {
    const { glob, recursive } = filter.parse(args);
    const parts: string[] = [];
    if (list) {
      const appendListing = () => {
        const page = listing.parse(result);
        parts.push(recursive ? 'Recursive listing' : 'One level only');
        if (page.truncated || page.incomplete) parts.push('Partial listing');
        if (page.entryLimit !== undefined) parts.push('Entry limit ' + page.entryLimit);
        parts.push('Entries returned ' + page.entries.length);
      };
      appendListing();
    } else {
      parts.push(...scanCounts(scan.parse(result).stats, id === 'find_files'));
    }
    if (clipped) parts.push('Model-facing result shortened');
    if (glob === undefined) parts.push('No glob filter');
    else if (glob !== '**' && !glob.includes('/')) parts.push('Glob matches only this level');
    else parts.push('Glob matches relative paths');
    return parts.join('. ') + '. ' + example;
  } catch {
    // A display failure cannot change the result of an operation that has already run.
    return 'Counts unavailable. ' + example;
  }
}

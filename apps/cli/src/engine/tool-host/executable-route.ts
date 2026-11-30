import { lstat, readlink, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, relative, win32 } from 'node:path';

import { isWithinFsRoot } from './fs-policy.js';

const MAX_ROUTE_COMPONENTS = 256;
const MAX_SYMBOLIC_LINKS = 40;
const SEPARATORS = process.platform === 'win32' ? /[\\/]+/u : '/';

/** Return a Windows spelling the native launcher will look up exactly before any suffix search. */
export function windowsExecutablePath(cwd: string, selected: string): string | undefined {
  if (/^[a-z]:(?![\\/])/iu.test(selected)) return undefined;
  const absolute = win32.resolve(cwd, selected);
  const filename = win32.basename(absolute);
  if (
    !filename.includes('.') ||
    /[. ]$/u.test(filename) ||
    absolute.slice(win32.parse(absolute).root.length).includes(':')
  )
    return undefined;
  return absolute;
}

/** Check the route as well as the endpoint. An external alias can pass through a writable project. */
export async function trustedExecutableRoute(
  input: string,
  excludedRoots: readonly string[],
): Promise<string | undefined> {
  if (!isAbsolute(input)) return undefined;
  let cursor = parse(input).root;
  let pending = input.slice(cursor.length).split(SEPARATORS);
  let links = 0;
  const localRoot = (root: string): boolean =>
    process.platform !== 'win32' || /^[a-z]:[\\/]$/iu.test(root);
  const excluded = (path: string): boolean =>
    excludedRoots.some((root) => isWithinFsRoot(root, path));

  try {
    if (!localRoot(cursor) || excluded(cursor)) return undefined;
    // A case or short-name alias can enter an excluded directory and leave via a
    // later link, so the final real path alone cannot identify that traversal.
    const rootIdentities = await Promise.all(
      [...new Set(excludedRoots)].map((root) => stat(root, { bigint: true })),
    );
    for (let steps = 0; pending.length !== 0; steps++) {
      const component = pending.shift();
      if (steps >= MAX_ROUTE_COMPONENTS || component === undefined) return undefined;
      if (component === '' || component === '.') continue;
      if (component === '..') {
        cursor = dirname(cursor);
        if (excluded(cursor)) return undefined;
        continue;
      }
      if (process.platform === 'win32' && component.includes(':')) return undefined;
      const next = join(cursor, component);
      if (excluded(next)) return undefined;
      const entry = await lstat(next, { bigint: true });
      if (!entry.isSymbolicLink()) {
        if (
          entry.isDirectory() &&
          rootIdentities.some((root) => root.dev === entry.dev && root.ino === entry.ino)
        )
          return undefined;
        cursor = next;
        continue;
      }
      if (++links > MAX_SYMBOLIC_LINKS) return undefined;
      const target = await readlink(next);
      const root = parse(target).root;
      if (root !== '') {
        if (!isAbsolute(target) || !localRoot(root) || excluded(root)) return undefined;
        cursor = root;
      }
      pending = [...target.slice(root.length).split(SEPARATORS), ...pending];
    }
    const physical = await realpath(input);
    return relative(cursor, physical) === '' && !excluded(physical) ? physical : undefined;
  } catch {
    return undefined;
  }
}

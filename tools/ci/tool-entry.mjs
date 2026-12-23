import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * The git executable: the first one on the PATH that is NOT inside `repository`. pnpm puts every `node_modules/.bin` of the
 * workspace at the front of the PATH of the scripts it runs, so a bare `git` could be a binary a dependency installed there; a
 * relative or empty entry (the current directory) is refused for the same reason, and a link that leads into the repository
 * counts as being in it. The program is returned as the PATH entry spells it: only the test for "inside" follows links.
 */
export function resolveGit(env = process.env, repository = root) {
  const inside = realpathSync(repository);
  for (const entry of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!isAbsolute(entry)) continue;
    const candidate = join(entry, process.platform === 'win32' ? 'git.exe' : 'git');
    try {
      const real = realpathSync(candidate);
      if (real === inside || real.startsWith(`${inside}${sep}`)) continue;
      if (!statSync(real).isFile()) continue;
      accessSync(real, constants.X_OK);
    } catch {
      continue;
    }
    return candidate;
  }
  throw new Error(
    'git was not found on the PATH outside the repository, so the tree cannot be fingerprinted (the gate refuses a git installed under node_modules/.bin or the current directory).',
  );
}

/**
 * Whether this file is the program being run. The module URL is the real path, so the path the process was given is resolved
 * first: compared as given, a repository reached through a symbolic link (macOS's /var → /private/var) would never match, and a
 * gate that silently does nothing would report success.
 */
export function isMainModule(url) {
  if (process.argv[1] === undefined) return false;
  if (pathToFileURL(process.argv[1]).href === url) return true;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === url;
  } catch {
    return false;
  }
}

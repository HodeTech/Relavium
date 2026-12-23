import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Also exclude a separate checkout being packaged. A missing checkout can
// occur in dry runs. Git still needs an absolute, external installation.
function checkoutRoot(path) {
  try {
    return realpathSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return resolve(path);
    throw error;
  }
}

function contains(directory, path) {
  const rest = relative(directory, path);
  return !isAbsolute(rest) && rest !== '..' && !rest.startsWith('..' + sep);
}

// Ignore relative PATH entries and both lexical and physical checkout paths.
// Return a canonical path so a later change to PATH cannot select a new tool.
function resolveProgram(program, env, repository) {
  const excluded = new Set([realpathSync(root), resolve(repository), checkoutRoot(repository)]);
  const filename = process.platform === 'win32' ? program + '.exe' : program;
  for (const entry of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!isAbsolute(entry)) continue;
    const candidate = join(entry, filename);
    try {
      const real = realpathSync(candidate);
      const directory = realpathSync(entry);
      if (
        [...excluded].some(
          (dir) => contains(dir, candidate) || contains(dir, directory) || contains(dir, real),
        )
      )
        continue;
      if (!statSync(real).isFile()) continue;
      accessSync(real, constants.X_OK);
      return real;
    } catch {
      continue;
    }
  }
  throw new Error(program + ' was not found on the PATH outside the repository.');
}

export function resolveGit(env = process.env, repository = root) {
  return resolveProgram('git', env, repository);
}

export function resolveDocker(env = process.env, repository = root) {
  return resolveProgram('docker', env, repository);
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

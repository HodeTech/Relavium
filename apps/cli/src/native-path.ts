import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { titleEntry } from './process/title-entry.js';
import { stableVersionPattern } from './updates/version-pattern.js';

/** Recognize only the paired private Node and compiled CLI under this account.
 * The launcher owns selection and integrity checks (ADR-0275). */
export function nativePath(
  entry = titleEntry(),
  executable = process.execPath,
  windows = process.platform === 'win32',
  home?: string,
): string | undefined {
  const runtime = windows ? 'Relavium.exe' : 'Relavium';
  if (!entry || basename(executable) !== runtime) return undefined;
  const folder = dirname(dirname(executable));
  const version = basename(folder);
  if (
    !stableVersionPattern.test(version) ||
    executable !== join(folder, 'runtime', runtime) ||
    entry !== join(folder, 'node_modules', 'relavium', 'dist', 'index.js')
  )
    return undefined;
  try {
    const base = home ?? (windows ? process.env['LOCALAPPDATA'] : homedir());
    if (!base || !isAbsolute(base)) return undefined;
    const root = join(realpathSync(base), windows ? 'Relavium' : '.local/share/relavium-native');
    return folder === join(root, 'versions', version) &&
      realpathSync(executable) === executable &&
      realpathSync(entry) === entry
      ? folder
      : undefined;
  } catch {
    return undefined;
  }
}

import { lstat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

/** Find the nearest physical worktree marker without consulting PATH or Git configuration. */
export async function containingCheckout(workspace: string): Promise<string | undefined> {
  for (let current = workspace; ; current = dirname(current)) {
    try {
      const marker = await lstat(resolve(current, '.git'));
      if (marker.isFile() || marker.isDirectory()) return current;
      throw new Error('Git checkout is unavailable');
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw new Error('Git checkout is unavailable');
    }
    if (dirname(current) === current) return undefined;
  }
}

import { lstatSync } from 'node:fs';
import { join } from 'node:path';

// The ordinary build also reads staging and cleans its output. Validate
// before either command runs and again for direct tsup use.
export function trialBuildRefusal(cli = process.cwd()) {
  if (process.env.RELAVIUM_CLI_CANDIDATE_STAGING !== undefined)
    return 'The MVP-7 local trial cannot be used for package staging.';
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    return 'The MVP-7 local trial requires macOS arm64.';
  for (const dir of ['dist', 'mvp7.local']) {
    const existing = lstatSync(join(cli, dir), { throwIfNoEntry: false });
    if (existing && !existing.isDirectory())
      return 'The MVP-7 build requires separate directories without links for dist and mvp7.local.';
  }
  return undefined;
}

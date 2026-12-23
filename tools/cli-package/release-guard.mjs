// Start closed even when module loading, argument handling or output fails.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';

process.exitCode = 1;
let code = 'GUARD_FAILURE';
try {
  const { ReleaseGuardError, requireReleaseCandidate } = await import('./release-guard-core.mjs');
  try {
    if (process.argv.length !== 3 || !process.argv[2]) throw new ReleaseGuardError('USAGE');
    const result = await requireReleaseCandidate(resolve(process.argv[2]));
    if (result?.qualified !== true) throw new ReleaseGuardError('NETWORK_PROFILES_UNQUALIFIED');
    if (typeof result.tarball !== 'string' || !/^relavium-0\.\d+\.\d+\.tgz$/u.test(result.tarball))
      throw new ReleaseGuardError('ARTIFACT_MISMATCH');
    if (resolve(process.argv[2]) !== resolve('./artifact')) throw new ReleaseGuardError('USAGE');
    appendFileSync(process.env.GITHUB_OUTPUT, `tarball=./artifact/${result.tarball}\n`);
    process.exitCode = 0;
  } catch (error) {
    if (error instanceof ReleaseGuardError && /^[A-Z_]+$/u.test(error.code)) code = error.code;
  }
} catch {
  // Do not log paths, environment values, remote payloads or arbitrary module errors.
}
if (process.exitCode !== 0) console.error(`::error::CLI publication refused: ${code}`);

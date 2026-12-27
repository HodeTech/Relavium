/** Fixed native boot edge. Embedders without this compiled entry never fork. */
let entry: string | undefined;
let sessionFd: string | undefined;
export function registerTitleEntry(path: string) {
  if (entry !== undefined) return;
  entry = path;
  if (process.execPath.endsWith('/runtime/Relavium')) {
    sessionFd = process.env['RELAVIUM_NATIVE_SESSION_FD'];
    delete process.env['RELAVIUM_NATIVE_SESSION_FD'];
  }
}
export function sessionDescriptorHint() {
  return sessionFd;
}
export function titleEntry() {
  return entry;
}
export const DIAGNOSTIC_CHILD = '--internal-diagnostic-writer-v1';
export const TITLE_CHILD = '--internal-title-accountant-v1';

/** ADR-0250. The adapter has other build targets. Production enrollment
 * and the compiled internal worker require separate, reviewed evidence
 * for the exact target. The adapter must also accept the actual volume. */
export function qualifiedDiagnosticProfile(platform: NodeJS.Platform, arch: string) {
  return platform === 'darwin' && arch === 'arm64';
}

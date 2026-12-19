/** Fixed native boot edge. Embedders without this compiled entry never fork. */
let entry: string | undefined;
export function registerTitleEntry(path: string) {
  entry ??= path;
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

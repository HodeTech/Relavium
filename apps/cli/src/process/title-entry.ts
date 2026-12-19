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

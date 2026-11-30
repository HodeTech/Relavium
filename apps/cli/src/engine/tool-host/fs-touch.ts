const proofs = new WeakMap<object, readonly string[]>();
const empty: readonly string[] = Object.freeze([]);

/** Only a completed native file operation can supply a canonical-path witness. */
export function recordNativeFileTouch(result: object, canonicalPath: string): void {
  proofs.set(result, Object.freeze([canonicalPath]));
}

/** Never infer a touch from tool arguments, a replay envelope, or a model-visible result field. */
export function nativeFileTouches(result: unknown): readonly string[] {
  return typeof result === 'object' && result !== null ? (proofs.get(result) ?? empty) : empty;
}

import type { UndoCoverage } from '@relavium/core';
import type { UndoIdentity } from '../../undo/index-codec.js';

const proofs = new WeakMap<object, readonly string[]>();
const empty: readonly string[] = Object.freeze([]);
const undoOutcomes = new WeakMap<object, UndoCoverage>();
const directoryCreations = new WeakMap<object, UndoIdentity>();

/** Only a completed native file operation can supply a canonical-path witness. */
export function recordNativeFileTouch(result: object, canonicalPath: string): void {
  proofs.set(result, Object.freeze([canonicalPath]));
}

/** Never infer a touch from tool arguments, a replay envelope, or a model-visible result field. */
export function nativeFileTouches(result: unknown): readonly string[] {
  return typeof result === 'object' && result !== null ? (proofs.get(result) ?? empty) : empty;
}

export function recordUndoOutcome(result: object, coverage: UndoCoverage): void {
  undoOutcomes.set(result, coverage);
}

export function toolUndoOutcome(result: unknown): UndoCoverage | undefined {
  return typeof result === 'object' && result !== null ? undoOutcomes.get(result) : undefined;
}

/** The native mkdir receipt binds later host-only publication to the directory it actually created. */
export function recordNativeDirectoryCreation(result: object, identity: UndoIdentity): void {
  directoryCreations.set(result, Object.freeze({ ...identity }));
}

export function nativeDirectoryCreation(result: object): UndoIdentity | undefined {
  return directoryCreations.get(result);
}

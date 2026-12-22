import type { NodeCheck } from './state.js';

interface CheckResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly retired: boolean;
}

/** Only report a known codesign refusal. Tool errors, timeouts and ambiguous failures stay unknown. */
export function nodeSignatureFailure(
  result: CheckResult,
  image: string,
): Exclude<NodeCheck, { kind: 'verified' }> | undefined {
  if (result.retired && result.stdout === '') {
    if (result.code === 0 && result.stderr === '') return undefined;
    if (
      (result.code === 3 &&
        result.stderr ===
          'test-requirement: code failed to satisfy specified code requirement(s)\n') ||
      (result.code === 1 && result.stderr === `${image}: code object is not signed at all\n`)
    )
      return { kind: 'signature' };
  }
  return { kind: 'unknown' };
}

/** The fixed diagnostic writes this marker before loading the native adapter. */
export function mismatchedNodeVersion(
  result: CheckResult,
  versions: readonly string[],
): string | undefined {
  if (result.code !== 42 || !result.retired || result.stderr !== '') return undefined;
  const version = /^unsupported:(\d{1,5}\.\d{1,5}\.\d{1,5})$/u.exec(result.stdout)?.[1];
  return version !== undefined && !versions.includes(version) ? version : undefined;
}

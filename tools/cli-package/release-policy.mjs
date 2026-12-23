// ADR-0121 admits only stable pre-1.0 tags. Keep this rule independent of package input.
export function isReleaseRef(ref) {
  return (
    typeof ref === 'string' &&
    /^refs\/tags\/v0\.(?:0|[1-9]\d{0,14})\.(?:0|[1-9]\d{0,14})$/u.test(ref)
  );
}

export const repository = 'HodeTech/Relavium';
export const repositoryId = 1258511665;

export class ReleaseGuardError extends Error {
  /** @param {string} code */
  constructor(code) {
    super(`CLI publication refused: ${code}`);
    this.name = 'ReleaseGuardError';
    this.code = code;
  }
}

export function requireProof(condition, code) {
  if (!condition) throw new ReleaseGuardError(code);
}

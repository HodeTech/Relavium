import { byCodeUnit } from '@relavium/shared';
import { randomBytes } from 'node:crypto';
import type { SessionEvidenceScope } from '@relavium/shared';

export interface Contribution {
  readonly id: string;
  readonly revision: number;
  readonly source:
    | 'worker-result'
    | 'worker-question'
    | 'worker-tool'
    | 'workflow-report'
    | 'model-discovery'
    | 'network';
}
export type EvidencePurpose = 'turn' | 'summary' | 'continue' | 'handoff' | 'delegate';
export type EvidencePolicy = (
  entry: Contribution,
  purpose: EvidencePurpose,
  target?: string,
  check?: object,
) => boolean;
const token = () => randomBytes(16).toString('hex');

/** Opaque labels survive in history. The rules and all connections stay
 * here. Derivatives inherit every restriction, including on compaction.
 * Unknown or expired labels carry no authority in another session. */
export class EvidenceGrants {
  readonly base: SessionEvidenceScope = Object.freeze({
    audience: token(),
    reuse: 'live-parent',
    retention: 'local',
    export: 'omit',
  });
  readonly #entries = new Map<string, readonly Contribution[]>([[this.base.audience, []]]);
  readonly #active = new Map<string, (check: object) => boolean>();
  workflow(id: string, current: (check: object) => boolean) {
    this.#active.set(id, current);
    return () => {
      this.#active.delete(id);
    };
  }
  mayPlan(scope: SessionEvidenceScope | undefined, id: string) {
    if (!scope) return true;
    const entries = this.#entries.get(scope.audience);
    return (
      !!entries &&
      entries.every(
        (entry) =>
          entry.source === 'model-discovery' ||
          (entry.source === 'workflow-report' && entry.id === id && this.#active.has(id)),
      )
    );
  }
  readonly #keys = new Map<string, string>();
  #policy: EvidencePolicy | undefined;

  bind(policy: EvidencePolicy) {
    this.#policy = policy;
  }
  known(scope: SessionEvidenceScope) {
    return this.#entries.has(scope.audience);
  }
  restricted(scope: SessionEvidenceScope) {
    return this.#entries.get(scope.audience)?.some((entry) => entry.source !== 'network') ?? true;
  }
  disclosures(scope: SessionEvidenceScope | undefined) {
    if (!scope) return [];
    return (
      this.#entries
        .get(scope.audience)
        ?.filter((entry) => entry.source === 'model-discovery')
        .map((entry) => entry.id) ?? []
    );
  }
  has(scope: SessionEvidenceScope, source: Contribution['source']) {
    return this.#entries.get(scope.audience)?.some((entry) => entry.source === source) === true;
  }
  allows(
    scope: SessionEvidenceScope,
    purpose: EvidencePurpose,
    target?: string,
    check: object = {},
  ) {
    const parts = this.#entries.get(scope.audience);
    if (!parts) return false;
    if ((purpose === 'continue' || purpose === 'handoff') && !parts.length) return false;
    return parts.every((entry) => {
      if (entry.source === 'workflow-report')
        return (
          (purpose === 'turn' || purpose === 'summary') &&
          this.#active.get(entry.id)?.(check) === true
        );
      if (entry.source === 'network') return purpose === 'turn' || purpose === 'summary';
      if (this.#policy) return this.#policy(entry, purpose, target, check);
      if (purpose === 'turn' || purpose === 'summary') return true;
      return purpose === 'continue' && entry.id === target && entry.source !== 'worker-question';
    });
  }
  issue(entries: readonly Contribution[]): SessionEvidenceScope {
    const unique = new Map(
      entries.map((entry) => [JSON.stringify([entry.id, entry.revision, entry.source]), entry]),
    );
    if (!unique.size) return this.base;
    const keys = [...unique.keys()].sort(byCodeUnit);
    const key = JSON.stringify(keys);
    const old = this.#keys.get(key);
    if (old) return { ...this.base, audience: old };
    // A pathological long session cannot turn the intersection table into
    // an unbounded transcript. Refuse instead of losing a constraint.
    if (keys.length > 256 || this.#keys.size >= 4096)
      throw new Error('Evidence limit reached. Start a fresh chat.');
    const audience = token();
    this.#entries.set(
      audience,
      [...unique.values()].map((entry) => Object.freeze({ ...entry })),
    );
    this.#keys.set(key, audience);
    return { ...this.base, audience };
  }
  intersect(left: SessionEvidenceScope, right: SessionEvidenceScope) {
    const a = this.#entries.get(left.audience);
    const b = this.#entries.get(right.audience);
    if (!a || !b) return;
    const result = this.issue([...a, ...b]);
    return left.export === 'refuse' || right.export === 'refuse'
      ? { ...result, export: 'refuse' as const }
      : result;
  }
}

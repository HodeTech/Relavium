/** ADR-0282. This first private profile retains structured observations only.
 * A validated historical observation is still not a current source or a grant. */
import { REVIEW_LIMITS as cap } from '@relavium/shared';
import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const positive = (max: number) => z.number().int().positive().max(max);
const position = positive(cap.positions);
const revision = positive(cap.attempts);
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const observation = z
  .object({
    id,
    member: id,
    version: id,
    source: digest,
    unit: z.string().regex(/^[a-z]{1,16}$/u),
    value: z.number().int().safe(),
  })
  .strict();
const dependency = z.object({ position, revision }).strict();

// A single verified read followed by one independently authorized read.
// Neither the portion of the task still to do nor its inputs are inferred
// from a provider response. These hashes bind operator-supplied originals.
const boundary = z
  .object({
    profile: z.literal('two-read'),
    definition: digest,
    objective: digest,
    pendingInput: digest,
    costLimit: positive(Number.MAX_SAFE_INTEGER),
    tokenLimit: positive(Number.MAX_SAFE_INTEGER),
    deadline: positive(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export const ChildArtifactSchema = z
  .object({
    format: z.literal(1),
    purpose: z.literal('local-inspection'),
    position,
    revision,
    generation: positive(cap.generations),
    attempt: revision,
    assignment: revision,
    author: digest,
    recipient: digest,
    outcome: z.enum(['supported', 'disputed', 'partial', 'missing', 'uncertain']),
    observations: z.array(observation).max(cap.membersPerPosition),
    depends: z.array(dependency).max(cap.predecessors),
    boundary: boundary.optional(),
  })
  .strict()
  .refine(
    (item) =>
      (item.outcome !== 'supported' || item.observations.length > 0) &&
      (!item.boundary ||
        (item.outcome === 'partial' &&
          item.position === 1 &&
          item.attempt === 1 &&
          item.assignment === 1 &&
          item.revision === 1 &&
          item.generation === 1 &&
          item.depends.length === 0 &&
          item.observations.length === 1)) &&
      new Set(item.observations.map((o) => o.id)).size === item.observations.length &&
      new Set(item.depends.map((d) => d.position)).size === item.depends.length &&
      !item.depends.some((d) => d.position === item.position),
  );
export type ChildArtifact = z.infer<typeof ChildArtifactSchema>;

export type ArtifactEntry =
  | { readonly position: number; readonly state: 'lost' }
  | {
      readonly position: number;
      readonly state: 'pending' | 'withdrawn' | 'unstarted';
      readonly revision: number;
    }
  | {
      readonly position: number;
      readonly state: 'captured';
      readonly record: ChildArtifact;
      readonly childRunId: string;
    };
export interface ArtifactIndex {
  readonly expiresAt: number;
  readonly items: readonly ArtifactEntry[];
  /** Checks for withdrawal, replacement or a change of authorized session after projection. */
  readonly current: () => boolean;
}

/** Injected for one operation. An attempt cannot be reopened by reading its ID. */
export interface ArtifactReader {
  readonly parentSessionId: string;
  readonly operation: string;
  readonly list: () => ArtifactIndex;
  readonly withdraw: (position: number, revision: number) => void;
  readonly cleanup: () => void;
}
export interface ArtifactStore<Owner> extends ArtifactReader {
  readonly begin: (position: number, previous: number, owner: Owner) => number;
  readonly write: (record: ChildArtifact, owner: Owner) => 'captured' | 'duplicate';
}

export interface ArtifactAccess {
  readonly parentSessionId: string;
  readonly operation: string;
  readonly now: () => number;
  readonly current: () => boolean;
  /** The host checks current local access against the original complete disclosure. */
  readonly mayInspect: (record: Readonly<ChildArtifact>, childRunId: string) => boolean;
}

export type ArtifactView =
  | ArtifactEntry
  | { readonly position: number; readonly state: 'withheld' };

/** Derivatives inherit all source restrictions. Never expose an eligible-looking
 * descendant through a failed, cyclic, superseded or absent predecessor. */
export function inspectArtifacts(reader: ArtifactReader, access: ArtifactAccess) {
  const live = () =>
    access.parentSessionId === reader.parentSessionId &&
    access.operation === reader.operation &&
    access.current();
  try {
    if (!live()) return;
    const { expiresAt, items, current } = reader.list();
    const timely = () => {
      const time = access.now();
      return (
        Number.isSafeInteger(time) &&
        time >= 0 &&
        Number.isSafeInteger(expiresAt) &&
        time < expiresAt
      );
    };
    if (!timely() || !items.length || items.length > cap.positions) return;
    const checked: ArtifactView[] = [];
    let count = 0,
      edges = 0;
    for (const item of items) {
      if (item.position !== checked.length + 1) return;
      if (item.state !== 'captured') {
        checked.push(item);
        continue;
      }
      const parsed = ChildArtifactSchema.safeParse(item.record);
      if (!parsed.success || parsed.data.position !== item.position) {
        checked.push({ state: 'lost', position: item.position });
        continue;
      }
      const record = parsed.data;
      count += record.observations.length;
      edges += record.depends.length;
      if (count > cap.observations || edges > cap.edges) return;
      for (const source of record.observations) Object.freeze(source);
      for (const d of record.depends) Object.freeze(d);
      if (record.boundary) Object.freeze(record.boundary);
      Object.freeze(record.observations);
      Object.freeze(record.depends);
      Object.freeze(record);
      checked.push(
        access.mayInspect(record, item.childRunId)
          ? { position: item.position, state: 'captured', childRunId: item.childRunId, record }
          : { position: item.position, state: 'withheld' },
      );
    }
    const depth = new Map<number, number>();
    const authorizedDepth = (n: number): number => {
      const cached = depth.get(n);
      if (cached !== undefined) return cached;
      const target = checked[n - 1];
      if (target?.state !== 'captured') return 0;
      depth.set(n, 0);
      let height = 1;
      for (const prior of target.record.depends) {
        const entry = checked[prior.position - 1];
        if (entry?.state !== 'captured' || entry.record.revision !== prior.revision) return 0;
        const before = authorizedDepth(prior.position);
        if (!before || before >= cap.depth) return 0;
        height = Math.max(height, 1 + before);
      }
      depth.set(n, height);
      return height;
    };
    const visible = checked.map(
      (item): ArtifactView =>
        item.state === 'captured' && !authorizedDepth(item.position)
          ? { position: item.position, state: 'withheld' }
          : item,
    );
    if (!live() || !current() || !timely()) return;
    return { expiresAt, items: visible };
  } catch {
    return;
  }
}

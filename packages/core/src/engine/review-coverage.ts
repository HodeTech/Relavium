import { ReviewAdmissionError } from './review-error.js';
import { REVIEW_LIMITS as cap } from '@relavium/shared';
import { z } from 'zod';
import { serialisedByteLength } from './size-bounds.js';

const name = z
  .string()
  .max(96)
  .regex(/^[a-z0-9][a-z0-9_-]*$/u);
export const readingSchema = z
  .object({ member: name, version: name, unit: name, value: z.number().int().safe() })
  .strict();
const referenceSchema = readingSchema.extend({ baseline: z.number().int().safe() });
type Reading = z.infer<typeof readingSchema>;
type Reference = z.infer<typeof referenceSchema>;

/** The host has already bound the position and occurrence. A repeated
 * identical observation covers one key. It never fills another gap. */
export function compareObservations(expected: readonly Reference[], actual: readonly Reading[]) {
  const references = new Map(expected.map((item) => [item.member, item]));
  const verified = new Map<string, Reading>();
  const conflicts = new Set<string>();
  const foreign = new Set<string>();
  let repeated = false;
  for (const item of actual) {
    const original = references.get(item.member);
    if (!original) {
      foreign.add(item.member);
      continue;
    }
    if (verified.has(item.member) || conflicts.has(item.member)) repeated = true;
    if (
      item.version !== original.version ||
      item.unit !== original.unit ||
      item.value !== original.value
    ) {
      conflicts.add(item.member);
      verified.delete(item.member);
    } else if (!conflicts.has(item.member)) verified.set(item.member, item);
  }
  const missing: string[] = [];
  const differences: string[] = [];
  for (const ref of expected) {
    if (!verified.has(ref.member)) missing.push(ref.member);
    else if (ref.baseline !== ref.value) differences.push(ref.member);
  }
  return {
    verified,
    missing,
    differences,
    repeated,
    foreign: [...foreign],
    conflicts: [...conflicts],
  };
}

interface Source {
  readonly id: string;
  readonly read: () => Reading | undefined;
}
interface ConflictCriterion {
  readonly first: Source;
  readonly second: Source;
  readonly decisive: Source;
}
type Conflict = ReturnType<typeof pinConflict>;
function pinConflict(criterion: ConflictCriterion, references: readonly Reference[]) {
  const { first, second, decisive } = criterion;
  const ids = [first.id, second.id, decisive.id];
  const original = readingSchema.parse(first.read());
  const other = readingSchema.parse(second.read());
  const reference = references.find((item) => item.member === original.member);
  if (
    !reference ||
    new Set(ids).size !== 3 ||
    ids.some((id) => !name.safeParse(id).success) ||
    reference.value !== original.value ||
    reference.unit !== original.unit ||
    reference.version !== original.version ||
    other.member !== original.member ||
    other.unit !== original.unit ||
    other.value === original.value
  )
    throw new ReviewAdmissionError(
      'invalid_review',
      'Expected two different current observations for one comparison.',
    );
  const matches = (value: Reading | undefined, basis: Reading) =>
    !!value &&
    value.member === basis.member &&
    value.version === basis.version &&
    value.unit === basis.unit &&
    value.value === basis.value;
  const left = first.read.bind(first),
    right = second.read.bind(second),
    resolve = decisive.read.bind(decisive);
  let lost = false;
  return {
    original,
    other,
    covers: (reading: Reading) => matches(reading, original) || matches(reading, other),
    current: () => {
      if (lost) return false;
      try {
        if (matches(left(), original) && matches(right(), other)) return true;
      } catch {
        // Do not reinstate withdrawn evidence on a later read.
      }
      lost = true;
      return false;
    },
    decisive: () => {
      try {
        return matches(resolve(), original);
      } catch {
        return false;
      }
    },
  };
}

export interface CoverageRequirement {
  readonly position: string;
  readonly occurrence: number;
  readonly reuse: 'whole' | 'incremental';
  readonly references: readonly Reference[];
  readonly decision?: string;
  /** Only the host that established this criterion can attest resolution. */
  readonly criterion?: ConflictCriterion;
}
interface Scope {
  readonly operation: string;
  readonly generation: number;
  readonly reader: object;
  readonly expires: number;
}
interface Origin {
  readonly operation: string;
  readonly generation: number;
  readonly position: string;
  readonly occurrence: number;
  readonly reader: object;
  readonly contributor: object;
  readonly assignment: number;
  readonly attempt: number;
  readonly revision: number;
  readonly expires: number;
  readonly current: () => boolean;
}
interface ObservationReceipt {
  readonly origin: Origin;
  readonly readings: readonly Reading[];
  readonly retained: readonly Reading[];
  readonly recovered: boolean;
  readonly resolution: ObservationReceipt | undefined;
  lost: boolean;
}
interface Position {
  readonly basis: CoverageRequirement;
  readonly conflict?: Conflict;
  readonly evidence: ObservationReceipt[];
  changed: 'source' | 'withdrawal' | 'decision' | undefined;
  revision: number;
  latest: number;
  pending: object | undefined;
}
const requirements = z
  .array(
    z
      .object({
        position: name,
        occurrence: z.number().int().positive().max(cap.positions),
        reuse: z.enum(['whole', 'incremental']),
        references: z.array(referenceSchema).min(1).max(cap.membersPerPosition),
        decision: name.optional(),
        criterion: z.object({}).passthrough().optional(),
      })
      .strict(),
  )
  .min(1)
  .max(cap.positions);

function positive(n: number) {
  return Number.isSafeInteger(n) && n > 0;
}
function live(item: ObservationReceipt, now: number) {
  if (item.lost) return false;
  try {
    if (now < item.origin.expires && item.origin.current()) return true;
  } catch {
    // A failed authority check revokes the live projection.
  }
  item.lost = true;
  return false;
}
function evaluate(position: Position, now: number) {
  const { basis, evidence, changed } = position;
  const current = evidence.filter((item) => live(item, now));
  const eligible =
    basis.reuse === 'whole' ? current.filter((item) => item === evidence.at(-1)) : current;
  const conflict = position.conflict;
  const originalLive = !changed && conflict?.current();
  const independent = eligible.find((item) => item.resolution && current.includes(item.resolution));
  const resolved = originalLive && independent && conflict?.decisive();
  const all = changed
    ? []
    : eligible.flatMap((item) =>
        item.recovered ? [...item.readings, ...item.retained] : item.readings,
      );
  // Keep the contrary source in the record. Only the pinned observation
  // it contradicts may be decided by this separate independent check.
  const combined = compareObservations(
    basis.references,
    resolved && conflict
      ? all.filter((value) => !(conflict.covers(value) && value.value === conflict.other.value))
      : all,
  );
  const dispute = !changed && (combined.conflicts.length > 0 || (!!conflict && !resolved));
  const state = dispute
    ? 'disputed'
    : combined.missing.length
      ? 'missing'
      : combined.differences.length
        ? 'different'
        : 'equal';
  return Object.freeze({
    position: basis.position,
    occurrence: basis.occurrence,
    state,
    reason: changed,
    missing: Object.freeze(combined.missing),
    differences: Object.freeze(combined.differences),
    verified: combined.verified.size,
    attempts: Object.freeze(
      changed
        ? []
        : current
            .filter((item) => eligible.includes(item) || item === independent?.resolution)
            .map((item) => item.origin.attempt),
    ),
  });
}
type Row = ReturnType<typeof evaluate>;
interface Offer {
  readonly revision: number;
  readonly rows: readonly Row[];
  readonly complete: boolean;
}

/** ADR-0281. A local, single-reader index for a pinned comparison.
 * The host supplies original observations and live authority for each use.
 * None of these methods issue a request, charge a ledger or grant access.
 * Only host-originated observations enter this index, never worker prose. */
export class ReviewCoverage {
  readonly #scope: Scope;
  readonly #positions = new Map<string, Position>();
  readonly #dependencies = new Map<string, Set<Position>>();
  readonly #issued = new Map<object, { position: Position; revision: number; origin: Origin }>();
  readonly #attempts = new Set<number>();
  readonly #indexed = new Map<string, Row>();
  #offer: Offer | undefined;
  #revision = 0;
  #published = -1;
  #last = 0;
  #closed = false;
  #reading = false;
  constructor(scope: Scope, required: readonly CoverageRequirement[]) {
    this.#scope = Object.freeze({ ...scope });
    if (
      !name.safeParse(scope.operation).success ||
      !positive(scope.generation) ||
      scope.generation > cap.generations ||
      !positive(scope.expires) ||
      !scope.reader ||
      !required.length ||
      required.length > cap.positions ||
      required.some(
        (item) =>
          !Array.isArray(item.references) || item.references.length > cap.membersPerPosition,
      ) ||
      required.reduce((n, item) => n + item.references.length, 0) > cap.observations
    )
      throw new ReviewAdmissionError('invalid_review', 'Invalid coverage scope.');
    const parsed = requirements.parse(required);
    for (const [index, item] of parsed.entries()) {
      const criterion = required[index]?.criterion;
      const { position, occurrence, reuse, references, decision } = item;
      if (
        this.#positions.has(position) ||
        new Set(references.map((ref) => ref.member)).size !== references.length
      )
        throw new ReviewAdmissionError('invalid_review', 'Duplicate review requirement.');
      const basis: CoverageRequirement = {
        position,
        occurrence,
        reuse,
        references,
        ...(decision ? { decision } : {}),
        ...(criterion ? { criterion } : {}),
      };
      const entry: Position = {
        basis,
        ...(criterion ? { conflict: pinConflict(criterion, references) } : {}),
        evidence: [],
        revision: 0,
        latest: 0,
        pending: undefined,
        changed: undefined,
      };
      this.#positions.set(position, entry);
      for (const key of [
        ...references.map((ref) => 'source/' + ref.member),
        ...(decision ? ['decision/' + decision] : []),
      ]) {
        const users = this.#dependencies.get(key) ?? new Set<Position>();
        users.add(entry);
        this.#dependencies.set(key, users);
      }
      this.#indexed.set(position, evaluate(entry, 0));
    }
  }
  #active(reader: object, now: number) {
    if (this.#closed || reader !== this.#scope.reader) return false;
    if (!Number.isSafeInteger(now) || now < this.#last || now >= this.#scope.expires) {
      this.close();
      return false;
    }
    this.#last = now;
    return true;
  }
  #invalidate() {
    this.#revision++;
    this.#offer = undefined;
  }
  // Bind an already authorized attempt. An invalidated ticket can
  // neither replace another assignment nor resurrect a publication.
  bind(id: string, source: Origin, now: number) {
    const position = this.#positions.get(id);
    if (
      !this.#active(source.reader, now) ||
      !position ||
      this.#reading ||
      position.pending ||
      position.changed ||
      source.operation !== this.#scope.operation ||
      source.generation !== this.#scope.generation ||
      source.position !== id ||
      source.occurrence !== position.basis.occurrence ||
      source.attempt <= position.latest ||
      !positive(source.assignment) ||
      !positive(source.revision) ||
      !positive(source.attempt) ||
      source.attempt > cap.attempts ||
      !positive(source.expires) ||
      source.expires <= now ||
      !source.contributor ||
      this.#attempts.has(source.attempt)
    )
      return;
    // Pin the issued fields but consult the live owner's current state.
    const origin: Origin = Object.freeze({
      operation: source.operation,
      generation: source.generation,
      position: source.position,
      occurrence: source.occurrence,
      reader: source.reader,
      contributor: source.contributor,
      assignment: source.assignment,
      attempt: source.attempt,
      revision: source.revision,
      expires: source.expires,
      current: source.current.bind(source),
    });
    const handle = Object.freeze({});
    this.#attempts.add(origin.attempt);
    this.#issued.set(handle, { position, revision: position.revision, origin });
    position.pending = handle;
    position.latest = source.attempt;
    this.#invalidate();
    return handle;
  }
  receive(handle: object, data: unknown, now: number, proof?: object, originals: unknown = []) {
    const receipt = this.#issued.get(handle);
    if (!receipt || this.#reading || !this.#active(receipt.origin.reader, now)) return false;
    const { position, origin, revision } = receipt;
    this.#issued.delete(handle);
    position.pending = undefined;
    this.#invalidate();
    const version = this.#revision;
    this.#reading = true;
    try {
      if (
        !Array.isArray(data) ||
        !Array.isArray(originals) ||
        originals.length + data.length > cap.membersPerPosition ||
        (serialisedByteLength(originals) ?? Infinity) > cap.evidenceBytes ||
        (serialisedByteLength(data) ?? Infinity) > cap.evidenceBytes
      )
        return false;
      const captured = z.array(readingSchema).safeParse(data);
      if (!captured.success) return false;
      const readings = captured.data;
      const extra = z.array(readingSchema).safeParse(originals);
      if (!extra.success) return false;
      const retained = extra.data;
      if (retained.length) {
        const all = compareObservations(position.basis.references, [...readings, ...retained]);
        if (
          position.basis.reuse !== 'incremental' ||
          all.foreign.length ||
          all.repeated ||
          all.conflicts.length
        )
          return false;
      }
      const facts = compareObservations(position.basis.references, readings);
      if (!readings.length || facts.foreign.length || facts.repeated) return false;
      const resolution =
        !!proof &&
        position.basis.criterion === proof &&
        !facts.conflicts.length &&
        !facts.missing.length &&
        !position.evidence.some((item) => item.origin.contributor === origin.contributor) &&
        position.conflict?.current() &&
        position.conflict.decisive()
          ? position.evidence.find(
              (item) =>
                !item.resolution &&
                live(item, now) &&
                item.readings.some((reading) => position.conflict?.covers(reading)),
            )
          : undefined;
      const item: ObservationReceipt = {
        origin,
        readings,
        retained,
        recovered: false,
        resolution,
        lost: false,
      };
      if (
        !live(item, now) ||
        this.#closed ||
        version !== this.#revision ||
        position.revision !== revision
      )
        return false;
      const row = evaluate({ ...position, evidence: [...position.evidence, item] }, now);
      if (this.#closed || version !== this.#revision || item.lost) return false;
      position.evidence.push(item);
      this.#indexed.set(row.position, row);
      return true;
    } finally {
      this.#reading = false;
    }
  }
  /** A reviewed local recovery never claims a new contributor, attempt
   * or paid request. Recheck the exact original at the point of use. */
  recovery(reader: object, id: string, now: number) {
    const position = this.#positions.get(id);
    if (
      !position ||
      this.#reading ||
      !this.#active(reader, now) ||
      position.pending ||
      position.changed
    )
      return;
    const item = position.evidence.find(
      (receipt) => receipt.retained.length && !receipt.recovered && !receipt.lost,
    );
    if (!item) return;
    const revision = position.revision;
    const latest = position.latest;
    return (at: number) => {
      if (
        this.#reading ||
        !this.#active(reader, at) ||
        position.revision !== revision ||
        position.latest !== latest ||
        position.pending ||
        position.changed
      )
        return false;
      const index = position.evidence.indexOf(item);
      if (index < 0) return false;
      this.#reading = true;
      const version = this.#revision;
      try {
        if (!live(item, at) || this.#closed || version !== this.#revision) return false;
        const evidence = [...position.evidence];
        const recovered = { ...item, recovered: true };
        evidence[index] = recovered;
        const row = evaluate({ ...position, evidence }, at);
        if (this.#closed || version !== this.#revision || recovered.lost) return false;
        position.evidence[index] = recovered;
        this.#indexed.set(id, row);
        this.#invalidate();
        return true;
      } finally {
        this.#reading = false;
      }
    };
  }
  change(kind: 'source' | 'withdrawal' | 'decision', id: string) {
    if (this.#closed) return;
    const affected = this.#dependencies.get((kind === 'decision' ? 'decision/' : 'source/') + id);
    if (!affected) return;
    this.#invalidate();
    for (const position of affected) {
      if (position.pending) this.#issued.delete(position.pending);
      position.pending = undefined;
      if (!position.changed || position.changed === 'decision' || kind === 'withdrawal')
        position.changed = kind;
      position.revision++;
      this.#indexed.delete(position.basis.position);
    }
  }
  revalidate(reader: object, decision: string, now: number) {
    if (this.#reading || !this.#active(reader, now)) return;
    const positions = this.#dependencies.get('decision/' + decision);
    if (!positions) return;
    for (const position of positions)
      if (position.changed === 'decision') {
        position.changed = undefined;
        position.revision++;
        this.#invalidate();
      }
  }
  inspect(reader: object, now: number) {
    if (this.#reading || !this.#active(reader, now)) return;
    this.#reading = true;
    const before = this.#revision;
    try {
      const rows: Row[] = [];
      const contributors = new Set<object>();
      let observations = 0;
      for (const position of this.#positions.values()) {
        const row = evaluate(position, now);
        if (this.#closed || this.#revision !== before) return;
        for (const item of position.evidence)
          if (row.attempts.includes(item.origin.attempt)) contributors.add(item.origin.contributor);
        observations += row.verified;
        rows.push(row);
      }
      for (const row of rows)
        if (JSON.stringify(this.#indexed.get(row.position)) !== JSON.stringify(row)) {
          this.#indexed.set(row.position, row);
          this.#invalidate();
        }
      const supported = rows.filter(
        (row) => row.state === 'equal' || row.state === 'different',
      ).length;
      return {
        revision: this.#revision,
        rows: Object.freeze(rows),
        supported,
        complete: supported === rows.length && !this.#issued.size,
        observations,
        attempts: this.#attempts.size,
        contributors: contributors.size,
        gaps: rows.filter((row) => row.state === 'missing').map((row) => row.position),
        disputes: rows.filter((row) => row.state === 'disputed').map((row) => row.position),
      };
    } finally {
      this.#reading = false;
    }
  }
  offer(reader: object, now: number) {
    const state = this.inspect(reader, now);
    if (!state || this.#issued.size || this.#published === state.revision) return;
    this.#offer = Object.freeze({
      revision: state.revision,
      rows: state.rows,
      complete: state.complete,
    });
    return this.#offer;
  }
  accept(reader: object, offer: Offer, partial: boolean, now: number) {
    const state = this.inspect(reader, now);
    if (
      !state ||
      offer !== this.#offer ||
      this.#published === state.revision ||
      this.#issued.size ||
      state.revision !== offer.revision ||
      (!state.complete && !partial) ||
      JSON.stringify(state.rows) !== JSON.stringify(offer.rows)
    )
      return false;
    this.#offer = undefined;
    this.#published = state.revision;
    return true;
  }
  close() {
    this.#closed = true;
    this.#offer = undefined;
    this.#positions.clear();
    this.#dependencies.clear();
    this.#issued.clear();
    this.#indexed.clear();
    this.#attempts.clear();
  }
}

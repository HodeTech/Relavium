/** ADR-0290. A local snapshot contains no authority to run a reader.
 * Reconstruct the supported set from exact requirements and evidence. */
import { ReviewAdmissionError } from './review-error.js';
import { z } from 'zod';
import { REVIEW_LIMITS as cap } from '@relavium/shared';
import { readingSchema } from './review-coverage.js';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const position = z.number().int().positive().max(cap.positions);
const revision = z.number().int().positive().max(cap.attempts);
const subject = z
  .object({
    position,
    section: id,
    subject: id,
    role: z.enum(['fixed', 'source', 'comparison', 'recheck']),
    originals: z.array(readingSchema).max(cap.membersPerPosition),
    after: z.array(position).max(cap.predecessors),
  })
  .strict();
export const ReviewRequirementSchema = subject.refine(
  (p) =>
    new Set(p.after).size === p.after.length &&
    p.after.every((n) => n < p.position) &&
    new Set(p.originals.map((o) => o.member)).size === p.originals.length &&
    (p.role === 'fixed'
      ? p.originals.length > 0
      : p.role === 'recheck'
        ? !p.originals.length && !p.after.length
        : p.originals.length === 5) &&
    p.originals.every((o) => o.unit === p.originals[0]?.unit),
);
export type ReviewRequirement = z.infer<typeof ReviewRequirementSchema>;
export const ReviewCaptureSchema = z
  .object({
    reader: z.literal(2),
    procedure: z.enum(['exact', 'release-v1']),
    position,
    revision,
    attempt: revision,
    assignment: revision.max(cap.generations),
    target: position,
    depends: z.array(z.object({ position, revision }).strict()).max(cap.predecessors),
    observations: z.array(readingSchema).max(cap.membersPerPosition),
    verdict: z.enum(['equal', 'different', 'missing', 'disputed', 'uncertain', 'stopped']),
  })
  .strict();
export type ReviewCapture = z.infer<typeof ReviewCaptureSchema>;
export function verifyManifest(value: unknown) {
  const result = z.array(ReviewRequirementSchema).min(1).max(cap.positions).safeParse(value);
  if (!result.success) return;
  const rows = result.data;
  const release = rows[0]?.role !== 'fixed';
  return validLayout(rows, release) ? rows : undefined;
}
// Recovery may have erased or withheld slots. Validate every known
// requirement against its original position, even with a missing peer.
function validLayout(rows: readonly (ReviewRequirement | undefined)[], release: boolean) {
  if (release && rows.length % 10 !== 0) return false;
  const sections = new Set<string>(),
    subjects = new Set<string>(),
    members = new Set<string>();
  let edges = 0,
    observations = 0;
  const depths = [0];
  for (const [i, r] of rows.entries()) {
    if (!r) {
      depths.push(0);
      continue;
    }
    if (r.position !== i + 1 || subjects.has(r.subject)) return;
    subjects.add(r.subject);
    const depth = 1 + Math.max(0, ...r.after.map((p) => depths[p] ?? Infinity));
    if (depth > cap.depth) return;
    depths.push(depth);
    edges += r.after.length;
    observations += r.role === 'recheck' ? 5 : r.originals.length;
    if (!release) {
      if (r.role !== 'fixed') return;
      continue;
    }
    for (const o of r.originals) {
      if (members.has(o.member)) return;
      members.add(o.member);
    }
    if (i >= (rows.length * 9) / 10) {
      const owner = rows[(i - (rows.length * 9) / 10) * 9];
      if (r.role !== 'recheck' || (owner && owner.section !== r.section)) return;
      edges++;
    } else if (i % 9 === 0) {
      if (
        r.role !== 'source' ||
        sections.has(r.section) ||
        r.after.length ||
        r.originals[0]?.value !== r.originals[1]?.value
      )
        return;
      sections.add(r.section);
    } else if (
      r.role !== 'comparison' ||
      (!!rows[i - (i % 9)] && r.section !== rows[i - (i % 9)]?.section) ||
      r.after.length !== 1 ||
      r.after[0] !== i - (i % 9) + 1
    )
      return;
  }
  if (observations > cap.observations || edges > cap.edges) return;
  return true;
}
type Absence = 'lost' | 'withheld' | 'withdrawn' | 'pending' | 'unstarted';
export type RecoveryItem =
  | {
      readonly position: number;
      readonly requirement?: ReviewRequirement;
      readonly state: Absence;
    }
  | {
      readonly position: number;
      readonly requirement: ReviewRequirement;
      readonly state: 'captured';
      readonly capture: ReviewCapture;
    };
type Support = Absence | 'gap' | 'uncertain' | 'disputed' | 'supported' | 'stopped';
export function recoverReview(items: readonly RecoveryItem[], release: boolean) {
  if (!items.length || items.length > cap.positions || (release && items.length % 10))
    throw new ReviewAdmissionError('invalid_review', 'Invalid recovered review.');
  const rows = items.map((item) => {
    if (item.requirement === undefined && item.state !== 'captured') return;
    const parsed = ReviewRequirementSchema.safeParse(item.requirement);
    if (!parsed.success)
      throw new ReviewAdmissionError('invalid_review', 'Invalid recovered requirement.');
    return parsed.data;
  });
  if (!validLayout(rows, release))
    throw new ReviewAdmissionError('invalid_review', 'Invalid recovered layout.');
  const verified = new Map<number, ReviewCapture>();
  const targets = new Set<number>();
  const results: { position: number; state: Support }[] = [];
  const primary = release ? (items.length * 9) / 10 : items.length;
  function check(item: RecoveryItem): Support {
    if (item.state !== 'captured') return item.state;
    const { requirement: r, capture: c, position: n } = item;
    if (
      !ReviewCaptureSchema.safeParse(c).success ||
      r.position !== n ||
      c.position !== n ||
      c.procedure !== (release ? 'release-v1' : 'exact')
    )
      return 'lost';
    const recheck = r.role === 'recheck';
    const base = items[c.target - 1]?.requirement;
    if (!base) return 'gap';
    if (recheck) {
      if (
        c.target > primary ||
        base.role !== 'comparison' ||
        targets.has(c.target) ||
        verified.get(c.target)?.verdict !== 'different'
      )
        return 'gap';
    } else if (c.target !== n) return 'lost';
    const required = recheck ? [c.target] : r.after;
    if (
      required.length !== c.depends.length ||
      required.some(
        (p, i) =>
          c.depends[i]?.position !== p ||
          !verified.has(p) ||
          verified.get(p)?.revision !== c.depends[i]?.revision,
      )
    )
      return 'gap';
    if (c.verdict === 'uncertain' || c.verdict === 'stopped' || c.verdict === 'disputed')
      return c.verdict;
    if (c.verdict === 'missing' || c.observations.length !== base.originals.length) return 'gap';
    const actual = new Map(c.observations.map((o) => [o.member, o]));
    for (const expected of base.originals) {
      const observed = actual.get(expected.member);
      if (!observed || observed.version !== expected.version) return 'gap';
      if (observed.unit !== expected.unit || observed.value !== expected.value) return 'disputed';
    }
    const difference =
      base.originals.length > 1 && base.originals[0]?.value !== base.originals[1]?.value;
    if (base.role === 'source' && difference) return 'disputed';
    if (c.verdict !== (difference ? 'different' : 'equal')) return 'disputed';
    if (recheck) targets.add(c.target);
    verified.set(n, c);
    return 'supported';
  }
  for (const [i, item] of items.entries()) {
    if (item.position !== i + 1)
      throw new ReviewAdmissionError('invalid_review', 'Missing recovery position.');
    const state = check(item);
    results.push({ position: i + 1, state });
  }
  // Reopening checks the actual historical target, independent of
  // how spare capacity would be assigned in a new release.
  const missing = results.filter((r) => r.position <= primary && r.state !== 'supported');
  const unchecked = release
    ? [...verified]
        .filter(
          ([p, c]) =>
            p <= primary &&
            items[p - 1]?.requirement?.role === 'comparison' &&
            c.verdict === 'different' &&
            !targets.has(p),
        )
        .map(([p]) => p)
    : [];
  return {
    results,
    unchecked,
    supported: verified.size,
    complete: !missing.length && !unchecked.length,
    observations: [...verified.values()].reduce((n, r) => n + r.observations.length, 0),
  };
}

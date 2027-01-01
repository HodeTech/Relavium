import { REVIEW_LIMITS as cap } from '@relavium/shared';

interface Stratum {
  readonly members: readonly string[];
  readonly count: number;
  readonly offset: number;
  readonly stride: number;
}

const valid = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const distinct = (members: readonly string[], scope: ReadonlySet<string>) =>
  members.length <= scope.size &&
  members.every((item) => scope.has(item)) &&
  new Set(members).size === members.length;

/** A fixed systematic sample for a controlled comparison. No first-pass
 * verdict is an input. Strata, order and seed are set by the host on a
 * frozen inventory. This computation does not grant a worker or a read. */
export function planBlindReview(input: {
  readonly inventory: readonly string[];
  readonly mandatory: readonly string[];
  readonly targeted: number;
  readonly blind: number;
  readonly strata: readonly Stratum[];
  readonly reader: object;
  readonly current: (reader: object, member: string) => boolean;
}) {
  const { inventory, mandatory, targeted, blind, strata, reader, current } = input;
  if (
    !reader ||
    !inventory.length ||
    inventory.length > cap.positions ||
    !strata.length ||
    strata.length > inventory.length ||
    !valid(targeted, inventory.length) ||
    !valid(blind, inventory.length)
  )
    return;
  const all = new Set(inventory);
  if (
    all.size !== inventory.length ||
    inventory.some((item) => !/^[a-z0-9][a-z0-9_-]{0,95}$/u.test(item)) ||
    !distinct(mandatory, all)
  )
    return;
  const seen = new Set<string>();
  const chosen: string[] = [];
  for (const { members, count, offset, stride } of strata) {
    if (
      !members.length ||
      !distinct(members, all) ||
      !valid(count, members.length) ||
      !valid(offset, members.length - 1) ||
      !valid(stride, members.length) ||
      !stride
    )
      return;
    for (const member of members) {
      if (seen.has(member)) return;
      seen.add(member);
    }
    for (let n = 0; n < members.length; n++) {
      const index = (offset + n * stride) % members.length;
      if (n > 0 && index === offset) return;
      const member = members[index];
      if (!member) return;
      if (n < count) chosen.push(member);
    }
  }
  if (seen.size !== all.size || !chosen.length) return;
  if (chosen.length > blind) return { state: 'held', missing: chosen.length - blind } as const;
  // Mandatory and targeted work cannot silently discharge a blind check.
  const members = Object.freeze(chosen);
  let retired = false;
  function reveal(recipient: object) {
    if (retired || recipient !== reader) return;
    try {
      if (members.every((member) => current(reader, member)) && !retired) return members;
    } catch {
      // Loss of authority is final for this profile.
    }
    retired = true;
    return undefined;
  }
  return {
    state: 'planned',
    reveal,
    mandatory: Object.freeze([...mandatory]),
    targeted,
    close: () => {
      retired = true;
    },
  } as const;
}

/** Evaluation against a sealed answer key, after the initial findings
 * and independent sample have been fixed. Never use this to choose a sample. */
export function scoreAudit(
  inventory: readonly string[],
  truth: readonly string[],
  reported: readonly string[],
  sample: readonly string[],
  findings: readonly string[],
) {
  if (!inventory.length || inventory.length > cap.positions) return;
  const universe = new Set(inventory);
  if (
    universe.size !== inventory.length ||
    !distinct(truth, universe) ||
    !distinct(reported, universe) ||
    !sample.length ||
    !distinct(sample, universe) ||
    !distinct(findings, new Set(sample))
  )
    return;
  const key = new Set(truth),
    initial = new Set(reported);
  const missed = truth.filter((item) => !initial.has(item));
  const found = new Set(findings);
  const discovered = missed.filter((item) => found.has(item));
  const falseAlarms = findings.filter((item) => !key.has(item));
  const overlooked = sample.filter((item) => key.has(item) && !found.has(item));
  return {
    initialHits: reported.filter((item) => key.has(item)).length,
    initialFalseAlarms: reported.filter((item) => !key.has(item)),
    initialMisses: missed,
    discovered,
    falseAlarms,
    overlooked,
    remaining: missed.filter((item) => !found.has(item)),
    needsReview: discovered.length > 0 || falseAlarms.length > 0 || overlooked.length > 0,
    unexamined: inventory.length - sample.length,
  };
}

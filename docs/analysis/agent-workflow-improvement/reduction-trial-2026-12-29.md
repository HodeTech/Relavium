# Can the one decisive exception survive a hundred reports?

> Synthetic design trial · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

A review of limits has 99 agreements and one mismatch. The operator asks
whether **all** the values agree. Suppose an integrator sees the same
positions that remained fully present in the [chat experiment](experiments-2026-12-29.md#reverse-the-release-order).
Could a perfectly accurate comparator still give the wrong answer?

**Yes, if it mistakes the received set for the required set.** With one
mismatch at each possible position in turn, a rule that says “all agree”
whenever the visible differences list is empty would fail in 24 of 100
placements for each incomplete view. A rule that checks the requested set
can correctly answer “no” as soon as it has a valid counterexample. In the
other 24 cases it must say “undetermined” and name the gaps. A user asking
for a full list of discrepancies needs all 100 positions either way.

## Experiment

This is a separate pure TypeScript model with synthetic numbers. The chat
experiment supplies only two membership patterns. It used unstructured
text without these numbers or checks. This test assumes a missing full body
makes all five observations for that position unavailable. In a real session
there may be other permitted evidence. This experiment measures neither
that availability nor model reasoning.

Each row has five required keys. The first two hold comparable guide and
runtime limits. The other three stand for already established matching
conditions. All values are 21 except the deliberately changed runtime value
of 12. The test gives one verified source version per key to the collector.
A result contains the number of eligible keys, the number of completed rows
and the ordered identities of mismatches. The collector never asks a parent
model to update a total.

| Test | Cases executed | Result |
|---|---:|---|
| Omit each possible observation and duplicate a different one to keep 500 arrivals | 500 | Every case retained 499 keys and 99 complete rows. A delayed old version did not close the gap. One current replacement restored 500 and 100. A second identical copy changed nothing |
| Place the one mismatch at every position under three orders | 300 | All 300 reported the exact mismatch and the full set |
| Receive rows 24–99, moving the one mismatch across 0–99 | 100 | 380 keys and 76 complete rows. In 24 placements the discrepancy was invisible |
| Receive rows 0–75, same changes | 100 | Same totals. The other end of the list lost the decisive evidence in 24 placements |

The three orders use steps 1, 37 and 499 modulo 500, offset by the
chosen row. Each step is coprime to 500 and visits every key once.
These are constructed controls. The proportions are consequences of the
chosen sets, with no statistical estimate of production failure.

## What this buys the coordinator

A parent who only needs an exception list should receive the verified
scope, each material exception, any missing positions and references to
authorized supporting evidence. The complete local table stays available
for inspection while its proof remains current. If the question instead
requires all original reports in a specific consumer, this projection would
fail the requirement.

A naive full scan of 500 expected keys on each of 500 events takes 250,000
membership checks. A counter per row plus a current-key index needs 500
incoming key decisions, 100 completed comparisons and one independent
500-key check before publication in this fixture. These are **different
operations**, so the counts supply no wall-time speedup. The implementation
must also handle authorization, changes during a scan, conflicting duplicate
values, resource limits and invalidation of dependants. Measure those costs.
A local host can become the bottleneck even after eliminating model polling.

Start with a full final recomputation from frozen inputs as a check on the
incremental view. Inject lost notifications, stale prior generations and
changes between freeze and publication. Reject any disagreement between
the two views. For an unresolvable semantic claim use the [independent
assessment path](answer-quality-2026-12-29.md#verify-the-result-in-layers).

## Reproduce the result

Save the following as `checkset.mts` in a scratch directory. Use
`pnpm exec tsc --noEmit --skipLibCheck --strict --noUncheckedIndexedAccess --target es2022 --module nodenext`
with the file path. Run `node --experimental-strip-types` with the same
path on Node 22.23.1. This passed locally and printed 24 missing exceptions
for each subset followed by `passed`. The generator, oracle and collector
share a small test fixture. A real system must validate independent inputs.
The code assumes a frozen required set and trusted numeric inputs. It has
no persistence, authorization or in-flight revision management.

```ts
const seq = (n: number) => Array.from({ length: n }, (_, i) => i);
const keys = seq(500);
const row = (k: number) => Math.floor(k / 5);
function requireFact(ok: boolean) {
  if (!ok) throw new Error("unexpected result");
}
type Fact = { key: number; revision: number; value: number };
function book(changed: number, opposite: number) {
  const expected = (key: number) => (key === changed ? 2 : 1);
  const value = (key: number) => (key === opposite ? 12 : 21);
  const make = (key: number): Fact => ({
    key,
    revision: expected(key),
    value: value(key),
  });
  const seen = new Map<number, number>();
  const counts = new Map<number, number>();
  const different = new Set<number>();
  let complete = 0;
  function add(f: Fact) {
    const k = f.key;
    if (
      !Number.isInteger(k) ||
      k < 0 ||
      k >= keys.length ||
      f.revision !== expected(k)
    )
      return;
    if (seen.has(k)) {
      requireFact(seen.get(k) === f.value);
      return;
    }
    seen.set(k, f.value);
    const r = row(k);
    const n = (counts.get(r) ?? 0) + 1;
    counts.set(r, n);
    if (n === 5) {
      complete++;
      if (seen.get(5 * r) !== seen.get(5 * r + 1)) different.add(r);
    }
  }
  return {
    add,
    make,
    snapshot: () => [
      seen.size,
      complete,
      ...[...different].sort((a, b) => a - b),
    ],
  };
}
function check(actual: number[], ...expected: number[]) {
  requireFact(JSON.stringify(actual) === JSON.stringify(expected));
}
for (const k of keys) {
  const b = book(k, -1);
  const other = (k + 1) % 500;
  for (const id of keys) b.add(b.make(id === k ? other : id));
  check(b.snapshot(), 499, 99);
  b.add({ ...b.make(k), revision: 1 });
  check(b.snapshot(), 499, 99);
  b.add(b.make(k));
  b.add(b.make(k));
  check(b.snapshot(), 500, 100);
}
for (const r of seq(100)) {
  for (const step of [1, 37, 499]) {
    const b = book(-1, 5 * r + 1);
    for (const i of keys) b.add(b.make((step * i + 7 * r) % 500));
    check(b.snapshot(), 500, 100, r);
  }
}
for (const first of [24, 0]) {
  let lost = 0;
  for (const r of seq(100)) {
    const b = book(-1, 5 * r + 1);
    for (const k of keys)
      if (row(k) >= first && row(k) < first + 76) b.add(b.make(k));
    const s = b.snapshot();
    if (s.length === 2) {
      check(s, 380, 76);
      lost++;
    } else check(s, 380, 76, r);
  }
  requireFact(lost === 24);
  console.log({ first, lost });
}
console.log("passed");
```

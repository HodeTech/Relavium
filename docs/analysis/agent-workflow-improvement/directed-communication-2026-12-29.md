# How a team of 200 can change course together

```mermaid
flowchart TD
    U["Root approves a bounded plan with the operator where required"] --> P["Local pool and policy owner"]
    P --> A["One source reader per section"]
    A --> V["Propose a scoped observation"]
    V --> G["Host validates source, version, recipient and purpose"]
    G -->|current| I["Update eight named dependent views"]
    G -->|withdrawn| X["Only affected positions wait"]
    I --> T["Eligible workers claim ready comparisons"]
    T --> F["Findings, unresolved gaps and challenges"]
    P --> B["Reviewer with original inputs only"]
    B --> F
    F --> J["Local reconciliation by section"]
    J -->|new scope or interpretation| U
    J -->|within plan| Z["One supported answer with accessible detail"]
```

> Product proposal and simulation · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

The [200-session trial](team-trial-2026-12-29.md) changes the next task in response
to observed evidence. It deliberately avoids direct peer transfers. This
second study asks what happens **when one observation changes the work of
several agents**. It uses a separate synthetic model. Current workers have
no general right to message each other.

## Where decisions live

The root model proposes the objective and the acceptance rules. The host
validates a finite work set and a small range of allowed adaptations.
Workers can choose how to inspect their assigned source, propose a finding,
ask for a bounded dependency or tell the owner a task no longer makes sense.
A specialist with a matching role can claim eligible work through the host.
An atomic claim prevents two workers from spending against the same occurrence.

**The root model should be able to go quiet.** The local host advances
dependencies, validates local facts, routes eligible observations, aggregates
progress, answers status requests and stops new starts on pressure. The
root model returns when the decision changes, an open interpretation needs
work or the person requests a narrative. Operator decisions remain accessible
through the surface. A blocked model turn cannot serve as a permission grant.

| Trigger | Adaptation within an already admitted plan | When a new decision is required |
|---|---|---|
| A reader proves a shared rule | Release named dependants if all their inputs are ready | A new data audience, purpose or missing authorization |
| A branch discovers an exception | Select a reserved targeted recheck from eligible inputs | Another worker beyond the agreed count, a new effect or a different project |
| Multiple reviewers reach the same dead end | Group the count for display. Keep each [private answer](../../reference/contracts/delegation-io.md#worker-questions-relay) on its matched card | Identical requests with ambiguous ownership cannot be answered by guessing. Shared replies need a separate decision |
| A reader has the wrong skill | Return the unstarted job to the pool and seek an eligible role within policy | Substitution violates a named reviewer, deployment, cost or fresh-session requirement |
| A dependency changes while a worker is active | Mark affected claims stale immediately. Cancel only safe pending work and retain charges | A fresh paid inspection falls outside the agreed repair allowance |
| Two branches request each other's output | Detect the new wait cycle. Use a previously approved common original observation or pause the cycle | The dependency cannot be broken without changing the assignment |
| The last few positions are slow | Show the actual blocker and free idle resources. Let unrelated sections finish | Duplicating an in-flight attempt or accepting a partial result requires its own decision |

The scope owner should stay small. Partition ready queues and reverse
dependency indexes by section. Update counters from touched keys. Serialize
only conflicting claims and changes to shared budgets or scope. Carry a
generation across asynchronous validation and reject stale commits.
Expose a bounded stream of changes to the UI. Repair a missed update from
a permitted snapshot. Test a hot section, a slow consumer and a stopped
subscriber while the other sections make progress.

## A concrete exchange

Consider 20 import formats. For each one, a source reader establishes a
timezone rule. Eight comparisons need that fact. An independent reviewer
evaluates original inputs without the earlier interpretation. Each section
has ten roles. The group contains 200 assignments. The physical start
window is a separate budget.

1. Reader 70 reports that an omitted timezone means UTC in the default
   profile. The host associates the observation with the permitted input
   version and profile. Each of 71–78 can obtain exactly that fact through
   its approved dependency. Reader 79 receives the original inputs only.
2. Reader 74 finds a regional exception and requests a check. If it applies
   only to 74, invalidate only that comparison and its derived section result.
   If instead the section's shared source changed, all eight claims need
   revalidation. The simulation below uses this second case.
3. A correction supersedes the original. Retire old eligibility first.
   Ignore the repeated correction and a delayed copy of the old version.
   If 74 lost access before delivery, it receives neither the new observation
   nor a replay of the old one. Affected findings stay blocked. Other
   dependants can proceed.
4. A blind opinion can be compared only after it is committed. If evidence
   disagrees, ask for the smallest discriminating input. Avoid repeated
   voting and unlimited discussion. A second independent opinion drawing
   on the same source supplies no second independent source.

This is a **proposed** information path. Apply the [communication rules](collaboration-2026-12-29.md#communication-protocol-to-test)
and [context policy](agent-context-2026-12-29.md). Trial one-hop, two-recipient
exchanges first. Eight beneficiaries per source here deliberately test a
larger topology. Do not obtain a wider audience by chaining smaller grants.
For a common original input, compare direct independent reads and a host
observation before introducing agent messaging.

## A routing experiment

The model contains 20 initial observations plus one correction from reader
70. The producer IDs are 0, 10, …, 190. Each has eight consumers and one
blind reviewer. Messages are just synthetic IDs and revisions. There is
no model inference, source text or actual disclosure. A broadcast is a
deliberately unsuitable control. The relay depends on one manager that
receives an update and forwards it to the eight readers. Direct routing
uses the preapproved eight recipient identities through the host.

| Mode | Normal message deliveries or attempts | Unneeded destinations | Of which blind | Current consumers missing at end |
|---|---:|---:|---:|---:|
| Send to all others | 4,179 | 4,011 | 420 | 0 |
| Manager forwards to eight | 189 | 0 | 0 | 0 |
| Host delivers to eight | 168 | 0 | 0 | 0 |
| Manager relay with silent manager | 21 | 0 | 0 | 160 |
| Host delivery with silent manager | 168 | 0 | 0 | 0 |
| Host delivery after reader 74 loses access | 167 | 0 | 0 | 1 |

The broad control calculates `21 × 199` and counts every unrelated
destination even though those messages cannot change the model's correct
state. The relay adds one manager hop per observation. Under the chosen
assumptions, a silent relay holds all 21 inputs. A host that can route the
same approved dependencies remains available. This advantage disappears
if the host itself stalls or if interpreting each message requires the
manager. The experiment tests neither circumstance.

A separate fault pass sends the correction again and then the prior update
to each of the eight consumers. The ordinary directed case ignores eight
duplicates and eight stale updates. The withdrawn case blocks the correction
and both replays for 74 and ignores seven duplicates and seven stale
updates for the others. All eight affected views are marked for review.
The normal message counts in the table exclude injected replays.
These six deterministic checks measure message topology and version handling.
They give no estimate of answer accuracy, elapsed time or provider cost.

## The experience to test

```text
Import review · 200 assignments · 20 sections
160 comparisons · 20 source checks · 20 independent reviews

Section 08 · Shared rule changed
7 comparisons can recheck · 1 needs access
Independent review remains separate
Other 19 sections unaffected by this correction

Inspect source     See affected work     Review next action
```

This is an operator view. A worker without permission to know about another
section receives no such counts. Opening the screen never consumes a report.
A proposed repair shows additional checks, expected charges, changes in
recipients and which earlier results remain valid. New charges require the
existing admission policy. A scope change produces a new reviewed revision.

**Release test.** Replace synthetic messages with verified, benign facts in
the private fixture. Hold one recipient, retract a fact while a comparison
is running, then release stale responses out of order. Include two projects
with the same display names. Check actual outgoing inputs, including title,
question, compaction, history and export readers. Require correct conclusions,
no stale publication and no unauthorized transfer. Compare against a simpler
shared-input plan at equal cost before promoting the feature.

## Repeat the synthetic comparison

Save as `relay.mts` in a scratch directory. Run
`pnpm exec tsc --noEmit --skipLibCheck --strict --noUncheckedIndexedAccess --target es2022 --module nodenext`
with the file path, then `node --experimental-strip-types` with the same
path. The final assertions and type check passed locally on Node 22.23.1.
The direct arms calculate the eight addresses from the fixture. A real
registry needs verified identities, live authority, bounded queues and
recovery of acknowledgements.

```ts
type Mode = "broadcast" | "relay" | "direct";
const all = Array.from({ length: 200 }, (_, i) => i);
const notices = all
  .filter((i) => i % 10 === 0)
  .map((from) => ({ from, rev: 1 }));
notices.push({ from: 70, rev: 2 });
function interested(from: number, to: number) {
  return to > from && to < from + 9;
}
function trial(mode: Mode, silent = false, withdraw = false) {
  const revoked = new Set<number>();
  const versions = new Map<number, number>(),
    dirty = new Set<number>();
  let hops = 0,
    wrong = 0,
    blind = 0,
    held = 0,
    accepted = 0,
    stale = 0,
    duplicate = 0,
    missing = 0;
  function deliver(from: number, rev: number, to: number) {
    if (revoked.has(to)) {
      held++;
      return;
    }
    hops++;
    if (!interested(from, to)) {
      wrong++;
      if (to % 10 === 9) blind++;
      return;
    }
    const prior = versions.get(to);
    if (prior === rev) {
      duplicate++;
      return;
    }
    if (prior !== undefined && prior > rev) {
      stale++;
      return;
    }
    if (prior !== undefined) dirty.add(to);
    versions.set(to, rev);
    accepted++;
  }
  for (const { from, rev } of notices) {
    if (mode === "relay") {
      hops++;
      if (silent) {
        held++;
        continue;
      }
    }
    const targets =
      mode === "broadcast"
        ? all
        : Array.from({ length: 8 }, (_, i) => from + 1 + i);
    for (const to of targets) {
      if (to === from) continue;
      if (withdraw && from === 70 && to === 74 && rev === 2) {
        versions.delete(to);
        dirty.add(to);
        revoked.add(to);
      }
      deliver(from, rev, to);
    }
  }
  const normalHops = hops;
  if (!(silent && mode === "relay")) {
    for (let to = 71; to <= 78; to++) {
      deliver(70, 2, to);
      deliver(70, 1, to);
    }
  }
  for (const i of all) {
    if (i % 10 >= 1 && i % 10 <= 8) {
      if (versions.get(i) !== (i >= 71 && i <= 78 ? 2 : 1)) missing++;
    } else if (versions.has(i)) throw Error("unintended state");
  }
  return [
    normalHops,
    wrong,
    blind,
    held,
    accepted,
    dirty.size,
    duplicate,
    stale,
    missing,
  ];
}
for (const [m, s, w, expected] of [
  ["broadcast", false, false, [4179, 4011, 420, 0, 168, 8, 8, 8, 0]],
  ["relay", false, false, [189, 0, 0, 0, 168, 8, 8, 8, 0]],
  ["direct", false, false, [168, 0, 0, 0, 168, 8, 8, 8, 0]],
  ["relay", true, false, [21, 0, 0, 21, 0, 0, 0, 0, 160]],
  ["direct", true, false, [168, 0, 0, 0, 168, 8, 8, 8, 0]],
  ["direct", false, true, [167, 0, 0, 3, 167, 8, 7, 7, 1]],
] as const) {
  const result = trial(m, s, w);
  if (JSON.stringify(result) !== JSON.stringify(expected))
    throw Error("unexpected result");
  console.log(m, s, w, result);
}
```

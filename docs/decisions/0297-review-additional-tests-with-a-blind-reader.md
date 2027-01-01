# ADR-0297: Review additional tests with a blind reader

- **Status**: Accepted
- **Date**: 2026-12-31
- **Related**: [Release allocation](0288-allocate-independent-rechecks-across-a-pinned-release.md), [reader isolation](0289-deliver-one-reviewed-fact-to-named-readers.md), [reviewed controls](0291-bind-job-controls-to-the-displayed-operation.md), [priority](0294-reorder-ready-sections-within-a-release-rotation.md), [local operation](../standards/architectural-principles.md#3-local-first-by-default)

## Context

An operator may want to compare test measurements during an active
release and obtain an independent check without telling either reader
what others found. The [release selector](../reference/contracts/delegation-io.md#release-selection)
assigns rechecks in response to differences. That selection itself can
reveal a finding. Changing its inventory also affects other sections.

## Decision

We will support one explicitly offered addition in a separate live
release profile. The root pins one extra set of test measurements
before any opinions. Fix a neutral brief and the relative order of
the two readings then. Neither depends on any verdict. The root can
offer the whole set for two fresh readings or leave it out.
Initial review discloses the local material, the
extra reservation and its impact on the budget and deadline. Reserve
capacity within the existing limits and check the expanded route. The
first approval authorizes only the original assignments. An ordinary
release cannot acquire a new recipient or silently grow.

Keep new starts paused for the change. Let earlier readers settle.
The operator can inspect or cancel a provisional difference during
settlement. A delivery invalidates that preview. Refresh and confirm
the entire current difference separately after readers settle.
Require the same live owner, revision, sources, balance, destination,
limits and a feasible close. A stale decision, denial or closure
cannot activate either reader. Keep inspection and cancellation local.
Accept once with no active reader. Advance the plan generation. Keep
the old assignments, receipts, allocation order, charges and all
holds. Resume separately. Retire unused capacity when admission closes.

Check the same originals twice, independently of any answer. Give
both readers only the same neutral comparison task and access to the
five pinned inputs. Never send progress, peer labels, a selection
reason, previous results or a chat transcript. Preserve separate
identities through verification, including after a missing read.
Treat both as required once accepted. Neither can discharge a targeted
check. The added pair stands outside the original candidate set.
Require two verified readings of the same data for this finding.
Keep a confirmed difference visible. It needs no third reading.
Either a gap or a disagreement blocks full completion. Keep the
original replacement limit, shared governor, fair service and expiry.
End eligibility on loss of the reviewed authority.
No conversion to a saved review or a new permission after restart.

We considered borrowing an unused recheck. Its availability depends
on the earlier results and it can still be needed by another section.
We also considered an unrestricted edit during dispatch. It would
require reassigning active reservations and revalidating every prior
selection. The bounded addition leaves those selections intact.

## Consequences

### Positive

Both chat hosts can show exactly what will change. A refusal leaves
the original review available. Earlier decisions remain attributable
to their own generation.

### Negative

Capacity can stay reserved for an addition the operator declines.
Disclose the hold before launch and release it on closing eligibility.
Waiting for readers costs time. Show the remaining time and refuse
a late addition. Keep stored reviews on their existing fixed manifest.
Two fresh sessions on the same route can share a model error. This
control demonstrates information isolation alone.

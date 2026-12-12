# Provider selection, execution and recovery

```mermaid
flowchart TD
  I["Effective plan and local selections"] --> C["Resolve one entry for one operation"]
  V["One revision of local evidence"] --> C
  C -->|unavailable or ambiguous| R["Explain and repair"]
  C -->|qualified| Q["Measure exact request and quote"]
  Q --> A["Reserve when required and record pending attempt"]
  A --> F{"Still authorized?"}
  F -->|no| N["Release proven unsent exposure"]
  F -->|yes| S["Start once on the selected transport"]
  S --> D["Record outcome and settle available evidence"]
  D -->|known safe to progress| C
  D -->|accepted job| J["Recover original job only"]
  D -->|unknown| U["Hold and explain"]
  D -->|complete| H["Retain receipt"]
```

**Target design · 2026-12-12.** This is the execution part of the
[delivery plan](provider-model-redesign.md#delivery-sequence).
[ADR-0210](../../../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md)
and [ADR-0211](../../../decisions/0211-send-once-and-recover-by-operation-outcome.md)
record the decisions. Existing implementations retain their gates until each transition qualifies.
The labels H1–H10 and M1–M6 refer to the [review disposition](provider-model-redesign.md#review-disposition).

## One binding for each plan entry

**H1.** Keep the [portable agent](../../../reference/contracts/agent-yaml-spec.md)
and [workflow](../../../reference/contracts/workflow-yaml-spec.md) grammar.
Use the following order in chat, workers, workflow preflight and live calls.

1. **Expand intent once.** Apply the effective node override first. Use the
   owning agent instance or node path in the immutable plan revision and
   distinguish primary from each ordered fallback position. Check the
   exact expected pair at each position. The position alone is insufficient
   after edits. Scope parallel worker instances independently.
2. **Resolve the local target.** Load a matching recorded choice first.
   Recheck its origin, registration, route identity and protocol. A missing,
   changed or retired pin requires repair. For unbound work follow the
   [selection order](../../../reference/shared-core/provider-and-model-resolution.md#selection-order).
   A fresh chat may use its scoped default. For an ordinary unbound built-in in portable YAML, retain the legacy
   protocol even when a named route is also approved. Test both interactive
   and headless use with a newly authored file. For other authored references with
   several approved deployments, the operator chooses a route for that
   entry in local preflight. A generated catalog reference still needs
   exactly one current approved deployment under
   [ADR-0209](../../../decisions/0209-chat-drafting-can-use-a-qualified-catalog-connection.md).
   Neither preflight choice nor chat default resolves that ambiguity.
3. **Persist the selection at the scope the person chose.** Store the
   association with the operator's plan, outside project YAML. Headless
   execution reads an already reviewed association for the same revision
   or returns the specific node, role, position, requested pair and repair
   through the existing command error policy. The repair is to review
   that occurrence in local preflight and retry the same revision. An
   approved noninteractive provisioning path can supply an equivalent
   operator association. A project cannot supply one. Count approved targets before volatile readiness. Account
   exclusion, a price change or a temporary failure cannot break a tie.
   Reverse those conditions in draft, save and headless fixtures.
4. **Prepare each send independently.** Use the entry for the candidate
   lookup, controls, quote, reservation and receipt. A retry keeps its
   entry and receives a fresh attempt identity. A fallback uses its own
   entry. Keep any shared quota group explicit. Display the requested
   choice and actual winner separately. One fallback success never edits
   a default, pending primary or authored plan.
5. **Reopen or export.** A checkpoint restores the frozen plan and ordered
   budgets. A reseat creates a fresh primary plan under
   [ADR-0059](../../../decisions/0059-cli-mid-session-model-reseat.md).
   An edited plan requires a fresh comparison. Show which bindings need
   review. Export previews the effective portable references, identifies
   local distinctions the export loses and leaves local authority behind.
   Never synthesize a fallback list from attempt history. When a legacy
   list cannot pass today's authoring rules, keep history readable and
   require an explicit edit before exporting a valid new definition.

**Example.** A node override changes its primary to the same pair as
fallback 1. The operator binds primary to Responses and fallback 1 to
Chat Completions. Both must independently support this request. A safe
advance selects the second quote and protocol. A tool requirement only
the first can meet makes the second ineligible. A fresh author still
cannot repeat the same pair *within* the fallback list. An old snapshot
with repeats and budgets 1 and 3 retains both. Do not let entry movement
reset retry, cooldown or broken-deployment state.

## Reader and writer transition

**H2.** Ship readers before writers. Keep old pairs on their known legacy
path. A legacy custom URL remains subject to fresh approval during migration.
An explicit review shows the old and new destination, protocol, controls,
tool behavior and price basis. Routeless authored built-ins keep the legacy protocol, including files created after the pilot. Named routes require a reviewed local binding. Only successful confirmation writes a new
choice. There is no automatic conversion of all official models to Responses.

| Artifact | Selected transition | Failure behavior |
|---|---|---|
| Saved chat and its text-only restriction | Move the executable snapshot into a protected versioned record and atomically clear the nullable legacy snapshot. Compatible readers can inspect history and must refuse resume without the snapshot. The [published reader exercise](provider-model-evidence.md#predecessor-session-readers) found that 0.1.1 already fails to load a full transcript after migration 0009. Preserve metadata access and require a compatible reader for transcript inspection. The published 0.1.1 reader strips unknown context fields, including an entire deployment. Cover the session selection, restriction and ordered fallback associations in the same revision. Publish it with the session update in one transaction. | An unknown variant must fail before building a runnable session. Reject stale session appends and replacement of protected selection state in storage. A new optional sibling that can be stripped is forbidden. |
| Operator default | Extend the validated deployment setting used by the [typed configuration writer](../../../reference/contracts/config-spec.md). Replace the coupled choice atomically under the existing writer lock and expected file revision. No executable legacy mirror. | Refuse an unsupported choice before falling through to another default. A stale edit reloads current settings. If a predecessor ignores the required setting or can overwrite it, leave that scope disabled for new routes. |
| Project preference and local plan bindings | Use a versioned choice in the operator store under project identity and revision. Protect writes with a storage-enforced revision check including deletion and replacement. No project-supplied authorization. | No representation as a routeless pair. A conflicted project or changed plan returns to review. A one-shot choice remains transient. |
| Run, checkpoint, accepted job and ledger | Retain the existing profile barrier, lease, transaction guards and immutable usage identity. Require a compatible new profile before writing meaning the old one cannot express. | No reinterpretation of legacy jobs, no backfill of guessed selections and no downgrade of a held run. |

The [database reference](../../../reference/shared-core/database-schema.md)
owns the concrete storage changes. For guarded SQLite writes require a
transactional transition that an old insert, update, replace, delete or
cascade cannot perform. A reader-side version check alone cannot protect
against an already open writer. Keep profile-specific
[ADR-0196](../../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md)
guards. A process with an old in-memory plan cannot be recalled by a file
edit. Drain incompatible active owners before conversion. Where concurrent
access cannot be excluded or fenced, leave the affected write path off.
Never disable an entire old history reader merely to enable one new scope.

**Release exercise per artifact.** Use the last published reader where
that artifact exists, the immutable development predecessor and the
candidate against copies of the same operator home. Start a second old
process before migration. Interrupt before commit, after commit and during
startup recovery. Attempt open, send, resume, clear, overwrite and delete
from old and new clients. Require no incompatible dispatch, no missing pin,
no clobbered restriction and unchanged totals by owner and unit. Use a minimal old-compatible agent as a control for both a route change
and a text-only restriction. Exercise a fresh legacy command against the
same portable file and an unreadable project store. Older commands do
not consume new local associations. Require profile isolation where
they cannot be prevented from acting on a different default. Record
which old artifacts never existed. Revert an uncommitted migration by
transaction rollback. After a new choice commits, disable affected new
admissions and repair forward. Restoring an old reader is permitted only
where interpretation and authority are still identical.

## Activation by consumer

**M6.** The CLI host supplies one read-only support view for the installed
build, operation, entry point, protocol implementation and qualified
profile. An affirmative result requires both executable client support
and applicable local evidence. A publisher can supply facts only. A
feature switch may narrow activation. It cannot manufacture qualification.

| State | What the operator sees | Real execution |
|---|---|---|
| Existing path | Actual legacy protocol and constraints. Show a published alternative separately. | Only the existing qualified path. |
| Comparing | Same effective path. Differences are local qualification evidence. | Old path only. Pure comparison reads the same snapshot without credentials, reservation or second request. |
| Activated | Active path for this operation, including required controls and readiness. | One new owner. Existing legacy selections keep their own explicit compatibility path. |
| Suspended | Reason, last known choice and repair. Preserve in-flight progress. | No new sends on the suspended combination. Recover identified outstanding work under its original rules. |

Use separate entries for chat, one-shot, probes, compaction, reviewer,
draft and sample, worker, workflow, media submission and job status.
A local explanation uses the actual caller's entry. An offline listing
without a concrete request reports conditional eligibility. Only the
measured request can establish fit. Changing activation invalidates
previews and pending starts. A paused Responses route never silently
becomes Chat Completions.

## One disposition per send

**H3 and H5.** The core owns the logical operation and ordered plan.
The LLM layer classifies transport evidence. The host owns final admission
and the existing accounting transaction. Keep the enclosing turn, node or
diagnostic operation, entry and actual send distinguishable. Count every
transport start, including an adapter compatibility retry. One logical
request can have several explicitly admitted sends.

1. Resolve the selected entry for the current operation. Prepare the
   exact immutable request, apply grants, measure it and derive a quote
   with the same profile. Reject a strict cap without enforceable evidence.
   Preserve [uncapped BYOK](../../../decisions/0208-provider-account-limits-govern-uncapped-byok.md).
2. Record the attempt with its owner and applicable reservation before
   allowing a start. For a potentially paid diagnostic, use a standalone
   operation owned by the operator under the selected connection. Expose
   it in Usage even if setup later closes. No fake chat or workflow is
   created. The [connection flow](provider-model-journeys.md#connection-checks-and-billing)
   specifies how the operator initiates it.
3. Recheck binding, recipient, operation, activation, proof, price, policy,
   cancellation and remaining deadline at the guarded start. Consume
   permission once. Keep network waits outside database transactions.
   If the final check fails, release only proven unsent exposure.
   A crash in the gap between recording possible dispatch and receiving
   trustworthy evidence leaves an uncertain attempt.
4. Record terminal evidence against the original identity. Settle exactly
   once in the original unit. A repeated identical receipt is idempotent.
   Conflicting evidence requires reconciliation. A failure to persist
   after a call cannot trigger another call. A later status observation
   can resolve uncertainty without a second generation.

Apply the following rules in order. Record outcome and costs even when
cancellation prevents the user from waiting. No adapter, enclosing node,
worker supervisor or restart path gets a separate retry decision.

| Evidence | Disposition | Required transport observation |
|---|---|---|
| Aborted before start, invalid selection or failed local admission | Stop the rejected operation. Release proven unsent exposure. A separately authorized candidate may be evaluated only where policy permits. | Zero starts for the refused request. |
| Accepted durable job | Retain ownership and use the [job recovery path](#accepted-jobs-and-mixed-resume). | One submission. No resubmission from a poll. |
| Known completion, including eligible uncapped success without a price | Preserve output, meter evidence and available charge. Display any accounting gap. | No repeat to obtain a price, a missing counter or a lost local acknowledgement. |
| Possible dispatch with unresolved outcome or unresolved governed exposure that bars progress | Stop automatic progression. Keep pending exposure, evidence and an explicit remedy. | A starts once. Zero fallback, node retry or restart generation. A status read is counted separately. |
| Proven refreshable pre-content authentication refusal with no uncertain outcome | Allow the existing single refresh exception within the same approved recipient. Recheck authorization on success. Refusal or failure stops. A binding change cannot replenish this allowance. | At most one refresh for the affected target in this chain. No fallback on fatal authentication failure. |
| Cancellation, committed output, permanent refusal, exhausted quota or fatal bad request | Preserve any partial output and usage. Surface the matching reason. | No automatic fresh generation. |
| Known safe pre-content protocol failure | Mark that deployment and implementation unusable for this logical request. Advance past entries resolving to the same broken target. Keep original authored budgets in history. | Zero repeat on A. At most one first start on an independently admitted distinct B, subject to B's own policy. |
| Qualified tuning rejection before processing | Rebuild only an explicitly droppable control under existing policy. Require a proven safe refusal, fresh admission and remaining budget. A required tool or explicit effort cannot be discarded to make the retry succeed. | Count starts and usage separately. |
| Other classified retryable failure known safe to progress | Apply existing deadline, quota group, backoff, refresh and attempt bounds. Every new send re-enters admission. | Observe separate starts, owners, results and charges. No SDK or adapter retry outside this boundary. |

A protocol label alone proves no outcome. Test two terminal chunks without
content after an accepted request and without conclusive accounting. Expect
the uncertain row. Test an empty EOF separately as transport failure. Use
a proven safe refusal as the positive advancement control. Repeat across
native, capped and provider-managed cases, with an eligible fallback,
a duplicate deployment, a retrying workflow node and a restart. A deliberate
new request after ambiguity must disclose that the first request may have
run. Never clear its exposure merely because the person asked again.

[ADR-0170](../../../decisions/0170-waiting-messages-form-one-follow-up-turn.md)
releases a queued group as new work after an ordinary stop or completion.
Pause automatic release on ambiguous dispatch or a changed recipient.
Preserve the group and the unsent draft. Show the unresolved attempt
and require fresh confirmation of the next recipient. Test both hosts
with composer Esc, normal completion, a changed binding and a held group.

## Continuation and input media

**H4.** The core owns an interaction spanning tool rounds. The adapter
owns the opaque continuation in a bounded in-memory store for that
interaction. Preserve the issuer and store for compatible rounds even
when a fresh attempt and abort signal are created. An adapter rebuilt
without that owner cannot claim compatibility. Keep opaque bytes inside
the [LLM seam](../../../reference/shared-core/llm-provider-seam.md).
A continuity handle conveys no authority to send.

- Reuse requires the same interaction, issuer, recipient, route,
  credential binding revision, account scope and compatible protocol
  implementation. Apply the existing [reasoning](../../../decisions/0039-same-provider-reasoning-replay.md)
  and [part-specific signature](../../../decisions/0090-a-continuation-token-rides-the-part-it-belongs-to.md)
  restrictions as well. Preserve original part order and tool call IDs.
  Discard optional incompatible parts only where the qualified profile
  allows omission. Missing mandatory state stops before I/O.
- On an incompatible hop invalidate the previous continuation. Returning
  to A after B cannot resurrect A's old state. Close on terminal result,
  cancellation, expiry or rotation. If a tool already ran, retain its
  permitted effect evidence. Never execute it again to reconstruct context.
  An in-memory result can proceed only in the same compatible interaction.
- Resolve a durable input handle for the actual destination using
  [ADR-0043](../../../decisions/0043-media-egress-failover-rematerialization-ssrf.md).
  Scope the temporary cache by handle, eligible recipient, account binding,
  protocol and interaction. Re-materialize on incompatible changes, expiry
  or loss of issuer. Preserve the byte-free cache rule. An upload with
  its own cost or disclosure needs its own authorization. A failed
  preparation cannot fall back to another account's reference.
- After restart follow [effect history](../../../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md)
  and [interruption rules](../../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md).
  Distinguish a durable interrupted turn from a crash remnant. Show only
  recoverable evidence and offer an explicit new turn. No new persistence
  of tool results or opaque continuations.

**Proof.** Exercise a successful second tool round with a new per-send
signal, a replacement adapter without the issuer, A → B → A, key
rotation while a result waits, a failed media preparation and process
death after a side effect. Inspect exact transport inputs in synthetic
fixtures. One real tool effect, no foreign input reference and zero
continuations missing required state may reach the wire.

## Accepted jobs and mixed resume

**H10.** Reconstruct the checkpoint under the existing lease. Partition
work into terminal nodes, accepted jobs, ambiguous submissions and fresh
work before evaluating current generation capabilities. Follow
[ADR-0195](../../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md)
and [ADR-0196](../../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md).
This design grants no additional run profile.

| State | Action |
|---|---|
| Previously accepted job with proof | Resolve its original target, compatible account and job from immutable evidence. Authorize the requested status or cancel operation separately. Preserve deadline and frozen basis, collect once and persist the result under the original owner. |
| Legacy job lacks proof or status access has changed | Park recovery and show what is missing. Never look up today's provider default, silently rebind or infer that the job was never submitted. |
| Submission outcome unknown | Preserve uncertain exposure. Offer a qualified independent status lookup where possible. No submission retry. |
| Lost job or elapsed deadline | Stop polling under the recorded deadline. Reconcile existing exposure. A replacement is a new paid operation requiring fresh authorization. |
| Future work blocked | Keep protected suspension, explicit reinspection and abandonment rules for qualified profiles. Preserve the result of independent authorized recovery. |

**Proof.** Reopen one run with an accepted pending result and a new node
whose route was withdrawn. Recover the first where status remains
authorized, leave the second parked and repeat resume. Count one original
submission, one settlement, no duplicate result and zero starts for the
blocked node. Repeat with insufficient legacy identity, an expired
deadline and an actual predecessor binary.

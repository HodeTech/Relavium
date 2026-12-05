# ADR-0195: Workflow resume retains the admitted execution contract

- **Status**: Accepted
- **Date**: 2026-12-05
- **Related**: [ADR-0044](0044-media-access-governance-read-media-save-to-cost.md), [ADR-0045](0045-async-media-job-loop-poll-checkpoint-resume-cancel.md), [ADR-0058](0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0071](0071-models-dev-as-the-model-metadata-source.md), [ADR-0075](0075-fail-closed-resume-on-an-unreadable-event-log.md), [ADR-0083](0083-input-admission-and-a-resume-that-verifies-its-own-identity.md), [ADR-0094](0094-a-tool-grant-is-checked-when-the-plan-is-built.md), [ADR-0097](0097-a-budget-approval-is-an-allowance-not-an-exemption.md), [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [workflow YAML](../reference/contracts/workflow-yaml-spec.md), [database contract](../reference/shared-core/database-schema.md), [MVP-6 record](../roadmap/phases/mvp-6/implementation-log.md).

## Context

MVP-6 fresh workflow preparation uses candidate-aware catalog admission
(effective inline model, overrides and fallback chain). Cross-process gate
resume still reads *every* snapshot using pre-MVP-6 explicit-node modality
compatibility, even snapshots created by the fresh candidate-aware path. This
can refuse a supported fallback or fail to recheck an inherited model.
Preflight before MCP augmentation cannot establish admission of the exact
augmented graph. Custom endpoint classification must also agree with runtime
routing. These are distinct from replaying an already accepted paid job.

Frozen graph bytes are already used for resume identity. Neither graph
schema/version, timestamps nor current installed CLI version establish the
admission contract. Existing historical runs must remain readable. In addition,
ADR-0194 private runs cannot legitimately resume in the resumer's cwd or
acquire more authority from changed current configuration. A row-only
additive marker is invisible to a previous executable's stored-event reader.

## Decision

**Record the admitted execution contract as independent, durable host
metadata, and enforce that contract on resume before new commitment.
Distinguish new dispatch from recovering already accepted work.**

### A. Attest exact effective admission

> Amended 2026-12-05 by [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md):
> the all-fresh-producer rollout is temporarily staged by qualified admission
> profile and producer. Version 1 is the staging contract and remains
> dispatch-disabled; version 2 identifies the initial reviewed, tool-free
> text/data profile exclusively. Later profiles require distinct versions
> and qualification; the original final all-producer obligation remains.

Add a nullable, persisted-only integer `catalog_admission_version` field to
the durable RunRow by additive migration: NULL for historical unmarked runs,
1 for the candidate-aware contract defined here. It is not authored YAML,
logical RunSchema or CLI JSON. Leave all original snapshots, identities,
input and event bytes intact. Arm typed one-run creation only after final
candidate-aware preflight of the **exact frozen effective graph** including
any authorized MCP augmentation, with the same route/tool facts used by
runtime preparation. Keep early no-service structural/admission checks.
Opening a database is not evidence of successful admission. All fresh
supported CLI creation paths (shell, Home, private and generated workflow
launch, including saved/library launch) must persist the marker alongside
the run and snapshot atomically. Non-CLI/injected paths lacking proof may
remain historical; a private/generated CLI launch cannot use that exception.
No post-hoc UPDATE, timestamp heuristic or backfill.

| Persisted marker | Dispatching resume |
| --- | --- |
| NULL, with no newer state-bearing admission record | Historical explicit-node compatibility only. |
| 1 | Candidate-aware policy in this decision. |
| Recognized prior version in a future reader | Its own explicitly supported policy, otherwise refuse; never silently reinterpret as current or legacy. |
| Unknown non-null value or mismatched/missing required metadata | Refuse with actionable version/recovery reason. |

### B. Preserve approved workspace, authority and route

For new private/generated workflows, include durable, host-owned authority
binding in creation alongside the marker and snapshot: source/provenance
identity, exact admitted definition, original canonical execution workspace
and directory identity (plus project identity if any), sandboxed scope,
approved tool grant ceiling, and root identities/ceilings. This is an upper
bound and identity proof, not a persisted grant, remembered command
approval or persisted TOML. No credentials or raw secret values. Record
the bounded non-authorizing route identities/contract needed to identify
the approved candidates as well. Revalidate fresh invocation grants,
original workspace and current config/policy at the original location;
never substitute the resumer's cwd, infer a root from private storage or
widen the originally approved ceiling. Scope loss, missing/retargeted
root or changed identity refuses dispatch before gate commitment; require
explicit current reinspection within the original binding or, for changed
identity/definition, a fresh reviewed run. Material route, scope or grant
change cannot silently reauthorize a parked run. Apply existing protected
path floors and generated restrictions even after save, reopen or restart.

Fresh admission, dispatch and resume must share one resolved provider/model/
endpoint-kind and endpoint identity capability projection. Official catalog
data cannot establish the capability of an arbitrary custom endpoint with
the same provider/model labels; unknown is not evidence of support.
Respect existing eligible custom chat routes without inferring official
generative/tool/modality support. A generative route requires verification;
do not silently switch a verified chat route to a media generator.
Bind accepted paid jobs to their original verified route with provider,
model, opaque job identity and credential-source/account binding sufficient
to verify continuation without storing credentials. A missing or changed
route/account refuses reattachment with recovery instructions; never poll
an unrelated endpoint or substitute another provider. Reuse the existing
host provider resolver, cost governor and egress floor.

### C. Resume admission follows the checkpoint

> Amended 2026-12-05 by [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md):
> catalog-blocked new work requires a distinct durable protected suspension
> with original attempt/deadline, explicit continue/reinspect and confirmed
> abandonment without dispatch. Existing historical media recovery remains
> conditional on sufficient original identity; marked paid-job qualification
> is separate and remains owed.

For a marked run, reconstruct authoritative checkpoint under the existing
lease and verify the immutable graph/inputs/authority identity. Do not
require current model capabilities for nodes already terminal in the
checkpoint or a provider job already accepted and awaiting its result.
Reattach under ADR-0045 to that recorded route and job, including its frozen
cost basis, without a new generation, retry or fallback. Keep the original
deadline/cancellation and accounting semantics. In a mixed resume, recover
already accepted work independently; a catalog refusal for future work
does not discard or prevent collecting an authorized pending result. Preserve
the durable result and parked remainder. A retry after timeout or lost job
is **new** paid dispatch, never a continuation exemption.

Apply candidate-aware admission against the frozen effective graph and
current exact route/tool facts to new runnable calls and retries, including
inherited model, node override and ordered fallback. Recheck at the actual
dispatch boundary as future nodes become runnable, before provider request,
MCP effect or expenditure; where a gate answer commits new dispatch
precheck the newly enabled work before that answer is committed. A later
capability loss blocks only the affected new work, leaving recoverable
state parked and giving a visible remedy: restore the supported route and
approved scope, or start a new run with a revised reviewed definition.
Do not mutate the frozen snapshot or mark the refused run failed merely
because resume is unavailable. Use authoritative checkpoint distinctions;
uncertain job/gate state refuses rather than assuming work never began.

Precheck all known locally resolvable refusals — metadata/version,
checkpoint, original location/authority and new-dispatch capability —
before resolving secret inputs, keys, engine/provider wiring or MCP
connections. Only the services necessary for the authorized leg can then
be constructed. Preserve the non-dispatching budget-rejection path, even
for unsupported admission versions where strict replay can prove that the
rejection is safe; do not bypass strict replay/lease/identity to reject
spend. It neither reattaches nor dispatches. In-process gate answers use
their already owned live engine and preserve the dispatch checks.

Historical unmarked snapshots retain explicit-node modality compatibility,
including the provider-less historical lookup where applicable. A known
fallback may satisfy an explicit node only when that *same verified
candidate* supports the required modalities and granted tools; do not
combine features across candidates or infer support from missing metadata.
Do not add a fallback path to generative primaries, widen tool authority
or retrospectively bind inherited modality declarations that were unbound.
Historical paid-job recovery remains under ADR-0045 without inventing route
provenance; when existing identity cannot support safe continuation, refuse
rather than guess.

### D. Downgrade boundary

> Amended 2026-12-05 by [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md):
> strict replay alone cannot protect a suspended run from tolerant older
> reconciliation. Require database-enforced hold and explicit fenced
> transitions plus actual predecessor mutation-refusal evidence (including
> an already-open connection after lease expiry), and prove first-profile
> readers reject later contract versions before dispatch/gate commitment.
> Require D64's separate security sitting before each activation.

> Amended 2026-12-05 (initial publication ordering): the run/snapshot/row
> marker remain atomic with `run:started`. The existing lease can only be
> acquired after that row exists. Persist the contiguous version-only
> `run:admission_contract` as the first owned durable event (sequence 1),
> before scheduling, egress or any park. This replaces the same-transaction
> event requirement in D: a starter-only prefix is running, non-resumable
> even for the predecessor, and may be reconciled but never dispatches.
> Current replay refuses a missing or mismatched barrier; the store refuses
> nonterminal progression until it is durable. Test interrupted startup and
> the actual predecessor at a resumable prefix. No synthetic rows, negative
> sequence or weakened lease/replay rule.

An additive row marker by itself cannot protect a predecessor reader.
Apply ADR-0075's existing strict replay boundary to a new state-bearing
admission event, `run:admission_contract`, containing the version only
(the normal public run-event envelope, no private authority or secret data).
Commit it durably immediately after `run:started`, before scheduling, egress
or any park. Persist the run, frozen snapshot and row marker with the started
record, and include the contiguous admission event in the same initial
publication transaction so a crash cannot expose a resumable prefix without
the barrier. Reuse normal ordered append and sequence rules. A required
event/row mismatch refuses. A predecessor with strict replay must reject the unknown event
and release its lease before registration, scheduling, gate or egress;
read-only tolerant history inspection is not a continuation grant.
Prove the boundary against the immutable actual previous CLI executable/
reader and both ordinary and private starts. Use the first qualifying build
implementing this decision as the minimum for continuing marked runs; the
release evidence records its exact version/build. Unsupported older binaries
without strict replay must not open an upgraded operator history for mutation.
For a rollback, stop current owners, leave upgraded history and managed
stores intact, use a separate operator home/history (or an untouched
pre-upgrade backup for inspection of historical data only), and return to
a qualifying build for continuing marked/managed work. No stripping event
rows, marker nulling or snapshot rewriting. This is a cooperating
product-version boundary, not an OS security boundary against arbitrary
old executables or deliberate operator modification of their own files.

Considered applying current whole-graph checks to all stored runs (breaks
legacy compatibility and paid-job recovery), retaining legacy for all
runs (fresh/resume disagree), inferring admission from authored/snapshot
YAML (not host provenance), and a row-only marker (cannot stop a
predecessor from dispatching a newer contract). Rejected each; use durable
host provenance, the established strict replay barrier and leg-aware
admission instead.

## Consequences

### Positive

- New dispatches have the same admission contract before and after restart,
  without losing a verifiable paid continuation to unrelated catalog changes.
- Historical snapshots are readable, and supported old readers fail closed
  on new execution state rather than silently using a weaker admission rule.
- Private review is an auditable upper bound on execution, not a new grant.

### Negative

- Requires additive migration, authoritative replay metadata, dispatch
  admission and route plumbing with focused tests. Update canonical RunRow/
  database contract, event contract, workflow YAML admission reference and
  CLI run/resume references together with implementation. Preserve the
  transactional ownership, budget and exact snapshot boundaries.
- A run can be stranded if the original route/workspace or capability is no
  longer available; leave it recoverable, disclose pending paid work, give
  the restore-or-new-reviewed-run remedy. No automatic authority recovery,
  provider substitution or snapshot mutation.
- Private launch and managed custody in ADR-0194 depend on this increment's
  acceptance, including predecessor and exact effective-graph tests; design
  acceptance alone does not enable either feature.

# ADR-0196: Qualify marked workflow admission by run profile

- **Status**: Accepted
- **Date**: 2026-12-05
- **Amends**: [ADR-0195](0195-workflow-resume-retains-the-admitted-catalog-contract.md) A (temporary staged rollout and version allocation), C (blocked-run recovery) and D (downgrade proof); [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) (launch prerequisite).
- **Related**: [ADR-0036](0036-run-loop-substrate-event-bus-and-execution-host.md), [ADR-0040](0040-node-retry-budget-above-the-chain.md), [ADR-0045](0045-async-media-job-loop-poll-checkpoint-resume-cancel.md), [ADR-0058](0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0075](0075-fail-closed-resume-on-an-unreadable-event-log.md), [ADR-0079](0079-cross-process-run-ownership-lease-and-fencing-token.md), [ADR-0083](0083-input-admission-and-a-resume-that-verifies-its-own-identity.md), [ADR-0094](0094-a-tool-grant-is-checked-when-the-plan-is-built.md), [ADR-0097](0097-a-budget-approval-is-an-allowance-not-an-exemption.md), [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0006](0006-os-keychain-for-api-keys.md), [architectural principles](../standards/architectural-principles.md), [MVP-6 follow-up plan](../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md), [implementation record](../roadmap/phases/mvp-6/implementation-log.md).

## Context

The ADR-0195 additive migration, one-run arming and first-owned-event barrier
are implemented, and the current CLI deliberately does not create marked
production runs yet. An archived `04b5baf1` shared event parser and SQLite
strict reader reject the admission event; the separate persisted row marker
does not supply that protection. This is necessary but insufficient: the
predecessor's interrupted-run discovery deliberately tolerates unknown
events and recognizes only gate/media suspensions. Catalog-blocked work
needs durable suspension and protection from older startup reconciliation.

An accepted asynchronous media job currently records provider, model, job
identity, deadline and frozen cost. The provider resolver also exposes a
value-free credential-source observation (provider-level keychain entry or
environment variable name). Neither independently proves that a changed
credential still belongs to the original provider account. Treating these
labels as proof would violate ADR-0195 B and could lose paid work or poll
an unrelated job.

The [reported text-analysis journey](../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md)
needs neither a media job nor an effectful grant. Its delivery should not
require weakening the media contract or claiming that the full workflow
population has qualified.

A **run admission profile** is a positively proven capability/authority
class of the frozen effective workflow, not an OS confinement profile.
A **producer** is a CLI creation path or surface that attests that profile.
A **marked run** has the required durable row and replay admission event.
**Catalog-blocked** means admitted, nonterminal work for which a new
dispatch cannot proceed under current admission facts; it is not a
human or budget gate and not a pending media job.

## Decision

**Qualify the initial, user-operated text/data profile first and enable
only its independently qualified producers.** This is a temporary
scope amendment, not a second permanent execution policy or an execution
grant. Until the acceptance gates below pass, no marked production
workflow launch is enabled.

### A. Profile and contract identity

The initial marked profile uses the existing ADR-0058/0194 generated-artifact
effect ceiling (`validateGeneratedArtifact`), with a stricter positive
profile-admission check on the exact frozen effective graph and invocation.
Only self-contained, explicitly reviewed workflows for manual execution of
text/structured-data tasks with an explicitly empty effective tool grant
are eligible. Allow inline agents, direct node and input data references,
and only input, agent, parallel, merge (known built-in strategies),
output and human-gate nodes. No authored JavaScript transform/condition.
The generated-artifact ceiling permits selected read-only project tools,
but the initial profile is a strict subset: the current private host
admits no tools, and this rollout does not widen its authority. Read-only
tool grants require independent qualification of a later, separately
versioned profile. Require verified sandboxed scope and original workspace;
missing workspace or grant never widens access. No media
input or output (including inline modalities and `read_media`), secret or
`file_path` input, file output (`save_to`), commands, egress/OS tools, MCP,
`workflow.tools`, external artifact references, `$ref` agents,
`workflow.context`, implicit repository instructions/Skills/Notes, authored
regex/pattern validators or template filters. No implicit context or
background/model-initiated work.

Every effective candidate, including inherited models, overrides and the
entire ordered fallback chain, must be positively verified as an official
chat route with the exact provider/model/endpoint identity and all required
capabilities and effective granted tools. Unknown, unsupported, ambiguous or
custom endpoints are outside this initial profile, even when labels match an
official catalog item; a suitable primary cannot excuse an unsuitable
fallback. The existing permissive candidate-aware validation alone is not a
profile classifier. Use the same host-resolved facts at preflight, fresh and
resumed dispatch, and retry/fallback, with no credential-bearing metadata.
A wider capability class requires its own decision and qualification.

Require the ADR-0194 typed source/receipt for the exact reviewed canonical
bytes and digest, owner, store/root identity, original workspace and
route/effort, under independent visible launch consent; persist the
ADR-0195 B non-authorizing authority binding for that exact graph
(`private_authority_binding_json`). A stale receipt or mismatched material
binding returns to review (or requires a new reviewed run on resume).
Current grants and root identities remain mandatory.

Use distinct durable admission contract versions, not an inferred profile
from the YAML or current executable. Keep ADR-0195's row/first-owned-event
barrier agreement and no-backfill rule. Version 1 is the already implemented
staging contract, not an activated production dispatch profile; retire its
dispatch path without rewriting any records. Version 2 identifies only
this initial text/data contract. Never reuse it for another profile, even
if the same producer is later qualified for a wider capability class.

| Persisted marker and barrier | Dispatching continuation |
| --- | --- |
| NULL with no newer state-bearing admission record | Existing unmarked historical contract. |
| 1 | Staging; refuse dispatch (do not reinterpret as 2 or historical). |
| 2 with matching required binding and event | Only the qualified initial text/data contract. |
| Later version | Explicit own policy in a qualified supporting reader, otherwise refuse. A v2-only reader must refuse before key/secret resolution or a gate commitment for new dispatch. |
| Missing/inconsistent required metadata or unknown version | Refuse; no fallback to legacy. |

Non-dispatching budget rejection remains subject to ADR-0195 C's strict
proof, including for an unsupported version; never use it to bypass
identity, replay, compatibility guard or lease. Canonical wire and storage
contracts belong to [event schema](../reference/contracts/sse-event-schema.md)
and [database schema](../reference/shared-core/database-schema.md), updated
with implementation before activation.

### B. Producer and continuation matrix

| Producer | Initial text/data profile | Media and other effectful profiles |
| --- | --- | --- |
| Reviewed private/generated workflow from attended chat (Home or standalone interactive chat) | First activation after 0a/0b and its Step 1 producer/receipt, generation-security and custody gates. Fresh marked v2; under-lease resume, human/budget gate and blocked-work continuation qualified together. | No new private/generated launch or marked continuation. |
| Ordinary shell and ordinary Home workflow start | Existing unmarked fresh/resume/gate behavior until that producer independently qualifies the text/data contract, including reviewed admission and provenance checks. No new implicit classification or grant. | Existing historical explicit manual launch and resume remain, subject to existing floors and safe identity rules; no new marked launch. |
| Saved/generated project or bundled/personal library workflow | Explicit source selection, same managed provenance and ceiling; no managed shortcut to historical launch. Enable each source's v2 fresh/resume/gate path only after its independent producer qualification and custody/provenance proof. | No new managed launch; ordinary hand-authored project artifacts use the existing explicit path, not a generated/library shortcut. |
| Standalone one-shot agent | Separate ADR-0194 AgentSession launch and result contract; not a workflow marker, workflow gate/resume or child checkpoint. Its own review/ceiling/security evidence required. | Outside this follow-up; no new authority. |

Every supported reader must fail closed for known managed provenance until
its launch qualification is established. Saving, copying, renaming or
reading a known generated entry directly in the shell does not shed the
ceiling. Existing unknown ordinary hand-authored project definitions are
not silently admitted to v2. Test historical unmarked controls independently.

### C. Durable block, explicit recovery and downgrade protection

A rejected new dispatch after start must park in a real, nonterminal
admission-blocked suspension within the existing `paused` run status,
recorded by a dedicated `run:dispatch_blocked` event with a typed reason
and bounded affected-node and next-attempt/deadline evidence. It is not a
fabricated gate or media event and does not introduce a new logical run
status. Preserve the exact frozen graph, invocation
and authority binding, settled outputs and cost, pending gate/budget state,
and node-specific retry state (attempt already consumed, next eligible
attempt and original deadline). Under the existing lease and fenced event
order, publish suspension and its compatibility protection atomically before
releasing ownership. Crash recovery must not expose an unprotected blocked
remainder or lose the original attempt/deadline. Expiry never restarts a
retry or timing allowance.

Require a database-enforced compatibility guard, **not optional**. Derive
the active hold from the durable block/release event history, not a separate
mutable source of truth. SQLite triggers must refuse incompatible run
update/delete or event append/update/delete while held, including terminal
append, derived-row update and outbox replay, even from an already-open
predecessor connection.
A new version row, tolerant discovery filter or app-side check alone is not
sufficient. Only explicit current-contract, leased and fenced transactional
transitions verified against the exact suspension may clear the hold:
verified continuation records `run:dispatch_released` first with the
corresponding state change in the same transaction; abandonment records
release and terminal cancellation atomically. No externally visible release
window. A predecessor's existing generic terminal write cannot clear
the hold. Keep the guard effective across crashes and stale ownership, and prove it
with the actual immutable previous executable, including one connected
before migration, after lease expiry and through startup reconciliation.
Prove v2-only refusal of a later-profile fixture as well, with the actual
v2 executable retained as the predecessor for any later activation.
If this protection cannot be demonstrated, do not activate the profile.
The database and event references own the implemented state, migration and
guard invariants; the full D64 review and separate security sitting are
mandatory before activation.

Expose explicit continue/reinspect under the current original authority:
read-only discovery and all locally resolvable refusals precede
key/secret/provider resolution; pin checkpoint/gate selection under the
lease before any commitment. Precheck work newly enabled by a gate answer
before committing that answer, and test retry/dispatch-time admission and
budget rejection without new dispatch. Restoration may continue exactly
the next admissible attempt with the original deadline; when route or
workspace cannot be restored, a revised definition requires a fresh
reviewed run. Also expose an explicit, independently confirmed **Abandon
run** action from durable blocked-run detail, requiring no model call,
credentials, restored route or usable workspace. Under strict replay and
current fenced ownership, record authoritative cancellation/terminal
settlement while preserving history, paid cost and partial results; release
temporary definition/custody only after durable settlement and dependency
checks. Do not fabricate a successful run or discard history to clear quota.

### D. Staged acceptance and exit

The [follow-up plan](../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md)
owns 0a (shared foundation), 0b (initial profile) and the remaining
0c (read-only-tool, media and other general profiles). 0a/0b plus the producer's Step 1 or
Step 2 gates are required for its activation; do not count later media
acceptance as delivered. Existing unmarked media accounting and recovery
stay under ADR-0045 and ADR-0195 C: continue only where existing identity
suffices for safe recovery, otherwise refuse with a recovery remedy, not
a guessed route/account. New marked paid-job submission and continuation
wait for evidence of original provider route and non-secret account/
credential continuity. Prefer provider-supported stable account identity
and existing credential custody; source labels alone never establish it.
No fallback reattachment, persisted credential value or invented account
provenance.

Record each producer/profile's reviewed revision, exact minimum qualifying
executable/build, actual predecessor and forward-compatibility evidence,
and remaining obligations in the [implementation record](../roadmap/phases/mvp-6/implementation-log.md).
The release evidence records that actual minimum and compatible
separate-home/backup rollback remedy. The canonical CLI artifact/library
custody reference (to be added under `docs/reference/cli/` with
implementation) owns admission disclosure, retention and recovery, with
links from [CLI commands](../reference/cli/commands.md),
[chat](../reference/cli/chat-session.md) and the database inventory.
Before enabling a producer, land those references and disclose in its
review, launch and blocked detail what qualified, what remains legacy or
unavailable, and the restore/new-run/abandon remedy.

The temporary rollout ends only when remaining ADR-0195 media and general
workflow profiles and all fresh producers have independently met their
applicable full acceptance, compatibility/security gates and minimum-build
evidence, and the maintainer accepts that close-out. Then the temporary
rollout restriction ends and ADR-0195 A applies across all supported fresh
producers; each admission version still has its own immutable meaning.
Do not claim general resume, media or the follow-up complete while those
gates remain open.

Considered qualifying all profiles before the first private launch
(rejected for this staged rollout because it couples benign text delivery
to media account proof); marking all immediately (rejected because
unverified routes and predecessor mutation are real gaps); using an
existing human gate or fabricated media job (rejected because it misstates
the frozen execution and can lose retry semantics); and relying only on
the strict replay event (rejected because tolerant reconciliation also
writes). None permits skipping the safeguards for a profile that is
enabled.

## Consequences

### Positive

- Benign user-reviewed text/data work can qualify independently without
  weakening media recovery or granting other effects.
- Version identity and the protected durable block support explicit recovery
  or confirmed abandonment without losing history or spending again.
- Producer-specific evidence and disclosure make the extent of actually
  qualified behavior auditable.

### Negative

- Marked and historical paths coexist temporarily; test both on every
  relevant producer and preserve managed provenance rather than letting
  a generated entry escape its ceiling.
- Profile classification and compatibility guards add security-critical
  code and migration complexity; require positive candidate/grant proof,
  database enforcement, actual prior executables and D64 security review.
- Initial qualification may be confused with general support; record
  separate scope, minimum build and deferred profile gates, with no general
  completion claim before their accepted close-out.
- A text result can still be deceptive or prompt-injected; display as
  untrusted data and retain ADR-0194's projection/attachment boundaries.
  A lost route may strand work; provide the no-dispatch abandonment remedy.
- No new runtime dependency or credential-bearing persistence is approved
  by this decision.

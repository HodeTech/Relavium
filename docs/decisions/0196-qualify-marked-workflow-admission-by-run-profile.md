# ADR-0196: Qualify marked workflow admission by run profile

**Status**: Proposed
**Date**: 2026-12-05
**Related**: [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md),
[ADR-0195](0195-workflow-resume-retains-the-admitted-catalog-contract.md),
[ADR-0045](0045-async-media-job-loop-poll-checkpoint-resume-cancel.md),
[ADR-0006](0006-os-keychain-for-api-keys.md),
[architectural principles](../standards/architectural-principles.md)

## Context

The ADR-0195 additive migration, one-run arming and first-owned-event barrier
are implemented, and the current CLI deliberately does not create marked
production runs yet. An archived `04b5baf1` shared schema and SQLite strict
reader reject the current marker. That is necessary but not the full downgrade
proof: the predecessor's interrupted-run discovery deliberately tolerates
unknown events and recognizes only existing gate/media suspensions. A future
catalog-blocked-only remainder needs a durable state and a corresponding
protection against older startup reconciliation.

An accepted asynchronous media job currently records provider, model, job
identity, deadline and frozen cost. The provider resolver also exposes a
value-free credential-source observation (keychain slot or environment
variable name). Neither independently proves that a changed credential still
belongs to the original provider account. Treating these labels as proof would
violate ADR-0195 B and could make an unsafe request or lose already paid work.

The ordinary Turkish PR-description workflow has neither an asynchronous
media job nor an effectful grant. Its delivery should not require weakening
the media contract or pretending that the full workflow population has been
qualified.

## Decision

**Proposed: qualify an initial text/data profile independently**, then qualify
the remaining profiles against the same final ADR-0195 contract. This is an
explicit temporary scope amendment to ADR-0195 A's all-fresh-producer rollout,
not a permanent alternative execution policy.

- The initial marked profile consists of self-contained, explicitly
  user-reviewed text/data workflows; all effective model candidates must be
  verified chat routes and the host must prove the narrower sandboxed grant
  and original workspace binding. No media generation, external references,
  command execution, MCP or other effectful authority. Private launches are
  read-only data processing and require the independent user confirmation
  from ADR-0194. A route or capability change cannot widen the profile.
- Until that profile has qualified the actual scheduler admission and
  continuation, private launch stays unavailable. Qualify refusal before
  secret/key resolution, exact under-lease gate selection, retry and
  dispatch-time admission, and budget rejection without new dispatch.
  Catalog-blocked work must have real durable suspension state (no fabricated
  gate or job), preserve output/attempt/deadline data and support explicit
  continuation. Before activating any marked profile with that state, prove
  against the immutable predecessor executable/reader that startup
  reconciliation cannot terminally settle it and that an incompatible
  continuation cannot dispatch. If required, use a database-enforced
  compatibility guard with an explicit current-version transition, covered
  by a separate review; never rely only on an app-side convention.
- Existing ordinary workflow launch and historical resume outside the
  qualified profile remain on their current compatibility behavior. Do not
  label those runs as qualified or broaden their grants. Keep the existing
  paid-job accounting and recovery behavior; new marked paid-job submission
  and continuation are not activated until the original provider route and
  non-secret account/credential continuity can be established. Prefer
  provider-supported stable account identity and existing credential custody.
  Where no proof is supported, refuse marked reattachment with the documented
  recovery remedy; do not invent account identities from source labels or
  persist credential values.
- The final acceptance criteria of ADR-0195 for the general workflow and
  asynchronous media profiles are unchanged. Record profile evidence and
  the actual minimum qualifying build before enabling each producer. This
  proposal does not authorize any new execution by itself.

**Alternative — finish all profiles before enabling any marked producer.**
This is the current approved ADR-0195 rollout and remains the default until
the maintainer accepts a staged scope. It has simpler rollout semantics but
couples the first benign text workflow to media account proof and complete
downgrade acceptance. Neither option permits skipping the safeguards for the
profile that is enabled.

**Rejected — mark all workflows now, treat a keychain/env label as account
proof, or rely on the old strict replay check alone.** These do not establish
the required identity or protect a durable blocked remainder.

## Consequences

The initial profile can be independently tested and reviewed without changing
existing media workflows. The user must be told precisely what is qualified.
There is an additional qualification record and explicit compatibility
boundary; the remaining profiles are still owed and must not be called
complete. No new runtime dependency or credential-bearing persistence is
approved by this decision.

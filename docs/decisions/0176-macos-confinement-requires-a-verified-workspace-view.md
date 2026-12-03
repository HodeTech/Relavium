# ADR-0176: macOS confinement requires a verified workspace view

- **Status**: Accepted
- **Date**: 2026-12-03
- **Partially supersedes**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) §2 and §3 for the macOS automatic filesystem policy, and [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md#9-risks-and-open-decisions) OD-U8-4 for that candidate. ADR-0156 §9 E6 remains an acceptance requirement.
- **Related**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [Linux view decisions](0161-linux-confinement-requires-a-verified-filesystem-view.md), [ADR-0167](0167-macos-confinement-verifies-developer-tool-targets.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md), [preflight evidence](../roadmap/phases/mvp-5/implementation-log.md#macos-workspace-view-preflight)

> **Amended 2026-12-03 by [ADR-0177](0177-macos-confinement-can-qualify-an-isolated-project-volume.md).** A dedicated project volume can qualify through verified filesystem separation. The full clone tracking prerequisite applies to the original APFS route. The private view, checked publication and exact-profile gates apply to both routes.

## Context

Seatbelt filters paths. E6 also requires evidence about hard-linked and cloned
files already present in a working tree. A path exception list and a rule
against creating new links leave the identity of existing entries unresolved.
Moving a command to a private working directory changes relative path lookup.
Its absolute paths continue to name the original files.

The local ARM64 candidate on Darwin 27.0.0, build 26A434, returned an APFS
clone ID for a disposable original and its clone. Both files reported one
link and had distinct inodes. The tested volume reported the full clone
tracking bit as valid and clear. This is a negative capability preflight
for this route. The path and clone controls establish the boundaries of the
proposed mechanism. Qualification of an integrated view is still open.

## Decision

**Qualify macOS automatic confinement only with a verified private workspace
view.** The first candidate uses unprivileged Seatbelt with a host-owned
private directory at a distinct canonical path. Launch the process with the
corresponding directory in that view as its working directory. Grant reads
only to admitted view entries and verified runtime inputs, plus the invocation
scratch. Deny live-worktree access. A workload that needs its original
absolute paths must return a closed denial or be ineligible before launch.
The candidate neither remaps filesystem paths nor rewrites project code,
configuration, shebangs or arbitrary arguments. A privileged remapping
mechanism requires a separate decision. Keep C0 `git_inspect` and other
non-C1 tools outside this candidate.

**Admission.** Bind the source root and entries by descriptor and verify their
volume, type, identity, content and security metadata. Pin runtime dependencies
and prove the prepared view matches admitted inputs with an independent read.
Use an exclusive per-invocation output state and prevent input replacement
between verification and execution. Reject an unknown path, changed file or
unsupported identity, metadata or filesystem. E6 independently requires the
credential alias checks. A normal file byte copy and arbitrary project code
remain outside the alias and content-trust guarantees in ADR-0156 §8.

For the APFS candidate, full clone tracking must be advertised and verified
on the exact local volume class. Use `ATTR_VOL_CAPABILITIES` with its valid
mask and descriptor-bound `fgetattrlist` with `ATTR_CMN_RETURNED_ATTRS` when
evaluating `ATTR_CMNEXT_CLONEID`. A group match is evidence only inside the
proven volume and lifecycle scope. A capability bit and a sample match are
both prerequisites for further evaluation. Require evidence for all admitted
clone states and an account of every allowed source, including the dependency
store. Missing evidence, unreadable protected metadata and unsupported volume
states leave the candidate unavailable. Use the existing native adapter seam
for a verified production query after the proof and a review of its proposed
native scope under ADR-0125. This decision approves the disposable preflight.

**Runtime inputs.** Verify specific system and developer-tool files using
ADR-0167's selection contract. Admit verified read-only dependency roots or
reconstruct them from independently verified package inputs as in [ADR-0166](0166-linux-confinement-verifies-workspace-dependency-inputs.md).
An unresolved alias or pnpm store is ineligible. Use a private home and
scratch for caches. Leave personal `~/.gitconfig`, `~/.npmrc`, credential
stores and workspace `.env` outside the initial read scope. A toolchain that
requires them uses its mode's existing path. The network and process floors
of ADR-0156 apply to confined execution.

**Publication.** Start with a writable private invocation view and allow
checked regular-file creates and replacements under existing directories.
Treat `.git`, `.relavium`, instructions, dependency roots and cache roots
as non-publishable. Admit Git and instruction metadata read-only where needed,
and direct caches to private writable state. Reject deletes, renames, new
directories, links and unsupported metadata changes. Follow [ADR-0164](0164-linux-publication-requires-a-verified-merged-view.md)
for completion, complete plan validation and observation of unchanged entries.
Before mutation, validate the entire plan against the observed source version.
Recheck identity and metadata at each checked write. If a conflict or failure
occurs after a write, stop and retain the existing command journal and its
uncertainty receipt. Return the effects that can be established. Preserve
ADR-0174 and Unit 8 OD-U8-15 semantics for an unasked run. Publication adds no
Undo entry, write mark or grant.

**Command outcomes.** Apply D103 and [OD-U9-39](../roadmap/phases/mvp-5/unit-9-reviewer.md#32-the-auto-arm)
when Unit 9 ships. Keep the existing authority checks on entry.

| Condition | `auto` with current risk acceptance | `ask` and `accept-edits` |
| --- | --- | --- |
| Hard stop or protected command path | Existing stop policy and card where interactive | Existing policy |
| Unavailable profile or ineligible view or runtime | Existing unconfined path | Existing command policy |
| Required setup refuses with proof the workload never started | Run once unconfined with the existing notice | Existing command policy |
| Workload started or its outcome is uncertain | Return the result or uncertainty. No replay | Existing command policy |

**Qualification.** Keep an immutable prepared baseline and an exclusive
invocation view. Reuse the baseline only after revalidating its source,
content, metadata and dependencies. Discard invocation state on completion
and interruption. Require finite entry, byte, descriptor, preparation time
and stale-state cleanup bounds to be recorded from prototype evidence before
integrating. Measure cold preparation, refresh, warm admission plus start,
and publication separately. Keep G3 and the verify-loop wall time limit.
Count only confined matches toward G2 on each exact profile. A refusal or
ineligible workload consumes one of its two allowances only when recorded
with an accepted closed denial under E10. Unconfined completion carries no
passing match. Require all applicable E1–E13 and
G1–G6, including E7 and E11, three times on the same integrated commit under
ADR-0175. Record the filesystem capability and profile. Apply D64's two
independent review rounds and separate security sitting before activation.

**Alternatives considered.** An identity scan of the live tree cannot bind
files over execution. Rebuilding a complete clone for each command adds the
observed preparation cost to every verify invocation. A filesystem snapshot
alone carries the same input eligibility and absolute-path problems. A
privileged helper adds installation and security requirements outside this
increment. Unavailability is the supported outcome if the private view
cannot meet the identity, compatibility or performance requirements.

## Consequences

### Positive

- An activated profile is supported by evidence that binds its filesystem
  inputs to execution and its published effects to the original workspace.
- The local capability control can reject an unsupported profile before a
  production integration or a full qualification run.

### Negative

- Absolute-path workloads and toolchains with unverifiable inputs can be
  ineligible. Test them within the unchanged G2 compatibility budget.
- Large or changing projects can exceed the preparation budget. Measure a
  bounded fresh view and retain unavailability when the limits cannot be met.

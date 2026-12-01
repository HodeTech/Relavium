# ADR-0161: Linux confinement requires a verified filesystem view

- **Status**: Accepted — 2026-12-01. The maintainer approved a measured prototype before full Linux implementation.
- **Date**: 2026-12-01
- **Amends**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) §2–3 and Linux decision OD-U8-4
- **Related**: [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), [ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md), [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md), [architecture principles](../standards/architectural-principles.md)

> **Amended 2026-12-01.** The maintainer accepted [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md). Linux automatic confinement requires verified copy-on-write capability. The ordinary approval policy applies when that capability is unavailable.

> **Amended 2026-12-02.** [ADR-0165](0165-linux-verification-uses-checked-toolchain-runtimes.md) defines the proof for admitting the installed files and helper executables of individual Linux toolchains.

## Context

The integrated candidate starts on the tested macOS runners and on Ubuntu 22.04 x64.
Both default Ubuntu 24.04 GitHub runners report that the system refuses the user
namespace. The [hosted evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-second-independent-review)
also records a separate design finding. A read-only host mount still exposes local
service endpoints. Making individual paths read-only also leaves the filesystem
identity of existing protected objects outside the guarantee. Neither property is
settled by an ordinary startup and write test. The Linux candidate is ineligible
for activation under ADR-0156's required boundary.

The maintainer's D100 ruling preserves explicit and still-valid command approvals.
A release must keep the semantics of the command the person approved. The engine
must stay platform-pure. The Linux user's normal verification tools, workspace
results, and latency are part of the acceptance criteria.

## Decision

**Qualify Linux only with a verified filesystem view that starts without a host
root mount.** The launcher may expose inspected, read-only system or toolchain
roots and the approved workspace inputs. It exposes workspace outputs and scratch
through isolated writable storage. Local service endpoints, credential locations,
operator state, and host process views remain outside the exposed filesystem.
The launcher must refuse an unverified mapping. The existing native adapter is
the seam for checked workspace publication if a staged implementation needs it.

A prototype must demonstrate a private working tree, normal command output and
subsequent file-tool visibility. The host publishes eligible changes against the
observed workspace version, with no effect on protected objects and with existing
conflict and interruption guarantees. If these properties cannot be established
for a workspace or toolchain, use the existing approval path for subsequent calls.
An unresolved publication remains visible, and an effect that may already have
happened requires resolution through the existing journal. Session and Remember
grants, verify-kind approvals, and a human-approved escalation retain their
current semantics.

Keep the Linux candidate behind qualification while this proof is outstanding.
Evaluate the macOS evidence independently against the unchanged acceptance
requirements. Record the supported environment, actual wrapper build and findings
before activation. Keep the normal approval path when the OS refuses isolation.
Linux and macOS still require all of the applicable [Unit 8 gates](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike).

The existing broad host view was considered. Its compatibility advantages do
not establish the required boundary. Maintaining a list of known local service
paths was considered. It cannot prove the absence of endpoints on general-purpose
machines. A new privileged service was considered. It would expand installation,
trust and maintenance obligations and is outside this proposal. A private
workspace view with checked publication is the proposed direction. The proof
must report compatibility, conflicts and performance before any supported mount
profile is selected. Any new runtime dependency or required relaxation of the
existing acceptance criteria needs a separate maintainer decision.

## Consequences

### Positive

- The startup check verifies a narrower, reviewable Linux filesystem authority.
- Qualification follows evidence for the supplying environment and preserves the current approvals during rollout.
- Existing command, journal and disclosure work remains usable across platforms.

### Negative

- Toolchains with runtime files in operator-managed directories need a checked read-only route. Unverified environments keep the existing approval flow.
- A private workspace and checked publication add latency and can encounter concurrent edits. Measure clean and busy trees at the existing thresholds and surface conflicts through the established session workflow.
- The Linux backend requires another implementation and qualification increment before activation. Record its results separately from the integrated smoke test.

> **Clarified 2026-12-01.** Linux admits verified runtime files individually and excludes credential stores within otherwise readable roots. Extra invocation filesystem roots retain ordinary approval until a verified mapping exists. A toolchain-specific refusal uses `auto_unverified_toolchain` when the session still supports confinement. Checked command publication completes the command’s effect without a write mark, verify epoch advance or Undo entry under D100 and [OD-U8-15](../roadmap/phases/mvp-5/unit-8-os-confinement.md#maintainer-rulings).

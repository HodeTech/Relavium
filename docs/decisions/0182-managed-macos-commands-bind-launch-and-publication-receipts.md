# ADR-0182: Managed macOS commands bind launch and publication receipts

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0178](0178-managed-macos-admission-retains-native-descriptors.md) for command launch and output evidence, and [ADR-0181](0181-managed-macos-provisioning-retains-the-checkout-destination.md) for command-view recovery
- **Related**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0167](0167-macos-confinement-verifies-developer-tool-targets.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md), [ADR-0176](0176-macos-confinement-requires-a-verified-workspace-view.md), [ADR-0179](0179-managed-macos-cleanup-targets-a-retained-disk-object.md)

## Context

The host owns an enrolled APFS image and its checked checkout. On local ARM64
Darwin 27.0.0 build 26A434, the managed command candidate ran `awk` in a private
view and published an ordinary new file through the CLI's checked writer.
Twelve paired warm `true` calls on that small checkout added 8.26 ms at p95.
The candidate uses an explicit local evidence gate. Its current system commands
sit outside the ordinary C1 verification classifier. These results leave
ordinary managed Auto dispatch and production qualification open.

Review found two remaining authority boundaries. The host observes the prepared
input tree before starting Seatbelt. The workload needs proof of the directory
it actually enters, the scratch directory it receives, and the exact runtime it
uses. After the child retires, the host observes output and separately prepares
writes. The approved source parent and target identities need to survive that
transition. If one checked write succeeds and a later write or cleanup fails,
the command needs a durable account of the effects it can confirm.

ADR-0178 limits the native adapter to retained project and view admission.
ADR-0181 permits native subprocess and rename operations for enrollment. The
managed command path needs an explicit decision for its launch and output
handoffs. The qualification list remains empty during this work.

## Decision

**Extend the existing private Darwin adapter with two managed-command operations.**

1. **Launch receipt.** The host supplies an active managed admission, an
   invocation-owned command, an approved runtime receipt and the private
   view and scratch descriptors. The scoped launcher confirms the actual
   directory and runtime before issuing its ready receipt. It runs the same
   Seatbelt policy, passes only declared runtime inputs, and joins under the
   existing command owner. The host owns approval, deadlines, environment
   construction, the native process group and the resulting disposition. Keep
   the native operation private to the managed-volume adapter.
2. **Publication receipt.** The retired child's view is observed from the
   admitted directory. Capture each changed file's path, identity, type,
   metadata profile and content version. Validate the entire plan before
   mutation. Carry the admitted parent and expected target presence or
   identity into each existing checked writer preparation. Refuse unfamiliar
   metadata, links, new directories, deletes, renames and protected paths.
   Publish the ordinary file bytes with the existing writer policy.

**Runtime admission.** Verify the executable selected for the ordinary command.
Start with system signed tools and the official Node executable selected by the
operator's invocation when its publisher signature and exact physical identity
are verifiable. Check the runtime's admitted libraries, scripts and dependency
inputs separately before expanding the supported toolchains. Strip ambient
selection overrides and personal configuration from the confined runtime.
Keep C0 Git inspection under its existing read-only contract. Unsupported
requests retain the disposition in ADR-0174.

**Effect and cleanup outcomes.** Record confirmed writes in the existing
command-effect journal. Carry the verified subset and possible later effect
through an interrupted or failed publication. Keep the command result and
cleanup status as separate observations. A verified pre-start failure may take
the existing once-per-call fallback. After dispatch, loss of a result or cleanup
proof preserves uncertainty and stops automatic replay.

**Interrupted views.** Persist the invocation view's operation and ownership
before use. On reopen, resolve only bounded records whose volume, directory,
operation and prior command retirement can be established. Preserve the image,
conflicting paths and unconfirmed effects. Hold custody until the owned work
and any publication record have settled.

No new runtime dependency or privileged service enters this decision. The
host continues to present the current enrollment, Auto risk and ordinary
approval surfaces.

## Verification

- Run the ordinary C1 classification and command host from a disposable
  enrolled chat with a verified runtime. Verify separate cases for a completed
  write, a changed parent or target, rejected output metadata, bounded partial
  publication and a refused launch. Check the authoritatively observed
  command result and cleanup record independently.
- Verify interruption before dispatch, during the command, between checked
  writes and at cleanup. Reopen in a separate process to establish whether
  the precise view and the recorded effects can be reconciled.
- Measure cold preparation, warm validation and dispatch, publication and
  whole verify-loop duration separately. Run the applicable E1–E13 and G1–G6
  checks three times on the same integrated commit and exact platform profile.
  Perform the independent reviews and the separate D64 security sitting before
  recording qualification. Qualify Linux through its existing separate route.

## Consequences

- A managed macOS profile can be enabled once the full command path and its
  runtime profile pass the acceptance gate.
- Runtime, output and recovery evidence add work at admission and completion.
  The warm verification measurements determine which profiles qualify.

> **Implementation clarification 2026-12-04.** The C1 grammar includes bare
> `node --test` with zero to eight literal workspace operands. It uses the
> existing command length, path, trust and consent checks. Node configuration,
> preload, watch and inline-code arguments do not enter this verification form.
> The managed runtime's signed startup procedure is supplied by the host.

# ADR-0189: Enable the first current-project Node confinement profile

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0185](0185-confine-eligible-commands-from-the-current-project.md) for the first current-project rollout
- **Related**: [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md), [ADR-0184](0184-enable-the-first-managed-node-confinement-profiles.md), [local evidence](../roadmap/phases/mvp-5/implementation-log.md#current-project-macos-confinement-candidate)

> Amended 2026-12-21 by [ADR-0265](0265-check-node-setup-by-host-capability.md) for newer signed releases on compatible Macs.

> Amended 2026-12-23: [ADR-0264](0264-qualify-node-22-24-for-guided-current-project-setup.md) qualified one more runtime for this profile.
> [ADR-0265](0265-check-node-setup-by-host-capability.md) superseded that qualification on 2026-12-21.
> Use its host capability checks when selecting a runtime.

## Context

On the maintainer's Mac, the current-project route ran an in-process Node
suite from the normal Relavium checkout. The local evidence covers confined
execution, checked publication, source changes, grant withdrawal and
cleanup. Repeated preparation took approximately 1.1–1.2 seconds on this
checkout. Preparing the private volume on first use took longer. The
maintainer approved an opt-in rollout with this cost.

## Decision

Enable current-project confinement on ARM64 with Darwin kernel `27.0.0`,
macOS build `26A434`, and official signed Node `22.23.1`. The global Node
test setting defaults to Off. The current project needs its own grant.
An eligible Auto call uses the explicit in-process Node 22 test form.
The existing runtime signature, grant revision, source, launch, checked
publication and cleanup checks apply. A failed check stops an eligible
call under the grant.

Accept the measured preparation cost and available local qualification
evidence for this single opt-in profile. The complete repeated platform
matrix remains outstanding. Exact-profile qualification continues to govern
further current-project profiles and default-on use. The managed checkout
profiles continue under ADR-0184.

## Consequences

Operators on the verified profile can opt in from a normal Git checkout.
Each eligible call prepares a checked private view. The time depends on the
project's inputs and whether the private volume is already attached. Other
macOS builds and Node releases keep their own qualification status.

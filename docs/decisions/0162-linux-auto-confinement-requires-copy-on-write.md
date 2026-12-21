# ADR-0162: Linux auto confinement requires copy-on-write

- **Status**: Accepted — 2026-12-01
- **Date**: 2026-12-01
- **Amends**: [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md) with a Linux capability requirement
- **Related**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md), [prototype evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-linux-filesystem-view-prototype)

## Context

ADR-0161 requires an isolated Linux workspace and checked publication. On the Ubuntu
22.04 GitHub runner the prototype with the packaged bubblewrap completed normal work and
preserved a concurrently created file. Preparing a private copy of 5,000 files took
1,667.63 ms p95. That work would recur if Relavium copied the workspace for each command.
In the unprivileged local Debian fixture, bubblewrap's copy-on-write overlay over an
already prepared private tree added 1.57 ms p95 for a 5,000-file input tree. The launch
sample does not include preparation, conflict checking, or publication.

The existing approval policy is available on all platforms today. The question is
which Linux environments can earn automatic confinement under the same acceptance
requirements and keep the intended verification flow responsive.

## Decision

**Require verified, unprivileged copy-on-write support for Linux automatic
confinement.** Use the system bubblewrap's overlay capability with a private lower
tree and a separate output layer. Verify actual ability, wrapper release and host
policy against the qualification record. Overlay flags alone do not qualify a
host. Bubblewrap introduced these options in its
[upstream 0.11.0 release](https://github.com/containers/bubblewrap/blob/main/NEWS.md#bubblewrap-0110).
The exact supported combinations belong in the Unit 8 evidence record.

Keep the ordinary Auto approval policy when the installed wrapper cannot provide
the verified view. This includes the default wrapper packages inspected on Ubuntu
22.04 and Ubuntu 24.04. Relavium shows a specific closed reason on the existing
surfaces. The operator controls system package and namespace policy. Current valid
Session, Remember and verify-kind approvals retain their effect, and a fresh
approval runs exactly as granted under D100.

Qualification still requires a checked method for preparing and refreshing the
private input tree, excluding protected objects and host services, and publishing
verified changes without losing concurrent edits or interruption evidence. Measure
launch, snapshot preparation and publication separately on representative fixtures.
The [Unit 8 acceptance requirements](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike)
remain in force. macOS continues under ADR-0156 and its independent evidence.

Per-command eager copies were considered. The prototype demonstrates the cost on
the hosted workspace. Supporting old bubblewrap through a second mount launcher was
considered. That would introduce another trusted runtime component and another
qualification matrix. Use a single qualified system-wrapper path before
extending Linux coverage to another mechanism.

## Consequences

### Positive

- Automatic confinement can build on an isolated working tree with low warm launch overhead.
- Package or namespace limitations stay visible through the existing approval and diagnostic surfaces.
- The qualification record binds availability to the environment actually verified.

### Negative

- Linux environments without the required capability continue to ask where existing permissions require it.
- Snapshot refresh and checked publication remain on the critical path for implementation and acceptance.
- The narrower Linux matrix needs to distinguish the supported wrapper and host configurations.

> **Clarified 2026-12-01.** Qualification records the non-setuid installation, the `--overlay-src` and `--overlay` capability, effective policy and measured results. `overlay-unavailable` and `qualification-pending` use the [closed availability reasons](../reference/cli/command-permissions.md#confinement-availability) and retain ADR-0154’s ordinary approval matrix. [ADR-0163](0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md) and representative workspace/toolchain evidence gate Linux activation.

## Amendment on 2026-12-22

[ADR-0267](0267-run-project-tools-in-a-disposable-offline-linux-environment.md) permits a distinct,
explicitly enrolled offline Linux tool profile. It changes no qualification
requirement for automatic native activation or existing Node access.

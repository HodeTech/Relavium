# ADR-0184: Enable the first managed Node confinement profiles

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0183](0183-macos-command-qualification-requires-complete-workload-custody.md) for the first rollout
- **Related**: [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md), [Unit 8 evidence](../roadmap/phases/mvp-5/implementation-log.md#limited-managed-macos-verification-candidate)

## Context

On `4fff96ee`, the hosted macOS 26 ARM64 checkout passed the managed fixture
with official Node 24.22.3. The fixture verified direct and confined output,
checked file publication, workload retirement, timeout cleanup and image
teardown. Its 200 paired warm launches added 66.14 ms at p95. The local
ARM64 checkout passed with official Node 22.23.1 and 24.22.3 at 16.27 and
15.75 ms p95. The maintainer directed activation and a review PR on the
available evidence.

## Decision

Enable the first opt-in rollout on these exact profiles:

| Architecture | Darwin kernel | macOS build | Official Node |
| --- | --- | --- | --- |
| ARM64 | 25.6.0 | 25G332 | 24.22.3 |
| ARM64 | 27.0.0 | 26A434 | 22.23.1, 24.22.3 |

Eligibility requires a verified managed checkout, the explicit operator
setting, Auto mode and the matching in-process Node command defined by
ADR-0183. Keep the existing host and process checks, signed runtime
verification, Seatbelt policy, and checked publication. Keep the setting
off by default.

For these entries, accept the available evidence for rollout. The hosted
warm result exceeds the previous performance band. The complete repeated
acceptance matrix remains outstanding. The exception applies to the three
entries above. Further profiles use their applicable qualification
requirements. General automatic confinement remains subject to ADR-0175.

## Consequences

Operators can opt in from Settings on the listed profiles. macOS or Node
updates may move a checkout outside the supported profiles. A runtime
verification failure uses the existing Auto fallback and disclosure.

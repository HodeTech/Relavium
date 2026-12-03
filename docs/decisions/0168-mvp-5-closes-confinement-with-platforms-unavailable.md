# ADR-0168: MVP-5 closes confinement with platforms unavailable

- **Status**: Accepted
- **Date**: 2026-12-02
- **Amends**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) Unit 8 close-out sequence
- **Related**: [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md), [ADR-0167](0167-macos-confinement-verifies-developer-tool-targets.md), [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md)

## Context

Unit 8 integrated the host confinement candidates, the command approval
fallback, and the availability disclosures. The
[platform evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-platform-acceptance-status)
records six hosted smoke results and a local macOS workload comparison. The
full qualification corpus and repeatability record are incomplete. Stock
Ubuntu reports the expected unavailable state. The checked Linux candidate
also refuses some ordinary installed dependency trees at the approved input
bound. No platform appears in the production qualification list.

The current Unit 8 plan puts the full platform matrix before unit closure.
ADR-0156 already defines the production behavior when neither family
qualifies. The release needs an explicit disposition for both families and
a retained gate for any future activation.

## Decision

> Amended 2026-12-03 by [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md).
> Activation after the Unit 8 close-out proceeds independently for each
> macOS profile that satisfies the applicable evidence and review gates.

**Close the MVP-5 Unit 8 implementation with macOS and Linux unavailable
for automatic confinement in this release.** Keep the empty qualification
list and the ordinary approval flow. The CLI continues to report the
applicable closed availability reason. Existing operator approvals retain
their accepted behavior. Record the completed implementation, reviews, test
results and unavailable outcome in the Unit 8 close-out record.

Move the complete platform qualification to the activation work for each
family. That work must produce the applicable ADR-0156 E1–E13 and G1–G6
records, pass every mandatory containment case, meet the existing
compatibility and performance criteria, and complete the required reviews.
Record the pinned tree, platform results, and any conditional performance
ruling before changing the production qualification list. The retained
candidate and advisory workflow supply evidence for that work. The full
qualification and activation remain visible as open work.

The MVP-5 sequence can proceed to Unit 7 under its own design acceptance.
The required repository CI checks and their failure handling retain their
existing scope.

Waiting for full qualification inside MVP-5 would keep platform activation
on its critical path. Enabling on smoke evidence would leave required
containment, compatibility and repeatability results unresolved. This
decision closes the release scope using the existing unavailable outcome.

## Consequences

### Positive

- MVP-5 can proceed using the current approval protections on both families.
- Later activation carries the same evidence bar and an explicit platform
  record.

### Negative

- The release keeps the approval prompts for calls that would otherwise run
  automatically under qualified confinement.
- Platform qualification still requires its fixtures, runner evidence and
  an activation decision.

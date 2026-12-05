# ADR-0167: macOS confinement verifies developer tool targets

- **Status**: Accepted
- **Date**: 2026-12-02
- **Build tier**: D64 rigor with a separate security sitting
- **Amends**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) macOS launcher handling and G2 evidence
- **Related**: [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md)

The maintainer accepted the candidate design on 2026-12-02. Platform
activation still requires the evidence below.

## Context

The [paired macOS evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-platform-acceptance-status)
at `dc842cb4` found three compatibility differences on each of the three
hosted macOS legs. The stock Apple launchers for `make test` and both raw Git
inspection commands added Xcode diagnostics to stderr inside Seatbelt. All
three direct Xcode tool pairs matched on their own profiles. Comparing the
stock Git control with the confined direct Git invocation also matched for
both commands. That comparison did not match `make` stdout because the direct
fixture used an explicit compiler path. The stock defaults matched all three
commands on the local macOS build in the ordinary environment, so the hosted
and local results both matter.

G2 permits at most two explicit denials and no silent output difference. The
raw reports remain the record of what the commands printed. Typed
`git_inspect` already has its own read-only path under ADR-0154.

## Decision

**Prototype the verified dispatch of the selected Git implementation for the
stock Apple Git launcher.** Apply it only to the confinement candidate on
macOS. Starting from the prepared `/usr/bin/git` invocation, use a bounded
lookup through the fixed Apple developer-tool resolver with an operator-owned
working directory and a host-built environment. Verify the canonical tool
under the selected developer installation and its executable identity before
launch. A project path, environment selector supplied by the command, or a
version string alone cannot confer that identity. Revalidate the selection
and executable at dispatch. Keep argv, working directory, the verification
policy, and the command's output intact. Preserve the release path and the
authorization semantics of the original prepared call. An ambiguous, stale,
or unverified selection uses the existing once-only pre-launch approval.

Measure `make` separately because it can start other Apple launchers as
children. Keep ordinary verified compiler selection and the existing cache
policy. Compare any proposed `make` profile with the actual stock invocation,
including the compiler command printed by Make. If it cannot match, use the
existing once-only pre-launch approval for the affected stock profile and
record that explicit denial in G2. An already-started command is never
retried. The final result must meet the existing minimum of 18 exact rows
out of 20 on every required macOS leg.

Leave the Seatbelt allowlist and its security checks intact. Evaluate the
change with the complete verification corpus, raw observation reports,
dispatch identity and approval tests, on each supported hosted macOS leg and
the newest required local build. G1, G3, G4, G5, and G6 remain release gates.

Changing the profile to admit Xcode's additional host services would expand
its authority. Hiding the messages in the product or stripping them for G2
would remove observed output from the comparison. Requiring every operator
to rewrite `PATH` would leave the stock profile unresolved. The verified
target keeps the common launcher usable where its semantics can be proved.

## Consequences

### Positive

- A qualified macOS profile can preserve the output of stock Git commands
  while keeping the existing confinement and approval policy.
- Exact pair comparisons establish which developer-tool profiles work before
  enabling them for automatic commands.

### Negative

- Developer selection and tool updates can invalidate an otherwise working
  installation. The bounded lookup and revalidation cost belongs in the
  measurements.
- A stock Make profile that cannot reproduce its ordinary output needs a
  once-only approval. The mode and status surfaces must reflect the verified
  behavior when the profile is qualified.

> **Implementation clarification 2026-12-02.** The developer-tool refusal
> occurs before execution. It cannot trigger a retry of a command that has
> started. The separately requested, human-approved reactive release from
> ADR-0156 still governs an eligible denial after a verified confined run.

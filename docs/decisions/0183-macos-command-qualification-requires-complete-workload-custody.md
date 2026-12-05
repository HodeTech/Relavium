# ADR-0183: macOS command qualification requires complete workload custody

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md) for the optional, limited activation route
- **Related**: [ADR-0176](0176-macos-confinement-requires-a-verified-workspace-view.md), [ADR-0179](0179-managed-macos-cleanup-targets-a-retained-disk-object.md), [ADR-0182](0182-managed-macos-commands-bind-launch-and-publication-receipts.md)

> Amended 2026-12-04 by [ADR-0185](0185-confine-eligible-commands-from-the-current-project.md). The current-project route adds workspace consent and signed runtime selection with separate qualification.

## Context

On local ARM64 Darwin 27.0.0 build 26A434, the registered Auto command
`node --test` ran against the managed view with official Node 22.23.1. The
fixture observed a successful test, a checked workspace write, and the
completed command receipt in a newly opened SQLite connection. The no-output
warm control added 15.53 ms at p95 in that run.

The independent review found two remaining limits. The native receipt
verifies the signed Node starter, while the ordinary Node runner starts
additional processes. Observing the starter's process group disappear does
not establish retirement of the whole workload. It also does not establish
the executable identity of each later process. Checked publication and
view cleanup require both facts. The production qualification list is empty.

The existing broad activation gate includes at least 18 identical results
from 20 verification workloads. It remains the gate for general automatic
confinement. Enabling the current candidate against that gate would omit
runtime, process lifetime and crash recovery evidence.

## Decision

**Continue general qualification and add a separately qualified, explicit
limited activation option.** For the first limited candidate, admit only
the official Node verification form that explicitly selects in-process test
isolation. Node 24 spells this `node --test --test-isolation=none`. Node 22
uses `node --test --experimental-test-isolation=none`. Test files share one
process in this mode. The application preserves the exact command chosen by
the user or model. The fixed launcher verifies the actual signed Node process before test
entry. Its workload policy denies child-process creation. The accepted
workspace, credential, network, write publication and cleanup boundaries
continue to apply.

Keep the limited option off initially. After qualification on the exact
macOS profile, the operator can enable it for a verified managed checkout
from the existing Confinement setting. The mode and doctor surfaces name the
supported command form and explain the effect of choosing in-process test
execution. Commands that need subprocesses retain the established Auto
disposition and disclosure. Eligible calls use their existing Auto approval
without a new question.

Use the same native command and view receipts for the limited route.
Require positive workload retirement, confirmed publication and bounded
interruption recovery before activating it. Begin runtime work on the
broader cohort once a platform mechanism can prove executable identity and
retirement for every process it admits.

## Verification

- Run the explicit command through Auto on the mounted managed checkout.
  Compare direct and confined tests and their declared file outputs.
- Require all applicable mandatory containment checks and valid direct
  controls. Test ordinary subprocess refusal and keep file publication closed
  when the command disposition is uncertain.
- Check a new process can reconcile confirmed interrupted views and refuse
  ambiguous ones. Keep the complete exact-profile and independent security
  evidence requirements. Qualify the limited positive corpus separately.
- Verify the setting, mode notice and doctor distinguish limited and
  unavailable status. Leave the broad eligibility record governed by the
  existing 18-of-20 gate.

## Consequences

- The first eligible macOS workload can use a deliberately selected command
  form with a process lifetime the host can prove.
- The existing default Node isolation, package-manager scripts and the wider
  verification corpus retain their existing disposition until their own
  process-lifetime proof is available.

## References

- [Node 22 command-line test isolation](https://nodejs.org/download/release/v22.23.1/docs/api/cli.html#--experimental-test-isolationmode)
- [Node 24 command-line test isolation](https://nodejs.org/download/release/v24.22.3/docs/api/cli.html#--test-isolationmode)

> Amended 2026-12-04 by [ADR-0184](0184-enable-the-first-managed-node-confinement-profiles.md).
> The maintainer authorized the first listed opt-in profiles on the available evidence.

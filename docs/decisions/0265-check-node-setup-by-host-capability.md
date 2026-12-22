# ADR-0265: Check Node setup by host capability

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [ADR-0264](0264-qualify-node-22-24-for-guided-current-project-setup.md) (supersedes), [ADR-0263](0263-guide-node-setup-for-confined-tests.md) (amends acquisition lifetime), [ADR-0189](0189-enable-the-first-current-project-node-confinement-profile.md) and [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md) (amends qualification for the opt-in current-project route), [ADR-0185](0185-confine-eligible-commands-from-the-current-project.md), [release record](../roadmap/phases/mvp-12/node-test-setup.md#release-record)

## Context

This supersedes ADR-0264. Its single Apple build and separate download
window would require CLI changes after routine OS updates or a calendar
deadline, even for identical verified files. Neither condition establishes
that the user's installation can actually confine a test. The maintainer
requested support wherever the implementation can check the prerequisites.
Both Mac architectures have an official signed archive, a native adapter
and a common isolation path. Prior Intel performance measurements varied.
Evidence from one machine cannot establish performance on another.

## Decision

Allow the opt-in current-project path to check signed Node 22.24.0 on
macOS 15 or later. Match the running CLI process and native adapter on
arm64 or x64. Keep OS identification, workspace checks, Seatbelt and
the verified Git read probe. Require the signed synthetic workload and
native dependency checks before use. Repeat the existing grant, private
APFS view, input, launch and checked publication controls at dispatch.
A failed check under a grant stops the eligible operation. No automatic
retry or change to command grammar, defaults or user consent follows.

Keep the older local 22.23.1 compatibility exception on its original
profile only. Its successor includes security fixes. Managed checkouts,
general command activation and default-on use retain their own evidence
requirements. Linux still lacks qualified workspace publication. Windows
has no equivalent confinement backend here. Installing Node alone cannot
resolve either condition. Explain the limitation and skip acquisition.

Ship exact, independently reviewed release records for both Mac targets.
The artifact approval no longer depends on wall time. Verify the archive,
bounded contents, publisher, native architecture and receipt. Recheck
eligibility before connecting and publishing. Keep the user's approval
short-lived and the download separate from project selection. Review
advisories at release and on publisher notices. Withdraw affected digests
through a trusted CLI update. Keep previous withdrawals. Never fetch a
floating latest version, silently update Node or delegate distribution to
a model catalog.

## Consequences

### Positive

Routine OS changes can pass local checks without a new build entry.
Clock changes cannot disable acquisition. A compatible installation
remains usable offline.

### Negative

A CLI cannot learn of future withdrawals until updated. A reviewed pin
can age. Follow the [incident procedure](../roadmap/phases/mvp-12/node-test-setup.md#release-record)
and review every replacement. Local checks do not reproduce a full
platform qualification matrix. Keep hosted coverage for both architectures
and report separately which installations actually completed a test.

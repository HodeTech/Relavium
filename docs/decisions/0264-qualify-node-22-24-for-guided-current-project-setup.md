# ADR-0264: Qualify Node 22.24.0 for guided current-project setup

- **Status**: Superseded by [ADR-0265](0265-check-node-setup-by-host-capability.md)
- **Date**: 2026-12-21
- **Amends**: [ADR-0189](0189-enable-the-first-current-project-node-confinement-profile.md) for one additional runtime on the same opt-in host
- **Related**: [ADR-0265](0265-check-node-setup-by-host-capability.md) (supersedes this), [Project scope](0185-confine-eligible-commands-from-the-current-project.md), [setup](0263-guide-node-setup-for-confined-tests.md), [release record](../roadmap/phases/mvp-12/node-test-setup.md#release-record), [evidence](../roadmap/phases/mvp-12/implementation-log.md#guided-node-setup)

## Context

The existing Mac profile admitted Node 22.23.1. The publisher has since
issued [security updates for Node 22](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases).
A new installation should use the reviewed [22.24.0 release](https://nodejs.org/en/blog/release/v22.24.0/).
A matching major number alone cannot establish that a given binary
supports the confined workload or that its distribution is approved.

## Decision

Admit the official signed Darwin arm64 22.24.0 executable for the existing
opt-in current-project route on ARM64, Darwin 27.0.0, macOS build 26A434.
Offer only this exact release for private acquisition during the separate
review window. Keep the prior local 22.23.1 qualification for compatibility.
Use the signed synthetic check to identify a selected executable by its
exact version before deriving a single command profile. A system default
must still match the version running the CLI.

Keep the ADR-0189 opt-in scope and cost tradeoff for this one maintenance
update. The evidence includes real local signed execution, the working
tree and publication controls, and repeated launches on a clean copy of
the Relavium checkout. This decision accepts that local evidence for
this runtime. The broader platform matrix in [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md)
remains required for wider rollout. No new Apple build, command grammar,
managed checkout profile, automatic update or default-on behavior follows.

## Consequences

### Positive

An operator can keep a working installation and obtain an up-to-date
private copy for this use. A fresh project selection still requires
separate review. Selecting Node neither grants access nor runs a test.

### Negative

Each additional release needs its own evidence and distribution review.
The user can retain an older local installation. Explicit withdrawal,
a changed receipt or a failed launch check blocks an affected runtime.
Defer to the installation's actual project checks at dispatch. File
metadata can still prevent a snapshot even after Node has been verified.

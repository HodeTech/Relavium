# ADR-0163: Linux confinement inspects overlay metadata through the native adapter

- **Status**: Proposed — 2026-12-01
- **Date**: 2026-12-01
- **Amends**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) for read-only Linux overlay inspection and the [Unit 8 native-source limit](../roadmap/phases/mvp-5/unit-8-os-confinement.md#8-acceptance-criteria)
- **Related**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md), [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md), [copy-on-write candidate evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-linux-copy-on-write-candidate)

## Context

The Linux copy-on-write candidate can publish checked UTF-8 file creation and
replacement. A normal write inside an existing project directory also creates
an upper-layer directory entry. On OverlayFS, the same ordinary directory
entry can describe a merged directory or hide an entire lower subtree. File
entries can also carry metadata that changes how the kernel presents their
contents. The TypeScript scanner currently refuses ambiguous output before
publication. It preserves the project and leaves ordinary nested edits
unsupported. [Linux OverlayFS documentation](https://docs.kernel.org/filesystems/overlayfs.html)
describes these distinctions.

Unit 8 needs ordinary project verification to work inside confinement.
Treating upper entries as a plain directory tree can lose deletions or publish
bytes different from what the command read back. A second wrapper launch could
inspect the merged view. Its verification would need to account for the
untouched children of affected directories, and its startup and traversal are
on the command completion path. A separate extended-attribute utility would
add an installed system tool to the publication boundary. Relavium already
ships a small native filesystem adapter that checks file identities and
preserves security metadata during publication.

## Decision

**Extend the existing CLI filesystem adapter with a Linux-only, read-only
operation that verifies the OverlayFS output metadata needed for publication.**
The TypeScript host owns the isolated view, the limits, the change plan and the
decision to publish. It calls the adapter after verified process completion
against the host-owned private output root. The adapter verifies the contained
route and filesystem identity and uses kernel-reported metadata to distinguish
ordinary data and directory entries from overlay-specific states. It returns
only bounded classification and identity data to the caller.

The host admits ordinary writes under existing directories when the evidence
proves a merged directory and complete file contents. It validates all planned
changes before the first publication. An unreadable, unrecognised or
unsupported state refuses publication with the existing ownership and journal
guarantees. Existing native checked operations retain authority over actual
project mutations. The ordinary approval path applies when the toolchain,
workspace or host policy does not qualify.

This exception covers the adapter code and its contract tests. The same
installed component and dependencies are used. The CLI continues to start
commands through the qualified system wrapper as the operator. The engine,
provider seam and platform policy stay in TypeScript. macOS continues under
ADR-0156. D100 still governs existing and explicit approvals.

Before activating any Linux combination, verify normal nested writes,
preservation of untouched siblings, refusal of unsupported metadata, conflict
handling, interruption and the applicable G1–G6 evidence. Measure the
inspection cost separately from command launch and checked publication.

## Consequences

- Applications can publish ordinary nested edits when the kernel evidence and
  the existing checked writer both accept the output.
- The Linux adapter gains a narrow inspection surface that requires independent
  native review and packaging verification.
- Unknown OverlayFS states and unqualified runtimes continue through the usual
  approval flow. The measurement determines which Linux combinations qualify.

# ADR-0163: Linux confinement inspects overlay metadata through the native adapter

- **Status**: Accepted — 2026-12-01
- **Date**: 2026-12-01
- **Tier**: D64 rigor, a separate security sitting and independent native review.
- **Amends**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) for read-only Linux overlay inspection, [ADR-0156 §3](0156-commands-run-confined-by-the-operating-system-where-it-can.md#3-the-mechanisms-no-native-code-no-new-npm-dependency), and the [Unit 8 native-source limit](../roadmap/phases/mvp-5/unit-8-os-confinement.md#8-acceptance-criteria)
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
The [Linux kernel documentation](https://docs.kernel.org/filesystems/overlayfs.html#user-xattr)
and [bubblewrap 0.12.0 source](https://github.com/containers/bubblewrap/blob/v0.12.0/bubblewrap.c#L1264)
identify `user.overlay.*` as the namespace used by this unprivileged mount.
The command's output and its extended attributes are untrusted.

## Decision

**Use the existing Linux filesystem adapter for descriptor-based refusal checks
on the private output after verified command completion.** The TypeScript host
verifies ownership, route and mount identity and owns the complete change plan.
The adapter uses `fstat` and bounded `flistxattr` on a pinned read descriptor.
It returns a closed eligibility result. Overlay attributes from either namespace,
unclassified attributes and unreadable metadata refuse the entire plan. The
absence of attributes has no authority to establish merged-view equivalence or
to widen publication. The adapter does not interpret attribute values.

| Output | Admission |
|---|---|
| New or replaced UTF-8 regular file | Complete checked bytes, stable single-link identity, admitted path, and the existing writer's ownership, mode and race checks. Validate the plan before applying any effect. |
| Upper entry for an existing lower directory | Allow traversal only after independent evidence of the merged directory, including unchanged siblings and the effective mount profile. Until then refuse directory output. |
| Root metadata changes, opaque or redirected state, whiteouts, metadata-only copy-up, links, special objects, binary output, deletes and renames | Refuse before any write. Include the upper root in verification. |
| New directory | Refuse pending a native creation witness that proves the identity at publication. |

The native exception applies to host-only inspection of a command's private
output and checking adapter availability during an eligible Linux probe. It
excludes model-facing observations. Use the same component and dependency
closure. Rebuild source-bound artifacts and verify the installed package under
the existing native delivery contract. The engine and ordinary file policies
stay unchanged. D100 governs current approvals.

### Alternatives considered

A second read of a verified merged view can establish independent equivalence.
Its effective mount policy, full comparison and cost need evidence before it can
authorize nested output. A separately installed extended-attribute utility
would add a trusted executable without proving equivalence. A privileged
wrapper or service would change the installation boundary.

## Consequences

### Positive

- Ambiguous metadata is refused without interpreting command-writable attributes.
- Verified regular output uses the existing checked publication path.

### Negative

- Nested output and other unproven output shapes can refuse commands. The CLI
  explains the failure and returns to the existing approval path where required.
- The native adapter requires independent review and artifact verification.

## Acceptance and landing

See the [metadata contract](../reference/cli/native-filesystem-metadata.md#linux-overlay-output-inspection)
and the [Unit 8 platform gate](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike).
Verify attributed entries are refused, attribute inspection failures are closed,
and unsupported plans make no host writes. Verify mount policy, ordinary nested
writes, untouched siblings, conflicts, interruption and timing before activating
a Linux combination. Record the native exception in ADR-0125, ADR-0156 and the
decisions index.

> **Implementation clarification, 2026-12-01.** The descriptor query sees only attributes visible to the caller. Eligibility still requires independent verification of the effective unprivileged mount profile and its attribute namespace. Upper-root identity, mode and ownership are pinned. Changed root timestamps refuse an otherwise empty output. Eligible file creation can itself change directory timestamps. Proving equivalent directory metadata and nested output remains part of Linux qualification. The current publisher holds at most 64 checked file preparations and completes all of them before executing any write. A later conflict or uncertain execution still resolves through the existing journal.

> **Amended 2026-12-01 by [ADR-0164](0164-linux-publication-requires-a-verified-merged-view.md).** A qualified kernel-generated root filesystem identifier can coexist with an independently verified merged view. It supplies no evidence for a write. The strict lower, upper and checked-writer boundaries remain required, and production Linux remains gated.

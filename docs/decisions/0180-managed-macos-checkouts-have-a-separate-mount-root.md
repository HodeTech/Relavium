# ADR-0180: Managed macOS checkouts have a separate mount root

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0177](0177-macos-confinement-can-qualify-an-isolated-project-volume.md), [ADR-0178](0178-managed-macos-admission-retains-native-descriptors.md), [ADR-0179](0179-managed-macos-cleanup-targets-a-retained-disk-object.md)

> Amended 2026-12-04 by [ADR-0181](0181-managed-macos-provisioning-retains-the-checkout-destination.md) for descriptor-bound first enrollment and checked checkout publication.

## Context

The managed-volume prototype locates both the backing image and its mount under
`~/.relavium/managed-projects/<id>`. The mount, backing descriptor, boot receipt,
and I/O Kit objects can be verified. When the real CLI writer prepares an
ordinary change in that enrolled checkout, the existing lexical protection
rejects the `.relavium` component of the canonical path. The same floor protects
operator configuration, receipts and related local state. The earlier positive
publication fixture used a mount outside that directory. [Mounted evidence](../roadmap/phases/mvp-5/implementation-log.md#macos-attachment-reopen-and-command-ownership)

A product checkout must support normal chat reads, file-tool edits and checked
output publication. Confinement activation needs evidence through those entry
points, with the same private-view and protected-path rules.

## Decision

Put the operator's selected managed checkout mount in a dedicated, private
operator-owned directory outside the Relavium state directory. Keep the disk
image, enrollment and attachment journal in the existing private state store.
The enrollment preview shows the exact checkout path, requested disk size,
Git source and pinned revision. Creation starts after explicit confirmation.
The existing checkout stays available at its original path.

The enrollment stores the canonical mount path and original directory identity.
Under the one project claim, the adapter opens and verifies the storage directory
and the separate mount route. It retains identities for the original mount
parent and published directory, backing descriptor, mounted APFS root and
original kernel media. The host checks the same bindings on reattach, admission,
publication and teardown. It refuses unexpected devices, renamed or replaced
components, unrelated links and unverified permission or metadata changes. A
pending attachment prevents a second attach. Its completion checks the original
mount directory and I/O Kit and helper retirement using ADR-0179.

Use the normal filesystem and approval policies for the verified checkout root.
Native teardown waits for the command and publication lifetimes. The command's
confirmed result and cleanup disposition remain available as separate facts.
The mode and diagnostics show a managed project as eligible only after its
actual profile qualifies. The advisory fixture stays a disposable validation
before the integrated profile runs.

An alternative would retain the mount inside the state directory and issue a
new workspace-specific exception to the lexical protection. That alternative
would affect read, write, instruction-discovery and publication checks. A
separate mount root keeps those paths within the existing workspace policy and
puts the extra identity proof at the native adapter boundary.

## Verification

Use temporary operator and checkout directories. Verify fixed-revision creation,
first open, re-open, unaffected original working tree, cancellation, directory
replacement refusal, the original mount directory after teardown, and receipt
reconciliation in a fresh process. Run the normal CLI command and file writer
against the managed checkout and check that the operator store remains protected.
Join command completion and checked publication before teardown and retain the
confirmed result when cleanup is unresolved. Complete independent review and
security review, then apply ADR-0175's exact-profile qualification to the actual
integrated commit.

## Consequences

- The user opens the managed checkout at an explicit path that the ordinary
  CLI workspace policy handles.
- The adapter holds two directory identities throughout the project lifetime.
  The operator sees a clear refusal if either route is replaced or inaccessible.

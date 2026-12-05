# ADR-0181: Managed macOS provisioning retains the checkout destination

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0178](0178-managed-macos-admission-retains-native-descriptors.md) and [ADR-0180](0180-managed-macos-checkouts-have-a-separate-mount-root.md)

## Context

ADR-0180 places the checkout outside the private operator store. The mounted
owner can now prove the original mountpoint, APFS root, backing image and
kernel media. The CLI writer can use that checkout under its ordinary policy.
The first-attach fixture also learns the volume UUID and materializes a
pinned Git revision.

The provisioning review found a remaining boundary. Node starts Git with a
pathname, and Git enters that pathname again for each operation. A verified
mount at callback entry does not establish the directory that Git eventually
entered. An interruption after checkout creation can leave partial output at
the final path. Enrollment needs durable proof of the completed checkout and
a safe way to recover after interruption.

On the local ARM64 Darwin 27.0.0 build 26A434, the installed SDK and kernel
started a fixed child in a directory selected by a retained descriptor using
`posix_spawn_file_actions_addfchdir`. Opening the directory via a textual
`/dev/fd` pathname did not provide that behavior. The existing macOS file
writer already uses Darwin's exclusive descriptor-relative rename for its
own publication contract. The directory form requires its own exact-profile test.

## Decision

Extend the existing private macOS adapter with an enrollment-only operation.
It accepts an active managed-volume lease, a verified local Git source, the
pinned revision, and the approved storage bound. The host persists the exact
preview and confirmation before creating the image or checkout. It retains the
public CLI, confirmation, and closed error mapping in TypeScript.

Allocate a fresh staging directory on the enrolled APFS filesystem. Retain
its descriptor and the verified repository metadata directory. Start only the
fixed Git operations needed to materialize the pinned revision. Bind each
child's working directory with a descriptor-based spawn action. Verify the
source and use a local Git object transfer tied to the admitted source
descriptor. Refuse external Git metadata, unverified object stores and
unverified runtime paths. Disable ambient Git configuration and attributes,
hooks, lazy fetching and network transports. Check child identity, bounded
output, deadlines and real process-group retirement using the existing
invocation ownership contract.

Verify the complete staged checkout before publishing it. Publish the
checkout with an exclusive descriptor-relative directory rename on the same
managed filesystem. Preserve any existing target. The durable receipt binds
the staged and final directory identity, approved source and revision, mounted
volume UUID and attachment operation. Recover only operations with matching
receipts and a verifiable directory. Preserve conflicting or ambiguous effects
and keep the checkout unavailable until a verified recovery. Cleanup holds the
attachment until the child and the publication are settled. A completed
checkout and uncertain cleanup remain two distinct facts.

The adapter exposes only this enrollment operation. Generic process dispatch,
script execution and broad file mutation remain under their existing
boundaries. Unavailable capabilities produce a closed result. A user who
confirms the exact enrollment does not receive another approval prompt during
routine creation. Subsequent opens verify the saved checkout.

## Verification

Use separate disposable operator, source and mounted checkout directories.
Check the child's actual working directory and the exact completed source
revision. Keep staged, untracked and unstaged source data in the original
checkout. Exercise cancellation before start, during Git, at publication and
after a confirmed publication. Check target collision, route replacement, and
recoverable and ambiguous receipts in a fresh process. Verify descriptor
closure, process-group retirement and recovery before running independent
reviews and the separate security sitting.

Product activation still requires the actual managed-session command and
checked output publication path and the applicable exact-profile qualification
under ADR-0175.

## Consequences

- The checkout becomes visible after checked publication, at the path the
  operator approved.
- The native adapter owns a narrow subprocess and directory-promotion
  boundary for first enrollment. The host retains approval policy and
  release eligibility.

> **Amended 2026-12-04.** [ADR-0182](0182-managed-macos-commands-bind-launch-and-publication-receipts.md) applies retained authority and recovery to invocation command views.

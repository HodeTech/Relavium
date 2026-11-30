# ADR-0159: Notes export publishes a private file through a pinned directory

- **Status**: Accepted (2026-11-30)
- **Date**: 2026-11-30
- **Decides**: the host-owned creation path for the Markdown file exported by `/notes`
- **Related**: [ADR-0153](0153-relavium-keeps-project-and-global-notes.md), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [Notes reference](../reference/cli/notes.md), [MVP-5 Unit 4](../roadmap/phases/mvp-5/unit-4-notes.md)

## Context

The operator can export Project or Global Notes to a new Markdown file under the current directory.
The review step binds the scope, exact bytes and chosen destination. Export includes eligible active
and pinned entries, including stale entries, so its payload needs the same protection as the private
store until the operator-approved publication occurs.

The Unit 4 security sitting found that the current host helper puts plaintext in a temporary
workspace file before publishing the destination. A model with workspace file-read access can read
such a stage unless the filesystem floor explicitly protects it. A process interruption can leave
that name behind. The helper also resolves pathnames again during publication. A directory identity
check before that operation does not pin the directory when another operating-system principal can
change a writable ancestor. The same-user limit in ADR-0153 covers the operator's private store.
Workspace tools and shared directory ancestry are separate boundaries.

ADR-0125 supplies a native write adapter with descriptor-bound non-overwriting publication and an
indexed stage inventory. Its exposed create path derives permissions from the destination directory.
Notes needs a private creation profile with its own mode or ACL invariant, including the final
Markdown file. Relavium has tested the operator-only creation and recovery behavior of the store.
The export path needs equivalent verification at its own boundary.

## Decision

Reuse the checked native CLI adapter and stage inventory for a host-owned private creation profile.
The CLI keeps ownership of consent, live instruction exclusions, file contents, and the session and
work-root binding. The native side owns the pinned destination directory, private stage and
exclusive publication. No runtime dependency is added.

1. Prepare the new destination within the existing checked working-directory chain. Retain its
   directory identity and leaf name through confirmation. Verify the current Notes scope and
   digest, the reviewed destination policy, and the checked directory immediately before
   publication.
2. Stage the reviewed bytes with operator-only POSIX permissions or an equivalent restricted
   Windows ACL. Keep the stage inside the existing protected native namespace and index. Refuse
   filesystem behavior that cannot establish the requested privacy and operation guarantees.
3. Publish the new leaf with the existing descriptor-relative, no-replacement operation. An
   occupied name fails. A changed scope, path or policy requires a fresh review. Cancellation and
   errors join the native stage owner and report any uncertain publication or cleanup in fixed
   words. The native inventory governs interruption cleanup.
4. Reserve the current reviewed-text temporary filenames in the model filesystem floor for
   compatibility with existing staged files. The new Notes route uses the private native stage.
   A successful export does not change grants or the Notes store.

## Alternatives

| Approach | Effect |
|---|---|
| Private publication through the existing native adapter | Keeps shared-workspace support and enforces the reviewed destination and final privacy. Requires a narrow native profile and platform tests. |
| Existing pathname checks plus a reserved stage namespace | Blocks ordinary model file tools from reading the stage. Shared ancestor changes can still race publication. Shipping this route would require an explicit exception to the confined publication requirement. |
| Permit export only in a privately owned ancestry | Reduces the shared-directory risk on platforms with verifiable ownership. It limits where the command can export and still needs a reliable Windows ACL check. |

## Acceptance

- Test live destination and instruction-policy changes, an occupied destination, invalid file types,
  scope or digest differences, and directory identity changes through the normal Notes flow.
- Test operator-only file access and no open tool path to live or orphaned stages. Verify the
  stage and owning invocation settle after cancellation and interruption.
- Verify native non-overwrite and directory binding on supported macOS, Linux, and Windows
  filesystems. Record the specific local and CI platform evidence. Keep the Unit 4 security
  sitting open until its findings have a verified disposition.

## Consequences

**Positive.** The reviewed destination stays bound through publication. Private stage contents
remain outside model file-tool access and the existing inventory can recover them after an
interruption.

**Negative.** Notes export inherits the native component's availability and the new profile needs
platform-specific permission tests. The popup gives a fixed refusal where the platform cannot
prove private, non-overwriting publication.

The maintainer approved the private native creation profile on 2026-11-30.

# ADR-0164: Linux publication requires a verified merged view

- **Status**: Accepted — 2026-12-01
- **Date**: 2026-12-01
- **Tier**: D64 rigor, a separate security sitting and independent native review if the native contract changes
- **Amends**: [ADR-0163](0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md)'s output admission rule
- **Related**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md), [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md), [Unit 8 evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-adr-0163-acceptance-and-first-implementation-review)

## Context

On Debian 13 ARM64 with bubblewrap 0.12.0, the ordinary confinement command
completed and the read-only adapter then refused the upper root. The kernel
attached an OverlayFS identifier when mounting the fresh layer. The
[kernel documentation](https://docs.kernel.org/filesystems/overlayfs.html#uuid-and-fsid)
describes this mount behavior. The adapter's refusal was correct under ADR-0163.
A directory copied up by a normal edit also needs evidence of what the kernel
exposes in the merged workspace, including untouched files.

A disposable follow-up mounted the same private layers after the command exited.
A separate, fixed observer saw a read-only OverlayFS, read the new root and
nested files, and found the unchanged sibling. Its observed launch and reads
took 16.43 ms once. That sample establishes feasibility of observation. There is
no measured end-to-end p95, final mount profile or platform qualification.

## Decision

**Prototype an independent, read-only observation of the private merged
workspace before admitting Linux command output.** The production qualification
remains empty during this work.

1. Join the original wrapper's verified exit and process cleanup. Launch the
   fixed observer through the same verified unprivileged wrapper over the pinned
   private layers in a fresh mount namespace. Verify the effective mount,
   read-only workspace, exact runtime bindings and observer completion. The
   observer receives no command-selected program or project code.
2. Compare the kernel-visible result with the checked lower workspace and the
   complete prospective change plan. Include protected and unchanged entries,
   directory metadata, and the bytes and identity of each proposed regular file.
   Treat raw attributes as untrusted. An observed, qualified filesystem
   identifier may coexist with independent proof of equivalence. Its presence
   provides no publication authority. Refuse unexplained metadata, incomplete
   observations or unsupported effects before changing the host workspace.
3. Limit initial publication to checked regular file creation and replacement
   under existing directories. Keep directory creation, delete, rename, links
   and unsupported metadata outside the publication plan. Preserve the
   checked writer and command journal. Recheck source conflicts after all
   preparations and before each effect.
4. Bound observation time, entries, bytes, and retained descriptors. An empty
   plan may take a faster path only after the same platform proof establishes
   its equivalence. Compare complete CLI runs with ordinary runs for warm,
   first-use and changed-tree cases. Apply G1–G6 and record the supported
   wrapper, kernel and filesystem combinations before activating any platform.

The ordinary approval flow remains available when evidence is missing. D100
keeps the effect of current user grants. macOS continues under the separate
ADR-0156 evidence requirements.

## Alternatives considered

- Keep rejecting every attributed upper root. The measured kernel then falls
  back to the ordinary approval policy even for eligible regular writes.
- Admit changes from a list of recognized attribute names. The raw layer does
  not establish what the kernel exposed to the command.
- Copy the full workspace per command or add a privileged launcher. ADR-0162
  records the measured copy cost. A privileged launcher would change the
  installation and trust boundary.

## Consequences

- An independent view can support ordinary nested file writes when the lower
  paths, unchanged entries and complete output are verified.
- Observation adds I/O and another wrapper launch on paths that need it.
  Performance remains an acceptance condition.
- Unknown profiles and unsupported output keep the existing approval path.

> **Implementation clarification, 2026-12-01.** An ordinary nested create on the measured profile produces kernel bookkeeping on the upper root and on the copied directory. The [kernel copy-up source](https://github.com/torvalds/linux/blob/master/fs/overlayfs/copy_up.c) explains the metadata created in that path. Descriptor checks accept only the observed names for their exact role and consume no attribute values. The fixed observer independently compares paths, object types, modes, ownership and individual file hashes in a read-only mount after the original process closes. Host identity and timestamp rechecks continue to protect the baseline and each effect. Before a candidate reports readiness, the checked writer must admit a disposable preparation in the actual workspace without executing it.

> **Qualification boundary, 2026-12-01.** The expected digest describes the private merged workspace. The real writer preserves the actual destination's security metadata under ADR-0125. The observer checks read-only mount receipts, the running executable and the effective overlay options. For an empty plan it independently checks the bound upper directory is empty and the merged and lower root inventories agree. The checked lower contains the complete immutable content for that case. Full comparison remains required when output exists. A root write-access check and each destination parent's write-access check precede native preparation. Native execution and journal handling still own conflicts after that barrier.

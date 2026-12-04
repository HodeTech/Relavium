# ADR-0177: macOS confinement can qualify an isolated project volume

- **Status**: Accepted
- **Date**: 2026-12-03
- **Amends**: [ADR-0176](0176-macos-confinement-requires-a-verified-workspace-view.md) filesystem admission for dedicated project volumes
- **Related**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0167](0167-macos-confinement-verifies-developer-tool-targets.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md), [Unit 8 platform gates](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike)

> Amended 2026-12-04 by [ADR-0185](0185-confine-eligible-commands-from-the-current-project.md). The current-project route admits separately verified live inputs under a project grant.

## Context

ADR-0176's APFS identity route reached a no-go on the local ARM64
profile and on macOS 15 ARM64, macOS 15 Intel and macOS 26 ARM64 in
GitHub Actions. Each volume could create ordinary clones and left the
full clone tracking capability clear.

macOS limits both hard links and copy-on-write clones to one
filesystem. A dedicated volume can put a project on one side of that
boundary and protected host paths on the other. The qualification
still needs a closed read policy for the workload and verified
runtime files. Copying an arbitrary existing worktree to a different
volume leaves source provenance unresolved.

On ARM64 Darwin 27.0.0, build 26A434, Node 22.23.1, a disposable 128 MiB
sparse APFS image was created and mounted without administrator
privileges. Its device differed from the scratch host filesystem.
The standard clone and hard-link calls succeeded for ordinary files
on the image and returned `EXDEV` between the two filesystems. The
image also reported full clone tracking as unavailable. The image was
detached and removed after the check.

Creating the image took 1.01 s. Three attachments took 172–188 ms and
detachments took 163–181 ms. Across 30 paired ordinary Node launches,
changing only the working directory to the attached volume added
1.58 ms at p95. Three full private clones of 5,000 disposable 4 KiB
files on the image took 412–447 ms. These controls exclude admission,
Seatbelt, runtime input verification and publication. Integrated
performance and containment remain open.

## Decision

**Add a qualification route for a project that begins life on a
Relavium-managed local APFS volume.** Keep the private view and checked
publication contract of ADR-0176. Establish separation between
protected host data and the project volume by filesystem identity.
Full clone tracking remains required for ADR-0176's original route.

**Enrollment.** The operator explicitly creates an isolated checkout
from a known Git source and revision into a fresh image. Display the
project path, disk allocation and effect on existing checkout before
creation. Start with new standalone checkouts. Leave the existing
checkout and its unsaved edits in place. The first implementation
provides no import from an arbitrary local tree or automatic adoption
of an existing disk image. Verify the admitted repository and its
dependency inputs. Operator credentials, local operator state and
provider configuration stay on the host. Treat repository bytes as
project data, with the same content-trust limits as ADR-0176.

**Filesystem proof.** Pin the image and its mount by host-owned
identity, not name. Before admission prove that the project, the
private view and all admitted source entries resolve within the
managed filesystem. Prove from canonical routes and the mount
topology that the protected host roots reside on different
filesystems. Refuse unknown identities, replacement mounts, nested
mounts, external links and aliases outside the admitted view. If a
designated credential path resolves into the project volume, refuse
admission. Keep project instruction and metadata carve-outs. Check
mount and input identity again before launch and publication.
Separately verify any runtime files read outside the project volume
using ADR-0176 and ADR-0167. Deny broad host and home reads. The
separate device establishes a filesystem alias boundary. It provides
no authority to trust arbitrary copied bytes or tool output.

**Operation.** Attach the disk image once per active project lifetime.
Keep the backing file and host records out of the command view. Use a
private per-invocation view, verified dependencies, scratch, checked
publication and conflict receipts. Require bounded allocation,
verified reattach after a crash and exclusive ownership of cleanup.
Never detach a workspace with active users. Reuse only a verified
baseline with fresh inputs. Absolute paths that require the original
live checkout remain governed by ADR-0176. Keep ADR-0174's approval,
pre-launch fallback and no-replay behavior. Surface availability per
workspace with the closed reason for an ineligible project. Enroll
once. Subsequent eligible verification uses the current mode
without another enrollment prompt.

**Evidence and order.** On the local profile, first prototype image
custody, secure enrollment, mount replacement refusal, verified
input admission and source-preserving publication on disposable
fixtures. Measure cold setup, changed-tree refresh and warm dispatch
on the real verify corpus. Continue to production integration only
if this candidate can satisfy E6, G2, G3 and the verify-loop budget.
The separate security sitting and the complete applicable E1–E13
and G1–G6 results remain prerequisites to activation. Record three
complete results on one integrated commit for the exact profile
as in ADR-0175. A failed route leaves the workspace unavailable.

**Alternatives considered.** The original path-based profile leaves
the E6 identity requirement unresolved. Full clone tracking on the
tested local and hosted volumes is unavailable. An automatic copy of
the current checkout would copy bytes from sources with unresolved
identity. A dedicated VM also needs an admitted input and checked
publication design and adds provisioning cost. Start with a native
sparse image and the existing Seatbelt provider.

## Consequences

### Positive

- Protected host data and the admitted project start on different
  filesystems. The filesystem boundary supplies an auditable basis
  for this route's E6 evidence.
- Image creation and mount are outside steady-state command dispatch.
  Existing projects remain available under their current mode.

### Negative

- The user opens a new checkout for this route. An arbitrary existing
  checkout remains ineligible.
- The first setup uses local disk space. Mount lifetime, cleanup and
  path and toolchain compatibility need evidence before release.

> **Amended 2026-12-04.** [ADR-0180](0180-managed-macos-checkouts-have-a-separate-mount-root.md) verifies a separate checkout mount route under the project claim.

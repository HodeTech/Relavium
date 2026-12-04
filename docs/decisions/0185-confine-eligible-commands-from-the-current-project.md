# ADR-0185: Confine eligible commands from the current project

- **Status**: Accepted
- **Date**: 2026-12-04
- **Partially supersedes**: [ADR-0177](0177-macos-confinement-can-qualify-an-isolated-project-volume.md) for the normal macOS launch route and its input origin
- **Amends**: [ADR-0183](0183-macos-command-qualification-requires-complete-workload-custody.md) for workspace and runtime selection
- **Amends**: [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) for eligible current-project commands
- **Related**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0176](0176-macos-confinement-requires-a-verified-workspace-view.md), [ADR-0181](0181-managed-macos-provisioning-retains-the-checkout-destination.md), [ADR-0182](0182-managed-macos-commands-bind-launch-and-publication-receipts.md), [ADR-0184](0184-enable-the-first-managed-node-confinement-profiles.md)

> Amended 2026-12-04 by [ADR-0189](0189-enable-the-first-current-project-node-confinement-profile.md). The first exact profile has an opt-in rollout decision on the available local evidence.

## Context

An operator opens Relavium in their current project. The Home, the chat, and
file tools use that directory and its history. The enabled macOS profiles
require a separately enrolled checkout of a pinned commit. Its native
authority assumes that the checkout and command view share a managed APFS
volume.

The ordinary checkout brings two separate problems. Its files need a
verifiable connection to the live write targets. Their prior content origin
is also unresolved on the APFS profiles where ADR-0176's full clone tracking
was unavailable. APFS can clone files within a volume. A verified byte
copy to a separate filesystem establishes the destination boundary.
Prior content origin needs its own rule. The local Relavium checkout
contains 3,617 Git-visible regular files totalling
about 84 MiB, including one about 19 MiB. Its size exceeds the managed
view's 64 MiB tree and 8 MiB file limits.
[Apple's APFS overview](https://developer.apple.com/documentation/foundation/about-apple-file-system)

## Decision

**Offer confined commands from the current project after a one-time
project grant.** Bind the Home, chat history, Git and file tools to the
live workspace. Support the normal interactive Home and standalone chat.
Settings can grant, inspect and revoke this scope. The grant is an explicit
operator action for the ordinary project, separate from the operator
confinement setting, Auto risk consent and the managed checkout opt-in.
The managed checkout remains a supported route under ADR-0184.

**Input scope.** Bind the grant to the canonical project root and its
filesystem and directory identity. An eligible command receives a private
view of admitted on-disk working-tree bytes, including tracked local edits
and non-ignored untracked files. The host derives candidates from the
project inventory using the verified Git read route. Initial support uses
a standalone Git checkout with its own `.git` directory. Validate every
entry independently of Git. Exclude `.git`, Relavium operator data, secret
paths, ignored caches and dependency directories without separate verified
admission. Refuse links, unsupported metadata, special files and nested
volumes. Preserve supported file quarantine metadata in the private copy. Check descriptor-relative identity and content during a bounded
copy and revalidate the source before admitting the view. Refuse inputs
that cannot be treated consistently or operands outside the view.

**Content consent.** The project grant explicitly allows eligible confined
commands to read the admitted project bytes, including future edits and
non-ignored files. Record the E6 exception for sensitive content already
present in an admitted project file whose prior origin the filesystem
cannot establish. The confirmation explains that captured command output
can reach the model provider as a tool result, including sensitive content
printed by a test. Keep designated protected roots and known secret paths
outside the admitted inputs. The operator owns the grant and all changes
to its scope.

**Command lifetime.** Create and attach the private APFS volume lazily at
the first eligible command. Keep a bounded, verified receipt for the
volume and reuse its attachment within the session. Prepare a fresh
invocation view for the current source facts. Apply the existing Seatbelt
restrictions, signed runtime admission, process retirement and bounded
cleanup. Before publishing, revalidate the captured source versions,
including inputs with no corresponding output, and match each output
against the live source-parent and target receipts captured at preparation.
A source conflict at publication admission stops the batch. Once admitted,
each write continues to check its own live parent and target. Report test results as belonging to
the captured view. Use the checked writer and effect
journal for regular-file creation and replacement under existing
directories. Apply the existing no-replay contract to ambiguous effects.

**Revocation and failure.** Check the same grant revision just before
entering launch and before entering publication for each file. A revoke
from Settings in any session stops subsequent admissions under that
revision. An already entered command may finish confined. Discard its
unpublished changes if the grant is revoked. An already entered checked
write may finish. Retain its confirmed effect in the existing journal
and stop the remaining publication. A new grant creates a new revision.
If an eligible current-project call is subject to a grant and the grant,
preparation or readiness check fails, stop the call with the reason.
Auto does not offer an unconfined release for that call. An open session
that observed the grant keeps this rule after a revoke. Without a project
grant, the existing Auto policy applies.

**Runtime and readiness.** Start with the exact signed in-process Node
command family defined in ADR-0183. Settings can select an official signed
Node installation for confined commands. Show its path and command form
before saving. Verify the actual binary, release, signature and dependencies
at dispatch. For an eligible bare Node command, an explicitly selected
runtime lets a CLI started with Homebrew Node use the qualified official
binary. Use the signed CLI runtime when it already meets the command's
requirements. Commands outside the supported grammar keep the existing
Auto policy. An eligible command with an unverified runtime or source
reports the failed check. Record qualification for the ordinary route on
each admitted profile.

**Operator surfaces.** `/settings` shows the project's grant and Node
selection. `/permissions` shows the active scope and fallback behaviour.
`/doctor` identifies the missing prerequisite or grant and the available
command form. The mode selection reflects that status. Home and inspection
screens perform lightweight readiness checks. The first eligible dispatch
owns the mount and workspace copy. The normal start flow stays in the
user's project.

Direct Seatbelt access to the live tree leaves the source proof incomplete.
A persistent Git checkout uses a separate snapshot of the project. The
selected route uses a private per-command view tied to the live project.

## Delivery and acceptance

Deliver this as one CLI increment. Connect native input and output binding
through the shared CLI host, then update the operator surfaces and canonical
references together. Reuse the existing native dependency boundary and
command authority seam.

Use streaming input checks and bounded private storage. Calibrate finite
input limits against the normal Relavium checkout. Apply the per-profile
evidence in [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md)
and Unit 8's [G1–G6 acceptance gates](../roadmap/phases/mvp-5/unit-8-os-confinement.md).
Apply G3 to warm added startup including preparation. The ADR-0184
exception applies to its managed checkout profiles only. Measure Home
first paint, first and repeated invocations in the normal Relavium
checkout, and publication. Cover
live edits, ineligible inputs and runtimes, project grant revocation, source
replacement, concurrent edits, confirmed partial publication and
interrupted recovery. Verify the complete path from normal launch through
Settings, Auto, Permissions and Doctor on an exact macOS profile. Run the
existing review rounds and the separate D64 security sitting before
enabling the route.

## Consequences

- Operators keep their ordinary project and chat workflow.
- A project grant exposes the admitted project files to eligible confined
  code. The confirmation explains this scope and the operator can revoke it.
- Private storage, refresh and conflict checks carry a measurable cost.
  Oversized or unverifiable projects report a closed status.

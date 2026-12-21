# Set up Node for isolated Auto tests

> Approved design · 2026-12-21 · [MVP-12 units 7 and 10](README.md) · [ADR-0263](../../../decisions/0263-guide-node-setup-for-confined-tests.md) · [ADR-0265](../../../decisions/0265-check-node-setup-by-host-capability.md) · [Interactive drawings](node-test-setup.html) · [Current Settings](../../../reference/cli/settings.md#auto--safeguards)

**Goal.** A person who can already chat should know which tests are affected,
whether they need to do anything and how to resolve the issue without
changing their development environment. They should never have to identify
a signing team, enter a path or choose a release in the usual case.

Open the [offline walkthrough](node-test-setup.html) in a browser. Its links
simulate choices using fictional paths and example sizes. The [CLI reference](../../../reference/cli/settings.md#node-for-confined-tests)
describes the shipped controls. This document records the design and review evidence.

## The reported Mac

The project grant and global setting were already on. The version of the
Node executable that started Relavium matched the [current-project profile](../../../decisions/0189-enable-the-first-current-project-node-confinement-profile.md).
Its ad hoc signature failed the specific publisher check in the
[confinement provider](../../../../apps/cli/src/engine/tool-host/confinement/provider.ts).
The CLI and ordinary chat still worked. Never infer this diagnosis from
the package manager, directory name or version alone. The current
`node-launch-unverified` reason covers multiple checks. A single nonzero
exit from combined integrity and publisher verification cannot establish
a missing signature. Distinguish a definitive signature rejection from
a failed checking tool. Reserve any issuer claim for positive evidence.

Use the normal two-step Doctor popup. At 80×24, keep the consequence,
reason and action visible together. Here and below, examples use English
product copy.

```text
─ /doctor ──────────────────────────── from Home · step 2 of 2 ─
✓ Checks   › Detail

! Auto can’t run isolated Node tests in this project
  This copy didn’t pass the official Node.js signature check.
  Chat still works. You can keep your current Node setup.

  Check this Mac first. Nothing will be downloaded.

Enter find Node · [Ctrl+C] close · Esc back
```

**Enter** opens the same **Node for confined tests** view used by Settings. No search task starts until the person
opens that view. The same row under **/settings safeguards → Confinement**
works independently. Keep provider remedies Home-only. Offer this new
remedy on Home and both idle chats where supported. Keep Doctor at two
steps. Use one active popup and the [navigation contract](access.md#71-navigation-and-return).
Back returns to the originating row with its filter, scroll position and
chat draft preserved. Reread the current result on return. The Checks list
retains `r` for refresh and `c` for a scrubbed copy.

## One path through Settings

Keep three stable stages, **Choose**, **Review** and **Result**.
An optional download is part of choosing a copy. It has its own
confirmation. The second stage always reviews use in one project.
A single verified local match can skip the list and open Review directly.
Esc returns to the list. In the result, Done returns to the invoking row.

```mermaid
flowchart TD
    D[Doctor detail] -->|Find Node| L[Check local candidates]
    S[Node for confined tests] --> L
    L -->|Usable copy| R[Review this project and command]
    L -->|No verified match| C[Choose a file or review a download]
    C -->|File| V[Check selected copy]
    C -->|Approved source and explicit confirmation| I[Download and verify private copy]
    I --> V
    V -->|Passed| R
    V -->|Failed| C
    I -->|Failed| C
    R -->|Confirm| E[Save selection and recheck]
    E -->|Prerequisite missing| P[Show one next action]
    E -->|Effective| F[Ready for eligible tests]
```

1. **Find.** Keep the existing choice visible. Show a quiet
   `Checking this Mac…` row. Allow Back immediately. No external
   request, project test, model call, preference write or volume mount. If local checks
   finish quickly, draw only the result. Ignore late work from another
   project, popup or scan.
2. **Choose.** Show the current source and a short reason when it fails.
   Put a verified local option first. If it is the only match, go straight
   to its review with **Other options** available. With several, show
   version, origin and enough safe path information to distinguish them.
   Resolve duplicate aliases to one identity. If the current selection
   already works, show its status and **Change**. Never switch on discovery.
3. **When none works.** Say `No verified copy found in the locations checked.`
   Lead with **Review download** only when the exact artifact is approved.
   Keep **Choose an existing file**, **Check again** and **Back**.
   Use the existing path field as an advanced route with local completion
   and full resolved-path review. Do not ask for a shell command. With
   incomplete discovery, name the skipped check and offer retry first.
4. **Review download.** Show the exact host, artifact, architecture,
   transfer size, maximum disk use, destination and scope before any
   connection. Explain that the host sees the request and IP address,
   that the request includes no chat or project content and that the
   private file remains if project selection is cancelled. After reading
   all pages, press Enter to arm the confirmation. Keep the source and
   size visible. Only a fresh `Ctrl+Y` starts the transfer.
5. **Check.** Use one progress row for download, verification and
   preparation. Show byte progress only from measured data. Enable
   cancellation until publication. A completed download leads to the same
   review as a local selection. A failed check has no **Use** action.
6. **Use for this project.** Reveal the full canonical project and
   executable paths, source, verified version, allowed command form and
   single-process test semantics. Explain that this choice applies across
   chats for this project and leaves the shell unchanged. The existing
   guarded save requires reading the full report, Enter to arm and a
   fresh `Ctrl+Y` to save. Keep the reviewed choice identifiable on the
   confirmation line. A previous key, paste, repeat or resize cannot
   confirm this review. Preserve the existing grant and check its revision.
   Changing a selection can stop pending launches or
   writes under the previous revision. Disclose this before committing.
7. **Verify the result.** Show the saved choice and effective state
   separately. Refresh the project, global preference and host readiness.
   Only say **Ready for eligible Auto tests** when the appropriate checks
   passed. At Home report readiness for a new chat. Inside chat report
   this session. Keep **Done** persistent. Never run a project test,
   replay an interrupted command, enable Auto or restart a chat.

## Explain the next action

Use the most specific *observed* fact. Put one next action first. Details
can show the version, required version, resolved path and reason locally.
Offer the settings route in text if the host cannot transfer focus.

| Evidence | Message and action |
|---|---|
| Feature intentionally off, no project requirement | **Off**. Show the optional setup entry in Settings. No recurring alert or scan. |
| Active restriction or a session that observed a grant | Preserve the stop for covered calls. Keep withdrawal available even when setup fails. |
| OS, processor or workspace without the required capabilities | **Unavailable for this Mac or checkout**. Explain the specific prerequisite. No install offer. On Linux and Windows explain why changing Node cannot enable isolation. |
| Project setting unreadable | **Couldn’t read project access**. Retry the read. No review or save until the state is known. |
| Checkout identity changed | **Review access for this checkout**. Reopen the existing project review. Transfer neither the old grant nor its runtime selection. |
| Grant missing or global switch off | **Review project access** or **Enable for new chats**. Reuse each existing disclosure and confirmation separately. State when a new chat is required. |
| Missing file, stale path or incompatible Node running the CLI | **Find Node**. An explicit project choice can repair the runtime even if the CLI uses another version. Never disable this route just because the grant editor is blocked. |
| Official signature check conclusively failed | Use the opening frame. Keep certificate identifiers out of the main view. |
| Signed build for another architecture or unsupported universal image | Explain the build mismatch and continue checking for a compatible copy. |
| Signed executable with a proven version mismatch | Show both versions and **Find Node**. A directory name alone proves neither. |
| Probe, helper or signature tool unavailable, timed out or inconclusive | **Couldn’t finish checking Node**. Offer **Check again** and local details. Never claim a bad signature or recommend a download solely from an inconclusive check. |
| Git, other file roots, isolation policy or project preparation blocked | Name the actual blocker and its remedy. Replacing Node cannot correct it. |
| Offline, insufficient space or no approved download | Say which condition applies. Keep the working choice and file selection. Retry a connection only after a new review. |
| Download verification failed | **Couldn’t verify the download**. Discard owned partial data, report cleanup uncertainty and preserve the old selection. Never suggest bypassing verification. |
| Conflict or uncertain write | Reread before offering another save. Distinguish **Saved**, **Not saved** and **Couldn’t confirm**. Never apply the previous answer to a changed review. |
| Saved but inactive | When the write is known but refresh failed, say **Saved · Couldn’t verify readiness**. Otherwise report the remaining prerequisite. If a global switch changed in this chat, say **Start a new chat**. Do not label the current chat ready. |

When multiple conditions apply, show all known blockers in Details.
Resolve host eligibility and readable project identity first. Then fix a
known runtime mismatch, review missing project access, and review the
global switch if needed. Skip satisfied steps. Keep the switch off by
default. Never infer a runtime mismatch when detection stopped at an
earlier prerequisite. An explicit check before a grant uses synthetic
inputs only.

Keep **Use Relavium’s Node** and withdrawal independently reachable.
Before a reset or withdrawal, explain its effect on open and future
chats. A session that observed the grant stops covered calls when the
requirement cannot be met, including after withdrawal. A fresh chat with
no grant follows the ordinary Auto policy and can run commands without
isolation. Explain this distinction before withdrawal. Restore the
default without requiring it to pass a probe. Withdrawal must work even
if the selected path vanished.

**No change.** After checking identity and revision, compare the actual
setting, including whether it follows Relavium or pins a file. Rechecking
an unchanged setting never writes, rotates the revision or interrupts
pending work. If the operator pins the path currently used by the default,
explain that future launches will keep the chosen path. This is a change
and needs review.

## Constraints for implementation

**Ownership.** One CLI design across [Doctor](../../../../apps/cli/src/popups/doctor-session.ts),
[Settings](../../../../apps/cli/src/popups/operator-settings-session.ts),
[project storage](../../../../apps/cli/src/engine/tool-host/confinement/macos-current-project.ts)
and the confinement provider. No core, model, workflow, agent, package
dependency, shell configuration or machine-output contract change. Keep
the existing public reason codes and severity in shell and JSON output.
Carry typed local evidence for the interactive explanation. Share it with
Permissions and Mode without repeating the setup page there. Preserve the [current approval and execution rules](../../../decisions/0185-confine-eligible-commands-from-the-current-project.md).

**Refresh and scope.** The [quick check](../../../../apps/cli/src/chat/doctor-host.ts)
currently reuses cached state. On explicit `r` at Checks for a retryable
Node result, call the local confinement refresh and wait for a fresh
outcome. No provider deep check. Coalesce retries, bound the wait and
retain ownership until cleanup. Never clear a sticky launch failure,
a prior grant observation or a withdrawn revision. A timeout is an unknown
outcome. Discard a late result after navigation, timeout or policy change.
If refresh is unavailable, offer a real recovery instead of returning the
same cached result as new.

[Home](../../../../apps/cli/src/home/drive-home.tsx) captures startup
preferences. On return or recheck, resolve the actual operator configuration
and current workspace again. If inputs changed, replace the Home readiness
check for future chats with a fresh instance and retire the old one while
preserving outstanding restrictions. An existing chat keeps its own global
settings. Both still observe project revocation and runtime changes.

**Local discovery.** Run only from setup. Check the saved choice, launching
executable, verified private copies and fixed official locations such as
`/usr/local/bin/node`. Then check exact approved-version leaves in known
user installation layouts such as `~/.nvm/versions/node/v<version>/bin/node`.
Use a finite host-owned list with at most 12 candidate files and two
concurrent metadata reads. Never walk a home directory, inspect a project
for executables, run a version manager or use shell resolution. Exclude
protected locations, network mounts and project paths before touching
candidate data, including redirects through aliases. Reuse path, file
identity, ownership, mode, signature and dependency controls. Ignore
untrusted environment overrides. Check candidates serially in preference
order. Use a three-second foreground budget, then show what was checked and
offer to continue in bounded batches. Never describe a partial scan as exhaustive.

**Execution.** Never start an unverified candidate, including for
`--version`. Require the existing official signature and launch
prerequisites before a controlled check. Use the existing fixed diagnostic
workload in isolated temporary storage with no project content. Keep
diagnostic outcomes separate from dispatch authority. Preserve the exact
[command grammar](../../../decisions/0183-macos-command-qualification-requires-complete-workload-custody.md)
and keep [managed checkout profiles](../../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md)
separate. Derive eligible versions from the host profile independently of
the launching Node version. Let a verified explicit choice unblock review
of access and the global switch. Repeat identity checks before saving.
Dispatch still verifies the real runtime, dependencies, revision, inputs
and publication. Never weaken the confinement requirement.

**Optional acquisition.** Gate this action separately from local choice.
Use a reviewed artifact record shipped with a trusted CLI release for
the matching platform and process architecture. Release review must associate
the official archive, size and digest with the [publisher's signed release checksums](https://github.com/nodejs/node#verifying-binaries),
verify the executable and license notices, and approve the release for
distribution. An old qualified profile alone is insufficient. Suppress
download for missing, withdrawn or ineligible records. Recheck
the record before transfer and publication. Honor known withdrawals.
Offline clients cannot know about new withdrawals until trusted metadata
is updated. Require an explicit freshness policy and incident procedure
before shipping download support.

- Use the approved HTTPS endpoint on `nodejs.org` only. No credentials,
  ambient provider headers, redirects, mirrors, automatic retry or
  background update. Apply existing network policy, byte and time limits.
  Never use model catalog authority to distribute executable software.
- After integrity verification admit only the reviewed regular files under
  strict expansion limits. Preserve required metadata. Use private staging
  and atomic publication without overwriting an existing installation.
  No package scripts, elevated permissions, global installer or PATH edit.
  Target a versioned, operator-owned directory under
  `~/Library/Application Support/Relavium/Test Runtimes/` only if the host
  can protect it and admit the executable there. Keep ordinary protected
  paths including `.relavium` excluded. Never relax a path check to install.
  Verify the staged executable before publication and recheck the
  published identity before offering it for use.
- Keep a verified copy reusable across projects. Cancel before publication
  removes only the owned partial data. After publication, say **Downloaded
  · No project change** until separately saved. A concurrent publication
  needs fresh verification. On returning from Doctor, check the retained
  copy before offering another download. Keep a reviewed **Remove downloaded copy**
  action for owned, unused installations. Show affected scope. Refuse
  removal if any references, active users or ownership are uncertain.
  Never remove an externally selected file. Require cross-process use and
  removal coordination before enabling download support.
- Keep an installation receipt separate from the per-project path. Bind it
  to the artifact, version, approved location and file identity. Recheck
  ownership, integrity and known withdrawals on discovery, manual choice,
  save and launch. Missing proof for a private installation blocks use.
  Invalidate cached approval on a change. Never treat a withdrawn binary
  as an ordinary local candidate by selecting another path. Explicit withdrawal blocks new downloads
  and continued use of that artifact.

**Interactions and privacy.** Follow the [terminal system](visual-system.md)
and [palette](palette.md). Use one amber blocker, a cyan selection, mint for
a passed check and ordinary text elsewhere. Keep the reason in words.
Support arrows, Enter and Escape without a pointer. Use the
[popup guard](../../../../apps/cli/src/popups/popup-host.ts) on each
separate confirmation. Disarm on a rejected key or expired review. Esc
from a confirmation returns to review without a pending answer. Mouse
selection never confirms. Keep `Ctrl+C` close and `Esc` back on stepped views. Back or close
cancels pending work and discards approval. Once a write has entered,
finish or reconcile it and report its actual state. Never promise a rollback.
A higher-priority sheet wins and discards the review. Long paths wrap and
paginate with escaped control characters. Require full review before
enabling confirmation, including after resize. Keep paths and raw process
output out of Doctor copies, diagnostics, saved chat, logs and model input.

## Release record

The [current-project decision](../../../decisions/0265-check-node-setup-by-host-capability.md)
admits [pinned artifacts](../../../../apps/cli/src/engine/tool-host/confinement/node-distribution.ts)
for Node 22.24.0 on macOS 15 and later. Match the [running process architecture](https://nodejs.org/api/process.html#processarch)
with the native adapter. An x64 CLI uses x64 even under translation.
Hardware model, release date and Apple build number do not select a
download. A saved private path for the other target
leads to a new selection. Only its matching process can use or remove it.
Before offering a download, verify the same confined Git launcher used
for inventory with a version check inside the scan's three-second budget.
If time runs out after checking candidates, offer to continue with Git.
Explain a missing or unsupported Git installation, nested sandbox or
session stop directly in setup. Hold no snapshot or grant. Resolve Git
and check its version again before connecting and before publishing.
Retry inconclusive prelaunch checks. If a launch fails or its outcome is
unknown, preserve the stop across host changes within that chat.
The [original profile](../../../decisions/0189-enable-the-first-current-project-node-confinement-profile.md)
retains only its earlier local compatibility exception for 22.23.1.
Managed checkouts retain separate qualification.

On 2026-12-21 both Darwin archives from the [official release](https://nodejs.org/en/blog/release/v22.24.0)
were checked independently. The release check used a temporary
keyring from the [Node release keys](https://github.com/nodejs/release-keys)
and verified the [signed checksums](https://nodejs.org/dist/v22.24.0/SHASUMS256.txt.asc)
with `gpgv`. The valid signer fingerprint was
`5BE8A3F6C8A5C01D106C0AD820B1A390B168D356`. Each archive matched its
signed SHA-256 entry. Both thin executables passed strict Apple signature
verification for the Node.js Foundation. Inspection confirmed matching
system library lists, member sizes, offsets, digests and identical licenses.
The [December security release](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)
replaced 22.23.1 as the proposed download before rollout. The linked artifact record owns the sizes, digests and
byte ranges. The CLI admits exactly those bytes after verifying the
compressed file. No filesystem entry from the archive controls a path,
link, mode or script.

**Lifetime and incident response.** Review Node advisories at CLI release
and on publisher notices. Keep the existing record until replaced or
withdrawn. No wall-clock deadline or background service is involved.
An installed copy with valid evidence can still work offline. For a
replacement, recheck the official keys and signed manifest, archive,
member types, executable, license and dependencies. Exercise acquisition,
isolation, publication and removal on each affected architecture before
approving the new record. Preserve earlier receipts for removal.

If release trust changes, stop distribution, add the executable digest
to the withdrawal list, keep earlier withdrawals, and issue a trusted
CLI update. Report the affected release, tell operators to stop using
it and update the CLI, reset affected projects, and qualify a replacement
separately. The updated host checks withdrawals even for manual choices
outside the private folder. An offline installation cannot learn of a
new withdrawal until it receives that update. Keep a missing receipt,
unknown use or a changed file blocked. Never ask an operator to disable
the publisher check.

## Acceptance checks

Use these checks for each qualification. The [implementation record](implementation-log.md#guided-node-setup)
distinguishes terminal, synthetic and real host evidence, including the
working directory where a separate input check stopped dispatch.

- Reproduce matching version plus failed publisher check, correct publisher
  plus wrong version, damaged signed file, inconclusive helper failure
  and a healthy control. Only a proven signature failure gets the signature
  explanation. A normal startup performs zero additional
  scans or downloads. Setup shows feedback within 150 ms on the reference Mac.
  Demonstrate that retry after a timeout with the same selection and grant
  runs a new local check. Toggle the global switch both ways without
  restarting Home, then compare a new chat with an existing one.
- On Home and both idle chats verify Doctor → setup → back, direct
  Settings, saved draft, no lost selection, correct focus after cancellation,
  long paths, 80×24 and wide, inline, no colour, reduced motion, keyboard
  only and a resize below minimum. Verify the shell and JSON contracts.
- With zero, one and several verified matches, exercise retry, offline
  selection, duplicate paths and a changed candidate. No verified local
  path needs a download. Check mismatched launching Node with access off,
  a revoked grant in another terminal, two projects and a stale review.
  Repeat the same selection and reset with concurrent work. Assert the
  same revision. Separately review switching from default to a pinned path.
- Check both Mac archive readers against signed release fixtures. Cover
  other OS builds, architectures, calendar changes, unsupported hosts and
  mismatched local copies. On the advisory [confinement workflow](../../../../.github/workflows/confinement-evidence.yml)
  opt into the Node setup check to exercise actual downloads and
  isolated execution on both Mac architectures.
- Exercise download eligibility, two separate confirmations, network
  refusal, interruption, invalid content, disk exhaustion, concurrent copies,
  stale metadata, withdrawal after download, cleanup failure, reset and
  removal while in use. Cancel selection after a successful download,
  reopen setup from Doctor and reuse the verified copy with no second
  transfer. Verify the destination, existing Node and previous selection
  after every failure.
- In an isolated fixture on a qualified Mac, save, reopen and check an
  eligible explicit test on user request. Observe private preparation and
  enforced stop after withdrawal in the session that observed the grant.
  Check ordinary Auto policy separately in a fresh session without a
  grant. No automatic replay. Unsupported profiles offer no ineffective
  setup. No project tests run during the walkthrough.
- Run workspace lint, strict type checks, tests, build, compiled CLI
  smoke and popup fixtures. Require two review rounds and separate D64
  security review for the executable and network boundaries. Update the
  canonical references and both user guides with the implementation.

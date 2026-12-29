# Native CLI implementation record

**2026-12-27 · Private rehearsal** · [Plan and exit criteria](../cli-native-distribution.md) · [Delivery contract](../../../reference/cli/native-distribution.md) · [Rehearsal runbook](../../../runbooks/rehearse-native-cli.md)

See the [2026-12-28 handoff](README.md) for the first checks on return
and [PR #117 verification](#pr-117-verification) for the latest evidence.
Production remains on the npm installation route. The rehearsal uses private copies, disposable
trust roots and simulated releases. It neither upgrades existing installations
nor authorizes a public download.

## Changes and independent review

The maintainer approved the limited Rust host and the tough TUF client.
[ADR-0275](../../../decisions/0275-install-a-private-cli-runtime-per-platform.md)
and [ADR-0276](../../../decisions/0276-authorize-native-releases-and-updates.md)
record the boundaries at `08664f803`. [ADR-0277](../../../decisions/0277-use-tough-and-python-tuf-for-native-delivery.md)
records the dependency decision at `1203c9656`. Product policy stays in the
TypeScript CLI. No shared engine or database schema change was required.

Each row records the implementation and the corrections from two separate
review rounds. Each round used new reviewers. Commits are local revision IDs.

| Workstream | Implementation | First corrections | Second corrections |
| --- | --- | --- | --- |
| Runtime, archive and launcher | `da662269b` | `bf12457c1` | `0ff4fd2c0` |
| Publication, trust and transactional updates | `04b3d49ce` | `e91c4d04f` | `be8eb4266` |
| Installer handoff, CLI and website | `19ebbd5a4` | `54eb7ed04` | `3d3aa13ae` |

1. Bound the package to the reviewed runtime, native modules, notices and
   host inventory. Isolated the build directory and kept session protection
   across supported subprocesses and Windows launcher exit.
2. Reconciled incomplete publication, maintenance and recovery. Checked
   eligibility and the stored migration ledger before a switch. Protected
   verified recovery data when a selected version is damaged or withdrawn.
3. Kept update choices local to each source. Bound cancellation to the
   reviewed request, connected the open screen to background progress and
   checked consent before each background request. Reviewed installer
   ownership, competing writers, interrupted cleanup, alias repair, bootstrap
   downloads and the guidance in both manuals. A further review identified
   two corrections. Verify the selected release before restoring a missing
   launcher and retain the accepted clock floor through download and commit.

## What happens to npm

The explicit installer can replace the recognized user-owned `relavium`
command once the new package passes its checks. It keeps the original package
and a receipt. No old code runs as part of recognition. A conflicting command
stays untouched. On removal, the verified installer restores the original
command only if its package and receipt still match. Preserve both until then.

The scope excludes importing old npm preferences and maintaining a matrix of
historical npm versions. Operator history stays in place. Native networking
starts in Manual. An earlier automatic preference for npm cannot authorize
the two new destinations.

## Checks on development builds

| Check | Observation |
| --- | --- |
| macOS arm64 | Verified private Node 24.24.0, ABI 137, native modules, SQLite, a saved QuickJS workflow and its history. Used a guarded 80 × 24 pseudo-terminal, a read-only project with non-ASCII characters and an empty tool path. |
| Command ownership | Used disposable profiles for the website link and a personal global npm link. Checked simultaneous installers, a killed coordinator, changed backups, a missing alias, unchanged preferences, refusal of an unrelated command, recovery and removal. Also exercised the actual Bash installer with offline npm fixtures, the native switch, refusal of an npm overwrite and restoration of the original link. |
| Installed updates | Installed the original CLI. Staged a simulated 0.2.1 during an active session, checked offline activation and recovery, refused an incompatible simulated 0.3.0, withdrew a pending release and repaired a damaged tree. Exercised a refused retry with a missing launcher. |
| Trust and storage | Tested real ephemeral TUF signatures, loopback HTTPS, root rotation, expiry, rollback, a revoked background grant and clock checks. Exercised conditional R2 operations against a local service, including conflict, recovery and verification of fetched bytes. npm visibility and hardware signing evidence were simulated. |
| Linux | An earlier x64 launcher build ran in an emulated Debian 12 container without network, system Node or a compiler. No final native Linux qualification follows from this check. |
| Windows | Compared the three npm shim digests against cmd-shim 7.0.0 output. Cross-checked the native architecture API for Windows x64. The executable, PowerShell, CMD, real filesystems and signing still require Windows runs. |
| Site | Exercised the public website and two private target inventories in Chromium, including keyboard, mobile, RTL and copied commands. Checked installer rejection paths, generated EN/TR manuals and deployment packaging. Preview URLs remain isolated. |

**Archive evidence.** The arm64 macOS development build at `3d3aa13ae`
contained 7,474 files. The test archive measured 53,584,917 bytes and
expanded to 183,943,995 bytes. Sealing the same payload again produced
SHA-256 `e4abf3177064bf8e680a2b4cb2e1bf48c0715aacd1a185dd042e4732e23a5cc5`.
This identifies disposable fixture bytes with a test trust root. A fresh key
ceremony produces different bytes.

**Performance sample.** On the first arm64 Mac build, 30 paired runs gave
median help times of 55.10 ms directly and 55.95 ms through the launcher.
The corresponding sample workflow medians were 723.44 and 718.66 ms.
The instrumented Home p95 was 4,874 ms and input readiness p95 was 5,078 ms
under concurrent test load. These runs establish a diagnostic baseline only.
Repeat on clean pilot hardware with an equivalent comparison for Home,
including upgrade space, before applying the performance gate.

## Engineering checks

Workspace lint and typechecking passed, as did
the build, dependency and import fences, the compiled CLI bootstrap,
the bundle closure check, workflow lint and 1,300 acceptance-tool tests.
The Rust suite passed 19 tests plus the separately invoked Python TUF
integration. The native Python suite passed 84 tests with the Windows-only
test skipped on this Mac. The existing installer, packaging and receiver
suites passed 17, 6 and 18 tests respectively.

The shared coverage run passed 14,591 tests with 13 skipped. Aggregate
line and branch coverage from the LCOV file was 96.25% and 92.56% in core,
96.83% and 92.64% in LLM, and 97.38% and 93.08% in MCP. An earlier combined
coverage run during edits reported five failed tests. The affected suites
passed again after the implementation and hint ledger were synchronized.
A fresh full workspace run then passed all six shared packages and the CLI.
The CLI reported 39,024 passed and 92 skipped, for a workspace total of
53,615 passed and 105 skipped. The full CLI run did not collect coverage.

## Delivery integration · 2026-12-28

The [operator runbook](../../../runbooks/native-delivery.md) records the
two public read endpoints, cache policy, protected environments and
unprovisioned signing and storage dependencies. The website still serves
npm. No native production keys, tag, uploaded candidate or release were
created for this rehearsal.

- `08080a3fd` connected separately approved signing, immutable staging,
  npm and finalization to a private operator interface. Installed updates
  use the public trust chain. An hourly, read-only watch is distinct from
  the operator's renewal task. The unconfigured plan selected npm only.
  Both direct trust commands refused the absent root without network I/O.
- First review corrections at `80d7a3a03` bound npm to this staging attempt,
  supported annotated tags, retained a final successful polling response,
  checked stopped npm dispatch independently and restored expired evidence
  privately. Windows previews no longer import Unix receiver locking.
- Second review corrections at `c52df5bae` required completed staging
  even during partial recovery and corrected the workflow rerun procedure.
  A simulated failure on the last target read followed by an unexpected
  npm publication preserved the exposure record and stopped the release.
  With staging complete, a separately approved renewal succeeded without
  publishing npm again. The Python suite passed 122 tests on Apple Silicon
  with one Windows-only skip. The CI and package control suites passed 173.
- Verified the two actual GitHub environment policies through the new
  reader. Checked historical main CI for the commit under the annotated
  `v0.2.0` tag. These observations do not qualify a future release.
- Repeated the Apple Silicon installation with the pinned Node runtime,
  simulated patch and incompatible line. The full offline sequence completed,
  including withdrawal, removal, reinstall and retained history. Independent
  test fixtures exercised the operator and conditional storage protocol.
  Live credential issuance, real platform signatures and populated CDN
  responses are still unverified.

## PR 117 verification

On 2026-12-28 PR #117 was open with 22 commits through `23b61c6bb`.
The following observations extend the earlier development checks. Each
result applies to its recorded revision and test environment.

| Revision | Evidence | Limit |
| --- | --- | --- |
| `1131c6be7` | Pinned the upstream keyring binaries and handled Windows owner-only directories. | Keep the checkout and scratch path checks for all packages. |
| `47d87f912` | Fixed the private exercise directory. Hosted Windows x64 and ARM64 passed TUF interoperability. Intel macOS passed installation. A local Linux ARM64 container completed offline recovery. | Windows packaging stopped at the MSBuild known-folder lookup. Intel macOS has installation coverage only. |
| `41b7854de` | Preserved the Windows build folders. Run `52177911917` passed Linux glibc x64 and ARM64 installation and update. Windows x64 compiled SQLite and then detected a private build path. | The remaining platform trials were cancelled. |
| `23b61c6bb` | Mapped SQLite registration to a logical filename and disabled linker debug output for the private Windows build. Website run `52180639031` and the Sonar quality gate passed. | No website deployment. Sonar reported 135 maintainability findings. Neither Windows native trial reached the fix in the final CI run. |

**CI blocker.** Run `52180634108` completed seven of eight filesystem
profiles. GitHub reported insufficient hosted macOS ARM64 capacity for
jobs `161357535486`, `161364044907` and `161370432514` across attempts 1–3.
The Apple Silicon job never acquired a runner. The Windows and coverage
checks stopped at the missing profile requirement. Packaging and the private
matrix were skipped, so the aggregate check failed. See the
[restart procedure](README.md#first-checks-on-return).

**Local evidence at `23b61c6bb`.** All 28 workspace lint, typecheck and test
tasks passed, including 39,024 CLI tests with 92 skips. All seven build tasks
passed. The native Python suite passed 129 tests with two Windows-only skips.
A fresh Apple Silicon development build passed command takeover, interrupted
download, activation after an active session, offline recovery, withdrawal,
repair and reinstall. The patch `0.2.1` and incompatible `0.3.0` were simulated.
The earlier 30-pair Apple Silicon sample at `47d87f912` measured Home p95
of 884 ms and input readiness p95 of 917 ms. Repeat on clean pilot hardware.

**Public state at pause.** The registry reported `relavium@0.2.0` as latest.
The website installer returned 200. The downloads target prefix and update
timestamp returned 404 over validated HTTPS with no redirects and dynamic
cache responses. These checks do not validate populated objects or write
access. Both native GitHub environments still required a reviewer, disallowed
admin bypass and restricted deployment to `v0.*.*` tags.

## Review of the updated PR head

Two independent review reports covered [PR 117](https://github.com/HodeTech/Relavium/pull/117)
through `28de3efd14874122f6ea88f440b472579e7e9f40`. The PR description
also records 191 Node checks, a 51,976,416-byte private Apple Silicon
archive at `47d87f912` and a Sonar result with 135 maintainability findings
and zero open bug or vulnerability findings. These are historical results.

- [CI 52425188313](https://github.com/HodeTech/Relavium/actions/runs/52425188313)
  failed. Seven adapter profiles completed. The Apple Silicon producer
  did not run its steps. Packaging and the native pilot did not qualify
  this revision. Obtain all required checks and both native Windows
  installation and update trials on the corrected head. Record SHA, run,
  attempt, architecture and artifact digest together.
- [Website 52425196165](https://github.com/HodeTech/Relavium/actions/runs/52425196165)
  passed the Windows npm installer and local history job. The macOS
  brand export was cancelled. A website check cannot supply native runtime evidence.
- **Scope decision outstanding.** Review the [open-source plan](../open-source-review.md)
  change in `da88d60ba` and the [phase 2.7 plan](../phase-2.7-agent-workflow-coordination.md)
  and analyses in `28de3efd1` separately. Record their inclusion and
  maintainer disposition in the PR or separate those changes before merge.
  Neither constitutes distribution acceptance.

### Corrections against `28de3efd1` · 2026-12-29

The review covered the two reports together. Separate implementers worked
on the host, release tooling and CLI. Independent reviewers checked the
integrated changes and the release and user-facing paths. The security
pass on the local diff leaves the protected release review open.

| Area | Correction | Regression evidence |
| --- | --- | --- |
| Package custody | Stop admission before packing if any production configuration appears. Bind the original npm adapter digest to the build and signed payload. Check the entire file set, modes, approved entitlements and toolchain before acceptance. | Candidate success and mismatch cases, package guard, build, signing, bundle and notice tests. Interrupted moves leave the receipt unpublished. Retry with a fresh output path. |
| Operator and delivery | Verify the pinned runtime checksum signature, private files and exact TUF metadata links. Require distinct Stage and Finalize approvals, the matching run attempt and an eligible result. Serialize publication. | Locked Python suite, including a loopback TLS exchange for token acquisition and delivery, malformed responses, approval reuse, stale attempts and interrupted publication. |
| Host lifecycle | Recover a damaged takeover, preserve pending work until selection commits and bind cleanup to the request it displaced. Recheck consent, ownership and session contention. | Rust rotation, checkpoint, transport, launch, recovery and takeover tests. The cross-language test runs separately with the locked Python environment. |
| Updates | Share the release path grammar while preserving the pre-1.0 delivery policy. Keep an existing selection usable offline. Preserve concurrent preferences and report the correct action when checks, staging or cancellation fail. | Exercise npm command results, actual child-process handoff, missing readiness, abort, locked cleanup, mode changes, skip, popup navigation, 80×24 notices and the Home indicator. |
| Installers and CI | Run installer and preview checks in both CI modes. Verify production publisher pins before setup. The default Windows test builds the checked-out CLI and loads a distinct SQLite binding in each temporary stage. | Verify generated bytes, receiver exclusions, partial downloads, full and restricted inventories and production-format publisher fields in Chromium. The preview uses synthetic identities. |
| Contract and planning | Align the [command reference](../../../reference/cli/commands.md), manuals, lease order, npm decision amendment and operator procedures. Restore review consent and budget controls. Separate current delegation limits from phase proposals. | Link and generation checks. The 43 temporary probes remain historical observations. New capacity claims require reproducible inputs, assertions and outputs. |

Integrated review also found that an interrupted recovery could retire
the wrong request, a busy cache could obscure an already confirmed switch
and a changed preference could appear as a broken launcher. Added tests
for each. A second pass caught the production preview pin format and the
need to load the staged SQLite binary in the Windows cleanup test.

### Local verification of the corrections

On Apple Silicon with Node 22.23.1 and pnpm 9.12.3 the final
`pnpm ci:workspaces` run passed lint, type checking and 53,689 tests
with 105 skipped. The CLI ran afresh with 39,098 passing and 92 skipped.
Turbo reused the six shared package test results. All seven workspace
builds passed. A separate filtered install and build of the CLI and its
dependencies also produced a working `--version` command.

- All 1,308 acceptance-tool tests passed, along with tool lint and type
  checks, test isolation, actionlint, formatting and link and skill checks.
- The locked Python environment ran 164 tests with 162 passing and two
  Windows-only skips. Rust formatting and Clippy passed. The all-features
  run passed 46 tests. The separately selected Python TUF interoperability
  test also passed.
- The website suites passed 47 tests. Chromium exercised the public site,
  two rehearsal inventories and a production-format preview across six
  languages and 18 templates. A local staged SQLite binding executed
  `SELECT 1` from a path containing spaces and Unicode. The Windows
  PowerShell, file locking and native update trials remain outstanding.

These results cover the local changes after the reviewed commit. They
provide no hosted verdict for the next PR revision.

### Maintainer review

```text
Review development against 28de3efd14874122f6ea88f440b472579e7e9f40.
Include untracked files if reviewing the local corrections before commit.
Use ADRs 0121, 0272 and 0274–0277. Follow the CLI handoff and recovery
through tools/website and tools/native-cli to the release jobs. Verify
consent during concurrent updates, adapter provenance, approval identity
and refusal before packing. Check the separate security review and the
hosted evidence on the exact revision. Report missing evidence separately
from code defects. Leave publication and production configuration off.
```

## PR 117 quality gate and rehearsal follow-up · 2026-12-29

The follow-up covers `4612df3227a21999292b2200fa1f030dcfb310da`.
[CI 52464471147](https://github.com/HodeTech/Relavium/actions/runs/52464471147)
failed in five native matrix jobs. The required aggregate reported their
result. The advisory macOS metadata job could not acquire a runner.
The [website run](https://github.com/HodeTech/Relavium/actions/runs/52464477626)
passed. The [Sonar check](https://github.com/HodeTech/Relavium/runs/162303262443)
reported a new-code security rating of C. The PR issue list held three
security findings and 164 maintainability findings at that revision.

- On Linux and Apple Silicon the helper reached the interrupted SQLite
  journal exercise. Under the pilot's `0002` umask the child created a
  `0664` readiness file. The parent correctly refused a group-writable
  proof. Create each proof with `0600`, including rechecks immediately
  before the switch. Keep the restrictive parent check and the pilot umask.
- Both Windows runners stopped while generating a disposable signing key.
  The [pin test](../../../../tools/native-cli/test_verify_pins.py) uses a
  public fixture with a signed synthetic checksum list. The real verifier
  checks the signer and refuses altered bytes. A separate test changes
  each configured digest in turn. No test key authorizes a release.
- The Windows website check disables install scripts and explicitly
  rebuilds only the locked SQLite driver. The [runtime pin check](../../../reference/cli/native-distribution.md#package)
  and [rehearsal preview](../../../runbooks/rehearse-native-cli.md#check-the-private-website)
  accept fixed file names in private working directories. Production
  previews still require the approved production root.
- Refactor the affected CLI, operator, website and host paths while keeping
  the signed field names, ASCII version grammar, approval order, command
  messages and failure checks. Reassess the next Sonar analysis and each
  platform job on the pushed revision.

## Hosted CI at `4cd25c9bd` on 2026-12-29

[Run 52533307796](https://github.com/HodeTech/Relavium/actions/runs/52533307796)
completed all eight filesystem profiles by attempt 3. The Linux x64 and
ARM64 private installation and update trials passed. Intel Mac passed
installation. Both [Windows x64](https://github.com/HodeTech/Relavium/actions/runs/52533307796/job/162582058200)
and [Windows ARM64](https://github.com/HodeTech/Relavium/actions/runs/52533307796/job/162582058195)
built SQLite and rejected a private path in the addon. GitHub could not
allocate Apple Silicon for the metadata, installed consumer or private
rehearsal jobs. The joins failed. See the
[timing analysis](../../../analysis/ci-duration-2026-12-29.md#hosted-comparison-after-parallelization)
for comparable groups and queue time.

The follow-up checks both possible path sources in the
[private build](../../../reference/cli/native-distribution.md#package).
The failure log does not identify which string remained. Generating both
Windows Release projects with the pinned Node 24.24.0 build tools showed
debug output disabled, the C++20 option retained and the Node delay-load
hook intact. A separate C source probe for both Windows architectures
verified that remapping changes the embedded file path to a logical one.
These local checks still require confirmation by both complete Windows
installation and update trials.

## Windows rehearsal ownership on 2026-12-29

At [`fae06b281`](https://github.com/HodeTech/Relavium/actions/runs/52554777654)
both Windows candidates passed the SQLite and host binary path checks.
The first offline install stopped at the operator ownership check, before
creating the writer lock or loading the kit. The helper returned `changed`
before it could inspect the unrelated npm command.

On each hosted [x64](https://github.com/HodeTech/Relavium/actions/runs/52585733021/job/162714010349)
and [ARM64](https://github.com/HodeTech/Relavium/actions/runs/52585733021/job/162714010838)
machine, the default PowerShell step created the temporary home, AppData
and Local directories with the Administrators group as owner. The same
Python code under Git Bash assigned all three to the current user.
With the verifier and installer in the same shell, the unmodified helper
rejected the unrelated command with `conflict` and preserved its bytes.
The locked verifier loaded an exported kit against the original public
root saved before publication. These focused checks used disposable
archives and keys.

The separate [x64](https://github.com/HodeTech/Relavium/actions/runs/52584089569/job/162708309341)
and [ARM64](https://github.com/HodeTech/Relavium/actions/runs/52584089569/job/162708309301)
rehearsal jobs also passed installation, simulated updates, repair and
removal on current-host builds with diagnostic markers. Their parent run
failed in a separate short probe that supplied a linked Cargo output.
The focused checks above used independent copies as the packager does.
Only the regular CI matrix verifies the exact packed npm candidate.

The [workflow test](../../../../tools/ci/require-packed-cli.test.mjs)
requires the candidate pilot to use Bash and propagate failures. The
installer still requires the current user as owner and checks each
directory's access control list. See the
[rehearsal procedure](../../../runbooks/rehearse-native-cli.md#locked-environment-and-private-paths)
and the [timing results](../../../analysis/ci-duration-2026-12-29.md#third-hosted-sample).

## Outstanding release evidence

- Run the [private matrix](../../../../.github/workflows/native-cli.yml)
  against the exact packed npm candidate. Qualify each advertised architecture
  on actual supported systems, including terminal accessibility, credential
  continuity, migration, rollback, clean install, proxy and offline use.
  Keep the [platform limits](../cli-native-distribution.md#platform-matrix)
  visible. A 32-bit Windows shell on a supported 64-bit host can select a
  64-bit installer. There is no native Windows x86 build.
- Retain the approved dependency advisory review for the exact Cargo and
  Python locks. Lock integrity and license inventory checks do not supply it.
- Verify protected pre-pack signing and the real approval history and OIDC
  claims for separate Stage and Finalize jobs before enabling production.
- Confirm component rights, independent custody, real platform signatures,
  notarization where required, the production TUF root, signer recovery,
  metadata renewal and the protected release job. Verify Cloudflare R2
  permissions, populated responses, cache behavior and restore with approved infrastructure.
- Complete the [release UAT](../cli-native-distribution.md#release-rehearsal-and-uat)
  with actual users and services, retain evidence for the exact signed bytes,
  and obtain a separate release decision before changing public install links.

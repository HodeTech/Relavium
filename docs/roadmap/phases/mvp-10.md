# MVP-10 — Prepare and release the CLI

> Status: [Published and verified](#verified-publication) · `relavium@0.2.0` · 2026-12-24

## Scope and baseline

Ship the CLI under [MVP-A22 and MVP-A23](phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04)
and [D59, D64 and D70](../current.md#wave-gating-decisions).
The [MVP-12 results](mvp-12/results.md) and [review corrections](mvp-12/general-review-corrections.md)
carry forward from [PR #110](https://github.com/HodeTech/Relavium/pull/110)
(`2d32609d4`) and [PR #111](https://github.com/HodeTech/Relavium/pull/111)
(`d262dda0f`). The latter merge and the starting `development` commit
`064678183` have the same tree. Their check results belong to different commits.

## Implementation and review

1. **Upgrade and first use.** Exercise a populated 0.1.1 home through
   production migration, readback and a second open. Verify provider
   lookup with a synthetic keychain. Check unsupported workflow grants.
   Align version, [upgrade notes](../../../apps/cli/CHANGELOG.md), first-run
   tutorials, manuals and website with the actual CLI.
2. **Release admission.** Implement [ADR-0121](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)
   using the existing public package verifier and the four installed
   consumers. Bind admission to the tag, main CI, package identity and
   reviewed production qualification. Test refusals and retry behaviour.
   Keep the [packaging contract](../../reference/cli/packaging.md) and
   [operator procedure](../../runbooks/release-a-surface.md) aligned.

Review each increment twice with fresh reviewers. Review release authority
separately under D64. A maintainer reviews the final `development` → `main`
checkpoint before tagging. Do not use a prerelease to rehearse publication.

## Release evidence

The checklist below applies to each candidate. The [publication record](#verified-publication)
separates the checks reproduced for v0.2.0 from maintainer attestations.

| Requirement | What to verify |
| --- | --- |
| Local upgrade | The [earlier readback](../../analysis/UAT/cli-uat-2026-12-20/release.md#upgrade-and-readback) and [candidate rehearsal](#upgrade-and-first-use-checks) cover different migration heads. See the [installed upgrade](#installed-upgrade) for the npm fixture. Check credential stores and additional hosts separately. |
| Platforms and users | Record [terminal and participant evidence](../deferred-tasks.md#terminal-qualification), including a real Windows Home and chat, legacy console, popup, held-key and assistive technology trials. See also [MVP-12 qualification](mvp-12/results.md#qualification-and-rollback). Headless Windows checks prove a different path. |
| Live models | Run a manual three-provider turn with authorized accounts. Keep [provider conformance](../deferred-tasks.md#provider-conformance) separate. |
| Production Web and network MCP | [Qualification](mvp-7/results.md#what-remains-to-qualify) includes both language scores, service and billing review, real credential stores, withdrawal, cancellation, operator trials and installed performance. |
| Protected delivery | [GitHub controls](#github-release-controls) verified after merge. Recheck at release. Verify npm publisher trust, 2FA, credential retirement and the [installer status](../deferred-tasks.md#website-installer-lifecycle-scripts). Verify provenance after publication. |
| Before approval | Record exact main SHA, push CI, protected tag, native profiles, four installed receipts, tarball digest, production evidence and human review. |
| After publication | Verify registry bytes, publisher binding, provenance and post-install checks before closing M3.5 and the 2.6.F release clause of M2.6-1. |

Keep account details, credentials, chat text and private evidence out of
this record. Record the tested source, package digest, platform, outcome
and a non-sensitive evidence reference.

## Upgrade and first-use checks

On 2026-12-23, macOS arm64 with Node 22.23.1 and pnpm 9.12.3:

- The [seeded test](../../../apps/cli/src/db/upgrade-0-1-1.e2e.test.ts)
  pins the five SQL migrations and journal times from `v0.1.1`. It checks
  two messages, session attribution and costs, the workflow snapshot,
  eight events, configuration, credential reference and lookup through
  a memory keychain after migration and again after closing and reopening.
  Native keychain access still needs an installed trial.
- Built the [original tag](https://github.com/HodeTech/Relavium/tree/v0.1.1)
  from a Git archive with its own frozen offline dependencies. Ran the
  [hello workflow](../../../site/hello.relavium.yaml) in a temporary home,
  closed it and backed up that directory. The new CLI read all eight
  original events identically twice. Both opens showed 67 migrations,
  unchanged preferences, mode 0600, intact SQLite data and no foreign key
  errors. The old CLI read identical events on a separate restore of the
  five-migration backup. The upgraded home still had 67. This rehearsal
  covers this fixture on one host. It gives no assurance for old writers
  sharing a migrated database.
- In an 80×24 tmux session with an empty home, ran **Try a sample workflow**
  with Ctrl+Y, changed the input from 3 to 5 and returned to Home. The
  results were 6 and 10. A separate shell run verified the saved example,
  log readback, provider list and chat list. Each of the four grants in the
  [upgrade notes](../../../apps/cli/CHANGELOG.md#unreleased) returned exit 2
  with a host capability explanation before model use.
- The manual generator, seven installer tests and browser smoke passed,
  including six languages, eighteen templates, keyboard and mobile
  navigation, approval, refusal, search and download. These checks exercised
  local pages. They do not qualify the installer lifecycle policy.

## Review and admission checks

Two rounds used fresh reviewers for each increment. The release reviews
included a separate security assessment under [D64](../current.md#next-work--the-cli-mvp).

- First-use round one corrected the version distinction at the install
  command, the installed changelog link and the old history fixture. The
  fixture now reflects the original output step, all three step costs
  and the normal closed session with no title. Round two exposed the
  missing warning beside the first copy button and source builds. It also
  identified the former count defaults and out-of-range repository
  settings. The [migration instructions](../../../apps/cli/CHANGELOG.md#unreleased)
  now cover both. A fresh cumulative check confirmed the corrections.
- Release round one found incomplete proof of a prior pack and inherited
  npm settings. Admission checks the earlier job identity and requires
  evidence that upload was skipped. The isolated shell rechecks the digest
  before invoking npm. A shell test substitutes a local probe, verifies the
  cleared settings and rejects changed bytes. The guard tests also check
  the directory that was verified, the output file and sparse module loading.
  The [runbook](../../runbooks/release-a-surface.md#release-steps)
  distinguishes artifact retention from the initial npm trust deadline.
  The package changelog has a neutral version heading until the repository
  can record a real tag and publication date.
- Release round two confirmed the earlier corrections. The independent
  security sitting found no remaining blocker, high or medium issue in
  the reviewed implementation. The operator and pipeline reviews led to
  rejection of a preset npm identity, a correction to the compiler order
  and a clearer timeline for setting up the publisher. The focused checks
  passed again. This review gives no authority to publish.

### Local checks on 2026-12-23

- Workspace lint and typecheck, tests and build passed. The suite reported
  53,462 passed and 105 skipped. The CLI accounted for 38,871 passes.
  Enforced package coverage recorded 94.76% lines and 91.56% branches.
  The separate Web gate reported 1,007 passes, one skip, 92.44% lines
  and 85.73% branches. These percentages apply to the respective suites.
- One repeat exposed an intermittent Home `/activity` test failure. The
  [two host journeys](../../../apps/cli/src/render/tui/home-flow-popups-hosts.test.tsx)
  used visible text as a signal to send Up. They now wait for the host's
  acknowledgement of the open frame. A single Up must still close the
  popup. Six repetitions of all four variants, 68 related tests and the
  full workspace rerun passed. Both focused reviews confirmed the product
  input guard and timeout are unchanged.
- The acceptance tooling suite passed 1,295 tests. A focused set of 199
  tests passed after the second review. Test isolation, migration sync,
  catalog export, media packaging, overflow capture, budget replay and
  the offline reviewer evaluation also passed. No live model was called.
- The compiled CLI passed 177 bootstrap controls, workflow execution,
  MCP cleanup and budget recovery. The package boundary check reported
  253 outputs and 18 external dependencies. Both edited workflows passed
  `actionlint`. The tool suite checks local scripts and synthetic GitHub
  and registry responses. It cannot validate a live publishing credential.
- With tmux 3.7b, all 37 [glyph probes](mvp-11/spike/README.md)
  matched. Both full-screen prototype sizes passed 15/15 checks each.
  The original inline prototype passed 12/14. Its deliberately oversize
  27-row region in 24 rows lost earlier output. The threshold probe
  reproduced the [ADR-0148 limit](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
  at 24 rows. In the actual CLI, `/doctor` survived 80×24 → 110×30 →
  76×21 → 80×24 in both modes, showing the size notice at 76×21.
  With `--no-alt-screen`, three more open/close cycles and exit retained
  prior shell output and left no stale popup.
- Local package production stopped at the incomplete native inventory.
  The development host has only its own adapter. As a compatibility check,
  the shared verifier accepted the archive and 403-file inventory from
  the [preceding main build](https://github.com/HodeTech/Relavium/actions/runs/51365785675)
  at `d262dda0f`. The publish guard independently rejected it outside a
  protected tag run. This old CI artifact provides no candidate release
  evidence.

## PR #112 merge checkpoint

On 2026-12-24 (Europe/Istanbul), [PR #112](https://github.com/HodeTech/Relavium/pull/112)
merged `development` at `fdd392e97` into `main` as `a4d074050`.
The two commits have the same Git tree (`880d14053`). Keep their check
results and their independently built archives separate.

- At `fdd392e97` the [push CI](https://github.com/HodeTech/Relavium/actions/runs/51399315972)
  passed all 30 jobs on attempt 10. The [website checks](https://github.com/HodeTech/Relavium/actions/runs/51399334173)
  passed on attempt 4 without deployment. Sonar passed with zero open
  issues on the PR. All nine inline review threads were resolved.
- The [build-only rehearsal](https://github.com/HodeTech/Relavium/actions/runs/51399316052)
  passed on attempt 5 using the archive produced on attempt 3. No publish
  job ran. Several macOS jobs received no runner. Separately, the
  [Intel reservation test](https://github.com/HodeTech/Relavium/actions/runs/51399316052/job/158826310326)
  failed once and [passed on retry](https://github.com/HodeTech/Relavium/actions/runs/51399316052/job/158838164253).
  The exact cause is unknown. The same test passed 24 consecutive runs
  locally on macOS arm64 and all four related tests passed together.
- Each PR archive passed independent verification of all 403 files and
  four installation reports. The two archives differed in Windows build
  metadata, the native inventory and package manifest key order. Each
  set of consumers used one digest throughout its own run.

| Source | Workflow | Archive SHA-256 |
| --- | --- | --- |
| `fdd392e97` | CI | `08b060d228e0c6f69fb905adabd1256806e2b98022e7a0e180d31d769ef1efa2` |
| `fdd392e97` | Release CLI dispatch | `f90c3eb8b28ec50f7975b377f1da9407f276e53fb2b15a70dac8148e4b411499` |

On the first [main push attempt](https://github.com/HodeTech/Relavium/actions/runs/51465507591/attempts/1),
the macOS arm64 profile received no runner. The dependent checks could
not verify the native assets. Require a successful run for the exact
release commit.

The [main Sonar analysis](https://github.com/HodeTech/Relavium/runs/159048445563)
failed on the existing [installer issue](../deferred-tasks.md#website-installer-lifecycle-scripts).
The file was unchanged in PR #112. Track this separately from Actions.

### GitHub release controls

Configured after the merge and verified by reading back the active rules
on 2026-12-24. These controls did not govern PR #112 retroactively.

- The [main ruleset](https://github.com/HodeTech/Relavium/rules/30376298)
  requires a PR and the existing workspace aggregate, engine coverage
  and Windows checks from GitHub Actions. After PR #113 merged on
  2026-12-24, the maintainer enabled a PR-only exception for the
  repository `admin` role. Administrators can merge a PR before checks
  finish. Direct pushes remain blocked. The exception does not change
  the successful main push evidence required for publication.
  It does not require an additional reviewer or an up-to-date base.
  The ruleset does not apply to `development`.
- The [release tag ruleset](https://github.com/HodeTech/Relavium/rules/19758431)
  now restricts updates as well as creation, deletion and non-fast-forward
  changes to `v*` tags. The two existing repository role exceptions are
  unchanged. Never move a published tag.
- The `release` environment has one deployment policy, for tags matching
  `v*`, and one named user reviewer. Administrator bypass is disabled.
  With a single administrator, the initiator can approve their own run.
  Revisit self-review when a second maintainer is available.

Verification used the effective branch rules, required check identities,
tag ruleset and deployment policy. No test push, deployment or approval
was performed. The repository publishing credential was still present
at this check. Its retirement and npm publisher setup remain
[maintainer actions](../../runbooks/release-a-surface.md#release-steps).

### Installed upgrade

On 2026-12-24, macOS arm64, Node 22.23.1 and pnpm 9.12.3, verified the
published `relavium@0.1.1` archive against its registry SHA-512 integrity
value. Installed it and the rehearsal package outside the workspace with
separate temporary homes. Only `better-sqlite3` and `esbuild` could run
dependency build scripts. Both installed CLIs passed version and help.

The published CLI ran the [sample](../../../site/hello.relavium.yaml).
After closing it and taking a backup, the candidate read the same eight
events twice. The operator database went from five to 67 migrations,
preserved mode 0600 and passed SQLite integrity and foreign key checks.
Configuration stayed identical. The old CLI read all eight events from a
separate restore at five migrations. The upgraded home remained at 67.
The candidate also ran the sample and read its logs. Each of the four
[unsupported grants](../../../apps/cli/CHANGELOG.md#unreleased) exited
with code 2. In an 80×24 tmux session, skipping setup and opening
`/workflows` offered `s` in an empty project. After confirmation the
sample doubled 3 to 6 and 5 to 10. Returning to Home and exiting left
no files in the project. No live model or installed credential store
was exercised.

## Release decision

The maintainer confirmed completion of the Windows terminal, participant,
three-provider, bilingual Web and network MCP trials and service checks.
The original field reports were unavailable for independent review.
The maintainer approved the tagged archive in GitHub under evidence
`MVP10-20261224-51577249681-4`. This approval covers that archive only.
Keep the [terminal matrix](../deferred-tasks.md#terminal-qualification)
open wherever individual results are missing.

## Verified publication

On 2026-12-24 npm published [relavium 0.2.0](https://www.npmjs.com/package/relavium/v/0.2.0)
as `latest`. This closes M3.5 and the 2.6.F release clause of M2.6-1.

- **Source.** The protected [v0.2.0 tag](https://github.com/HodeTech/Relavium/tree/v0.2.0)
  points to `5cd609f925a625a1abf12502c5cbdbfd21cf5547` on `main`.
  [Push CI](https://github.com/HodeTech/Relavium/actions/runs/51490756202/attempts/2)
  passed all 30 jobs. The [rehearsal](https://github.com/HodeTech/Relavium/actions/runs/51521756617/attempts/4)
  completed without publishing. Each run produced its own archive.
- **Package.** The first three tag attempts lacked a macOS arm64 runner.
  Attempt 4 produced the only release archive, with 403 files and eight
  native profiles. The installation receipts covered Node 24.24.0 on
  Linux, macOS and Windows and Node 22.0.0 on Linux. The verified SHA-256
  was `d3f55ff93b00a28cf5ef9b66d4f7db1046271c7cc65f08c7d7567ba5c0585d2f`.
  The installed upgrade preserved all eight events across two opens and
  a separate backup restore on macOS arm64, Linux arm64 and emulated Linux x64.
- **Approval.** The [fourth attempt](https://github.com/HodeTech/Relavium/actions/runs/51577249681/job/159439069538)
  recorded an empty approval comment. Admission stopped with
  `NETWORK_PROFILES_UNQUALIFIED` and skipped Publish. Only the failed job
  ran again. After rechecking the original archive and receipts, the
  maintainer entered the attempt 5 attestation. The [release workflow](https://github.com/HodeTech/Relavium/actions/runs/51577249681/attempts/5)
  published once through the npm trusted publisher.
- **Registry.** The [published bytes](https://registry.npmjs.org/relavium/0.2.0)
  matched the approved archive byte for byte, including SHA-256 and npm
  SHA-512 integrity. The version and `latest` had the same integrity.
  Verification covered the registry signatures, the publish attestation
  and [build provenance](https://search.sigstore.dev/?logIndex=4577836855)
  for this repository, `release.yml`, the tag, commit and fifth attempt.
- **Installed CLI.** The deployed [installer](../../../site/install.sh)
  matched the reviewed script. On macOS arm64 with Node 22.23.1 the
  default install passed version, help, Home setup, the interactive
  sample, a saved workflow and history readback. Reinstallation preserved
  the saved run’s complete JSON output. A separate npm 12.2.3
  global installation in a temporary prefix passed the same file sample
  and readback with build scripts allowed only for `better-sqlite3`.
  Clean Linux containers installed the exact version on arm64 with
  Node 22.23.1 and emulated x64 with Node 24.22.3.
  Both passed the sample and history checks and retained a working
  launcher after a failed update.
- **Chat.** With no provider configured, cancelling setup reported the
  missing key. In a separate disposable home, model discovery and
  approval used a loopback fixture serving a synthetic streaming reply.
  Home displayed the first reply, `relavium chat --continue` restored
  both messages after restart and the second turn completed. No paid
  provider was involved in this check.
- **Credential retirement.** npm required 2FA and disabled token
  publishing before approval. The former publishing token was already
  revoked. At the maintainer's request the unused repository secret
  stayed in place through the first verified trusted release. It was
  then deleted. Checks found no `NPM_TOKEN` in the repository, the
  `release` environment or inherited organization secrets.

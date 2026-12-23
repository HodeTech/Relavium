# MVP-10 — Prepare and release the CLI

> Status: Implementation ready for review on `development` · 2026-12-23
>
> Publication is blocked pending the evidence below. The package version
> identifies a candidate until npm and its provenance have been verified.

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

| Requirement | Evidence or outstanding work |
| --- | --- |
| Local upgrade | The [earlier readback](../../analysis/UAT/cli-uat-2026-12-20/release.md#upgrade-and-readback) and [candidate rehearsal](#upgrade-and-first-use-checks) cover different migration heads. The installed credential store and other host trials remain open. |
| Platforms and users | Record [terminal and participant evidence](../deferred-tasks.md#terminal-qualification), including a real Windows Home and chat, legacy console, popup, held-key and assistive technology trials. See also [MVP-12 qualification](mvp-12/results.md#qualification-and-rollback). Headless Windows checks prove a different path. |
| Live models | Run a manual three-provider turn with authorized accounts. Keep [provider conformance](../deferred-tasks.md#provider-conformance) separate. |
| Production Web and network MCP | [Qualification](mvp-7/results.md#what-remains-to-qualify) remains open. Include both language scores, service and billing review, real credential stores, withdrawal, cancellation, operator trials and installed performance. |
| Protected delivery | Verify release environment review and tag policy, npm publisher trust, 2FA, provenance and retirement of repository credentials. Verify the current [branch rules](../deferred-tasks.md#watch-list) and installer status. |
| Before approval | Record exact main SHA, push CI, protected tag, native profiles, four installed receipts, tarball digest, production evidence and human review. |
| After publication | Verify registry bytes, publisher binding, provenance and post-install checks. Leave M3.5 and the 2.6.F release clause of M2.6-1 open until verified. |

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


## Release decision

Hold the tag. On 2026-12-23 GitHub reported an active `v*` tag ruleset,
an unprotected `main` and no configured `release` environment. Recheck
the effective rules and the [operator prerequisites](../../runbooks/release-a-surface.md#cli-npm)
before requesting publication. The registry served `0.1.1` and a direct
lookup of `0.2.0` returned 404. No credential change, publisher setup,
tag creation or registry write was part of these checks.

Record PR checks against their own head. The next steps are maintainer
review, closure of the outstanding platform and production gates,
verification of the final main push, then a separately authorized tag
and [publication procedure](../../runbooks/release-a-surface.md#release-steps).

# MVP-10 — Prepare and release the CLI

> Status: In progress on `development` · 2026-12-23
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
| Local upgrade | The [earlier readback](../../analysis/UAT/cli-uat-2026-12-20/release.md#upgrade-and-readback) covered a previous migration head. Repeat on the candidate and rehearse rollback with a private copy. |
| Platforms and users | Record [terminal and participant evidence](../deferred-tasks.md#terminal-qualification), including a real Windows Home and chat, legacy console, popup, held-key and assistive technology trials. See also [MVP-12 qualification](mvp-12/results.md#qualification-and-rollback). Headless Windows checks prove a different path. |
| Live models | Run a manual three-provider turn with authorized accounts. Keep [provider conformance](../deferred-tasks.md#provider-conformance) separate. |
| Production Web and network MCP | [Qualification](mvp-7/results.md#what-remains-to-qualify) remains open. Include both language scores, service and billing review, real credential stores, withdrawal, cancellation, operator trials and installed performance. |
| Protected delivery | Verify release environment review and tag policy, npm publisher trust, 2FA, provenance and retirement of repository credentials. Verify the current [branch rules](../deferred-tasks.md#watch-list) and installer status. |
| Final checkpoint | Record exact main SHA, CI, tag, native profiles, four installed receipts, tarball digest, human review, registry integrity, provenance and post-install checks. Leave M3.5 and the 2.6.F release clause of M2.6-1 open until release. |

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

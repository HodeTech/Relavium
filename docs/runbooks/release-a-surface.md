# Release a Surface

> The CLI ships through [verified npm releases](../roadmap/phases/mvp-10.md#verified-publication).
> [Native CLI rehearsal](rehearse-native-cli.md) also checks that artifact.
> [Native delivery](native-delivery.md) requires separate credentials and approval.
> Public native delivery, Desktop and VS Code releases are pending.

This runbook covers the Phase-1 release channels. The
three surfaces ship through three different channels, but they all build on the same
engine packages, so a release always starts from a green engine build (see
[architectural-principles.md](../standards/architectural-principles.md) §1 and
[local-dev-setup.md](local-dev-setup.md)).

For the package layout referenced below, see
[project-structure.md](../project-structure.md). For pinned versions, see
[tech-stack.md](../tech-stack.md).

## Surfaces and channels

| Surface | Artifact | Channel |
|---------|----------|---------|
| Desktop (`apps/desktop`) | `.dmg` (macOS), platform installers (Windows/Linux) | Planned direct download |
| CLI (`apps/cli`) | npm package | `npm install -g relavium` |
| VS Code extension (`apps/vscode-extension`) | `.vsix` | Planned VS Code Marketplace release |

> The [service ownership review](../roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review)
> covers the API and Portal. Their releases are outside this runbook.

## Pre-release gate (all surfaces)

Before preparing the artifact, verify these conditions.

1. Engine packages (`packages/shared`, `packages/llm`, `packages/core`) build and pass
   tests.
2. The shipping surface has the intended version and changelog.
3. `pnpm build` succeeds for the target surface and its dependencies via Turborepo.

## Desktop (`.dmg`)

To be expanded. Will cover: Tauri v2 bundling per platform, code signing /
notarization (macOS), the WebView2 expectation on Windows, and producing the download
artifacts referenced in the day-one DX.

## CLI (npm)

Use [Release CLI](../../.github/workflows/release.yml) for `relavium`.
[ADR-0121](../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)
allows a limited pre-1.0 release. Complete the
[MVP-10 prerequisites](../roadmap/phases/mvp-10.md#release-evidence)
before approving publication. Registry verification and post-install trials
follow publication and are required to close the milestone.

### What the build produces

The [public package](../reference/cli/packaging.md) ships the executable
`dist/index.js`, lazy runtime chunks, native adapter profiles, migrations,
public manifest and documentation. Third-party runtime packages install
separately. The producer verifies the maps and discards them. No original
TypeScript map archive is available for these releases.

### Maintainer obligations (not in code)

Before requesting a release, record who verified each item and when.
Keep credentials and private evidence outside the repository.

1. Verify the `main` review and CI rules, protection of the workflow,
   and the active `v*` ruleset limiting creation, update, deletion and
   bypass rights to authorized maintainers. Freeze changes while publishing.
   A workflow modified on an untrusted tag cannot protect itself.
2. Create the GitHub `release` environment **before** the first tag.
   Allow only the selected **tag** pattern `v*`. Require a named
   maintainer as an individual reviewer. Disable administrator bypass
   and prevent self-review when a second maintainer is available. Verify
   the [deployment policy](https://docs.github.com/en/rest/deployments/branch-policies)
   and [environment](https://docs.github.com/en/rest/deployments/environments)
   settings. An automatically created environment or team-only review
   cannot satisfy admission.
3. Check npm package owner access and 2FA. Audit **all** trusted
   publishers for `relavium`. Resolve any unexpected publishing authority
   before continuing. Prepare a single
   [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/)
   with GitHub Actions, owner `HodeTech`, repository `Relavium`, workflow
   `release.yml`, environment `release` and direct publish permission.
   Leave separate distribution tag management disabled. Use a GitHub-hosted
   runner, Node 24 from `.nvmrc` and npm ≥11.5.1. Schedule creation of a
   new connection for the approval step below.
4. Verify the upgrade and first-use evidence, a real Windows terminal,
   a manual three-provider trial and the
   [production exit checklist](../roadmap/phases/mvp-7/qualification.md#exit-checklist).
   Review the [changelog](../../apps/cli/CHANGELOG.md) against the
   candidate. Confirm the version is unused on npm. Do not tag until the
   remaining evidence can be checked against the final artifact within
   the seven-day retention window.

### Release steps

1. Rehearse with `workflow_dispatch`. An explicit `allow_off_main`
   permits a development branch rehearsal. A dispatch never publishes.
   Check all eight native profiles, the single pack, Linux, macOS,
   Windows and Linux with Node 22.0.0, then the aggregate summary.
   Dispatch artifacts cannot be used for a release.
2. After maintainer review and merge, check successful **push** CI for
   the exact `main` commit, including the required aggregate. Verify
   version, clean source, tag protections and the independent security
   review. Only an authorized maintainer may create the new matching
   stable tag, for example `v0.2.0`. Never move or reuse a tag.
3. In the tag run check the same jobs. Download the original artifact,
   independently compute SHA-256 of its `.tgz`, and compare with the
   summary and receipt. Complete the production checks for **these bytes**.
   If a prerequisite failed, reject the deployment and investigate.
4. After the longer trials, create the publisher if needed. Recheck
   the exact settings in npm, disable token publishing, revoke the old
   credential and delete the repository `NPM_TOKEN`. Check for inherited
   credentials. No token fallback is allowed. If trust cannot be
   established, stop and revisit the release decision.

   [npm requires the first successful publication within two days](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry)
   of creating the connection. That first success binds the immutable
   repository identity. A settings review alone cannot prove this binding.
   This deadline is independent of GitHub's seven-day artifact retention.

5. For approval copy the line from the aggregate summary. Substitute a
   non-sensitive record ID of 1–80 ASCII letters, digits, dots, underscores
   or hyphens beginning with a letter or digit. Keep the exact capitalization
   and single spaces. Check the current attempt number on a retry.

   ```text
   Qualified Web and network MCP <tag> <commit> <sha256> attempt <number> evidence <record>
   ```

   In **Review deployments**, the named reviewer selects `release` and
   pastes the complete line into the comment field before choosing
   **Approve and deploy**. GitHub accepts a blank comment, but admission
   requires the line. The [review history](https://docs.github.com/en/rest/actions/workflow-runs#get-the-review-history-for-a-workflow-run)
   records the attestation publicly. Do not paste credentials, reports
   or customer information. If evidence is incomplete, leave it unapproved.

   If admission reports `NETWORK_PROFILES_UNQUALIFIED`, compare the
   recorded comment with the required line and check the evidence.
   For a missing comment, confirm that Publish was skipped and the
   original artifact is still available. Follow the retry procedure below.
   Use the new attempt number even when the same verified archive and
   evidence record apply.
6. Inspect [admission](../reference/cli/packaging.md#pre-10-admission)
   and the npm result. The release job publishes the checked file once,
   with scripts disabled and provenance enabled.

### Post-publish verification & rollback

- **Before publication**, retry failed downstream jobs only within the
  same run and retention period. Recheck the original digest. Obtain
  approval for the current attempt. A runner failure before any pack can
  be retried. If the original upload is lost or uncertain, stop. Never
  rebuild an uploaded tarball, replace it manually or rerun all jobs.
- **After a timeout, partial failure or unknown result**, stop. Reconcile
  the registry version, downloaded bytes, integrity, provenance and
  distribution tag with the original candidate. A 404 alone cannot resolve
  an ambiguous result. Retry only after confirming nothing was published.
  For a matching published version, finish verification without another
  publish. For a discrepancy, preserve evidence and escalate to maintainers.
- **If the npm connection expired**, first reconcile any uncertain result.
  An authorized owner must delete the expired connection and recreate it
  with the same restrictions. Recheck all prerequisites and use only the
  original verified artifact. If it too has expired, stop.
- **After success**, check the validated repository binding in npm.
  Verify npm provenance links to this repository, workflow
  and commit, and verify the registry tarball SHA-256 against the aggregate.
  On clean machines install the exact version. Verify `relavium --version`,
  `--help`, the keyless sample, history readback and chat. Record results
  and links in [MVP-10](../roadmap/phases/mvp-10.md), date the changelog, link the final tag comparison
  and update the installation pages and roadmap.
- **If a regression ships**, notify users, deprecate the affected version
  through an authorized maintainer and prepare a new patch. Follow the
  [backup instructions](../../apps/cli/CHANGELOG.md#unreleased) for old data.
  Never open a migrated home with an older writer.


## VS Code extension (Marketplace)

To be expanded. Will cover: packaging the `.vsix` (the extension bundles
`@relavium/core` in-process), publishing to the Marketplace, and the post-publish
smoke test (right-click a file → run a workflow).

## Post-release

To be expanded. Will cover: tagging the release in git, updating the download/install
instructions, and the rollback procedure per surface.

# ADR-0272: Scope push checks to content changes

- **Status**: Accepted
- **Date**: 2026-12-24
- **Amends**: [ADR-0206](0206-node-22-compatibility-is-verified-in-two-tiers.md) (which pushes run the compatibility slice)
- **Related**: [CI gate](../standards/testing.md#ci-gate), [documentation principle](../standards/architectural-principles.md#8-born-compliant-documentation), [release evidence](0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)

> Amended 2026-12-27: [ADR-0276](0276-authorize-native-releases-and-updates.md) Executable installers and trust pins require full checks.

## Context

The development push supplies required checks for the PR into main. Rebuilding
native modules and running workspace tests for a guide edit occupies several
platform runners. A workflow path filter could leave required checks pending.
Checking only the last commit could miss code earlier in a push or the PR.

## Decision

Compare the complete push and PR because the last commit can hide earlier
code changes. Reject workflow-level path filters because required status
checks can remain pending when a workflow does not run.

Keep the [push workflow](../../.github/workflows/ci.yml) and its three required
names. Use the [scope check](../../tools/ci/change-scope.mjs) to compare the
full push and, on development, all changes from the merge base with main.
Consider both sides of renames. Only recognized documentation, README artwork
and website files qualify. Run link, manual, installer and site checks first.
A failed content check must fail the required aggregate. On success the full
jobs are skipped. The website workflow still exercises applicable PRs.

Mixed changes, missing history, force pushes and manual dispatches take the
full path. Keep nightly coverage and the release workflow unchanged. A skipped
aggregate cannot supply the successful main push required for an npm release.
Tag a fully checked code revision.

## Consequences

### Positive

- Content changes avoid the workspace and native platform matrix.
- Changes to CI, tools, dependencies or application code retain full checks.

### Negative

- Classification needs Git history. Fetch it once in the scope job.
- A guide edit in a PR that also changes code runs full CI again. This keeps
  the proof tied to the revision being merged.

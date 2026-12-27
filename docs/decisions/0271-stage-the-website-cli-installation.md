# ADR-0271: Stage the website CLI installation before switching the launcher

- **Status**: Superseded by [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md)
- **Date**: 2026-12-24
- **Related**: [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md) (supersedes this), [CLI distribution](0051-cli-distribution-thin-bundle-private-engine.md), [Node and SQLite](0067-node-supported-floor-22-reaffirm-better-sqlite3.md), [release artifact](0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md), [installer finding](../roadmap/deferred-tasks.md#website-installer-lifecycle-scripts), [dependency and security principle](../standards/architectural-principles.md#9-build-in-house-minimize-third-party-dependencies)

## Context

The [website installer](../../site/install.sh) used a global npm install.
That grants every dependency a chance to run installation scripts and
can require access to a shared prefix. Disabling all scripts lets the CLI
print its version even when the SQLite driver cannot open history.
A standalone executable would require another distribution and release
verification process.

## Decision

> Amended 2026-12-24: npm reuses the single package verified under
> [ADR-0121](0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).
> We ruled out a standalone executable because it would need a second
> distribution channel and separate release checks on each platform.

Keep one npm distribution. The optional Bash installer for macOS and
Linux uses the public registry and the user's Node.js installation.
It stages a fresh local installation for the current account, outside
projects and operator data. Disable scripts during resolution and
installation. Check the installed package identities, versions and
registry integrity metadata. Target only the verified `better-sqlite3`
directory resolved from the installed CLI for its native build through
[npm rebuild](../../site/README.md#manual-and-installer).
Stop if the user's npm policy disables scripts.

Before activating, open an in-memory database with the installed driver
and verify the candidate CLI version. Switch only a launcher owned by
this installer or create a new one. For releases with Home, direct the
user to start it with `relavium`. Explain how to find the launcher on
PATH. Leave shell profiles alone.
Keep the ordinary npm route for Windows and users managing their own
package installation.

## Consequences

### Positive

- A failed candidate leaves the previous command available.
- A user can select an exact CLI release without administrator access.
- Other dependency installation hooks stay disabled. The package
  release process and native platform inventory stay unchanged.

### Negative

- Users still trust the downloaded installer, public registry, installed
  CLI and native build, including any prebuilt driver it downloads.
  The registry integrity check covers package bytes. It provides no
  independent proof of the publisher or the native download.
- The user may need to add the launcher directory to PATH. Previous
  installations can take disk space while running sessions still use
  them. Document cleanup separately from deleting user data.

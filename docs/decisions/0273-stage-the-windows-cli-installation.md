# ADR-0273: Stage the Windows CLI installation

- **Status**: Superseded by [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md)
- **Date**: 2026-12-24
- **Related**: [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md) (supersedes this), [Staged installation](0271-stage-the-website-cli-installation.md), [Node and SQLite](0067-node-supported-floor-22-reaffirm-better-sqlite3.md), [dependency and security principle](../standards/architectural-principles.md#9-build-in-house-minimize-third-party-dependencies)

## Context

Windows users need a short installation command for PowerShell and Command
Prompt. The existing Bash installer depends on Unix permissions and symlinks.
A global npm installation can run additional dependency hooks on older npm
versions. A second package format adds a separate distribution to maintain.

## Decision

Use per-user staging as the default. Global npm alone would leave older
clients free to run additional installation hooks. A standalone executable
would require a separate package format and release process.

Offer a [PowerShell installer](../../site/install.ps1) and a
[CMD download](../../site/install.cmd) for users of x64 and arm64 Windows
Node.js with bundled npm. CMD checks the PowerShell bytes against a digest
embedded during generation. Both use the published npm package and the
[same installation checks](../../tools/website/install-common.cjs) as Bash.
Keep global npm available for users managing their own installation.

Stage under the user's roaming npm directory. Point a per-user command file
at the tested Node executable and versioned installation directory.
For Node paths that cannot be stored in ASCII batch source, locate Node
on PATH at launch. Verify architecture and module ABI before loading the CLI. Avoid
administrator rights, changes to PATH and script policy, and overwrites of
unrelated launchers. Keep previously active builds for open sessions.
Check the package, SQLite, sample history and update behavior on Windows
before publishing the website.

## Consequences

### Positive

- One package and native dependency policy cover the three shell entry points.
- Users can inspect the scripts and keep the current launcher during a failed update.

### Negative

- The digest detects mismatched downloads. Users still trust the website,
  their local Node installation and the registry as described in ADR-0271.
- Moving Node requires reinstalling. The CLI directory may need to be added
  to PATH. Previous builds need [manual cleanup](../usermanuals/en/getting-started/installation.md).

# ADR-0274: Check and stage CLI updates by user choice

- **Status**: Superseded by [ADR-0276](0276-authorize-native-releases-and-updates.md)
- **Date**: 2026-12-25
- **Related**: [ADR-0276](0276-authorize-native-releases-and-updates.md) (supersedes this), [Local-first](../product-constraints.md#local-first-in-phase-1), [CLI distribution](0051-cli-distribution-thin-bundle-private-engine.md), [Staging](0271-stage-the-website-cli-installation.md), [Windows staging](0273-stage-the-windows-cli-installation.md)

> Amended 2026-12-29: [ADR-0276](0276-authorize-native-releases-and-updates.md#decision)
> replaces the single-channel decision and explicitly retains the npm
> verification, staging and consent controls below for existing installations.
> Native installations follow the separate trust and activation rules in ADR-0276.

## Context

A published CLI cannot notify installations that lack an updater. A project
may be untrusted and several sessions can share a launcher and history.
Checking for a release exposes the connection's IP address to the registry.

## Decision

Keep a single npm distribution and the [installer checks](../../tools/website/install-common.cjs).
The CLI offers [manual checks, notices and automatic updates](../reference/cli/commands.md#relavium-update).
Start in manual mode. Only the operator can enable periodic checks. Do not
accept project overrides. Automatic activation is limited to patches in the
running release line. Running processes keep their original files.

Use the registry's signature over package identity, version and integrity,
with a public key shipped in the CLI. Bind that integrity to the staged npm
lock before rebuilding SQLite. Reject older versions. Bundle the reviewed
installer logic at build time. Fetching an executable script on each update
would put the website in the execution path. A second package format would
duplicate platform qualification. Never take ownership of a package manager's
launcher or a development checkout.

## Consequences

### Positive

- An installed CLI can start offline without registering with a service.
- A failed candidate leaves the previous command usable.

### Negative

- Registry signatures establish package integrity, not publisher identity or
  freshness. Keep the protected release and provenance checks. A signing-key
  change may require a manual reinstall.
- Old installations require a first manual update. Keep the installer available.
  Back up history before a change of release line. Preserving files alone
  cannot reverse a database migration.

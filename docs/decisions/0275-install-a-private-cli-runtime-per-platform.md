# ADR-0275: Install a private CLI runtime per platform

- **Status**: Accepted
- **Date**: 2026-12-27
- **Related**: [ADR-0271](0271-stage-the-website-cli-installation.md) and [ADR-0273](0273-stage-the-windows-cli-installation.md) (supersedes both), [language boundary](../standards/architectural-principles.md#2-one-language--typescript), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [delivery](0276-authorize-native-releases-and-updates.md)
- **Amends**: [ADR-0051](0051-cli-distribution-thin-bundle-private-engine.md), [ADR-0111](0111-cli-meta-operations-use-a-lazy-packaged-runtime.md)

## Context

This replaces the single distribution choice in ADR-0271 and ADR-0273.
Installing SQLite and finding a compatible Node executable on the user's
machine makes the first launch depend on developer tools and local policy.
The [distribution plan](../roadmap/phases/cli-native-distribution.md)
requires offline startup and independent qualification per platform.

## Decision

Ship the tested npm candidate with its locked production dependencies,
a verified private Node runtime and matching native modules. Keep the
existing npm route and registry checks. Allow takeover only of a verified
user-owned Relavium command after a successful staging test. Preserve the
previous launcher for recovery. Never import old network consent.
An approved website rollout may prefer native only on qualified targets.
Reject a single executable with an embedded entry point because the CLI
also needs an ordinary Node subprocess, lazy ESM files and real migrations.
Reject a global runtime dependency because it couples updates to the host ABI.

Partially supersede principle 2 solely for the launcher and install/update
helper. They run before a JavaScript runtime is available. Use Rust with
locked dependencies for OS paths, locks, bounded archive decoding, integrity,
durable selection and verified delivery. Reuse the existing compiler family.
Use standard OS APIs and maintained crates for these primitives, including
serde/serde_json, semver, tempfile, sha2, hex, tar, flate2, zip and
platform bindings where needed. Prefer standard file locks for native sessions.
Use the existing SQLite installation claim when replacing a managed npm launcher.
Keep application code, prompts, user
preferences and update policy in TypeScript. Do not extend the separate
filesystem adapter or use this runtime to grant command isolation.
Shell-only installers would duplicate verification and crash recovery across
hosts. A new application runtime would require requalifying native dependencies.

Keep one tested version directory per installation candidate. Start by
absolute path without changing user PATH or editor settings. Retain the
previous command until a compatible candidate passes its checks. Refuse
ambiguous ownership. Keep the [toolchain](../tech-stack.md) and the
[existing package contract](../reference/cli/packaging.md) authoritative.

## Consequences

### Positive

- A new account can open Home without a compiler or a global Node installation.
- Existing package consumers keep their installation and upgrade path.

### Negative

- Larger packages require disk checks and measured launch and transfer costs.
- Each platform needs a signed, licensed and tested runtime. Keep a target
  unavailable until its independent evidence is complete.
- A second implementation language needs explicit review. Limit its scope
  to delivery, pin the toolchain and review the complete dependency closure.

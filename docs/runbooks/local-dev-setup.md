# Local Dev Setup

> Last updated: 2026-12-23

This runbook gets the Relavium monorepo building on your machine. Relavium is a
**Turborepo + pnpm** TypeScript monorepo with a Rust adapter for
CLI filesystem metadata. The golden rule is **engine-first**: the shared packages build and test before any
surface, because every surface is a shell over the engine in `packages/core` (see
[architectural-principles.md](../standards/architectural-principles.md) §1).

For the full package layout this runbook references, see
[project-structure.md](../project-structure.md). For pinned tool versions, see
[tech-stack.md](../tech-stack.md) — this runbook does not restate version numbers.

## Prerequisites

| Tool | Why | Notes |
|------|-----|-------|
| Node.js (LTS) | Runs the TypeScript engine and all surfaces | Use the version pinned in [tech-stack.md](../tech-stack.md). |
| pnpm | Monorepo package manager | `corepack enable` is the simplest install path. |
| Rust toolchain (`rustup`, `cargo`) | Builds the CLI filesystem metadata adapter and Tauri v2 desktop backend | CLI contributors use the exact [native toolchain pin](../../apps/cli/native/fs-metadata/rust-toolchain.toml) and the platform's native linker/build tools. Installed CLI users do not compile this adapter. |
| Planned desktop build only | Native WebView + build deps | macOS: Xcode Command Line Tools. Windows: WebView2 + MSVC build tools. Linux: WebKitGTK + libsecret dev packages. See the [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/). |
| Git | Workflows and agents are git-native YAML | — |
| GnuPG ≥ 2.2.8 (`gpg`) | The release custody tests (`pnpm run ci`) encrypt synthetic map containers | Required, never skipped: the tests fail without it, and with a system-wide `gpg.conf` or `common.conf` in the directory `gpgconf --list-dirs sysconfdir` names (a global configuration refuses as `GPG_CONFIG`; Homebrew ships only `scdaemon.conf` there, and Debian and Ubuntu ship no such directory). macOS: `brew install gnupg`. Debian/Ubuntu: `apt install gnupg` (the CI Ubuntu runner has it). Windows: run these tests under WSL, since they use POSIX process and permission tools; the CI runs them on Ubuntu only. Release tooling, never a runtime dependency. |

> The shared TypeScript engine does not require Rust. Building the CLI now builds its
> current-host adapter asset first; the [native delivery tooling](../../tools/native-fs/README.md)
> separates that contributor build from complete package production and installed use.

## 1. Clone and install

```bash
git clone https://github.com/HodeTech/Relavium.git relavium
cd relavium
pnpm install        # run from the repo root; installs the whole workspace
```

pnpm resolves the workspace from the root `pnpm-workspace.yaml`, and Turborepo wires the
task graph across `apps/*` and `packages/*`.

## 2. Build the engine first

Build the three foundation packages in dependency order before touching any surface:

```bash
pnpm --filter @relavium/shared build   # Zod schemas + TypeScript types
pnpm --filter @relavium/llm   build    # provider adapters over the official provider SDKs
pnpm --filter @relavium/core  build    # WorkflowEngine, DAG runner, checkpoints, event bus
```

Turborepo also lets you build everything in dependency order with a single command:

```bash
pnpm build          # turbo builds packages before the apps that depend on them
```

Run the engine's unit tests before relying on it — the engine targets full coverage:

```bash
pnpm --filter @relavium/core test
```

## 3. Run a surface

Once the engine is green, bring up a surface. Build order is CLI → desktop → extension
(see [architectural-principles.md](../standards/architectural-principles.md) §1).

**CLI (fastest feedback loop):** the CLI has no watch-mode script; build it, then run the bundle.

```bash
pnpm turbo run build --filter=relavium
# Verify the installation with the local, keyless sample.
node apps/cli/dist/index.js run ./site/hello.relavium.yaml --input who=Ada --input times=3 --json
```

Rebuild after every source change: the bundle is what runs, so a stale `dist/` runs old code. To call it
as `relavium`, put an alias or a link to `apps/cli/dist/index.js` on your `PATH`.

**Desktop app and VS Code extension:** not in the repository yet. `apps/desktop` and
`apps/vscode-extension` hold only a README; the desktop app is built in
[Phase 3](../roadmap/phases/phase-3-desktop.md) and the extension in
[Phase 4](../roadmap/phases/phase-4-vscode.md), and this section gains their commands then.

## 4. Add a provider key for local runs

The sample above needs no key. For a model that requires credentials,
[add a provider key](add-a-provider-key.md) through the OS keychain.

## Build-order summary

Use `pnpm turbo run build --filter=relavium` to follow the workspace
manifests. The CLI uses all six [shared packages](../project-structure.md#packages).
The desktop and editor extension are planned. The
[service ownership review](../roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review)
covers the API and Portal.

## Troubleshooting

- **Tauri build fails on missing native deps.** Re-check the
  [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS;
  on Linux the libsecret dev package is required for keychain access.
- **A surface fails to find an engine type.** Rebuild the foundation packages — a
  surface must never be built against a stale engine.
- **Keychain prompts on first run.** Expected; the OS gates keychain access. See
  [keychain-and-secrets.md](../reference/desktop/keychain-and-secrets.md).

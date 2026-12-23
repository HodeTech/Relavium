# Build from source

Use this path to try the development CLI before the next npm release. Install Git, Node.js (the repository pins Node 24 and requires at least 22.13.0), pnpm 9.12.3 and the [pinned Rust toolchain](../../../../apps/cli/native/fs-metadata/rust-toolchain.toml) with your platform's native build tools. See [local setup](../../../runbooks/local-dev-setup.md).

## Build the current checkout

Start in the parent of the [practice folder](installation.md). If you already have the source, start with the install step at its root. Review the code before running build scripts.

```bash
git clone --branch development https://github.com/HodeTech/Relavium.git
cd Relavium
pnpm install --frozen-lockfile
pnpm turbo run build --filter=relavium
node apps/cli/dist/index.js --help
```

Expect `models` and `mcp` in help. After updating the checkout, repeat the dependency installation and build.

## Use the same commands as the guide

**Upgrading from 0.1.x?** Finish running workflows, close all CLI windows and [back up your data](installation.md) before starting the new build.

Create `relavium-lab` next to the repository if needed. From the repository root, define a temporary shortcut for this shell. In Bash or Zsh use the following.

```bash
export RELAVIUM_CLI="$PWD/apps/cli/dist/index.js"
relavium() { node "$RELAVIUM_CLI" "$@"; }
cd ../relavium-lab
relavium
```

For PowerShell use the equivalent below.

```powershell
$env:RELAVIUM_CLI = (Resolve-Path .\apps\cli\dist\index.js).Path
function relavium { node $env:RELAVIUM_CLI @args }
Set-Location ..\relavium-lab
relavium
```

The shortcut points to the built file even after you change directories. In a new terminal, repeat the setup or call `node` with the absolute path to `apps/cli/dist/index.js` followed by the command arguments. With Home open, continue to the [first workflow](first-run.md). Use `/exit` when finished.

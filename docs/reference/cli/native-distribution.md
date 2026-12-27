# Native CLI delivery contract

[ADR-0275](../../decisions/0275-install-a-private-cli-runtime-per-platform.md)
and [ADR-0276](../../decisions/0276-authorize-native-releases-and-updates.md)
govern this opt-in build. No native version has been approved for distribution.

## Package

The [runtime inventory](../../../tools/native-cli/runtime-pins.json) maps each
[adapter target](../../../tools/native-fs/catalog.mjs) to an upstream archive
and digest. A missing archive blocks that target. Build on the native host
against the pinned Node ABI. Verify the upstream signed checksums and signer
before accepting a new pin. Never change the pins in response to a build failure.

The [builder](../../../tools/native-cli/build.py) consumes the original verified
[package-test artifact](packaging.md) with the complete adapter inventory.
The separate contributor path accepts only current-host assets and cannot
supply a release. Stage a frozen production tree, rebuild only SQLite using
the verified headers and check the actual modules under the private runtime.
Use the independent [locked Rust host](../../../tools/native-cli/host/Cargo.toml).
Store the Node and Rust component inventories and notices with the payload.

The [encoder](../../../tools/native-cli/bundle.py) and
[reader](../../../tools/native-cli/host/src/archive.rs) define the portable
file and path rules. An archive contains ordinary files under `relavium/`.
`files.json` is the first member and contains a sorted lowercase SHA-256
digest per payload file plus protocol, target and stable version. Its own
digest is external. Refuse links, case collisions, device names and ambiguous
paths. Check the archive before decoding and the complete tree after probing
the candidate with temporary data. The installer never executes package hooks.

## Installation

| Platform | Install root | Command |
| --- | --- | --- |
| Unix | `~/.local/share/relavium-native` | `~/.local/bin/relavium` |
| Windows | `%LOCALAPPDATA%\Relavium` | `bin\relavium.exe` below the install root |

Validate operator ownership and directory ancestry. The local adversary
model assumes the operator controls their own home and executable files.
Verify integrity on install, change and explicit verification. A normal
start checks the selected path and file types without hashing every module.
The private runtime lives at `versions/X.Y.Z/runtime/Relavium` with the
platform suffix. It runs `node_modules/relavium/dist/index.js` from that
version. Remove inherited code injection options before launch. Keep
working directory, standard streams, signal behavior and exit status.

The installation writer serializes on `writer`. The launcher holds a shared
`sessions` lock for the foreground process lifetime. Only an exclusive
session holder may activate. Protocol 1 `selection.json` contains `current`,
an optional `previous` and the installed `launcher` digest. Each version
reference contains `version` and `manifest`. Write a synchronized temporary
file beside the selection and replace atomically. Keep the old tree.
The helper's `verify` command validates the command and complete tree before
running a keyless check. User data and operator preferences remain separate.

## Local checks

Run the following with the [workspace toolchain](../../tech-stack.md),
Python 3.11 or later and a private empty temporary directory outside the
checkout. The pnpm store must already have the locked dependencies. Use a
disposable OS account for tests that access real credentials.

```bash
pnpm --filter relavium build
cd tools/native-cli
python3 -B -m unittest discover
(cd host && cargo fetch --locked && cargo test --locked --all-features)
work="$(mktemp -d)"
runtime="$(python3 -B build.py --fetch-runtime "$work")"
python3 -B build.py --runtime "$runtime" --output "$work/tree" --development
python3 -B exercise.py --payload "$work/tree" --output "$work/artifacts" --pairs 30
```

The `local-fixtures` feature adds only a disposable-home exercise command.
Never sign or upload that build. Home instrumentation substitutes keychain
access and records terminal readiness separately. No fixture counts as
a real device, publisher, signing, rollback or accessibility result.
Record those separately under [acceptance](../../roadmap/phases/cli-native-distribution.md#release-rehearsal-and-uat).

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
From the repository root, use the [locked environment](../../runbooks/rehearse-native-cli.md#locked-environment-and-private-paths)
and an independently reviewed Node release keyring. Copy the two public
inputs into a fresh private directory under the exact names below.
The verifier accepts no path arguments. Compare the signer fingerprint
and every archive digest before committing a rotation.

```bash
keyring='<absolute-path-to-reviewed-keyring.gpg>'
manifest='<absolute-path-to-SHASUMS256.txt.asc>'
verifier="$PWD/tools/native-cli/verify_pins.py"
mkdir -m 700 "$work/pins"
cp "$keyring" "$work/pins/reviewed.gpg"
cp "$manifest" "$work/pins/SHASUMS256.txt.asc"
(cd "$work/pins" && "$py" -B "$verifier")
```

The [builder](../../../tools/native-cli/build.py) consumes the original verified
[package-test artifact](packaging.md) with the complete adapter inventory.
The separate contributor path accepts only current-host assets and cannot
supply a release. The build receipt binds the target adapter digest in
`adapterSha256`, the pinned compiler in `rust` and platform evidence in
`platformSdk`. The adapter in a production archive must match the signed
bytes already packed into the original npm artifact. Stage a frozen production tree, rebuild only SQLite using
the verified headers and check the actual modules under the private runtime.
On Windows use a logical source filename in the private SDK copy of Node's
context-aware registration macro. Disable linker debug output in the private
SQLite target. Check the compiled module for build paths before copying it.
Leave the pinned archives, installed runtime and package store intact.
The Windows host build uses `%ProgramFiles%\LLVM\bin\clang-cl.exe` for the
locked AWS-LC C sources. Map both long and short Cargo paths in C diagnostics
and reject private paths in the resulting executables. This tool is needed
only on the build host.
Verify the [keyring binaries](../../../tools/native-cli/keyring-pins.json)
against the exact platform files in the lockfile's integrity-checked packages.
Their upstream build paths can share the runner's home prefix. Check the
checkout and scratch paths in every file, including these pinned bytes.
Requalify all eight hashes whenever the keyring dependency changes.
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

On a first install, inspect a personal Relavium command before staging.
The [handoff](../../../tools/native-cli/host/src/takeover.rs) checks the
package, entry point, command and operator directories again under the
installation claim. On Unix this covers the website link and recognized
npm links in personal prefixes on PATH. Windows checks the website launcher
or a matching set of npm command files under `%APPDATA%\npm`. An unknown
command in a destination stops replacement. Check shell resolution in a
fresh terminal. A system command or shell alias may still take precedence.

`npm-switch.json` records an unfinished switch and `npm-command.json`
retains the verified command for removal. The package stays in place.
Do not uninstall it or edit the command until the native installation has
been removed. A conflicting backup stops removal. Check the old package
and launcher before retrying. Repair can recreate a missing, recorded alias
under the installation claim. It never replaces a conflicting file. The empty
SQLite coordinator uses a memory journal. Only SQLite can recover an older
empty rollback journal after its identity and header checks pass.
Keep account preferences, projects and
credentials separate from the command handoff.

Validate operator ownership and directory ancestry. The local adversary
model assumes the operator controls their own home and executable files.
Claims serialize cooperating installers. A process with the same account
and write access to that home can change files outside this protocol.
The takeover proof stays in the validated private state directory.
Verify integrity on install, change and explicit verification. A normal
start checks the selected path and file types without hashing every module.
The private runtime lives at `versions/X.Y.Z/runtime/Relavium` with the
platform suffix. It runs `node_modules/relavium/dist/index.js` from that
version. Remove inherited code injection options before launch. Keep
working directory, standard streams, signal behavior and exit status.

The installation writer serializes on `writer`. The launcher holds a shared
`sessions` lock for the foreground process lifetime. Only an exclusive
session holder may activate. Admitted Unix title and diagnostic
writers retain the same lease through their last write, even after
parent exit. Ordinary tools receive no lease. On Windows the foreground
runtime holds a separate inherited deny-write reservation. Windows has
no admitted private writer forks. Protocol 1 `selection.json` contains `current`,
an optional `previous` and the installed `launcher` digest. A takeover also
binds `npmBackup` to the exact command receipt. A missing or modified
receipt stops verification and removal before the first destructive step. Each version
reference contains `version` and `manifest`. Write a synchronized temporary
file beside the selection and replace atomically. Keep the old tree.
The helper's `verify` command validates the command and complete tree before
running a keyless check. User data and operator preferences remain separate.

## Trust and activation

The [verifier](../../../tools/native-cli/host/src/trust.rs) accepts an
embedded public root. It reads numbered roots, timestamp, snapshot and
targets under `/metadata/`, with consistent snapshots. It authenticates
`channel-{target}.json` under `/targets/` and checks the archive reference
against the targets role as well. The [channel reader](../../../tools/native-cli/host/src/channel.rs)
checks the exact platform triple, stable version, recommended versions
by line and eligible releases. A release contains the platform filename,
archive length and SHA-256, expanded size, manifest digest, minimum launcher,
data contract and bounded plain notes. The data contract hashes the sorted
relative migration paths, each followed by a zero byte and its lowercase
file digest. The channel and archive bindings must agree before extraction or reuse.

`trust.json` records the anchor, accepted role versions and raw signed
metadata, last validated time and authenticated channel. Persist accepted
parent roles even if a later read fails. Disallow version regression, clock
rollback, expired metadata, unsolicited redirects and trust replacement.
Use the same verifier on offline kits. A cached activation uses local bytes
only. Do not reset trust on repair, removal or retry.

The [helper](../../../tools/native-cli/host/src/bin/maintain.rs) provides
these operator commands. Run maintenance from an independently verified
helper outside the version tree, especially on Windows. A successful
operation returns exit zero. For a terminal use `setup` or `setup-offline`.
Progress goes to interactive stderr. The machine interface emits a single JSON
object except for the silent `verify` probe. The state `error` carries a
bounded reason. Never parse provider messages or operating system error text.

| Request | Effect |
| --- | --- |
| `install [X.Y.Z]` or `offline [X.Y.Z]` | Select a fresh eligible version. The latter reads the kit beside the helper. |
| `check RUNNING` | Authenticate the stable and current-line recommendations. Return version, size, notes and compatibility. |
| `check RUNNING background` | Recheck the operator’s Notify or Automatic preference before every request. A closed stdin cancels the check. |
| `stage RUNNING VERSION manual` or `automatic` | Verify and smoke-test the download, then report `pending`, `installed` or `current`. Automatic requires a current grant, a same-line patch and no skip. |
| `activate` or `cancel` | Revalidate a queued change locally with exclusive access or remove its intent. |
| `cancel RUNNING VERSION MODE REQUEST` | Require the reviewed running version, target, mode and request ID. Use `none` only for a request without an ID. |
| `verify` | Verify all selected bytes and run the private probe. |
| `repair` or `repair-offline` | Restore only the same eligible manifest. Keep the old tree in quarantine. |
| `recover` | Select the last verified compatible copy if still eligible. Preserve the trust checkpoint. |
| `remove --confirm` | Remove verified installer-owned files only after active sessions close. Retain user data. |

For an interactive transfer the CLI appends a unique 32-character lowercase
hex request ID to `stage`. The helper emits bounded JSON percentage updates
on stderr. Closing stdin requests cancellation. The CLI waits for exit,
then checks for an intent with the same ID before requesting cancellation.
It appends the ID to `cancel` to guard against a later replacement. The CLI
retries writer contention for that request only. If it cannot confirm
cancellation, `cancel-unconfirmed` in the local failure cache directs the user
to inspect the pending switch. Automatic transfers check consent and skips
before each request and before activation.

A failed activation or a superseded recommendation can mark the pending
record `held`. Startup leaves the current version in place until an authenticated
check confirms eligibility, the staged files and history again, or the user
cancels the switch. A failed network check alone does not block a previously
verified download. Checks and failed updates preserve skips for other versions. Only a matching, verified temporary transfer directory recorded
in `transfer.json` is eligible for interrupted download cleanup. A crash after
that record is removed can leave an unreferenced directory. Never infer
ownership from a directory name to clean it up.

`installed/` holds version receipts and `bootstrap` holds the original
launcher bytes independently of the active tree. `pending.json` binds
`from`, `to` and `automatic`. Each is checked again before selection.
If recovery displaces a pending request, `recovering.json` binds the SHA-256
of the intended selection and the exact pending record. Check freshness and
publish the selection before retiring that request. After an interruption,
reconcile under the writer claim. Remove the pending record only if **both**
digests match. Preserve the request if selection did not commit or a later
operation replaced it.

At startup the launcher takes a shared session lease. If it finds pending
activation, recovery cleanup or repair, it drops that lease before maintenance.
It reacquires the shared lease before reading and launching the selected tree.
Contention defers the switch. A contended repair can launch only after
the existing launcher and selected tree verify. An unavailable update never blocks normal
offline use. Damaged or unfamiliar files stop cleanup. A complete
`repair-next` directory allows interrupted repair to resume. The
`removing.json` intent allows the same confirmed removal to finish.
Retain `data.json` across removal. Its presence forbids resetting missing
trust counters. Check any pre-existing migration ledger read-only at first
install and again under the exclusive session lease before activation or
recovery. Preflight saved launcher bytes and installation receipts before
publishing a repair intent. A broken intent can move to quarantine only
when the live selection and launcher still verify. A different schema requires a separately qualified
migration with backup and writer exclusion.

## Local checks

Use the [workspace toolchain](../../tech-stack.md) and complete the
[first setup block](../../runbooks/rehearse-native-cli.md#locked-environment-and-private-paths)
to define `work` and `py`. Continue from the repository root in that shell.
The pnpm store must already have the locked dependencies. Use a disposable
OS account for tests that access real credentials.

```bash
pnpm --filter relavium... run build
(cd tools/native-cli && "$py" -B -m unittest discover)
(
  cd tools/native-cli/host
  cargo fetch --locked
  cargo test --locked --all-features
  PYTHON="$py" cargo test --locked --lib trust::tests::python_tuf -- --ignored
)
runtime="$("$py" -B tools/native-cli/build.py --fetch-runtime "$work")"
"$py" -B tools/native-cli/build.py --runtime "$runtime" --output "$work/tree" --development
probe="$PWD/tools/native-cli/exercise.py"
(cd "$work" && "$py" -B "$probe" --pairs 30)
```

The probe reads `tree/` and creates `artifacts/` inside the private working
directory. Use a fresh payload for each rehearsal. If publication of the
local build stops midway, retain the incomplete output for diagnosis and
restart the rehearsal with a new private work directory.

Use the [release rehearsal](../../runbooks/rehearse-native-cli.md) for
the signed update path and the [delivery runbook](../../runbooks/native-delivery.md)
for production admission and recovery. The `local-fixtures` feature adds a disposable-home
exercise command and permits an ephemeral public root at compile time.
A distribution build ignores this input and requires a production root at build time. Test endpoints and credentials cannot select a production deployment.
Never sign or upload that build. Home instrumentation substitutes keychain
access and records terminal readiness separately. No fixture counts as
a real device, publisher, signing, rollback or accessibility result.
Record those separately under [acceptance](../../roadmap/phases/cli-native-distribution.md#release-rehearsal-and-uat).

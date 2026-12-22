# Offline project tools

From **/settings → Auto & safeguards → Confinement**, open **Offline tools**.
Review the local engine, Linux image ID, project and file list. Read to the
end, press Enter, then use the confirmation chord. Esc cancels. Selecting
this environment does not change [Command isolation](command-permissions.md#command-isolation).
Choose **Protected** or **Isolated** and start a new chat. Workflows read
the preference on start and resume. **Standard** continues to use the
ordinary permissions of this machine. A [workflow isolation requirement](../contracts/workflow-yaml-spec.md)
can use the reviewed environment even in Standard. Reconfirm any early
pilot grant that predates this choice. A workflow cannot grant access.

Use **Check a command** for a preview. No command or environment starts there.
For example, with access to this environment, `pnpm test` runs the original
test script in a private Linux copy. If the profile becomes unavailable,
the call stops. In Protected, other commands outside the profile can still
run locally with approval. Isolated stops them. The native in-process Node
test requires its own grant on eligible hosts.

## Host support

| Host | What to check |
| --- | --- |
| macOS | The offline profile uses a local Linux engine. The separate native Node profile checks the selected runtime and checkout. A successful Node check grants no access to the engine. |
| Linux | The offline profile needs a local Linux engine and a trusted socket. Native workspace publication remains subject to [separate qualification](../../decisions/0162-linux-auto-confinement-requires-copy-on-write.md). |
| WSL | The Linux process can see a different engine and file store from Windows. A Windows installation alone cannot qualify either. |
| Windows native | No private command profile is available here. Use Standard for ordinary local commands under the existing permission policy. |

For the offline profile the Linux image architecture must match the CLI
process, arm64 or x64 (amd64). A matching image alone does not establish
platform qualification. See the [tested configurations](../../roadmap/phases/command-isolation.md#platform-evidence).

## Prepare a local image

Use a Linux Docker Engine on the same machine with a trusted matching
architecture image named `relavium-tools:local`. The host uses a local
Unix socket and Engine API v1.47. The CLI checks the local tag and uses
its immutable image ID for creation. It does not pull, build, log in, or
mount your workspace. A remote Docker context or a custom socket from
the environment does not apply. Docker remains optional.

The image needs Node at `/usr/local/bin/node` and the requested tools in
`/node_modules/.bin`, `/usr/local/bin`, `/usr/bin` or `/bin`. Include the
project's offline dependencies in `/node_modules`. The temporary working
directory is `/work`. For example, in a separate empty directory with a
trusted Linux dependency tree, a Dockerfile for a TypeScript check can use
the following instructions. Pin the approved local base for your machine.

```dockerfile
FROM node:22-bookworm
COPY node_modules /node_modules
```

Build that fixture with `docker build --network=none -t relavium-tools:local .`.
Include a working offline pnpm executable for package scripts. A package
manager shim that needs to download a runtime will fail. Do not include
application source, passwords, registry configuration or private keys.
Only select an engine and image you trust. Relavium checks image metadata.
It cannot inspect layers for embedded secrets. Do not select an image
with volumes, a health check or build hooks.

## Scope

The initial set covers `tsc --noEmit`, `vitest run`, `pnpm test`, and
`pnpm run` with test, lint, typecheck, format or build. `turbo run` and
`pnpm turbo run` take up to four test, lint, typecheck or build tasks.
Use the project root and no custom environment. Other flags, programs,
paths and aliases are separate requests.

Each invocation gets a new private copy with the listed source, test,
package, workspace, TypeScript and Turbo files. Future edits to these
files are included. Review the list again after adding or removing inputs,
changing the image, replacing the checkout or restarting the engine on a
different socket. The pilot accepts up to 512 selected text files, 1 MiB
each and 4 MiB combined. Unlisted files, hidden directories, links, host
dependencies and known private paths are outside the profile. A project
that needs other inputs may fail. The project controls its scripts and can
read every copied file.

The non-root process can use subprocesses and its own loopback services.
No host, LAN or internet access is granted. The environment has one CPU,
768 MiB of memory, 128 process slots, 128 MiB of working files and a 64 MiB
temporary directory. It also observes the command timeout. A normal test
failure retains the exit code. Only a status summary goes to the model.
Raw command output is discarded. In chat, open details for timing and
cleanup. If retirement is uncertain, check the local engine for containers
with the label `dev.relavium.temporary-job` before resuming. A missing
connection can prevent cleanup. Never assume that the command did not run.

## Changes

Check **Offline tools** in this chat's safeguards for proposed files. A
successful format can propose source changes. A successful build can offer
new text artifacts immediately under `dist`. Existing build files stay
untouched. Read the quoted before and after lines, then approve each file
separately. No command automatically applies these changes. Other projects,
unattended workflows, tests and lint runs receive no publication grant.

Up to eight small changes are held in the active chat host. Large or
sensitive files, deleted files, unexpected targets and conflicting changes
are skipped. Rerun on the current inputs if a conflict makes a result stale.
Closing or replacing the chat host discards unreviewed proposals.
**Withdraw offline access** stops new launches and pending transfers for
the project. A running operation can finish privately. A checked write that
has already started can finish. Inspect the project before requesting undo.

## Prepare dependencies

Use **Prepare dependencies** in this project's safeguards in a Protected
or Isolated chat with offline access. Enter the exact command, for example
`pnpm test`. Review the list and confirm the download. Ask for that same
command or enter `!pnpm test` in this chat. The ordinary command decision
still applies. Use **Discard prepared packages** to remove unused bytes.

Relavium sends the reviewed package names and versions to
`registry.npmjs.org` using HTTPS GET on port 443. It sends no registry
credentials, follows no redirects and limits the batch to 45 seconds.
Each archive may be at most 2 MiB and the combined limit is 6 MiB.
The review expires after five minutes. A successful transfer is held for
up to five more minutes in this chat host and consumed at the first matching
launch attempt, even if setup fails. Check **/activity → Offline** after interruption. Earlier requests may have reached the registry.
Withdrawing access or undoing files cannot reverse those requests.

This pilot supports a single package with a pnpm 9 lockfile, 1 to 32
reachable public dependencies with SHA-512 integrity and simple versions
such as `1.2.3`, `^1.2.3` or `~1.2.3`. Use the reviewed image with
pnpm 9.12.3 at `/usr/local/bin/pnpm`. A workspace, custom package source,
peer or optional dependency rules, install hooks that are needed for a
successful build or an unsupported lockfile require a provisioned image.
The integrity check matches the reviewed lockfile. Review the project and
its dependencies for suitability before use.

Installation uses the frozen lockfile, a new store and disabled lifecycle
scripts. After preparation a direct TypeScript, Vitest or Turbo invocation
looks in the private project's installed binaries first. The pnpm driver
still comes from the trusted image. An installer in the private job can read the checked archives over
that job's own loopback. The service closes before the command starts. Test
scripts still run project code. They receive no network grant or credential.
A failed install stops the command. Neither a workflow nor a different
chat can reuse the batch.

A system administrator can create the root-owned regular file
`/etc/relavium/offline-tools.json` under a root-owned directory. Both
must deny group and other writes. Use the following to block downloads.

```json
{"version":1,"packageRegistry":null}
```

Setting `packageRegistry` to `"registry.npmjs.org"` or leaving the file
absent permits individual review. An unreadable, invalid or changed policy
stops an outstanding transfer. This setting applies only to Relavium's
package preparation. It does not control local programs running outside the
offline profile or authorize remote MCP, provider or Web requests.

## Review and recovery

The Offline tab of **/activity** holds the last 32 offline operations in
this chat host. Open an entry for status, the input fingerprint and timings
where available. A package transfer and a file publication have their own
entries. While cancellation settles the entry lists attempted requests.
Check the latest entry for consumed, expired or discarded packages. The list expires when the host closes. A model change can replace
the host. For a saved workflow check [tool activity](home.md#tool-outcomes)
in the node detail for a verified private exit. A failed command
can have a known exit and unconfirmed cleanup at the same time.

Quoted changes use JSON escapes and mark continued lines with `cont.`.
Look for the undo coverage message after applying each file. Review
**/undo** before relying on a recorded reversal. If underlying files
changed, inspect them again. **Discard pending files** frees space without
touching the project. A cleanup warning calls for checking your local
engine before starting a new chat. Do not repeat a command whose effects
are still unknown.

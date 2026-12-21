# Offline project tools

From **/settings → Auto & safeguards → Confinement**, open **Offline tools**.
Review the local engine, Linux image ID, project and file list. Read to the
end, press Enter, then use the confirmation chord. Esc cancels. Selecting
this environment does not change [Command isolation](command-permissions.md#command-isolation).
Choose **Protected** or **Isolated** and start a new chat. Workflows read
the preference on start and resume. **Standard** continues to use the
ordinary permissions of this machine.

Use **Check a command** for a preview. No command or environment starts there.
For example, with access to this environment, `pnpm test` runs the original
test script in a private Linux copy. If the profile becomes unavailable,
the call stops. In Protected, other commands outside the profile can still
run locally with approval. Isolated stops them. The native in-process Node
test requires its own grant on eligible hosts.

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

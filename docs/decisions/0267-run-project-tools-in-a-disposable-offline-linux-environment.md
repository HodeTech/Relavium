# ADR-0267: Run project tools in a disposable offline Linux environment

- **Status**: Accepted
- **Date**: 2026-12-22
- **Related**: [Command isolation](0266-separate-command-isolation-from-approval.md), [file writes](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)

## Context

A package script may run compilers, workers, services and arbitrary project
code. The native Node test grant does not authorize those processes. A
process group by itself does not establish descendant custody. Linux hosts
can also disallow unprivileged namespaces. We need a separate option for
operators who already trust a local Linux container engine. No component
should download an image or change engines on a failed launch.

## Decision

Amend [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md)
and [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md) solely
for a separate operator-enrolled pilot. Its disposable copy and engine-owned
PID namespace replace native overlay and wrapper requirements only here.
Leave [macOS qualification](0183-macos-command-qualification-requires-complete-workload-custody.md)
and [current project access](0185-confine-eligible-commands-from-the-current-project.md)
unchanged. Offer an optional project profile under Protected and Isolated. Keep
Standard and all existing native profile checks. A person separately
reviews access to a local Docker Engine, its Linux image and the selected
source files in this project. The CLI talks to a fixed local Unix socket.
No plugin, context, environment override, registry authentication, remote
URL, host service or project-provided endpoint participates. Check socket
ownership and location outside the project. Treat the operator, local engine
and selected image as trusted. Require an image without embedded secrets,
volumes or startup hooks. Never use the Node test grant or a model verdict
to enable this profile. Qualify host capabilities separately from native
platform support.

Bind the operator record outside the project to the workspace identity,
socket, image ID, policy revision and reviewed file names. Refuse changed
authority before sending inputs and before every publication. A grant
permits current contents at the reviewed paths. Use the file tools' read
policy and exclude private paths and aliases. Keep a bounded snapshot in
memory and fingerprint its contents. A checked command runs at the root
with its original arguments and no user environment. Do not mount the host
project, dependencies, credentials or socket. Use an immutable image with
ready dependencies. Reject unsupported options. No network outside the
private loopback. No privileged mode or extra capabilities. Use a read-only
image and private temporary filesystems, a non-root process and limits on
processes, memory, CPU, input, output and wall time.

Use a unique per-attempt label and verify ownership with the exact engine ID.
Check effective settings before starting. Send files over the attached
stream only. Disable daemon logs. Separate launch, actual exit and confirmed
container removal. Force removal by the returned identity with an independent
deadline even after cancellation. Never retry a launch. An uncertain result
must not report success, publish results or lead to local execution. The
engine may outlive a disconnected client. Keep the limitation and recovery
visible and bound the environment's lifetime inside the image as well. Keep the attach stream open during execution
and retire the supervisor on disconnect. A lost client cannot attest
cleanup. Keep the existing effect journal's uncertain state across a crash.
The operator vouches for image contents, including absence of secrets.
An inspection can only verify the image metadata.

Test and lint output is temporary. Treat build and formatting results as
untrusted proposals. Keep the original content and candidate in a bounded
local review. Never send file contents to the model through a command
receipt. Recheck the original input and the target, including parent and target identity from before launch. Apply one reviewed
change at a time through the file host's prepared write and its ordinary
conflict checks. Only an explicit operator decision may publish a file.
Report conflicts and cleanup separately from the command result.

## Consequences

### Positive

Ordinary tools can use child processes and a private service without
changing native execution, trusting project scripts on the host or sharing
one writable tree between jobs. Users who do not select the profile keep
their existing install.

### Negative

This path needs a trusted, provisioned Linux toolchain. Native host SDKs and
unselected files are unavailable. A host without the required capabilities
must report the gap. A stopped client can lose temporary results. A local
engine is part of the trust base and can retain container metadata. There
is no defence against a hostile daemon or process with the operator's rights.

## Verification

Require a matching engine inspection, bounded inputs and outputs, a real
non-root subprocess, private loopback, termination and deletion checks
before using this route. Exercise withdrawal, cancellation, cleanup failures,
file conflicts and warm timings in synthetic projects. Keep missing platform
evidence explicit. This pilot has no automatic activation or native release
qualification. Require independent review before shipping.

> Amended 2026-12-22 by [ADR-0268](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md). An independent operator action may supply reviewed package bytes to a single offline job. Its network policy is unchanged.

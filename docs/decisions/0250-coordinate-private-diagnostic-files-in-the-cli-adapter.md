# ADR-0250: Coordinate private diagnostic files in the CLI adapter

- **Status**: Accepted
- **Date**: 2026-12-19
- **Related**: [Local ownership](../standards/architectural-principles.md#3-local-first-by-default), [native CLI boundary](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [private export](0159-notes-export-publishes-a-private-file-through-a-pinned-directory.md), [classified events](0234-record-classified-cli-failures-without-user-content.md), [recording authority](0235-keep-diagnostic-recordings-under-local-operator-control.md), [shutdown](0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md)

## Context

[Diagnose mode](../roadmap/phases/mvp-12/diagnose-mode.md) includes new
commands launched under the same operator home. A writer can still have
a batch ready when another command stops recording. It can also be
looking at a different directory by the time it publishes. A private
one-time export solves neither ordering nor repeated access. A failure
of the database or of normal configuration can itself be the incident.

## Decision

Extend the existing CLI metadata adapter narrowly for private diagnostic
storage. Use its existing dependency families and local filesystem
profiles. Keep activation, settings, classification, consent, quotas,
record validation, selection and report generation in CLI TypeScript.
Keep native handles inside the adapter. Expose no general path operations
to the engine, model, extensions or configuration.

At the first eligible command or Home execution boundary, allow a
bounded presence check before ordinary configuration and store loading.
It can only decline capture. Missing or inactive state starts no
recorder. Keep non-executing meta operations and the internal title
child outside this path. Load the approved adapter lazily to verify an
activation candidate, to manage recordings or to record. Missing support
disables only the dependent diagnostic operation. Preserve the
[packaging requirements](../reference/cli/packaging.md), source binding
and exact-artifact and installed-consumer proofs on every target.

Bind each participant to the reviewed activation and destination.
Observe withdrawal, expiry and replacement promptly, even between
writes. End intake and discard unpublished events for the old authority.
A new generation cannot enrol an existing process. The CLI in which
the user confirms a new recording may start its own fresh queue.

Isolate blocking filesystem work in a dedicated local child of the
eligible CLI, using the [title transport](0249-use-one-cli-child-per-title-attempt-for-accounting.md) as
a precedent. Give this child its own internal route in the same
compiled entry. Use the existing verified native loader. Keep the
protocol and lifetime separate. Run the same installed CLI without a
shell, inherited application options,
terminal streams, provider session, credentials or ordinary command
dispatch. Check the invocation, channel, message size, order and
closed request and reply shapes. Admit only managed storage operations,
private control state and classified records. An edited path and
reviewed destination belong only to control messages. Confirm the
same reviewed values before a change. The child does no
business work. It cannot independently grant consent. A broken
channel stops new work. Verify native support for each operation.
Timeouts stop intake or report uncertain settlement. A new writer cannot assume the old one has exited.

Use stable private coordination files and nonblocking kernel locks that
release on process death. Serialize changes to operator authority and
publication under the same home lock. Take the managed destination lock
second for operations on its files, including quota decisions across
homes. Never replace or clean up lock files. Bind managed data to one
operator home and refuse a conflicting owner. Check identities after
acquisition and before commit. A missing or replaced coordinator for an
existing generation ends admission. Never reconstruct active consent
from a directory or preferences.

Pin a verified local private directory, validate its ancestry and restrict
children to managed names and verified kinds. Verify effective owner-only
access, regular files and link count on the open objects. Use relative
operations on those handles or a platform equivalent with the same
guarantees. Never repair an arbitrary existing folder. Reserve fixed managed
names for control, staging, logs and support copies. Exclude them from
file tools and attachment discovery through lexical, canonical and
opened-object checks. This applies to old destinations, aliases, other
processes and orphaned files even when recording is Off. Reject a
directory when these guarantees cannot be established.

A batch lock alone cannot prove a recording closed between writes.
Require a non-inheritable lifetime claim or positive closure evidence
for rotation, removal and crash recovery. Register stages before
writing any log or support payload. Count unresolved stages and ambiguous commits
against the byte and file limits. Preserve unknown files and pause
if a safe reservation cannot be made. Use fresh names for separately
confirmed support copies and never include them in log cleanup.

Publish bounded, ordered batches through private staging. Check the
current generation, target identity and deadline inside the exclusion
at native dispatch immediately before the OS commit. Pass the original
expiry through worker queues. A restart, suspend or change of folder
cannot extend it. Refuse clock regressions and uncertain time. Hold the
same non-inheritable exclusion through verification and settlement.
A dispatched operation can finish late. A timeout alone cannot unlock
it or certify non-publication. Use a fresh name or an identity-checked
update of a managed file. Flush data and the containing directory before
confirming durable publication or withdrawal. An ambiguous outcome
requires reconciliation of that exact batch or generation. Stop seals
local intake first and attempts a bounded final save. Compare the
reviewed generation on stop or change. Revoke even if the save failed
or the old folder is inaccessible. An inactive generation permits only
inspection of disputed batches, never replay. Report the local save
and global withdrawal separately. Confirm withdrawal only after writers
using that authority are excluded and the inactive state is durable.
A failed withdrawal remains unconfirmed. Only identified, closed
recordings qualify for removal. Keep support copies separate.

One writer belongs to the invocation. Register its owner before launch.
Keep its stop, join and reap callbacks until actual settlement under
[ADR-0110](0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md).
Observe classified cleanup outcomes before the last bounded normal drain.
On a normal or recoverable exit, close the channel and join the child.
A stalled drain or disconnect requires terminating and reaping that
owned child. A timeout cannot count as a successful join. If the fatal
deadline wins, leave the affected save or withdrawal unconfirmed.
Keep writer health separate from command failures. Never let a writer failure
report itself or throw into exit selection. On fatal termination try
immediately within the time left. A stalled write cannot delay terminal
restoration, the final error or process exit. Use no new shutdown
budget or shared worker pool wait on teardown.

A process-local timer cannot order two CLIs. An exclusive-create lock
with an age timeout risks displacing a slow live writer. Reusing SQLite
would couple capture to a service it has to diagnose. A check followed by
an ordinary pathname write would lose the verified object. The existing
native boundary can keep the locks and objects together.

## Consequences

### Positive

- A confirmed stop fences every publisher in that generation. A crashed
  participant cannot keep a lock alive indefinitely.
- A recorder failure can leave the application outcome and machine
  output intact. No new runtime dependency or platform import in core.

### Negative

- The adapter has more platform-specific work. Require the [storage
  checks](../roadmap/phases/mvp-12/diagnose-mode.md#acceptance-checklist)
  on each supported profile. Keep unqualified paths unavailable with a
  fixed explanation.
- Contention, expiry and abrupt exit can lose evidence. Bound admission,
  isolate blocking storage work from the terminal and respect the
  existing termination budget. Report gaps and uncertain saves.
- Private plaintext can still be copied by the owner, sync software
  or another program with the same privileges. Show the destination and
  warning before consent and when reviewing a support copy.

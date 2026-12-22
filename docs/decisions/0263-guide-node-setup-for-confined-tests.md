# ADR-0263: Guide Node setup for confined tests

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [popup ownership](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [one setting per action](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [current project](0185-confine-eligible-commands-from-the-current-project.md), [qualification](0189-enable-the-first-current-project-node-confinement-profile.md), [design and acceptance](../roadmap/phases/mvp-12/node-test-setup.md)

> Amended 2026-12-21 by [ADR-0265](0265-check-node-setup-by-host-capability.md) for release lifetime and host checks.

## Context

A Mac can run Relavium successfully and still lack a suitable Node executable
for isolated Auto tests. Matching version numbers alone do not establish
the publisher, the isolation check or project access. Today several failed
checks share a warning. Settings asks for an executable path, saves the
choice and then checks readiness. An operator can replace a working choice
with an unusable one.

The existing [selection contract](../reference/cli/settings.md#auto--safeguards)
permits a different runtime for these tests. The open decision is whether
the CLI should also acquire executable software on explicit request. This
proposal grants no download authority and enables no new host profile.

## Decision

Offer a single setup journey under Settings, reachable from the relevant
Doctor detail. Report the narrowest proven reason, its effect on this
project and a useful next action. Prefer an existing verified choice.
On entry to setup, look only in bounded local locations. Keep manual
selection. Verify a candidate before asking to save it for this project.
Keep the application runtime, system Node, project grant, global preference
and Auto consent independent.

When local choices fail, offer an optional private copy only on a qualified
host with a separately approved, current release artifact. Review its
source, target and effects before any connection. Bind that review to the
exact artifact and verify it before use. Allow reuse on this device only
after a separate selection for each project. Saving requires a fresh
review of the exact path, command, project and scope. Reread the effective
state after saving. Keep every check at dispatch. Setup never starts a
project test or repeats a stopped action.

A recommendation to reinstall Node globally could disrupt existing projects.
A broad filesystem scan would open unrelated directories and introduce
unbounded startup work. Running every discovered program to ask its version
would execute unverified code. A silent fallback to an ordinary command
would violate the grant. A path-only flow leaves the original diagnosis
and installation work with the operator. Keep that route available for
offline and managed devices.

## Consequences

### Positive

- People using a package manager can keep it and resolve a mismatch in place.
- An existing installation can work offline. A failed check before saving
  leaves the prior selection intact.
- The same reason and scope drive guidance in Doctor and Settings.

### Negative

- A downloader adds a software distribution responsibility. Require release
  approval, expiry, independent security review, interruption tests and
  verified removal before offering it. Keep local selection usable alone.
- A limited search will miss some installations. Identify incomplete checks
  and provide explicit file selection and retry.
- A verified runtime may still be unusable in a given session. Show the
  remaining condition separately and repeat admission at launch.

### Acceptance on 2026-12-21

The maintainer approved implementation of the reviewed design. The decision
permits acquisition only under the conditions above. The [initial artifact
review](../roadmap/phases/mvp-12/node-test-setup.md#release-record) covers
one archive for the [updated current-project profile](0264-qualify-node-22-24-for-guided-current-project-setup.md). Release approval expires
independently of host qualification. The normal build, chat, Doctor and
project checkout require no download. A project, workflow, registry,
provider or environment override cannot choose an artifact.

> Amended 2026-12-22: The no-download wording under Context describes the proposal before acceptance. The acceptance note authorizes only the reviewed acquisition flow, subject to [ADR-0265](0265-check-node-setup-by-host-capability.md).

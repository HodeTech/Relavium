# ADR-0235: Keep diagnostic recordings under local operator control

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0110](0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md), [ADR-0111](0111-cli-meta-operations-use-a-lazy-packaged-runtime.md), [ADR-0159](0159-notes-export-publishes-a-private-file-through-a-pinned-directory.md), [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [ADR-0173](0173-settings-maintenance-keeps-preferences-and-history-separate.md), [ADR-0234](0234-record-classified-cli-failures-without-user-content.md)

> Amended 2026-12-23: The proposal wording below records the accepted decision on
> operator control of local recordings. See the [diagnostic recording contract](../reference/cli/diagnose-mode.md).

## Context

A user may need to diagnose a command launched from a script, a failed configuration load or an unavailable database. A switch in one chat cannot reach a new process. A project-controlled setting could silently collect records across projects. Even a minimal recording reveals activity through timing. Custom folders, concurrent writers, expiry and manual support copies affect both privacy and the meaning of Stop.

## Decision

We propose to put activation behind a guarded action in [Settings](../reference/cli/settings.md). Keep preferences apart from a revocable, versioned activation in private operator storage independent of SQLite, project files and ordinary configuration restore. Default to Off. Disclose duration, the actual folder, retention and cross-project scope before starting. Include the initiating CLI and new eligible commands using that home, including scripts. Other running processes cannot opt themselves in. Preserve lazy meta operations. Missing or invalid authority prevents capture.

Before publication, check the reviewed directory identity, current activation and deadline under the same exclusion used for revocation. Use private, bounded files per invocation. Coordinate quotas and remove only identified, closed recordings. Decline unsafe targets or unsupported protection. Preserve the command's outcome and termination deadline if recording fails. The [lifetime design](../analysis/diagnose-mode-2026-12-16.md#ownership-timing-and-failure-behaviour) details stopping, partial writes and recovery.

Keep saved logs manageable while Off. Revalidate the chosen incident and let the user review the exact bytes of a separate local report. Warn before sharing. A fresh confirmation saves that copy under separate custody. Relavium never transmits it. Log cleanup cannot erase it or change chat history.

A chat-only switch misses startup and scripts. Project configuration or a restored profile could revive withdrawn consent. Reusing the history database loses diagnostics during a store failure. A shared append file complicates quota enforcement, concurrent shutdown and attribution. Sending an archive to support would expose unrelated activity.

## Consequences

### Positive

- Users can diagnose a second invocation and inspect what support would receive while keeping the choice to share.
- The recorder can fail independently of the operation it observes.

### Negative

- A recording may include another project under the same home. Show the scope before starting, default to a short window and prove withdrawal with real concurrent commands.
- A stop, crash or inaccessible folder may leave gaps. Report confirmed saves and uncertain revocation separately. Never promise a complete crash trace.
- Directory custody differs by platform. Verify each supported platform against the [unit checks](../roadmap/phases/mvp-12/diagnose-mode.md#acceptance-checklist) before enabling it. Explain local plaintext, external sync, manual copies and deletion limits.

> Accepted 2026-12-17 under delegated authority for MVP-12.
> The [implementation review](../roadmap/phases/mvp-12/findings.md#implementation-decisions--2026-12-17)
> records the owner and outstanding verification.

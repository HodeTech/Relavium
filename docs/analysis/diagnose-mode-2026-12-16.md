# Diagnose mode for the CLI

> 2026-12-16 · Research and proposed design · [MVP-A40 · Unit 10.6](../roadmap/phases/mvp-12/diagnose-mode.md) · [Current order](../roadmap/current.md) · [MVP-12](../roadmap/phases/mvp-12.md)

**A user should be able to answer three questions.** Is Relavium recording now? Did it save the failure? Which single file can I review before contacting support?

Start with a failed tool in a [chat](../glossary.md). Someone opens **Settings → Diagnostics**, starts a short local recording and returns to their draft. They encounter the issue again. In Settings they stop recording, select the failed operation and read the exact report they can save. Support can identify the failed step, whether it may have run, and which recovery path to investigate. The user's conversation, file names and credentials stay out of the recording.

**Scope confirmed on 2026-12-16.** The maintainer added this work to [MVP-12 unit 10.6](../roadmap/phases/mvp-12/diagnose-mode.md) under [2.6.L](../roadmap/phases/phase-2.6-conversational-authoring.md). This analysis records the baseline, alternatives and proposed experience. The unit owns delivery and acceptance. The technical decisions and numerical defaults await review. The CLI does not yet offer this mode.

**Suggested starting point** · Off by default · 30 minutes across projects on this device · Write every 10 seconds · 7 days or 20 MiB · Manual sharing only

[Settings walkthrough](#the-settings-experience) · [Layer coverage](#source-inventory-and-implementation-owners) · [Privacy](#privacy-and-storage-design) · [Decisions](../roadmap/phases/mvp-12/diagnose-mode.md#decisions-before-code) · [Acceptance](../roadmap/phases/mvp-12/diagnose-mode.md#acceptance-checklist) · [Manuals and website](../roadmap/phases/mvp-12/manuals.md)

## What the existing CLI tells us

| Evidence on development | Design consequence |
| --- | --- |
| [Settings](../reference/cli/settings.md) is a searchable popup available on Home and between turns in both chats. [This install and Maintenance](../../apps/cli/src/config/operator-settings.ts) are Home-only. | Give Diagnostics a section of its own, next to This install. Reuse the registry for the command argument, search, help and availability. Keep the current installation check clearly labelled **Run local checks**. |
| [Doctor](../../apps/cli/src/chat/doctor.ts) reports checks. [Provider diagnostics](../../apps/cli/src/providers/model-diagnostic.ts) also track potentially paid tests. [Run history](../reference/cli/commands.md) can contain inputs and results. | Opening Diagnostics performs no test, refresh, credential lookup, model call or network request. Never attach a database, provider receipt, transcript, or the output of `relavium logs`. |
| [The workflow driver](../../apps/cli/src/commands/drive.ts) consumes a live iterator. [Session events](../../packages/shared/src/run-event.ts) include failures on completed turns and unsuccessful tool results. [Run preparation](../../apps/cli/src/run-core/prepare-run.ts) emits warnings outside the iterator. | Capture the condition at its owner, before presentation and verbosity filters. Reading only terminal errors misses recovered faults. A second reader could change stream behaviour. |
| [Media cleanup](../../apps/cli/src/engine/media-gc.ts) can return `undefined` after a failed sweep. [Teardown](../../apps/cli/src/process/close-quietly.ts) can warn after an otherwise successful operation. | Distinguish a failed sweep from an intentionally skipped sweep. Keep the successful workflow outcome and record the maintenance warning once. |
| [The logging standard](../standards/logging-and-observability.md) describes an injected logger. [D34](../roadmap/current.md#wave-gating-decisions) recommends amending it. The [engine host](../../packages/core/src/engine/execution-host.ts) has no general logger. [MVP-12 unit 9](../roadmap/phases/mvp-12/scripting.md) keeps Wave 3 output work separate. | Settle the discrepancy by ADR before implementation. Reuse classified results and events first. For otherwise invisible conditions allow a narrow, typed observation at the owner. Keep file operations in the CLI and the paused compatibility work paused. |

### Planning evidence

On 2026-12-16 a read-only TypeScript syntax scan covered **1,210 files** in the CLI and the six runtime packages. It found **1,908 catch clauses**, **94 direct calls to a property named `writeErr`** and **zero direct `console.*()` calls**. This measures source shapes. A catch can be a probe or a rethrow, and multiple sites can handle one incident. These counts cannot estimate fault coverage. They explain why intercepting the console or copying stderr would be inadequate.

| Tracked source | Files | Catch clauses | Catch clauses without a binding |
| --- | ---: | ---: | ---: |
| CLI | 900 | 1,366 | 559 |
| Shared | 78 | 28 | 19 |
| LLM | 53 | 134 | 58 |
| Core | 103 | 234 | 116 |
| MCP | 16 | 42 | 9 |
| Database | 54 | 100 | 37 |
| Authoring | 6 | 4 | 0 |

The scan used the installed TypeScript parser with `git ls-files` under each `src`, counting TS and TSX and excluding declarations, test and spec suffixes, fixture and test directories and `test-support.ts`. The studied sources were identical at `fcdd3d914` and `36b0f6182`. The focused baseline below passed **309 tests in 15 files** at `36b0f6182` on macOS arm64, Node 22.23.1 and pnpm 9.12.3. It tests today's Settings, diagnostic, termination and cleanup behaviour. Feature tests, full CI, platform qualification and user trials remain open.

```bash
pnpm --dir apps/cli exec vitest run --maxWorkers=2 \
  src/popups/operator-settings-session.test.ts src/popups/settings-hosts.test.tsx \
  src/popups/settings-text-entry-hosts.test.tsx src/popups/popup-route.test.ts \
  src/config/operator-diagnostics.test.ts src/process/background-observer.test.ts \
  src/process/fixed-diagnostic.test.ts src/process/diagnostic-policy.test.ts \
  src/process/native-invocation.test.ts src/process/native-bootstrap.test.ts \
  src/process/invocation-finite-exit.test.ts src/process/close-quietly.test.ts \
  src/commands/drive-diagnostics.test.ts src/engine/media-gc.test.ts \
  src/run-lazy-boundary.test.ts
```

## The Settings experience

Use **Diagnostics** as the section, **Diagnose mode** as its first row and `/settings diagnostics` as the direct entry. Match “diagnose”, “diagnostics”, “logs”, “support”, “crash”, “warnings” and “errors”. A typed argument only navigates. Keep `/doctor` for a point-in-time check, with a short route back to Diagnostics. No additional slash command.

The following frames are proposed English copy at the 80×24 floor. Use the [existing popup](../../apps/cli/src/popups/geometry.ts), [MVP-12 terminal rules](../roadmap/phases/mvp-12/visual-system.md) and [palette](../roadmap/phases/mvp-12/palette.md). Keep the thin rules, open sides, 68 columns outside, 66 inside and at most 21 rows including chrome. Reserve space for the warning and the action legend. Scroll the list first.

### 1. Configure before collecting anything

```text
 Settings / Diagnostics                       /settings diagnostics
 ──────────────────────────────────────────────────────────────────
 › Diagnose mode                                            Off
   Log folder                       ~/.relavium/diagnostics/
   Write every                                       10 seconds
   Stop after                                        30 minutes
   Keep logs                                             7 days
   Review logs                                    No logs saved

 Record warnings, errors and fatal failures on this device.
 Relavium sends nothing to support.

 Before sharing logs with technical support, check them
 for personal information and secrets.
 ──────────────────────────────────────────────────────────────────
 ↑ ↓ move · Enter review start · Esc back
```

| Row | Proposed behaviour |
| --- | --- |
| Diagnose mode | Off on first use. Enter shows the review. A fresh guarded Ctrl+Y activates the current CLI immediately and new CLI invocations under the same operator home during the window. Existing other processes stay as they were. No automatic start from project files, `--config`, agent settings, Auto, debug flags or a model. |
| Log folder | Default to the private directory shown. Accept a local absolute directory or a leading home shorthand. Show the actual dedicated destination with the full resolved path available through [path review](../../apps/cli/src/popups/settings-path.ts). Never expand environment variables or run a shell. A custom parent receives a dedicated Relavium subfolder. Reject unsafe or unverified locations with a reason and **Use default folder**. |
| Write every | Choose 1, 5, 10, 30 or 60 seconds, or enter 1–300 whole seconds. Explain “Events queue as they happen. Shorter intervals reduce what could be lost in a crash.” The interval controls writes to the current file. It never samples events or creates a file per tick. |
| Stop after | 15, 30 or 60 minutes, or **Until I turn it off**. Show the exact local end time before starting. A persistent choice needs its own visible disclosure, including future launches. Closing a chat or restarting the CLI never resets the deadline. |
| Keep logs | 1, 3, 7 or 14 days with seven selected. Explain the size cap and cleanup timing. Show a count and require confirmation before reducing retention for existing logs. User-saved reports have a separate lifetime. |
| Review logs | Available while Off. Show saved recordings by local time, command family and status. Select one before seeing incidents. Empty states distinguish no recording, no matching events, pending writes and unreadable files. |

Keep one change per action under [ADR-0172](../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md). Show **Used now**, **Saved**, **Applies** and the reset effect only where relevant. `d` reviews the selected preference's default. Keep `f` for its existing config-path meaning. No screen-wide save. A bad value stays editable with a specific reason and preserves the active value. Esc drops the draft or steps back. A direct invocation returns to the caller. An entry from Settings returns to the same filtered row. Ctrl+C and an incoming decision dismiss uncommitted edits without confirming, clearing the chat or replaying a key.

### 2. Review the recording boundary

```text
 Settings / Diagnostics                            Start recording?
 ──────────────────────────────────────────────────────────────────
 This CLI and new CLI commands across projects until 15:00.
 Includes scripts using the same Relavium home.

 Folder     ~/.relavium/diagnostics/
 Writes     Every 10 seconds · fatal failures immediately if able
 Keeps      7 days · up to 20 MiB of logs

 Includes times, failure codes, CLI version and platform family.
 Excludes chats, file paths, commands, tool content and keys.
 Files are local and unencrypted. Choose a folder without sync.

 Check for personal information and secrets before sharing.
 ──────────────────────────────────────────────────────────────────
 [Ctrl+Y] start recording · Esc back
```

Use the exact reviewed destination, with paging for a long path. Preserve the [popup guards](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md). Enter, held keys and pasted input cannot confirm. Show the scope before allowing confirmation. Check that the directory and settings revision still match. After confirmation, verify private creation and a content-free write before reporting readiness. Remove the probe. A failed check leaves recording inactive. Browsing, searching or editing a draft never creates log files.

### 3. Record and stop

```text
 Settings / Diagnostics                       Recording until 15:00
 ──────────────────────────────────────────────────────────────────
 › Diagnose mode                               On · Stop and save
   Log folder                       ~/.relavium/diagnostics/
   Write every                                       10 seconds
   Stop after                                        30 minutes
   Keep logs                                             7 days
   Save now                                           1 pending
   Review logs                                2 saved · 1 error

 This CLI · Last write 14:34:08 · No known gaps
 Stopping keeps saved logs. Review them here while Off.

 Before sharing logs with technical support, check them
 for personal information and secrets.
 ──────────────────────────────────────────────────────────────────
 ↑ ↓ move · Enter stop and save · Esc back
```

Outside Settings, use a short **Diagnostics on** or **Diagnostics paused** status where space permits. Keep the mode, pending decision and exit keys visible first. Never insert a path or a periodic status message into the conversation. Show a single state-change notice and a persistent status in Settings. Use words plus a focus marker in monochrome, readable amber for attention, mint for a confirmed save and rose for a failed write. Inline mode announces transitions without ticking.

- **On, no events** shows “Ready · No warnings or errors yet”. Verify readiness separately from a successful data write. Pending and saved counts are scoped to the current invocation. Show other invocations only from recorded evidence.
- **Save now** drains this CLI's pending batch without ending recording. A no-op creates no empty log. Count a write only after acknowledgement. Unknown durability stays unknown.
- **Changing settings while On** applies a new interval from the oldest pending event. Overdue work flushes once. Changing the folder requires a fresh review, closes the old batch at its original destination and starts a separate recording. Never move old logs automatically. Preserve the original deadline. Extending the duration needs fresh consent. A shorter duration can end recording immediately.
- **Stop and save** stops new intake first and attempts one final bounded save of this CLI's accepted events. Revoke the recording for every participating writer. Other processes under this home must discard unpublished batches when revoked. Explain that unsaved events in other commands can be lost. Offer manual save first. Closing a CLI normally drains its own queue. Schedule a final flush before expiry. At expiry stop intake and discard any remaining unpublished events. Show saved, partial or unconfirmed outcomes truthfully, including revocation that could not be persisted.
- **Paused** shows, for example, “Disk full · 2 events unsaved. Free space and retry, or stop.” Keep **Retry write**, **Change folder** and **Stop** accessible. A retry only tries to write diagnostic records. It never repeats a model request, tool call or workflow. Never silently fall back to a different directory. If old records cannot follow a folder change, show the exact pending count and require a deliberate discard.

### 4. Review one incident and save a support report

```text
 Diagnostics / Review logs                          Chat · 14:34
 ──────────────────────────────────────────────────────────────────
 › 14:34:07   Error     Provider unavailable
   14:32:11   Warning   Context compaction failed

 Selected operation only                          1 related event
 +0 s   error   provider_unavailable   Delivery unknown
 Check existing work before repeating the request.

 Preview a local report. Nothing will be uploaded.
 Before sharing logs with technical support, check them
 for personal information and secrets.
 ──────────────────────────────────────────────────────────────────
 ↑ ↓ choose · Enter preview report · Esc back
```

Open the newest recording first, with **Latest error** prioritised and time and source shown. A worker failure can have a successful parent. Preserve that distinction. Group related observations only on positive evidence. Default the report to one incident in one invocation. Allow selecting a short window within that recording with its explicit event count. Never select all projects, files or processes by default.

**Preview report** rebuilds a minimal plain-text document from validated fields. Show the exact text, file name, destination, omissions and byte count. Replace wall time with offsets from the first selected event, replace identifiers with report-local numbers and show gaps. Include the CLI release, Node major and OS family, with an option to omit environment details. Use a stable product code and a short fixed description tied to the release. If evidence is missing say “Unknown”. Do not infer whether a request reached a provider from a generic timeout.

Example of the complete report body for a synthetic provider failure with explicit delivery uncertainty. The technical team can route it to the provider team and check attempt handling before asking anyone to repeat the request.

```text
Relavium support report
CLI 0.2.0 · Node 22 · macOS
Chat · Operation 1 · 1 event
+0 s  Error  Provider request  provider_unavailable
Delivery unknown · Attempt 1
No known gaps in the selected operation
```

**Save report** requires a guarded Ctrl+Y after reviewing the complete preview. Save only those bytes to a fresh private file such as `support-7K2M.txt`. Show the full path on request. A stale selection, changed target or unknown file version requires a new review. No upload, automatic clipboard write, mail link, archive of the folder or application-side sharing. Keep the warning visible on preview and receipt. Tell users to attach only the reviewed file through a channel they trust. Copies they save remain until removed, including any copies made elsewhere.

**Remove logs** is a separate action on a closed recording. Show count, size and scope, default to **Keep**, revalidate identity and require a guarded confirmation. Give saved reports their own selection. Keep [history maintenance](../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md), policy records, recovery copies and provider ledgers untouched. Removing a file makes no secure-erasure promise.

**If the app cannot restart**, support can direct the user to the folder shown during setup. Document how to inspect only the relevant JSON Lines file locally. Never request a home directory, a crash dump or a history database. For a paid, destructive or uncertain operation, first inspect existing work. Reproduce only when it is safe.

## What counts as an incident

Cover every Relavium-owned warning, failed operation and fatal condition observable during an authorised CLI invocation. Include handled failures even when the final command succeeds. A routine negative probe, an explicit user cancellation and a normal permission choice are control flow. An unexpected denial, an error returned to the model or a failed cancellation still needs a classification. No success stream, usage analytics or free-text debug mode.

| Level | Meaning for support | Example |
| --- | --- | --- |
| Warn | Work continues with a degraded or recovered condition. | A provider fails before a permitted fallback succeeds, a budget warns, or media cleanup fails. |
| Error | The operation failed or its effect is uncertain. Its parent may still work. | A database read fails, a tool fails, a worker fails or the provider outcome is unknown. |
| Fatal | A process fault requires termination. | The native invocation owner observes an uncaught exception. |

Record the scope that stopped and the existing retry or delivery facts separately. A provider's non-retryable error can end a turn while the application continues. It must remain visible as an error without reporting a process crash. Preserve any existing fatal classification for that operation. Follow the [Relavium error taxonomy](../standards/error-handling.md) and the [OpenTelemetry severity definitions](https://opentelemetry.io/docs/specs/otel/logs/data-model/#field-severitynumber). This uses the terminology only.

### Source inventory and implementation owners

Start a coverage register at the integrated revision. For each warning or failure family identify the owner, current route, fixed reason, expected multiplicity, redaction test and status. Include returned error values, warnings outside catch clauses, rejected promises, fallback paths, listener failures and deliberate best-effort catches. Review new sources in CI. A register entry needs a synthetic reproduction or an explicit reason it cannot be observed.

| Owner | Observe here | Required proof |
| --- | --- | --- |
| CLI entry, config, command parsing and terminal | [Execution entry](../../apps/cli/src/run.ts), [CLI classification](../../apps/cli/src/process/cli-error.ts), Home, hosted chat, standalone chat, plain, one-shot and scripted paths. | Missing config, malformed input, startup failure after activation, terminal failure and EPIPE. Record a fixed category even if display is quiet. |
| Shared, authoring and core | [Closed codes](../../packages/shared/src/constants.ts), [authoring results](../../packages/authoring/src/index.ts), [live events](../reference/contracts/sse-event-schema.md) in the existing consumers. | Validation, sandbox, tool result with `success: false`, node retry, node and run failure, budget warning, failed compaction, failed turn and paused work with an actual fault. Never copy the containing object. |
| LLM, catalog, provider, reviewer and account checks | [Normalised attempts](../../packages/llm/src/fallback-chain.ts), [turn settlement](../../packages/core/src/engine/agent-turn.ts) and each independent direct caller. | Recoverable refusal, successful fallback, stale catalog, rate limit, auth failure, late receipt and unknown delivery. Preserve accounting order and [send-once rules](../decisions/0211-send-once-and-recover-by-operation-outcome.md). The diagnostic observer cannot throw into an attempt callback. |
| CLI tools, files, native adapter, network and MCP | The actual operation owner, [MCP reason](../../packages/mcp/src/errors.ts), Web search, page read, keychain failure boundary and the adapter's existing fixed result. | Permission error, partial write, missing capability, connection failure, timeout and failed teardown. Never copy command arguments, MCP stderr, server names, queries or URLs. |
| Database, history, resume, journals and maintenance | Classified [storage failures](../../apps/cli/src/process/owned-storage.ts), persistence health, migrations, export, media cleanup and shutdown. | Locked or unreadable store, partial persistence, skipped vs failed cleanup. Diagnostics must still work when SQLite is unavailable. |
| Delegation, nested workers and hosted workflows | Observe actual child outcomes at source, parent delivery separately and hosted runs before rendering. | A child can fail while the parent completes. A relay, redraw, resume or history read must never duplicate a previous incident. |
| Process and background work | [Native bootstrap](../../apps/cli/src/process/native-bootstrap.ts), [existing fatal owner](../../apps/cli/src/process/native-invocation.ts) and [background observer](../../apps/cli/src/process/background-observer.ts). | Recoverable rejection, suppression, process termination, late failure and observable Node warnings. Use one generic reason for unrecognised runtime warnings. Never inspect the rejection body or capture warning text. |

Map a failure once at the most specific trustworthy source. Keep separate failed attempts and later outcome facts. For example, a failed call, failed node and terminal run may describe one incident with three stages. Count it once when the causal link exists. Preserve the canonical event name and `sequenceNumber` where available, scoped to a recording-local stream number. Use local operation numbers for non-event paths. Never join unrelated events by time or message similarity. Never invent a missing event or consume an event iterator twice.

**Coverage limits to disclose.** The process cannot reliably capture faults before trusted activation, a native abort, a hard kill, power loss or complete resource exhaustion. [Meta operations](../decisions/0111-cli-meta-operations-use-a-lazy-packaged-runtime.md) must still avoid configuration and service reads. Keep early grammar and import failures before the activation boundary outside the recording. Do not scrape opaque SDK, subprocess or OS output. Report failures those systems expose to Relavium through their classified boundaries. Desktop, VS Code and Phase 2 cloud services remain separate integrations.

## Privacy and storage design

```mermaid
flowchart LR
    A["Owned operation or event"] --> B["Select fixed facts at source"]
    B --> C["Validate an allowed record"]
    C --> D["Bounded queue per CLI"]
    D --> E["One private writer per CLI"]
    E --> F["Local JSON Lines"]
    F --> G["Read and validate selection"]
    G --> H["Review exact report"]
    H --> I["Save one local file"]
    S["Operator approval and expiry"] --> B
    S --> E
```

### Minimise at the source

Use the [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude) and [OpenTelemetry data minimisation guidance](https://opentelemetry.io/docs/security/handling-sensitive-data/#data-minimization) to set a strict field budget. A raw object must never enter a queue, temporary file or report. The [existing secret scrubber](../reference/shared-core/diagnostic-secret-backstop.md) recognises a finite set of shapes. It cannot reliably remove names, project details or opaque credentials. [Node diagnostic reports](https://nodejs.org/api/report.html) can include environment variables. Keep them out entirely.

- **Allow only** a format version, a host timestamp in UTC rounded to seconds, severity, bounded product version, OS family, Node major, closed component, operation and reason values, and fixed product wording. Where verified, add bounded counters, duration bands, stream order, attempt status, stage and delivery outcome. A fixed build-owned site code can locate the handling branch for support without a stack. Use invocation-local counters independent of identity.
- **Exclude** arbitrary strings, messages and native codes, stack, cause, raw payload, request IDs, URL or host, IP, project, user or machine name, path, database text, headers, secrets, environment, argv, prompts, reasoning, model replies, tool inputs and outputs, clipboard, file contents, model aliases, account, cost and exact usage. Exclude durable run, node, session and worker IDs and hashes of personal values. Keep paths only in private control state and explicit on-screen path review.
- **Construct a fresh record** from trusted discriminants. Reject additional properties, unbounded numbers and unsupported versions. Use a fixed unknown reason for an observed but unfamiliar failure. Never spread, stringify, coerce, traverse or call getters on a thrown value. Check the final serialised representation as well as the input. Reject and count malformed records. A check failure cannot fall back to raw data.
- **Revalidate at review.** Treat even locally generated files as untrusted. Bound bytes, lines, depth and count. Exclude malformed or unknown rows with a visible gap. Regenerate fixed wording from the approved code. Never echo a malicious line or copy source bytes into a report. Absolute times and rare technical combinations may identify activity indirectly. Keep the warning even when validation passes.

### Ownership, timing and failure behaviour

1. **One local authority.** Propose a small versioned, operator-private control record under the existing global Relavium home, independent of SQLite and repository configuration. Reuse Settings navigation, typed editors and conditional publication rules. Use a dedicated action owner, as proposed for [Web access](../roadmap/phases/mvp-12/access.md). Label it **This device** and explain that ordinary config restore cannot re-enable capture. Preserve the selected folder and timing choices separately from a revocable activation. No permission comes from copied project TOML. A broken control record disables capture and leaves the command usable.
2. **Lifetime.** Consult the control record at the first eligible execution boundary before the main config and store open. Activation in Settings also works immediately in the owning process. Off performs no diagnostic capture, queueing, timer, log creation or background cleanup. There is no retrospective buffer. Recheck activation generation, expiry and target before each publication under the same cross-process exclusion as revocation. Stop accepting on local stop or expiry. Other participating CLIs observe withdrawal promptly and discard any stale unpublished generation. Separate in-flight writes from new admissions. If settlement cannot be verified, report that other commands may still be active. A stopped generation can never write into a new one.
3. **Private destination.** Only allow a verified local directory with private custody. Refuse shared, project-controlled, linked, reparse, network or unverifiable destinations and unsafe ancestors. Bind the checked directory identity to the write. Protect the default and custom managed subfolders from model file tools and attachment discovery. Do not change permissions on arbitrary user folders. Use exclusive creation, private stages and regular files with a single link. Require 0700 directories and 0600 files on POSIX plus effective access checks, or a verified owner-only Windows ACL. [Node documents Windows mode limits](https://nodejs.org/docs/latest-v22.x/api/fs.html#fschmodpath-mode-callback). Evaluate the [private native publication precedent](../decisions/0159-notes-export-publishes-a-private-file-through-a-pinned-directory.md) separately for repeated writes. If protection cannot be proved, explain the refusal. External sync and other software running as the same OS user remain outside the guarantee.
4. **Bounded writes.** Use one private JSON Lines stream per invocation, unique generated names without project, user or process identifiers, queued in order. Serialise [file writes](https://nodejs.org/docs/latest-v22.x/api/fs.html) and await the prior result. Start a non-keeping timer on the oldest pending record. Flush on the selected interval, a size threshold, Save now, orderly stop or normal shutdown. [Timers](https://nodejs.org/api/timers.html#settimeoutcallback-delay-args) are scheduling targets. No per-event disk wait on the execution path. Start testing at 256 records or 256 KiB per queue with a reserved fatal slot and an early flush at 75%. Under overload preserve failures first and count dropped records by level. Do not hide loss behind “Saved”.
5. **Rotation and expiry.** Start at 2 MiB per file and 20 MiB total managed log data per configured destination. Bound file count as well as bytes and test contention. Coordinate quota reservation, rotation and removal across processes. Remove only recognised, closed, identity-verified log files, oldest first. Skip active, unrelated or uncertain files. Pause when a safe bound cannot be maintained. Run age cleanup during active recording and at the next activation. State that elapsed retention alone cannot remove files while the CLI is closed or Off. Changing folders leaves old files at the previous location with their own review and removal action. Account for support copies separately and show their retained size.
6. **Crash handling.** A fatal observation requests immediate priority publication through the existing owner within the remaining [three-second termination budget](../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md). No competing handler, fresh timeout, unbounded blocking write or attempt to resume business logic. Never wait for a new interval. An [exit listener cannot wait for async writes](https://nodejs.org/docs/latest-v22.x/api/process.html#event-exit). After restart a truncated tail is incomplete. Display only validated prior records and state the gap. Absence of a close marker cannot establish the cause of a crash.
7. **Recorder failure.** Contain errors inside the writer. Preserve the original action, exit code, terminal restoration, output channels and retry policy. Report health with fixed words outside the failing sink, never recursively. If an interrupted append might already have completed, reconcile the previously assigned batch before retrying. Refuse uncertain duplicates. A command under JSON or redirection emits no new bytes. Show the last known recorder health in Settings when safely available. Missing evidence stays unknown.

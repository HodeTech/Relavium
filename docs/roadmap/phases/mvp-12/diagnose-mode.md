# MVP-12 unit 10.6 — Diagnose mode and local support reports

> [Development results](results.md#diagnostics-and-chat-titles) · Plan · 2026-12-16 · MVP-A40 · Phase 2.6.L · [Management](management.md) · [Research and design](../../../analysis/diagnose-mode-2026-12-16.md) · [Q18–Q19](verification.md#repeatable-integration-journeys) · [Manuals and website](manuals.md)

**Outcome.** A user who encounters a failure can start a short recording in Settings, reproduce the issue if safe, see whether the failure was saved and inspect exactly one report before deciding whether to share it. A support engineer can identify the failed operation, its layer, any recovery and whether a repeat could duplicate an effect.

The maintainer included this journey in [MVP-12](../mvp-12.md) on 2026-12-16. The CLI settings and runtime owners lead delivery. Package owners verify their sources. Unit 11 verifies the integrated build before MVP-10. This is a development plan. The values below are proposed defaults to test.

## What the user controls

Start at **Settings → Diagnostics → Diagnose mode** on Home or between turns in either chat. Typing `/settings diagnostics` opens the same view. Searches for logs, support, warnings, errors or crashes should find it. Follow the [four screen designs](../../../analysis/diagnose-mode-2026-12-16.md#the-settings-experience) for exact flow, copy, keystrokes and empty states.

| User action | Intended behaviour and limits |
|---|---|
| Check status | Start **Off**. Distinguish ready with no events, pending, saved, paused, partial and unconfirmed. Keep the active status visible without hiding approval or exit keys. No recording before consent or retrospective capture. |
| Choose a folder | Default to `~/.relavium/diagnostics/`. Review the full private destination under a chosen local parent. Keep an invalid edit open with the reason and a return to the default. Never switch locations silently or move existing recordings. |
| Choose when to write | Default to **10 seconds**. Offer 1, 5, 10, 30 or 60 seconds and a custom whole number from 1 to 300. Queue every eligible event immediately. The interval controls when a pending batch is written. Idle intervals create no files. |
| Choose when to stop | Default to **30 minutes**. Offer 15, 30 or 60 minutes and an explicit persistent choice. Show the end time and the effect on future commands. A restart cannot extend the deadline. Ask for fresh confirmation before extending it. |
| Choose what to keep | Default to **7 days**. Offer 1, 3, 7 or 14 days. Show the space limit and when cleanup can run. Confirm a reduction that affects saved files. Show separately retained reports. |
| Start | Review the exact destination, settings, local plaintext storage, scope across projects and possible sync. Require a fresh Ctrl+Y. Verify private creation before showing On. The current CLI and new commands under this operator home participate, including scripts. Other already running commands stay unchanged. |
| Save or stop | **Save now** writes the pending events from this CLI. **Stop and save** ends intake, attempts its bounded final save and revokes other writers. Explain potentially lost pending records from other processes. Report saved, lost and unknown separately. Keep review and removal available while Off. |
| Recover a failed write | Show the fixed reason and unsaved count. **Retry write** retries only diagnostic storage. Permit Stop or a newly reviewed folder. Confirm discarding pending records if they cannot be saved at their original location. |
| Prepare a report | Select one recording and one incident. Offer an explicit short window in that recording with an event count. Preview the exact local text, destination, size and omissions. Allow omitting environment details. Confirm saving a fresh private copy. The user chooses how to share it outside Relavium. |

Keep this warning visible in Diagnostics, on report preview and on the save receipt, including in monochrome and inline operation.

> Before sharing logs with technical support, check them for personal information and secrets.

Preserve the draft, Settings filter and focus on return. Esc cancels an edit. Held keys, paste, an interrupted confirmation, a clipped destination or an incoming decision cannot activate recording or save a report. Keep [local installation checks, provider tests and history](../../../analysis/diagnose-mode-2026-12-16.md#what-the-existing-cli-tells-us) separate. No automatic test, upload, clipboard copy, support backend, archive of the log folder, desktop or extension feature is included.

## Decisions before code

| Accepted decision | Implementation scope | Evidence needed |
|---|---|---|
| [ADR-0234](../../../decisions/0234-record-classified-cli-failures-without-user-content.md) | Where classified facts may cross a package boundary and how to reconcile the logging standard with D34. | For each missing fact show why existing results and events are insufficient. Record review of any new port. Keep [2.5.5.H](../phase-2.5.5-hardening-and-remediation.md) and its separate obligations visible. |
| [ADR-0235](../../../decisions/0235-keep-diagnostic-recordings-under-local-operator-control.md) | Authority for activation, expiry and stop across processes, private folders, retention and separate support copies. | Verify the destination, permission checks, publication and revocation strategy on each target platform. Unproven protection leaves that path unavailable with an explanation. |
| [ADR-0250](../../../decisions/0250-coordinate-private-diagnostic-files-in-the-cli-adapter.md) | Serialize publication and withdrawal in the existing CLI adapter. Keep the writer inside the invocation lifetime. | Prove private access, generation checks, writer settlement and the installed entry for each supported profile. |

Begin the inventory and synthetic reproductions with unit 0. Follow the [decision record](findings.md#implementation-decisions--2026-12-17). Verify each storage path, review any new engine boundary and keep all reports local.

## Delivery sequence

### 10.6a · Establish coverage

Recheck the integrated [MVP-9 handover](../mvp-9/handover-2026-12-15.md), [review corrections](../mvp-9/pr-106-corrections.md) and [Web results](../mvp-7/results.md). Use [the measured baseline](../../../analysis/diagnose-mode-2026-12-16.md#planning-evidence) to repeat the scan and focused tests. Counts of catch clauses cannot establish coverage.

Keep the [source and observation register](diagnose-sources.md) current. Track **all observable Relavium warnings, errors and fatal conditions** during an authorized CLI invocation, including handled failures, returned errors, background work and suppressed cleanup warnings. Use the [source and ownership matrix](../../../analysis/diagnose-mode-2026-12-16.md#source-inventory-and-implementation-owners). For every family record its producer, activation boundary, level, fixed reason, expected count, negative control, privacy test, real-host proof and owner of any gap. Include native, process, startup, terminal, CLI, shared, authoring, engine, LLM, delegated work, tools, Web, MCP, keychain and database paths. Review newly added sources through the final integrated revision.

Apply the [severity rules](../../../analysis/diagnose-mode-2026-12-16.md#what-counts-as-an-incident). A recovered provider attempt can warn. A failed child can be an error even when the parent succeeds. Reserve process fatal for termination. Preserve separate attempts and avoid counting the same propagation, redraw or history replay twice. Do not infer failure from a routine probe or user cancellation. Document pre-activation, hard kill, native abort, power loss and resource exhaustion limits.

### 10.6b · Prove one complete recording path

1. Start with closed, validated technical facts in `@relavium/shared`. Use normalized `@relavium/llm` outcomes and keep vendor SDK types behind `LLMProvider`. Keep `@relavium/core` pure TypeScript with zero platform imports. Change `@relavium/mcp`, `@relavium/db` and `@relavium/authoring` only for demonstrated gaps. Preserve [event names and ordering](../../../reference/contracts/sse-event-schema.md), the single stream consumer, accounting, effects and exit precedence. No new runtime dependency, public event, database migration or machine output shape is planned. Split changes by package.
2. Enforce the [field allowlist](../../../analysis/diagnose-mode-2026-12-16.md#minimise-at-the-source) before queueing. Use closed codes, coarse technical facts and recording-local counters. Exclude raw messages and stacks, user content, names, credentials, paths, URLs, commands, durable IDs, hashes of personal data and arbitrary payloads. Never inspect a thrown object's getters. Bound and validate serialized bytes and every record read back. Count rejected rows as gaps.
3. Implement [activation and storage](../../../analysis/diagnose-mode-2026-12-16.md#ownership-timing-and-failure-behaviour) in `apps/cli` independently of project settings and SQLite. Verify directory identity, owner-only access and exclusions from agent tools and attachment discovery. Recheck authorization, generation, target and time under the same exclusion as stop. No stale writer may publish after confirmed withdrawal. Keep non-executing meta commands lazy.
4. Exercise a failed tool through a private UTF-8 JSON Lines stream per invocation. Start tests with a 256-record or 256 KiB queue, a reserved fatal slot, early flush at 75%, 2 MiB rotation and 20 MiB total per managed destination. Bound file count and prove coordinated cleanup of closed, recognized files only. Run age cleanup while active and at next activation. Show overload losses, uncertain writes and truncated tails. Prevent recursive logging.
5. Flush on the chosen interval, pressure, explicit save and normal exit. Attempt a final write before expiry. Discard remaining unpublished records at expiry. A fatal failure requests an immediate best-effort write through the existing owner within the remaining [three-second termination budget](../../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md). Never extend shutdown, replay business work or claim a missing crash was saved.

### 10.6c · Complete Settings and support

Use [command placement](../../../../apps/cli/src/commands/repl-commands.ts), [popup routing](../../../../apps/cli/src/popups/popup-route.ts) and the [Settings session](../../../../apps/cli/src/popups/operator-settings-session.ts). Integrate [10.2](management.md#102-one-inventory-of-settings), the [review controls](reviews-and-questions.md) and both renderers. Cover all remaining producers. Compare the [scripting contracts](scripting.md) with the recorder Off, On and broken.

Test changes during recording. Apply a revised interval to the oldest pending event and drain an overdue batch once. A folder change needs another review and a separate recording with the original deadline. Finish or explicitly discard the old batch at the old destination. If a second CLI changed the settings during review, show the effective values and require a new review. A failed stop must distinguish this process ending intake from a withdrawal that other commands have yet to confirm.

Follow the [incident selection and report example](../../../analysis/diagnose-mode-2026-12-16.md#4-review-one-incident-and-save-a-support-report). Rebuild the preview from validated facts with relative times, report-local numbering, known gaps and explicit delivery uncertainty. Revalidate an unchanged selection and destination before saving exactly those bytes. Keep removal of closed logs and removal of reports distinct. Preserve history, recovery files and unrelated content. If the CLI cannot restart, provide a local inspection path. Inspect existing effects before considering a repeat.

### 10.6d · Document and qualify

Once the feature works on the built CLI, update the [Settings reference](../../../reference/cli/settings.md), logging and error standards as decided and one canonical reference for the file contract. Complete [the feature manual and website update](manuals.md#after-diagnose-mode) before closing 10.6. Supply Q18–Q19 evidence and rollback instructions to [unit 11](verification.md). Repeat the [phase-wide documentation review](manuals.md#after-all-mvp-12-development) after all remaining changes.

## Acceptance checklist

- [ ] On a fresh home and after withdrawal, the same operation causes zero diagnostic records, no pending buffer and no background writer. Navigation, search, preview and cancellation cause zero network calls or paid actions.
- [ ] Every inventoried source has a disposition. Every supported warning, error and fatal family has a positive test at the producer and a file assertion through the real host. Unsupported or missed families remain explicit. A failed sweep warns once, a skipped sweep stays silent, and a failed child is visible after parent success.
- [ ] Inject distinct synthetic names, paths, keys, URLs, queries, IDs, prompts, tool output, server echoes, multiline text, terminal controls, unknown fields and objects with throwing accessors. Assert the exact allowed keys and values as well as absence of canaries in queues, file names, temporary bytes, rotated files, reports and diagnostics UI. Verify contents before any test failure prints data.
- [ ] Use fake clocks to test interval boundaries, no-event idle, shortened interval, manual save, stop, expiry, restart and clock changes. Use real child processes for simultaneous writers, revocation, hard termination, partial writes, disk full, permissions lost, tampered files, link replacement and quota pressure. Prove no post-revocation publication by a stale writer. No leaked handles or hanging short commands.
- [ ] Compare mode Off, On and recorder failure for plain, quiet, verbose, JSON, CI, pipes and both interactive hosts. Preserve stdout and stderr contracts, exit precedence, event ordering, attempts, money, approvals, effects, drafts and keyboard ownership. Test startup, final warning, failed output, remaining fatal deadline and terminal restoration on the installed CLI.
- [ ] At 80×24, wider sizes and below the floor, test both palettes, monochrome, inline, keyboard-only and assistive technology. Resize during confirmation. Verify long paths, invalid paste, incoming sheets and conflicts. The user can always leave, and a hidden warning or truncated target cannot authorise a write.
- [ ] With five unassisted participants, at least four find and start recording within 45 seconds and review the right incident within 90 seconds after a supplied synthetic failure. Each can explain whether anything was sent. Zero accidental uploads, unwanted activation or disclosure of another session. Confirm a support engineer can identify the failing layer and uncertainty from the report alone.
- [ ] Measure startup, interaction latency, memory, disk usage and shutdown under sustained warnings with mode Off and On. Record platform-specific limitations. Keep strict TypeScript, no `any` or unsafe casts, import-zone checks, `pnpm run ci`, `pnpm coverage:enforced` and the [90% line and branch targets](../../../standards/testing.md#coverage-expectations) for core, LLM and MCP. Report core separately from the enforced LLM and MCP gates.
- [ ] Complete [D64](../../current.md#next-work--the-cli-mvp) rigor and a fresh cumulative round with zero blocker, high or medium findings plus a separate [security review](../../../standards/security-review.md). Capture macOS, Linux and Windows evidence. This review cannot grant release approval or close unrelated roadmap items.
- [ ] Verify the report's bytes match the last confirmed preview exactly. Demonstrate removal, interrupted shutdown and rollback with recording disabled, private copies under user control and existing commands still working.
- [x] Record the [English and Turkish manuals and generated website](manuals.md#after-diagnose-mode) against the same build. Carry the independent phase-wide check into unit 11.

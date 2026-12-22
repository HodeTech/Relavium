# Local recording acceptance evidence

**2026-12-20 · `fb1663642` · macOS arm64 · Node 22.23.1 · tmux 3.7b, 122×36.** This supplements [T15](terminal.md) for [I12](cases.md#i--connections-and-effective-access) and the [Q18–19 journeys](../../../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys). The [local recording reference](../../../reference/cli/diagnose-mode.md) defines the expected behaviour.

| Trial | Status | Layer and result | Limits |
|---|---|---|---|
| DIAG | PASS | Built CLI and its native writer. Compared four script states, two concurrent project writers, stop with pending work, custom-folder failure and recovery, part rotation and recording-count quota. No private markers in the measured data. | Local development target. Remaining qualification below. |

## Reproduction

Use the absolute built `apps/cli/dist/index.js` with a fresh private HOME per profile, two disposable project roots under each profile, an isolated temporary directory and an allowlisted environment. The OS home and empty keyring were isolated, key persistence disabled and Node socket and DNS attempts guarded. No live receiver, OS clipboard or provider was used. Use Home → `/settings diagnostics` and wait for each confirmation to unlock. In warning trials only, a test preload called `process.emitWarning` on demand with synthetic multiline text and a private URL marker. Node's normal warning printing was silenced in that fixture. The product's warning subscription, queue, native child, files, intervals and shutdown were unchanged. No filler files or direct edits to the inventory were needed to reach the limits.

### Script equivalence

Run the same seven commands with piped stdin at EOF and stdout and stderr collected separately. Alternate between projects. The five workflow commands use a missing synthetic workflow name of the same length. Use `run <missing>` as-is, with `--quiet`, `--verbose`, `--json` and with `CI=1` plus `--json`. The remaining commands are `--version` and `--help`. For each variant compare both raw streams and the exit code against its Off baseline. Phase timings are single-run wall times under concurrent tests.

| Recording state | Executions | New records from these commands | Workflow process range |
|---|---:|---:|---:|
| Off after canceled activation | 7 | 0 | 1,111–1,393 ms |
| On, default folder | 7 | 5 | 1,797–2,022 ms |
| On, custom folder unavailable | 7 | 0 | 1,581–1,818 ms |
| After confirmed Stop | 7 | 0 | 769–879 ms |

All 21 comparisons against the seven controls matched byte for byte and exit for exit. The 20 workflow failures returned 2 with zero stdout bytes. Plain, quiet and verbose yielded 262 bytes on stderr, both JSON variants 309. Version and help returned 0, wrote 6 and 3,824 bytes on stdout respectively and produced no stderr. The slowest of 28 executions finished in 2.022 s. This is a bounded sample under variable load. No latency equivalence or live delivery inference follows.

### Consent, competing writers and failure recovery

- **Draft and admission.** Type a draft, open Settings with Ctrl+P, search for Diagnostics and cancel at the last start step. Off survived. Confirming a new review started recording. A CLI open before activation stayed outside even when sent a synthetic warning. The original draft remained after Stop and leaving Settings.
- **Concurrent scripts.** With the same home, start two `run <missing> --json` processes in different projects. Both were running concurrently for over 1.8 s. Both returned 2, each with one 294-byte error on stderr and its own 129-byte `invocation_refused` recording. Each contained one row. A separate recording home stayed independent.
- **Confirmed withdrawal.** Start a fresh recording, then open two new Home processes in different projects. Give both a warning, request local saves, then give both another warning. At Stop, one peer had one saved and one pending, the other two pending. The initiating CLI confirmed the home-wide stop. Give both another warning and repeat the seven commands. The peers showed Off with one and two lost respectively, zero pending. The writer with a prior save also displayed an unconfirmed recording end. All eight logs present at Stop stayed byte-identical through the later commands and peer shutdown. An unconfirmed file end is distinct from an unconfirmed withdrawal.
- **Unavailable destination.** In a different home, choose an existing private local parent and approve its dedicated child. A sibling project produced one 129-byte log there. Temporarily change only the test child from 0700 to 0500. The scripts retained their outcomes and the folder gained no data. The participating interactive peer reported a private storage error, Paused and one pending warning. Restore 0700, choose Retry write, then stop. The peer reported one saved, none pending. Its own 126-byte recording contained one warning. The default folder had no log.
- **Support copy.** While Off, inspect the warning and keep environment omitted. The incident identified a runtime warning with unknown delivery. A delayed confirmation requested a fresh review and wrote nothing. Repeat the preview and confirm while unlocked. The 271-byte mode 0600 report matched the captured text between the preview delimiters, including line breaks and final LF. It contained no event from the other project. Removing just the 126-byte closed recording after review left the report and sibling log byte-identical.

### Capacity, rotation and interruption

1. Set Write every to one second while Off. Activate, start a new participating process and emit 88 batches of 192 synthetic warnings. In the first stress pass, sending the next batch as soon as the file grew yielded 15,219 rows and 1,677 declared warning losses, exactly 16,896 observations. The closed recording showed Partial.
2. Repeat in a fresh process, waiting for the expected line count before each next batch. All 16,896 rows appeared once with consecutive order across two parts, 2,085,534 and 99,840 bytes. Neither part exceeded 2 MiB. The process exited 0 and the recording closed with zero loss.
3. In another empty home, start recording and trigger one missing workflow, then eight groups of 16 missing workflows with two concurrent workers across projects. The first 113 recordings remained before the final group. After 129 commands, 128 closed recordings remained, 16,512 bytes total. The original oldest file had left the inventory and folder. The final 128 commands all returned 2 with their original errors and empty stdout.
4. After withdrawal and the integrity checks below, remove the last three bytes of the smaller rotated part in the disposable fixture only. A new process while Off showed 16,895 saved events on opening the recording, explicitly marked missing or unreadable events and showed the last intact event. No operation was resubmitted.

### Integrity measurements

Before deliberate removal or truncation, four managed folders had mode 0700. All 141 retained JSONL parts and the report had mode 0600. The 141 parts totaled 4,171,695 bytes. The built [canonical parser](../../../../packages/shared/src/diagnostic-incident.ts) accepted all 32,253 rows, comprising 136 invocation refusals and 32,117 runtime warnings. Every part ended with LF, no part had a backwards or repeated order and no staging files remained. The marker check on log and report names and contents found zero matches for the synthetic draft, workflow names, private warning text, URL, query, temporary parent or terminal escape character. No guarded socket or DNS attempt was observed. All four consent files returned to Off.

### Separate fatal and chat controls

In a fifth home, a separate test preload raised one synthetic uncaught exception in an idle disposable Home process. Off and On both exited 9. The status file appeared about 73 ms and 231 ms respectively after the test trigger. Off left no recording. On saved one 124-byte, mode 0600 `process_fatal` row. Its private error marker was absent from the row and final pane. This control is outside the four-folder totals.

With that home still recording, open an idle hosted chat through `/author` and Esc, and a standalone `chat` in a second pane. A synthetic provider source let both open without requests. `/settings diagnostics` showed the same active deadline in both chats. Stop in the standalone chat confirmed withdrawal. The hosted chat and Home then displayed Off. Both chats showed zero turns. The file count stayed at one and no request was observed.

## Remaining qualification

This covers the built development target for I12. It does not close the full [Diagnose qualification checklist](../../../roadmap/phases/mvp-12/diagnose-mode.md#acceptance-checklist). The trial used real count pressure and 2 MiB rotation. The 20 MiB data limit, report-count cap, actual volume exhaustion, active folder change, clock expiry, hard process loss, failed revocation, all producer families and transient bytes during writes were not independently exercised in this trial. Installed packages, other platforms, physical terminals, assistive technology, participant timing and independent support interpretation remain separate. A passing development run cannot establish production qualification.

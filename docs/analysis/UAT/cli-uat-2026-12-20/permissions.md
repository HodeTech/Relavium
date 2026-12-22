# Command and device permission trials

**2026-12-20 · `fb1663642` · macOS arm64 · Node 22.23.1 · tmux 3.7b, 122×34.** Supplemental evidence for [I13](cases.md#i--connections-and-effective-access) and [C08](conversation.md). [Command permissions](../../../reference/cli/command-permissions.md#permissions-overview) and [local program approvals](../../../reference/cli/mcp-management.md#local-program-approvals) define separate controls.

| Trial | Status | Direct observations |
|---|---|---|
| Exact command | PASS | Two approvals, one withdrawn, one still usable. Four decisions matched the four turns. |
| Local program | PASS | Default denial, remembering, directory-specific consent, cross-project withdrawal, duplicate and stale reviews, removal after unregistering. Six consented discoveries, zero tool calls. |
| Auto and isolation | PASS | The safeguards view explained unavailable confinement. Withdrawal in another process prevented automatic command execution both before and during a turn. |
| Earlier release | PASS | Three synthetic records in two projects. Targeted removal preserved both unrelated records. Global removal cleared both projects. A listed command still asked. |

## Environment

The runner invoked the absolute built `apps/cli/dist/index.js` from isolated projects with an allowlisted environment, private temporary homes, an OS home override and a test-only keyring. The scripted provider used an in-memory Anthropic event stream. A local Node stdio fixture advertised a single inert tool and counted its requests. No external service, actual keychain entry or private account participated. No guarded socket or DNS attempt was observed. All command proposals were `echo` with one synthetic argument.

## Reproduction and observations

### Exact approval in Ask

1. In `chat`, have the scripted provider request `echo sample-first` then `echo sample-second` on separate turns. Press Ctrl+G, read the exact scope and wait for plain Enter each time. The second argument required a fresh decision. Both produced the expected output.
2. Open `/permissions` → **Commands and tools**. It showed two exact approvals, no kind or tool approvals and both command lines. Open the first approval with Enter. An immediate Enter after `d` left both rows intact. Esc on a second withdrawal also kept both. A fresh review, `d`, a wait and Enter withdrew just the first.
3. Repeat the second command, then the first. Only the second ran without a new card. Deny the first with Ctrl+N. Recent decisions through `r` showed four entries newest first, with no command text. The read-only SQLite check returned three C2 session approvals and one explicit user rejection. The reused approval had no interaction latency. There were eight scripted provider requests across four turns.

### Device approval for a local program

1. Use `mcp add demo --transport stdio --command <node> --arg <fixture> --dry-run --json`. Publish with the returned revision through `--if-revision`. An incorrect revision had refused with exit 2. Registration and listing started no process.
2. In project A, run `mcp test demo` in the terminal. It displayed the executable, argument, working directory and full declaration fingerprint. Deny was selected. Enter returned 2 with no start. Repeat, select **Allow and remember on this machine** and confirm. Discovery found one tool. A later `mcp test demo --json` in A succeeded. The same registration in project B showed a different fingerprint due to its directory, returned 2 with `stdio_consent_required` and did not start.
3. Open `permissions` on terminals in A and B. Both listed A's approval in **This device → Local program approvals**. Enter showed the full fingerprint. Keep was selected and retained it. Choose **Forget approval on this device**, review the fingerprint, press Enter and wait for Ctrl+Y. Confirm in B. A's already-open confirmation then said “Already absent. No change made.” A fresh discovery in A refused before launch.
4. Authorize again. Keep a review open in one terminal. Withdraw in the other and approve a fresh discovery for the same declaration. Confirm the older review. It said “Approvals changed. Review the current list.” The new approval remained effective. A fresh review withdrew it, another check exited 2 without starting, and `mcp list --json` still showed the registered, detached server.
5. Remember one final discovery. Remove the disposable registration after preview and revision check. With zero registrations left, the program approval remained visible from B. Review and forget it. The list became empty. Across steps 1–5 the fixture received exactly six starts, six initialize requests, six initialized notifications, six tool lists and no tool calls.

### Auto consent and unavailable confinement

In a non-Git project, **Commands and tools** showed unavailable confinement and named the need for a checkout root with its own Git directory. `/doctor` also showed unavailable. Home's permissions overview initially displayed Unverified. **Auto and command isolation** showed both Node tests and current project confinement unavailable. Enter on the Node row explained the same requirement. The Reviewer was Off.

Use disposable operator preferences with `auto_risks_accepted = 6` and `default_mode = "auto"`. Check that a separate chat opens in Auto. Review the risks through [Auto & safeguards](../../../reference/cli/settings.md#auto--safeguards). Canceling withdrawal left acceptance intact. In the confirmed run, `d` then unlocked Ctrl+Y removed acceptance, retained the startup preference and reported withdrawal. The open chat switched to Ask on its next turn and required a decision. A restart explained the fallback to Ask.

Repeat on a fresh profile. Submit the turn while in Auto. Hold the scripted provider response until the separate Home process has confirmed withdrawal. Release the response with the same command proposal. The chat switched to Ask **during that turn**, before the command could run. Both withdrawal runs ended with Ctrl+N. Each recorded one C2 process rejection in Ask.

### Earlier-release cleanup

The [legacy commands](../../../reference/cli/command-permissions.md#legacy-grant-cleanup) are for cleanup. The [repository fixture](../../../../apps/cli/src/permissions/command-grants.test-support.ts) and a synthetic in-memory keyring supplied three earlier-format records. No current grant was created through this fixture.

- `permissions list --json` showed two records in A, one for echo and one for git. B had a separate echo record. Human output explained that the entries no longer grant execution. The matching echo request in A still showed a card, which was denied.
- `permissions revoke 1 --json` removed only A's echo. A retained git, B retained its original echo ID. `permissions revoke --all --json` reported removal. The disposable grant file disappeared and both project lists became empty. The keyring was simulated, so this trial establishes no result for native key deletion.

## Limits

This is a development-build check of approval scope and withdrawal. It exercises the unavailable state on a non-Git root. Active Seatbelt, other operating systems, real OS keyring custody, running-program termination and live-provider behaviour are outside this evidence. The scripted stream supplied incomplete usage, so no cost inference follows. Device program startup consent and command approval do not establish independent MCP tool attachment or Web access.

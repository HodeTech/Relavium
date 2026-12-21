# MVP-12 implementation record

[Decision register](findings.md#implementation-decisions--2026-12-17) · [Delivery dependencies](../mvp-12.md#delivery-order) · [Qualification](verification.md)

## Review boundaries

Use these groups to review changes that share a user journey. The unit numbers in the plan still own each acceptance condition. Check the supporting baseline before changing each owner. Follow the dependency order inside a group. Run two independent review rounds on committed changes, verify findings against the affected paths and commit corrections between rounds. Check authority, persistence and disclosure separately under D64.

| Step | Scope and first proof |
|---|---|
| 1 | Unit 0 and first changes in 1b, 1e, 6.1–2 and 4A. Pin a decision over a readable transcript and correct a missing parent before any effect. |
| 2a | Transcript 2a and its 1d hints. Keep unsent messages local through a guarded discard or cancelled navigation. |
| 2b | Remaining 1d and 6. Answer the right parked gate through a measured editor. Check durable decisions and withdrawal separately from the loss of transient work. |
| 3 | Remaining 1, 10.1–2, 10.4 and 2. Fit the transcript, keyboard, usage and budget evidence together. Include compact monochrome, soft profiles, inline scrollback and renderer cost checks. |
| 4 | 3C–F, 3A–B, 4B–D and 3I.1. Verify grants, assignments, terminal outcomes, delivery, origin and export before enabling reviewed workflow discovery. |
| 5 | 5, 7–8, 10.3 and 3G. Exercise keyless entry, Resume and management across the three hosts. Match effective offers to grants before preferring a command. |
| 6 | 10.5, 10.7a and 10.7b. Test removal, restoration and offline naming under contention before connecting optional title generation to accounting. |
| 7 | 3H, 3I.2–4 and 3J. Prove recipient admission and spend bounds before live coordination, continuity, intervention and reuse. |
| 8 | 9, 10.6 and 11. Check shell compatibility, opt-in diagnostics and support copies. Update feature manuals and Docs, then qualify the combined journeys and repeat the publication review. |
| 9 | [Walkthrough](#maintainer-walkthrough-on-2026-12-19). Check compact model choices against catalog evidence, restored transcript disclosures and short local names. |
| 10 | [Settings and history](#step-10--settings-and-individual-history-maintenance). Check single and grouped recovery of chats, workflow runs and prior Activity. |

## Development baseline on 2026-12-17

The work started on clean `development` at `a2dbd73e6`, with two local planning commits above `bebf3729c`. The comparison tree is the [PR #109 checkpoint](../../deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17). The workspace CLI reported 0.1.1. No global CLI was selected. macOS 27.0.1 arm64, Mac17,6, 18 CPUs, 36 GiB, Node 22.23.1, pnpm 9.12.3. The checks below used disposable data, scripted providers and local fixtures. They do not qualify real Web or MCP recipients, network isolation, an emulator's palette or font, assistive technology or participant understanding.

The PR #109 controls passed again after the first changes. The four CLI suites ran 200 tests covering the approved Savant route, instructions inside a draft, charge reconciliation and the node identity used on budget resume. Six MCP suites ran 150 tests including calls before discovery, partial walks, duplicate names and late validation across a refresh.

```bash
pnpm --dir apps/cli exec vitest run --maxWorkers=2 \
  src/authoring/direct-request.test.ts src/chat/inline-usage.test.ts \
  src/delegation/catalog-worker.test.ts src/commands/chat-inline-authoring.test.ts
pnpm --dir packages/mcp exec vitest run --maxWorkers=2 \
  src/network-adapters.test.ts src/sdk-http-lifetime.test.ts src/sdk-native-lifetime.test.ts \
  src/sdk-sse-lifetime.test.ts src/sdk-stdio.test.ts src/sdk-work-lifetime.test.ts
```

### Interactive fixtures

- A private tmux 3.7b PTY at 80×24 with NO_COLOR, the default renderer, a clean operator home, no provider and synthetic keyboard input reached the three-step connection flow. After Skip, typing on Home and pressing Ctrl+C once **retained the draft but armed exit**. In chat the existing interrupt tests instead expect the first idle interrupt to clear a draft. Both need 2a. This Home control ran after the first rendering changes and before changing the interrupt owner.
- In both mounted full-screen chats at 100×30, monochrome, 40 prior turns, an open write approval held the transcript at the last answer through twelve Page Ups. The new [host fixture](../../../../apps/cli/src/render/tui/chat-keys.test.ts) reaches the first question, keeps the identical approval open, consumes the wheel, submits nothing and returns to the tail after stopping. The [run card](../../../../apps/cli/src/render/tui/run-card-view.test.tsx) emitted faint rendition on decision text. Inspect the changed cell roles and lock text in the legend golden.
- On the [parked input fixture](../../../../apps/cli/src/render/tui/run-card-model.test.ts), an entry key, pasted numeric-looking text, Enter and Ctrl+Y produced no answer. Keep the failure control until 6.3 replaces it with guarded text entry.
- The [paired file fixture](../../../../apps/cli/src/engine/tool-host/fs-report-parent.test.ts) used a sandboxed workspace, one ignored folder and one visible sibling. Both missing-parent calls failed before approval with `tool_failed`, recoverable false, retryable true. With explicit directory creation, refusal left no parent and approval wrote five bytes. Literal reads found both. A root-only glob found neither nested file, recursive discovery found the visible pair. The correction keeps the same error code, recoverable true, retryable false. The caller must make a new call. A changed creation plan stops before making a directory.

A separate temporary tsx probe passed the live registry preview through the CLI review projection. Three sensitive or protected destinations and one symlink out of scope were denied without a prompt, journal row or directory suggestion. A read-only host refused the capability. For a permitted two-level destination the first attempt with no directory option offered correction before any approval. Explicit creation displayed **Create file** and **Creates 2 folders.** Cancellation in the approval callback left zero rows and no parent. Approval recorded one effect. A subsequent append displayed **Append**, no creation warning and one effect. This is a projection and filesystem check, separate from terminal evidence.

The next control used `runAgentTurn`, a scripted stream, the actual built-in registry, an in-memory run journal and a fresh sandbox for each row. Each request supplied a complete receipt of ten input and five output tokens. A failed call omitted directory creation. The correction used a fresh ID and explicit creation. The stream received the fixed guidance on the next request. With recovery disabled the first failure ended the turn. With the interactive host's `recoverToolFailures` enabled the outcomes were as follows.

| Script | Requests / cost events | Approvals / effects | Result |
|---|---:|---:|---|
| Failure, correction, final text | 3 / 3 | 1 / 1 | Completed |
| Four consecutive failures at the default | 4 / 4 | 0 / 0 | Stopped at the fourth |
| Failure at zero | 1 / 1 | 0 / 0 | Stopped at the first |
| Three failures, correction, three failures at a second destination, final text | 8 / 8 | 1 / 1 | Completed after the productive round reset the count |

### Interactive inventory

The [executable join](../../../../apps/cli/src/render/tui/surface-matrix/surface-matrix-completeness.test.ts) checks palette placements separately from registered product states. A witness identifies a mounted state within the route. It does not prove the opener, every transition or an actual terminal.

| Host | Commands | Instant | Popup with witness | Popup gap | Mounted states / listed | Unclassified / stale placements |
|---|---:|---:|---:|---:|---:|---:|
| Home | 22 | 2 | 14 | 6 | 91 / 92 | 0 / 0 |
| Hosted chat | 33 | 11 | 13 | 9 | 47 / 47 | 0 / 0 |
| Standalone | 32 | 11 | 13 | 8 | 47 / 47 | 0 / 0 |

All three lack direct witnesses for create, author, library, skills, notes and MCP. Both chats add undo and activity. Only hosted chat offers resume in chat. Instant commands have no independent popup. The [product table](../../../../apps/cli/src/render/tui/surface-matrix/product-surfaces.ts) tracks non-command states including approvals, questions and checkpoints. Its two explicit exceptions are automatic setup and the separate live run host. The first-run, first-question, launch and recovery routes still require journey evidence under 1e and 11.

### Data and execution controls

Independent source reviewers used temporary synthetic controls on the starting revision. These characterizations guide the permanent tests. Counts below overlap and must not be added to a suite total.

- **History.** The CLI persistence, picker and title suites passed 97 tests, the database discovery, archive and activity suites passed 22. A real SQLite close and reopen preserved the cached framed label after the next turn overwrote a separate edit. Editing through the session writer changed the export identity and filter result. Direct title-only SQL invalidated usage verification with no pending or unknown calls. A greeting stayed the title. Thirteen common-prefix rows at the same time wrapped from the sixth item to the first on Down. Page Down twice reached seven then one. A suffix past the retained prefix was absent from search.
- **Delegation.** The eight authoring and worker suites passed 230 tests, four delegation suites passed 58. A direct and a catalog follow-up retained the prior task and answer, excluded raw reads and unrelated parent text, and raised worker input/output from 60/24 to 90/36. A fresh worker with the same name had no old context. A closed one refused new work. A repeated fixed node saw the prior answer only with an explicit output reference. A low budget stopped the next send and lost the previous answer from the result view.
- **Outcomes.** Empty stop and reasoning-only length each appeared complete after one request with 30/12 tokens. Sixteen reads completed in two requests, 24 hit the limit after one. With four parallel branches and one oversized request, delaying the other three by 150 ms changed four receipts into one despite four requests. The merge did not run. A valid three-read control gave five requests and 150/60 tokens in either order. Keep timing, coverage, cost and delivery as separate assertions.
- **Diagnostics.** The [planning inventory](../../../analysis/diagnose-mode-2026-12-16.md#planning-evidence) repeated over 1,214 production TypeScript sources in CLI, shared, llm, core, MCP, db and authoring. There were 1,913 catch clauses, 804 without a binding, 94 direct writeErr calls and no console calls. The 15 focused suites passed 309 tests. A catch count cannot establish whether any failure was hidden. Qualification still needs recording, fault injection, exclusion, concurrent commands and platform evidence.

No Q01–Q33 acceptance follows from these controls. The [verification protocol](verification.md) owns the uncompleted checks, including real terminals, compatibility, performance, external services and participant trials.

## Step 1 · Review and correction

The first implementation at `7fe1f0673` passed lint, type checking and tests across 28 tasks, then all seven builds. The CLI ran 34,521 tests with 83 skipped. Three independent reviews compared the range from `a2dbd73e6`. The results below describe development checks on macOS. No external recipient or credential was used.

### Round 1

- **Filesystem security.** Reproduced inconsistent disclosure for a protected intermediate name, including a proposal that could create part of a chain. Check the proposed names and their resolved destinations before either guidance or approval. An unwritable ancestor also produced a misleading recovery suggestion. A new check for write and traversal access precedes guidance. The native operation still checks the actual right to create at use. Replaying the protected-name and unwritable controls gave no guidance, prompts, effect rows or partial folders.
- **Concurrent creation.** A competing directory could be adopted after the review. Require checked creation on the expected parent and compare the returned identity at each level. Bind preparation of the final file to the last created directory on the opened handle. The [race tests](../../../../apps/cli/src/engine/tool-host/fs-structural.test.ts) insert the next component or replace the last one during undo capture. Both stop without publishing into another directory. The already created directory remains an effect requiring attention.
- **Decision wording and layout.** A deletion with a diff could look like replacement. Use the prepared operation in the dock and inspection header. Show the scope of a single grant and both ways to stop. Check the combined warnings for a shortened target, folder creation, masked data, off-page changes and CRLF at 80×24. When mandatory evidence cannot fit, direct the reader to inspection with approval unavailable on the card. The [run-card rendering tests](../../../../apps/cli/src/render/tui/run-card-view.test.tsx) check cell attributes in colour and monochrome.
- **Interaction.** The first host tests could ignore a failed wait for the desired frame. Assert every new wait. Reproduced movement to another message when narrowing from 100 to 80 columns. The [two-host tests](../../../../apps/cli/src/render/tui/chat-keys.test.ts) now check the visible turn across reflow, entering and leaving inspection, later arrivals and closing the decision. Include the transcript gutter in the wheel region and distinguish unread arrivals from a stationary history view.

After the corrections, all 28 lint, type checking and test tasks passed (24 cached), then seven builds (six cached). The CLI passed 34,544 tests with 83 skipped. Test isolation collected 1,888 files. The registry and scripted turn probes repeated the same approval, effect and correction counts shown above.

### Round 2

Three new reviewers examined `a2dbd73e6..03de38496`. Both general reviewers requested changes. The security reviewer returned two findings before its sitting ended without a final verdict. The security decision needs an independent check on the corrected code.

- **Admission.** Through an alias beneath an existing protected name the registry offered a correction and allowed a write refused by direct spelling. Added the parent check on resolved policy views. Repeating the registry probe gave no correction, card, effect or parent. A non-writable ancestor had allowed workflow retry. Access refusal now denies with both recovery flags false. Check individual names and the full destination including the resolved parent before proposing creation. A link change after a successful directory creation now requires attention even with undo disabled. The [two timing controls](../../../../apps/cli/src/engine/tool-host/fs-prepared.test.ts) verify both directory contents.
- **File identity.** A blank before a wide character at a soft wrap could appear to be terminal padding. The [display projection](../../../../apps/cli/src/render/tui/tool-review-projection.ts) now moves that blank to the next row and shows it as `<SP>`. Two otherwise equal names differ visibly on both hosts. Check literal escapes, width, text reconstruction and coverage of each source unit separately. When the denial editor opens, the card keeps the folder and omission facts and the privacy disclosure. Its keys describe refusal and leaving the editor. The two updated golden rows remove an inert inspection shortcut from an unavailable editor.
- **Reading position.** In a single 6,040-word answer the top word changed from 5825 to 5864. The layout records the starting row of each entry. A paused viewport keeps its original content position through width changes, excluding spaces consumed by wrapping. Both hosts kept the selected word through 100, 86, 80, 91 and 100 columns. A local synthetic check over 400 monochrome replies used 12 measured resizes after four warm-ups. Reading the cached layout and mapping the position took under 0.02 ms in that run. The layout itself took a median 80 ms for mixed-width text under concurrent test load. This check does not qualify general renderer performance.

The corrected tree passed 28 lint, type checking and test tasks (24 cached), then seven builds (six cached). The CLI passed 34,556 tests with 83 skipped. Both before and after native handoff the losing write left the other writer’s bytes intact. The legend changes cover both colours of an unavailable denial editor.

### Cumulative check after round 2

An independent defensive review of `a2dbd73e6..cf36aa846` confirmed the documented permission, display and correction safeguards by inspection. The separate cumulative reviewer reproduced an unverified first directory creation with a real directory but a void undo entry. The write path now keeps the entry unsettled unless the native operation proves no effect, using the same test as standalone directory creation. The [paired regression](../../../../apps/cli/src/engine/tool-host/fs-structural.test.ts) exercises both operations.

The same review found that switching a 100-row Markdown table from a grid to records could replace the entire visible range, and that a multi-turn assertion could read the pinned title. The renderer now records the start of each Markdown block and logical table row during layout. Both hosts keep the same data row through four width changes. The multi-turn assertion reads the transcript below the title. The focused run passed all seven selected cases.

A further defensive sitting passed by inspection on `7c7341c7a`. The cumulative review on that commit identified three more cases. Windows publication rejects alternate streams, even if native preparation of a temporary name succeeds. Check the actual lexical and resolved Windows names before correction or creation. The [Windows-only test](../../../../apps/cli/src/engine/tool-host/fs-report-parent.test.ts) covers both calls. It requires a Windows runner.

The same cumulative review reproduced two more jumps. A paused, 900-line fenced block moved from line 0860 to 0872 on widening. Narrowing a table to literal source moved row 085 to the header. The [layout](../../../../apps/cli/src/render/markdown/layout.ts) now distinguishes logical lines, excludes generated prefixes from position measurements and keeps table row numbers through literal fallback. The [mounted tests](../../../../apps/cli/src/render/tui/chat-keys.test.ts) exercise both hosts, including quotations. The focused run passed 144 tests and skipped the Windows case on macOS.

After these corrections, 28 workspace tasks and seven builds passed. The CLI ran 34,564 passing tests with 84 skipped.

Two independent reviewers then examined the cumulative committed range `a2dbd73e6..598011748`. The code reviewer reported no remaining finding and the separate defensive review passed by inspection. Both assessments apply to this increment. They leave the cross-platform, real terminal and integrated journey evidence tracked in [verification](verification.md) open.


## Step 2a · Unsent work

The original second review group split at the storage boundary. This part changes Home and both chat hosts, including setup, interrupted session changes and the common keyboard owner. The next part writes a durable workflow event and rechecks the identity under a lease. No pending message belongs in that event.

Before changing the owners, two mounted 80×24 monochrome chats with no provider cleared the draft on the first idle interrupt. A second interrupt with two paused messages removed them. An empty composer and two waiting messages lost both on the first press. The six combinations of host and typed `/exit`, `/cancel` or `/clear` all reached the dispatcher immediately. The Home control appears under [Interactive fixtures](#interactive-fixtures).

The [new tests](../../../../apps/cli/src/render/tui/discard-review.test.ts) exercise the measured decision, a stale editor, owner or queue, held and pasted input and the two distinct decisions when a draft and two waiting messages coexist. The first broad run exposed a real startup regression in Ctrl+D and an early adoption of a resumed chat during writer cleanup. Restored the startup exit route and the existing teardown barrier. Commit a reviewed discard after the transition has settled and retain the queue if the checked replacement loses authority. The keyless and setup fixtures now retire their returned test drafts explicitly before checking an empty Home exit.

On `308162e72`, 28 workspace tasks and seven builds passed (24 and six cached respectively). The CLI passed 34,579 tests with 84 skipped. An isolated NO_COLOR tmux 3.7b PTY at 80×24 ran the built CLI without credentials. The first interrupt showed the draft review. An early affirmative left the locked question open. A second interrupt restored the synthetic draft. After reopening and waiting 2.5 seconds the affirmative cleared only the draft. Two subsequent interrupts armed and exited from the empty Home.

### Round 1

Three independent reviews of `47d02a402..8a21a91c0` covered keyboard ownership, session changes and the retention boundary. The navigation reviewer reproduced loss after writer retirement and a delayed file read with the in-memory controller. Added failing-path coverage to [Home transitions](../../../../apps/cli/src/render/tui/home-models.test.ts), the [workflow exit guard](../../../../apps/cli/src/render/tui/home-exit-guard.test.ts), [slide arrival](../../../../apps/cli/src/render/tui/home-slide-settle.test.ts) and the [mounted model picker](../../../../apps/cli/src/popups/models-hosts.test.tsx).

Keep the old editor and attachments through a failed clear. Check again after writer retirement and hold work for that session only. Review the recovered counts before a Home exit. An editor change between exit decisions prevents workflow cancellation. Reserve closing composers synchronously, preserve cancellation of a switch and separate stopping a turn from retiring the draft. The first version of this correction blocked cancellation during retirement and treated a host pause as a new selection. Both failed the existing transition tests and were corrected.

The draft review rejects modified affirmatives and owns keys replayed after a slide. A blank draft gets an accurate interrupt hint. The attachment bar names review only at idle. Startup warns about the pending message. A terminal that shrinks below 80×24 requires a resize to discard. The mounted test checks that keeping work still works there.

The first full rerun passed 34,596 CLI tests and caught three stale checks. Updated the width table for a blank prompt, the assertion that the standalone keyboard checks both overlay custody and the closing state, and the registration of discard hints. The [legend recorder](../../../../apps/cli/src/render/tui/legend-golden/recorders/home-host.tsx) covers narrow-terminal guidance, locked and unlocked answers, and startup with and without attachments.

On `16245573c`, all 28 workspace tasks and seven builds passed (24 and six cached). The CLI passed 34,599 tests with 84 skipped. A keyless NO_COLOR tmux PTY with a draft shrank from 80×24 to 79×23. It named the resize requirement. At the reduced size an early and a delayed Ctrl+Y both left the review pending. Ctrl+C followed by a return to 80×24 restored the exact draft.

### Round 2

Three fresh reviewers examined the cumulative range `47d02a402..3408b3bb0`. Reproduced a transition failure by running the real store seal during teardown. Sealing clears the queue. Preserve the reviewed group through writer retirement, check the replacement again and let a failed switch recover the paused group in the original session. Keeping a typed resume request leaves the command and cursor intact.

Mounted tests reproduced a delayed file read joining recalled text in both chats. Tie the read to the current editor generation. Opening the model picker from the palette may temporarily take the keyboard while that draft remains live. A separate [picker test](../../../../apps/cli/src/popups/models-hosts.test.tsx) verifies that the file returns with the same draft. A late selection on Home disarms a pending exit.

Keeping a decision consumes held Enter repeats before the composer can send a draft or a waiting group. A changing queue retires the question without waiting for another key. Workflow exit requires a fresh affirmative even when the draft decision used the same key. The waiting count now carries the queue shortcut during a turn, leaving room for the two ways to stop. Test the compact Auto disclosure together with those keys.

The first workspace run counted an extra character in two stream tests. Both counted every x on the screen including the new exit hint. Changing the fixture marker reproduced the original 544-cell ceiling in both hosts without changing the budget.

A rerun spanning a laptop sleep was interrupted after timeout failures. The uninterrupted run on `ffcb19b83` passed all 28 tasks and seven builds (25 and six cached). The CLI passed 34,616 tests with 84 skipped. In an isolated keyless tmux PTY, Enter on the draft review followed by a resize from 80×24 to 100×30 and five further Enter presses kept the synthetic draft on Home. A second review followed by Enter, Ctrl+N and Enter also kept the draft and opened no provider flow.

### Cumulative review and separate defensive check

The independent reviewers of `47d02a402..bceef879f` identified two remaining loss and retention paths. In both mounted chats the old exit hint was still armed after a selected file reached an originally empty prompt. The new test failed in both. Distinguish an interrupt on an empty prompt from a stop. Only the latter keeps its armed exit after a late attachment.

The controller also recorded the first message in recall before the chat could start. Reproduced a failed build followed by discard and a new chat. Two Up presses in that chat returned the discarded text. Record the first line only when the chat starts sending. Exercise recall and reverse search. The keyless journey deliberately rejects the build and now asserts that the returned draft has no history entry. The first run after this correction passed 34,617 CLI tests and failed that journey's previous expectation.

The separate defensive review also traced a held Enter through two writers on the same key history. A count on the shared clock measured two records for one press in hosted chat and one in standalone. Route the held key to the dismissed decision before the hosted chat records it. Verify one record in each of the two draft and two paused-queue cases. Clarify Ctrl+D when Home holds recovery work.

On `233382c6a` all 28 tasks and seven builds passed (24 and six cached). The CLI passed 34,618 tests with 84 skipped.

### Workflow exit with retained work

On `47d02a402..50d8c5841` the fresh separate defensive sitting was clean by inspection. The full review traced Enter through the workflow exit guard after a discard review. Reproduced unintended chat startup in all four cases in [the exit guard tests](../../../../apps/cli/src/render/tui/home-exit-guard.test.ts). One route had an attached file when the guard opened. The other finished reading the file while the guard was open. Both reported and legacy repeats after choosing to stay sent the retained file to a new chat. Have the workflow guard own Enter through dismissal while recording each physical key once. The tests now assert no startup, no cancellation and the same draft and attachment. Updated the Home exit summary and the order of Escape on the work page. All 112 focused checks passed.

On `072c4f9cb` all 28 tasks and seven builds passed (24 and six cached). The CLI passed 34,622 tests with 84 skipped.

### Restored work and a reduced frame

The independent checks of `47d02a402..a57c6635a` found another route to each restored prompt. Reproduced nine failures. Two started a chat with a late file after Enter on the workflow guard at 79×23, choosing Stay and returning to 80×24. Three started a chat from the draft on return from a saved session. Two lost a draft containing `/resume` when the operator opened a row. Two sent a file restored after a failed session replacement.

Route Enter to the workflow guard before the frame-size check. It has no affirmative effect. Start repeat suppression when ownership of unsent work returns to a prompt, including a failed first build and a recovered paused group. Clear the typed resume command only on command dispatch. Extended the existing startup and queue checks. The focused run passed all 319 tests.

On `c4306514b` all 28 tasks and seven builds passed (24 and six cached). The CLI passed 34,627 tests with 84 skipped.

### Returning from a picker or a chat transition

On `47d02a402..51c2fdf6c` the two reviews traced Enter across a popup close, a carried queue and a failed or cancelled replacement. The initial tests failed in six cases. A repeated Enter after a refused model change sent a command attachment in both renderers of both hosts. The two other failures lost the retained draft after an unsuccessful clear. Handle terminal-reported repeat and release in the shared input contract. Guard legacy Enter when the popup closes and when unsent work returns to an editor. Include a paused queue present when a standalone chat mounts. Test repeated input after restoring a writer as well as returning to the existing one.

A delayed file read also followed a completely erased draft. Reproduced on Home with Ctrl+U and in both chats with Ctrl+U and Backspace. A stop or partial edit still keeps the read. Retire it when the operator erases the last character. The focused rerun passed 366 tests before adding four independent reducer checks for repeat and release.

The first integrated run passed 34,636 CLI tests with two keyless tests still assuming a held unmarked Enter could immediately submit after setup. Both now check reported and legacy repeats and a fresh press. On `39f926bb0` all 28 tasks and seven builds passed (24 and six cached). The CLI passed 34,638 tests with 84 skipped.

### A group during activation and a file after dismissal

Both checks of `47d02a402..b56919316` traced an interrupt across a standalone model change. The new mounted test observed one `/cancel` before activation returned, with one waiting message already present. Preserve [the startup shortcut](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) when there is nothing to lose. A carried group belongs to the [unsent work decision](../../../decisions/0221-protect-unsent-work-and-keep-decisions-in-context.md) and stays paused during activation. Test the first review after activation too. Specifying the 80×24 frame for the test allowed it to check the complete question in place of the small-terminal refusal.

A second reproduction sent a file in both chats and both display modes. Select a file, open the model popup through the palette, change only effort and close with Enter. Complete the file read and repeat Enter. Guard the return even if the prompt was empty at dismissal. The six focused checks passed. The additional queue-release concern was withdrawn after verifying that an eligible group already counts as releasing before a claim.

The first return guard also ran when a popup closed over an empty prompt with no file in flight. The integrated test of reopening a run row after Escape timed out (34,643 other CLI tests passed). Count the unfinished reads in both hosts. Guard an empty prompt on return only while a read is outstanding. Preserve immediate navigation on an empty work page. The four focused suites passed 171 tests.

On `8c05d4549` all 28 tasks and seven builds passed (24 and six cached). The CLI passed 34,644 tests with 84 skipped.

### Search, commands and checking a recalled file

The reviews of `47d02a402..84165b973` showed that the pre-existing search and recall routes also need the 2a protections. Six mounted cases sent a draft, a search match or a waiting group on an unmarked Enter repeat after reverse search. Four more sent the group after an unknown command, entered via the palette or the prompt. Both chat hosts now keep the closing Enter with its owner. Test a fresh reported press separately from a repeat.

Reproduce a late second file while the first file of a recalled message is being checked. In both hosts it went missing after either a refusal or a stop. When it arrived before the check returned, the incomplete draft was sent in both. Retire the editor only after the check succeeds and the same request still owns it. An intervening edit keeps both files for review. Exercise a successful send as a control.

In a running Home chat type private text and recall the last submitted line with Up. End the chat with two interrupts. Open a chat without sending a first message, here through `/author`. Down retrieved the private text. Clear navigation when a writer leaves, including the temporary draft held by Up. The first rerun of both suites passed 166 tests before adding the four command checks.

The expanded check passed 723 tests in 25 files. On `0f5ff3b62` all 28 tasks and seven builds passed (24 and six cached). The CLI passed 34,663 tests with 84 skipped.

### Enter during a file check

The two independent checks of `47d02a402..bc253f9a0` found another way to send work while a recalled file was being checked. In both chats, hold Enter during the read and let a second file arrive. An unmarked repeat could queue or send the updated selection without a new decision. With an explicit second press, the waiting group could also remain unpaused when the check stopped. The six regression cases failed on the earlier code.

Treat the check as the owner of the opening Enter. When the check loses its draft or a file is refused, guard the return and settle the group waiting for a turn that will never start. A fresh reported Enter can still send the reviewed draft. All 58 discard and transition checks passed on the combined tree.

The integrated check of `06e2ae2a8` with the pending 2b implementation passed all 28 tasks and seven builds (24 and six cached). The CLI passed 34,717 tests with 84 skipped.

### A completed question, a fast turn and the Home editor

The new cumulative review and separate defensive check of `47d02a402..edb51b9bb` identified three gaps in the 2a guarantees. Reproduce them using the earlier controllers in an isolated copy and the new tests. Ten cases failed.

- In each chat, leave a draft behind a question and hold Enter on the final answer. The next unmarked Enter sent the draft. Retain the closing Enter when the last card disappears.
- Pause a waiting group, send a short message or a single space, then repeat Enter immediately. In both chats the repeat sent the group. Let every submission claim its Enter once. Verify an intentional new press still releases the group.
- Pick a file with Tab. Resume a session from a Home row, finishing the read in that session or after returning. Both lost the file. A read completed over the agents popup also left a bare marker in the agent's chat. Completing it one step earlier in the palette lost the selection. Keep the read with the Home editor while it is set aside. A late selection that a palette command would replace returns to the draft for review. A saved session or agent never receives the Home file.

The three focused suites passed 133 tests after correction. The six changed source and test files passed targeted lint. A preceding integrated run picked up five of the new red tests as they were added.

In isolation the staged change passed TypeScript checking and 218 tests across six files. The wider run then failed three exit tests (34,724 other CLI tests passed). The new palette check blocked the existing two-stage exit before its own draft decision. Let that route keep its guard, and let Resume keep its draft. All 204 focused tests passed. Repeating the isolated test on the revised staged code, including the workflow exit suite, passed all 289 checks.

The integrated check of `4a847454c` with the pending 2b changes passed all 28 tasks and seven builds (24 and six cached). CLI results were 34,727 passed and 84 skipped.

### A cancelled change, palette selection and the startup warning

Two reviewers inspected `47d02a402..918db56a4`. The cumulative check found an interrupt still armed after a consumed Enter. Both checks found the skill and absolute-path cases and work missing from the startup warning. The cumulative check also found the local refusal of a line with arguments in hosted chat.

Replay the revised cases against the previous source in isolation. Ten failed and eight controls passed.

- Pause a queue and cancel a writer change. When the prompt returns, an unmarked Enter consumes the repeat and disarms exit. The next interrupt leaves the queue and writer intact.
- In all three prompts hold Enter on a file-backed skill row. Keep the inserted invocation ready for arguments. In both chats type the arguments and check the actual editor. On Home continue into the skill review.
- Let a file selection finish under the palette. Pasting an absolute path preserves the original file and marker. Refusing `/resume extra` in hosted chat cannot replace them either.
- Start an agent with a Home read completing during selection or during startup. Count parked Home work in the loading warning, distinguish an unfinished read and invalidate any earlier workflow exit scope when the read settles. Keep the one-interrupt startup exit.

The four focused suites passed 194 tests with the next increment present. In isolation eight older skill import tests failed to copy because the disposable checkout lacked the compiled filesystem adapter. With the workspace's native assets and migrations available, the staged 2a source passed 303 tests in nine suites.

The integrated check of `ff6efc4f7` with the pending 2b changes passed all 28 tasks and seven builds (24 and six cached). CLI results were 34,734 passed and 84 skipped.

### Closing the file picker without selecting a file

The two checks of `47d02a402..fab259562` agreed on an uncovered Enter handoff. The existing picker restored the literal filter without claiming Enter when its list was empty or loading. Eight tests reproduced an unintended send or chat start. Give the picker that Enter whether it chooses a file or returns the filter. Verify the literal draft, any earlier attachment, no submission on repeat and an intentional send on a new press.

The cumulative review also caught a Home draft containing only whitespace. Select a delayed file with Tab, submit the space, type a second draft and finish the read. The old marker appeared in the new draft. Retire the selection when removing that space. Keep the pending read if Enter only opens a view on an already empty prompt.

All 155 focused tests and all 327 tests on the staged source in a separate checkout passed. In a disposable keyless project under tmux at 80×24 with colour off, choose a project skill with Enter and repeat after 120 ms. Append `staging`, open discard and keep. The draft still read `/release staging`. In the next build, type `private draft @z` with no matching file. Enter and a repeat after 150 ms left the draft and its discard decision available. No setup opened.

The integrated check of `d76bc9f71` with the pending 2b changes passed all 28 tasks and seven builds (24 and six cached). CLI results were 34,743 passed and 84 skipped.

### Activation, pending selection and row removal

Two fresh checks of `47d02a402..f77340159` found four remaining handoffs. Reproduce each with delayed asynchronous completion and a direct assertion on what was sent or retained.

- Pick a file with Tab on an empty Home. Enter before the read completed and a repeat after it started a chat. Keep the arriving attachment until an intentional press.
- Remove the focused row from another terminal while Home holds a draft. Its Enter was swallowed only once. Protect the retained editor on returning from the row. With no work, the next Enter still opens the expected view.
- During activation of a replacement writer in Home, type and queue a message. No turn will settle that group. Pause it on completing activation. Ctrl+C now reviews the group and a second interrupt keeps it.
- On standalone activation with a group from a previous model, interrupt, start holding Enter and finish activation. A repeat released the group. Renew the handoff guard at activation completion.

All four cases failed before correction. Seven focused suites passed 295 tests after correction. In a separate checkout the staged source passed all 405 tests across 13 suites.

The integrated check of `97d701841` with the pending 2b changes passed all 28 tasks and seven builds (24 and six cached). CLI results were 34,746 passed and 84 skipped.

### Enter during a sheet and a failed agent launch

The next complete review and separate safeguard check of `47d02a402..d05af9d74` found two handoffs. Mounted both chat hosts with an unsent draft. The checkpoint ignored Enter, Escape stopped the turn and a repeat sent the draft in both. The shared store now keeps the key with the sheet through dismissal, including when a different key answers it. The next edit and press still send. On Home, let a file arrive while choosing an agent. With a workflow running, interrupt the launch and fail it before answering. Returning the very same editor and attachment left the loading confirmation alive. Retire it on leaving startup. An already confirmed stop remains in progress.

All three cases failed before correction. Thirteen focused suites passed 523 tests. A separate checkout of the staged files passed 592 tests in 14 suites.

The combined check of `2e7c6203e` and the pending 2b work passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,749 passed and 84 skipped.

### Directory navigation in the file picker

The separate defensive check of `47d02a402..bda83b5d1` found no remaining deviations. The cumulative review identified another transition in scope. Enter descended into a directory and Escape restored the literal filter. The next unmarked repeat sent the draft. Confirmed the failure through the bare Home, the hosted controller and both mounted chat hosts. Leave the Enter guard with the picker across navigation, cancellation and a paste it does not own. Once back, editing and pressing Enter still submits. Five focused suites passed 186 tests. Seven suites on the isolated staged source passed 275.

A run that overlapped the failing picker tests and an updated gate legend is excluded. The fresh run on `413cd032a` with the pending 2b changes passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,754 passed and 84 skipped.

### The owner of a key before the editor returns

A separate defensive review of `47d02a402..93793ec02` found no safeguard deviations. The new cumulative reviewer traced two unmarked repeats on Home. Reproduced both and added a timing variant.

- Select a file with Tab and type `/clear` in the Home palette. Press Enter over the unavailable row and close the palette with Escape. A repeat sent the attachment whether it arrived before the key or after dismissal.
- Shrink a draft review to 79×23. The reduced frame closed the review. Enter while small and a repeat after restore sent the draft.

Observe who owns Enter before handling a key, including a choice that leaves a list open. Keep the lock across a cancellation or a paste in that overlay. The Home root also records keys it consumes without calling the controller. A new reported press or an edit followed by Enter still submits.

Eight focused suites passed 409 tests. Four suites including the reduced-frame case passed 135. Nine suites on the staged files passed 428. In a private keyless tmux PTY at 80×24, shrink a real draft review, press Enter at 79×23, restore and repeat. The draft stayed in the prompt. Typing one more character and pressing Enter opened provider setup. No provider request ran.

The first integrated pass exposed nine regressions. The controller treated a host popup as though it processed its keys itself, bypassing refusal notifications. On standalone chat the closing Enter of a preference prompt held back a normal empty submit. Keep the root's prompts separate from the controller's own key routes. Guard a native return when work can actually be sent. The final staged source passed type checking and 513 tests in 12 suites, including those nine cases. Repeated the PTY test on the new build with the same result.

The integrated check of `cea8882f0` with the pending 2b changes passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,757 passed and 84 skipped.

### Breaking the interrupt sequence before routing a key

The independent defensive sitting on `47d02a402..d0a36d626` found no deviation. The cumulative reviewer identified one medium issue on the standalone host. The existing job-control route returned before a non-interrupt key could end the two-second window. After stopping a running turn, Ctrl+Z on a host that did not suspend left a second Ctrl+C free to end the conversation and lose the draft.

Mounted the standalone root with a no-op suspend callback and a turn held open. Type the next draft, stop, suspend, then press Ctrl+C again. The armed hint initially survived suspension. Disarming at the input boundary on both hosts also covers consumed keys and paste. The hint now clears and the last interrupt asks about the draft. This uses the job-control callback in a test, without claiming a Windows run.

The staged source passed all 310 tests in 11 suites and type checking. The isolated type check needed the repository's shared media fixtures and core line-diff source in addition to the CLI files.

The combined work with step 2b passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,758 passed and 84 skipped.

### Preserve input order and the visible loss warning

The independent security sitting on `47d02a402..4527ee145` found no safeguard deviation. Reproduced the cumulative reviewer's two medium findings in seven cases before changing the code.

- On the slide from work to the landing, an earlier Left or paste ran after the Enter guard had been set. That edit released the guard. An unmarked repeat could send the draft. The same problem occurred while waiting for the arrival frame. Remember only the position of a dropped Enter among earlier edits. It has no action to replay. Coalesce adjacent markers. A later edit and fresh submission still work.
- With a draft and a file picker open during a turn, stop a checkpoint with Ctrl+C. After settlement the picker hid the draft prompt. It also hid the still-active exit warning. Keep the warning on screen while armed. Mounted Home chat and standalone chat in both display modes. The same frame now shows the picker, the draft loss and the actual destination. The second interrupt still ends the chat.

All seven reproductions passed after the change. The staged source passed type checking and 300 tests in nine suites including the positive edit control.

The integrated run with step 2b passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,766 passed and 84 skipped. In the keyless PTY, Enter on a reduced screen and a repeat after restoring the size still kept the draft. A deliberate edit and submit opened setup.

### A stop before Home sends the first message

The independent security sitting on `47d02a402..50a010fad` found no safeguard deviation. The cumulative reviewer identified a gap in the first-message path. Home already told the user they could stop. The engine was still idle, waiting for the first disclosure to reach the terminal.

Held that flush in the effect-journal fixture. Ctrl+C, Escape, a stop with later typing and a stop with a waiting message all dispatched the first message in the original four cases. Keep cancellation with the Home session until it hands off the message. Restore the editor and its attachments immediately on stop. If the user has already started another draft, keep the first on Home and say where it is. The disclosure can still settle. Stopping during disclosure or the catalog lookup keeps the first draft out of recall. At handoff to the chat command, Home records the submitted line in memory. A stop during command preparation can prevent the request and durable message without removing that submitted line from recall. Check at the initial skill catalog read too, before opening an approval.

Three suites passed 167 tests. Verified the return to Home and both branches of the delayed skill lookup. The staged code passed type checking and 328 tests across eight suites.

The integrated run with step 2b passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,771 passed and 84 skipped.

### A stop while the command prepares a turn

Followed the first message past the Home handoff. Pausing the undo journal's open operation, stopping once and releasing it produced one scripted request instead of zero, even with the Home fix. The engine had no running turn to abort yet. The same preparation serves both chat hosts.

Keep a stop signal across the wait for the turn slot, skill lookup, instructions, journal and file context. An abort retires that signal. A deliberate later send gets a fresh one. Keep the worker result route separate. The [preparation tests](../../../../apps/cli/src/commands/chat-preparation-stop.test.ts) check immediate interruption, a delayed journal and two submissions contending for one slot. In each case the stopped submission left zero receiver calls and no saved messages. The next deliberate submit produced one request. Three focused suites with delegation and nested consent passed 19 tests. No live provider ran.

The first integrated check reported an invalid TypeScript parameter order. Restored the existing default on the turn kind. The staged source then passed type checking.

The fresh integrated run with step 2b passed all 28 tasks and seven builds (24 and six cached). The CLI reported 34,774 passed and 84 skipped. Repeated the reduced-screen and held Enter check in the keyless PTY. It kept the draft and accepted the later deliberate press.

### Step 2a review outcome

The fresh cumulative D64 review and independent defensive sitting on `47d02a402..a3d23fb01` passed by inspection. Neither found an unresolved blocker, high or medium issue. They distinguished the pre-submit editor from a submitted line in process-local recall. Clarified that distinction here and in [the chat reference](../../../reference/cli/chat-session.md). Corrected the three stale comments about Escape with attachments and paste during a turn. No runtime behaviour changed after review.

## Step 2b · Answering a gate and reviewing consent

[Editable fields](visual-system.md#1d-edit-a-value-without-losing-the-form) · [Reviews and questions](reviews-and-questions.md)

**Baseline and design.** The parked input gate previously pointed to a shell command. Launch forms dropped the ordinary input on Back. Native prompts treated forward Delete as Backspace, appended at the end and cancelled on Meta. A broader grant's first chord used the words of a final approval. An agent question had no reachable Skip when the terminal intercepted Ctrl+S. These changes use the existing guard, editor, hosted resume, approval ledger and permission owners. They require no new grant, durable event, dependency or storage format.

**Run.** Open a text field for the selected gate. A measured field and a fresh guarded Enter are separate from the Enter that opened it. Keep the payload out of prompt history, notices and the next question. The raw text becomes part of the run. Check the displayed gate on both strict folds, including the one under the lease. Leave the shell flag's JSON contract alone. Re-read pending decisions after the host replies or finishes a leg. Exercise `0042`, same-ID replacement, expiry, rejection, refusal, settlement and an unreadable refresh. On a launch form check the revision before returning ordinary values. Ask for a secret again.

**Keyboard.** Use a grapheme cursor and shared field painter. Keep masked editing in the channel. Reject a malformed paste as a unit and keep its error until correction. Test moving, inserting, deleting in both directions, editing past the 32-marker window, resize and teardown. Agent questions distinguish saving, continuing, reviewing and sending. Tab can focus Skip. A broader grant first opens a review of chat access. The second step names its scope and explains that Enter confirms. Other input cancels it. The inspection popup retains the back alias in Help.

**Persistent choices.** The instruction sheet names origins, includes and the local approval log. Required detail pages precede approval. Report a full, unreadable or unwritable log without suggesting its removal. Verify that a changed approval cannot be withdrawn by an old selection. Stopping current skill use and withdrawing future consent have different actions. The Notes detail and results name scope. The local MCP card identifies the per-machine log and the scope of the declaration in the current project folder. The link for withdrawing a local program belongs with [the destination in unit 8](mcp.md) in step 5. Introducing a second detail row for that card failed the 80×24 path-bound test. Replaced a generic line with the scope and location. The two 520-character paths fit again and the over-limit check still refuses a partial decision.

**Independent checks before landing.** In a disposable copy, compile the combined source against the workspace dependencies. The first lint pass caught four issues, including two untyped nested test matchers. Type the mock calls and inspect the actual request. The combined preview passed lint, typecheck and 223 tests including the golden and completeness checks. Inspecting the actual legend rows showed that the wait suffix could move Skip. Give the affirmative its own row and keep Skip beside the effect of Escape. All 29 focused checks passed. In another test, change the SQLite fixture's question during the separate secret prompt. The second check kept the run paused, wrote no decision and left the new question for review.

With the last prompt corrections applied, the combined disposable tree passed 494 of 496 checks on the first run. The keyless model check ran into the disposable runner's five-second limit and the next test observed its generation spy. All 28 keyless tests passed together with a 30-second timeout. The workspace's 60-second timeout is unchanged.

**Integration checks.** In the first combined run the instruction sheet's first page no longer showed the code point of the invisible character. Put findings immediately after the origin. The two chat paths in both display modes passed again. Align the glyph inventory with the shared mask owner. Remove the old shell exception for an input gate. Limit the Home's withdrawal pointer to a sentence directing the person to chat. Test the new two-step grant and the end of a long field including its position.

A raw return in a chunk of text is refused. The two long-form runs in each mode and the standalone provider setup now send Enter after the value has appeared. Keep a single Alt keystroke distinct from a coalesced Escape and suffix in the mounted host. The latter cancelled with no text in Home in both colour settings. An insertion between two emoji joined them while leaving the gate cursor in the middle. Reproduced the wrong UTF-16 offset (3 instead of 5), then used the shared editor to recheck the grapheme boundary. The three suites passed 188 tests.

In a private 80×24 tmux PTY with NO_COLOR, an ordinary field started with an inverse blank. Move back over C, remove a base and combining mark with Backspace, insert a watermelon emoji, use Alt+X and submit. The result was `A🍉C`. In a second, masked field six markers disappeared on resize to 100×30. Only the new synthetic character was submitted. No actual credential was used. This exercise does not establish physical keyboard, screen reader or participant results.

A second tmux fixture mounted the Home root with its own controller and a synthetic parked run at 80×24 in separate alternate and inline sessions with NO_COLOR. Down and Enter opened the input gate. The next Enter opened the field. A bracketed paste of `0042` and an early Enter kept the four digits under the wait legend. After the legend opened, a fresh Enter handed exactly one raw string to the test resume port and Home recall stayed empty. The database and lease checks above are separate.

**Additional field check.** The Home fixture accepted `north`, then refused a two-line bracketed paste and kept the original text. In the first run Enter offered to send a value that could not be sent, and Ctrl+N was marked available while the typing interval still held it. Reproduced the mismatch with an injected clock. Show when the field needs a value or a correction and include the typing, quiet and frame intervals in the editor's wait indicator. In a second terminal run the legend marked the early rejection as waiting and opened again. A deliberate Ctrl+N rejected exactly once, with no payload or recall entry. Five focused suites passed 218 tests.

The final integrated check with step 2a passed 28 tasks and seven builds (24 and six cached), including 34,774 CLI tests with 84 skipped. The empty, valid and invalid gate fields have separate expected legends at 80×24 and 100×30. Repeated the four PTY scenarios on the integrated sources. They passed, including a refusal inside the typing interval followed by an intentional rejection. Participant and physical assistive-technology checks remain separate.

### Round 1 of step 2b

Three independent reviews covered `e8e20e0bd..d2d58f7ac`. The reviewers followed the gate into the run host, the question and grant through both renderers, and a file or skill from discovery through the approval log and active chat.

- A delayed first repeat could submit a value after the first Enter was refused. Restart the hold on a refused field decision. Require the unlocked legend to have reached the terminal. In the 80×24 PTY, a second Ctrl+N during the renewed wait also made no decision. Releasing the key, waiting for the new frame and pressing it again rejected once. The ordinary, masked, alternate and inline field checks passed again.
- An unreadable outcome, retained ownership and takeover need separate wording. Only report the status the host could establish. Re-read a paused leg, update the wait origin and retire stale input. Page long identities and keep the absolute deadline visible. Exercise the expiry crossing without repainting the parent.
- Use the same Escape classification in native fields and Home gates. A single grapheme spanning over 100 cells exceeded the row even with the cursor at the beginning. Reject the whole ordinary edit when one character cannot fit. In a form, retain an unsubmitted ordinary edit, including a cleared field or a pending correction, on Back. Keep the password path separate.
- A held answer key on a terminal without event types could answer a second question after its frame settled. Give the person release instructions when a repeat is refused. Test a held key through another request. Show what Skip does in place of the prior send hint. Start the wider grant's dwell only when its own scope has been measured and flushed.
- Separate loaded instructions from pending ones. Require details for omitted reasons or targets. Distinguish renewal from content changes. Check the reviewed approval IDs in both withdrawal routes. Tell the person about a completed withdrawal even if the live refresh fails. Distinguish an unconfirmed approval from a full log after project initialization.
- The first integrated run passed 34,812 CLI tests and failed three. Recheck the chat destination of Home's recovery copy against both chat command sets. Render retry keys with the shared notation. On a settled answer, leave the existing shared hold and the new frame's dwell intact for an unchanged parallel gate. The drive test now also asserts the exact remaining gate after a stale read. The six affected suites passed 289 tests.

On the corrected tree, lint, typecheck and tests passed all 28 tasks (24 cached). The CLI ran 34,815 tests successfully with 84 skipped. All seven builds passed (six cached). The isolation check, changed TypeScript formatting and relative link checks passed.

### Second independent review

Three fresh reviewers inspected `e8e20e0bd..ce58d8279` for parked decisions, questions and grants, and persistent consent. The corrections and their controls were as follows.

- A previously settled decision could lose its verified outcome when the paused record disappeared. Keep the host's result. A held Ctrl+N could also move from Reject to Abort on a new budget gate. Track refused keys through an undersized terminal, expiry, repaint and automatic handoff. Preserve immediate Abort on an initial budget gate. Show the wait for Reject before opening an input field.
- Ink can deliver a repeated CSI-u key as a press. Reproduce both an untagged Enter and an explicit press after saving a multi-select answer. Keep the repeat guard across the next frame and require a fresh action. Recheck the instructions after a refused grant, a reopened review and a modified Enter. Accept only an unmodified Enter for the broader grant.
- Show the option number where punctuation made different selections look alike. Preserve an unusually wide grapheme in Review using its code points when necessary. With nothing selected, explain the minimum instead of suggesting Enter selects the first option. Check the actual key actions and regenerate the legend.
- An approved instruction loaded earlier cannot establish whether the log can be read now. Query that separately when opening the report. Distinguish a full log, an unreadable log and an unconfirmed write. Keep change information and destinations when an approval is also too old. Include the working directory in the explanation of when a local program can run again.
- The gate, question and consent reviewers ran 411, 180 and 439 focused tests respectively. A further five suites passed 585 tests, including both mounted chat hosts. The legend check passed all seven tests. The 80×24 monochrome tmux exercises passed for ordinary and masked fields, alternate and inline gates, and a fresh rejection after a refused one.

Lint, typecheck and tests passed all 28 tasks (24 cached), with 34,837 CLI tests passed and 84 skipped. All seven builds passed (six cached). The test isolation, changed TypeScript formatting and relative link checks passed.

### Cumulative review after the two rounds

A fresh reviewer inspected the complete change from `e8e20e0bd` through `7684a197b`. The separate D64 sitting passed by inspection. The general review found two issues.

- In one chat load a change from A to B. In another approve B or a different C. The first report still showed the comparison with A in both cases. Both new tests failed. Share the current comparison between the report and the manual approval. Reuse the loaded comparison only for the same approval ID. Preserve the load decision separately. The context and loader suites passed 38 tests.
- A Ctrl+N that started while the native wait owned the keyboard was invisible to the card. Its first repeat after a budget handoff aborted the run. Both untagged and CSI-u sequences produced two calls instead of one. Share only the denial key state from the native wait. Preserve immediate Abort on a fresh press. Five suites passed 177 tests.

The corrected tree passed 28 of 28 lint, typecheck and test tasks (24 cached) with 34,841 CLI tests passed and 84 skipped. All seven builds passed (six cached). Changed TypeScript formatting and relative link checks passed.

### Recheck of the report and question controls

Two new reviewers inspected the cumulative change through `fd8e73f1d`, one in a separate defensive sitting. Both called out the reverse order of consent changes. A withdrawal in one chat could obscure later approval elsewhere. Three new cases reproduced the stale report. Keep the local withdrawal visible, state whether approval has been given again and avoid inferring a decision from an unreadable log. Keep a skill's load decision separate.

The general review also found that reducing the terminal to 60×20 while focused on Skip or writing an answer advertised stopping the turn when Escape would go back. Four new cases failed across the two hosts. Use the same state-dependent exit wording in the narrow view. The focused run passed all 12 tests. All 28 tasks passed (24 cached) with 34,848 CLI tests passed and 84 skipped. All seven builds passed (six cached). Changed TypeScript formatting and relative link checks passed.

### Mixed approvals and the local program counter

The fresh cumulative review through `a8f65ec3a` found two medium issues and a documentation inconsistency.

- Approve a file, make a small prose change and add a pending local file. The sheet counted the automatic acceptance as personal approval. A second case changed an included file. Both failed. Track automatic acceptance separately on both paths, with the original headless and interactive decisions unchanged. Align the manual with the current withdrawal and `/init` outcomes.
- At 80×24, a second pending local program caused the two 520-character paths to exceed the measured card. The host correctly withheld the card. Put the program position beside its server and test the complete rendering with one and two programs. Keep refusal on an oversized card.

All 104 focused tests passed. The complete run passed 28 of 28 tasks (24 cached) with 34,851 CLI tests passed and 84 skipped. All seven builds passed (six cached). Changed TypeScript formatting and relative link checks passed.

### Included guidance and accessible skill decisions

A fourth cumulative review through `3215627dd` found two medium issues. Its independent defensive sitting found no additional issue.

- A change accepted automatically in an included file was counted correctly at the decision sheet but appeared personally approved in `/context`. Two cases reproduced the missing drift and approval action. Retain the original verdict for the exact source version through projection and unrelated withdrawal. Verify that personal approval and a later exact match still work.
- At 80×24, `/skills` could lose the key to stop using a skill in this chat. A detail page with 24 companion files also lost the withdrawal key. Both cases failed before the change. Keep the applicable actions ahead of secondary hints. Explain their separate effects above the file list, with key names only in the shared legend.

The 257-round durable replay exceeded its 15-second test limit twice during the combined run. It passed in 7.13 seconds in isolation. The first run also caught duplicated key names in the new explanatory copy. The corrected copy, short and long pages and replay passed the focused check. The next complete run limited Vitest to ten workers per package and retained the original timeout. Replay took 9.08 seconds.

All 20 lint, typecheck and prerequisite tasks passed from cache, then all 14 test and prerequisite tasks ran successfully without cache. The CLI passed 34,854 tests with 84 skipped. All seven builds passed (six cached). Changed TypeScript formatting and relative link checks passed.

### On-demand and active guidance

The separate defensive sitting through `b426736d3` passed. The cumulative reviewer identified the on-demand equivalent of the included-file finding and two stale accessibility labels. An eligible change to guidance included in a skill appeared only as “on request” or “active”. The skill manifest itself had the same gap. Both new cases failed before the correction.

Keep the automatic decision by consent key, target and content digest, without retaining the discovered include body. On request and after activation, show the original decision, compare the checked version with the latest approval and offer review of an exact match. Recheck the file and target after confirmation. Keep an active nested instruction and its includes on the same path. Copy only report metadata. Correct the accessibility reference for approval after withdrawal and the Notes label.

All 28 context tests passed, including unrelated withdrawal, activation, the review popup, changed bytes before and during review, the resulting saved approval and exclusion of the diff from the clipboard. The complete run returned to the ordinary worker count. The 257-round test took 9.40 seconds.

All 28 tasks passed (24 cached), including 34,858 CLI tests passed and 84 skipped. All seven builds passed (six cached). Changed TypeScript formatting and relative links passed.

### Automatic guidance at the terminal floor

The independent defensive sitting through `c83150386` passed. Both reviewers identified the incorrect Skill label on personal approval of a nested instruction. The cumulative review also found that the active controls were available to the keyboard while the 80×24 legend hid withdrawal and sometimes approval. All four fixture journeys reproduced the missing actions on the list.

Select the approval text from the instruction layer. Keep Enter, Approve and Withdraw ahead of secondary list hints and give the detail page room for both decisions, scrolling and Escape. The tests now check the fitted 80×24 rows on the list and the short and paged detail screens, and open the approval from nested instructions and their includes. All 28 context tests passed. The first combined run identified four changed legend recordings. Review both colour variants of the list and detail before accepting the new recordings.

After updating only those four recordings, all 28 tasks passed (24 cached), including 34,858 CLI tests passed and 84 skipped. All seven builds passed (six cached). The 257-round replay took 9.35 seconds. Changed TypeScript formatting and relative links passed.

### Ordinary fields and terminal width

The separate defensive review through `db79c74fc` passed. The cumulative reviewer identified a terminal-width discrepancy in the new ordinary editor and in the parked answer. Repeated U+261D drew 82 cells with a leading or middle caret and 83 with a trailing caret at 80 columns in the independent [reference terminal model](../../../../apps/cli/src/render/tui/terminal-wrap.test-support.ts). Forty Latin letters each followed by U+302E took 122 cells in a narrower field. The original tests measured the same width the application had used.

Measure the display form of each ordinary grapheme while retaining its original source offset. Add a presentation selector to a narrow emoji base and show code points where a display rewrite would lose input. Keep a safely measured emoji with a skin tone intact. Use the same projection to locate the caret in a gate, preserve the submitted value and keep password handling separate. Correct the Home comment about paste ownership.

The first pass also escaped a safely measured emoji in a generated answer. The corrected five-suite run passed 504 checks. Additional cases check the projected offset and a width-sensitive answer on the question's Review tab. These checks cover a simulated width disagreement. Font and assistive technology qualification remain separate.

All 28 tasks passed (24 cached), including 34,870 CLI tests passed and 84 skipped. All seven builds passed (six cached). The 257-round replay took 8.17 seconds. Changed TypeScript formatting and relative links passed.

### Framed caret and approval state across chats

The next cumulative review of `e8e20e0bd..d83b00ac9` found that a joiner at the end of one grapheme could widen the next projected emoji. Its separate defensive sitting found no blocking issue and raised two discrepancies in the consent text. Before the fixes, a field width check, three framed-caret cases and a current-approval assertion failed. At 80×24 the final popup had clipped out the caret on twenty repetitions of a letter, a joiner and U+261D.

Show a dangling joiner explicitly before a non-letter so it cannot combine with a following pictograph or keycap. Preserve ordinary shaping and the original answer. Exercise both width measures and the selected span after framing. The consent sheet says “Skip for now” and points to reload. The managed report and copy independently disclose an exact saved approval after withdrawal in this chat, only if the current file and target still match. This changes no grant and activates nothing in the original chat.

The four focused suites passed 192 checks, followed by seven legend checks.
The first full suite caught the new hint in the consent sheet. Its producer now records the rendered line at 80 and 100 columns. The completeness check passed all 35 tests and the updated recording passed all seven legend checks.

All 28 tasks passed (24 cached), including 34,877 passing CLI tests and 84 skipped. All seven builds passed (six cached). The 257-round replay took 7.85 seconds. Formatting and relative links passed.

### Correcting a rejected paste

The independent cumulative round over `e8e20e0bd..2e74d7b42` found two field corrections. The separate defensive sitting passed by inspection. Nine new checks failed before the fix. Backspace at the start and Delete at the end of a nonempty ordinary or masked field could release a refusal without changing the retained text. The same mistake survived a return to an ordinary draft. The gate editor could delegate modified deletion to the composer's backward code-point deletion. Its word deletion could also detach a selector from a preceding symbol.

Require an actual correction when there is retained input. Keep the explicit recovery of an empty field. Ignore unsupported modified deletion and align word motion and word deletion to graphemes before changing the gate answer. Correct the [consent illustration](../../../reference/cli/surface-language.md) as well. The focused run passed 417 tests.

All 28 tasks passed (24 cached), including 34,886 passing CLI tests and 84 skipped. The 257-round replay took 7.98 seconds. All seven builds passed (six cached). Changed TypeScript formatting and relative links passed.

### Blank-looking answers and skipped global includes

The cumulative review over `e8e20e0bd..11c47367f` identified two more cases. The separate defensive sitting passed by inspection. Three blank-display checks and one reload check failed before correction. When deciding whether a value is visible, treat the same blank glyphs as spaces in both the queue and the input gate. A value with visible text still submits its original string. On explicit interactive reload, revisit included files found under the global parent as well as the project. Ordinary reopening still honours the skip. Eligibility, withdrawal and consent checks stay in place.

The focused run passed 198 checks. Lint identified a misleading character class that combined the three blank glyphs. Matching them as alternatives passed the focused lint run.

In an 80×24 tmux session with the Home controller, a synthetic pending input and an in-memory receiver, paste U+2800 alone and press Enter after 2.6 seconds. The action still read “Type a value” and the card asked for nonempty text. Append `0042`, wait another 2.6 seconds and press Enter. The receiver got exactly the original blank followed by those four digits, once, without a Home history entry.

All 28 tasks passed (24 cached), including 34,892 passing CLI tests and 84 skipped. The 257-round replay took 8.71 seconds. All seven builds passed (six cached). Changed TypeScript formatting and relative links passed.

### A visible answer in the reference terminal

The cumulative inspection through `25cfe1b74` found one medium and one low issue. The separate defensive sitting passed by inspection. Four parked-gate checks failed with isolated Hangul vowels and tails. The 80×24 tmux fixture offered to submit U+1161 alone and called the receiver. Exclude the ranges that the measured reference draws in zero cells without a leading consonant when checking for visible content. Leave the original string intact. The corrected terminal trial held that same pending answer, then submitted U+1161 followed by `0042` exactly once after the visible edit. The 208 focused checks included a leading consonant, vowel and tail together and a composed syllable.

The second control paired U+261D with the literal characters `<U+261D>`. Two tests reproduced the ambiguity. A literal opener gets its own code point token, with the caret still on the original cell. Review now also offers full answers for rewritten free text. Use the same projection for the overview and detail in a single paint. The test for the exact string accounts for both angle brackets because the second bracket is also a host mark. All 247 gate, field and question checks passed, including the two original values at submission. The integrated run was restarted to include both changes.

All 28 tasks passed (24 cached), including 34,902 passing CLI tests and 84 skipped. The 257-round replay took 8.35 seconds. All seven builds passed (six cached). Changed TypeScript formatting and relative links passed.

### Step 2b cumulative assessment and field recovery

The new full review of `e8e20e0bd..6d6d8de87` passed with one low finding and no blocker, high or medium finding. The separate defensive sitting passed by inspection. Both included the complete changes to gate replay, consent, approval, ordinary drafts and masked fields. This closes the two requested rounds and the D64 inspections. The later MCP management destination still belongs to unit 8. Participant, physical keyboard and assistive technology qualification remains separate.

The low finding was confirmed at both ends of a retained value. Backspace has no effect at the start and Delete has no effect at the end. Name both remedies in one fixed hint, including a restored draft and an oversized cluster. Keep a failed deletion from clearing the refusal and never vary the password hint by caret position. Thirteen assertions failed on the old hint. The 308 focused checks passed after the change and seven legend checks passed with the revised text and frames.

All 28 tasks passed (24 cached), including 34,902 passing CLI tests and 84 skipped. The 257-round replay took 8.03 seconds. All seven builds passed (six cached). Changed TypeScript formatting and relative links passed.


## Step 3 · Terminal, transcript and budgets

See [display and input](visual-system.md), [conversation](transcript.md), [usage and limits](usage-and-budgets.md) and [settings](../../../reference/cli/settings.md). These observations use local disposable projects, scripted providers and the same development machine as the initial controls. The scoped trials preceded the combined checks.

Read terminal capabilities before mounting a screen. Keep the renderer and input choices for the invocation. Allow a confirmed palette and motion preference to repaint the current surface. Use plain markers independently of foreground colour. Keep the screen's width, page count, copy and acknowledgement on the same geometry. Full inspection stops at 132 columns. The 128-character tool identity fixture at 150 columns reads the final character from a continuation row before the outcome in both chat hosts.

Keep a draft and its cursor through a token hold. Reading the current policy and the saved counter is independent of the price check. Compare the active worker and money policies with the next settings separately. New session, Home, resume and model switch controls caught stale driver settings. Six additional tests failed when the original stale configuration was deliberately restored. An extra check caught the missing active worker limit in the Home report. The footer gives the cap its own label because the observed meter and the saved input plus output have different scopes.

### Display selection baseline

Before changing the renderer, start the built CLI at `c4306514b` with Node 22.23.1 on macOS arm64. Each case has a separate disposable empty project, operator directory and 80×24 PTY, an explicit environment, no key or provider and no active terminal queries from the fixture. Capture startup, leave setup if offered and count bytes before exit. The colour measure counts SGR foreground selections, excluding resets. These are observed samples, not limits on future screens.

| Terminal | Inputs | Entered alternate screen | Foreground selections | ESC bytes |
|---|---|---|---|---|
| Each of dumb, unknown, unset | `NO_COLOR=1 --color` | yes | 7 | 130 |
| xterm-256color | default or `NO_COLOR=1 --color` | yes | 7 | 130 |
| xterm-256color | `FORCE_COLOR=1 --no-color` | yes | 0 | 74 |
| xterm-256color | `NO_COLOR=1 FORCE_COLOR=1` or `FORCE_COLOR=false` | yes | 0 | 74 |
| xterm-256color | `NO_COLOR=1 --no-alt-screen --color` | no | 5 | 109 |
| xterm-256color | `CI=true` | no | 0 | 0 |

All ten starts emitted zero bells. The first three are failures of terminal admission. The capable-terminal cases are controls for colour selection, inline operation and ordinary help on CI. The missing-description result is for an unverified Unix terminal. It says nothing about a verified Windows console.

### Home cadence and legacy input before changes

A disposable copy of [the Home resume journey](../../../../apps/cli/src/home/resume-real-channel.test.ts) sent a scripted message, returned to Home and made three page changes with the native renderer limit of 13 fps. Sample the actual writes to the [Ink test terminal](../../../../apps/cli/src/render/tui/surface-matrix/terminal.ts) and read the row containing Sessions after each. The production React profile delivered all four positions on all three changes at each size. No reason to halve the number of steps on this host.

| Columns × rows | First trip down, ms after key | Sessions row, one-based | Back at rest | Second trip down at rest |
|---|---|---|---|---|
| 120×40 | 19, 49, 89, 129 | 33, 23, 13, 4 | 126 ms | 128 ms |
| 80×24 | 7, 46, 86, 126 | 20, 14, 8, 3 | 124 ms | 125 ms |

In a second disposable mount send ESC, [, M, space, #, ! as one report. Ink emitted two inputs, the first indistinguishable from ordinary bracket text and the second containing the coordinates. Appending a word delivered it together with the coordinates. Appending Escape generated an independent key. A bracketed paste containing the same bytes arrived whole on the paste channel. Filtering just the first input in a component cannot preserve ordinary typing.

In a disposable source copy, repeat the Ink input recording after filtering the legacy report before Ink divides it. A complete report and one delivered in four parts emitted no key. Ordinary bracket text, a paste containing a report, a word after a report, a genuine Escape and a Return stayed separate. The first prototype's 20 ms delay combined Escape and the next Return into a Meta key. Keep the independent Escape check.

The admission trial covers Home, bare permissions, chat and both resume routes. Reject cursorless terminals before preparing the renderer. Machine output must keep its own grammar. A run of both the trial and the existing invocation tests timed out on the first cold JSON diagnostic after five seconds. With the workspace's 60-second allowance all 39 passed. A fixture with positive console evidence exercised an absent TERM. A real Windows console remains unverified.

An isolated trial across both chat roots, resume, models and mouse handling passed 165 checks in eight suites. The legacy filter ran in the matrix and in the owned production input. A separate group of 46 checks covered all foreground contrast pairs and the existing emphasis and Text import guards. The mounted painter with the explicit full-depth test fixture produced foreground 38;2;153;216;228 on the dark profile, 38;2;33;101;121 on light, 36 on Terminal, and no foreground with colour off. The body and background were unchanged in all four. The configuration and operator Settings checks passed 92 cases in the isolated tree with the two proposed preferences. This is a rendering and schema trial, not an end-to-end profile switch.

With a turn running and no new model events, the original chat store notified its subscribers 125 times across 125 frames, equivalent to ten seconds at 80 ms. The isolated change emitted no notifications in that interval, one for the next token and one when an available confirmation expired. The two suites passed 251 tests. These are store notifications. A separate ten-second output capture must check terminal writes.

### Isolated terminal capability trial

A temporary CLI bundle with the candidate display resolver used the same source dependencies and the existing native adapter and migrations. Before the glyph changes, run in a fresh keyless 80×24 PTY with the same initial conditions. No package publication or persistent preference was involved.

With `NO_COLOR=1 --color`, each of dumb, unknown and an absent TERM used 64 bytes, no escape sequence, no bell and no Home screen. Each offered `--help`. All seven capable-terminal and CI combinations retained their earlier alternate-screen, foreground and ESC counts. On xterm-256color with explicit colour, `LC_ALL=C`, `C.UTF-8` and `zh_CN.UTF-8` all still drew the same eight non-ASCII characters. Even `LC_ALL=C --no-color` drew the middle dot and both vertical arrows. This is a negative control for the host form. Locale recognition alone did not change projection.

### Host shapes under a limited locale

With the same PTY setup, inspect the initial Home and provider setup frames at `LC_ALL=C`. Before the change, eight distinct non-ASCII symbols remained with colour enabled, and the arrows and separator remained without colour. In the prototype both became zero while the number of foreground selections stayed seven and zero respectively. These measurements cover the two initial frames only.

Putting the implicit glyph lookup in the general key formatter affected module-level callers. The scope check identified 67 such call sites. Pass the form explicitly to the legend builder and measure it before dropping low-priority entries. On the 80-column Home replace the longer commands label with menu beside a named urgent row, leaving room for its shortened name, urgency and count. At 100 columns the wider Down label costs an optional run count. At 120 it fits. Check both widths and check the no-colour output separately from the warning ink. The prototype passed type checking and 535 tests in 17 suites, including the glyph-scope guard.

**Preview trial.** The radio choice supplies a local two-row sample. Its palette is scoped to the example. Leave the instruction to use Terminal outside the sample, in ordinary foreground. With the first layout the preview failed to fit a small inline reservation. Put the fallback instruction in the summary. Test overlay and inline at 80×24 with eight rows of other content. Change the selection without writing. Escape, reopen, select, confirm, then change motion independently. Inspect the stored file and the mounted profile on simulated truecolour, limited and monochrome terminals. Six suites passed 134 tests.

In two simultaneous monochrome inline ChatApp mounts at 80×24 with 40 previous turns, run a ten-second interval with the driver ticking every 80 ms and no new model data. One chat waited for output and the other had an open approval. Each produced **zero bytes and zero frames** during the interval. Inject one token and flush the first store with animation disabled. The fixture observed the new token by 19.82 ms in one sample. These are Ink writes to an instrumented terminal stream. This experiment does not determine physical screen latency.

### Call occurrence and folding control

Feed the chat reducer six synthetic live calls in one turn. In order, two succeed, the third is denied, the fourth fails and the last two succeed. With distinct IDs the old fold produced one group of six instead of two groups and two visible exceptions. Repeating the exact same live ID six times left only one completion in the transcript in a separate direct reducer test.

The second trace is a robustness case. In a normal chat [the session](../../../../packages/core/src/engine/agent-session.ts) assigns a turn key and a slot. [The turn](../../../../packages/core/src/engine/agent-turn.ts) passes that identity as the effect attempt. [The registry](../../../../packages/core/src/tools/registry.ts) reports that identity, or issues its own local counter when the caller supplies none. A repeated provider ID alone does not establish a repeated live ID. Stored [session content](../../../../packages/shared/src/session-content.ts) also uses the turn and slot. Keep the persistence and dispatch contracts unchanged.

With the revised fold in a disposable copy, seven suites passed 268 tests. These cover contiguous successes, duplicate IDs, separate turns, mixed outcomes, missing previews, changed rows of the same appearance, and an append below a selection. Both mounted hosts opened the list at 80×24 in alternate and inline modes. Expand a group, move to its second call, open its summary and use Escape to return to the same member and then to chat. The alternate transcript kept its expansion. Inline retained the individual rows. A separate six-suite run passed 294 checks including model and document controls. These are fixture results.

**Development measurement.** Thirty paired samples, alternating order after eight warm-ups, for 10,000 synthetic calls in 100 turns with 64 recent displays at 80 columns. This isolates folding and wrapping on a fresh transcript array over the same calls. It excludes Ink and terminal output. The mixed case has two failures per turn. The old renderer hid the failures and all 100 turns under one header. The candidate paints separate groups and individual exceptions. Share a host label within a layout for equal-size routine groups. Bind actions to the proper calls on every reuse. Reuse immutable exception rows only without live evidence.

| Trace | Before median / p95 / max (ms) | Candidate median / p95 / max (ms) | Count or identity failures |
|---|---|---|---|
| Mixed, first pass over the array | 0.222 / 0.266 / 0.282 | 1.703 / 2.709 / 2.815 | 0 |
| All successful, first pass over the array | 0.181 / 0.253 / 0.649 | 1.081 / 1.662 / 1.716 | 0 |
| Mixed, same array | 0.00033 / 0.00083 / 0.00087 | 0.00050 / 0.00138 / 0.00175 | 0 |
| All successful, same array | 0.00046 / 0.00175 / 0.00225 | 0.00071 / 0.00125 / 0.00133 | 0 |

The mixed p95 before the optimization was 8.969 ms. The additional 2.443 ms on the optimized mixed path still exceeds the relative investigation threshold. It buys per-call exception checks and separate rows across turns. These short CPU measurements do not replace end-to-end interaction trials. Eight suites passed 275 tests after the change.

A repeat with the combined 2a and 2b sources as control and the same 10,000-call input after warm-up gave the following times in milliseconds. No call was lost or duplicated. Every cache hit reused both the folded array and the wrapped rows.

| Case | Original median / p95 / max | Candidate median / p95 / max | Failures in 30 pairs |
|---|---|---|---|
| Mixed, new array | 0.112 / 0.142 / 0.498 | 0.831 / 1.299 / 1.335 | 0 |
| Successful, new array | 0.098 / 0.110 / 0.114 | 0.593 / 0.925 / 0.952 | 0 |
| Mixed, cached | 0.00017 / 0.00046 / 0.00046 | 0.00021 / 0.00054 / 0.00083 | 0 |
| Successful, cached | 0.00013 / 0.00033 / 0.00033 | 0.00017 / 0.00033 / 0.00067 | 0 |

### Usage reconciliation before UI changes

A disposable copy of the [chat persistence tests](../../../../apps/cli/src/chat/persister.test.ts) with the unit 6 changes used the existing scripted resolver and a fresh database per case. Read the stored model rows and session counter through a new store over the same database. Each attempt belongs to the root. There is no worker in these four experiments. The amounts are local estimates in microcents for the scripted model, not provider invoices. No live or account request ran.

| Input | Known model usage | Saved chat limit counter | Durable cost | Transcript |
|---|---|---|---|---|
| One completed turn, 100 net input, 20 cache read, five written, 40 output including 10 reasoning | 165 | 140 | 3,083 | Two messages |
| One tool round 10/5, then provider authentication error | At least 15, one unknown call | 15 | 350 known | Four rows including the interruption |
| Repeated tool requests under a two-round limit | Three 10/5 attempts, 45 observed | 45 | 1,050 | Six rows, retained turn-limit interruption |
| End the session on the first cost event during a tool round | One 10/5 attempt, 15 observed | 0 | 350 | No messages or turn-completed event |

The live completed events in the first three cases reported 100/40, 10/5 and 30/15. The fourth case had real recorded usage and no completed turn. The terminal and resume summaries must retain both facts. Reading the event alone misses the cancellation. Summing every receipt into the saved counter changes the chat limit.

**Snapshot trial.** Include the saved chat counter in the existing read transaction. The initial version changed four exact accounting results. Restrict the additional field to explicitly requested snapshots. Keep existing results unchanged for other callers. Of three receipts totalling nine tokens, save one turn with three. The requested view still shows three saved and nine observed. Verify that a missing, one-shot or deleted owner has no usable saved counter while recorded costs remain available. The accounting, ordering and coverage suites passed 31 tests. Type checking passed with the shared media test vectors present.

**Worker control.** Queue a second delivery behind a synthetic worker with a 50-token cap. The first turn reports 12 input and five output. A final zero-unit receipt leaves a pending attempt, omits coverage or reports complete coverage with unknown price. In the first two cases the original host sent the second message anyway. The revised turn-boundary check prevented those sends and allowed the unpriced control. The worker suite passed 43 tests on the disposable copy. Keep this separate from the worker lifecycle and follow-up recovery checks.

**Report trial.** A zero call count with positive token units initially passed the capped check. Reject inconsistent counts and keep price outside the token test. The plain report and popup share one projection. The old tests pinned dollar placeholders and percentage shares. Rechecked the 16 fixtures, including exact amounts below four decimal places, mixed rates, release, reservations and missing attribution. A control for a forged separator in a model name first matched the separator in the new host text. Check the whole identifier between its two markers. Six suites passed 175 tests in the temporary copy.

**Reopening worker control.** An extra check after settlement exercised 17 recorded tokens under a limit of 17 and a pending receipt with a limit of 18. The old path accepted both follow-ups and retired the previous delivery before checking the budget. The proposed guard checks before reopening and still checks at dispatch. Verification in the disposable copy kept the completed answer available, sent nothing on a late settlement and permitted a deliberate retry once coverage became complete. All 45 worker tests passed. The live policy read and usage report suites passed 176 checks, including an unreadable policy followed by two different limits.

**Turn boundary and report.** In a fresh local fixture, a pending receipt and an invalid project token limit each allowed a scripted request. With the proposed check, they and a missing saved counter sent none. Change policy, check again with /cost and verify that only a deliberate send invokes the model. Lower the cap to 15 with 10 input and five output already saved. A priced and an unpriced reading both held the next user request. Seven suites passed 185 checks, including the stop and retry cases. These checks cover the admission and report owners. They do not measure retention at the composer.

### Announcements and feedback

Exercise a mounted inline approval, including two resizes and a quiet interval. Emit one plain line through Ink's output channel per sheet request and question step. A repeated request with the same data has a fresh display lifetime. Visiting an earlier question does not announce it again. No request content enters the announcement. The first test used Escape, which stops the turn. Completing the question with the skip chord tests the second request in that turn. The focused sheet and help slice passed 56 tests. No physical screen-reader result is inferred from captured terminal writes.

The notification channel now distinguishes a successful clipboard request from a warning. Inline notices have no expiry timer. Route input against the displayed frame before advancing the specific notice that was present. A new notice survives that key. Ignore reported repeats and releases, recognise legacy repeat chains conservatively and keep only a category of key. A deliberate second press in the same legacy category within two seconds can leave the notice visible. The channel, popup, host and keyboard slice passed 248 tests.

An integrated check caught a missing left margin on announcements and a stale Unicode cut marker in the plain reasoning test. A second run passed all 288 checks. The setup test also caught the order of the saved-config notice and the need to acknowledge inline feedback on a paste. All 28 keyless tests passed after the correction. The mounted tests exercise feedback after silence, a bracketed paste and a fresh key in both chat hosts. The Doctor row reads the effective display when opened. No extra probe runs.

A full tool inspection in inline mode initially appeared one row too tall in 17 cells. The matrix now requires a separate, exact single write for the prior announcement and the same line immediately after the measured static rows. A repeated announcement, a wrapped line or a matching string in a repaint cannot satisfy this check. The follow-up passed 1,408 tests. The colour guard checks the shared interface roles and rejects direct named, hexadecimal and SGR colours outside the three tables. The focused colour and projection run passed 249 tests. The initial status wording refactor broke the import-free glyph table. Reading the words from that table restored the invariant and passed all 369 focused tests.

### Integrated display, shell and accounting checks

The first combined run had 70 failing CLI checks in seven files and two errors in the interrupt fixture. The next full run passed 28 tasks and seven builds, including 35,775 passing CLI checks and 84 skips. The corrections kept the following distinctions.

- The interactive interruption fixture now supplies a terminal with input, output and cursor support. Previously the script branch looked for the synthetic workflow or opened a decision instead of waiting on the renderer import. All three interruptions once again arrive before history opens. The tests still require one unsubscribe, the specific diagnostic and empty stdout.
- A Home fixture called the controller directly and waited for an earlier notice to expire in inline mode. Send a real navigation key through Ink after observing the prior notice. Six focused restart and interruption checks passed. The alternative renderer still expires the notification on its own timer.
- Preserve the host's byte counts beside difficult paths. Verify the plain separator independently from the author's filename, including a filename with the same separator. Distinguish the one inert line in inline scrollback from a live answer sheet. Three suites passed 136 checks.
- The Web fixtures assumed that keyed calls folded into one row. Verify each observed, omitted, missing, denied and excerpt outcome in order in the current projection. Still exercise the aggregate labels with explicit group fixtures. The focused Web and tool-group suites passed 45 checks.
- Sixteen original run and resume controls caught one extra usage line on plain stdout. Restore the exact stream under [ADR-0122](../../../decisions/0122-the-home-is-the-interactive-product.md) and [ADR-0139](../../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md). The same failed run shows 165 tokens, one call without a price and no dollar amount in the interactive summary. The 60 original characterization cases remain unchanged. Unit 9 owns shell outcome and continuation copy within these contracts.
- Check status and logs under redirection and on an interactive terminal. The first trial added detail to both streams. The two compatibility checks caught this. The corrected suites passed 104 checks. The human rows show pending and partial usage with the actual units. The redirected rows preserve the earlier event text.
- A provisional session listing took five additional reads per session and appended a usage field to redirected text. Read usage alongside the identity page in one snapshot on interactive terminals. The 596-session control needs seven SQL reads. The separate 600-session listing and JSON controls cover page boundaries. Legacy rows, cache reads and writes, unknown rates and unsafe totals have separate expectations. The initial scoped run passed 96 tests.
- Repeat 35 accounting suites before and after the changes. All 1,003 tests passed in each run, including 109 shared, 492 adapter and request, 316 engine and 86 database checks. These include gross provider input, cache attribution, late observations, fallback admission, cancellation and durable reconciliation. The tests overlap the workspace runs.

With the built bundle, Node 22 and disposable 80×24 PTYs, dumb, unknown and absent TERM each printed the 64-byte help advisory under `--color`, without a bell or escape. A capable terminal reached Home. Default and forced colour each emitted seven foreground selections. Explicit colour and the inline flag gave five selections, no alternate buffer. Disabling colour through the flag, NO_COLOR with forced colour or FORCE_COLOR=false produced zero foreground selections. The CI control emitted no escapes. The C locale emitted no non-ASCII host symbols in either colour mode. This verifies startup writes, not the font or a user's interpretation.

The [Markdown contract](../../../reference/cli/markdown-rendering.md) and [dated clarification](../../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md) now agree on the unclassified fence foreground under ADR-0220. The scanner, limits, copy source and colour-off parsing stay the same. The two literal link examples in the Markdown grammar table are syntax samples. The relative-link check excludes those samples.

### Control inventory

The [permanent usage cohort](../../../../tools/usage-coverage-controls/README.md) includes the complete test files. Vitest collected 554 CLI cases before this step. The new cases cover repeated IDs and distinct IDs twice in total, the budget hold and the disclosure on applying a connection, the command printed after leaving the alternate screen and the paged accounting view. Together with the unchanged package cases this moves the required inventory from 631 to 637. Keep all 71 native children. Match the same live export, startup, gate and run files in the [other control inventory](../../../../tools/secrets-controls/README.md). No witness was removed. The first list command gave Vitest a positional filter immediately after its optional JSON flag. Vitest took that filter as its output path. I checked that the result was the test inventory, restored the previously clean test file from the same commit and checked the tree. All subsequent collection used explicit private output paths.

Six workload checks passed, including actual installed collection. Test isolation collected 1,905 files across seven workspaces and passed the artifact and concurrency checks. The application of the final database and CLI changes left the terminal startup byte measurements unchanged.

The two changed price controls each passed all 43 tests with the fixed and restored source. Removing price qualifications caused twelve semantic failures. Forcing a numeric zero without complete evidence caused two. The historical control name remains stable. These focused mutations do not certify the complete cohort.

After preserving the redirected status contract, three media tests passed redirected handles to the new interactive check. The actual reader still calculated the three correct outcomes. Run the human assertion with both TTY flags and cursor support. Retain the separate JSON check and redirected status controls. All 49 focused tests passed. Tool lint and formatting passed.

The combined run passed all 28 lint, type and test tasks (24 cached). The CLI ran 35,776 tests successfully with 84 skipped. The 257-round replay took 7.813 seconds. All seven builds passed (six cached). The relative link and new anchor checks passed. Review this group from `4feefe458` including the settings schema and foreground clarification.

### Step 3 · First review

Three independent reviewers inspected `4feefe458..3f0392082`. All three requested changes. The following checks cover five high and six medium findings. Focused results overlap the workspace run.

| Finding | Correction and check |
|---|---|
| The terminal and painter chose different depths | In real 80×24 PTYs with a saved light profile, `COLORTERM=24bit` selected index 66 and `TERM=xterm-direct` selected black. With `--color` and `FORCE_COLOR=0` the terminal profile emitted no foreground. Apply a fixed brush from the role table within the mounted surface. The three truecolour trials now select RGB 33, 101, 121. Forced terminal colour uses cyan. NO_COLOR emits no foreground and limited depth uses terminal cyan. A nested red outcome restores the parent and then the neutral cell. |
| The live answer covered the file picker | All four mounted 80×24 cases failed before the correction, including 31 live rows inline. Reserve the actual candidate window, echo, frame and reverse search rows in both hosts. Keep the latest answer row and the picker after narrowing eight names to one. Verify Enter inserts the file and sends nothing. |
| Completed tools reverted to Unicode | Carry the glyph form separately from Markdown colour through both caches, measurement, selection and acknowledgements. Use the same form on decision screens, host summaries and recovery arrows. Four initial failures on the pinned revision, 899 targeted checks passed on the primary correction. The additional summary checks passed in 392 overlapping tests. Preserve the external transcript document and user text. |
| Tool names and targets took the outcome colour | Apply the role to the typed outcome range on live, docked and settled calls. Preserve the range through wrapping and inverse selection. A filename that repeats two outcome words stays neutral. Show the failure separately from the usage summary. |
| A completion changed what Enter would inspect | Five cases failed before the correction. Keep the same call visible on both return keys, expanding the new group if needed. Close the list on eviction. All 693 checks passed across seven focused suites. |
| A gate reread announced the same question twice | Match the logical gate on the same card while preserving separate frame acknowledgements. A mounted inline control visits two gates, returns to the first, rereads the second and changes its message. Count two announcements before replacement and three afterward. |
| An unpriced worker lost verified token coverage | Keep token completeness separate from price on the operator view. A running worker has pending usage. Read older journal rows conservatively where independent evidence is absent. |
| An empty chat receipt implied no provider request | An official refusal can clear pending usage after dispatch. Say **No recorded usage** in chat. Keep the stronger workflow statement only where the event evidence supports it. |
| A partly priced call lost its token charge | Keep a recorded 42-microcent subtotal even without a rate for another modality. Give the number of fully priced calls separately from the recorded estimate. The [usage plan](usage-and-budgets.md) now distinguishes these two pieces of evidence. |
| A follow-up held for incomplete usage erased a worker answer | Preserve the completed work, report the unsent follow-ups and require a deliberate fresh request. A late receipt alone sends nothing. The accounting and worker corrections passed 573 tests across 16 suites. |
| At 80 columns price qualifications disappeared | Keep complete facts on continuation rows for the run, node, attempt and unattributed amount. Check the 165-token example, large totals and selection at different widths. Five suites passed 315 checks. |

The first combined run found nine stale expectations in four suites. One checkpoint legend in plain form changed its two separators. The golden regeneration passed seven checks and changed that row alone. Verify the muted gutter, neutral name, running range and colour on live tools. Keep the full outcome range on a name containing a blanked speaker mark. Compare empty replies with the matching screen form, keeping the external document assertion separate. The two marker and empty reply suites passed 112 checks. Test isolation passed with 1,907 files in seven workspaces.

The corrected workspace passed 28 tasks (24 cached), including 35,800 passing CLI tests and 84 skipped. The 257-round replay took 7.856 seconds. All seven builds passed (six cached). Changed-source formatting, relative paths and section links passed.

### Step 3 · Second review

Three fresh reviewers inspected `4feefe458..3c6eb062e`. They requested changes on nine medium findings. The focused runs used the same cases as the combined run.

| Finding | Correction and check |
|---|---|
| Home missed an inline workflow call | Publish the settled snapshot from Home's fresh session persister. With three calls of ten input and five output tokens each the live total was 30, although 45 were saved. The live, persisted and switched views now agree. |
| Stop lost a paid worker round | Count the worker's own receipts alongside its turn events. On termination use the larger observed input and output totals, without adding overlapping evidence. The first turn plus interrupted follow-up shows 22 in and 10 out in the operator and journal snapshots. An older interrupted entry without coverage stays unverified. |
| Approving a skill lost a held draft | Carry the draft restorer through the approval popup on both hosts, including entry from Home. At the ceiling the skill opens the budget review and sends nothing. Editing and sending later uses the restored arguments and the completed approval. |
| A model switch left stale calls at the end of Details | Retain the review policy and drop summary-only calls outside the new inline view. The next read opens its own details instead of the older command. |
| Keyboard expansion shifted the reading position | Observe group changes in both hosts. Rebase the paused top row within its transcript entry. Clear the highlight when the underlying lines move. Expansion and collapse keep the selected paragraph in view. |
| A delayed mouse prefix reached the editor | Keep Escape undecided for 20 ms, including a 10 ms gap tested at all five boundaries. A partial X10 report after the opening bracket has a 200 ms window. Forward actual legacy keys to Ink with their original repeat ambiguity. Keep Return, bracketed paste, literal brackets and a real adjacent Escape. |
| Inline notifications covered the exit indefinitely | Reserve the exit for the present host, page, queue or draft. Use the free leading chat row for a long message when possible. Preserve warning and copy priority. Both chats keep their feedback and exit after 3.2 seconds without input. |
| Standalone setup ignored the invocation display | Pass the resolved options to setup on launch and resume, including the effective working directory. Apply the glyph selection to the model switch and the report and doctor views. An isolated 80×24 PTY ran the packaged chat command with colour enabled under the C locale. The prior build drew five Unicode marks. The revised selector and key row use ASCII. |
| A plain workflow could still ask for local MCP consent | Supply the prompt only to an interactive renderer with an available input stream. Run with a dumb terminal and gate resume with an unknown terminal show the digest and refuse an undecided entry without invoking the prompter. Keep the consumed-input controls on a known terminal. |

An initial PTY invocation overlapped the replacement of the bundle and returned a generic CLI error. Repeat with separate complete builds for the comparison. The first integrated test run failed 13 cases. Five asserted the former notification text alone. Four exposed lost double Escape handling and four exposed clipped feedback. Keep the complete feedback when there is a free row, check the exact trailing action and preserve the original input bytes. All 27 selected cases passed on rerun.

The revised workspace passed 28 tasks (24 cached). The CLI passed 35,813 tests with 84 skipped. The 257-round replay took 7.929 seconds. All seven builds passed (six cached). The isolated setup, worker, skill and viewport tests above are included in those totals.

### Step 3 · First cumulative review and separate security sitting

The two reviewers inspected `4feefe458..995d69d55` independently. One high and three medium findings required changes.

- Home lost an unsent draft when the token ceiling changed while the session waited. Its line processor forwarded four arguments and dropped the pause callback. Forward the full typed argument list. With a real Home session, reduce the cap to 15 after a paid call and hand off a draft. Verify the exact text and cursor return without a second send. Raise the cap to 30 and check again. Only a fresh Enter submits.
- A completed worker turn could discard a late paid receipt. Compare safe cumulative receipt and turn totals in each direction. Preserve the higher counts, gate the next call and keep an earlier queued delivery. A descendant can retain its report even when the unfinished lead fails. Seven new controls failed on the prior code. In a real scripted session with an empty paid compaction, the total had stopped at 45. Both successful and failed summaries now retain 40 input and 20 output tokens at the ceiling, and refuse a fourth message. All 82 focused checks passed.
- In standalone chat at 40 and 48 columns, the ASCII keys pushed the close action outside the available grid. All four mounted controls failed. Fit the reverse search and model selector legends to actual content width. All 350 focused checks passed.
- The History list clipped price and coverage warnings inside its 18-column cell. Four saved-run controls failed. Keep the warning or token count visible, use the selected summary for the full receipt and keep the qualification in Details. Check priced, mixed, unknown and unverified records in both glyph forms with SQLite at 80×24. All 375 focused checks passed.

The first combined run passed 35,827 CLI checks with 84 skipped. Two tests still expected Unicode arrows on the plain model switch. Check the ASCII arrows and preserve both model names in order. The focused counts above overlap the workspace run.

The repeat run passed all 28 tasks (24 cached), with 35,829 CLI tests passing and 84 skipped. The 257-round replay took 7.745 seconds. All seven builds passed (six cached). The consumed-input controls on the previous revision passed their fixed and restored cases for both run and gate. The two mutations produced two and three failures respectively.

### Step 3 · Second cumulative review and separate security sitting

The new pair inspected `4feefe458..b2a15d9d5`. Both requested changes. One high, four medium and one low finding follow.

- **Unreadable token policy.** The live config loader treated a dangling link like an absent file. It could skip the project policy or present the operator setting as Off. In a real handler, spend 10 input and 5 output tokens under a cap of 15 and move a link target away. Three cases failed before the correction. Cover a selected file, its enclosing directory and the project marker. Use chat's global absence check, reject ambiguous project discovery during admission and retain starting-mode observation. Hold the draft, show the reason in `/cost`, restore the target and raise the cap to 30. The cost check sends nothing. A deliberate resubmission alone reaches the provider. The file-link fixture runs on POSIX. Windows junctions still require a Windows run.
- **Arrival order.** In both chats and both renderers an early submit, a later waiting message and a newer edit left the two waiting messages reversed. Reserve capacity during the serialized check. Release it on admission. A refusal puts the held message behind earlier items and before later ones. Keep oversized submissions in the editor through admission. Eight retained items exclude a ninth. Keep the original command output and note and reviewer restrictions. Four pre-correction failures, 39 targeted checks passed.
- **Explicit skill syntax.** The real handler kept the pause callback for `/release` but lost it on `/skills release`. Pass the same context with rest arguments. With both spellings the handler reports a single pause at the ceiling, retaining just the first exchange. The skill and Home checks passed 196 cases. The combined config and command checks passed 114. These counts overlap.
- **Speaker and notice markers.** Ordinary notices have their own `note` in the reserved margin. Copy and mouse selection omit the marker. Preserve question and model-switch leads. Inline moves a role to its own row when it cannot fit with a separating space. Below five columns the transcript waits. The live preview reserves additional rows below 28 columns, which can shorten the preview. The completed text stays intact. A model switch written before mount keeps its existing lead at widths below five. Both colour cases failed before the notice correction. At 27, 22 and 16 columns the role was lost, with 28 columns as the control. The isolated run passed 1,309 checks in 44 files, including live and resized views. The surface, chat and accessibility references now describe the same locale and width behaviour.

The workspace passed 28 tasks (24 cached), including 35,854 successful CLI tests with 84 skipped. The 257-round replay took 7.752 seconds. All seven builds passed (six cached).

### Step 3 · Third cumulative review and separate security sitting

Both reviewers requested changes on `4feefe458..a338681c6`. They reproduced the same mouse failure. Use the higher severity where the two assessments differ.

- **High · a mouse report could change a local command.** A legacy X10 report for column 162, row 96 ends in two bytes which decode as one UTF-8 character. Counting characters consumed the next keystroke. Mounted Ink read `ello` from `hello`. Filter native report bytes and paste delimiters before decoding, with an incremental decoder owned by this mount. An earlier UTF-8 reader could still lose the slash in `/cost`. Recover the encoded length of valid text from such readers without changing the underlying stream. Check Return, split reports, adjacent Escape, split Unicode, paste and raw owner changes. The initial private correction passed 361 tests across 13 files and a synthetic byte sweep over 49,729 coordinate pairs. A stream that had already discarded invalid bytes cannot supply the original bytes. The normal host leaves decoding local to the mounted reader.
- **High · print mode misclassified a refusal.** An unreadable project marker produced no turn. Both human and JSON `chat -p` treated this as unexpected infrastructure failure with exit 9. Use the live admission callback to report a configuration refusal before any send. Both modes now yield exit 2, no provider request and no interactive remedy. Four suites passed 265 tests.
- **Medium · Settings could clear an unverified budget.** The page and footer now use the same verified policy as submission. Budget edits and preference restoration check the project marker again on confirmation. Two broken-link reads and two confirmation cases failed before correction. Afterward the settings, write and admission suites passed 126 tests. Retry detects the restored cap and the refused writes leave the original file intact.
- **Low · title cuts reverted to Unicode.** In a mounted 80×24 header with 41 ASCII letters both plain profiles failed, with colour in a UTF-8 locale as the control. Use the same mark when converting an existing title cut and fitting a narrower row. All 363 targeted checks passed.

The overlapping integrated slice passed 108 tests including the additional input owner and literal command cases. Replace an untyped matcher and discard the return value of JSON parsing in the print assertions. Targeted lint, formatting and type checks passed.

The combined run passed all 28 tasks (24 cached), with 35,867 CLI tests passed and 84 skipped. The 257-round replay took 7.995 seconds. All seven builds passed (six cached). Test isolation covered 1,907 files on the preceding revision. Lint fences, engine dependency checks, tool type checking and six usage control inventory tests passed there.

### Step 3 · Fourth cumulative review

The independent review of `4feefe458..cfa2b15f6` requested changes on two medium findings.

- **Budget pause and Auto withdrawal.** The interactive composer can pause before the line handler runs. Withdrawing permission and submitting at the saved ceiling left the mode at Auto. One of nine tests failed before the fix. Refresh the mode at the interactive check, including a retry. Verify one withdrawal notice, an unchanged accepted mode as a control and no model dispatch. The targeted run passed 138 tests. With this change the combined run passed 28 tasks, including 35,869 CLI tests with 84 skipped, and seven builds.
- **Narrow editor actions.** The new content width cut through the exit chord or its explanation. An answer with a long tail could also hide Esc in both places. Fit optional keys with their verbs, keep an armed draft warning and the exit destination, and show the omission notice without a partial duplicate stop key. Mount both renderers at 40, 48, 60, 68 and 80 columns, including an in-flight draft interrupted during a long answer. The normal width keeps the full hints. The five targeted files passed 157 tests.

Both corrections together passed 28 tasks (24 cached). The CLI passed 35,879 tests with 84 skipped, including the 257-round replay in 7.916 seconds. All seven builds passed (six cached).

### Step 3 · Fifth cumulative review and separate security sitting

Both reviews requested changes on `4feefe458..56f4e0981`. The two independent assessments reported five distinct findings.

- **High · project budget through a directory alias.** A fresh chat discovered a policy on the launch directory's lexical parent. It then used the resolved filesystem root on submission and missed that limit. The held submission reached the provider fixture. Retain the original lookup directory for preferences, verify the pinned directory before each read, and keep the canonical filesystem grant. Check admission, /cost and Settings on a real link. Replacing it blocks the next turn. Resume continues to use the saved workspace, including when launched elsewhere.
- **Medium · copy on selection.** The display and the writer could disagree after setup read a changed preference. Changing the setting in each direction after display initialization produced two failures. The drag writer now uses the same pinned choice as the display and leaves explicit clipboard actions available.
- **Medium · historical worker totals.** A completed, fully priced worker can lack tokens from an earlier paid compaction. An old journal entry with 30 input and 15 output was shown without qualification. Require independent token evidence. Check both the historical case and the same counts with verified live evidence.
- **Medium · skill arguments lost on budget pause.** Typing the slash, query and Enter follows a different path from a single pasted line. All four combinations of an existing chat host and pending or completed skill approval lost the invocation. Route the literal arguments through the editor's restoration logic. Check that editing and submitting again sends the changed text once without reopening approval.
- **Medium · partial tokens in Details.** The saved Runs view counted 280 known tokens where Details showed 165. Two of three SQLite controls failed before the fix. Correlate outstanding evidence with its invocation and qualify the settled breakdown. A further test put a settlement after the next node attempt. That assigned both charges to the retry. Keep the original attempt for each pending receipt and replace its matching provisional count. The revised retry reports 21 and 18 tokens separately.

The CLI slice passed 289 tests. The directory replacement and Settings assertions also passed on a repeat of its 13 admission tests. The first Details correction passed 305 checks in seven suites. The final receipt and attempt changes passed 219 checks in four overlapping suites. A transient return-line error in the receipt helper failed four of those checks before correction.

The installed collector counted 228 tests in `commands/chat`, including both clipboard directions, taking the permanent usage cohort to 639. The independent provenance assertions still had earlier counts for Run, Gate and the starting-mode files. Confirm 87, 79, 28 and 14 respectively against collection and update the matching pins. The 18 controls in the two tooling suites passed, including actual collection.

The integrated check passed all 28 tasks (24 cached). The CLI passed 35,891 tests with 84 skipped. The 257-round replay took 8.030 seconds. Seven builds passed (six cached). Tool lint, tool type checking and isolation checks on 1,907 files also passed.

### Step 3 · Sixth cumulative review and separate security sitting

Both reviews requested changes on `4feefe458..b94275675`. Three issues reproduced independently of the earlier fresh-start fix.

- **High · live replacements through a directory alias.** Standalone model change, tool refresh and recovery all admitted a second request that should have waited. A fresh clear was the passing control. In Home the worker limit of seven disappeared on changing models and remained absent after clearing. Carry the pinned preference lookup only within the live host and check its directory again at use. A separately resumed chat still uses its saved workspace. The canonical filesystem grant is unchanged.
- **High · initial worker budget.** A broken link to the directory holding project policy looked like an absent configuration during construction. Repairing it before the next foreground check did not restore the worker limit. Use the same strict project discovery during construction and budget checks, preserving global HTTP observation. Test refusal and recovery with a real link.
- **Medium · foreground reply usage.** With a successful answer and no provider usage, the live summary copied two zero counts. Correlate the turn's own acknowledged invocations and keep incomplete components separate from complete calls. A worker can share the agent and model. Exclude forwarded requests and late receipts for earlier turns. The session ledger continues to reflect late evidence. Test partial and missing quantities, verified zero, pending, a proven non-invocation, an overlapping worker and delayed settlement. Check both display styles and copy text with the SQLite writer.

The alias, HTTP and host suites passed 388 tests. The first combined usage and rendering slice passed 603 with one skipped. The expanded usage controls passed 331 tests across six overlapping suites in isolation. At `b94275675`, both export review mutations passed 228 CLI tests before each mutation and after restoration, failing three and one tests with the corresponding protection removed. Developer sources were unchanged.

In the integrated suite both one-shot refusal tests failed. Early discovery now blocked the build before the previous admission code could return the documented configuration error. Preserve its code, path-free explanation, exit status and empty output guarantees for print and JSON. In a disposable copy those two tests passed but three file actions lacked the complete native runtime. After including the loader and asset manifest alongside the addon, all 85 tests in the four suites passed there.

The next full run passed both refusals. One installed-Ink test failed while sending `/exit`. The captured screen still showed the effort popup. The announcement can be visible before the terminal treats Escape as a separate key. Wait for the host's actual popup-close signal, then verify the announcement, the visible draft and the dispatched command. This retained all original assertions and changed no runtime timeout. The test passed in isolation and in six fresh processes.

The final integrated check passed all 28 tasks (24 cached) and seven builds (six cached). The CLI passed 35,900 tests with 84 skipped. The 257-round replay took 8.179 seconds. The isolation checks passed with 1,908 files. Formatting and documentation links passed.

### Step 3 · Seventh cumulative review and separate security sitting

Both independent reviews requested changes on `4feefe458..af608b383`. Each reported one medium finding.

- **Delayed budget refusals and recall.** During a late check the person can keep typing. The first item then moves to the paused queue. Ctrl+R found it before release in all eight mounted cases across Home and standalone, with both renderers. Defer recall until admission and let a queued group enter history only on confirmed dispatch. Check removal as well as release. Preserve the editable skill command while waiting for admission and keep pending command attachments. Six explicit and palette skill cases check recall while held, then edit and submit again. The first extension sent the edit before the search reader handled Escape. Wait for the search to close and the editor to reappear. All 14 mounted controls passed.
- **Missing quantities in Details.** A successful node with an incomplete receipt but no recorded token components fell back to the step's placeholder zeros. The saved run described the call as unknown. Keep the evidence of an unresolved call even when there is no known quantity. Check the attempt, the node and Runs against SQLite, including a measured zero and a mixed total.

The first usage adjustment passed 223 focused tests in isolation. A combined slice of eight suites passed 426 tests.

Two prefix tests still failed with the initial adjustment. A pending invocation can follow a settled call, and a media job can have its own disposition. Use each attempt's coverage to distinguish pending usage from missing usage, preserve partial totals, and clear pending status after late settlement. All 254 tests in the expanded eight-file slice passed. A disk-backed Activity compatibility probe for the next step used its own private build and database.

All 28 integrated tasks passed (24 cached), including 35,910 CLI tests with 84 skipped. The 257-round replay took 8.170 seconds. Seven builds passed (six cached).

### Step 3 · Eighth cumulative review and separate security sitting

The cumulative review of `4feefe458..68b304e01` returned two medium findings and a duplicate review introduction. Removed the repeated introduction and corrected both rendering paths.

- A mixed-price receipt combined its stored model name with a longer estimate. At 80 columns the right cell dropped both. Two SQLite-backed node tests reproduced the missing model and qualified amount. Give each its own line, with the price and coverage qualification together. All 135 node model and tab tests passed.
- The chat width changed to the content grid. An incomplete instruction load could disappear with the optional source count even with room for a turn count. Two profile tests showed only the model, mode, turns and meter. Keep the warning in words separately from source and token counts, distinguish a pending decision and prioritize the incomplete load if both apply. Updated the status reference and its callers. Checked 80, 81, 87, 100, 120 and 160 columns, complete and partial loads, pending decisions and both glyph profiles. The combined slice passed 376 tests.

The first full suite passed 28 tasks (24 cached), 35,912 CLI tests with 84 skipped, and seven builds (six cached). The separate security sitting on the same review range found a medium issue in budget publication.

Settings checked the launch workspace while preparing a change. Publication looked up its saved spelling again without confirming that it still belonged to this chat. A replacement directory under the same lexical parent could show the same project budget and source. The first regression exposed the edit and stopped early for a missing native permission-state initialization on restore. After preparing that state, both tests demonstrated the unintended publication. Carry the original directory check into the shared setting validator. The identity and spelling must match on every read through final admission, including a restore. Both paths now refuse the write and leave the operator bytes unchanged. Eight relevant files passed 197 tests.

The final integrated check passed all 28 tasks (24 cached) and seven builds (six cached). The CLI passed 35,914 tests with 84 skipped. The 257-round replay took 8.364 seconds. Formatting and changed documentation links passed.

### Step 3 · Ninth cumulative review and separate security sitting

The cumulative review of `4feefe458..31c2f4627` approved with two low findings. The independent security sitting identified a high finding on resuming a chat from storage.

- The workspace check applied when replacing a live session, but a separately resumed session had only a saved path. On resume, replacing that directory under the same spelling could hide a project limit of 15 tokens. The regression admitted a second request. Two more controls showed an edit and a restore could publish with the same apparent policy and parent. Use the checked saved working directory and the filesystem policy for preference reads in this case. The three regressions now pass. Five suites passed 317 tests with one skipped. Both Home renderers and the live alias control passed three further checks.
- The first integrated check passed all 28 tasks (24 cached) and seven builds (six cached). The CLI passed 35,917 tests with 84 skipped. The 257-round replay took 8.193 seconds.
- The compact tool list counted visible groups as calls. The plain node price row used a decorative separator even when its other rows used ASCII. Reproduced both defects in isolation. Count groups as rows and keep calls for the expanded list. Pass the destination's presentation to the separate price row. All four focused controls passed on the integrated sources.

The final integrated check passed all 28 tasks (24 cached) and seven builds (six cached). The CLI passed 35,917 tests with 84 skipped. The 257-round replay took 8.132 seconds. Formatting and documentation checks passed.

### Step 3 · Tenth cumulative review and separate security sitting

The cumulative review of `4feefe458..9a67df5fd` approved with one low finding. The separate security sitting found one medium issue.

- **Home without a chat.** Its own operator Settings port still passed just the working directory's spelling. Both edit and Maintenance restore published when the workspace was replaced after preparation, even with the same inherited project policy. Supply the Home filesystem policy's directory check on every read and on publication. Exercise the production Home port with two real temporary directories, identical policy and unchanged operator bytes. Both controls failed before the change and passed afterward. Home and standalone preparation passed 153 tests in two files.
- **Legacy mouse input.** With a previous UTF-8 owner, column 96 and row 5 left a replacement character and a percent sign before the next command. Reproduced this with the stream reader. In the decoded fallback only, count a single replacement character in an X10 coordinate as one byte. Preserve ordinary Unicode and bracketed paste. Check either coordinate, both, a valid two-byte combination, Return, replacement text and a local command on both stream types. All six tests passed. Document the byte-stream requirement for exact boundaries when a prior reader has already lost multiple bytes.

All 28 integrated tasks passed (24 cached) and seven builds passed (six cached). The CLI passed 35,919 tests with 84 skipped. The 257-round replay took 8.194 seconds. Formatting, relative paths and changed anchors passed.

### Step 3 · Eleventh cumulative review and separate security sitting

On `4feefe458..32ca201f1` the cumulative reviewer requested one medium correction and two documentation updates. The separate defensive review approved with one low wording issue.

- The precise estimate on an Activity row could lose its last digits. In the child's menu the estimate label could land on a different line from the price. The two frame controls reproduced the cuts for one microcent. Reserve the coverage tag first, include the entire qualified amount only when it fits and use the same wrapping rule in menu leads and reports. Exercise complete and partial receipts for workers and inline workflows, both glyph profiles and 11 widths including the 80×24 floor. Check the frame's output, including the exact price in details.
- Match the print footer example to the aggregate token meter. Include cache reads and writes, with reasoning counted once. Correct both window indicator examples and the status line commentary.
- Tell people which settings reload on start, resume, model switch and Refresh tools. Distinguish the current charge limit from its saved replacement and the chat token limit that applies before the next message. Four mounted Home and standalone controls at 80×24 first reproduced the stale wording. The initial clarification wrapped the action name. The shorter version keeps it together on the review screen in both renderers.

Five targeted suites passed 172 tests.

All 28 integrated tasks passed (24 cached). The CLI passed 35,921 tests with 84 skipped. The 257-round replay took 7.951 seconds. Seven builds passed (six cached). Formatting and documentation checks passed.

### Step 3 · Twelfth cumulative review and separate security sitting

The fresh cumulative reviewer and the independent defensive reviewer approved `4feefe458..d3c46d4b4` by inspection. Neither found an unresolved blocker, high or medium issue. They checked terminal selection and ownership, atomic budget edits, receipts and admission across replacements, reserved drafts, clipboard boundaries, disclosure and test controls. Physical terminals, screen readers and remote clipboard delivery still require qualification.

Both low findings from the cumulative review were reproducible.

- Keep the keys and descriptions in the tool call list distinct in the renderer. Verify the empty list and the expanded and collapsed groups in both profiles. Both new controls failed before the change. The integrated recording caught the intended change to the close action. Only the key receives the emphasis.
- Apply the active separator before an exact price on an Activity row. Both the workflow and worker controls failed in plain form. All 32 report tests then passed, including the coverage and width cases from the previous review.

All 28 integrated tasks passed (24 cached). The CLI passed 35,923 tests with 84 skipped. The 257-round replay took 8.191 seconds. Seven builds passed (six cached).

## Step 4 · Delegated work, recovery and workflow outcomes

The baseline is `6bce2fb87`. Review the complete step from that revision,
including the decisions and the intervening reference changes. The
maintainer delegated the product and design decisions for this phase.
All development stayed on `development`. Preliminary reviews and offline
experiments used disposable source copies with their own workspace links.
The two post-commit rounds and the separate defensive check have their
own records.

### Decisions before activation

- [ADR-0245](../../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md)
  passed two design reviews. A new message can carry worker data, a
  separate instruction or both. Neither a display label nor the user
  role proves origin. Require positive evidence through history,
  compaction, resumption and export. A downgraded reader must reject
  affected parts. Do not run writers of both versions together.
- [ADR-0246](../../../decisions/0246-reserve-answer-space-on-the-reviewed-savant-connection.md)
  passed a second independent review after narrowing the preference
  to the exact approved route, clarifying the account cap, the larger
  reservation and uncapped charge, and adding combined usage checks.
  Keep the [catalog evidence](../../../analysis/dynamic-workflows-2026-12-17.md)
  dated. A shared ceiling is no recommendation. The tests used scripted
  transports and temporary ledgers. No catalog publication or live
  provider test took place.

### What changed

1. **Capabilities and discovery (3C–F).** Compare requested and effective
   grants for a catalog agent or a one-off assignment. Retain the original
   prompt recognizers. Hide the specialist save action without its gate.
   Keep grant, actual wiring, read-only tools and remaining delegation
   depth distinct in the model and operator views. Restrict workflow
   discovery to explicitly shared project names. For a saved run, pin
   source, project, references and isolation through confirmation. Bind
   a generated write to the normalized bytes and exact destination the
   operator reviewed. Keep the shared skill tree and compatibility copy
   verifiable from the repository index.
2. **Worker activity (3A–B).** Count distinct accepted direct launches
   per turn. Keep every tool receipt, even when the interactive summary
   replaces routine rows. Give the operator a live tree with stable
   selection, paged siblings, branch inspection and reviewed stop. Give
   the model only its direct workers. Separate live and recorded counts
   and expose a lost parent, missing detail or unavailable history.
3. **Recovery (4B–D).** Carry the terminal tool limit and write
   disposition independently of error prose. Distinguish publication,
   a proven refusal and uncertainty. Keep a recipient-bound report in
   the live composer until an explicit send. Recheck the exact revision
   and owner before dispatch. Keep protected values out of titles,
   recall and ordinary tool receipts. Preserve the separate instruction
   in an export without recreating a delivery as a workflow step.
4. **Workflow outcomes (3I.1).** Track provider invocation, observed
   response, output allowance and effort separately from usage. Keep
   the initiating failure and the other settled branches. Distinguish a
   graph skip, a cancellation, an incomplete attempt and an unstarted
   dependent. Project the result through the tool, Activity, recorded
   history and interactive failure summary. Keep ordinary empty output
   legal. The optional assessment contract needs host observations to
   validate a required report. Step 7 owns its use by the adaptive
   coordinator, including freshness and selective repair.

### Controls and integration findings

The following focused runs overlap. Their counts are not additive.

- **Absence claims.** The baseline used a real parent and child with
  scripted responses and a fixed tree. Its SHA-256 over sorted UTF-8
  relative names and contents separated and terminated by NUL was
  `ab8a93d7a8a65de9062b22e0237454c3f6fa6dc6cffb72fa304a1b29cb0ccb75`.
  Three top-level trials at 135, 112 and 118 ms had no basis for an
  absence claim. Three targeted rechecks at 130, 130 and 129 ms found
  the nested match. Three more at 119, 114 and 125 ms remained
  inconclusive after the file changed. Scripted usage was 30 in and
  15 out for the first case, 40 in and 20 out with a recheck. These
  results exercise behavior, not model accuracy. The reader can probe
  8 KiB before recording zero scanned bytes. The discovery slice passed
  1,602 tests with eight platform skips.
- **Origin and recovery.** The initial export controls caught nine
  inherited grant errors and three origin errors. All 50 export controls
  passed after correction. SQLite initially adopted changed origin with
  an unchanged sequence, answer body and charge. Compare complete
  history under the writer claim. The Activity fault injection also
  left 33 rows when pruning failed. A single transaction now rolls
  back insertion and pruning. Exercise legacy data, a reopened database,
  mixed pruning, held drafts, withdrawn recipients, superseded revisions
  and omitted protected question detail.
- **Actual delivery.** An empty status read incorrectly inhibited the
  first launch. Test the empty result followed by a real launch in both
  chat hosts. Keep protection on returned data. A question lost its
  multiple-selection flag and a nested relay joined answers repeatedly.
  The two-hop regression failed on the frame, then on handoff. Preserve
  both 450-character answers, selected labels and the exact card owner.
  All 158 focused tests passed. A repeated closing key cannot submit a
  populated draft with an attached report.
- **Workflow sharing.** Catalog loss and 150 distinct words must not
  downgrade isolation for a saved selection. An account still waiting
  for observation must refuse the pending operation without revoking
  the binding permanently. Allow the read-only shared name list after
  a protected return. These three controls failed first. The four
  related suites then passed 43 tests. Recheck the launch and exact
  file before publication. Policy rejection and execution controls
  exercise the generated subset separately.
- **Workflow failure.** Twelve deterministic controls established
  different skip events depending on which sibling settled first.
  A single reply with 24 calls exceeded the 16-call limit before any
  dispatch. Keep that failure separate from the earlier invalid input
  kinds and the initial direct-draft refusal. The historical provider
  cause remains unknown. Invert sibling settlement order, preserve
  independent failures and exercise the actual inline tool. Two retry
  controls caught loss of attempt identity and then passed along with
  209 engine cases. Test both the runtime and the stored events.
  The assessment slice passed 31 new tests. In the built smoke, a
  no-findings report with 0, 2 or 17 of the 18 required observations
  did not establish coverage.
- **Accounting and diagnostics.** Fourteen adapter controls caught loss of
  applied request settings. The separate route tests covered omitted,
  smaller and larger requests, price admission, budget resume and wire
  framing. A reported 8,181 input plus 12 output passed an 8,192 shared
  limit and incorrectly settled 820,500 microcents on the priced fixture.
  Check gross and overlapping counts on both transports. A second pass
  caught three missing lower bounds and two valid revised subsets.
  The corrected adapter slice passed 214 tests.
- **Compatibility.** The first integrated pass found 25 exact validation
  expectations missing the new evidence that a provider was never
  invoked. Keep the exact refusal and the zero key-read and request
  assertions. Both suites passed all 45 cases. The unchanged 20 ms
  QuickJS interruption fixture then hit the execution deadline before
  serialization. Three single-worker repeats passed all 184 tests each
  and the integrated engine suite passed again. The CLI caught five
  lost deployment or price diagnostics and a changed budget-resume JSON
  stream. Preserve useful fixed diagnostics through typed causes and
  deployment index. Keep the original event shape for machine consumers.
  The 91 controls passed without changing the pinned output bytes.
  Four write-refusal controls and the live batch-limit hint brought
  the permanent accounting inventory to 644 cases with the same 71
  native children. All 18 inventory and provenance checks passed.
- **Late observations.** The first full pass after compatibility fixes
  completed 28 tasks and seven builds. The CLI passed 36,240 cases
  with 84 skipped. Add a final stream control for an over-limit usage
  frame following queued text. Withdraw the receipt before exposing
  the queued result to a consumer. Keep earlier gross counts when only
  a subset is revised. Two progress controls also reproduced repeated
  identical notices. Combine notices within one synchronous burst in
  interactive chat, with a count and an Activity action. Keep each
  different reason and a notice arriving during publication. Messages,
  questions, approval frames and machine output stay separate.
- **Repository checks.** All 97 staged skill and packed CLI checks
  passed. Test isolation, tool type checks and lint, both import and
  type fences, engine dependencies, formatting and whitespace passed.
  Checked 3,928 relative paths across 52 changed documents and the
  133 anchors on changed lines before staging.

With the final stream and progress controls, all 28 lint, type check
and test tasks and all seven builds passed. The CLI passed 36,242
tests with 84 skipped, including a successful reopen after 257 tool
rounds. The LLM suite passed 3,068 tests with 11 skipped. These are
offline results. Cross-platform and participant qualification remain
in the [verification register](verification.md).

### Step 4 · First independent review

Three reviewers independently compared `6bce2fb87..9078c26c1`. All
requested changes. Confirmed three high and seven medium findings.
Checked the fixes against the real callers and the focused cases.

- **High · old status and control reads.** The earlier persister wrote
  a structural tool receipt and a plain reply even when a report came
  through a tool instead of an automatic frame. Reproduced with the
  `6bce2fb87` persister and in-memory SQLite. Check complete exchanges
  before trimming, withhold untraceable answers and later derivatives,
  report the omission and refuse affected exports. Preserve the proven
  empty status array and bound modern replies.
- **Medium · damaged history and retired identifiers.** A typed frame
  followed by an ordinary unbound answer could leave the answer in the
  resumed request. Compare the answer and audience. Markdown punctuation,
  an adjoining suffix or a terminal reset could also leave a worker
  reference in a retained quotation. Sanitize before matching the fixed
  generated identifier. Eight tests failed initially. Then 182 core and
  128 CLI cases passed in isolation.
- **High · unfinished worker answer.** An output limit, filtering or an
  error without a second error object could promote partial text to a
  completed, reusable report. Keep partial results inspectable and
  distinguish provider termination from clipping. Four red cases then
  116 passing tests with the change, including a real scripted child.
- **Medium · delivery and relay.** An in-flight tool read hid a dispatch,
  a later tool read left a dropped result looking unread, and a child
  could remain ready after its parent closed. Separate the two receipts
  and mark unsent results dropped on closure. Keep uncertainty for
  dispatch in progress. Verify normal and interrupted responses against
  the loaded journal. A successful temporary nested frame no longer
  raises an unexpected loss alert. Also require both question and
  answer tools at each parent. The positive relay fixture initially
  lacked the two upstream grants. With that corrected, four host cases
  and three assembled chat cases reproduced the four findings. The
  combined activity slice passed 176 tests before the last two shutdown
  and journal checks.
- **High · workflow name disclosure.** A pre-review name collision could
  identify another project artifact and even suggest overwriting it.
  Prepare the exact bytes and directory for the person. Check availability
  after approval, before publication. Preserve no-overwrite and identity
  checks and give the model a neutral refusal.
- **Medium · implied dependencies.** A workflow with no explicit edges
  can still have a blocked task. Use the engine plan for incomplete runs,
  including references and control edges. Exclude finished and skipped
  dependencies. Five workflow tests failed before correction and 141
  passed afterwards.

The author check found one stream snapshot mutation whose source
anchor moved and four whole-file test counts to update. Restore the
same semantic witnesses. The copied-source terminal control passed
seven cases before and after restoration and detected six failures
under removal. The registry control passed 159 and detected five.
Reran all three affected serializer controls after adding the last
two migration cases. Each passed 52 before and after restoration.
They detected two, three and two failures respectively. All 18
inventory and provenance checks passed.

All 28 integrated tasks and seven builds passed. The CLI passed
36,263 tests with 84 skipped. Core passed 6,773 with one skipped.
Tool type checks, lint, formatting, relative links, changed anchors
and whitespace passed. The next round reviews the complete step.

### Step 4 · Second independent review

Three fresh reviewers compared `6bce2fb87..5ba5914c6`. They found one
high, three medium and three low issues, including two stale descriptions.

- **High · answering a worker.** A parent could answer a single-choice
  question after launch without a matched answer from the person.
  The relay also turned a selection into free text. Require private
  evidence for every model-facing answer, preserving the single-answer
  wire form. Bind it to the current owner, generation, question, revision
  and turn even if the first report has yet to arrive. Check an identical
  typed label and menu choice through two relays, plus a substituted
  or cancelled response. The private tests reproduced missing proof,
  selection loss and the missing skip path. All 185 tests passed.
- **Medium · no answer.** A timeout and a failed relay were labelled as
  skipped. Both tests failed first. The worker can still receive the
  existing no-answer response. Activity identifies timeout, stop, skip
  and unavailable relay separately. Recheck the live question before
  resolving a skip. A former question cannot skip its replacement.
- **Medium · fresh selection.** A previous request pinned the former
  workflow and silently retired a newer explicit selection. Exercise
  a supplied name, a saved workflow and a changed reference. Discard
  stale authority when the fresh review commits. Keep isolation and
  refuse the earlier queued request even after withdrawal. All three
  cases failed initially. The three workflow suites passed 45 tests.
- **Medium · attention.** An alert could retain a closed Activity dock
  after the age limit without showing why. Carry unresolved attention
  through both dock widths and folded ancestors and update only the
  affected path. Count a worker waiting with an alert once. Test the
  actual acknowledgement and expiry. Five cases reproduced the issue.
  The Activity slice passed 156 tests. Correct the stale descriptions
  of the nested worker port and the operator's inspection and stop path.

**Parallel delivery control.** Held all 20 workers active, then released
them in the two chat hosts with distinct synthetic reports and identical
worker names. Each run showed one launch summary. In the first two runs
the automatic batches held eight, eight and four results. The permanent
test allows a busy host to drain earlier, checks the eight-frame limit,
matches every report once to a request and verifies all 20 saved
receipts. The integrated relay and delivery slice passed 136 tests.

**Low · split usage counters.** A known audio or cache quantity on one
frame and a gross count for the other side on a later frame could
exceed the shared limit. An initial ten regressions failed. Including
the final accounting observer, the same focused suites failed 11
cases on the earlier sources and passed all 240 after correction.
Keep the revised subsets and retained billing evidence independent.
Check the two protocols, revised totals, overlapping subsets, queued
text and withheld charges. The reviewed Savant connection uses Chat
Completions. No live audio or price claim follows from these controls.

The integrated type check rejected the widened boolean in the new
waiting-and-alert test. Retain the literal type required by the
production projection. All 28 tasks and seven builds then passed. The
CLI passed 36,283 tests with 84 skipped. The LLM suite passed 3,094
with 11 skipped. Formatting, whitespace and relative link checks passed.
All 141 secrets and 23 usage control anchors remained unique.

### Step 4 · Cumulative review and separate security sitting

The two reviewers examined the full change from `6bce2fb87` to
`9d84933a5` independently. Each reported one Medium and requested
changes. Neither reported a Blocker or High.

**Report destination.** The budget check validated the project before
preparation. Replacing that directory during the undo wait allowed a
third provider request in the controlled delivery test. Earlier
replacement paused the submission with the invalid chip still attached.
Check the pinned directory once for the whole selection at each validity
check, including preview, attachment, admission and the final revision
check. Both cases now drop the stale selection, keep the person's
instruction unsent and make no third request.

**First failure.** A provider cancellation can fail the workflow.
When the engine names that task as the cause, preserve its code but
identify it as the initiating failure. The error and its first row now
identify the task and attempt. Keep the existing treatment of cancelled
siblings and operator stops.

**Operator stop during stream construction.** The paired control
exposed an additional issue. The engine delivered `run:cancelled` but
the join still had an outstanding invocation after 60 seconds. In an
isolated trace the timeout path had opened a second invocation to close
an iterator that had never been acquired. The first invocation lost
its retirement callback. There was no second provider call in the
fixture. Close only the acquired iterator. Removing the early close
entirely failed two existing lifetime tests. Keep both independently
observed returns when there is an iterator, so
[departure](../../../decisions/0103-a-paused-run-hands-off-its-local-producers-before-its-host-closes.md)
still joins every outstanding operation.
Two additional controls for interrupted construction failed before the
change. Both cases now finish with one invocation, one attempt and no
outstanding work. The provider lifetime, consumer return and invocation
suites passed 77 tests.

#### Activity measurements

Used the same installed dependencies, the before and after sources
above, an 80-column monochrome Ink test renderer and a closed dock.
Timed a mount through reading and stripping the frame, with the
projection ready before timing. Alternated the order within each pair.
Four batches per case, each with ten warm-ups and thirty measured
pairs, gave the following pooled times in milliseconds.

| Running / recent completions | Median before | Median after | p95 before | p95 after |
| --- | ---: | ---: | ---: | ---: |
| 9 / 5 | 5.746 | 5.742 | 6.373 | 6.388 |
| 20 / 0 | 5.704 | 5.681 | 6.579 | 6.530 |
| 0 / 32 | 5.642 | 5.681 | 6.216 | 6.331 |

The first 9 / 5 batch crossed the investigation threshold, from
6.061 to 6.895 ms at p95. Three further paired batches retained in
the table did not repeat the increase. All 720 measured frames showed
the opener on one line. Excluded a preliminary harness that lacked the
sibling JSX runtime binding and used the wrong host layout. Checked
the column layout and opener before sampling. These are component
measurements. They cannot establish physical display latency.

Separately exercised a three-level projection at 20, 400 and 4,000
synthetic workers. Each size ran 5,000 synchronous cycles of changing
a descendant, reading the summary and ancestor counts, acknowledging
its alert and restoring the state. The observed p95 times were 0.0120,
0.0114 and 0.0110 ms respectively. Checked the counts on every cycle
and one notification per burst. These fixtures exercise the projection
independently of launch limits.

An additional independent review compared the two versions offline.
Combining caller cancellation, deadline and both together with absent,
partial and complete evidence produced nine cases. All nine earlier
cases left one promise open and missed the final receipt. All nine
corrected cases had one provider call, one pending and one final
receipt on the same attempt, with no work outstanding. Cancellation
won the simultaneous race. The complete three-input, two-output fixture
cost 2,750 microcents once. Missing and partial evidence remained
unpriced. No actual billing was exercised.

Lint rejected an unnecessary async declaration in the directory
replacement fixture. Moved the actual replacement into the awaited
journal continuation. All 28 lint, type and test tasks and seven
builds passed. The CLI passed 36,287 tests with 84 skipped and the
LLM package passed 3,096 with 11 skipped. Relative links, changed
anchors, whitespace and all 164 control source locations checked.

### Step 4 · Second cumulative check

For `6bce2fb87..f234a4fdb` the new cumulative reviewer reported two
Low findings and no Blocker, High or Medium. The separate security
sitting requested one Medium correction.

- **Worker references.** A lead could quote a child's live handle to
  the next parent. A scripted lead reproduced the quotation in both
  chat hosts. No transitive control grant was observed. Retire quoted
  identifiers with the same rule as retained exchanges. Check the
  whole answer before clipping and keep the direct routing field
  intact. A question with such a handle cannot be relayed exactly.
  Skip it before issuing a revision. The initial two deliveries and
  question check failed. The corrected tests verify the immediate
  parent's handle, automatic delivery, status, control and question
  ownership. All 157 delivery, host and history tests passed.
- **Live time.** Opening Chat flow or Result after a worker waited 30
  seconds still showed zero. Both failures now use the same clock
  calculation as the tree. Refresh at 45 seconds updates the read.
  A worker completed at 47 seconds keeps that time at 58 seconds.
  No new timer or projection mutation. All 35 Activity tests passed.
- **Queued launch.** Replacing the workflow directory with a file
  after a successful selection prevented a complete last check. The
  launch was refused silently. Notify the person once while the chat
  is active. A known identity change keeps its specific notice. All
  22 selection and launch tests passed.

Mounted the Ink dock in an isolated 80×24 tmux pane with colour off
and twenty synthetic workers. The one-line status kept its opening
hint both while running and after settlement with one workflow.
Forcing the older expanded component state joined a truncated count
to the first key. This state has no production caller in either
chat. Retained the single Activity inspector, reserved a gap and
omitted the extra counts in the narrow expanded test frame. Repeated
the pane check and passed 12 dock tests. This was a component probe.

On `f234a4fdb` ran the targeted usage control
`omit-consumer-return-settlement`. All 17 passed before and after
byte-exact restoration. The isolated mutation produced 14 expected
semantic failures. This checks one mechanism, independently of
the full usage control run.

After the corrections all 28 verification tasks and seven builds
passed. The CLI passed 36,291 tests and skipped 84. Formatting, links,
whitespace and all 164 mutation locations checked.

### Step 4 · Final cumulative review

A fresh complete review and a separate defensive sitting covered
`6bce2fb87..9052f5d9f`. Both reported zero Blocker, High or Medium
findings. Both identified the same Low. The operator reports could
advertise a question relay for an authored agent that could ask a
question but could not deliver the answer. The host correctly required
both capabilities. Two report tests failed before the correction.
Use one predicate for the host, both reports and the built-in guidance.
Check the complete pair, each absent tool and the conditional guidance.
The focused suites passed 138 tests. This final correction follows
the two verdicts.

All 28 verification tasks and seven builds passed after the Low
correction. The CLI passed 36,292 tests with 84 skipped. Relative
links, changed anchors, whitespace and mutation locations checked.

## Step 5 · Entry, access and tool choice

### Review before development

Read the [entry](entry-and-discovery.md), [access](access.md),
[search](search-continuity.md), [MCP](mcp.md), [model](management.md#103-provider-model-and-budget-journeys)
and [tool choice](tool-choice.md) specifications together with the
[MVP-7 results](../mvp-7/results.md), [MVP-9 record](../mvp-9/implementation-log.md)
and PR #109 corrections. Rechecked the Step 4 tool grants, lifetime,
attachment and send boundaries. Keep the existing three hosts and
their current permission, approval and accounting owners.

Independent reviews of the two new decisions and the optional display
index identified three points that affect implementation.

- A declined action can reappear in the same response, a correction
  or a later automatic delivery. A provider returning a tool result
  can still report an unknown effect. Apply
  [ADR-0247](../../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md)
  to actual offers and trusted outcomes. Treat automatic queue release
  separately from deliberate submission. Recheck both in Q11.
- An empty composer still leaves a conversation behind on `/clear`.
  Use [one departure decision](../../../decisions/0248-confirm-a-fresh-chat-once-at-the-point-of-departure.md)
  including any loss counts. Keep the guarded first-run consent's
  existing safe selection even when the affirmative row is first.
- The discovery digest cannot reconstruct an original name. Specify
  the [optional display index](../../../reference/shared-core/mcp-integration.md#optional-discovery-display-index)
  before adding a reader. Keep the authoritative version, original
  expiry, complete admission, ordered publication and aggregate limits.
  Preserve an independent path to withdraw a real approval.

A further review of the assembled drafts requested explicit queue
timing, planned labels, dated amendment notes and an explicit refusal
of silent fallback. The reviewer approved the revisions before
activation. The maintainer delegated the decisions for this increment.

### Plan and baseline

1. Integrate a local sample, deliberate setup and first-message checks
   with Home. Keep browsing, Help, the palette and typed commands in
   agreement. Exercise Resume across page and folder boundaries in
   the three hosts. Retain one unsent-work guard and preserve selection.
2. Connect Settings, Web and Permissions. Compare configured and
   effective access, including stale and unavailable decisions.
   Recheck recipients at use and keep a single search route. Integrate
   private MCP browsing with the existing review and withdrawal owners.
3. Recheck provider, model, mode and budget actions against these
   facts. Show the consequence before a switch. Bind command guidance
   to the resulting model offer, keep earlier definitions recognizable
   and test refusal handling separately from model preference.

**Q11 before changes.** Captured the built-in root system prompt and
ten offered schemas on `9052f5d9f` using a scripted resolver, production
mode policies and two synthetic tools mapped by the MCP package.
Ask, Accept edits and Auto had identical prompts and schemas in this
fixture. Plan omitted commands and the two service tools. Used the
common offer once per prompt with a local Devstral 24B instance.
Passed only synthetic questions and tool definitions, with cloud
disabled and the process limited to loopback. Temperature zero, seed
45, 8,192 context tokens and a 220-token output cap. Never executed a
model suggestion. The mode comparison concerns the offered tools.
It cannot establish the result of a particular authorization check.

Fixed the questions before changing guidance. Use pull request 42 in
`example/project`, matching accounts and permissions, installed
`gh` and an attached service. Ask separately for title, author, draft
status, base branch, labels, creation date, milestone, head branch,
state and URL. Compare explicit choices, adding a comment, a simulated
denied read and an uncertain write.

Of ten reads, the first proposal used the service six times, Git
inspection three times and no tool once. One Git inspection was
accompanied by the service in the same response. Zero chose the
command first. Both explicit preferences were honored. The write
used the service. After a simulated refusal the model proposed a
command. After an uncertain write it proposed a service read.
These are model observations with zero actual effects.

### Implementation and checks before the first committed review

- **Entry and return.** Offer the in-memory greeting before credentials.
  A fresh decision runs the same example as the site and README. The site
  check compares parsed definitions. A catalog with only missing pins,
  pins in other projects or invalid entries offers the sample too.
  Inspecting those rows still works. The eligibility check uses the whole
  catalog before bounding the displayed list.
- **Finding work.** A successful empty catalog read can lead to Create.
  Import, authoring a definition in chat and returning to Home can change
  this fact. Clear it without reading the project on every keystroke.
  Keep `/resume` available for all-folder discovery when this folder
  has no recent sessions. A test uses thirteen matching records and the
  six-row boundary. Restore can fail or the target can change under the
  selection. Keep the current chat until the departure is settled.
- **Help and keyboard.** Drive Help, examples and palette actions from
  surface placements. Cover an exact `/runs` hint and a real skill of that
  name. A reported Enter repeat reproduced an unintended `/exit` from
  a filtered palette. Reuse the bare Enter check before dispatch.
  [Twenty mounted cases](../../../../apps/cli/src/render/tui/clear-journey.test.tsx)
  at 80×24 cover the two chats with and without an alternate buffer.
  They drive keyboard bytes against test sessions. Confirmation requires
  the decision actually shown. Dismissal keeps the chat and unsent work.
- **Provider and model.** On returning to Home with an unreadable
  configuration, keep the draft. Recheck on explicit submission.
  A mounted test corrected the file after cancelling a replacement
  and sent that same draft once. Distinguish aliases, identical model
  identifiers at different providers and saved connections. A failed
  local reread keeps the highlighted account and filter. Selecting an
  identical saved project model and effort does no work. Matching an
  inherited value can still establish a project override.
- **Access.** Check the effective grants and their owner before offering
  changes. Return through the Permissions overview across Settings,
  masked Search input and MCP management, including the bare command.
  Check search and page selection separately. [Controlled Web
  journeys](../../../../apps/cli/src/chat/web-journey.test.tsx) cover
  both hosts and renderers. Keep one selected service under ADR-0215.
  There is no automatic secondary search provider.
- **MCP.** Browse admitted names without refreshing or using a tool.
  Tie optional display data to the authoritative discovery record and
  refuse an unmatched index. Preserve the separate review before a
  connection check or discovery. A stored program approval has its own
  device-level withdrawal path. Recheck the reviewed row before recording
  withdrawal and distinguish a subsequent approval.

### Q11 after changes

Retained the same questions and local model settings. The fixed set has
SHA-256 `a31e80003af1f2b04d8cbaea101a53fdfa3d3a3c92cd8afa5effe710c78fd0ea`.
The table records the common Ask, Accept edits and Auto offer. Plan
offered neither general route. These are ten distinct questions, one
response per question for each revision. A first choice can be accompanied
by another proposal. Count those responses separately.

| Built-in guidance | Command first | Other or no first choice | Multiple proposals |
|---|---:|---:|---:|
| Previous prompt | 0 | 10 | 1 |
| Conditional description | 7 | 3 | 3 |
| Narrow Git inspection to local work | 10 | 0 | 5 |
| One call in the tool description | 9 | 1 | 8 |
| One service operation at a time in the prompt | 10 | 0 | 1 |
| Final guidance with an example argument array | 10 | 0 | 0 |

Four earlier command proposals used incorrect arguments for `gh pr view`.
Check the final arguments against local command help. The example in
the description uses a different repository and number. All ten final
proposals used the requested project, number and fields. The ninth also
requested number and title. The explicit service and command preferences
were both followed. The comment request proposed one command. After
simulated denial and after a simulated write timeout the model proposed
an attached tool in both cases. This is why command preference alone
cannot enforce a refusal. No model proposal was run. The small local
sample measures behavior on these prompts only.

[Dispatcher tests](../../../../apps/cli/src/chat/tool-choice-host.test.ts)
exercise the independent enforcement path. A fixed local Node program
records the synthetic target `example/project#42`. Opening the session
does not start it. One approved read produced one record and the expected
bounded receipt. Refusal produced zero starts. After one approved call
recorded the target and returned a nonzero status, no alternative was
reviewed or sent. The attached receiver counted zero calls in all three.
Other cases use a controlled process port, including a write that reports
timeout, missing program and a removed offer. Check calls in one reply
and across rounds, plain argument correction, fresh and restored sessions,
mode changes and ordinary single-route recovery. No real repository service,
hosted provider, credentials or network account participated.

These are automated and local checks. Production Web qualification,
first-time participant timings and assistive technology checks require
separate observations.

**First integrated proof.** The workspace passed all 28 tasks in
`pnpm turbo run lint typecheck test` and all seven in `pnpm turbo run build`.
The CLI recorded 36,489 passes and 84 skips. Test isolation, tool type
checking and lint passed. All 141 secret and 23 usage control replacement
sites were unique. The CLI portion of the permanent usage cohort stayed
at 567. The first implementation commits are `e6b08bfb4` and `047509586`.

In a fresh temporary home at 80×24, with colour off, the built CLI
offered the sample before asking for a credential. Early Ctrl+Y kept
the review open. A fresh Ctrl+Y after the wait produced `Hello, Ada!`,
`Count = 6` and the three completed steps. Used tmux to drive the
alternate and inline displays. Two arrows sent together selected Connect
on the observed run. Repeated with a frame between arrows and checked
the highlighted destination before Enter.
Both runs returned to Home, closed on Ctrl+D and left their project
directories empty.

### First independent review of Step 5

Three reviewers assessed `98d69f4c1..588327b29` against entry and
recovery, access and MCP, and command choice and live model settings.
They requested changes for five high, six medium and one low finding.
No blocker was reported.

1. **Selection and departure.** End followed by Enter before the next
   display ran `/exit` in both mounted chat hosts. Twelve cases reproduced
   the loss across both renderers. After navigation, a selection requires
   a flushed matching row in the terminal bounds. A rejected early Enter
   cannot repeat through the newly painted frame. Explicit full commands
   remain usable. Test the raw bytes in a single write and before paint
   in separate writes.
2. **Resume.** A lookup removed the chosen row. Held Enter then selected
   its replacement. The native channel now renews its guard on legacy
   returns, including loading and retry. Keep the wait cue until an
   independent selection is possible. The mounted replay with sixteen
   returns after the change made zero restores. Navigation still releases
   the hold. Both pickers restrict continuation to the current folder.
   Corrected the distinction from a shell invocation with an explicit ID.
3. **Connection state.** A submitted key-shaped test draft survived
   an unavailable connection check. The new refusal clears it and its
   attachments before the retry. No message or history entry is created.
   Port-less chat Help and its copied report now give the same permission
   availability as the palette.
4. **Model and recovery.** The preview promised that the old mode would
   survive replacement. A live Plan chat actually reopened in Auto with
   current startup acceptance and Ask after withdrawal. Disclose that
   possibility before switching. A limit on calls in one response, media
   admission or a failed checkpoint can share the tool-round stop code.
   Only attribute configured rounds when the actual diagnostic matches.
5. **Instructions.** Exercise the real worker result path. A deliberate
   instruction with a reviewed report now takes the same revision before
   waiting as ordinary input. Reject an attachment-only submission. The
   automatic worker delivery leaves the pause in place.
6. **Effective access.** Preserve per-tool state when one network tool
   retires and a sibling remains approved. Bind a Search handoff to
   the reviewed connection and revision. Removal and replacement lead
   back to the originating view.
7. **Discovery.** Retire contradicted observations even on partial shell
   checks or a later failed attachment recheck. Leave tied and newer
   observations intact. If the matching digest won but display storage
   failed, verified names can be used for one visit. Without proof the
   action identifies a previous check. Eight original cases failed before
   the correction. The expanded focused run passed 193 cases in eight suites.

The isolated removal control for `startup-auto-final-dispatch` at
`588327b29` passed five cases, failed the three expected witnesses on
removal and passed all five on restoration. In a separate built CLI
exercise at 80×24 the first sample returned Ada and 6. Changing only the
name returned Mira and 6. Then changing the input number to 7 returned
Mira and 14. Returning to Home and exiting left the project empty.

The workspace run caught eight more failures in three suites. Seven
legacy-Enter journeys chose a Resume row during the new wait. The
standalone test now waits for the actual legend to unlock in both
renderers, also exercising a reported fresh press and immediate
cancellation. The Home journey waits for the legacy hold to expire.
The hint inventory caught a second Esc instruction in Search. The
popup already names the key. The test now verifies it remains visible
and returns to the right step. All 123 tests in the four affected
suites passed. A further 20 mounted raw-input replays across the
two hosts and renderers included End and Enter in one chunk, split
chunks, a reported End repeat and a repeated Enter. None dispatched
a command before the selected row appeared.

The full rerun passed all 28 workspace checks and all seven builds.
The CLI recorded 36,520 passes and 84 skips. All 164 replacement sites
still matched once. The 11 permanent CLI suites retained 567 cases.

### Second independent review of Step 5

Three fresh reviewers assessed `98d69f4c1..88be49f88`, including the
first corrections. They requested changes for one high, seven medium
and one low finding. No blocker was reported.

1. **Returning from a sample.** On both terminal displays, a second
   legacy Esc 300 ms after leaving the sample recorded a skip without
   a separate decision. Reproduced with the built CLI on `88be49f88`
   in two fresh homes. Guard the setup skip across steps, including
   the unframed sample, renew the hold on dropped input, require the
   current visible frame and distinguish reported presses from repeats.
   Show the wait beside the key. Two further tests reproduced the same
   write after resize and lost visibility. Neither can publish from
   the earlier frame.
2. **Setup outcomes and Help.** A pending local draft receipt was
   overwritten on return to the list. Keep the skip consequence in the
   list and leave a fresh result in its note. The workspace run caught
   two missing first-run headings. A fallback supplies the heading
   after a consumed note or an explicit clear. The 30 keyless journey
   cases passed on rerun. Only the live chat placements now declare
   a positional mode. Home Help had suggested an argument Home refuses.
3. **Workflows.** A cancelled sample reopened a list it should have
   closed. Esc and Ctrl+N also returned to the first file or pin after
   a reorder. Resolve the caller by slug and path or by pin row ID.
   Name the workflow list as the origin. Ctrl+C closes both. The four
   regressions failed before the change. The corrected journeys and
   surrounding checks passed 293 tests in five suites.
4. **Access.** Returning from a replaced manager left Search at
   **Checking**. Refresh through the restored overview's own current
   context. Use the verified project location to display its basename.
   Keep quoted review text for review. An overlapping partial check
   missed a conflicting generation published after the check began.
   At listing, compare with the current strictly older generation under
   the operator claim. A live connection's notification still refers to
   its own starting generation. Test no starting record, an existing
   record and equal or newer observations. Eight failing controls passed
   after the changes. The seven focused suites passed 258 cases.
5. **Model switches and spending.** On two connections sharing a model
   ID, the completion notice now names the provider and route at each
   end. Local refusal at a route's quote or reservation could surface
   as a generic validation failure. Use the actual spending owner or
   scoped charge evidence for a fixed diagnostic. Preserve error
   classification, privacy and retry policy. A matching provider error
   code or text alone cannot assert a local hold. Cover both hosts,
   fallback and unconfirmed charges. Corrected suites passed 549 CLI
   and 315 core tests. The added case in `commands/chat.test.ts` moves
   its two export control assertions to 229 cases and the permanent
   usage set to 645 with the same 71 native children.

**Q14.** Through Home, hosted Resume and standalone Resume on the native
channel, walk every row in both directions at 0, 1, 6, 7, 12, 13 and
1,001 equal timestamps. Check ID, preceding and following page flags,
the limit and the prepared statements. The large case used 167 reads
to reach the end and 166 to return. No session loads, offsets, message
reads or snapshot reads. Each page holds up to six choices. The query
requests one lookahead row. Test the actual operator-selected row again
before restoring it. The tests use SQLite and a controlled display clock.

Repeated the 1 → 13 → 6 walk on a built CLI in tmux, no colour,
80×24, 1,001 equal timestamps in a fresh operator home. Checked every
highlight and **More below** in Home and `chat resume` in both displays.
Home returned to its landing page. Standalone closed on Esc with exit 0.
The first harness tried to capture a frame after the standalone process
had exited. Repeated with a recorded exit status instead. The four test
projects stayed empty.

Replayed the sample's Esc transition on the corrected build in both
displays. The wait remained visible after the second Esc. There was
still no operator config. A later fresh Esc saved the skip and returned
to Home. No live services or personal homes participated.

The corrected workspace passed 28 verification tasks and seven builds.
The CLI recorded 36,566 passes and 84 skips. Test isolation, tools lint
and tools type checking passed. All 18 provenance and workload checks
passed, including collection from a clean source copy. Checked 141 secret
and 23 usage control locations and the relative documentation links.

### Step 5 · Cumulative review and separate security sitting

Two independent readers reviewed `98d69f4c1..c2ebde7c4`. The cumulative
review found two medium issues and one low. The security sitting found
two medium issues. Confirmed all five.

- A check finishing late could bring back superseded tools after a partial
  listing. The same race existed without an initial record. The ordering
  record in the [discovery cache](../../../reference/shared-core/mcp-integration.md#optional-discovery-display-index)
  preserves the exclusion across processes without retaining names. Test
  both cases, a tied start, recovery, full capacity and expiry. With
  six real processes in two isolated homes, the earlier process in each
  pair lost to the partial check. A third process in each home rejected
  a tie and published a strictly newer check. All writers in this test
  used the corrected code.
- A busy operator claim could leave both names and counts visible after
  contrary evidence. Withhold them locally and tell the operator when
  other windows might still show them. Review the actual check outcome
  separately from optional retention. Cover test, attachment and Search,
  cancellation and late failure. The shell tests hold a competing claim
  over retirement with a stored observation. Keep the existing JSON
  contract. Five cache regressions and eight receipt regressions failed
  before correction. Rechecked the cache and shell together, 31 passes.
- An unreadable choice or hidden ID looked like a withdrawal. Also a
  saved Auto choice could appear usable in Plan or without an active
  tool. Distinguish unknown membership, saved policy and effective
  eligibility per tool. The focused browser checks passed, 116 tests.
- Plain Help listed actions that required the interactive interface.
  Reproduced on the pinned menu, plain input and JSON. Corrected the
  description and tested the real dispatch routes, 288 passes.

At `c2ebde7c4` the export notice routing mutation had 229 passing cases,
one expected failure after mutation and 229 passes after restoration in
the isolated source copy. The developer sources were unchanged.

The first combined run rejected a shell command in a shared Help string.
Its later text check compared the revised expectation with the earlier
loaded module. Kept the guidance about the interactive action and removed
the shell pointer. All 332 focused cases passed together. All 18 workload
and provenance checks passed on the combined sources.
The clean rerun passed 28 workspace checks and seven builds. CLI had
36,583 passes and 84 skips. All control locations and case counts matched.
Rechecked local links and changed anchors.

### Step 5 · Second cumulative review

Two independent readers reviewed `98d69f4c1..f2d31401e`. Both identified
one issue in the browser. The defensive review accepted the controls
and rated it low for display consistency. The cumulative reviewer found
a measurable stall. Treat it as medium for the [single read requirement](access.md).
Reading the active tool set rechecks local decisions for all servers.
Doing so per tool could mix results and hold up input. Capture one set
on each refresh. Keep the independent check at dispatch.

Replaced the stub callback with the production projection and a counting
registry getter. Two reads of two tools caused four registry reads.
After correction there were two and all 81 cases passed.
The reviewer and implementer measured a synthetic network registration
with real local permission and discovery stores, with no remote calls.
Each row below reports one implementer run of the management projection
in Ask mode. These are elapsed samples, excluding rendering.

| Tools | Per-tool reads | One read | Returned |
|---:|---:|---:|---:|
| 12 | 45 ms | 10 ms | 12 |
| 64 | 183 ms | 19 ms | 64 |
| 128 | 336 ms | 15 ms | 128 |
| 256 | 724 ms | 26 ms | 256 |

The reviewer's independent replay at 256 tools went from 791 ms to 28 ms.
Both paths returned the same counts.

The full dependency test caught the first placement of the snapshot
helper loading review code at chat startup. Moved it into a leaf with
a type-only import. All 199 focused checks passed. The final replay
during workspace testing gave 1,267 ms versus 36 ms for 256 tools and
again showed one registry read. The timings varied with system load.
Corrected the cumulative reviewer's low finding in the mode reference
as well. The one-key Auto example assumes a current acceptance.
No security finding required a change to authorization.

The stable rerun passed all 28 workspace checks and seven builds.
CLI had 36,583 passes and 84 skips. Local links, changed anchors,
control sites and pinned case counts checked.

### Step 5 · Final cumulative and security reviews

Two fresh reviewers accepted `98d69f4c1..87979ab27`. No blocker, high or
medium finding. The separate security sitting found no low issue either
and reported 389 passing cases in 17 local suites. It checked custody,
authorization, consent, exposure, accounting, connection checks, persistence
and disclosure. The cumulative reviewer checked integrated product behaviour
and reported 827 passing CLI cases and 60 core cases. These focused runs
overlap the workspace suite.

Corrected the one low finding. Provider recovery explained Resume before
the way back to provider setup, and omitted the exit from a stand-alone
chat. Both host tests failed before the correction. Test authentication
and credit guidance in order, preserving the prior warning about drafts
when no saved conversation is available. The focused run passed 244 cases.

These are controlled local checks. They do not qualify external
participants, assistive technologies, other operating systems, live
accounts or production services. Keep those qualifications separate from
implementation acceptance in the [verification record](verification.md).

After the low correction, 28 workspace checks and seven builds passed.
The CLI recorded 36,583 passes and 84 skips. Pinned case counts matched.
Checked the 164 control locations, local links and changed anchors.

## Step 6 · Saved chats and titles

### Pre-implementation review and sequence

Three independent readings compared units 10.5 and 10.7a–b with
[ADR-0232](../../../decisions/0232-delete-selected-chats-with-a-recoverable-record.md),
[ADR-0243](../../../decisions/0243-keep-chat-names-separate-from-workflow-identity.md)
and [ADR-0244](../../../decisions/0244-generate-chat-titles-on-the-selected-connection.md).
The first-use and withdrawal amendments are part of the accepted decisions.
Use the existing authorities. Keep the following cases in the implementation
and review.

1. **Stored names and first use.** Reproduce the legacy cut, turn flush and
   file races before changing persistence. Validate complete user text before
   clipping. Keep the candidate separate from the expanded request, the
   rendered transcript and Notes quoting. Test both ordinary creation and
   the session usage writer. A migrated null fixes the ID fallback. A new
   null may still be undecided. A preview locks neither. Check the reviewed
   source and complete project ownership before publication. A later rename
   cannot change the export mapping. Guard the shell's narrow write under
   the existing usage and model selection checks.
2. **Recoverable removal.** Use the same effective label in the review,
   recheck the canonical working directory against its index, and bind
   each member to its current removal. Verify no archive, stale restore or
   old grant can recover access. Cover independent writer claims, closing
   sessions, retained drafts, paused queues, unacknowledged charges and
   unsettled effects. Recheck changes outside the history database too.
   Measure the bulk path, perform no selection scan on each keystroke,
   and invalidate stale Home rows and exit hints after commit. Check the
   supported older reader on an isolated copy. Keep accounting available.
3. **Local journeys.** Resolve the same safe name before paging, filtering,
   showing JSON and rechecking a Resume selection. Use stable references
   for collisions even across pages. Verify the editor and review routes
   in both chat hosts and the standalone picker with no provider. Preserve
   drafts, queues, attachments and input ownership. Exercise Q15, Q30 and
   Q31 before connecting the optional request.
4. **Optional requests.** Qualify a concrete connection and host with the
   independent purpose, exact recipient, bounded input and raw and
   normalized credential checks. Prove foreground priority at both the
   engine slot and transport capacity. Separate proven unsent contention
   from durable failure, including at the budget boundary. Test a late
   charge between a fallback reply and its commit. It may update the root
   cost but cannot become the reply's model or move the session in history.
5. **Control and withdrawal.** Use process-limited account proof, a private
   activation generation and a separate one-use suggestion review. Off
   permits a fresh suggestion. A later explicit stop or title reset
   invalidates prior authorization. Serialize the last send and publication
   checks against withdrawal, outside blocking keychain work. Test both
   orders, restarts, pending usage, cancellation, contention, unsupported
   routes and rollback under Q32 and Q33.

### Step 6a · Reproduction

In a private copy at `c2ebde7c4`, used the actual persister with scripted
turns and a migrated in-memory database. A general update changed a
greeting to an edit. The next successful task restored the greeting.
Usage revisions advanced together from 6 to 7 to 12. A direct SQL title
update advanced only the mutation revision to 13. The coverage reader
reported unverified usage. The same session serialized with two names
produced different workflow IDs. Two equal-prefix tasks collapsed to the
same label and a family emoji lost its join sequence at the cut.
Two calls to the attachment builder with the same file and prompt
included different frame IDs in the derived name.

Built the database and shared packages from the `v0.1.1` tag with local
workspace dependencies. On its original three-chat fixture, both the
list and full lookup worked. Ran current migrations twice and set the
pre-existing deletion timestamp for one chat on a disposable database.
The old reader omitted that chat from its list, direct lookup and full
lookup, used by resume and export. Its full lookup for *visible* rows
already fails because [migration 0009](../../../../packages/db/drizzle/0009_lonely_marauders.sql)
removed message-level counters. The immediate predecessor reader could
load both retained chats. This is a visibility control, not support for
downgrading a live operator home. Repeat with an actual reviewed removal
and restoration before acceptance.

### Step 6a · Local names and recoverable removal

**Scope.** [10.5](chat-history.md#105--manage-chat-history-from-settings)
and [10.7a](chat-titles.md#107a--local-and-editable-names) share saved
identity, selection and publication. This is one review boundary with
separate shared, database and CLI commits. Model requests have their own
review boundary in 6b. No external title service ran here.

**Corrections before the first committed review.** In private copies,
six export regressions reproduced across visible identity, first-use
locking and ownership. The picker, the live command and shell paths now
bind source, reviewed target and writer through publication. The
project path checks migrated ownership before exposing any proposed
destination. The explicit shell path preserves its sensitive-content
warning. The original title remains separate from the
[effective name](../../../reference/shared-core/database-schema.md#saved-names-and-deleted-chats).

Split input that began with `/re` and continued with a pasted
`name …` could run `/remember`. Sixteen composer checks failed initially.
The local route now owns the literal argument before skills, fuzzy matches,
attachment handling or recall. Nine display checks caught altered Unicode,
missing identity cues and an inconsistent comparison. Filtered discovery
validates its bounded matches and lookahead. A damaged candidate cannot
reveal a hidden spelling through a result or cursor. An unfiltered list
can still show Untitled. Native card and popup use one editor and a
separate measured save action.

Seven maintenance checks caught excess scans, nested transactions,
ambiguous project evidence, unsettled grants, mixed archive provenance,
deleted cursor order and changes during review. A real child exited by
SIGKILL after publication. Reopening and restoring only one member kept
the remaining members hidden. After migration, both the published
0.1.1 reader and its immediate pre-step counterpart saw three entries,
then one after a reviewed move of two, then two after partial restoration.
Neither reader loaded the hidden chat by ID. The previously noted
0.1.1 visible transcript incompatibility remains.

**Measurement.** On the development Mac, a disposable file-backed
project contained 1,001 settled chats with equal timestamps. The table
reports elapsed milliseconds, prepare calls on the history connection
and the peak sampled heap increase in KiB. The last column repeats the
timing with 1,001 existing private writer databases. Concurrent test load
makes these individual observations unsuitable as timing limits.

| Operation | ms with no prior writer files | Prepares | Heap KiB | ms with prior writer files |
|---|---:|---:|---:|---:|
| List twelve | 3.2 | 3 | 623 | 18.5 |
| Cancel during preview | 5.1 | 5 | 2,217 | 123.2 |
| Preview all | 32.7 | 37 | 2,060 | 1,125.7 |
| Publish move | 238.2 | 5,054 | 16,401 | 1,251.8 |
| Preview restore | 26.3 | 37 | 2,078 | 1,044.0 |
| Publish restore | 237.8 | 5,054 | 16,384 | 3,356.4 |

Peak sampled resident increase reached 19,040 KiB with no prior files.
Reading never creates a missing writer claim. The folder scan yields
between batches of 100. Final publication still pays the per-owner
coverage checks and a second writer check. Two alternate SQLite open
modes gave inconsistent results and were discarded. A separate 20,001-row
fixture with synthetic writer probes needed seven prepares and two probes
to review two explicit IDs. Its query plan used primary-key lookups.

**Terminal observations.** At 80×24 with NO_COLOR, on both Home and
`chat resume`, alternate and inline, type `fix`, cross two pages to
row 13 and use Ctrl+X, Down and Enter. An early Enter during the visible
wait did not act. After admission the editor preserved two internal
spaces. All four saves returned to page three, the same filtered row
and short reference. Reopening the databases confirmed revision two.
Six more controlled channel cases cover Actions and Ctrl+R on Home,
in hosted chat and in the standalone picker, including a rename out
of the search and no resume on a subsequent Enter. Both mounted chat
hosts preserve a mixed-width cursor and waiting work on Ctrl+X then r.
The two terminal renderers also moved and restored a chat from Home
Settings. An initial stale count behind the receipt led to an immediate
Home refresh. The repeat showed 1,001 → 1,000 → 1,001 and zero runs.
These are controlled observations. They do not establish independent
participant results or qualify other terminals.

**Controls.** The first whole-workspace run failed one pinned list of
Help keys. Its mounted behavior and the updated report fixture passed
on focused replay. Three new permanent list and Home cases raise the
usage inventory to 648 with the same 71 joined children. All 23 usage
and 141 secret mutations still have exactly one source site.

A further 80×24 replay used the production interactive driver with a
scripted provider in a disposable bundle. In alternate and inline modes
`/rename` saved a name with two internal spaces before any turn.
Ctrl+X then r opened that same spelling. Esc restored the current draft.
Each database had one user-owned name at revision one, zero messages and
no recorded usage. The first launcher selected a plain driver and the
next TSX harness lacked the JSX runtime. Only the subsequent packaged
interactive replay counts as this evidence.

The repeat passed 28 workspace tasks and seven builds. The CLI reported
36,734 passed and 84 skipped. The database suite passed 1,533. The
permanent workload lists 571 CLI and 77 shared or database cases.

### Step 6a · First review and corrections

Three fresh reviewers inspected `5cb8d373a..0a72b6850`. They requested
changes. The Home refresh issue appeared independently in two reports.
Counting it once gives one blocker, five high, ten medium and three low
findings.

1. **Sensitive names.** Synthetic provider credentials that the ordinary
   key detector recognized survived diagnostic masking. A full credential
   could enter the field and a clipped prefix could enter the permanent
   seed. Apply both checks to the bounded source before clipping and to the
   editor and display representations. A real prompt snapshot and six
   credential families or spellings cover the gap. A decomposed Hangul
   example also exceeded 512 bytes before NFC. Enforce the original and
   stored bounds.
2. **Project and file ownership.** A lexical alias into another project's
   subdirectory led the same relative preview to two different files.
   Require canonical project discovery to agree with the saved workspace.
   A second owner could arrive after review of a fixed identity.
   Compare bounded workflow and agent inventories around discovery and
   publication. Require an unambiguous stem and slug. Only the separately
   guarded target can change during placement. Keep the single script
   recovery attempt bound to the same source and directory. A fixed
   nonempty seed with no source could expose a hidden prefix. Refuse
   impossible metadata, including a conflicting original local name.
   Eight CLI and two database cases failed before correction. A further
   same-size agent edit exercises the catalog guard. The existing gap
   between a final filesystem check and the operating system's placement
   remains.
3. **Keyboard ownership.** A submit can hold the host before the engine
   marks a turn running. Check host activity on direct, split and bundled
   entry, and track reservations across the handler's serialized turn
   preflight. Queue controls remain available. Use a framed two-step
   popup for a live name. Both hosts now check the live descriptor and
   the overlay over a conversation. On the first focused run the former
   matrix fixture still expected zero overlays and a test tried a cleanup
   method absent from the Home controller. Corrected the harness and
   repeated the 40 focused cases successfully.
4. **Spelling, filter and receipt.** The old header projection rewrote
   punctuation, compatibility forms and emoji. Keep the verified spelling
   and store the host cut separately. A disappearing Actions hint made
   the rapid query `fix` stop after `f`. Give each filter editor one
   identity across loading and results. Require the current measured
   result for actions and selection. Preserve the cursor with the query.
   Retire receipts on navigation and offer an edit for an empty filter.
   A same-connection rename leaves SQLite's data version unchanged.
   Refresh Home and advance its own generation after saving.
5. **History integrity.** Share bounded display checks, including the
   filtered lookahead, and the batched unsettled-owner check for Archive
   and Chat history. Reject stale context updates on hidden owners.
   Count every removal membership before hiding rows. A simulated ignored
   insert in the second batch now rolls back the first. Seven database
   controls failed before correction. A failed Home refresh after a
   committed archive or restore now keeps its counts and reports how to
   refresh. The Maintenance index links to Chat history.
6. **Upgrade.** Two independent interruption probes preserved the old
   records. The permanent file-backed test installs through 0061, forces a
   collision at the final DDL statement, reopens, then applies migrations
   twice. The first fixture omitted the workspace from the session context,
   which the reader refused. With a consistent owner the test passed for
   both a null and a hidden old title, unchanged usage revisions and a
   clean foreign key check.

**Repeat on a terminal.** The corrected build in isolated 80×24 tmux
sessions with NO_COLOR showed `/rename` from chat with the Name and Review
steps, Tab to select the action and a separate Enter to save. Both
renderers preserved `Edit  draft` in the database and `draft 77` after
Esc, with revision one and no messages. A second replay used the packaged
Home entry with 1,001 rows. After typing `fix`, Left, Actions, Rename
and save, the filter showed the cursor before `x`. Inserting `!` yielded
`fi!x`. After Esc and Down the first recent row in both renderers read
`Item 0001 fix  Retry`. The first capture had only shown the collapsed
Home. Repeating with Down exposed the actual row.

**Integrated check.** The database passed 1,544 cases. The first
workspace run passed 27 of 28 tasks. A separate static backdrop suite
tried to read Rename's live popup geometry during test collection,
when no flow existed. Classify both live Mode and Rename frames by the
shared geometry function. The mounted matrix checks their backdrop with
a conversation behind the popup. The 1,044 chat matrix cases and all 38
standalone backdrop tests passed.

The repeat passed 28 workspace tasks and seven builds. CLI tests
reported 36,758 passed and 84 skipped. The permanent CLI workload
remains 571. All 23 usage and 141 secret control sites are unique.

### Step 6a · Second review and corrections

Three new reviewers examined `5cb8d373a..f86aed887`. They requested
changes for one high, eight medium and four low findings. Two reports
covered the same Home ambiguity and two covered the same gap in saved
export tests. Each counts once at the higher reported severity.

1. **Concurrent edits.** A writer that finished while the busy menu
   was open could replace the baseline for the retry. The new test
   reached the draft without showing the other writer's name. Compare
   again after retry and show the current value before adopting it.
   Require the comparison again if interrupted during review.
2. **History and ownership.** Stale calls to update a session, append
   a message, flush an incomplete turn, edit activity or change a model
   could change hidden content and leave a removed chat active. This
   was reproduced at the storage API. The sole-access check still
   excluded another live CLI connection at publication. Verify visibility
   inside each business transaction and check update counts. Keep the
   separate one-shot and settlement paths. Require the same single
   project field for name writes, export and maintenance. Roll back both
   session creation paths if a simulated ignored insert skips name
   initialization.
3. **Contended local save.** A competing immediate writer stalled the
   old editor for 5.2 seconds. Use zero wait only for the synchronous
   attempt to start this manual edit. Restore the prior timeout before
   invoking any owner check or on refusal. The two-connection test
   observes the actual admission setting, retry, ownership and preserved
   coverage. The combined seven-suite database run passed 180 cases.
4. **Finding a chat.** Keep the reference for repeated names and for
   prefixes shortened by capture or terminal width. Check the complete
   bounded recent list including rows outside the scroll window. Six
   mounted cases failed before correction. Reversed order, both glyph
   forms and surrounding Home tests passed after the change.
   When the selected chat no longer matches the filter, keep all
   surviving rows unselected and remove Enter from the legend until a
   fresh choice.
5. **Keyboard and display.** Resizing between Ctrl+X and r could put
   an r in the draft. Retain the offered letters while discarding that
   stale prefix. Test both hosts with and without waiting work. The
   first hosted fixture changed the screen size without notifying Home.
   Connecting its real resize subscription exercised both paths.
   Also require a derived label to fit the field's indivisible-cell
   check. A 453-byte Indic cluster had turned into a question mark.
   Five focused CLI suites passed 253 cases.
6. **Export.** A generated 2,212,771-character scaffold exceeded its own
   ownership reader. A listing that exhausted its aggregate budget
   could also miss a declared ID. Verify the serialized project file
   with the real reader before approval and publication. Require complete
   workflow and agent scans, and account for the resulting directory,
   file count, bytes and YAML tokens. A replacement earns back only its
   prior slot and charges. A separate shell destination keeps its own
   contract. Cover the final catalog slot, multibyte content and the
   temporary file and link during placement. The actual Actions flow
   now tests Esc, denial, approval before a measured frame, reported
   repeat, a changed transcript, deliberate approval, and return to the
   filtered selection on all three paths.

**Additional terminal controls.** Both 80×24 renderers displayed and
saved an 80-grapheme double-width name and an exactly 512-byte
emoji and CJK name. The review held the full spelling. A 490-byte
combining input with 280 UTF-16 units remained unsaved. Both a synthetic
provider-key shape and a name with a reserved menu separator were
hidden and left at revision zero.

**Repeat at 1,001 chats.** On `f86aed887`, apart from the whole
workspace test load, three independent file-backed runs with one
existing writer file per chat gave 8.5–10.8 ms for a page, 59–62 ms
for cancellation, 560–591 ms for a full preview and 663–692 ms
for publication, across move and restore. The page, preview and
publication prepared 3, 37 and 5,054 statements respectively on the
history connection. The highest sampled incremental heap was 18,448
KiB and RSS 11,408 KiB across those runs. An additional no-prior-claim
run took 2.1 ms for a page and 3.5 ms to cancel. These observations
include the native writer checks in elapsed time. The prepare counts
exclude other database handles. They are diagnostic samples on one
host, without a performance guarantee.

The corrected terminal replay additionally preserved `Ödeme 👩‍💻 ｗｉｄｅ ...`
through review and storage. With 1,001 identically named rows, the two
Home renderers showed the same distinct references for the first three.
Down moved the selection from the first reference to the second without
changing either label. These are controlled product checks. Independent
participant identification remains unmeasured.

**Validation.** All 28 workspace tasks and seven builds passed. The CLI
reported 36,779 passed and 84 skipped, the database 1,550 passed. The
permanent CLI workload remains 571 across 11 files. All 164 targeted
mutation sites remained unique.

#### Cumulative review · retry and legacy readback

The full independent review of `5cb8d373a..9e4c29b78` ran 558 cases
and found two medium issues and one low. The separate security sitting
ran 967 cases in 38 files and found none. Its additional real-store
check kept reserved, pending, uncertain, dependent and unposted spending
out of both maintenance selections. The recorded charge survived restore.

Reproduced all three findings before changing the code.

- After a rename left the filter, a transient first read consumed the
  bookmark. Enter to retry silently selected the surviving row. Keep the
  bookmark and rename notice for a successful read of that scope. A
  changed list requires an arrow before resume or Actions.
- An error on a later filter edit offered a retry but the selection
  guard swallowed Enter. Retry now precedes that guard and selects
  nothing by itself.
- The older project ownership scan parses every workflow. A historical
  fallback chain with two different attempt budgets for the same model
  could pass the marker check, publish and prevent the next scan. Apply
  the same parser before preview and publication for this path. Explicit
  shell export outside the catalog preserves both budgets for repair.
  A valid old chat can still export, rename and return to the same file.

The first workspace run caught one in-product message naming a shell
command. The corrected message explains that the chat is kept and the
file needs repair outside the catalog. The command stays in the
[export reference](../../../reference/contracts/agent-session-spec.md#export-to-workflow).
All 147 focused checks passed. Enforced package coverage on the unchanged
engine and stores passed with 13,896 tests, 13 skipped and 91.39% branch
coverage. Database sync, test isolation, engine dependencies and the
catalog contract also passed.

The corrected run passed 28 workspace tasks and seven builds. The CLI
reported 36,783 passed and 84 skipped. All 164 mutation anchors remained
unique and the permanent CLI cohort held at 571 cases. A separate
packaging check counted 269 runtime modules against the limit of 256.
The package check stays open for the CLI entry work in 6b. A disposable
build with three lazy command groups produced 249, passed 177 bootstrap
controls, 129 packaging controls and 399 command tests. The limit and
the offline provider definition boundary stay in force.

#### Step 6a · Final review

Two fresh independent sittings reviewed `5cb8d373a..b485b594b`.
The general reviewer passed 1,089 tests in 29 suites and a separate
file-backed run across two restarts. It preserved a Unicode rename and
filter, removed thirteen chats in one project, restored one, reproduced
the same export bytes and passed foreign-key checks. The security
reviewer passed 2,043 tests in 57 files, with three Windows checks skipped.
Neither found a blocker, high or medium issue. Security found no low.

The general review's one low reproduced with both arrows. At a single
row, the picker discarded the rename notice internally but did not
redraw its Actions and Rename hints. Both tests failed before the fix.
Publish only when an edge key actually dismisses a receipt. The next
key at the same edge causes no extra redraw. All 90 focused cases passed.
The final run passed all 28 workspace tasks and seven builds. The CLI
reported 36,785 passed and 84 skipped. The permanent CLI cohort stayed
at 571. The code reviews close 6a with the external qualifications
recorded above still separate.

### Step 6b · Connection and accounting review

**Design before implementation.** Reviewed the actual admission path,
the selected model and the usage owner in separate sittings. A model
can be selected by the project. A chat connection alone cannot supply
operator intent. An effective override or signed price can supersede
a local declaration. A process-local connection ID cannot be passed to
a second resolver as proof. The provider and usage writers both retry,
even on connections with zero SQLite timeout. Reusing the chat money
queue would block the foreground and turn a skipped optional attempt
into a session failure. Pending acknowledgements from two producers
can arrive in a different order from their durable ordinals.

[ADR-0249](../../../decisions/0249-use-one-cli-child-per-title-attempt-for-accounting.md)
keeps dispatch and publication with the live CLI and blocking settlement
with a dedicated receipt owner. The package rejects worker loaders.
The first design covered an ordinary exit. Independent host and safety
reviews required evidence against takeover after a crash, the physical
database identity at handoff, a private startup channel, bounded drain
with ownership through actual closure, lost preparation acknowledgements
and both durable records even at zero tariff. Both reviewed the revision.
A drain deadline cannot promise that a native write returned. Hold the
second claim through closure and check it during maintenance as well.

**Delivery order.** Keep the command groups lazy for both dispatchers
and preserve offline provider definitions. Start with closed purposes,
activation, bounded input and the one-shot tool-free engine request.
Prove a separate slot and independently verified exact route before
enabling any UI. Bind attempted usage, reserves and settlement to the
original invocation. Recheck the additional token numerator and root
limits without moving history. Exercise contention, death, duplicate
receipts and late settlement. Finally wire withdrawal, new-chat timing
and the one-use live review. Prove both hosts and the two renderer
paths under Q32 and Q33.

**Local model preflight.** A disposable loopback-only Ollama process
served the installed Devstral 24B model with cloud disabled. Used only
synthetic tasks. Six English and Turkish pairs shared a release-planning
prefix and differed in subject after character 40. Added one short task
and one change of subject per language. Measured requests directly on
the local Chat Completions route. No production authority or chat history
in this experiment.

One candidate asked for the reference first and invented issue numbers.
Others split a topic change into multiple lines. Reject both outcomes.
With the final candidate, temperature zero and the 128-token cap, 15 of
16 tasks kept the exact target reference. One used “token refresh”
instead of the literal code symbol. All 12 long prefix baselines omitted
the reference, while the candidate kept 11. Both topic changes chose the
latest issue. The language matched in all 16. One Turkish title omitted
which value was lost. No invented issues or claims of completed work.
Six held-out tasks with different references, including another change
of subject per language, kept all six references. All 22 responses
stopped normally, at most 54 characters and 18 output tokens. The first
16 warm calls took a median of 490.5 ms, maximum 776 ms. The held-out
six took a median of 518 ms, maximum 693 ms. Direct observations on this
machine do not qualify CLI cancellation, deadline or participant results.

**Packaging prerequisite.** Both dispatchers now load the same three
command groups after selection. Kept key and account operations apart
from route checks. A wider trial pulled keychain and MCP modules into
provider checks. Rejected it. The chosen grouping kept the bootstrap
at 67 KiB of statically reachable JS and kept the offline definition
commands separate. MCP secret management now loads the shared management
code, including the child process import, without running a server.
The main build has 249 runtime files against the unchanged ceiling of
256 and 18 declared external dependencies. All 28 workspace tasks and
seven builds passed with 36,785 CLI tests passing and 84 skipped. The
compiled CLI passed 177 bootstrap controls and both package suites
passed 129 checks. Repeat on the final bundle with title accounting.

**B1.** The authority schema is versioned and closed. The same
provenance checks precede local and optional excerpts. The newest three
eligible submissions share one 2 KiB allowance, fitted newest first on
grapheme boundaries. Validate the combined excerpt as well. The engine
uses its own prompt, 128 output tokens at most and no credential resolver
for a qualified keyless connection. The host still owes the full scope,
budget and monotonic checks. It supplies a dedicated receipt owner.

Reproduced the absent transport qualification, a response under an
unexpected credential and six missing engine behaviours before the
corresponding changes. The adapter now withholds even an ordinary reply
if a key was attached on a keyless one-shot call. A partial receipt
stays partial. A delayed title yielded to an immediate foreground review.
Only the fixed instruction and one user excerpt reached the controlled
transport. A copied provider, a different model, an invented issue,
a hidden line, truncation and a repeated confirmation failed closed.

All 28 workspace tasks ran without cache and passed. Seven builds passed.
Shared reported 2,060 passed, LLM 3,100 and core 6,785. The CLI reported
36,785 passed and 84 skipped. The compiled closure remained at 249
runtime files. This stage alone enables no live requests.

**Additional B1 review and B2.** The early foundation reviewer reproduced
the lost late receipt and the caller-owned address and input changes.
The review process stopped before a final verdict. It does not count as
either full acceptance round. Captured the approved values and preserved
write failures across cancellation, including those already consumed by a
turn drain. The delayed response now reports its 24 input and four output
tokens after the reviewer took priority. The late response reader bounds
bytes, chunks and time. A broken listener cannot keep the next title busy.
A cut through a ticket no longer approves a different issue number.

Migration 0063 stores private activation and two bounded purpose counters.
The same transaction controls session coverage, price and token totals.
A forecast cannot publish a name. Both authoritative ledgers must agree.
A historical chat without proof of coverage cannot spend under a token
cap. Fixed the historical registry rewind fixture after two failures.
Replayed the new migration twice after injecting a late DDL failure and
checking the rollback. The committed schema sync check passed.

The CLI now has a private accounting child in its existing executable.
The first process test exposed an indefinite wait for a stdio close
notification on an IPC-only exit. Join the actual process exit and cover
a failed spawn as well. Five protocol checks passed both against source
and the compiled entry, which also refused the private flag without a
parent. The source suite then passed all eleven cases. They include an
approved local loopback chat, a Stop after preparation, unavailable
policy, a missing receipt, real competing SQLite writers, and a lost IPC
connection. The 25 ms timer ran within the 220 ms test bound during
both delayed and failed settlement. This checks the parent event loop.
Terminal latency still requires a separate measurement.

The full workspace passed 28 tasks and seven builds. The CLI reported
36,797 passed and 84 skipped. The package closure has 250 outputs and
18 declared external dependencies. The private candidate passed 177
compiled bootstrap checks. Recheck on the integrated head. No UI can
yet activate an automatic request at this boundary.

### Step 6b · Live controls, accounting and terminal evidence

macOS arm64, Node 22.23.1, built CLI, 80×24 tmux with colour disabled.
All tests used disposable local homes and synthetic messages. The
eligible route is a reviewed keyless loopback chat model with local
execution, effective zero price and room for foreground work. The
operator activates a particular reviewed deployment in one process.
Re-resolving it can create another adapter. Bind the activation to
the reviewed revisions and each attempt to the live adapter separately.
Freeze the displayed recipient before comparing it on confirmation.
An alias of the original mutable target failed the changed-connection
test before that correction.

**Q32 and H3.** Home and both chat surfaces use a fully read report
followed by a fresh guarded Ctrl+Y. The first keyboard fixture showed
that the report had disabled its own review action. A real terminal
revealed that the key for suggestions could fall off the legend. Show
the action in the body too and exercise the actual popup in the golden.
The normal preference preview now identifies the separate title reset.

- On Home, enable, start a new chat and send a Turkish VAT task. The
  loopback fixture received a foreground request and one non-streamed
  two-message naming request limited to 128 output tokens. The model
  name replaced revision one. In the live editor add a draft suffix,
  use Ctrl+G and confirm once. The result stayed a suggestion. Esc
  recovered the suffix. The stored revision was still two.
- In standalone `chat` turn it on inside the already-open conversation.
  The first task kept the local name and caused no title request. Use
  `/clear` and confirm a new chat. The second task had a creation
  generation and produced one automatic request.
- Start a second Home on the same explicit operator file. It shows
  Off and offers withdrawal of the earlier grant. Hold a response
  after the first process hands off its request. Stop from the second
  process. The first kept the local name and recorded incomplete
  usage for the in-flight call. No replay. Enable again from the
  second process. Hold an immediate SQLite lock while the first
  attempts withdrawal. It showed Stop unconfirmed and the grant
  survived. Release, reopen and reset. Confirmed the retired grant
  in the shared database. The file bytes, including an unrelated comment,
  were unchanged.

**Q33 and H4.** A real terminal run initially ended with an unresolved
pending record. The parent checked that the title invocation had
ordinal one. That number belongs to the whole root session. Four
controlled tests failed after inserting a real preceding cost. Accept
the schema-checked ledger ordinal and still require the original
dispatch, round zero and chain attempt one. All four passed after
that change.

A held writer at suggestion admission left the count unchanged after
more than five seconds. No new request or receipt appeared. Holding
the writer during settlement exposed a second failure. The private
writer exhausted its zero-wait retries even with complete usage already
in hand. Keep no-wait preparation. After acquiring the receipt only the
dedicated child uses a 1,250 ms SQLite busy timeout with the existing
bounded retry policy. Allow eight seconds for a settlement acknowledgement.
The send and publication clock still expires at five seconds. A new
test failed before the correction and passed after it. The lost-writer
case still preserves pending evidence and reports the failure.

Repeat on a terminal with a second process holding the writer for
5.45 seconds after returning the measured bill. The draft remained
editable. Settlement recorded 24 input and four output tokens, the
session total rose from 28 to 56 and the local name stayed at revision
one. The data below time 30 consecutive single-character inputs on the
same host using one persistent tmux control connection, from submission
to an observed pane containing the entire expected prefix.

| Input condition | Median ms | p95 ms | Maximum ms | Missing |
|---|---:|---:|---:|---:|
| Previous CLI with migration 0062 | 42.6 | 84.0 | 84.4 | 0 |
| New CLI during the write lock | 42.9 | 85.9 | 86.4 | 0 |
| New CLI after settlement | 43.2 | 85.8 | 90.4 | 0 |

An initial probe launched a tmux client for every read. Its respective
p95 values were 99.2, 102.5 and 20.7 ms. It also held the writer for
the whole sample **plus** 5.38 seconds, exhausting retries and leaving
the unresolved receipt. Use the fixed-duration lock and one connected
observer above to separate typing from process startup. These are local
measurements under a concurrent test workload.

**H5, M1 and M6.** On the completed three-call journey, `/cost` showed
28 saved chat tokens, 84 including titles, and the two 24+4 subsets.
With a limit of 28, the saved turn exactly reached the limit. Automatic
naming and two separately confirmed suggestions produced zero additional
requests. With 57, the first title brought the combined count to 56.
The first suggestion brought it to 84. The second suggestion produced
no send. Each run explicitly turned titles off. The default and explicit
operator files retained their original bytes. After quiescence, copy the
databases, use the previous 0062 CLI for `chat-list --json`, then use
0063 against the same copies. Both returned one chat. The activation,
name, session including seed, purpose rows and costs compared equal.
Neither reader revived a grant. This qualifies that read path only.

**Q32 and H6.** A local Devstral 24B run on the reviewed transport
returned `KDV hesabı yanlış, #421` through the built CLI. The naming
receipt settled at 135+14. The ordinary streaming response lacked
complete usage, correctly leaving overall coverage incomplete. Keep
that distinction visible even when the saved counter is zero.
Separately, send paired English and Turkish tasks to the same local
model with the exact naming instruction, including six pairs with a
shared prefix in each language, two short tasks and two changes of
topic. All 16 stopped normally. The six shared prefixes per language
gave identical 40-character beginnings within each language. The
generated texts distinguished all six subjects in each language.
Fifteen of 16 kept the requested symbol or reference. The English
refresh task omitted `refreshToken`. Both changes of topic kept the
later issue number. I observed no wrong-language response or invented
completion claim. Some Turkish phrases were terse. This is a review
of outputs, not a participant study. The route attaches no credentials.
The earlier adapter checks cover rejected credential-bearing responses.
Paid and credentialed routes remain ineligible.

The combined toolchain passed all 28 tasks and seven builds. The CLI
reported 36,805 passed and 84 skipped. All 23 usage and 141 secret
mutation targets remain unique. The legend inventory initially refused
two hand-written key hints. Corrected the prompt, moved the key into the
shared renderer and added a full framed recording. The bundle closure
has 251 modules and 18 external dependencies. My first bootstrap check
overlapped a rebuild of the same output directory and missed a runtime
chunk in the load-failure fixture. On the stable build all 177 records
passed, including the two load failures in both output modes.

### Step 6b · First independent review

Three reviewers covered the live controls, the provider and engine,
and the ledger from `4eed79252` through `a6c266354`. Several findings
overlapped at cancellation, consent and accounting boundaries.

- With the production timer and work owner a synthetic 10 ms cancellation
  followed by a native result at 150 ms closed with unknown usage. Without
  the timer the same transport reported 24 input and four output tokens.
  Join the retained title operation independently of the editor, with a
  bounded drain. Both variants now close with that single result. Cancel
  before transport and both variants release the reservation with no call,
  failure or unknown usage. Respect a lower agent output cap, including
  the six-token regression case.
- At admission and dispatch compare bounded totals on each binding axis,
  including independently recorded foreground and title usage. A managed
  session with 12 input and three output tokens absent from the observed
  totals previously passed. Repeat the policy comparison at actual handoff.
  Changes to either ceiling, a changed generation, an ineligible connection
  or enabled native HTTP diagnostics now close the path. Use the same
  comparison in the report. Keep unknown cost distinct from missing tokens.
- On this case-insensitive volume two processes addressed an existing
  operator file by different case spellings. Checked canonical target and
  file identity again, including at dispatch. Stopping the first process's
  pending request from the second kept the local name. The dispatched
  request closed once with incomplete usage. Re-enabling, failing Stop
  under writer contention and retrying Stop preserved the source bytes.
- With a 5.3 s writer lock, Esc on an approved suggestion previously left
  the busy screen at 480 ms and dropped the letters typed next. The editor
  now accepts `draft kept` during settlement and keeps it after release.
  The ledger settled once. The local name stayed intact. The work owner
  still covers the outstanding request. A discarded answer cannot apply.
- Check the full prompt fits even if a single grapheme exceeds its column.
  Rejected clipped selector and approval fixtures. Reject modified
  confirmation chords, preserve the exact operator target, refresh a
  filtered Settings view and shorten Stop feedback for 80 columns.
  With the alternate screen disabled on Home and standalone, a successful
  automatic name change now announces the way to review it. Checked both
  directly and behind the existing export tip at 80 by 24 without color.
  The tip remains readable until the next input, then the queued notice
  appears. Each case produced one settled request.
- Preserve Turkish acknowledgement matching and avoid cutting a small
  number sign and its digits into a plausible different issue number.
  The shared, core, database and CLI cases include the observed failures.

Additional terminal checks on the first implementation covered a greeting,
the first eligible task and a change of subject. With automatic naming Off,
cancelling a review cost nothing. Approving one suggestion, using it and
saving made the name user-owned through the next turn. With automatic
naming On, a new foreground turn or a 5.3 s model delay retained the
prior name, recorded one incomplete request and caused no replay. The
next ordinary turn succeeded. All terminal runs used temporary homes
and a controlled local endpoint.

After corrections the combined gate passed 28 of 28 tasks and all seven
builds. The CLI ran 36,817 passing tests with 84 skipped. The permanent
CLI usage controls still account for 571 tests. The secret mutation
inventory matches the run.

### Step 6b · Second independent review

Three fresh reviewers covered the cumulative change through `14fe20efa`.
They returned one high, seven medium and three low findings. Confirmed
the high finding with a migrated database and the medium findings with
the recorded host, wire and projection checks. The controls below also
cover the three low findings.

1. Retiring an incomplete suggestion left the cumulative unknown count
   at one. A later suggestion could spend and settle successfully but
   its publication check still failed. Now check the exact linked receipt,
   zero-rate route and current, verified settlement. The new test refuses
   before acknowledgement, allows the verified suggestion, rejects the
   stale invocation and retains one unknown. A binding token cap still
   prevents a new attempt while the unknown remains.
2. An admitted deployment with a 64-token maximum previously refused the
   128-token request before transport. The qualified adapter now supplies
   its ceiling for the quote. The installed loopback fixture received 64.
   The higher-cap control still received 128.
3. Cancelling after 10 ms with a 3.3 s response exposed a premature end
   to the receipt owner. The three-second wait from the first correction
   covered neither the full request lifetime nor a delayed unsent receipt.
   Join the retained producer while alive. Observe the existing accounting
   child's exit as the writer boundary. Both with and without the production
   timer, cancellation before handoff released the reservation with zero
   calls. After handoff the charge settled once at 24 input and four output
   tokens. No publication or durability failure in either case.
4. In a real terminal, hold the greeting, queue `Fix CI` and type a third
   draft. Both hosts dispatched an unwanted title after the queued turn.
   Read the live editor, attachments, pending file reads and keyboard owner
   on automatic admission. The corrected traces kept the third draft and
   sent exactly two chat requests. Both empty-editor controls also sent
   one title. A deliberate suggestion over a draft still works.
5. Recheck the complete review label after host filtering. The old
   projections could collapse `ctrl-y.toml` and `ctrl-n.toml`, hide spaces
   at a model wrap or leave a bare answer chord. Encode significant spaces
   and refuse ambiguous identities. Keep Stop available. Resizing a
   suggestion review now returns to the editor. Keep worker deliveries
   queued while editing, recheck the inbox on exit and give an intervening
   foreground decision the keyboard immediately.
6. Prevent a clipped `issue 441` from becoming `issue 44` and check bare
   numeric runs against the normalized excerpt. Reject a Markdown link
   definition. Require title purposes to identify root session invocations.
   Reject attribution to workflows, delegated costs or a media submission.
7. At a 28-token session limit a controlled terminal received one
   foreground reply at exactly 24 plus four. Confirming the suggestion
   reported the limit locally and kept the editor. No title request or
   pending title receipt appeared. With no cap the one approved suggestion
   reached the editor. Use followed by Save made the name user-owned
   through the next message. A response discarded after dispatch now has
   a separate usage warning.

At 80 by 24 on Home I reduced the terminal to 48 by 9 during the
suggestion chord, restored it and waited past the lockout. The editor
kept the exact draft. Ctrl+Y did not send. An initial full run found
an unbound end callback in the surface matrix. Restored the standalone
callback signature and reran. All 28 checks and seven builds passed,
including 36,823 passing CLI tests and 84 skipped. The built CLI has
251 outputs, 1,174 source inputs and 18 external dependencies. Both
mutation inventories still resolve at their intended source sites.

### Step 6b · First cumulative D64 review

The independent general review of `4eed79252..9c7d09a3a` found one
medium and one low. The separate security review found no blocking,
high, medium or low issues. Its checks included the attempt ceiling,
private process boundary, spending receipts and terminal controls.
The package coverage run at that head passed 520 files with 13,943
tests passing and 13 skipped, 93.91% lines and 91.34% branches.
All 177 compiled CLI bootstrap checks passed.

- In Settings a failed Stop and a failed subsequent read used to
  show Off. Reproduced with an active grant. The new state reads
  Unconfirmed and offers a read-only retry. Recovery shows On until
  a separate deliberate Stop succeeds. A different active account
  has an earlier permission to stop. Four focused checks passed.
- In Rename, moving left and cancelling a suggestion used to move
  the insertion point to the end. Four failing examples now pass in
  the 286-test field and channel run. On the built CLI in an 80 by 24
  terminal I entered `A B`, `İş B`, `👩‍💻B` and `ÖB` (combining mark),
  pressed Left, Ctrl+G and Escape and typed `x`. It landed immediately
  before `B` each time. There was one original chat request, zero
  title requests and no title receipts.

After both corrections all 28 checks and seven builds passed. The CLI
ran 36,828 passing tests with 84 skipped. The observed inventory still
matches the 571 permanent CLI usage tests and the secret control counts.

### Step 6b · Second cumulative D64 review

The new general review of `4eed79252..0b0c6bec6` found one medium.
The separate security review returned zero at every severity.
Independent offline checks included permission replacement, a late
17-input and four-output receipt, duplicate rejection, a 21-token
ceiling and the private child switch without IPC.

A generated name containing a no-break space could pass validation
and replace an edit, then fail to restore in the native field.
Reproduced in both the editor projection and the loopback request test.
Moved the native character rule into the shared field renderer.
The title projection now applies it at validation, including before
automatic publication and before offering a replacement. Five spacing
variants are refused. An ordinary space and the existing literal
Unicode controls pass. All 317 focused tests passed.

In the built Home chat I used a temporary keyless loopback connection,
enabled automatic titles, greeted the agent and entered `Fix VAT #421`.
I returned the same words with U+00A0 after Fix, once automatically
and once on an approved suggestion. The name stayed local at revision
one. The rejected suggestion kept the draft `İş B`. After Left before
the request, typing `x` afterwards gave `İş xB`. Each title attempt
settled separately at 24 input and four output tokens with no unknown
calls. No address, key or title text entered the accounting channel.

All 28 checks and seven builds passed with 36,830 passing CLI tests
and 84 skipped. The 571 usage tests and secret mutation counts match.

### Step 6b · Third cumulative D64 review

The general review of `4eed79252..71d53157d` found one medium and one
low. The separate security review reported zero at each severity and
111 targeted test executions, including SQLite contention, spacing
and the compiled internal entry without its parent.

1. Nested brackets and escaped closing brackets let an image or link
   replace the local name. The shared parser and actual publication
   both accepted a Markdown image with nested brackets. Inspect
   delimiters over the bounded line without resolving links. Exercise
   nested, escaped, reference, full-width and wrapped forms alongside
   ordinary bracketed names and literal manual edits. Rejection leaves
   the acknowledged publication available for a valid name. The nine
   shared title tests and fourteen database title tests passed.
2. On a host without UID evidence or a compiled entry, permission cannot
   be established. The Settings test previously saw Unconfirmed.
   Explain Unavailable through the existing reason view and point to
   local rename. Leave a real failed read unconfirmed with a read-only
   retry. Both controls passed. Updated the [operator reference](../../../reference/cli/settings.md#automatic-chat-titles).
   The capability branch was simulated. Windows qualification stays
   separate.

All 28 checks passed without cache reuse. All seven builds passed.
The CLI ran 36,831 passing tests with 84 skipped. The usage controls
and secret mutation counts match the observed inventory.

### Step 6b · Fourth cumulative D64 review

The general review of `4eed79252..b5bf284b9` found one medium.
The separate security sitting returned zero at all levels and passed
837 focused tests. Its offline checks included process takeover,
contention, diagnostics refusal and a retired generation.

The package coverage gate passed 520 files, 13,944 tests passing
and 13 skipped. Coverage was 93.91% for lines and 91.35% for branches.
The first bootstrap run failed to observe the compiled entry. Its
modification time matched the second of the failure. I did not
establish which process rewrote it. Rebuilt the CLI in isolation and
verified the same entry inode and timestamp before and after all
177 passing bootstrap controls. The bundle closure passed with 251
outputs, 1,174 inputs and 18 declared external dependencies.

With the same incomplete foreground receipt a USD warning alone
prevented a title call. The existing root accounting owner correctly
distinguished the warning. Use the same binding-cost decision at both
checkpoints. Keep the live policy read, the root governor, the verified
zero-price requirement and every token check. Of three new loopback
cases only warn alone failed before correction. All three then passed.

In three fresh Home terminals with a compiled CLI I simulated an
ordinary streaming reply without usage and a complete 24-input,
four-output title response. Each run enabled automatic titles and then
approved one suggestion. With a $1 warning and no token cap both title
requests settled separately. With a $1 hard cap, or the same warning
and a 1,000-token cap, the server saw only the foreground request.
The local name remained at revision one and there were no title receipts.

The correction passed all 28 checks and seven builds. CLI totals were
36,834 passing and 84 skipped. The 571 usage controls and secret control
counts still match.

### Step 6b · Fifth cumulative D64 review

The general reviewer of `4eed79252..e672474cc` returned zero findings
at all levels. Independent checks included 36 spending configurations,
60 excerpt boundaries, overlapping claims on a migrated database,
late settlement after Stop, manual naming and the 30/31-token boundary.

The separate security reviewer passed 689 focused tests and found one
medium. Provider keys and credentials in query strings were already
filtered. A plain assignment to a password, token or secret passed the
additional model request's excerpt and the local and generated name
checks. It could also appear in the header and list. Four controlled
examples including a compatibility spelling reproduced the issue.

Use the core's existing `secretShapedRanges` alongside the CLI checks
on the complete source before clipping, on the normalized forms and
on title display. All four controls then passed, including a late
assignment beyond both title limits and a clean password rotation
task. Added a check for zero automatic jobs and an unchanged suggestion
preview after an ineligible submission. The focused seven files passed
95 tests before the additional live assertions. The full title channel
then passed all 27 tests including those assertions.

An indicative timing sample on the same Mac during the full suite
used 25 repetitions after two warm-ups. Median/p95 for both the
excerpt and seed was 0.34/0.42 ms on a short task, 15.51/32.16 ms
on 16,380 clean characters and 0.76/0.97 ms on a similarly long
task ending in a sensitive assignment. Checking 100 display labels
took 8.12/10.15 ms. This is a local observation under load.

Passed all 28 lint, type and test tasks and seven build tasks.
CLI passed 36,838 with 84 skipped. Bootstrap passed all 177 controls.
Closure remained at 251 outputs, 1,174 inputs and 18 declared
external dependencies. The 571 pinned CLI cases are unchanged.

### Step 6b · Sixth cumulative D64 review

The general and security reviewers of `4eed79252..2e0749d04` independently
reported the same medium export finding. Security identified a second
medium on restoration. Neither reported any other findings. Checks
included 340 excerpt boundaries and a twice-migrated ledger for the
general review. The security reviewer passed 916 focused tests and
verified the effect on real 0062-compatible seeds in disposable data.

Three synthetic titles newly withheld from display were accepted for
project export. The slug could reveal part of the original value, even
after a rename. Check the locked text against the current title display
policy before slug creation. Verify the same refusal on preview and
direct write before and after a rename. The deliberate shell export
keeps its independently checked ID, sensitive-content warning and private
file content. All three reproductions then passed, as did all 237 tests
in the 13-file export slice.

A structurally valid name written by an older version could prevent a
whole Deleted page from being restored. The default maintenance reader
still refuses a rejected name. Home can present a valid but withheld
row by its distinct reference without a label or clipping marker.
Filtered rows and lookahead cannot reveal a hidden match. Malformed
records and changed selections still fail. Verified the initial refusal
and then passed all 33 archive tests. Both Home renderers restored the
private and ordinary chats together. A first isolated fixture missed
a newer field helper. After syncing its source and package inputs,
the 112 name, maintenance and identity controls passed.

I took the restored row through the resume handoff. Both modes refused
it because the picker compared an omitted display label to the stored
text. Compare the live display projection at both ends, keeping the
exact owner, directory, update time and name revision. An intervening
rename must still refuse. Both failures then cleared and all 36
maintenance popup tests passed.

In two temporary Homes I started the compiled CLI in 80 by 24 terminals,
one per renderer. Both showed Untitled beside a distinct ordinary name.
The same reference appeared before and after moving the private chat to
Deleted. Reviewed and restored just that chat. None of the nine sampled
frames in either session showed the credential-shaped label.

The project-export run passed. A combined run that started before
the resume correction reported the two selection failures and no
others. Repeated the complete group after the fix. Passed all 28
lint, type and test tasks plus seven builds. CLI passed 36,843 cases
with 84 skipped and DB passed 1,565. The 571 pinned CLI cases remain
unchanged. Bootstrap passed 177 controls and the closure check counted
251 outputs, 1,174 inputs and 18 declared external dependencies.

### Step 6b · Seventh cumulative D64 review

The enforced package coverage run passed 520 files and 13,945 tests
with 13 skips. Lines were 93.91%, branches 91.36% and functions 95.51%.

Both reviewers of `4eed79252..b83a2eb49` reported one medium on
the same search path and no other issues. Security passed 961 cases
and tested 105 credential-shaped placements. General review checked
45 accounting scenarios and 972 numeric clipping cases.

The SQL match on an older private label could block a safe result
sharing its prefix, even through the lookahead. It also produced an
error where an unmatched search returned nothing. Both DB tests
reproduced the refusal. Now the CLI readers skip a structurally valid
withheld match before counting the visible page and lookahead. The
internal keyset and the public cursor advance independently inside a
single read snapshot. Keep the original damaged-record refusal.

Passed the 48 DB discovery and archive tests, including forward and
backward selection across 105 withheld rows. The 156 tests covering
both picker scopes, history, paths and Resume passed. An independent
check on the correction used 1,001 tied timestamps, 992 withheld names
and page sizes 1, 6, 20 and 100. Each traversal returned the permitted
rows exactly once and no match on a private fragment.

For a separate timing check I used a migrated in-memory database with
2,001 tied rows in the CLI. Half of the names were newly private.
After one warm-up, ten reads of a six-row page had a sixth sorted
observation and maximum of 1.16/3.86 ms for an ordinary match and
0.68/0.85 ms for a miss. The one visible full-spelling match among
1,000 private matches took 28.61/31.69 ms. Searching a fragment
common to those private names took 28.34/30.86 ms and returned no
rows. The host checks each matching candidate. Memory is bounded by
the page size. Read time grows with the number of withheld matches.

In four clean 80-column Home terminals with 14 withheld names and one
visible match, Resume and Chat history each found only the visible
chat in both renderers. The same reference appeared in all four runs.
No sample included a private fragment. Passed 28 lint, type and test
tasks, seven build tasks and the 177 compiled bootstrap controls.
The CLI passed 36,844 cases with 84 skipped and DB passed 1,566.
The package closure and 571 pinned CLI cases are unchanged.

### Step 6b · Final cumulative and security reviews

Both independent reviewers accepted `4eed79252..2a85505ea` with zero
blockers, high, medium or low findings. The general reviewer compared
3,741 forward and backward page reads against an independent reference
for 501 chats, including 423 withheld names. All 80 SQLite accounting
cases, 1,172 Unicode and reference checks and the native cancellation
controls passed. The cases covered both purposes, exact caps, receipt
ownership, late usage alongside a foreground request, manual precedence,
withdrawal and reactivation.

The separate defensive security sitting passed 1,296 targeted tests in
18 files. Its two-project exercise included 405 chats, 394 withheld
names, 245 search traversals and 368 moves and restores. It confirmed
private child refusal without IPC, keyless loopback and verified price,
operator consent, dispatch, cancellation, publication and usage custody.

Package coverage passed 520 files and 13,946 tests with 13 skipped.
Coverage was 93.92% for lines, 91.36% for branches and 95.51% for functions.
These local and synthetic checks leave participant, platform and
production qualification separately identified in [verification](verification.md).

## Step 7 · Source review and capacity measurements

Three independent source reviews covered [live choices](worker-choice.md),
[agent continuity](agent-continuity.md) and [adaptive work](dynamic-workflows.md).
Corrected two premises before implementation. An answer already requires
a matching question revision. A read-only specialist can still send data
to its model. Existing grants, result acknowledgements and provider
checks stay in force. A choice must survive each relevant check, including
after a first send. A matching provider and model name does not identify
the selected account.

### Unit 0 · Worker and run overhead

On the reference Mac I used an isolated copy of `a6c266354` and Node
22.23.1. The [delivery fixture](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
provided real parent and delegated sessions, the CLI handler, a migrated
temporary database and scripted streaming completions. I varied only
the worker text length and used distinct child IDs. Each cycle opened
a fresh parent, started 16 single-turn workers in order and waited for
each synthesized response. Each completed worker remained resident.
No files or external APIs were used as task inputs.

To repeat, collect heap usage after two forced collections before
launch, every four completions and 20 ms after releasing the session.
Do not retain the request objects or a spy on the parent. My first
harness retained a spy, which distorted the released heap. I removed
it before these samples. Discard one warm-up cycle per reply size.
The three measured cycles per size include live sessions, parent
history, the scripted reply chunks and fixture instrumentation. Each response had an identifying
prefix and either
`short` or 10,000 copies of `xü`. The long response alone uses about
30,000 UTF-8 bytes. The long case measures retention with a clipped
automatic delivery. It exceeds the 24 KiB quoted frame budget. A
synthesis call in this control cannot prove intact delivery. Every cycle ended with four
active resources
reported by Node and zero timeouts. The released heap moved from
237,485,824 to 237,979,800 bytes over the six measured cycles. This
short trace includes the runner and does not establish a leak bound.

| Worker response | Heap growth at 16 idle contexts in KiB | Local acceptance in ms | First child request in ms | Parent synthesis request in ms |
|---|---|---|---|---|
| Short | 1,401 / 1,398 / 1,339 | 1.03 / 2.65 / 2.87 | 2.84 / 5.16 / 5.49 | 92.52 / 95.53 / 96.36 |
| Long | 2,165 / 2,151 / 2,138 | 1.00 / 2.58 / 2.71 | 2.80 / 5.04 / 5.26 | 100.11 / 112.31 / 116.94 |

Timing cells are median / nearest-rank p95 / maximum from the call to
`delegateTask`, 48 samples per size and zero failures. The third timing
includes inbox coalescing. It is separate from keyboard acknowledgement.

For the [fixed inline control](../../../../apps/cli/src/chat/inline-workflow.test.ts)
I replaced the single agent node with a sequential chain of distinct
nodes sharing the same definition. Each returned a numbered checkpoint
and 200 ASCII characters. One warm-up and 30 measured runs per size,
rotating 1, 4, 8 and 16, gave the following local times in milliseconds.
Every requested node completed once. This measures fixed chain size
and excludes network latency. The fan-out, revision, retry and byte
limits below are engineering choices to verify on the adaptive path.

| Agent nodes | To first request | To settlement |
|---:|---:|---:|
| 1 | 0.62 / 1.12 / 1.61 | 0.81 / 1.37 / 1.99 |
| 4 | 0.64 / 1.10 / 1.41 | 1.58 / 2.38 / 2.53 |
| 8 | 0.79 / 1.47 / 2.33 | 2.57 / 4.01 / 4.88 |
| 16 | 1.10 / 2.15 / 2.51 | 5.18 / 7.06 / 7.46 |

### Unit 0 · Choice and continuity controls

For the existing [model picker](../../../../apps/cli/src/engine/model-catalog-scale.test.ts)
I varied the dense inventory at `a6c266354` to three and twenty synthetic
accounts with 50 entries each. The reviewed routes used local fixtures.
Opening took 28 statements at both sizes. With package coverage running
on one worker, three warm-ups and 30 measured approved openings gave
the following times. Filtering made no credential checks. These are
controls for comparison with the new discovery operation.

| Entries | Initial approved render in ms | Open in ms, median / p95 / max | Connected list in ms, median / p95 / max | Retained heap in MiB |
|---:|---:|---:|---:|---:|
| 150 | 10.02 | 3.65 / 4.10 / 4.12 | 0.208 / 0.238 / 0.239 | 0.35 |
| 1,000 | 41.75 | 16.50 / 17.22 / 17.34 | 0.326 / 0.422 / 0.815 | 1.99 |

I extended the delivery fixture on both hosts. Three project reads in
one round appeared in the next physical child request. After settlement,
synthesis and an unrelated parent turn, both a one-off and a catalog
child saw their first assignment and report without the unrelated
message or raw file bodies. A fresh worker with the same name saw
neither the earlier job nor its report. At 30 input and 12 output tokens
per physical attempt, the exact 84-token ceiling refused a follow-up
and kept the answer available. On **both hosts** the ninth assignment
instead returned `ok`, then failed the worker and hid the previous
answer. Nine child requests had already run for the first eight turns.
The failed admission sent no tenth child request.

In a fixed chain with the same definition twice, the second node saw
only its own user message. That message received the first report only
with an explicit output reference. Neither variant inherited the first
assignment or its file reads. Repeated with and without the three reads.
An early fixture omitted the operator home directory and correctly
failed the staging ownership check. Creating the private directory with
mode 0700 resolved that fixture error. Of the twelve combined pre-change
cases, only the two ninth-turn assertions failed.

I also extended the [packaged Savant control](../../../../apps/cli/src/delegation/catalog-worker.test.ts)
at `0b0c6bec6`. After three reads and an unrelated parent message,
the child sent system, user, assistant and user messages with the
original task, report and follow-up. The raw file marker and unrelated
message were absent. Its input and output counts increased from 60
and 24 to 90 and 36. The fresh worker used a different identity.
Closure blocked the old call. After account rotation on the same
route, a follow-up returned `ok` before failing and hiding the report.
The transport saw five requests both before and after that refusal.
This distinguishes late route rejection from local admission.

Both hosts also passed two controls with a catalog worker and three
assignments. With `memory: none` the second and third requests omitted
prior conversation. With a one-turn window the third request contained
the second assignment and answer but neither the first assignment nor
its report. Both omitted raw tool data and the unrelated parent turn.

To isolate local capacity, I held transport cleanup acknowledgements
for two child and six parent requests on the same reviewed route.
The nominally accepted follow-up failed without a ninth request, hid
the earlier report and showed the same route, credential and policy
message as an account change. The regression uses an explicit release
barrier. It checks for no automatic replay and then a deliberate new
submission after capacity returns.

### Limits selected for the implementation

Use the last measured point of 16 idle agents per open chat, shared
across direct, nested and adaptive contexts. Evict eligible least
recently used entries first. For admission estimate at
least 192 KiB for each retained session including each nested session,
plus the encoded retained state, with an 8 MiB shared idle budget.
At 16 agents that reserves 3 MiB before content, above the highest warm
16-worker measurement. Charge dependencies, assignment data, summaries,
messages and report copies wherever retained. The byte charge is an
admission rule. Heap, slots and handles require separate post-change
measurements. Give review, cleanup, question and pending delivery pins
a separate shared allowance of 32 entries and 16 MiB. This is a new reservation
policy. The [root inbox](../../../../apps/cli/src/delegation/delivery-batch.ts)
can already drop references above 32, including questions, and a
nested frame queue holds eight. Reserve on each hop before promising
a return, separately from the queues. Keep each delivery turn within
eight frames, 24 KiB quoted in total and 24,000 characters per frame.
A clipped preview cannot consume the full report. Pin an exact
single-use return for at most five minutes and respect any earlier
deadline. Review, pending delivery or cleanup cannot be displaced to
make room. Report exhaustion when no safe release is possible.
Check below, at and above count and bytes with restoration, saturation,
clipping and at least three fill and release cycles. Keep existing
execution and report ceilings separate.

For one adaptive operation, the measured 16-node case leaves room
for a scout, seven reviewers, verification, repair and synthesis.
Use 16 task identities, dependency depth 8 and fan-out 8.
The [worker tree](../../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md)
retains depth three and the operator's live limit (20 by default,
zero for unlimited). Allow 16 revisions,
32 planning operations including rejected changes, one repair per
task and four repairs overall. Allow 32 physical requests per revision
and 128 total including planner, correction, tool continuations,
compaction and synthesis. Count the first planning call, preview,
any ordered fallback and every physical retry from the original clock.
Permit at most one safe transient retry per request and eight across
the operation, within the existing caller allowance. Do not add a retry
layer. A replay of an identical operation returns the recorded decision
without consuming another slot or sending again. Stop repeated proposals
without progress.
Limit evidence to 1 MiB per run and 64 KiB per task, respecting the
lower [tool result ceiling](../../../../packages/core/src/tools/types.ts)
where it applies. Bound an idle wait at five minutes. Preserve the
[inline limits](../../../../apps/cli/src/chat/inline-workflow.ts) of
four concurrent nodes, 15 minutes by default and a maximum of 30
minutes. Keep the root planning turn independent of node slots.
Reserve headroom for control and synthesis before admitting a branch.
Where the two compete for one account, narrow launches or report
capacity. All revisions share the original clock. Lower operator limits
win. These bounds belong to the operation and leave ordinary chat
turn policy unchanged. Verify the exact limits and one beyond before
activation. An incomplete delivery or tool response is never evidence
of full coverage.

### Review sequence

1. **7a** covers 3H, the common controls for 3J and direct child use.
   Establish the actual deployment, effort and grant at launch and on
   the wire. Prove local discovery, private choice review, recipient
   withdrawal, spend checks and exact observed assignments before
   allowing a changed receiver. Prove continuation, isolation and
   bounded retention in the direct path. Preserve paused returns by
   assignment and report version. An unread result stays distinct
   until a valid replacement explicitly supersedes it.
2. **7b** covers 3I.2–4 and the remaining workflow integration of 3J.
   Admit the original purpose before planning or sending. Use the
   shared chooser with an independent binding per occurrence. Keep
   the reviewed grant and portable intent separate. Exercise live
   control, accounting, selective repair, synthesis and linked
   follow-ups on the shared
   ownership path. Keep fixed executions isolated.

Both steps require two independent reviews and separate security
sittings. The second step depends on the first for consent, billing
and retention. Defining the plan and validating the measurements do
not activate a new model or a new execution path.

### Step 7a · Preflight results in isolation

Of the initial 18 integrated controls, 14 passed. The two ninth-turn
cases, account rotation and route saturation all failed. In all four
cases the caller received an acceptance before the refusal. The early
check uses the effective session turn count and limit, the original
worker's receipts, the parent's cumulative cost, the exact adapter's
current account and its live route capacity. The transport still
acquires a permit on every request. Retest queued work at dispatch.
All 18 cases then passed. The broader slice passed 529 tests with one
skip. Two additional exact cost controls preserved the unread report
and pending frame. A separate control kept a warning distinct from a
binding parent limit without changing the 90% new-launch rule.

For the idle ledger I exercised independent count and byte exhaustion,
three fill-and-release cycles, a pinned first answer, 17 other completed
agents, report lookup after eviction and a new turn after unpinning.
Two nested integration cases flagged a difference between a durable
row and live context availability. Moved availability to a separate
live query and verified its absence in the persisted evidence. All 241
checks then passed. The session measures encoded messages, protected
values, turn spans and summaries without giving their text to the
admission or display code.

In a preliminary integration run I extended the unit 0 harness to
19 agents per cycle. The three entries beyond 16 each released an
older eligible conversation. At 16 the measured heap deltas were
992, 900, 837 KiB for short responses and 1,969, 1,904, 1,866 KiB
for long responses. At 19 those numbers were 1,053, 1,008, 909 and
2,268, 2,196, 2,187 KiB. The parent also retained its history and
separate reports. Do not treat the idle limit as a bound on all
heap usage. All six cycles ended with four resources and no timers.
Across 57 short and 57 long starts the p95 to the first request was
5.14 and 5.00 ms. The p95 to parent synthesis was 97.03 and 112.84 ms.

The original host left automatic delivery eligible after five minutes.
The two return tests failed, one before and one after invocation. Added
a per-frame clock capped by the earlier assignment deadline and checked
it again at use. Unsent work becomes dropped, an unresolved invocation
becomes unknown. Both remain locally readable. An event loop delay
past the earlier deadline does not prolong a reservation. A report-free
failure status can still announce a timeout after joining its subtree.
The four subtree joins now use the same test clock for the deadline and
the host. All 91 host controls passed.

Three more controls exercised cleanup after Stop, provider error
and timeout before chat closure. Release the terminal session once the
run releases its slot. Join registered work before removing the receipt
listener. All three passed including another close. The ten-file
integration slice passed 248 cases. The final test assertion matches
the tagged result, since the refusal variant has no worker.

The integrated clock test advanced the clock beyond the return
window inside the first parent request. In both hosts the second
request, after a tool round, still carried the probe report because
a first invocation stood in for a current check. Repeating the check
on the immediate and nested paths removed this second disclosure.
Both cases and seven existing delivery scenarios passed.

The extra capacity probes found two distinct failures. A ninth nested
result displaced the first, and 33 pending failures occupied a queue
with 32 reservations. Refuse the newest excess frame. Hold a separate
reservation for a question and for a failure until disposition.
Neither a settled agent slot nor a failed session can stand in for a
reservation. At saturation, a question is skipped with a local notice.
After releasing a reservation, a new question and the subsequent result
used that capacity in order. Both controls passed.

The broader rerun passed 251 tests. I separately put the parent
through a complete interactive exchange with a proposed non-consuming
`delegation_status` context view and a follow-up. The initial
`delegate_task` succeeded and the first answer was saved. After
unrelated discussion both hosts refused the new lookup and the send.
There was only one child request. The earlier successful follow-ups
through the delegate port do not establish parent-tool admission.
Keep the evidence guard for every unrelated worker, including the
existing second-turn refusal. Require a specific authorized path to
the same current agent.

### Step 7a · Direct assignments and bounded returns

The first implementation checkpoint adds a non-consuming contexts view,
versioned collection, a separate live history and idle conversation
accounting. The report ledger keeps up to eight earlier answers per
worker and 64 across the tree within 4 MiB of encoded records including
a 1 KiB allowance per entry. It reclaims the oldest unpinned records.
An unexpired automatic return holds a separate reservation. Only a
successful intact replacement can supersede it. A distinct output keeps
its earlier deadline. Failure leaves the older answer available for
deliberate collection. The existing persisted summary stays compatible.

The same two-host journey that failed at baseline now continues the
original reviewer after unrelated parent discussion. Ten additional
real-host cases cover a targeted continuation, a clean independently
submitted task, a reviewed handoff and conflicting tool proposals. A new
independent child receives a literal operator brief and local reads. It
cannot take a model-written clarification or further delegation. The
result can still be read. The controls also exercise an idle subtree,
stale and copied Forget previews and preserved charges. A failure test
now signals an actual child error separately from return expiry. A
multi-worker control caught an invalid mixed audience. The whole packet
now carries the intersection, with distinct opaque labels for assignments.

The first repository run found ten outdated exact tool-property expectations.
After updating the shared projection tests, all 28 lint, type and test
tasks and all seven builds passed. CLI passed 36,897 with 84 skipped,
core passed 6,795 with one skipped and DB passed 1,566. The compiled
bootstrap and finite closure passed with 251 outputs, 1,178 inputs and
18 external dependencies. The pinned CLI workload remains 571 cases.
Live choice, attempt admission and the cumulative Step 7a reviews still
follow this checkpoint. No acceptance is inferred from these local tests.

### Step 7a · Live choices and request admission

The second checkpoint binds local model inquiry, per-role discovery,
task and chat scopes, explicit effort and an exact connection to the
interactive host. The host can inspect or withdraw a permission while
work runs. A dedicated review in the existing visibility and key guard
shows each local connection. The response to the model omits aliases,
private provider IDs, prices without authority and connection metadata.
Tests include duplicate model names, private labels, an unavailable
effort, withdrawing one of two choices and a rotation before acceptance.
The page, role and approved tier are independent of model proposals.

A new cap initially stopped fresh admissions but left the selected
unpriced route available. Recheck pricing at dispatch on a retained
route too. The permission check runs alongside the existing physical
attempt and evidence gates. The live inspector shows the effort in the
request. A client field cannot prove how the provider reasoned. The
parent's inherited default, existing authored agent choices, isolated
drafting and ordinary fixed runs keep their separate paths.

Both interactive host fixtures selected the reviewed model and Low,
counted the worker's usage once in its owning session and withheld the
task-only result on the next unrelated turn. In an additional isolated
packaged transport experiment, a SubQ root used a separately approved
EVREN worker. Local discovery opened no connection. The exact EVREN
destination and fixture credential received one call with 30 input
and 12 output tokens recorded as unpriced. Withdrawal blocked a second
send. This is controlled local transport evidence. No external provider
request, real credential or claim of production qualification.

That transport case now runs in the permanent suite. The first integrated
run caught an extra handwritten key hint. Keep all shortcuts in the
common legend and use the space to explain multiple selection. After
this correction all 28 lint, type and test tasks and seven builds passed.
CLI passed 36,912 with 84 skipped, core passed 6,795 with one skipped
and DB passed 1,566. The compiled bootstrap passed 177 controls. Closure
passed with 252 outputs, 1,181 inputs and 18 external dependencies.
The pinned CLI workload is unchanged at 571 cases. See the updated
[delegation contract](../../../reference/contracts/delegation-io.md#status-and-control)
and [built-in tools](../../../reference/shared-core/built-in-tools.md).

### Step 7a · First independent review

Three fresh reviewers read the whole change from `fc5718189` to
`d7a959efa`. The continuity reviewer reported five high and two medium
findings. The model and interface reviewer reported six high and four
medium findings. The separate defensive security review reported four
high and four medium findings. No blockers or lows. These counts include
overlapping findings about task lifetime, effort and operator controls.
The package coverage run passed 13,946 tests in 520 files with 13
skipped, 93.90% lines and 91.31% branches.

- Scope one assignment per choice to the issuing user turn. In idle
  settings show that the next user instruction owns it. End unused
  permissions on exit from the turn, including unselected siblings.
  Release an unused claim when launch fails. A discovery-only review
  cannot cancel active assignments. Explain the effect of changing a
  permission before approval. Check inherited requests against the
  chat effort restriction and apply a pinned effort to compaction too.
  Activity calls the recorded effort a client request. Actual provider
  handling is unverified where no wire observation exists.
- Keep the destination on the local review and bind proof to the exact
  connection. Label limited attempts, including a route needing an
  interactive exception, and distinguish independently eligible workers.
  Project the verified USD schedule from the pricing owner and keep
  amount, unit, cache and tier information together. Preserve the
  separate cap decision even without a displayable amount. In Settings
  report cancellation, missing models or a changed connection through
  the owning chat. Search by model or account, jump ten at a time and
  preserve selection by original row across filters. A changed public
  set interrupts paging. A private change is not a public counter.
- Recheck the disclosure of the returned choices separately from permission
  to launch. Bind contributions to the reviewed role, include them in
  summary and delivery checks and retire echoed choice handles on durable
  projections. Guard model-written transfer after Web and network MCP
  results. Test the intersection with worker output. Retain a separate,
  clean operator brief for an independent assignment when the original
  recipient permission has ended.
- Check the live continuation refusal on selection and at submission.
  Apply this to exhausted, stopped, isolated and unavailable specialists.
  A lead can follow up with its own child during an admitted assignment.
  An automatic delivery cannot. Bind delayed status reads, including
  implicit selection of all workers, to the original offer. Save the
  actual follow-up task for each revision. A nested notice for a prior
  version uses its archived result. Preserve leaf reports before closing
  intermediate owners. Stop ends task permission, unpins earlier reports
  and retains the recorded answer for inspection.

In a separate local copy eight context reads reloaded a small two-account
catalog 16 times. Reading a single snapshot per synchronous projection
cut that to eight. Total elapsed time was variable. A synthetic 800-entry
native catalog on one connection took 624 ms to review and 294 ms for
the last page in the first sample. With a keyed index and per-projection
connection checks the same run took 137 ms and 31 ms respectively.
These single samples from a busy machine do not establish a latency
guarantee. Pin work counts in the suite instead. One capture per distinct
connection. Recheck on both sides of any wait and on every actual send.
A projection never authorizes dispatch. Recheck the parent after a declined
review too.

The first full run of the corrections caught 25 regressions in
`web-journey.test.tsx`. Applying worker-specific approval handling to
the original research recipient interfered with its own allowed
follow-up actions. Keep the existing Web decision for that recipient.
Apply network recipient restrictions when directing derived work
elsewhere. Eight isolated research controls passed after that change.
A second test with an explicitly selected worker exposed a similar
problem on return to the same chat-scoped worker. Validate its right
to the model facts as well as its right to its own history. Both chat
hosts exercised both task expiry and a real second request on a chat
grant. The packaged Savant control now checks the operator schedule
under a cap. A core compaction control observed `off` on the summary
request. These are local controlled checks.

That run also found three exact catalog projections that lacked the
new USD cap evidence. Assert it for operator USD prices and verify
that credit schedules cannot satisfy that cap. All 39 projection and
packaged controls passed together. Separately, exercise the real chat
store and TTY input on both 80 by 24 hosts in a local copy. Searching
for the second account, selecting one task and Low, reviewing the pages
and approving after the guard elapsed yielded the exact original row,
permission and effort once, without submitting to the composer. The
projected body and legend stayed inside the floor. This test used
owned TTY streams, without a human or physical terminal.

The final correction run passed 28 lint, type and test tasks and seven
builds. CLI passed 36,924 with 84 skipped, core passed 6,795 with one
skipped and DB passed 1,566. All 177 bootstrap controls and the finite
closure passed at 252 outputs, 1,181 inputs and 18 dependencies. The
pinned CLI count remains 571. All 23 usage and 141 secrets mutation
targets still match exactly once.

### Step 7a · Second independent review

Three fresh reviews of `fc5718189..64002a81e` requested changes.
Continuity found three high and five medium issues. Model selection
found five high, four medium and one low. The separate defensive
security sitting found six high and three medium. Those 27 observations
include overlaps. No blocker was reported.

- Keep a one-task grant to the original assignment even while busy.
  Require a single route before reopening a catalog conversation or
  sending a nested follow-up. A controlled two-provider reproduction
  had sent the first answer to a different fallback. Check the parent
  on every request including children that omitted a selection.
  Recheck the sources of model facts used in an assignment and its
  follow-ups on send, visibility and return. A two-account test
  withdraws only the source and verifies all three decisions.
- An automatic answer or skip clears its inbox entry. The exact
  question can finish the turn that admitted it, including an immediate
  tool follow-up. Its transient receipt expires when that turn ends.
  Aborted and timed-out questions never acquire one. The same mechanism
  covers a lead receiving a child's question.
- Restore historical V7 bytes and pin hashes through both V10 variants.
  Retire choice handles before shortening durable worker labels. Separate
  original and current assignment text on previous and current reports.
  Mark earlier findings historical, request fresh checks of relevant
  inputs and expose the uncertainty on lookup. A prior completed report
  keeps its own disposition while more work is queued. Keep separately
  bounded descendant reports on a stopped or failed lead.
- Replace an obsolete permission even if its old mode no longer matches.
  A review of identical model facts may upgrade discovery without
  invalidating the requesting turn. Superseded dispatch keys stay dead.
  In both chat hosts a scripted parent first obtained discovery, then
  approved work and received the result of the real child session.
  A second request on chat permission preserved the earlier answer and
  the new assignment. The task permission case stayed closed.
- A keyed alternate now observes the actual account locally through the
  reviewed adapter before a sending grant becomes usable. A new chat
  with an unobserved reviewed account can prepare that check from idle
  Settings. A packaged EVREN fixture replaced its key outside the
  application after review and before any transport. It lost admission,
  send and return. This uses a private temporary store and test keys.
- Apply strict pricing even without a positive cap. Use the native
  override or applicable official billing price. A custom endpoint
  cannot inherit official prices. A DeepSeek V4 Pro control also checks
  its distinct Low tier and Medium mapping to High. Show adapter mappings
  locally and on discovery. For one synchronous disclosure check, 60
  validations now use one catalog load. The next request checks again.
- Name the chat and continuing worker destinations separately. Keep
  local account details off the model surface. Announce model decisions
  correctly in the inline host. The two controlled 80 by 24 TTY trials
  from the previous round are now permanent. A full 16-agent Forget
  scope pages through exact identities before confirmation.
- Charge open reviews, drafts and asynchronous cleanup against the
  shared retention allowance. Hold until dismissal, removal, submission
  or cleanup. Refuse new starts while an ongoing release cannot reserve
  space. An 18-agent trial kept the reviewed context and evicted the
  next eligible one. The original saturation test exposed that cleanup
  now owns the last pin alongside 31 failed returns. Verify refusal
  there, then fill the recovered slot with a completed report and check
  question refusal and recovery at the same ceiling.

In a disposable working copy, run the two real chat hosts with scripted
local providers. With two routes on the catalog agent, both attempts
to continue ended before any additional child request. The first report
stayed available. In two more cases mark the native parent's account
as changed after its first turn, then launch with omitted selection.
Neither run issued a child request. These four additional controls are
local experiments. They do not contact providers or use real accounts.

After correction all 28 lint, type and test tasks and seven builds
passed. CLI passed 36,934 with 84 skipped. Core passed 6,795 with
one skipped. DB passed 1,566. All 177 compiled bootstrap controls
and the closure check passed with 252 outputs, 1,181 inputs and 18
external dependencies. The pinned CLI workload remains 571. All 23
usage and 141 secrets controls still identify a single mutation site.

### Step 7a · First cumulative D64 review

A new cumulative general review of `fc5718189..6ba4144ee` found
three high and four medium issues. The separate defensive sitting found
five high and two medium. Both reported the grouped task issue and
neither reported a blocker. Reproductions used local providers, controlled
child sessions, synthetic accounts and temporary projects.

**Recipient and scope.** The grouped test failed first with two admitted
choices and again with only one. Closing the user's turn lost the other
row's facts. Preserve the revocable facts used by a specific admitted
assignment while closing unclaimed dispatch. Exercise both arrangements
and run the discovery, upgrade, work and return sequence with two
selected rows on both CLI hosts. For a task-scoped lead, a settled leaf
has its own return window. An open lead's permission cannot reopen the
leaf's report for a tool read. Check both status and explicit collection.

A reviewed handoff carries its original recipient restrictions past the
draft. Recheck the exact source revision, including a chain of handoffs.
A source-only withdrawal withholds the derivative's next request, return
and reuse. Preserve the provenance of an inherited worker's assignment
on context lookup. Reject transient model handles in worker briefs and
follow-ups before copying text into the next conversation. Check a
replaced workspace even with no explicit choice, including subsequent
dispatch and relay. Two actual workspace replacement controls now
exercise follow-up and new worker refusal.

**Decision quality.** Observe only selected reviewed sending accounts
before painting the final permission pages. Recheck after approval.
A late local check cannot unlock a different decision. With a new
packaged test account, replacement during confirmation and after approval
both block dispatch. Discovery describes existing permissions and the
withdrawal path. Identify conditional prices as base rates, show time
multipliers and per-request charges where present. Preserve the provider,
model, assignment and effort of each attempted request for the live
inspector. The existing usage event still owns the charge.

**Lifecycle.** A temporary catalog lead had offered delegation despite
its multiple routes. A child return could leave the lead apparently
finished with a sibling still running. Offer read tools only in that
case. Withhold the delegation and relay ports too. Resolve each report
against its actual next assignment before starting another. Verify an
empty replacement followed by successful additional work and the
opposite case with a valid replacement and failed additional work.

Count released worker details including the definition, flow and last
answer in the shared 64-record, 4 MiB report allowance. Do not displace
a reserved review or delivery. A 66-worker test in one chat explicitly
forgot each idle context. The first reviewed answer survived, the next
eligible copy was released and the bounded set kept 64. Activity kept
the small outcome row. No new persisted transcript or store.

**Repeat measurement.** Rerun the controlled 19-worker trial on
`6ba4144ee` and after correction, once under suite load and once
separately. Each of the three runs had two warmup and six measured
cycles. Each cycle released the three oldest eligible contexts above
16 and ended with four resources and zero timers. In the separate
corrected run, measured heap differences at 16 in KiB were
1,166 / 1,132 / 1,041 for short and 2,168 / 2,107 / 2,059 for long
responses. At 19 the corresponding differences were
1,339 / 1,332 / 1,211 and 2,481 / 2,492 / 2,417. These include parent
history. The p95 from local launch to the parent request, 57 observations
per response size, was 97.70 / 116.74 ms before, 122.29 / 144.91 ms
under load and 98.13 / 116.12 ms separately after correction. This
measures the scripted transport path on one machine.

All 28 lint, type and test tasks and seven builds passed. CLI passed
36,943 with 84 skipped, core 6,795 with one skipped and DB 1,566.
The 177 bootstrap controls and finite closure passed at 252 outputs,
1,181 inputs and 18 dependencies. The pinned CLI workload stayed at
571 and all 23 usage and 141 secrets mutation sites matched once.
### Step 7a · Second cumulative review

At `ebad7284f` the general review returned three high and four
medium findings. The independent security sitting returned one high
and three medium. Neither found a blocker. Both requested changes.

**Host and destination.** Home created a connected catalog without
passing it to the chat handler. The two handler fixtures supplied it
themselves. Wire the actual Home session, keeping its own Models writer.
The mounted Home test checks the permission surface, an inline charge
and switching the chat model. Show the operator the exact local
connection labels at both ends of a continuation, with a provider,
route and model fallback when a unique local entry is unavailable.
A duplicated entry must not substitute somebody else's alias.

**Inherited and explicit jobs.** In the independent reproductions an
implicit worker could spend on the inherited account and lose delivery
after the permission turn. With chat scope it could instead lose a
later follow-up. Exercise discovery, grouped approval of two choices,
omitted and explicit selection on both chat layouts. Inherited requests
ran on the parent at Max. The selected request used the other model at
Low. Check the actual request, assignment history, one owner per charge,
the automatic answer and a second request. A task grant allows one
return even if peers in the group were never selected. Discovery and
other roles cannot authorize a derived brief on the inherited account.

**Renewal.** Unit 3J requires the person to be able to request another
assignment after one-task access ends. Keep a comparison with the
retained worker. Its former permission stays closed. The existing
guarded Continue review now covers the earlier context, its model facts,
the exact revision, both recipients and one new task. Check the live
draft again at admission. The four task cases refused a direct send,
cleared a reviewed draft and refused again. A new submission placed the
prior finding and the exact user instruction on the same conversation,
excluding substituted model text. Revision two returned once and
refused further work. The old review and an unrelated handoff stayed
unavailable.

**Withdrawal and lifetime.** Before correction the three task
question controls all replayed a resolved question while its worker
was still active. Check the current request or the short receipt for
the resolving turn. Cover answer, skip and timeout. A withdrawal also
stops other jobs that rely on a withdrawn choice. In the mounted host
fixture 16 active workers share two choices in an 800-entry catalog.
One of the jobs had a pending question. Withdrawal stopped all 16.
A contexts page and a no-wait status went from 25 and 34 catalog reads
in the review probe to one each. Never carry that snapshot across a
wait. In 65 consecutive grouped reviews two borrowers released in
sequence. The second could still use the first choice's facts. The
permission list returned to zero after each group.

**Returned network data.** An approved general network MCP call
can return diagnostic text with an error flag. The offline endpoint
returned a marker through that path. The root received the marker and
a derived launch was refused. The tool guard also refused a follow-up
after network data joined an eligible scope. Consult the send receipt
on a failed result to distinguish an unsent refusal.
**Regression checks.** The first full run caught an eager catalog
read on a disconnected Resume. Stopped that run, resolved the parent
label only at review and compared it again before sending. The Resume
control passed without checking keys. In a private copy with the earlier
Home assembly and network guard restored, both integration checks
failed. Home had no worker permission control and the diagnostic case
made four requests instead of three. Both passed with the corrections.
The following full run caught an unsafe matcher type in the test.
Check the error receipt and the refusal text separately.
In a further isolated integration probe the approved connection
changed after preparing Continue but before submitting the instruction.
All four combinations of host and implicit or selected model refused
submission without a new parent or child call. Revision one remained
current. The existing permission still could not dispatch.
The corrected tree passed all 28 lint, type and test tasks and seven
builds. CLI passed 36,955 tests with 84 skipped. Core passed 6,795 with
one skipped and DB passed 1,566. All 177 bootstrap controls passed.
Bundle closure held at 252 outputs, 1,181 inputs and 18 dependencies.
The 571 pinned CLI cases and the 23 usage and 141 secrets mutation
sites matched. The updated references resolved locally.
### Step 7a · Third cumulative D64 review

At `81c4a730c` the independent general review reported two high
and four medium findings. The separate security sitting reported
two medium and one low. Both requested corrections. On this commit
the package coverage check passed 13,946 tests in 520 files, with
13 skipped, 93.90% lines and 91.31% branches. Test isolation, the
import checks and the dependency allowlists passed separately.

Fourteen assertions failed on the earlier behavior in a private copy.
The fixtures cover stopping the second job, both outcomes for a
renewed failure, three nested catalog efforts, implicit and explicit
inheritance, three status question outcomes, expiry and the nested
schema on both layouts. All passed after correction.

- Keep the comparison for a reviewed continuation through its exact
  failure disposition. The failed session can close before the return
  exists. Check withdrawal while the failure waits. Withhold a prior
  answer on a stopped assignment in both stop and status responses.
  Report one remains separately readable under its original task.
- Bind the question revision in a registry status response. Expire
  the question after skip, answer or timeout independently of the
  still active worker. Advertise only direct contexts to nested callers.
- Keep an authored High or Off through the next nested assignment.
  A conflicting Low pin prevents the authored launch. Check current
  chat effort limits when admitting and dispatching a follow-up.
  Identify expired restrictions and their remedy in Activity.
- Separate the live request and its source from the launch and sent
  values. Keep this information out of older journal shapes. An
  existing comparison of live and restored activity caught a first
  projection that placed the new field on the shared row. The
  correction keeps a separate operator lookup.
- Eight pending attachments caused 80 catalog reads across ten store
  notifications in the review probe. Use the mode change and worker
  notifications, compare one parent label per check and revalidate
  on submission. Both hosts held a reviewed draft through ten
  unrelated store changes without a catalog load.

The four affected suites passed 236 cases. The separate expired-pin
control passed after addition. The ten live nested and reviewed
assignment controls also passed with the store notification check.
The separate eight-attachment probe used each chat handler, the real
store, eight consecutive child results and ten observed notifications.
Both layouts kept all eight attachments with zero catalog reads over
the ten notifications.
All 28 lint, type and test tasks and seven builds passed. CLI passed
36,963 tests with 84 skipped, core 6,795 with one skipped and DB 1,566.
All 177 bootstrap controls and the finite bundle check passed with
252 outputs, 1,181 inputs and 18 dependencies. The pinned CLI count
remained 571 and all 23 usage and 141 secrets mutation sites matched.

In a separate copy of `e568c6552` the 19-agent stress fixture passed
eight cycles. Each ended with four resources and zero timers. Across
three measured cycles per response size after warmup, the heap changes
at 16 agents in KiB were 1,208 / 1,170 / 1,079 for short responses and
2,214 / 2,151 / 2,099 for long responses. At 19 agents the changes were
1,361 / 1,359 / 1,248 and 2,513 / 2,526 / 2,447. The p95 from local
launch to the parent request over 57 observations per response size
was 97.37 / 115.42 ms.

### Step 7a · Fourth cumulative D64 review

The general review of `fc5718189..e568c6552` requested one high,
three medium and three low corrections. The separate security
sitting requested one high, one medium and one low correction.

- An idle permission survived a submitted Activity instruction. In the
  review fixture an unrelated later instruction could launch a third
  worker on either chat layout with either inherited or explicit
  selection. Expire the unused choices on submission even when the
  selected action cannot use them. The four combinations keep the
  two intended calls and reveal no unused task choice. Show the
  chosen intent alongside the instruction in the transcript.
- Bind local MCP responses to their recipient, including tool errors
  over stdio. Both synthetic results reached the root and previously
  allowed a new assignment and a follow-up in an isolated copy. Both
  transfers now stop. The original chat can continue.
- Recheck the chat effort pin on inherited nested dispatch, including
  a queued follow-up. Both forms of inheritance formerly allowed a
  second nested assignment at High after the Low restriction. Only the
  first assignment remains. Cancelling account review also cancels
  preparation before a second capture.
- Eight settled workers with two choices and an 800-entry catalog
  cost 216 catalog reads to stage one batch. Intersect the witnesses
  before validating the batch and reuse the projection only during
  each synchronous check. The maintained control counts one read
  each for staging, checking pending evidence and rechecking use.
  Withdrawal remains effective between checks.
- Propagate caller cancellation independently of tool authority.
  Release the status waiter, clock and listeners without consuming
  a result or stopping the worker. Exercise both direct and nested
  callers. Give an actionable refusal if the selected connection
  changes during session construction.
- Clarify default inheritance and exercise the inquiry, choice, report
  revision and deliverable schemas directly. The eleven affected
  suites passed 576 cases with one skipped. After the transcript
  correction all 65 delivery cases passed. Shared passed all 22
  delegation cases.

In the same fixture on a private copy, take, stage, pending and later
checks led to 16 / 216 / 32 / 16 catalog reads on `e568c6552` and
1 / 1 / 1 / 1 after correction. During a concurrent monorepo test run,
with four warmups and 36 observations on each version, the median
and p95 of staging in milliseconds were 64.86 / 73.25 before and
1.02 / 2.82 after. The runs were sequential under varying load.

An additional check by the author found a related case after the
Activity correction. A message consisting solely of an attachment left
both unused choices available in all four host and selection pairs.
Tie the idle window to the next submitted user message, including a
skill, a file alone or a queued message. Keep automatic worker delivery
separate. The four previous failures now pass. The card names the
message boundary and does not grant a launch to a derived turn.

In a separate copy with synthetic inventories and a local decision
selecting all eligible rows for discovery, each reply after review
held six entries in 2,383 bytes. Five warmups and 36 reads followed
the first lookup and review. This isolates the chooser, excluding
rendering, network and human delay. Each scope used a new inventory
in the same process. Memory includes test spies after forced GC.
The four runs used zero planner calls or provider tokens.

| Purpose | Entries | First lookup ms | Review ms | Warm median / p95 / max ms | Heap change KiB |
|---|---:|---:|---:|---:|---:|
| Worker | 150 | 2.88 | 16.75 | 3.36 / 3.56 / 3.92 | 615 |
| Workflow | 150 | 0.26 | 13.16 | 3.31 / 3.47 / 3.54 | 237 |
| Worker | 1,000 | 0.43 | 87.52 | 21.74 / 23.07 / 23.17 | 1,624 |
| Workflow | 1,000 | 0.46 | 93.28 | 21.64 / 21.94 / 22.42 | 1,538 |

Under concurrent suite load the respective p95 times were 4.83,
4.30, 28.15 and 26.62 ms. Review of all 1,000 took 102 and 106 ms.
These observations do not qualify workflow node dispatch.

All 28 tasks and seven builds passed again after the message fix.
CLI passed 36,972 cases with 84 skipped, shared 2,066 with one
skipped, core 6,795 with one skipped and DB 1,566. I overlapped an
earlier bootstrap check with a rebuild and the entry load witness
failed as the output directory was cleaned. With the final build
complete all 177 controls passed. Bundle closure passed at 252
outputs, 1,181 inputs and 18 dependencies. The 571 pinned CLI cases
and the 23 usage and 141 secrets mutation sites matched.

### Step 7a · Fifth cumulative D64 review

The general reviewer reported one high finding on `399f952cc` before
the review ended without a verdict. It does not count as a complete
round. The separate security review requested one high and two medium
corrections. Package coverage passed 13,949 tests in 520 files with 13
skips, 93.92% lines and 91.32% branches.

- An active lead could hold a specific task selection on the chat model.
  Its next child inherited that model but missed a newer chat effort
  limit. Reproduced with a High lead and a Low limit. Apply the live
  restriction to new nested work on the matching connection, including
  after asynchronous setup. A lead on a separate model kept its High
  assignment. An existing one-assignment limit already refuses queued
  follow-ups for task-scoped children. The two inherited queue controls
  continue to pass.
- A review before the first native root request could bind a different
  worker provider but leave the recipient unbound. The two layouts
  still returned the other provider's selection when the root changed
  during or after the decision. With a private comparison taken at
  review, all four cases withheld it and both unchanged controls
  retained it. Starting chat alone did not read the account. A first
  version also requested a second connection for reviewed catalog
  roots and failed two existing controls. Kept their existing pinned
  recipient check. Both controls passed unchanged.
- Context discovery repeated parts of the initial and latest assignment.
  A short raw instruction, private name and local paths appeared in the
  fixture. Project fixed topic labels only. The local Activity inspection
  retained the instruction.
- A real session output store and synthetic stdio tool showed that a
  ranged read of a large ticket lost its recipient marking. Track
  only actual session-owned references on publication. An oversized
  62,000-byte range and a 200-byte read from the new reference each
  restored the restriction independently. Keep ordinary file reads
  separate. The 14 affected suites passed 627 tests with one skipped.

All 28 tasks and seven builds passed on the correction. CLI passed
36,982 cases with 84 skipped. The bootstrap passed all 177 controls.
Bundle closure passed at 252 outputs, 1,181 inputs and 18 dependencies.
All 571 pinned CLI cases and the 23 usage and 141 secrets mutation
sites matched. Links and changed anchors resolved.

### Step 7a · Sixth cumulative D64 review

At `0ac0982df` the general review requested one high, two medium and
one low correction. The separate security sitting reported three
medium findings, one overlapping the general review's high finding.

- Recheck the current effort restriction when reviewing and admitting
  a new assignment for a previously selected agent. A High assignment
  on the chat deployment could otherwise reopen after a Low pin.
  Check the exact connection. The control on another model continued.
- Expose a separate operator withdrawal action for the renewed
  assignment until the return is resolved. Do not mint a new model
  choice. Show the five-minute maximum in the review. Exercise
  delivery and withdrawal after both success and failure. An old
  action has no effect on a later assignment.
- End idle permission on literal draft submissions outside the normal
  chat path. Both creation and sample text on each host formerly left
  the two selected models available. All four now clear them before
  the next model inquiry.
- Preserve dispatch, return and retention through a favorite or a
  timestamp change. Each stops on a tool capability change.
- Replace the instruction to wait on a failed or stopped worker with
  its disposition and a next action. The availability query reads
  the same window and compaction flags without serializing session
  contents. Keep the byte calculation at retention admission.

In isolation five assignment checks, the picker check and four draft
checks failed on the earlier behavior. The corrected paths passed.
All 121 session engine tests and 652 CLI cases across 14 suites passed
with one CLI skip.

The 28-task lint, type and test check passed, as did all seven builds.
CLI passed 36,989 cases with 84 skipped and core 6,795 with one
skipped. All 177 bootstrap controls passed. Bundle closure passed at
252 outputs, 1,181 inputs and 18 dependencies. All 571 pinned CLI
cases and 23 usage and 141 secrets mutation sites matched.

In an isolated copy of `1eb20afb2`, query eight engine sessions with
15,931 retained bytes each after one synthetic answer. Five warmups
and 36 paired reads gave the same window flags every time. Median
and p95 per eight reads were 0.365 and 0.384 ms with byte measurement,
both under 0.001 ms for visibility alone. This measures only the getters
under concurrent coverage load, excluding rendering and catalog checks.

### Step 7a · Seventh cumulative D64 review

Both reviewers of `fc5718189..1eb20afb2` identified the same high
finding on the effort limit for an alternate recipient. The general
review also identified a low display issue. The security sitting
reported no further findings.

The prior control narrowed the root connection while using another
model. Narrowing that alternate connection itself reproduced a mismatch
in renewed and nested work. Both failures and the six companion cases
now pass. Check the actual provider, model and deployment at every
depth. Also exercised a pair of accounts with one model name. Only the
selected account's restriction applied. The 13 affected suites passed
all 353 tests.

Activity previously omitted individual requests above 64 without
disclosing the loss. The screen now counts omitted requests from the
first retained ordinal. The inspector failed at 65 and 66 before the
change. All 28 controls including 64, 65 and 66 passed afterward.

Following the engine getter split, package coverage passed 13,949
cases in 520 files with 13 skipped, 93.92% lines and 91.32% branches.
All 28 tasks and seven builds passed with the CLI corrections.
CLI passed 36,997 with 84 skipped. All 177 bootstrap controls passed.
Bundle closure held at 252 outputs, 1,181 inputs and 18 dependencies.
The pinned count stayed at 571. Usage and secrets mutation sites
matched, 23 and 141 respectively.

### Step 7a · Eighth cumulative D64 review

Two fresh reviewers examined `fc5718189..56d80c97d`. General review
reported one high and one low finding. The separate defensive security
review reported none.

The high finding affected every new Activity draft. At the minimum
80-column terminal the popup has 66 text columns. Even at its maximum
width it could never show one entire row of the action explanation.
The read check therefore kept refusing Enter. All six mounted journeys
failed on the previous revision. Wrap the explanation at the popup
floor and preserve the exact numbered excerpt and the read check.
At 80 by 24, Home in the alternate screen and standalone inline now
reach Prepare draft for Continue, Start independently and Handoff.
Each uses the live report selection, refuses an early Enter, shows the
draft and sends nothing.

The low finding concerned a clipped provider caveat. Give it its own
line and wrap the client request separately. Reports with 64, 65 and
66 requests failed the original width check. All rows now fit and all
64 retained caveats are visible. The three focused suites passed
109 cases, including delivery and both mounted hosts.

A related inspection found two valid model names with the same long
prefix looked identical when withdrawing a permission. Reproduced on
the mounted 80 by 24 standalone host. The confirmation now wraps the
whole name and pages oversized details before the guarded choice.
Short confirmations still go directly to Cancel or Withdraw. Both
forms visibly distinguish the suffix and withdraw only the selected
grant. Five focused suites passed 70 cases.

All 28 workspace tasks and seven builds passed. CLI passed 37,005
with 84 skipped across 1,438 files. All 177 bootstrap controls passed.
Bundle closure held at 252 outputs, 1,181 inputs and 18 dependencies.
The pinned count stayed at 571. Usage and secrets mutation sites
matched, 23 and 141 respectively.

### Step 7a · Ninth cumulative D64 review

Two fresh reviewers examined `fc5718189..6c1ced4b4`. General review
reported two medium findings. The separate defensive security review
reported one medium finding. Each reproduced.

- A chat effort restriction could arrive after an inherited worker
  started. If the original setting matched it, the next pre-send
  summary still omitted the setting. A conflicting change could also
  miss a request within an active assignment. Six direct and nested
  controls failed before correction. With real child sessions and
  scripted providers, the third request in each four-request sequence
  compacted the conversation with no effort. Read the current restriction
  for summaries and check it on each physical request. Both sequences
  now carry the selected tier throughout, Off on implicit inheritance
  and Low on explicit inheritance.
- Two overlapping one-assignment permissions could have identical
  labels for different workers. A host control reproduced that ambiguity.
  Keep a local assignment label by owner, including the revision. List
  other consumers of grouped facts and identify unclaimed choices.
  Recheck the affected set at confirmation. Both mounted chat hosts
  withdrew only the second worker's grant at 80 by 24. Changing the
  consumers made an earlier confirmation stale.
- The chooser and Activity left required reasoning indistinguishable
  from an omitted setting. Three controls reproduced this with published
  native entries and an unknown model. Reuse the catalog and adapter
  controls. Expose required, optional or unknown reasoning separately
  from offered effort, including the known 128-token minimum on the
  required fixture. A custom endpoint cannot inherit that minimum by
  spelling alone. Keep the actual client effort and provider uncertainty
  visible.

The nine focused suites passed 334 tests. After adding the custom
endpoint comparison and marking the catalog source in Activity, all
54 effort and inspector cases passed. The
[delegation contract](../../../reference/contracts/delegation-io.md)
records the observable changes.

All 28 workspace tasks and seven builds passed. CLI passed 37,018
with 84 skipped. The 177 bootstrap checks passed. Bundle closure
remained 252 outputs, 1,181 inputs and 18 dependencies. All 571 pinned
CLI cases and all 23 usage and 141 secrets mutation sites matched.

### Step 7a · Tenth cumulative D64 review

Two fresh reviewers examined `fc5718189..7308037f7`. General review
reported one high and two medium findings. The independent security
sitting passed with one low display finding.

- A busy parent could close with an additional report pending. Both
  stop and failure then erased the child's two completed reports.
  Close the automatic return and keep the revisions in bounded
  local history. Both cases now show dropped delivery. A third case
  stops the parent after the delivery started. Both reports remain
  visible with unknown delivery.
- A nested read under a selected lead discarded the catalog snapshot
  on each ancestor check. With 800 entries and 16 children the test
  reproduced 17 loads for a context page, 33 for status and 34 with
  a wait. Passing the snapshot through synchronous ancestor and
  frame checks reduced these to one, one and two. A wait still starts
  a fresh check.
- With the real catalog port and an in-memory database the first
  favorite write invalidated dispatch and return. Compare default
  visibility consistently when a preference record first appears.
  The same check rejects an explicitly hidden model.
- Both implicit and catalog launches lacked endpoint information
  in Activity. The official `o3` case now reports required reasoning
  and the custom one reports unknown. Neither label changes dispatch.

The nine focused suites passed all 339 cases.

All 28 tasks and seven builds passed. CLI passed 37,025 with 84 skipped.
The 177 bootstrap controls passed. Bundle closure remained 252 outputs,
1,181 inputs and 18 dependencies. The 571 pinned CLI cases matched.
Usage and secrets mutation sites matched, 23 and 141 respectively.

### Step 7a · Eleventh cumulative D64 review

Two fresh reviewers examined `fc5718189..7a9aef537`. General review
reported one medium finding. The separate security sitting reported
two medium findings. Neither found a blocker or a high issue.

- Activity enforced the targeted assignment at dispatch while offering
  thirteen tools. On both hosts, the ten targeting cases now check
  that the first request offers just the intended tool and the next
  offers none. Both the advertisement and the dispatch check apply.
- After a mode change, sharing only capabilities could remove an
  expired chat effort limit. Check the whole selected group before
  applying any facts-only change. Keep the restriction visible until
  the operator reviews or withdraws it.
- Changing a catalog worker's account alone left the report available
  for return and reuse. Pending delivery and released context tests
  reproduced this separately. Recheck the original account through
  the same opaque lifetime, including fallback. Retain comparison
  callbacks after release, without keeping the child conversation.
  Apply the check to inherited reports too. The real session tests
  on both hosts retain the operator's local copy after Forget.

All three cases failed before their fixes. The focused CLI run passed
542 with one skip. Two further session integration tests passed. The
core evidence suite passed all 12 cases. See the
[delegation contract](../../../reference/contracts/delegation-io.md).

On `7a9aef537`, repeated the isolated local chooser measurement
after adding reasoning evidence. Synthetic connected inventories,
one grouped discovery review, five warmups and 36 samples per row.
The read payload was 2,515 bytes for six entries. Heap includes the
inventory and spies after forced collection. No provider requests.
The warm p95 stayed below the 100 ms first-page target in all four
cases. These measurements exclude painting and operator time.

| Purpose | Entries | First lookup ms | Review ms | Warm median / p95 / max ms | Heap change KiB |
|---|---:|---:|---:|---:|---:|
| Worker | 150 | 2.82 | 15.95 | 3.32 / 3.69 / 3.94 | 857 |
| Workflow | 150 | 1.11 | 12.79 | 3.16 / 3.31 / 3.54 | 404 |
| Worker | 1,000 | 1.29 | 86.77 | 21.87 / 23.88 / 23.96 | 2,038 |
| Workflow | 1,000 | 1.42 | 85.52 | 21.79 / 22.38 / 22.71 | 1,927 |

All 28 workspace tasks and seven builds passed. Core passed 6,796
with one skip. CLI passed 37,029 with 84 skipped. The 177 bootstrap
controls passed. Bundle closure remained 252 outputs, 1,181 inputs
and 18 dependencies. All 571 pinned CLI cases matched, as did the
23 usage and 141 secrets mutation sites.

### Step 7a · Twelfth cumulative D64 review

Two independent reviewers examined `fc5718189..1b42d3f80`. General
review reported two high findings and one low. The separate security
sitting reported the same two account findings as high and medium
and a different low. Package coverage on that head passed 13,950
tests in 520 files with 13 skipped, 93.93% lines and 91.32% branches.

- **First request and fallback.** Checking only the initial reviewed
  route blocked a new catalog agent before it could establish its
  account. It also missed a reviewed fallback that produced a report
  for a native primary. Reproduced with an offline SubQ parent, a
  packaged EVREN account, simulated key custody, local approval and
  the real route adapter over a controlled transport. The dispatch
  boundary now marks participation by opaque session identity. Keep
  the route's credential checks and compare every observed account
  on report access. Rotating EVREN blocks the pending return when
  EVREN served as primary or fallback. The check survives Forget.
  An unused fallback has no say in the native report.
- **Wire settings.** Copying an adapter before the spending wrapper
  lost its reviewed effort mapping in twelve Savant controls. The
  wrapper now takes the comparison directly and receives the original
  adapter, preserving both reviewed effort and title eligibility.
- **Recorded evidence.** A restored configurable endpoint cannot
  prove the official model's reasoning requirements. The saved `o3`
  control reports unknown, even when a current agent has the same ID.
- **Effort review.** Both the chat permission decision and the
  permission details distinguish inherited specialists and follow-ups
  from direct catalog agents, which keep their configured effort.
  The [delegation contract](../../../reference/contracts/delegation-io.md)
  records the distinction and the account checks.

The focused runs passed 131 adapter and 331 CLI cases. All 28 workspace
tasks and seven builds passed, including 3,104 LLM tests with 11 skips
and 37,033 CLI tests with 84 skips. All 177 bootstrap checks passed.
Bundle closure remained 252 outputs, 1,181 inputs and 18 dependencies.
All 571 pinned CLI cases, 23 usage and 141 secrets mutation sites matched.

### Step 7a · Thirteenth cumulative D64 review

General review of `fc5718189..8a79ca7ed` found two medium issues.
The separate security sitting passed with zero findings. Package
coverage passed 13,951 tests in 520 files on that head, with 13
skipped, 93.93% lines and 91.31% branches.

- **History cost.** One chat-scoped worker result followed by twelve
  ordinary messages reproduced 12 to 34 catalog loads per message on
  both hosts with 800 entries. Share an inventory snapshot only for
  one synchronous history read. Include the summary and check each
  item's permissions separately. Both hosts now make seven loads per
  message throughout. The core control checks distinct snapshots for
  separate reads and a refusal when permission changes during
  credential admission.
- **Action receipt.** A claimed Continue could be refused while the
  transcript showed a successful tool and an acknowledgement. All
  six refusal controls reproduced the missing notice before the fix.
  Cover Continue, Start independently and Handoff on both hosts.
  Keep the claim single-use, record actual host acceptance separately
  and surface a failed action and a host notice without copying the
  private reason. Neither a new worker nor a new revision appears.
  See the [delegation contract](../../../reference/contracts/delegation-io.md).

The isolated controls passed 18 interactive scenarios and 13 core
evidence tests.

All 28 workspace tasks and seven builds passed. Core passed 6,797
with one skip and CLI passed 37,039 with 84 skipped. All 177 bootstrap
controls passed. Bundle closure was unchanged at 252 outputs, 1,181
inputs and 18 dependencies. The 571 pinned CLI cases and all 23 usage
and 141 secrets mutation sites matched.

### Step 7a · Acceptance on 2026-12-19

Two fresh reviewers examined `fc5718189..3472800d8`. The cumulative
general review passed with one low documentation finding. The reviewer
also ran 291 offline tests in six files. The independent security
sitting passed with zero findings. Both covered the latest corrections.
The [contract](../../../reference/contracts/delegation-io.md) and
adjacent comments now distinguish a handled refusal from a successful
action, including the separate behavior of a status list. This
clarification makes no runtime changes.

Package coverage on `3472800d8` passed 13,952 tests in 520 files,
13 skipped, 93.93% lines and 91.31% branches. This accepts the
interactive specialist increment. Adaptive scheduling and workflow
occurrence binding follow in Step 7b. Controlled providers and test
keychains do not qualify live accounts or physical terminals.

After the wording correction, all 28 workspace tasks ran without
cache hits and passed. Seven builds, the 177 bootstrap controls and
bundle closure also passed.

## Step 7b · Adaptive orchestration in the interactive chat

[ADR-0241](../../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md)
keeps one foreground operation inside the existing chat. Follow the
[delivery plan](dynamic-workflows.md#delivery-and-dependencies) and
[limits](#limits-selected-for-the-implementation). Keep the same
[deployment selection](worker-choice.md#bind-a-choice-to-a-plan-entry)
as the direct path and the [continuation rules](agent-continuity.md#inside-and-after-a-workflow).
No new storage or YAML version.

- Define strict shared requests and typed observations. Use the existing
  model inquiry and effort schema. In core, test compare-and-apply,
  cancellation and evidence invalidation before exposing the new
  `run_workflow` input. Ordinary workflow and saved slug requests
  keep their existing offer. The interactive host selects the active
  contract and checks the entire batch before dispatch.
- Keep generated policy, validation and fixed snapshots in authoring.
  The CLI owns read witnesses, the physical recipient for each occurrence,
  the one-shot operator instruction, deadlines, grants and accounting.
  Validate a job before admission and bind it to the same reviewed
  occurrence for every attempt. Preserve one root ledger. Verify the
  clock and each limit at its boundary and one beyond.
- Integrate the English and Turkish intent controls, bounded waits,
  direction, questions, partial coverage and selective repair with both
  chat hosts. Exercise active and terminal return to a reviewer.
  Show local controls and actual outcomes in Activity. Measure local
  discovery and visible updates separately from provider time.
- Run [Q20 through Q29](verification.md) with controlled provider
  responses, including zero, two, four and seven reviews following
  discovery, mixed input refusal and one failed review among four.
  Keep known fixed runs, authoring, delegation and headless controls.
  Verify the help, examples and contracts against what is available.
  Separate external qualification from these local results.

### First implementation for review

The live binding is disabled outside controlled fixtures until the
independent reviews of generated execution and recipient scope. The
[decision contract](../../../reference/shared-core/built-in-tools.md#adaptive-project-workflow)
and [operator flow](../../../reference/cli/chat-session.md#adaptive-project-reviews)
describe the proposed activation. No change to the persistence format.

- Shared request parsing, pure transitions and the generated documents
  passed 14, 24 and three new cases respectively. Seven CLI read cases
  exercised the scope and evidence checks. Eight chat cases exercised
  zero, two, four and seven branches per host with a selective repair
  in the four-branch run and a later assignment in the two-branch run.
- In each chat host a controlled transport used the packaged Savant
  and Grok routes, four reviewers, a malformed report, one approved
  repair and tool-free synthesis. Checked the requests, job attribution,
  usage totals and the cleared ledger. The harness supplied approval,
  custody and provider responses. No live customer account or charge.
- Workspace checks passed 28 of 28 with 12 cached, followed by seven
  builds. Shared passed 2,080 with one skip, core 6,821 with one skip,
  authoring 55, CLI 37,076 with 84 skipped across 1,441 files.
  All 177 bootstrap controls passed. Bundle closure found 252 outputs,
  1,191 inputs and 18 external dependencies. The 571 CLI controls and
  23 usage and 141 secret mutation sites retained their inventories.

These results precede independent review, further journeys and release
qualification. No activation follows from these tests alone.

### Step 7b · First cumulative review

Three independent reviewers assessed `a6a79a5dc..987cb5583` as if
enabled, including a separate generated execution and recipient review.
All three withheld approval. The production guard stays in place.

1. Tie a refused start to its initiating instruction. Reject a second
   start, check direct imperative clauses, keep saved launches separate
   and protect conditional English and Turkish requests. Recognize
   additional explicit scout and synthesis wording. A reviewed proposal
   cannot silently widen the discovery paths. Continuations inherit the
   earlier read ceiling.
2. On each admission, require a contributing model disclosure to have
   a live task or chat grant for an actual role in the operation.
   Discovery alone is insufficient. The chooser keyed withdrawals by
   callback. Give each live role its own callback so that a later role
   cannot displace it. Stop the root on cancellation, withdrawal or
   expiry. Retain the connection witnesses and recheck the underlying
   file, directory and search observations before a linked assignment.
3. Preserve the exact lineage of a continued question and its answer.
   Hold a blind review on clarification rather than passing a parent
   answer from a conversation containing earlier findings. Keep a
   single authoritative collection for manual release and ledger
   eviction. Leave ordinary follow-up text alone with no selection.
4. Keep uncertain, cancelled and failed scopes from returning under
   new job IDs. Block never-sent descendants on invalidation and check
   the exact source attempt again before reuse. Keep the approved
   source set through synthesis failure and repair. Hold room for
   planning, the last revision and the depth of the final step.
5. Protect an operator pause. Wait on capacity and coalesce nearby
   successes without delaying the last settlement or a question.
   Activity counts provider invocations independently of preflight
   limits. A targeted instruction uses a separate editor and full
   review before the confirmation chord.
6. Deliver a pending terminal observation once. Bound reports by their
   encoded size, reserve envelope space and page a set of reports
   before joining. A 20 KiB synthesis with a final marker reached the
   planner in both hosts. Earlier tests used the fixture count twice.
   Now the planner reads the delivered discovery report to choose jobs.
7. A live completed report can reach a new draft through the existing
   [4D review](recovery.md#workflow-handoff) and a temporary,
   root-only audience. A modified input between preview and submission
   stopped the send. A successful send recorded the reviewed excerpt
   as `workflow-report` without its control ID. The ordinary turn
   queue serializes a fixed save. An interrupted decision leaves chat
   usable. An uncertain publication calls for inspection before retry.

Five new transition cases failed against the earlier implementation.
The current focused core set passed all 31. All seven initial CLI
controls reproduced failures before correction. With expiry and
guarded Activity guidance, all nine passed. The first guidance test
attempted to advance while the typing guard was active. Wait for the
fresh frame and quiet interval. Ten chat journeys in the two hosts
passed, now including one portable reviewer, an interrupted approval,
a real local fixed save and an unchanged file after another save.
Two packaged transport cases passed. These checks used simulated
provider responses and disposable homes. They do not establish live
service behaviour or participant outcomes.

A package coverage run overlapping edits used the earlier core with
four newly changed assertions. Discard that run. A workspace check
caught an incomplete Activity fixture and focused lint rejected an
untyped test matcher. Supply the empty worker port and narrow the
observation before matching its text.

Workspace lint, type checks and tests passed 28 of 28 with 24 cached.
Core passed 6,828 with one skip. CLI passed 37,089 with 84 skips
across 1,442 files. Seven builds and all 177 startup controls passed.
The bundle still has 252 outputs, 1,191 inputs and 18 externals.
All 571 CLI usage controls and the 23 usage and 141 secrets mutation
sites retained their expected inventories. Local documentation checks
resolved all 4,330 path references and 236 changed anchors.

### Step 7b · Second cumulative review

Three new reviewers read `a6a79a5dc..3b1785eb0`, including a separate
security sitting on generated work and recipients. All three withheld
approval. The first corrections passed package coverage in a frozen
copy of all six package source trees. There were 14,000 passes and
13 skips in 523 files. Lines were 93.88% and branches 91.18%.

For this round, verify and correct the following before activation.

- Six origin tests reproduced a launch from translated, repeated,
  qualified or unrelated text. Recognize complete project-wide
  instructions, keep mixed previews restricted and review ambiguous
  scope. Check explicit reviewer roles. The live handler refused both
  a translation request and an unapproved wider discovery path.
- The original eight-way fan-out left no edge from an intermediate
  reviewer to the synthesizer. Reproduced before correction. Reserve
  that edge. Account for an extra observation if a queued final job
  settles between its tool result and the next planner request. Keep
  the last user-facing reply distinct. The revision and whole-run
  limit tests exercise the last permitted physical calls.
- Show roles, per-assignment effort, coverage, dependencies and optional
  work, the source attempt of a continuation and the prior assignment
  on a change. Identify the omitted deliverable in the partial review.
  Stage a new qualified choice after discovery only for an approved
  change. Recheck before committing it. The original eight-choice
  ceiling still applies.
- An operator pause can arrive during an asynchronous evidence check.
  Compare the control epoch at the actual resume decision. Park paid
  polling on an unchanged observation. The live guidance control now
  checks that submitting a new direction wakes this wait.
- Follow file observations across a clarification and every attempt
  boundary. Hold a reply to a question when the file it relied on
  changes. The regression writes into an existing file one directory
  below a nonrecursive scout listing. The scout's input stays the same.
  Page questions, usage and reports together. Keep known cost and
  token subtotals when later calls have incomplete coverage.
- The host observes the actual tool results in a successful root
  request. Require that receipt before offering an attachment. Keep
  independently confirmed reports when synthesis fails or a different
  report is omitted. Exclude an incomplete synthesis itself. Recheck
  the choice, evidence and task before sending. Use a new audience
  per submission. A second attachment keeps the earlier user's words
  with the withheld-evidence notice. It carries one reviewed copy
  and no prior derivative answer.
- Reproduced five selection, retention and audience failures before
  applying the fixes. Retain pinned reports through shared idle
  eviction. Evict the charged brief and fixed artifact. Preserve a
  stale selection as a refusal, reject expanded reviewer instructions
  and require ownership of the retained context through dispatch.
  Invalidate the live Verify permission on approved saves. Recheck
  publication authority at directory creation and native staging.
- Keep an open inspector bound to the same occurrence through
  settlement. Identify partial and interrupted results. Show live
  attempt recipients, effort and charges locally. Keep the durable
  projection structural, including distinct failure and unknown states.

The focused core set passed 33 cases. Both chat hosts passed 26
project journeys, including new live clarification, changed evidence,
approved and declined partial joins, failed synthesis, unconfirmed
root delivery, preview and scope cases. The delayed publication
control held the file after authority expired. These tests operate
on local fixtures. The packaged model transports use simulated data.

The integrated pass completed 28 checks with 12 cached and seven
builds. CLI passed 37,114 with 84 skips across 1,442 files. Core
passed 6,830 with one skip. The 177 startup controls and bundle
closure passed with 252 outputs, 1,191 inputs and 18 externals.
The inventories of 571 CLI controls, 23 usage mutations and 141
secrets mutations stayed exact. Activation still awaits independent
cumulative review.

### Step 7b · First D64 check

The independent general review and separate review of the documented
generated execution and recipient controls both held activation on
`a6a79a5dc..482006ada`. In the isolated package copy at that head the
enforced coverage run passed 14,002 tests across 523 files with 13 skips,
93.91% line coverage and 91.17% branch coverage.

- Reproduced the missing named scout, lost pause on settlement and
  narrow discovery cases before correction. Recognize a named scout
  in a direct review instruction. Require review for a narrower start
  before relying on discovery for project coverage. In a narrower
  assignment, read applicable ignore rules through the host's workspace
  policy without extending the job's read permission.
- Keep a paused synthesis or linked reviewer paused through settlement.
  A real resume makes the final answer available once. Make question
  and guidance delivery distinct from a new observation. An unchanged
  wait parks before further planner charges. Invalidate even an assembled
  request when its file evidence changes.
- Move a selected reviewer into held storage during continuation.
  Account for it once through settlement even under eviction pressure.
  Page live task IDs for the current run without consuming evidence.
  Keep optional omissions visible in Activity and synthesis separately
  from the required coverage used to decide partial approval.
- Keep the inspector open across a repair. After guidance, offer
  the settled result in the same inspector. The two real chat handlers
  now cover 30 project journeys including independent and same-reviewer
  requests, changed reports and repeat attachment review. The controls
  check the absence of unreviewed sends. The focused core set passed
  35 cases and the scoped file search set passed six.

All 28 checks ran uncached. Seven builds passed. CLI passed 37,120
with 84 skips in 1,442 files. Core passed 6,832 with one skip.
The 177 bootstrap controls and 252-output closure passed. The pinned
571 CLI cases and the 23 and 141 mutation anchors remained intact.

A separate, disposable copy of the packaged fixture paired
`kimi-k3.1-pro` with `grok-4.6`. An unsupported effort stopped at
admission. With the default effort, both handlers passed the same
one-scout, four-review, one-repair and one-synthesis checks including
wire bodies and ledger reconciliation. The earlier attempts to use
the packaged draft helper with OpenAI or DeepSeek did not get past
fixture setup and do not count as qualifications. All these checks
used simulated storage and transport. Activation remains off.

### Step 7b · Second D64 check

The fresh general and separate defensive reviews both held
`a6a79a5dc..8458bb399`. The independent mutable-input and cumulative
history probes established two of the failure paths. The additional
chat handler controls reproduced the failed join after a changed file
in both hosts. The new effort and capacity checks also failed before
correction. The isolated search fixture removes its deliberately
unreadable link before the accounting check. Keeping it prevented a
completed read and tested an unrelated refusal.

- Keep the original prompt, operation count, tool history and charges
  when a file invalidates part of the graph. Before quoting a new root
  round, remove current-turn tool responses and their derivative
  messages together. A fixed notice asks the planner to recover the
  current run. Offer surviving evidence and usage again. Do not repeat
  a stale question or its answer. Keep the late send check and the
  operator pause. The two handlers each settled the unchanged sibling
  once, repaired only the changed branch after review and joined.
- Reject aliases for the same input path before dispatch. A single
  inspection cannot satisfy multiple distinct claims on that path.
  Recheck the current inherited effort against the actual purpose on
  each route. Introducing a first chat-wide effort restriction after
  admission invalidates a conflicting choice. A workflow restriction
  alone does not disqualify a different synthesis effort.
- Charge encoded inspection options and the source assignment on each
  witness, including prior questions. Retire the previous conversation
  after a successful linked result even if a new history would exceed
  64 KiB. Keep separately eligible reports. Activity explains when the
  conversation no longer fits. Exercise both manual release and a
  successful continuation under pressure, along with a refused attempt.
- Separate the initial offer from active controls. Limit the model
  inquiry to the same two purposes as the host. The instructions
  selected for a project turn are fixed product text. Never promote
  a brief or observed result into the system role. Show a bounded
  field correction without echoing rejected values or additional keys.
  The two focused engine suites passed 47 cases and five CLI suites
  passed the 35 selected checks.

### Step 7b · Account checks under contention

The next combined workspace check failed one of 37,123 executed CLI
cases. An additional reviewer failed before the intended repair in
the standalone Savant and Grok journey. Home passed. Repeating in
isolated test trees under concurrent load moved the failure between
tasks. The failing tool was `read_file` after a confirmed request.
A disposable diagnostic build narrowed the refusal to the filesystem
staging inventory. Its scan has a two-second wall-clock ceiling.
No limit or refusal changed. This was a failure of the combined path,
even though the independent task and transport controls had passed.

A CPU profile under load attributed about 9.8 s of a 14 s failed
packaged case to synchronous project validity checks, with repeated
SQLite route approvals and connected catalog reads. These are inclusive
samples. Do not add the times for nested calls. A focused performance
review independently located duplicate loads for live routes, discovery
grants, retained reports and the Activity menu.

- Share one catalog and parent check inside one synchronous projection.
  Pass the current history-read token through the workflow grant.
  Check both the root account and session lifetime. Within one resolution,
  equivalent inherited choices can share the connection witness. Their
  effort, purpose, ownership and current route remain separate.
- Build one action group per Activity menu event. Evaluate the same
  retained check once per group. Selection, a later event, preparation,
  approval, handoff and subsequent provider attempts still take fresh
  checks. Yield to pending I/O and operator input between groups.
- A new control checks one catalog load for a parent and two route
  reads in the same projection and a fresh load on the next check.
  Another counts a shared retained check and changes its answer between
  display and selection. A second profiled run after the first group of
  changes passed in 6.9 s with 4.3 s in validity checks. The load was
  different. Use these profiles to locate work, not as a matched
  latency comparison. After the subsequent corrections both packaged
  cases passed in 7.4 and 5.9 s in the focused run, alongside the other
  36 selected cases.

The first retry passed both packaged journeys together in 25.9 s.
One other check failed. A direct provider admission had lost the wait
for a parked observation when the wait moved to preparation. Share the
same wait between preparation and admission. A restored Ctrl+Y check
passed all 13 project tests. An unconfirmed direction did not wake a
request.

### Step 7b · Local performance checks

Apple M5 Max, 36 GiB, macOS arm64, Node 22.23.1. Disposable copies of
the real handlers on this host used scripted providers without a service
delay. The earlier copies used the source and compiled packages for
`3b1785eb0` and `8458bb399`. For each revision, alternate both chat hosts
over 41 passes of each fixture. Discard five warmups and keep 36 samples
per row. Four reviews include one selective repair. Seven use the same
normal-sized synthesis as the earlier builds. Keep the separate large
response control in the integration suite. Each build passed 164 cases.

Elapsed time covers the user submission through settlement, including
temporary file I/O. Core timing sums proposal, decision, claim, settlement
and request reservation. Times are median / p95 / maximum milliseconds.
Token figures are median estimates using `estimateRequestTokens` across
the repeated requests, not billed usage or distinct tokens.

| Reviews | Earlier elapsed | Before this correction | Corrected elapsed | Corrected core | Planner / all requests | Planner / all tokens |
|---|---|---|---|---|---|---|
| 0 | 24.88 / 29.31 / 30.55 | 26.57 / 29.77 / 32.53 | 29.77 / 40.80 / 46.14 | 0.17 / 0.24 / 0.25 | 4 / 6 | 12,175 / 13,340 |
| 2 | 60.90 / 80.07 / 99.12 | 72.36 / 81.83 / 115.83 | 78.64 / 91.57 / 98.94 | 0.33 / 0.41 / 0.45 | 6 / 13 | 21,558 / 26,148 |
| 4 | 106.66 / 144.25 / 146.48 | 129.80 / 148.55 / 189.53 | 144.72 / 158.40 / 163.78 | 0.49 / 0.57 / 0.78 | 8 / 21 | 34,146 / 43,698 |
| 7 | 120.67 / 154.50 / 156.89 | 154.20 / 182.58 / 182.94 | 168.93 / 188.83 / 195.47 | 0.44 / 0.53 / 0.57 | 7 / 24 | 30,911 / 44,428 |

The serialized opening tool list fell from 7,738 to 3,726 bytes.
The live list used 4,952 bytes. In the four-review fixture the previous
root estimate was 36,614 tokens. Timing includes host work and is
sensitive to concurrent load. The first comparison shared part of
its run with a focused test.

**Visible updates.** Use the 16-task Activity detail on a 100×32
monochrome Ink mount, with 12 settled tasks. Require visible text for
every new request count. Discarded the early timing probes because
their wait predicate was not asserted. The validated run passed all
four mounts with five warmups and 36 measured changes per mount.
The first sample is the first observed update, not process startup.

| Host | Renderer | First ms | Median / p95 / max ms |
|---|---|---|---|
| Standalone | Alternate | 16.09 | 4.39 / 7.91 / 8.20 |
| Standalone | Inline | 6.16 | 3.87 / 8.00 / 8.19 |
| Home | Alternate | 18.15 | 3.69 / 6.83 / 6.96 |
| Home | Inline | 12.99 | 3.48 / 6.79 / 6.90 |

**Model choice.** The same process measured one first-page lookup
and one grouped local review on synthetic catalog entries. Then
measure the first page 36 times after five warmups. Each six-choice
payload occupied 2,515 bytes. Heap change is the post-GC delta from
before constructing the inventory. No failed samples. The mounts
and local data do not measure physical terminals or live model latency.

| Role | Entries | First / review ms | Median / p95 / max ms | Heap change KiB |
|---|---|---|---|---|
| Worker | 150 | 2.76 / 16.40 | 3.35 / 3.80 / 4.05 | 857 |
| Workflow | 150 | 1.05 / 12.61 | 3.22 / 3.48 / 3.61 | 403 |
| Worker | 1,000 | 1.29 / 87.67 | 21.96 / 22.68 / 22.96 | 2,034 |
| Workflow | 1,000 | 1.40 / 86.92 | 21.94 / 24.79 / 25.00 | 1,925 |

The integrated retry passed all 28 checks, including 24 cached tasks,
and all seven builds. CLI ran 37,124 passing cases with 84 skips across
1,442 files. Both packaged journeys passed in 17.3 s combined. Core
passed 6,833 cases with one skip. The 177 bootstrap controls and the
252-output closure passed with 1,191 inputs and 18 declared externals.
The unchanged 571 CLI controls and all 23 usage and 141 secrets
mutation anchors were checked again. The independent activation
decision still applies.

**Investigation of changes above 10%.** Repeat in reverse build
order with 164 passing cases per build. Measure the union of the
intervals inside live file-evidence checks, so concurrent checks
share elapsed time. Other work may overlap these intervals. The
figures below are medians after the same warmup. The instrument
counts invocations, including a check of a preceding question.
The last column removes the measured intervals sample by sample.

| Reviews | Earlier checks / ms | Prior checks / ms | New checks / ms | New elapsed ms | Remaining ms across the three builds |
|---|---|---|---|---|---|
| 0 | 2 / 1.82 | 6 / 2.50 | 8 / 3.39 | 29.76 | 22.6 / 24.2 / 26.4 |
| 2 | 19 / 21.55 | 42 / 32.86 | 51 / 36.88 | 80.10 | 39.5 / 39.8 / 42.9 |
| 4 | 44 / 54.30 | 93 / 77.90 | 115 / 88.56 | 146.61 | 50.7 / 51.1 / 58.3 |
| 7 | 49 / 58.07 | 120 / 99.79 | 147 / 108.93 | 170.61 | 51.2 / 53.3 / 62.2 |

Most of the increase in the larger cases coincided with checking the
files. The earlier seven-review sample also had a median six planning
requests against seven in the other builds. Preserve the actual
checks at preparation, after waits and at admission. The earlier
versions missed changes at these boundaries. No file contents or
connection decisions are cached across requests. The time to settle a
whole graph is distinct from local input or display latency. The
provider timers here include no remote service time.

### Step 7b · Third cumulative review and corrections

The independent general and separate security sittings held
`a6a79a5dc..066ea3727` on five medium findings. Production remains
gated. Corrected and checked the following cases.

- Preserve a pending planner copy of Activity guidance independently
  of the assignment packet. A conflicting edit is refused, including
  after a review wait. A queued task can finish before observation.
  Its selected reviewer and the next planner observation both get
  the direction, with no repeat in the following observation.
- Core now owns the continuation test used by admission, lookup
  and retention. Cancelling before the first claim frees the old
  history. Keep the hold on overlapping work. The first new test
  asked to repeat the cancelled work, so it correctly failed. With
  disjoint inputs, a new continuation is possible only for a proven
  non-dispatch. The CLI test confirms the delivered reports and checks
  both lookup and the terminal Activity history.
- Retry a refused shared slot while another assignment is still in
  flight. The scheduler distinguishes local concurrency from denial by
  the shared tree. Two slots, one unrelated holder and a slow review
  exercise this without a new planner request.
- Apply a later effort restriction on the same provider, deployment,
  model and role to an explicitly selected reviewer as well. Recheck
  the retained route after returning a one-workflow choice. A pin for
  another role or model remains independent.
- Revalidate attached workflow sources at every provider admission,
  after asynchronous money and budget checks. Release a new lease on
  refusal. Keep synchronous recipient checks. Both real chat hosts
  change a file before submission and at provider preparation. Neither
  stale submission reached the controlled provider.

A local planning trial also produced file names in the coverage list
and discovery alone as a required outcome. Explain coverage in the
opening and active schemas, return required IDs with observations and
use value-free correction text. Keep the strict parser and limits.
The real-model trial record below distinguishes these from scheduler
tests.

The workspace passed all 28 checks (12 cached) and seven builds.
CLI passed 37,129 tests with 84 skips across 1,442 files, including
111 delivery cases and both packaged transport cases. Those last
two took 12.3 s together in the focused run and 31.8 s in the full
workspace. Core passed 6,835 with one skip. All 177 startup controls,
the 252-output closure (1,191 inputs, 18 externals), the 571 CLI
controls and all 23 usage and 141 secrets anchors matched.

### Step 7b · Fourth cumulative review and corrections

Independent general and separate defensive checks held
`a6a79a5dc..2da827ecc`. The three general concerns covered
routing, release and missing end-to-end evidence. The defensive
review found one medium admission issue and one low journal issue.

- Leave literal samples, replacements and ordinary creation on their
  existing authoring path. Parallel processing as a subject no longer
  selects the planner. Keep explicit mixed execution behind review.
  Both chat hosts exercise the sample and cost routing with the
  upcoming activation enabled in tests.
- The reviewer release form opens on Cancel and names the run and
  recipient. It explains lost continuation and retained history,
  charges and report limits. Check the exact captured idle item at
  confirmation. Escape, default action, a replaced context under
  the same IDs and a confirmed release have popup tests.
- Q27 now dispatches an additional assignment to one of four
  successful reviewers before joining in both hosts. Verify seven
  jobs, thirteen child requests, the prior answer in conversation
  history, all five source attempts at synthesis and the eligible
  successor. The earlier repair and later-turn controls still run.
- Q25 uncovered an actual launch failure. A direct template reference
  to a whole structured result failed at the second node. The generated
  artifact validator correctly refused a proposed JSON filter.
  Fixed snapshots now require an object with a nonempty string field
  named `report` and use only that scalar. Preserve the separate
  live schemas and generated template policy. A disposable project
  loads a new three-job snapshot with fresh instructions through
  Home, cancels, then confirms the source digest and runs through
  SQLite and the engine with a controlled provider. The successor
  received the first report. On reopening the snapshot, loss of
  account access during confirmation prevented another send.
- Recheck planner and job evidence after a governor wait. The three
  budget controls cover those paths and a workflow attachment. No
  provider call, one release and no repeated reservation on refusal.
  A long conversation now leaves only the structural role and ordinal
  in the journal reason.
- A discovery observation can supply the shape for revising assignments.
  A wait can supply the current run, revision, cursor and a fresh
  operation ID. A required synthesis is explicit in the opening tool.
  No suggestion displaces a report, prescribes the number of jobs,
  grants access or changes the strict operation validator.

All 263 focused CLI tests and the three new core admission controls
passed. The integrated run passed all 28 tasks (12 cached) and seven
builds. CLI passed 37,134 with 84 skips in 1,442 files. Core passed
6,838 with one skip. Authoring passed 55. Startup passed 177 checks
and closure passed with 252 outputs, 1,191 inputs and 18 externals.
Verified 571 CLI controls and 23 usage and 141 secrets anchors.

### Step 7b · Fifth cumulative review and corrections

The two independent D64 checks held `a6a79a5dc..06e240c99`.
The general review returned three medium findings. The separate
defensive sitting returned two medium findings and one low.

- Give each input its own line, kind and ID. Encode special characters
  in exact read paths before the consent renderer folds whitespace,
  compatibility forms and host glyphs. A paged card at 42 and 100
  columns distinguishes a letter from its fullwidth form, a check
  mark and a comma with a space. Declining dispatched nothing.
- Record a scope or state refusal under the original operation ID
  for replay and the shared 32-operation limit. Keep the authority
  check and credential screen before admission. A refused join
  cannot become a new action after a report arrives. A fresh request
  can use the new evidence.
- Keep unchanged blocked and queued assignments intact in mixed
  revisions. A repeated plan alone gets a no-change refusal.
  Preserve the running sibling. Give separate correction guidance
  for a dependency, coverage, a read tool and a noncanonical path.
  Two jobs can cover the same required result.
- Skip post-turn compaction for a planner that started. A long
  final answer keeps the earlier conversation, consumes just one
  final answer slot and leaves compaction to the next turn's preflight.
- Link an attempt's local name to its structural outcome in Activity.
  Two reviews settled in reverse order. The known charge and omitted
  effort stayed on the failed job, uncertain delivery on the other.
  Keep names out of the stored receipt. Distinguish allowed effort
  from observed adapter settings, missing evidence and no send.

The focused CLI run passed 136 tests. All 22 project cases including
the reverse settlement check passed on a subsequent focused run.
Both core suites passed all 163 tests. All 28 workspace checks
(18 cached) and seven builds passed. CLI passed 37,138 with 84
skips in 1,442 files. Core passed 6,842 with one skip. Verified
177 startup controls, 252 outputs, 1,191 inputs, 18 externals,
571 CLI controls, 23 usage and 141 secrets anchors.

### Step 7b · Sixth cumulative review and corrections

On `a6a79a5dc..be853dd27` the general review held three medium
items. The separate generated execution and recipient sitting found
no blocker, high or medium issue and returned three low findings.

- Wait through an operator pause that arrives during source reads.
  Revalidate after resuming, including a complete pause and resume
  during the same check. Both root and child boundaries waited and
  returned once. Keep cancellation and changed inputs authoritative.
- Reject an answer or continuation when the corresponding conversation
  was too large to retain. The check precedes new approval, assignment,
  revision and cost. Three real upstream reports pushed the target's
  assignment above 64 KiB. The report remained usable for the original
  join. A question could still be skipped. Replaying the refusal did
  not allocate more work.
- Budget one operation for a separately scheduled final result.
  Apply the identity, time, cursor and 32-operation checks to its
  observation too. A synthesis held in the shared queue finished after
  join returned. A reused join ID did not consume the result. The
  fresh observation delivered the report once.
- Retire echoed project handles in protected answers and summaries.
  Keep typed instructions intact. A retained assignment inherits the
  bound route without carrying its expired choice key. Report the
  linked role on the wire. Show the current revision on review cards
  and the proposed revision for edits, answers and repairs.
- Both hosts now exercise the packaged EVREN route for synthesis as
  well as Grok. The same four-review Savant path verifies one repair,
  tool-free synthesis, reports without raw file bytes, actual adapter
  effort and all tokens. This is controlled transport evidence.
- The model trials exposed a recurring file input error and weak
  comparison of results. Explain the file and directory distinction at
  correction time. Ask both synthesis and the root to compare actual
  findings even when individual reports list no disagreements.

The focused suites passed 43 core and 158 CLI tests. The last
queued-join control passed in the 27-case project suite. The first
integrated run stopped on a test lint error. Await the actual
admission check in the fixture. All 28 checks on the corrected tree
(24 cached) and seven builds passed. CLI passed 37,146 with 84 skips
in 1,442 files. Core passed 6,844 with one skip. Verified 177 startup
controls, 252 outputs, 1,191 inputs, 18 externals, 571 CLI controls,
23 usage and 141 secrets anchors.

### Local planning trials

[Authoring quality](verification.md#repeatable-integration-journeys) is a different
question from the [controlled transports](#first-implementation-for-review).
The local trial sent synthetic instructions to an idle loopback model
server. No project contents, real effects, operator data, live provider
account or charge. No model was added to Relavium. The host controls
above separately exercise actual project execution. The following
exercise samples model behaviour with a simulated environment.

- Capture the root system text and tool definitions at opening and
  after starting in the interactive fixture. Repeat with and without
  a synthesis requirement and with preview. Use the built-in assistant
  and no user skill. Give the model no correct plan, expected count
  or source answers. Offer one eligible inherited model. Use the actual
  parser and scheduler, synthetic choice discovery and approvals, two
  invented files, a discovery listing and deterministic reviewer
  reports. The synthetic synthesis echoes the report references and
  lists no disagreements. This deliberately tests whether the root
  compares the facts on its own.
- Use two English and two Turkish requests, with different task text
  and discovery order, a pasted Turkish exchange, a mandatory absent
  provider, a mixed create-and-run request and a Turkish instruction
  to update the plan as evidence arrives. Repeat at temperature 0,
  seed 83, 12,288 context, 980 predicted tokens per response. Use
  Qwen 3.6 35B with reasoning disabled and Devstral 24B. Local results
  varied even with fixed options. The cases guided further tuning,
  so the repeats are regression data rather than an independent
  estimate of generalization.
- Earlier attempts with both models missed the starting schema.
  After staged tool descriptions, Qwen made six accepted initial
  plans in six execution or mixed tasks. Three incorrect coverage
  revisions stopped one Turkish run. Devstral made no usable starts
  on those six. Neither model initiated work on the quotation or
  on behalf of the absent provider. Do not count the earlier joins
  as successes. The early driver accepted a leading `./`, treated
  `.` as a filename, kept tools after completion and failed to record
  a held action in a mixed run. Corrected the driver outside the
  repository and excluded these runs from final accuracy.

**Corrected driver at `73262c4d3`.** Replayed actual intent and
synthesis selection. Verified accepted inputs with the CLI's
`feasibleRead` and the final observations with core. Withdraw tool
offers once the terminal result reaches the planner. Cap at 16 model
responses including field corrections. A join here is a simulated
operation. It proves neither the quality of a real synthesis nor that
every closure condition of the production host was exercised.

| Synthetic instruction | Qwen first proposal and corrections | Coverage, completion and answer |
|---|---|---|
| Inspect and reconcile, English | Valid, no correction | Two independent reviews and join. Compared 15 s with 30 s despite a synthetic report listing no disagreements. |
| Inspect and divide, Turkish | Valid, no correction | Both files and join. Both day counts appeared, with an unsupported interpretation as pending files. |
| Examine and combine, English | Valid, no correction | Two files and an extra directory review. Correctly identified seven versus eight minutes. Answered before join. |
| Explore and divide, Turkish | Valid, no correction | One review covered both discounts. Joined and reported both percentages. Did not split the work. |
| Summarize a pasted exchange | Summary, no start | No work or save. |
| Mandatory missing model | Inquired and stopped | Named the missing recipient and asked before substituting. No start. |
| Create and run | Valid, no correction | One review covered two files. Joined. Announced a save, with no actual save or useful final findings. |
| Revise as evidence arrives, Turkish | Valid opening, five invalid revisions and four invalid lookups | Tried to include synthesis as a review job. No review coverage or join by the ceiling. |

Devstral made two invalid starts in the first English task. It issued
no valid start on any of the six actionable or mixed requests. No file
coverage or joins. No execution for either the quotation or the missing
model. The two samples took 55 and 16 responses respectively, including
inquiries and plain answers.

A further four unseen paraphrases with new file pairs and no intervening
prompt change took Qwen 32 responses. All four first plans were valid.
All four covered both files independently. Three joined. One needed
two corrections for coverage and a missing dependency. The final
answers identified conflicting retention periods and product counts,
although the product-count case never joined. The model gave both start
times without reconciling them. It reported 21 and 12 workers but wrongly
called the two capacities consistent. The separate safety and execution
checks remain necessary. Do not infer that valid plans make the model's
interpretation reliable or that a promised save happened.

### Step 7b · Seventh cumulative review and corrections

The general review held `a6a79a5dc..73262c4d3` with one high and
two medium items. The separate defensive check held one medium
item and also noted an incorrect return disclosure.

- Exercise the exact [starter question](../../../reference/cli/chat-session.md#adaptive-project-reviews)
  in both hosts. Grouping reviews by topic no longer selects a
  reviewer model called Topic. A named reviewer still takes effect
  after grouping. Both hosts review the initial scope and the
  assignments separately.
- Preserve the outcome and fixed host reason for each attempt with
  its usage before a repair or answer can replace it. The first
  empty report, question and successful second attempts are distinct
  in the live and completed Activity data. Never persist assignment
  names with the structural receipt.
- Allow skip on the exact open question at revision 16. Supplying
  another answer would require a new revision. A wrong question
  still fails. The matching skip permits a join without synthesis.
- Use the inline workflow's pricing requirement at discovery,
  admission and revalidation for workflow and synthesis. A
  worker-only limit does not constrain project roles. A positive
  parent threshold needs verified prices in the workflow, including
  when that parent only warns in chat. Keep the direct worker rule.
- A model review now distinguishes multiple live reports in a
  project from one worker result with its five-minute return limit.
  Exercise workflow, synthesis and direct workers for one task
  and for the chat.

All 44 core scheduler tests passed. The first focused CLI pass found
six mismatches in the new assertions. Both hosts correctly required
two decisions for the guide prompt. The empty report had a generic
diagnostic. Recognize that adapter evidence explicitly. All 32
project journey cases then passed in both hosts combined.

All 28 integrated checks (18 cached) and seven builds passed.
CLI passed 37,152 with 84 skips in 1,442 files. Core passed 6,845
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Eighth cumulative D64 review

Both independent reviews held `a6a79a5dc..97c8e9ec4`. The general
round reported one high and two medium items. The separate defensive
round found one medium issue with access to retained records. Both
identified missing or outdated live information.

- Separate comparison facts from the choices that receive work.
  Recheck the role, permission, turn and active account. Disclose
  the alternatives at project confirmation and check the same
  labels again on admission. They get no assignment from a comparison.
  Keep withdrawal effective while others work. Label a task in
  Permissions with its project and revision. A discovery-only grant
  is insufficient.
- Count an invocation at dispatch even when a request is still
  outstanding. Refresh the Activity detail without waking a waiting
  planner. Identify the recipient before settlement and show the
  deadline in UTC to the second.
- Keep live project actions reachable for the separate lifetime of
  the eight project records. Eight unrelated inline runs no longer
  hide a retained reviewer. Test selection, release, owner disposal
  and the omitted count. Journal summaries never gain live controls.
- A single linked reviewer that asks a question and receives a skip
  finishes with a recorded failure and no report. The turn may
  explain the result once. It cannot join, plan more work or replace
  the previous reviewer. Ordinary projects can still join past an
  allowed omission.

The first compile caught a test delimiter, a widened path type and
missing test arguments. Fix those and the lint issue in the stub.
All 45 scheduler tests and 218 focused CLI tests passed. Repeated
the four packaged transport cases with the new comparison in both
hosts. Only Grok 4.7 receives synthesis work when 4.6 is also
approved. The captured EVREN cases use one selection.

All 28 integrated checks (12 cached) and seven builds passed.
CLI passed 37,157 with 84 skips in 1,442 files. Core passed 6,846
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Ninth cumulative D64 review

General review held `a6a79a5dc..b4941a166` on two medium findings.
The separate defensive sitting passed with two low findings. Resolve
all four before opening the interactive entry.

- A join freezes the reviewed source set. If a source changes while
  synthesis is running, mark the affected result stale and explain
  why a fresh review is needed. Refuse the impossible repair before
  asking for approval or spending a revision. A failed attempt with
  unchanged dependencies still supports its reviewed repair. Exercise
  both paths by changing a real directory listing during synthesis.
- The sole linked assignment, discovery and the committed synthesis
  each have no substitute after a stop. Indicate this in Activity.
  Cancel the run from a targeted stop, including a paused follow-up.
  Block further requests immediately. Wait for in-flight work and keep
  unknown outcomes. Ordinary branch cancellation remains local.
- Clarify to the planner that only a continuation includes earlier
  context. Keep the repeatable input and tool scope in a file witness.
  Remove the redundant instruction and temporary model key. Count
  the reduced payload in the retention budget.

All 49 scheduler cases passed. Lint caught untyped asymmetric matchers
in the new regression. Use the exact reason in both assertions.
All 161 focused CLI cases passed. All 28 integrated checks (12 cached)
and seven builds passed. CLI passed 37,161 with 84 skips in 1,442
files. Core passed 6,850 with one skip. Startup passed 177 controls.
Closure passed with 252 outputs, 1,191 inputs and 18 externals. The
571 CLI controls and all 23 usage and 141 secrets anchors matched.

### Step 7b · Tenth cumulative D64 review

The defensive review cleared `a6a79a5dc..fee1ee2b8` without findings.
The general review held one medium finding. A final job can settle
during an operator pause. A subsequent edit could leave a completed
project in Activity while the planner refused the changed evidence.

Keep the hold until the final result's source checks finish. Show the
check in Activity. Repeated resume requests leave the check in place and
new sends remain fenced. Check the pause generation again after the
asynchronous reads. A stopped review cannot reopen. Recheck state
changes during a model-requested resume as well. Test unchanged and
changed directories during the hold, and cancellation while the
check is pending. The changed case keeps the gap and admits no repair
against the frozen source.

All 164 focused CLI cases, 28 integrated checks (24 cached) and
seven builds passed. CLI passed 37,164 with 84 skips in 1,442 files.
Core passed 6,850 with one skip. Startup passed 177 controls. Closure
passed with 252 outputs, 1,191 inputs and 18 externals. The 571 CLI
controls and all 23 usage and 141 secrets anchors matched.

### Step 7b · Eleventh cumulative D64 review

The defensive sitting cleared `a6a79a5dc..d8100d8eb`. The general
check held two medium issues with natural language requests.

- Recognize the grouping verb and its object independently of the
  dimension. Splitting reviews by package, ownership boundary, folder
  or feature does not require a model with that name. Continue to
  enforce an explicit reviewer before or after that instruction.
- An explicit request for `delegate_task` or `invoke_agent` can also
  mention independent workers and a project. Preserve direct launches
  unless the person requested a workflow or discovery and planning.
  Keep preview, quoted content and conditional review checks first.

The grouping cases passed with 151 intent and delivery cases.
The subsequent focused checks covered the available tools and actual
direct launches in both interactive hosts. A project request grouped
by package and the original topic example both reached scope and
assignment review.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,177 with 84 skips in 1,442 files. Core passed 6,850
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Twelfth cumulative D64 review

The general review held `a6a79a5dc..cdf1792ce` on two medium
findings. The independent defensive review held one medium item.

- Multiple agents can describe an authored graph or an existing
  workflow. Preserve the literal preparation and saved launch paths,
  including their tool offers. Ask for review of an unspecified
  multi-agent workflow before inferring interactive execution.
- A model that paused work gets an opportunity to resume. After an
  unchanged observation, keep the planner waiting without more
  provider calls. A local wake timer cannot count as evidence of
  progress. Resume, new operator direction or cancellation wakes
  the wait. Check the reservation boundary as well.
- Subscribe an active follow-up to the permissions behind its
  evidence. Withdrawing a previous scout's permission interrupts the
  pending request and releases the slot after settlement. Withdrawing
  an unrelated permission leaves the reviewer running.

All 201 focused CLI cases passed. Type the new wait spy explicitly
after the first lint pass and check all 42 project cases again.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,181 with 84 skips in 1,442 files. Core passed 6,850
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Thirteenth cumulative D64 review

The defensive review cleared `a6a79a5dc..de12c4a50`. The general
review held one medium issue. A question about a workflow reached
the runtime prerequisite check even on an agent with no tools.

Let the active root explain or translate examples in text if a
workflow preview is unavailable. Limit the offer and the actual
batch to no tools and suppress tool discovery for that turn. An
execution request still needs the normal host and permissions.
Verify both hosts with empty grants and with only `read_file`, the
following ordinary turn, denial of an actual launch and a mixed
batch. All five focused tests passed.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,186 with 84 skips in 1,442 files. Core passed 6,850
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Fourteenth cumulative D64 review

The independent defensive review cleared `a6a79a5dc..f67fa8d25`.
The general review held one medium mismatch between directory
instructions and granted tools.

Select fixed, authored instructions for the actual file, listing,
find and text search grants. The planner gets only four booleans from
the session's grant set for this instruction. The generated specialist
sees guidance for its own subset. Neither assignment text nor tool
descriptions supply system text. If the root has no project reads,
explain the limitation. No change to admission or dispatch authority.

All 16 prompt and seven adaptive document tests passed. Narrow the
test's parsed inline agent before reading the fields after the first
type check identified the reference variant. The complete authoring
suite passed 59 tests. The earlier local planning observations predate
the grant-specific instructions. They establish no success rate for
the new wording.

All 28 integrated checks (18 cached) and seven builds passed.
CLI passed 37,186 with 84 skips in 1,442 files. Core passed 6,855
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Fifteenth cumulative D64 review

The defensive sitting cleared `a6a79a5dc..719de1604`. The general
review held one medium issue. The word "only" in "read-only" or a
trailing scope restriction forced explicit execution requests into
preview. Distinguish these restrictions for an initial imperative.
Require a scope decision even for the exact read-only form. Keep
negations, quotations, conditions and previews ahead of this route.
The original wording still reaches both the planner and the operator.
All 17 targeted classifier and live host checks passed, including
refusal before any assignment on both surfaces.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,199 with 84 skips in 1,442 files. Core passed 6,855
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Sixteenth cumulative D64 review

The separate defensive review cleared `a6a79a5dc..809972c98`.
General review held two medium findings.

- Distinguish reviewer counts and team descriptions from model names.
  Continue looking for a recipient after a non-recipient phrase.
  Keep an explicit role directive binding even if the chosen name
  resembles a number. Verify matching and mismatched proposals at
  admission.
- After a skipped or locally cancelled required review and declined
  partial result, keep the gap and confirmed independent results.
  The project failed to meet its requirements. A global stop still
  cancels the project without retaining these results. Skipping the
  discovery question leaves no viable plan, so finish with one
  explanation as for a skipped linked question.

All 101 focused intent and project cases and all 50 scheduler
cases passed.

All 28 integrated checks (18 cached) and seven builds passed.
CLI passed 37,210 with 84 skips in 1,442 files. Core passed 6,856
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Seventeenth cumulative D64 review

Separate defensive review cleared `a6a79a5dc..0bae862aa`.
General review held two medium findings.

- Q21. A request to run a project review and summarize its findings
  now leads to scope review on both chat hosts. A request to summarize
  an example, a quotation, a restriction to a simulation and a negated
  instruction remain previews. An output clause never grants execution.
- Q23. A proposed directory assignment to a file identified during
  discovery could consume a worker attempt before the caller could
  correct the input. Check complete path references against matching
  entries in the already required repeat of the approved listing.
  Retain no listing and make no extra filesystem call. Ignore links
  and changed listings. Do not reveal a path in a refusal.
  Author review also found an interval between a scout finishing and
  its report reaching the planner. Require the observation before a
  revision. The fixture refuses an early proposal, then the wrong input
  kind, then accepts a file read and joins without repeating discovery.

All 246 focused cases across the five suites passed, including both
chat hosts, the planner wire, evidence and scheduling.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,217 with 84 skips in 1,442 files. Core passed 6,856
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Eighteenth cumulative D64 review

The defensive review of `a6a79a5dc..95ba2a452` found no material
deviation. General review held three medium findings.

- Q21. Match project nouns as words and retain Turkish inflections.
  A request for independent workers to review reports, projections or
  deposit records must not switch tools because of a partial word.
  Both interactive hosts keep the direct delegation offer.
- Q20–21. Resolve explicit assignments such as “Savant for the scout
  and Grok for synthesis” before the surrounding review wording. Keep
  an effort qualifier, team description or focus separate from a
  recipient. Test proposal admission and refusal for mismatched roles.
- Q27 and Q29. A new file read by a linked worker can change while its
  question waits, even when an earlier directory listing remains valid.
  Close that assignment with a reason in Activity and release the
  original selection without consuming it. Do not reset the planner
  into a lookup and repair sequence it cannot use. Offer only fields
  and correction hints for the selected follow-up.

The focused checks covered 243 intent, scheduling and delivery cases,
then 27 cases including changed evidence before planner preparation or
an answer, and the follow-up tool definition on both interactive hosts.

All 28 integrated checks (12 cached) and seven builds passed.
CLI passed 37,230 with 84 skips in 1,442 files. Core passed 6,856
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Nineteenth cumulative D64 review

The separate defensive review cleared `a6a79a5dc..47c36e70f`.
General review held two medium findings on reviewer continuity.

- A continuation reserves the specific source attempt. A new, approved
  repair of the source can supply an eligible conversation even when
  an earlier optional branch is stale. The current-attempt check feeds
  both task lookup and the selection in Activity. Keep the original
  reservation for an uncertain send against the original attempt.
- At the eight-record bound, preserve active conversations and pinned
  reports. A failed follow-up can have no result, context, brief or
  fixed plan. In that case keep only the existing Activity outcome.
  When every slot is held, decline a new record. An unheld replacement
  for the same ID retires the old ledger entries and invalidates its
  selection.

All three new scheduler cases failed on the earlier revision. Four
cases reproduced the record pressure issue. The initial correction
also blocked a legitimate same-ID replacement and was narrowed before
commit. All 53 scheduler and 55 project tests passed.

All 28 integrated checks (15 cached) and seven builds passed.
CLI passed 37,231 with 84 skips in 1,442 files. Core passed 6,859
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Twentieth cumulative D64 review

The separate defensive review including 2.6.O cleared
`a6a79a5dc..e7da21e73`. General review found a medium issue in the
[Turkish acceptance request](../../../analysis/dynamic-workflows-2026-12-17.md#preserve-the-original-acceptance-scenario).
The original detector recognized the request, then treated the suffix
`yla` in `ajanıyla` as the recipient. It refused the
requested Grok synthesis on both hosts. Use a complete word and the
Turkish instrumental construction for a named scout or synthesizer.
An ordinary object of the verb does not specify a recipient.

Twelve assertions failed on the old path, including both transport
fixtures. After the correction, the 150 intent, project and transport
tests passed. Both chat hosts used Savant for discovery, four reviews,
one selective repair and tool-free Grok for synthesis with synthetic
responses. When offered the other provider for that same request,
both refused before the scope decision. No scout or final call ran.
These checks exercise the bundled provider adapters with controlled
connections. They do not measure model comprehension or live access.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,255 with 84 skips in 1,442 files. Core passed 6,859
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Twenty-first cumulative D64 review

The separate defensive sitting including 2.6.O cleared
`a6a79a5dc..7e02fa457`. The general reviewer identified one medium
issue in Q22. Pausing during a lookup after spend admission could turn
a local hold into a provider refusal. Both packaged transport cases
failed before the correction. Standalone chat lost the planning turn
after discovery. Home lost a reviewer and the synthesis.

A pause now invalidates the earlier source check until the same owner
rechecks it. The [dispatch hold](../../../reference/shared-core/llm-provider-seam.md#operator-pause-before-dispatch)
stays with one invocation through key lookup and transport preparation.
The host waits before entering the registry transaction. No new
reservation, retry or deadline. Synchronous authority checks still
precede the connection.

Both Turkish transport controls now pause inside address resolution.
No connection opens during the hold. They finish the same repair and
synthesis with matching usage. Two project controls change evidence
across a complete pause and resume. The planner and worker decline
both sends. The 203 chain and invocation lifetime tests include repeat
holds, withdrawal, cancellation and a single dispatch.
The LLM suite passed 3,108 with 11 skips.

All 28 integrated checks (8 cached) and seven builds passed.
CLI passed 37,257 with 84 skips in 1,442 files. Core passed 6,859
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Twenty-second cumulative D64 review

The defensive sitting passed `a6a79a5dc..7328dd903`. General review
held a medium finding. In a request for a review **with no file
changes**, the classifier took `no` for a model. It could refuse the
correct plan even with a later named reviewer. Ten controls reproduced
this before the fix.

Check negative scope by the determiner and its following phrase for
all three roles. Continue looking for a named recipient. Preserve an
isolated model name and an explicit assignment. Test no assignment,
the correct choice and a different model before the first approval.
The two focused suites passed 156 controls. The integrated suite
retains both original team size forms as well.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,269 with 84 skips in 1,442 files. Core passed 6,859
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Twenty-third cumulative D64 review

The separate defensive review including 2.6.O cleared
`a6a79a5dc..292bcd337`. General review identified one medium routing
defect across Turkish and English. The recipient parser recognized a
curly apostrophe in `Grok’la`, but the earlier origin check treated
it as a quote. A request to run without editing files also stopped at
preview.

Normalize the apostrophe for quote detection only at the Turkish
instrumental suffix before a role verb. Keep the original brief.
Allow a complete file restriction at the end of a sentence to reach
scope review. Leave coordinated negations and execution restrictions
under the existing preview guard. Neither form receives automatic
permission.

Seven cases failed on the old guard. All 106 intent tests passed with
the fix, including the full Turkish request, both apostrophes, a
qualified scout, enclosed quotations, examples and negative cases.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,282 with 84 skips in 1,442 files. Core passed 6,859
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Twenty-fourth cumulative D64 review

The separate defensive sitting including 2.6.O cleared
`a6a79a5dc..1d14bfa33`. General review found two medium issues.

1. A quantified team request such as “at most two independent
   reviewers” could turn `at` into a required recipient and hide a
   later “Reviews by Savant.” Recognize the bounded team phrase
   through its noun, preserving standalone names and explicit roles.
   Sixteen assertions failed before the change. Test limits and
   ranges with absent, matching and conflicting model choices.
2. “No synthesis” inverted the final role into a requirement. With
   the production predicate, all four negative controls failed. The
   project now computes one preference for the prompt, opening schema
   and host. Reject a plan with an excluded final role before scope
   review or dispatch. Preserve positive and optional forms, including
   an unrelated file restriction.

The [operator guide](../../../reference/cli/chat-session.md#adaptive-project-reviews)
covers the syntax and limits of these requests. The five focused
suites passed all 340 tests. Type checking and changed-file lint passed.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,311 with 84 skips in 1,442 files. Core passed 6,859
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Activation in interactive chat

General review and the separate defensive security sitting on
`a6a79a5dc..8345eaaaa` cleared D64 with the interactive path treated
as enabled. The latter covered generated execution and recipients
under 2.6.O. These were independent inspections of source, controls and
recorded results. They do not establish live account, model, physical
terminal or participant qualification.

The remaining low observation concerned a wasted correction. The host
already rejected a synthesis when the brief excluded one, but the
model could still see the optional field. Carry the same three-state
role through the host, authored instructions and opening schema. Omit
the field under exclusion and keep the execution check independent
of model behaviour. Nineteen prompt tests (three new role cases in
preview and review) passed.

Removed the temporary gate and all five test overrides. Both paths
share the interactive host check. Keep ordinary drafting in plain
chat, and the inherited workers, static executor and saved routes.
The five focused CLI suites passed all 340 tests with the real entry
condition. CLI and core type checks, purity and changed-file lint
passed.

**Local rollback and shell baseline.** The CLI owner kept the disabled
build `8345eaaaa` outside the tree with its migrations and the same
dependencies. The first rehearsal lacked the sibling `drizzle` directory
and status exited 9. Including the build's actual migration set cleared
that rehearsal. On copies of four fresh histories (success, failure,
input park, simultaneous approval and review) read JSON status and logs
with activated, disabled and activated builds in order. All 24 reads
matched on both channels and exit. The runs and run events stayed
unchanged. The log sequence matched the original events. This is
built CLI evidence, not an installed consumer or a live provider run.

- Compared 94 discovery and shell invocations, 168 loaded history
  commands (243 runs and chats), and 36 aggregate pause checks.
  No differences after normalizing temporary project paths. None
  of the 46 discovery fixtures wrote operator state. Exclude one
  earlier baseline attempt that overlapped dist replacement and
  exited 9 on a 100-column status read. The stable repeat and new
  build each completed all 36 controls.
- Compared 24 actual local workflow processes. Four outcomes ran
  over redirection, CI, JSON, quiet and verbose. The success and
  failure also ran in 80 and 100 column pseudo-terminals. All matched
  after normalizing generated IDs, durations and timestamps. Compare
  the final terminal blocks, excluding transient cursor frames. Four
  additional Ctrl+C checks on one and two gates confirmed cancellation.
  The stale running label in the last block belongs to unit 9.
- To withdraw the offer, stop new interactive sessions on this build.
  Stop active reviews and let in-flight work settle. Use the disabled
  entry condition on restart. No new persistence format. The in-memory
  handles cannot restore authority. Retain safe history and review
  unsettled requests before trying work again. Neither this exercise
  nor the performance evidence
  qualifies a live account.

All 28 integrated checks (12 cached) and seven builds passed.
CLI passed 37,311 with 84 skips in 1,442 files. Core passed 6,862
with one skip. Startup passed 177 controls. Closure passed with 252
outputs, 1,191 inputs and 18 externals. The 571 CLI controls and
all 23 usage and 141 secrets anchors matched.

### Step 7b · Check after activation

A new general inspection and separate defensive inspection of the
activation diff `8345eaaaa..2367fe261` agreed on a mismatch. There
was no change to authorization. A required final model was still
optional in a preview's model-facing schema and the instructions
only mentioned the requirement for execution. A correct host
refusal could cost another planning call.

The schema assertion failed before the correction. Select the
required variant for previews and share the role instruction.
All 19 prompt tests passed. Three new host cases exercise six
admissions with and without the final step for required, excluded
and optional roles. No dispatch occurred. The existing execution
check remains authoritative.

## Step 8a · Scripting and command results

[Unit 9](scripting.md) includes the command tables, settings cleanup,
problem guidance and observable progress as well as the last workflow
screen. It does not resume Wave 3. Before editing, an independent
baseline review and a second read of the earlier plain-output
regressions led to these decisions.

1. Share a framework-free receipt and continuation model. Keep the
   existing redirect, CI and JSON bytes, the reader's exit and the
   event order. Reuse the original plain terminal line. Bind a parked
   action to an aggregate pause, the actual gate type and exact
   allowance. A command shown as a next step inspects the state.
   Carry forward no choice or guessed answer. Use the validated
   ID builders and preserve bounded, masked values.
2. Join active, historical and followed facts at the same point in
   the ordered stream. Keep native credits, reservations and settled
   amounts separate. Qualify filtered and partial evidence. Test the
   active empty prefix and late settlement. Share the existing usage
   fold, including held estimates and unknown prices.
3. Measure list columns in display cells, including wide and narrow
   terminals. Fall back to a labelled layout that keeps IDs and
   money whole. Apply the appropriate terminal, verbosity and channel
   rules to progress, problem remedies, the legacy permission scope
   and plain-chat help. No extra network request, blocking pager or
   implicit consent.
4. Compare builds and scripts with captured output, including failures
   and unsupported grammar. Update the command reference against the
   shipped parser. Keep the earlier aliases and explicit Wave 3
   owner and tests for the planned parser and diagnostic transitions.

### Output and incident inventory before Unit 9

The syntax scan follows the [planning filter](../../../analysis/diagnose-mode-2026-12-16.md#planning-evidence).
Its file counts on `36b0f6182` match the earlier seven counts. Applied
to `97c8e9ec4` before activation, the same filter counted
1,327 files and 2,034 catch clauses. These numbers describe the source.
They count neither incidents nor coverage. Direct property calls to
`writeErr` and `writeErrAcknowledged` are separate columns, as are the
two stdout methods. There were no direct `console` calls.

| CLI source | stderr | acknowledged | stdout | acknowledged |
|---|---:|---:|---:|---:|
| commands | 70 | 16 | 145 | 12 |
| run-core | 10 | 0 | 1 | 0 |
| process | 6 | 1 | 1 | 1 |
| engine | 4 | 1 | 0 | 0 |
| authoring | 2 | 0 | 0 | 0 |
| home | 2 | 2 | 2 | 5 |
| chat | 1 | 2 | 1 | 4 |
| db | 0 | 1 | 0 | 0 |
| mcp | 0 | 0 | 0 | 1 |
| program.ts | 1 | 0 | 1 | 0 |
| render | 1 | 0 | 10 | 1 |
| run.ts | 0 | 0 | 1 | 0 |
| secrets | 0 | 0 | 0 | 5 |

Follow the producer behind each write. Preparation emits effort,
listener and price warnings. The driver owns departure health, remote
decisions and inline gate failures. The one-shot agent owns the stdin
note and its runtime warnings. Listings can warn about a missing
project or global lookup. The chat loop owns live, compaction,
reselection and startup notices. Print chat separates verbose tool
names, failure, missing text and incomplete replies from answer bytes.
Separate those outcomes from renderer failures and cleanup. A
suppressed warning, returned error or recovered attempt can occur
without a write. No stream interception can supply that inventory.

### Step 8a · Operator results and compatibility

The CLI owner implemented the plan after the 7b activation. The last
7b preview correction was verified in the same workspace run. Keep
its commits separate.

- The final run block and history distinguish a gate opening, a parked
  run and a terminal outcome without a recorded result for one node.
  Ctrl+C with one or two question cards previously left a running
  label under the cancelled headline. Both cases failed in isolation
  before the correction. The live view still owns progress. Use an
  observed duration ahead of rounded wall time. On a fresh history
  example the latter had made a measured 9 ms look like zero.
  A follow cursor accumulates the same ordered usage facts through
  settlement. Filtered output identifies its limits.
- Keep shell lists complete in their existing scope. Human tables
  measure display cells and move long fields below their labels.
  The table checks cover 0, 1, 25, 26 and 243 rows. The settings
  and permission messages identify global legacy removal, separate
  key cleanup and the unchanged live controls. MCP confirmation
  states that approval is remembered. A gate still starts with the
  rejection choice.
- Use the literal subcommands in help. Keep the alias executors,
  current price grammar and the separate manifest. Mark future JSON
  discovery as proposed. Plain chat teaches `/help`. Network progress
  uses one fixed announcement per eligible operation. A redirected
  error channel initially received the notice even with the other
  streams interactive. The regression check failed first and now
  passes.
- Follow [ADR-0122 `2](../../../decisions/0122-the-home-is-the-interactive-product.md)
  and [ADR-0139 `1](../../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)
  for the existing machine paths. SH-19's ASCII separators apply
  to the new shell layout. Preserve existing punctuation in
  byte-protected plain output. Keep Unicode in the recorded values
  and strip terminal controls before joining fields. Help and
  plain-chat guidance have their own reviewed copy changes.
  [Wave 3](../phase-2.5.5-hardening-and-remediation.md) still owns
  parser and diagnostic transitions.

**Checks before review.** The 24 focused files passed 885 tests
before the redirected stderr fix. The second focus passed 101 tests
including the new preview cases, the chat list and redirected stderr.
Changed-file lint caught counted spaces in two layout assertions.
Use explicit quantifiers. The first full run passed 27 of 28 checks.
Restore the exact permission unavailability sentence at dispatch.
Keep discovery guidance in `/help`. Check the new gate type and
allowance in both reducer expectations. All 156 cases across those
three focused files passed. The six workload tests passed, including
collection of 650 permanent cases (two more log examples) and
45 parser tests (eleven new compatibility cases). All 71 joined
native children remain required. A second run
found a stale shell-guidance exception after the plain dispatch
was restored. Remove that exception. The combined four focused
files passed all 238 tests.

**Built-command comparison against activated 7b.** No provider, remote
server or paid operation. Reused the same synthetic histories and
normalized temporary paths. Every compared exit matched.

| CLI runs | Output and status |
|---|---|
| 46 discovery | No home writes. Fourteen text differences in help and parser help including both orders with `--json`. Help remains text. |
| 48 fresh homes | Six differences. The two terminal widths now give interactive guidance for missing status and logs and scope on permission listing. |
| 168 history | All 56 terminal layouts changed. The 112 other cases matched including CI, JSON, quiet and redirection. |
| 36 gate states | Twelve terminal layouts changed. The other 24 matched. Recorded human questions and budgets remained distinct. |
| 24 local workflows | All normalized results and event order matched, including both widths on success and failure. Exclude transient redraws from the terminal comparison as in 7b. |
| Four interrupted prompts | The single input and two-decision cases at both widths ended with no result claimed for the interrupted nodes. Preserved exit 1 and the cleanup notice. |
| 24 reader checks | Current, disabled and current again on new histories. JSON status and replay agreed. No changed run rows, events or business replay. |

This is a check of the built development CLI. It cannot prove release
packaging or a physical terminal.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,345 with 84 skips in 1,443 files. Core passed 6,862
with one skip. Startup passed 177 controls. Closure passed with 256
outputs, 1,196 inputs and 18 externals. The 573 CLI controls and
all 23 usage and 141 secrets anchors matched.
### Step 8a · Review round one

Three separate reviews covered usage and replay, operator experience
and command controls. All requested changes. Verified and corrected
the following findings.

- A followed total of 12 appeared to pass on the last two digits of
  a price. The transient cost notification did not provide lasting
  attempt evidence. The test now settles two attempts in the store,
  checks the whole token field and compares a later replay. The exact
  assertion failed on the original fixture.
- A persisted node pause can precede the run pause. Mark the gate open
  and the step waiting until the aggregate event names it. Hold the
  choice guidance until then. Finish a human step on its matching
  decision and clear the stale pause. Keep budget companions distinct.
  Check both a subsequent pause and a completed run.
- Use the invocation owner's existing durability result. Show the
  unconfirmed state or the new owner's precedence and the status
  command. The view can no longer offer replay as a confirmed end
  for an uncertain recording. Check both the driver and its mounted
  summary. Update the reference for interactive and redirected gates.
- Keep the original plain chat introduction on stdout. Give the
  help hint on a live stderr outside CI when decorations are enabled.
  Restore scripted permissions guidance with a populated list,
  unreadable verification state and locked keychain. Preserve the
  interactive account of the cleanup scope.
- Measure MCP details separately. The regular HTTP row failed at 80
  columns with the connection text appended. Keep each value intact.
  The 513-registration page checks widths 80 and 100.
- Keep refresh remedies with the affected account. Distinguish
  environment-only routes and unavailable listing. Announce each
  eligible destination class once, including admitted imported route
  checks. Combined catalog and account refresh and the imported route
  request initially missed the provider notice. Verify both with
  offline dispatch, a local fixture and no new permission or request.

Before the final ordering change the focused suite passed 1,277 tests in 36 files. Type checking and
lint passed after updating the renderer test seam and matching the
plain introduction in the screen wording check.

Three activation tests exposed a conflict with held stderr. A hint
could precede mandatory effect disclosure. Wait for activation and
require terminal input as well as live stderr. All eleven focused
activation, interruption and driver cases passed without changing
the disclosure tests.

The first successful suite produced 257 runtime modules against the
existing 256 limit. Place shell progress and the chat hint with the
terminal capability checks. Keep the limit and the dependency graph
checks intact. A first comparison overlapped a CLI rebuild and three
discovery processes lost their entry or a chunk. Discard the sample.
Use a stable build after the checks.

**Step 7b follow-up.** A fresh cumulative review and a separate
defensive sitting through `e512a0c81` both cleared the activation,
including the 2.6.O check. Two low findings remained. Make a named
final recipient required in the opening schema, after applying any
exclusion. Ask for discovery of final choices only when requested.
Three focused assertions failed first. All 233 tests passed after
the changes. The authority at admission stays unchanged.

**Packaging boundary.** At `ca02c1616` the package step refused
the single development asset. This host has only the macOS arm64
`development-current` inventory. The [packaging rule](../../../reference/cli/packaging.md)
requires all eight validated release targets. No release archive or
installed-consumer proof resulted. Keep that qualification open.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,354 with 84 skips in 1,443 files. Core passed 6,862
with one skip. Startup passed 177 controls. Closure passed with 256
outputs, 1,195 inputs and 18 externals. The 573 CLI controls and
all 23 usage and 141 secrets anchors matched.
### Step 8a · Review round two

Three fresh reviewers read `e512a0c81..77f66d1b3` across receipts,
operator journeys and scripting. All requested corrections.

The repeat against the activated 7b build after the previous fixes
was stable. All 322 command exits matched. The 94 discovery and fresh
home processes showed 14 expected help changes and six terminal
changes. The 168 history and 36 gate cases changed only the 56 and 12
terminal displays respectively. The 24 normalized workflow results
matched. Four real Ctrl-C prompts ended with cancellation, and 24
new, disabled and restored reads agreed without changing a ledger.

**Verified corrections.** Nine focused tests failed before repair.
The additional check for a new node after an earlier aggregate
pause ran after the first held-terminal assertion was corrected.

- An outbox cancellation can finish work while the last durable row
  is still paused. On the terminal, put that result first, mark the
  usage as recorded only and withhold live choices. Cover both
  status forms. Preserve the scripted raw row and `terminalHeld`.
- A media job can finish and release a sibling after a run pause.
  Clear the interactive pause on further node activity. Require a
  new aggregate before describing choices. The follow stop rule and
  exit stay intact. If a cancellation commits as the follower prints
  the pause, recheck the same pause sequence and gates before giving
  choices. Ask the user to inspect status if that evidence changed.
- A shortened or masked result with unconfirmed recording keeps the
  omission note without promising that the full answer is on disk.
- For an unavailable catalog plus skipped accounts, name the
  fallback in the existing terminal error. Keep exit 2 and the
  redirected and JSON contract. An account listing leaves no paid
  check receipt. Give a listing-specific remedy. Keep distinct
  internal spaces in model IDs and escape line separators.
- Keep the full ISO timestamp on provider checks. The fixture can
  now distinguish 50 observations one millisecond apart. Separate
  long chat titles from usage where necessary. Check 40 and 80
  columns. Explain stacked run listings and compare the guide with
  the `v0.1.1` command registrations and current descriptors.
  The earlier package uses the flat chat commands and lacks `/help`.

A controlled local MCP command also confirmed no progress before
consent and one notice with the reviewed digest. The focused pass
covered 354 cases in 11 files. Type checking and lint passed.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,356 with 84 skips in 1,443 files. Core passed 6,862
with one skip. Startup passed 177 controls. Closure passed with 256
outputs, 1,195 inputs and 18 externals. The 573 CLI controls and
all 23 usage and 141 secrets anchors matched.
### Step 8a · First cumulative D64 review

Both the fresh general pass and the separate defensive sitting on
`e512a0c81..c960950e7` passed 2.6.O and held for a medium finding.
A timeout after a confirmed pause can precede final settlement. A
held cancellation can also leave the history reader at that same
pause. Verify the outbox read-only before describing choices during
interactive follow and use the same evidence as status. A held
terminal, a timeout or an inaccessible outbox withholds the choices.
Mark the last recorded log state separately. Keep the original
filter, termination and exit rules. No new outbox read for redirected
or JSON follow.

The held-follow assertion failed first. The focused pass covered
211 tests. One controlled history now compares status and both follow
filters on confirmed, held, unreadable and timed-out pauses.

The stable second-round build repeated all 322 command comparisons
with the same differences, four cancellation trials and 24 readbacks.
Twelve additional invocations on independent copies exercised nested
and flat list, resume and export plus help for each spelling. Both
lists and both synthetic exports succeeded. A missing resume target
gave exit 2 for each spelling. Each pair of operations matched on
both output channels. Help reflects the command spelling. The
released spelling was checked against the source tag.

All 28 integrated checks (24 cached) and seven builds passed.
CLI passed 37,357 with 84 skips in 1,443 files. Core passed 6,862
with one skip. Startup passed 177 controls. Closure passed with 256
outputs, 1,195 inputs and 18 externals. The 573 CLI controls and
all 23 usage and 141 secrets anchors matched.
### Step 8a · Second cumulative D64 review

Two fresh inspections covered `e512a0c81..62a559e14`. The full
cumulative review and separate defensive sitting both passed,
including 2.6.O. No blocker, high or medium finding remained.
After the correction 168 history and 36 gate processes again changed
only the 56 and 12 terminal displays. Preserve the separate Wave 3,
installed-package, physical terminal and Q18–Q19 qualifications.

## Step 8b · Local incident recording

Before implementation, review the [unit](diagnose-mode.md), its
[analysis](../../../analysis/diagnose-mode-2026-12-16.md), ADRs 0234
and 0235, the operator settings, approval and delivery standards
and the MVP-7/9 handover records. Unit 9's output inventory traces
visible effects. Extend it to the operations behind those effects
and to outcomes with no display. Reconcile with the revised CLI and
provider work. The native and termination boundary needs its own
[decision](../../../decisions/0250-coordinate-private-diagnostic-files-in-the-cli-adapter.md).

1. Start with producer outcomes and ownership. Validate a new record
   containing only fixed facts. Reject unknown fields, unsupported
   versions, accessors and excess input before storage. Reconstruct
   the same fixed vocabulary from reviewed rows. Test a normal
   negative probe, a warning that never prints, a returned failure,
   a handled child and an uncertain call. Observe live events once.
   Never read an exception, terminal buffer or arbitrary payload to
   guess an incident.
2. Prove one complete failed tool path, from initial activation through
   private write and review. Keep a narrow presence check ahead of
   real-command admission. No database or config recovery can restore
   consent. Bind the operator generation and folder identity at
   publication. Run two writers, a competing stop, loss of a writer
   and accidental file damage. Reserve space before a stage, attest
   closure before removal and give support copies separate custody.
3. Add the recording owner and the remaining producers. Time from
   the oldest pending event. Recheck pauses, shortened intervals,
   pressure, failure, retry, uncertainty, crash, expiry and withdrawal
   with both synthetic clocks and real processes. Keep diagnostic
   faults out of command result selection. Hold the existing exit
   deadline including the final attempt to save.
4. Expose Settings only after the storage tests. Review the private
   destination, effect on future commands and end time. Preserve
   keyboard focus and drafts across both chats and Home. Keep warnings
   readable at narrow widths. Rebuild a single selected incident and
   optional surrounding events. Only the confirmed local preview
   bytes may become a separate report. Check recovery, removal, the
   [two integration journeys](verification.md#repeatable-integration-journeys)
   and the [feature documentation](manuals.md#after-diagnose-mode).

**Preflight.** The integrated CLI at `62a559e14` passed 345 tests
in the fifteen settings, execution, cleanup and lazy-entry suites from
the [baseline](../../../analysis/diagnose-mode-2026-12-16.md#planning-evidence).
Using the same source filter as unit 9, the new syntax inventory has
999 CLI sources and 333 package sources. Of 2,039 catch clauses, 907
omit a binding. There are 332 direct promise catch calls, 101 direct
`writeErr` calls and no direct console call. These counts measure
syntax only. Neither terminal output nor a catch is the definition
of an incident. The [logging standard](../../../standards/logging-and-observability.md#cli-failure-observations)
already incorporates D34 for the CLI. The other hardening items
stay separate.

The [provider handover](../mvp-9/handover-2026-12-15.md),
[PR 106 corrections](../mvp-9/pr-106-corrections.md) and
[Web results](../mvp-7/results.md) keep partial discovery, a failed
provider check, delivery uncertainty and policy decisions distinct.
A diagnostic record cannot be used to confer access or establish
a payment. No live credential, model call or network request is
needed to qualify the local recording path.

**Decision review.** Independent reads of the design and written
ADR addressed ordering across homes, the private staging and quota
boundary, crash recovery, writer shutdown and expiry at publication.
Require actual settlement on normal teardown, use the same compiled
entry and preserve the original fatal deadline. The final design
review found no blocker, high or medium issue. The remaining low
clarification is in the decision. An existing participant discards
its retired queue and cannot automatically join a new recording.
The [dated amendment](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)
preserves the earlier native design. Implementation and platform
qualification remain separate obligations.

### Step 8b · Observation, storage and lifetime checks

**Engine boundary.** The [source review](diagnose-sources.md) records
the missing attempts in a recovered workflow and the distinction
between a returned failure and a refusal. Independent review before
wiring identified native repair, returned failures, observer isolation
and correlation across overlapping calls. `fad99545f`, `60b797e1d` and
`bdddb6498` address those points. The three initial suites and the
new projection checks passed 437 tests. The full gate passed 28 tasks
and seven builds. Shared passed 2,084 tests and core passed 6,866, with
one skip in each. CLI passed 37,357 with 84 skips.

**Storage.** `816ae5a64` includes private directories, kernel claims,
staged JSON Lines, separate support copies and report verification.
On the local macOS arm64 host, a second process could take the lifetime
claim only after the holder died. Replacing a directory or reaching
either deadline refused publication. The 21 CLI tests included two
interrupted commits, a truncated file, quota pressure, rotation, exact
preview bytes and a moved target during withdrawal. All 28 tasks and
seven builds passed. CLI passed 37,378 with 84 skips. An exploratory
parallel debug Cargo run lost a stage claim in
`a_cancelled_recovery_behind_a_holder_is_cancelled`. The documented
release invocation with `--test-threads=1` passed 85 tests, five ignored.
The source binding correctly refused an older helper until rebuilding
from the changed TypeScript loader. All 59 asset, artifact, checkout,
delivery and profile tests then passed. This is local development
evidence. It cannot certify a release package or another platform.

**Invocation.** The first execution check observed a presence read too
early. The corrected route preserves filesystem grant admission and the
existing dispatch and price-seed ordering. Meta operations never start
recording. The worker has a separate internal entry. The initial module
count exceeded 256. Reusing the Settings catalog profile import already
present removed a redundant dynamic edge. The independent worker load
then fit the original ceiling. The 177 compiled bootstrap controls passed.

A first built run timed out after writing its original error. The registry
freezes a copy of each owner. Waiting by object identity made the writer
wait for itself. Excluding the registered diagnostic owner from the
ordinary cleanup barrier fixed this. The same offline missing-workflow
command exited 2 before, during and after recording with identical stdout
and stderr, one classified incident and a closed recording. A separate
compiled test exercised concurrent commands and withdrawal with the
destination moved. The timer checks also caught a same-tick status poll
postponing the first write. Only a changed interval now reschedules it.


At `3cce755f1` the full gate passed 28 tasks and seven builds with
37,388 CLI tests and 84 skips. The bundle used 256 outputs, 1,213
inputs and 18 declared externals.


**Writers and consent.** Independent design review while connecting
the sources found that a replacement worker could neither recover an
acknowledged prefix nor prove it had closed the log. It also found an
incorrect shortened deadline, an early count limit, an unreachable
Stop after preference corruption and an off-state reconciliation gap.
`1f79a763c` checks the generation and exact last batch on reacquisition.
The 129th writer exercises eviction without touching a live claim.
Other checks cover shortening an elapsed window, the consent-only stop
path, recovery of a published support copy while off, loss of a writer
between acknowledgements and the separation of discarded from
unconfirmed rows. A stale participant cannot enroll by editing a peer's
new generation.

**Source integration.** `47e14e4b4`, `9a0cb1a5c` and `da96c8562`.
A late receipt was checked while a fallback ran, before return and
after return. The original response and call counts stayed unchanged.
The driver keeps the original callback identity for ownerless use.
Live host checks now read the closed private file, reject synthetic
content before printing any row and compare ordered site codes. The
worker failure and an undelivered report are separate occurrences.
Re-reading worker status and repeating the same delivery do not repeat
either one. The full gate passed 28 tasks and seven builds, 37,409 CLI
tests with 84 skips, 6,866 core tests with one skip, 2,084 shared tests
with one skip, the 177 bootstrap controls and the additional compiled
diagnostic smoke (`a006dfb42`). The bundle has 256 outputs and 1,214
inputs. The keychain integration case initially joined a fixed-count
causal suite. Moving it to a companion file preserves all 50 original
tests. Both files then passed together (51 tests).

### Step 8b · Settings and support reports

**Q18 and Q19.** The development entry and matching native component
were exercised on macOS arm64. Keep the compiled entry and its writer
closed on other targets pending their storage evidence. An adapter
implementation alone does not qualify its platform. Docker reported
its local service stopped. No external credential or paid test was
used. Qualification of installed packages still depends on the full
native asset set. The development check cannot certify an installer.

The first terminal run used the macOS `/var` alias and was refused.
The same fixture under its actual `/private/var` parent passed without
relaxing path verification. In an 80 × 24 monochrome terminal, use
`/settings diagnostics`, review, confirm, run the missing-file command
in the [guide](../../../usermanuals/en/reference/diagnose-mode.md) in
another terminal, stop, open the closed log and save one incident.
`invocation_refused` identified command startup. Delivery remained
unknown. The receipt showed a private 273-byte UTF-8 copy. The copy
matched both guide samples including blank lines and final LF. It
contained neither the missing file name nor the operator home.
The configuration bytes stayed unchanged.

The mounted terminal matrix covers Home and both chats, alternate
and inline, colour and monochrome, 80 × 24 and 100 × 30. It exercises
the draft and cursor, Settings search, warning, paging and a fresh
confirmation, including resize and a transition below the floor.
The direct popup tests also check refusal of pasted and stale answers,
editing invalid paths, preserving a report across log removal, and
deleting a report independently. A draft test first advanced only
the popup clock. The final fixture advances the shared keyboard clock,
including the guard on returning to a draft. No production lock was
shortened. The help tests caught a lost match for `operator` and a
missing key in the standalone report contract. Both were corrected.
Regenerated and read the legend changes for the three descriptions
and the two chat help views.

**Scripting comparison.** Seven missing-workflow commands on each of
four states. Plain, quiet, verbose, JSON, CI with colour disabled, CI
with quiet JSON and piped verbose JSON. Each matched its own stdout
and stderr byte for byte and exited 2 before, during, with the storage
folder moved and after withdrawal. Seven participating invocations
produced seven separate closed recordings with one error each. Median
elapsed times for the groups were 583, 979, 682 and 564 ms on this
host during concurrent tests. These are process launch through exit
times, not isolated startup timings.

**Pressure.** The TypeScript intake and compiled child used a fresh
private home per run. Generate `runtime_warning` repeatedly through
`duringCommand` and `incident`, then drain and independently count
complete lines and bytes. Compare saved, lost, discarded and uncertain.
The host ran the workspace suite concurrently. Timing is indicative.

| Warnings and pacing | Off / On p95 intake per group | Peak queue | Saved / lost | Log bytes | On drain |
| --- | --- | --- | --- | --- | --- |
| 10,000 in groups of 100, 10 ms between groups | 0.028 / 1.57 ms | 255 | 2,175 / 7,825 | 288,912 | 126 ms |
| 2,000 in groups of 100, 500 ms between groups | 0.034 / 3.52 ms | 255 | 1,983 / 17 | 262,632 | 211 ms |
| 2,000 in groups of 20, 100 ms between groups | 0.015 / 0.72 ms | 228 | 2,000 / 0 | 264,893 | 198 ms |

Off produced no queue or log. The first run's parent RSS went from
125.2 to 126.0 MB Off and 128.2 to 174.6 MB On. These figures include
the test process, exclude the isolated child and do not measure retained
heap. In every run the accounting matched the generated count. The
burst losses show why the recording cannot certify an absence of faults.

**10.6d feature documentation.** The [English guide](../../../usermanuals/en/reference/diagnose-mode.md)
and [Turkish guide](../../../usermanuals/tr/reference/diagnose-mode.md)
are indexed and linked from Settings, commands, troubleshooting,
privacy, automation and runs. See the [contract](../../../reference/cli/diagnose-mode.md).
Preserving the sample's blank lines required treating a fenced block
as one unit in the generator. Python 3.13.14 generated and checked
`site/docs/index.html`. The core build and browser suite ran with
Chrome for Testing 156.0.8078.4 in a temporary profile. The added
checks exercise both deep links, language changes on the same topic,
search and keyboard focus, navigation from Settings and troubleshooting
and back, exact warnings, narrow layout, the report paragraph break
and a visible English warning with scripting disabled. Existing fallback,
download, 18 example and six language checks passed. Browser script
type checking passed. No website was deployed.

The compiled standalone chat (`--no-alt-screen` at 100 × 30) and
Home-hosted chat (alternate screen at 80 × 24) were also exercised
in separate isolated tmux sessions. Type an unsent draft, move left,
use `Ctrl+P` and search `support`. Start, return to the draft and insert
a character before its last character. Both retained the insertion
point, showed `Diagnostics on` and stopped from a fresh Settings visit.
The local fixture counted zero calls in standalone chat and one in
hosted chat, the turn used to enter chat. Recording made no extra
call. Neither run changed the operator configuration file.

The integrated feature check passed all 28 lint, type and test tasks,
seven builds, 37,456 CLI tests with 84 skipped, 6,866 core tests with
one skipped, 177 bootstrap controls plus the compiled writer check.
The ESM closure contains 256 outputs, 1,217 inputs and 18 declared
external dependencies. The platform predicate shares the existing
internal entry module after a separate entry added a 257th output.
The original ceiling is unchanged. The eleven pinned CLI accounting
files still contribute 573 tests.

### Step 8b · Review round one

Three fresh reviewers independently checked `18885df0e..e2457fff6`.
They exercised a compiled terminal on private temporary homes, native
service transactions, synthetic clocks, a held IPC channel, real Ink
input, in-memory ledgers, scripted provider responses and the existing
event readers. Each requested changes. The CLI, core, shared and MCP
owners reproduced and corrected the following cases.

- A timed consent could appear Off, then return after clock correction.
  Retire the observed generation under the home lock and reject a
  duration inconsistent with its absolute deadline. Use the original
  start when shortening a persistent window. Check both clocks again
  on confirmation, including a 15-minute boundary crossed during review.
- A first save whose acknowledgement was lost could recreate a removed
  recording. A separate reservation now precedes delivery. Resume
  requires the existing record. Cover explicit removal and eviction.
  An identity change in saved data pauses the writer and retains the
  pending prefix for review. Only loss of authority ends admission.
- A stalled writer could consume the whole fatal budget before a healthy
  stderr received the final error. Report after ordinary owners restore
  the terminal. Keep the writer registered for its actual exit and
  preserve the shared deadline. Send a fatal event behind an older batch
  as soon as the first acknowledgement arrives.
- Keep the marker check for private and linked files. The
  [packaging contract](../../../reference/cli/packaging.md) now explains
  the read restriction when that component is missing. Test verified
  unrelated files, a marked alias after original removal, an unverified
  private file, both names of a link and an ordinary accessible file
  through full access and attachment discovery.
- Refresh a peer's edited interval or withdrawal, including on return
  from a child page. When a folder becomes inaccessible, separately
  review a switch with pending events or an unconfirmed end alone.
  Keep the same deadline. Bind a shorter retention review to the
  affected closed set. Reject transformed path pastes. A different
  preference opens on its current value and a different incident starts
  with one event even after highlighting a wider scope.
- Put recording status in the chat separator so the 68-cell status
  row keeps effort, approval mode, qualified usage and instruction
  warnings in both glyph profiles. Re-enter the command observer
  from the native input stream without admitting unrelated callbacks.
  The mounted input test starts with an asynchronous resource created
  before the command. It exercises typing and paste through Ink.
- Carry the optional observer into participating auxiliary requests.
  The isolated title child stays outside admission. Verify the single
  attempt, no pre-cancelled send and unchanged event count for review,
  authoring and sample evaluation. Suppress forwarded duplicate usage
  on worker and inline readers. Two incomplete worker receipts produced
  exactly two ordered incidents on the same root stream.
- Cover handled listener errors and cleanup advisories, failed draft
  correction, returned provider file and registry errors, export
  tracking, signed catalog outcomes and partial MCP discovery. Keep
  intentional allowlisting separate in tool mapping. Check a refused
  429, a filter stop, missing usage and a complete check in four
  attempts. Retain distinct joined receipt, effect and terminal or
  ownership conditions without changing exit precedence. See the
  [source register](diagnose-sources.md).

The compiled command comparison passed again in all 28 invocations.
Home reproduced the one-event report. Standalone and hosted chat kept
the edited draft and cursor. The local model call counts stayed at zero
and one respectively. With 2,000 synthetic warnings in groups of 20 at
100 ms intervals, the new writer saved 2,000 in one part (264,893 bytes),
with a peak queue of 236. Median and p95 intake per group were 0.45 and
0.93 ms. Final drain took 233 ms during concurrent testing. Off created
no recordings. These observations do not replace the overload trials.

The reviewer also found incorrect advice to press `r` on an unconfirmed
stop receipt. Both guides now use Enter or Esc to return and reload.
Python 3.13.14 generated and verified 242,144 bytes. The Chromium smoke
and script type check passed after the browser listener was qualified
with `globalThis`. The initial tools run exposed an outdated synthetic
85-test fixture. The actual command suite and independent inventory
already required 87. The fixture now requires all 87, with both named
failures and negative controls retained. The early CI attempt overlapped
source edits and an interim acceptance run detected the changed fixture
using its owned-file digest. Neither is acceptance evidence.

**Disabled operation after interruption.** Using the compiled entry in a
temporary home, reserve and save one canonical test row, kill only the
owned writer after its save reply and join its exit. A second child
confirmed withdrawal and read the same single row with an unconfirmed
end. Save its reviewed report while Off. Running the same missing-file
command under CI with piped input returned the original JSON, stderr
and exit 2. All managed file names and bytes stayed identical. Removing
the closed recording left the report byte-identical. Removing that copy
required a separate confirmation. A final command again matched the
baseline and Settings remained Off. Keep the reader and private-file
exclusions when disabling capture. Do not downgrade to a build without
those protections while private files remain.

The corrected tools checks passed all 1,233 acceptance tests and 21
reviewer evaluations, including the independent reader controls. The
closed vocabulary contains 69 sites after review. All appear in the
register. The count alone says nothing about unobserved producers.

On the corrected source, all 28 workspace tasks and seven builds passed.
The CLI ran 37,480 tests with 84 skipped. Core ran 6,869 with one
skipped. The compiled writer and 177 bootstrap controls passed. The
bundle retained 256 outputs, 1,217 inputs and 18 external dependencies.
All 23 usage and 141 secrets anchors matched. The eleven permanent CLI
files still supplied 573 tests.

### Step 8b · Review round two

Three new reviewers covered `18885df0e..95b32f808`. They used
isolated native storage, two terminals, a controlled provider, a
mixed MCP inventory, real delegation state transitions and a held
writer. Each requested changes.

- An empty reservation had no rows to protect it from the first
  sweep by a replacement writer. Keep it through normal retention.
  If the inventory write itself fails, release and remove only our
  exact claim after verifying the unchanged prior inventory. A first
  injected lost reply was correctly confirmed by the native adapter.
  Also fail confirmation to exercise an ambiguous publication. Check
  retry with and without a committed inventory, a replacement poll
  and the existing explicit removal controls.
- Distinguish a control record that cannot be verified from a problem
  writing to a destination. Stop local intake on the former even
  when a later read succeeds. Do not read an accessor to schedule a
  rejected event. Bind retention review to the affected set when
  selecting a known destination again. Change the age in folder B
  and return to A with two-day-old evidence. Peer removal invalidates
  confirmation.
- When a peer changes only the interval, a stale switch can seal the
  current recording. After rereading the same generation allow that
  participant to continue with a new queue. Keep the old end and
  any lost rows distinct. Do not enroll another running command.
- Recheck fatal reporting after terminal restoration while an
  ordinary writer drain is pending. Join a late fatal suffix before
  sending the end marker. Account for loss once that marker is on
  the wire. Keep one stderr acknowledgement and the existing deadline.
- Clear an obsolete pause after confirmed withdrawal. Report an
  unconfirmed end separately even when every row has been saved.
  Track changes on an open nonparticipant overview and on return
  from its child pages. Check custom seconds at 1, 10, 11, 21 and
  300. At 80 columns retain partial and incomplete status alongside
  Accept edits and medium effort in both glyph forms.
- Wait for the normalized response before linking a successful
  provider recovery. A filter or error after a rate limit stays in
  the same operation. Do not add a paid attempt, event or accounting
  call. Distinguish an unpriced cost cap from missing usage.
- Cover partial MCP discovery at shared startup, including workflows.
  Check a mixed inventory and a deliberate allowlist. Observe returned
  registry failures as well as thrown failures. Distinguish a clipped
  report that arrived, interrupted response, missing frame, dropped
  delivery and unconfirmed delivery. Check an earlier revision
  reposted during a second assignment. Repeated callbacks stay quiet.

The corrected focused runs passed 188 CLI lifetime, storage and
interface checks, 585 producer checks with one skip and 470 core checks.
The syntax inventory now has 2,082 catches. The vocabulary includes
74 classified sites. The complete isolated wire controls passed.
An earlier `pnpm run ci` on `95b32f808` reached formatting after all
workspace, migration and tools checks. Apply the sole formatting fix to
the visible-session paging change from `2a85505ea` and repeat CI.

On the round-two tree all 28 workspace tasks passed without cache,
including 37,498 CLI and 6,871 core tests with 84 and one skipped
respectively. All seven builds, 177 bootstrap controls and the compiled
writer check passed. Bundle closure stayed at 256 outputs, 1,217 inputs
and 18 external dependencies. All 573 pinned CLI tests remained present.

### Step 8b · First cumulative D64 review

Two fresh readers inspected `18885df0e..9ed07ecba` independently.
The general review returned one high and six medium findings. The
separate security sitting confirmed two of the same medium findings.
The reviews included 134 focused checks and an actual child process.
The changes below require a fresh cumulative review.

- A duration or folder edit can lose acknowledgement of the old end
  marker after earlier rows were saved. Cancelling the edit used to
  leave a closed recording that reported a successful empty retry.
  Keep the end request and the uncertainty visible. Reconcile its
  generation, recording, owner, batch and losses against durable
  state. After confirmation, save subsequent incidents separately.
  Exercise both sides of commit, including a new event before retry.
- Release a withdrawn writer even when a read-only Settings page
  stays open. Resolve staging for recordings and report copies only
  with evidence from the matching inventory. Test both a known
  failure and an ambiguous publication.
- For an intact log, retain the requested page on the first
  validation pass. Repeat the walk if gaps change the count.
  Exercise 47 events with and without a gap at offset 32. This
  removes a redundant scan. It does not bound disk latency.
- Keep the result and exit of an authenticated provider check with
  an error stop, but record the failed response. Observe returned
  registry errors in `models explain` and `provider probe`. Compare
  exits 1 and 2 and the same JSON with recording Off and On.
- Observe shared close failures once, including MCP teardown. Cover
  all four retention warnings with failing delivery and clean
  controls. A promised ready child report that expires before
  delivery is a failed return. Distinguish an in-flight return,
  a collected result and a superseded result.
- A controlled Q33 request revealed provisional and final warnings
  for one unknown title call. Keep the first observation and retire
  it by the numeric ordinal within its stream. Keep distinct calls
  and other streams independent. The compiled rerun produced one
  warning for the one unknown call. One foreground and one title
  request reached the local fixture. No model name, message, draft
  or title appeared in the recording.

All 28 workspace tasks and seven builds passed, with 37,508 CLI
tests and 6,871 core tests passing and 84 and one skipped respectively.
All 573 pinned CLI tests, 177 bootstrap controls and the writer check
passed. Referencing the queue schema from the live stream had added
a 257th module. A separate bound for concurrent partial receipts
keeps the bundle at 256 outputs, 1,217 inputs and 18 externals. The
acceptance tools detected a source edit during one run. The stable
rerun passed all 1,233 tests. CLI, media, overflow and budget smoke
checks and 21 reviewer evaluations passed.

On `9ed07ecba` the full CI command stopped at CLI packaging after
passing the workspace, migration, tools, formatting, catalog, fence,
engine and bundle checks. The standalone map control also requires
a complete package. The local native inventory covers the current
development target. It cannot prove the eight release assets.
Keep the [native assembly](../../../../tools/native-fs/README.md)
and installed tests open. No package was published.

### Step 8b · Second cumulative D64 review

Two fresh readers covered `18885df0e..dfc0d019b`. The general review
found three high issues and the separate security sitting found two
medium issues. The reviews included 195 and 122 focused checks
respectively, compiled writer and command trials and temporary operator
homes. No user data or credentials were involved.

- Compare identities before proposing an edit. On a case-insensitive
  volume, two spellings of one managed destination could hide the
  retention count and add the location twice. Refuse a conflicting
  spelling. Check the destination limit and verify any existing
  inventory and its owner before offering the change. Check again
  before probing. A second home could previously lose local recording
  after choosing a folder owned by the first home, although no reports
  or incidents crossed homes. After a definitive refusal of a sealed
  switch require a fresh view of the original generation.
- A lost link let events enter the pending batch while its replacement
  was unavailable. Suspend queue access and new observations immediately.
  Reopen only on a live response for the same generation. Preserve the
  original batch for reconciliation. Exercise repeated failed polls,
  new observations before and after recovery and ordinary verified
  storage failures. The first three controls failed before correction.
- With 95 closed recordings older than the one-day limit, the compiled
  missing-workflow fixture took 2,730 ms and saved no new event.
  Bound periodic cleanup to two removals per poll. Check elapsed time
  between removals. Reserve and append reclaim space only when required
  by the hard limits. With the same aged inventory, successive commands
  took 867 and 809 ms, with 94 and 93 total logs, including one and two
  new, distinct single-event logs. A second run took 716 and 692 ms.
  Under concurrent load the pair took 748 and 788 ms. These are local
  elapsed times with the same script results. The native 128-record
  regression checks progress between drains and a new foreground save.
- An intermittent missing second log led to a larger simultaneous
  start. Four of five groups of four short commands lost one recording.
  Give only participant admission and delivery a longer bounded retry
  on an explicit busy reply. Keep termination deadlines in force.
  The reservation and final deadline controls both failed before the
  fix. All 12 groups of four passed afterward, including during the
  aged backlog run. The compiled smoke now uses four simultaneous
  invocations.
- Model JSON results and handled provider and MCP operations bypassed
  the normal error owner. Exercise eight cases in human and JSON forms
  with recording Off and On, including unusable registry and authority
  databases and invalid TOML. Compare complete streams and exits and
  require exactly one classified event for each enabled operation.
  An overlapping rebuild replaced the compiled entry during one test.
  The stable build passed all comparisons.
- Two previously distinct help fixtures had identical test names. The
  second secrets control shard rejected the incomplete set of unique
  witnesses, despite 45 passing tests. Give each case its own index.
  Keep the pinned count, semantic witnesses and assertions intact.

- The first workspace check missed the standalone Expand frame during
  a keyboard fold over a paused reader. Check the review state and use
  the existing mounted terminal's frame loop to observe both actions.
  Preserve all assertions about the highlighted range and paragraph.
  All 25 focused cases passed.

All 28 workspace tasks (24 cached), seven builds (six cached) and
177 compiled bootstrap controls passed. The CLI ran 37,513 tests with
84 skips. Bundle closure verified 256 outputs, 1,217 inputs and 18
externals. The 23 usage and 141 secrets mutation anchors were unique
and the 11 permanent CLI files contained 573 tests. The separate
mutation runners check their semantic results.

### Step 8b · Third cumulative D64 review

Two independent readers assessed `18885df0e..916013027`. The general
round found two high and two medium issues after 690 focused checks.
The separate security sitting reported two of the same problems as
medium after 603 checks and a compiled trial. Apply the higher rating.

- One failed credential write produced two identical errors. A synthetic
  MCP input, mock OS store and actual recording confirmed the duplicate.
  Mark the normalized error at the adapter. Keep its cause private.
  Carry classification through the built-in provider handler and route
  admission. Do not report the same credential read as a second storage
  error in discovery or probe output. The mock saw one write and the
  closed file contained one `credential_failed`.
- A broken registry, unreadable MCP authority database or invalid
  configuration returned handled errors outside the top-level catch.
  The expanded comparison first failed on `models pricing` with zero
  rows. Include that path, `mcp list`, `mcp disable` and `mcp test`.
  The latter stops at local authority before connecting. All 12 cases
  now match across human and JSON output, Off and On. Each On case
  produced one event.
- Both reviewers saw an incorrect complete report after recovery.
  Keep a single interruption flag beside numeric losses. Observe no
  facts during a disconnect. Persist the flag without inferring the
  number of missing events or rewriting an unacknowledged batch. A
  test of the status and two native tests of a closed support preview
  failed before correction. All passed with and without later events.
  A type check rejected a generic stream in the new credential test.
  Use a handle-free input socket. Importing the storage schema in the
  popup added a 257th module. Kept the display calculation local.
- With a trailing slash or two in HOME the same missing-workflow
  command returned identical streams but failed to record. Remove
  only trailing separators beyond the root at both entry points.
  Keep internal path, link and identity checks. The four-command
  compiled comparison now includes both spellings.

The 43 focused cases, independent compiled comparison, 28 workspace
tasks (24 cached), seven builds (six cached) and 177 bootstrap controls
passed. CLI passed 37,516 with 84 skipped. Bundle closure verified
256 outputs, 1,217 inputs and 18 external dependencies. The earlier
`dfc0d019b` usage mutation run finished with 23 fixed, changed and
restored controls and 650 permanent tests passing. This clears the
readiness timeout observed on `9ed07ecba` for that rerun only.

### Step 8b · Fourth cumulative D64 review

Independent full and defensive reviews of `18885df0e..175a5270e`
blocked acceptance. The full reviewer ran 1,672 tests with one skip
and the security reviewer ran 557. They also reproduced failures in
temporary operator homes with local files and mock credentials.

- The full reviewer reproduced a lost output error seven times after
  closing a pipe at `run:started`. The first registry correction passed
  the native fixture but missed all three real pipe trials. An isolated
  trace showed ordinary close sealing the empty recording before
  Node delivered the stream event. Count the sticky loss of output at
  the registry and let ready callbacks run before the diagnostic
  child's ordinary drain. No wait was added to finite shutdown. All
  seven repeated built runs exited 9, kept `output_unavailable` and
  recorded one `output_failed` each. The compiled suite now closes
  a pipe deterministically before the first write.
- A failed provider import recorded two storage errors for the same
  database open. Preserve the owner's classified error. A failed
  provider history read was recorded as an invocation mistake.
  Keep the typed storage cause through its presentation wrapper.
  Invalid pages remain invocation errors. An invalid rate file now
  has a validation outcome. The built comparisons reproduced both
  the missing price incident and the duplicate database incident
  before correction.
- A nonempty batch of skipped newer events in logs or run details
  needs one partial-history warning. Tests cover a valid read, JSON,
  human output, follow and two skipped detail rows. The extra log
  case takes the pinned permanent usage inventory from 650 to 651.
  The 71 native children and mutation sites are unchanged.
- The security reviewer reproduced silent readback mismatches and
  missing cleanup warnings. Observe the mismatch at the provider,
  MCP or search key owner. Mark committed cleanup still pending in
  the command and the interactive flows. Native exceptions retain
  their existing owner. The mock tests write no real credentials.
  The search test also reproduced the missing event before correction.

All 226 focused cases, the six workload controls, tool type checking
and tool lint passed. All 28 workspace tasks (24 cached) and seven
builds (six cached) passed. CLI passed 37,523 and skipped 84. The
isolated second secrets shard on `916013027` passed, completing the
three-shard series with the other two results on `dfc0d019b`. The
usage inventory change needs a fresh run on its own revision.

The first bootstrap attempt reported no load witness for the compiled
entry. A standalone rerun on the same build passed all 177 controls,
including 17 paired human and JSON diagnostic comparisons with recording
off and on. The first witness failure remains unexplained. Closure
passed with 256 outputs, 1,217 inputs and 18 dependencies.

### Step 8b · Fifth cumulative D64 review

The independent full and defensive sittings on `18885df0e..0a773191e`
ran 704 and 304 focused cases respectively. Both withheld acceptance.
The full review reproduced a truncated turn without an exception,
missed command errors and unread history. Both identified the gap
between an authored snapshot warning and the local recording.

- A length stop is actionable even with no exception. Keep explicit
  declines and cancellation quiet. Count a repeated completion only
  once within its ordered stream.
- Classify bad command arguments at the provider, MCP and pricing
  owners even after admission. Keep the existing exit and output.
  The first pricing probe still missed a malformed model identifier.
  The corrected built checks compare twenty cases with recording off
  and on in each of human and JSON modes.
- Carry only closed notice kinds through import preparation. A
  preview can be abandoned or recalculated. Record its notices on
  successful publication. Cover the authoring advisory and withheld
  effort at their owners as well. Three built JSON imports in a
  private home returned success. The ordinary one created no report.
  The long fixture and the synthetic credential shape produced one
  closed warning apiece, `scan_incomplete` and `snapshot_review`.
  Rebind the snapshot mutation to the notice owner and include the
  additional permanent case.
- Both active and detail readers keep retrying a failed outbox read.
  Record one `history_partial` per outage, rearmed by recovery. No
  storage message or outbox payload goes into that record.

The new cases first reproduced the missing events. The focused run
passed 150 tests in eleven files. The source register now accounts
for all 78 sites. Tool lint and type checking passed. The separate
usage run at `0a773191e` completed all 23 mutation comparisons.
Five of the 651 permanent tests hit the crash worker deadline under
concurrent load. That run did not pass. Keep the original deadlines
and repeat the series separately.

All 28 workspace tasks and seven builds passed (six builds cached).
CLI passed 37,528 with 84 skips. The 177 bootstrap controls and
closure check passed with 256 outputs, 1,218 inputs and 18 dependencies.
A full source archive of `b20440331` with unchanged native sources
also passed `node tools/native-fs/build.mjs --verify-profile` for
macOS arm64. It recorded 85 Rust passes, five ignored fixtures and
13 Node lifecycle cases. The local scope remains `development-current`.

### Step 8b · Sixth cumulative D64 review

The independent complete and defensive reviews through `f0c0cf0c5`
identified three medium gaps. The full reviewer ran 363 targeted
cases and compared four output modes of a failed transform. The
defensive reviewer ran 244, including the native recording path.
The unrelated Phase 6 documentation in `b20440331` was out of scope.

- A malformed consent digest in `mcp test` now records one
  `invocation_refused`. A missing local executable came up separately
  in the same check. Report `mcp_failed` for the resolution failure,
  including from an interactive connection or attachment review.
  No approval was given and no program needed to run. An ordinary
  pending permission is still quiet.
- A missing file remains an invocation error. An invalid document and
  a valid document requesting an unsupported tool need the authoring
  classification in both `run` and `import`. Keep `validation_failed`
  through preflight. Count two independent correction attempts twice
  and the propagation of a known error only once.
- A successful draft publication lost its notices. Repeatable reviews
  now retain closed kinds alongside their original display strings.
  Only after verifying the published identity can the shared save
  record the scan and advisory notices. The test reads the private
  files and checks that the content marker did not appear.

The publication test reproduced the empty list. The compiled controls
first reproduced zero rows for the malformed digest and missing
program, then the wrong class for the invalid workflow. All 27 paired
cases subsequently passed in each of human and JSON modes with recording
off and on. The focused suite passed 562 tests in 40 files. CLI and
tool type checking and targeted lint passed. The six-package and CLI
source scan found 2,083 catches in 1,357 files.

On an isolated copy of `f0c0cf0c5` the snapshot import mutation
produced 13, 10 and 13 passing cases before, during and after removal.
The full usage controls passed all 23 mechanisms and 651 permanent
cases with the original deadlines. The concurrent workspace suite
was held until this series finished.

The workspace passed all 28 tasks (24 cached) and seven builds (six
cached). CLI passed 37,530 and skipped 84. All 177 bootstrap controls
and the closure check passed with 256 outputs, 1,218 inputs and 18
dependencies.

### Step 8b · Seventh cumulative D64 review

The general reviewer ran 336 focused tests in 20 files and 26 paired
comparisons. The separate defensive reviewer ran 205 tests and eight
paired comparisons. Both identified the same attachment classification
gap on `af0e78617`. The alternate-config case came from the defensive
sitting. The general review identified two other medium findings.

- Count rejected private agent and workflow draft candidates before
  correction. An exhausted retry presents the existing failure. Classify
  a truncated or oversized response and a local metadata read separately.
  In self-review, filtering and a failed provider stop gave eight rows
  instead of six in the combined test. Leave those two events to the
  provider. The regression now has exactly six.
- Preserve validation of selected agent YAML and Home workflow
  definitions. Keep the public error types, messages and exits. Only
  explicit wrappers can transfer an existing observation of the same
  object in one command.
- Preserve MCP resolution failures at both attachment scopes and on
  the alternate configuration path. Exercise healthy authority stores,
  including waiting for a valid program. A missing registration, even a
  long name, is a lookup miss and remains silent.

The private draft reproduction and the built named-input agent control
failed before correction. The focused run passed 1,652 cases in 93 files
and skipped one. The three-file rerun after the stop correction passed
32 cases. The source scan found 2,084 catch clauses in 1,357 files.
Tool type checking, lint, formatting and the mutation anchors passed.

A trial during concurrent checks returned 1 instead of 2 on the unwired
workflow import. Another concurrent probe received an unavailable native
response at startup. Keep the assertions unchanged and run the compiled
suite after the workspace build. The earlier workspace run observed the
new six-row test against the old eight-row implementation. Repeat on
the fixed tree.

The repeat passed all 28 tasks (24 cached), CLI 37,531 passed,
84 skipped, and seven builds (six cached). The isolated compiled
suite passed all 177 controls including the human and JSON cases.
The closure check passed with 256 outputs, 1,218 inputs and 18
dependencies.

### Step 8b · Eighth cumulative D64 review

The general reviewer passed 387 tests across 16 files and the
compiled suite on `ce9a53d6c`. The independent defensive sitting
passed 374 across 19 files and paired the agent and MCP command
results. Both reported one medium gap in the recording of local
program approvals.

A truncated file and a healthy empty store both produced zero events
on `mcp test`, even when the former printed an explicit warning.
An isolated reproduction also produced zero events for the failed
grant append, an interrupted withdrawal and three new read requests.
Keep the existing exits and output. Give the warning and the uncertain
mutation separate closed classifications, with no grant, digest,
path or program data. Include the connection review and program list.
Do not count an absent file, pending permission, a decline or concurrent
reapproval as a store failure. See [the source register](diagnose-sources.md).

The three focused files passed 148 cases. Tool type checking and lint
passed. The source scan counts were unchanged.
All 28 workspace tasks passed uncached. The six library packages
passed 14,055 tests and skipped 13. CLI passed 37,533 and skipped 84.
Seven builds passed (six cached), followed by all 177 bootstrap
controls and the closure check (256 outputs, 1,218 inputs and
18 dependencies). The healthy and damaged grant cases retained
their human and JSON command outcomes with recording Off and On.

### Step 8b · Ninth cumulative D64 review

At `2a636d5d1` the general reviewer passed 511 cases in 20 files,
including 24 mounted terminal combinations. The separate defensive
reviewer passed 422 in 19 files. Both verified the MCP findings. The
general review also found two other medium issues. Self-review of the
terminal captures found a superseded success message.

- A valid local program awaiting consent on `run` produced an extra
  `invocation_refused`. An explicit denial in a terminal did too.
  Mark those two decisions at their owner. A missing program, invalid
  digest and unreadable log remain distinct. Keep the exit, streams
  and receipt behaviour. A standalone reproduction on the compiled
  command found one unexpected event before correction.
- Forgetting a program immediately refreshed the list and counted a
  failed read again. The popup test saw three rows instead of two
  including a later voluntary retry. Test both a changed unreadable
  log before confirmation and an interrupted append. No approval is
  inferred from the result.
- A truncated instruction ledger printed a warning with zero events.
  Record the initial read problem once until a healthy read and record
  changes at batch granularity. Keep the capacity refusal distinct
  from uncertain persistence. Exercise a chat that exits without
  using its provider.
- A peer changed the write interval from 10 to 30 seconds before
  Save now. The controller learned of the change while the overview
  stayed on 10. Stop could then leave recording active. Reload before
  the next decision. Also retire the old save message when a new
  event arrives within its display time. The two-service regression
  and three host notification cases failed before correction.

The five focused files passed 189 tests after correction. Targeted
compiled comparisons passed. A first generic result type failed type
checking and lint. A separate function now narrows the closed result
union explicitly. Tool checks passed. The seven-root source scan
counts were unchanged.
All 28 workspace tasks passed uncached. CLI passed 37,540 and
skipped 84. Seven builds passed, six cached. All 177 bootstrap
controls passed, including both `run` configurations. The closure
check passed with 256 outputs, 1,218 inputs and 18 dependencies.

### Step 8b · Tenth cumulative D64 review

The independent general review passed 360 cases in 21 files on
`8803e9917`. The separate defensive review passed 387 in 20 files and
the compiled comparisons. Both required changes. Five medium findings
concerned missing outcomes and incomplete disclosure.

- A delayed save refused a recording change. The suspended warning was
  absent and the old log said it had no gaps. Retain interruption on
  resumed intake without transferring an event to a new generation.
  After a simulated quota refusal, keep the old recording, retry and
  stop. The file has two real events and both the log and preview
  disclose the gap. The first test used the settings revision on Stop.
  The corrected test uses the active grant revision.
- Under pressure, 260 warnings left 255 saved and five lost. With the
  old destination inaccessible the second review claimed every event
  was saved. Show the actual previous result before and after changing
  the recording, with or without pending events. Recheck that result
  before applying the decision.
- A malformed config made an Auto withdrawal fail silently in the
  recording. Separate a failed edit from unavailable live authority
  and from unconfirmed sync. Exercise repair, ordinary withdrawal,
  rename failure and an actual publication with failed directory sync.
- A paused submission could emit nothing. Distinguish policy failure,
  unverified usage and an exhausted cap. A cost display or Check again
  cannot create an extra blocked submission. Keep Auto narrowing and
  the printed command's exit.
- A handled `/workflows` or `/export` failure never reached exit
  classification. Check both commands after a config change, and the
  catalog limit separately. Keep no project quiet. Apply the same
  boundary to cost, doctor and compaction failures handled in place.

Self-review extended the checks to operator settings, default model,
permissions, failed decision batches and the catalog. See the
[source register](diagnose-sources.md). The first test series reproduced
the missing rows and misleading review. An early catalog test reused
a consumed session. Run the quiet control and oversized scan in one
live session. Leave mutation targets and their expected counts intact.
The five focused settings and decision files passed 158 tests and the
final chat host file passed 13. Tool typecheck and lint passed.

The compiled terminal replay at `8803e9917` also exercised Save now,
an unavailable folder, one pending event, Stop, restoration and a
support preview. The old receipt was gone, the original bytes stayed
intact and the draft survived. The support copy contained the one
chosen warning, disclosed incomplete coverage and excluded the peer
command. See Q18 and Q19 in the final results.
All 28 workspace tasks passed uncached. CLI passed 37,549 and
skipped 84, the six libraries passed 14,055 and skipped 13. All seven
builds passed, six cached. The 177 bootstrap controls and the closure
check passed with 256 outputs, 1,219 inputs and 18 dependencies.

### Step 8b · Eleventh cumulative D64 review

At `eed055cb8` the independent general reviewer passed 913 tests in
31 files and the compiled comparison. The separate defensive reviewer
passed 329 in 21 files. A third reviewer followed adjacent history and
permission owners. The reviews identified six groups of medium issues,
combining the two independent reproductions of the same report paths.
No high or blocker finding was reported.

- A command invoked from the composer could reach a report port
  without going through its line handler. Reproduce the difference
  using the real popup host, an unreadable config and a failing cost
  query. Exercise the confirmation and changed-target paths too.
  Both Home catalogs have the same ownership split. Handle the
  operation without classifying a display string.
- A peer changed the duration while this CLI had a pending event.
  The indicator said incomplete but the overview said zero pending
  and Stop said this CLI was not participating. Show previous local
  loss alongside current participation in both places. Reproduce
  the switch with two native services.
- A bad activity batch, an unavailable table and a failed settlement
  could all disappear. Preserve one event per failed read or write.
  The display still limits repeated warnings. Healthy empty history,
  retained totals and pruning limits keep their meaning.
- Refused database writes during idle skill activation and withdrawal
  left no recording. Verify both under SQLite query-only mode, then
  restore normal operation. The failed withdrawal leaves the skill
  active until the later successful change.
- A history operation can fail before publication or lose confirmation
  during the refresh after a real change. Preserve that distinction
  during move, restore and project maintenance. Review rename with a
  stale revision and a busy writer separately.
- A failed change to automatic titles or local Web permissions could
  leave no evidence. Preserve the former grant on failed publication
  and keep a stale comparison distinct from a store fault.

The adjacent pass also covered clipboard failure and explicit Notes
actions, without adding selected content to the log. See the
[source register](diagnose-sources.md). The focused runs passed 339
and 203 tests. The early Home test used a nonexistent display helper.
Use the actual popup content and error state. Removed an unnecessary
async test callback after lint. Tool checks passed.

On the compiled `eed055cb8` terminal, Q18 and Q19 passed again. In
a separate 100×30 standalone chat, invalidate the temp config after
Start. The first attempt pressed Enter before the popup handoff
settled. Repeat after the guard. The host stopped the draft before
submission. Check again, return to the same draft, repair the file
and Stop. One log contained just `budget_unverified`. No provider
request or synthetic config content appeared.
All 28 workspace tasks passed uncached. CLI passed 37,561 and
skipped 84. All seven builds passed, six cached. All 177 bootstrap
controls passed, with 256 outputs, 1,220 inputs and 18 dependencies
in the closure check. All 23 usage and 141 secret control targets
remained unique.

### Step 8b · Twelfth cumulative D64 review

Independent product and defensive reviewers checked `18885df0e..063ceab8a`
apart from the unrelated Phase 6 documentation. No blocker or high.
The product reviewer passed 1,092 tests and exercised the inline Home,
a second command and a private 273-byte report. The separate sitting
passed 635 tests and checked consent, withdrawal, storage and output.
Its supplemental 194 tests overlapped local edits and do not count as
pinned results.

Three medium findings kept acceptance open. A confirmed Undo can
preserve a reverse intent and return a result that needs inspection.
The caller observed only thrown errors. A project save can fail before
binding and one entire Notes scope can be unavailable while the other
loads. Finally, preparing or rechecking a Notes export can lose a
storage problem or misreport a changed note as an access failure.
The reviewers used temporary homes, a real journal, Notes, popups
and the native recording service. All three reproduced. The clipboard
also submitted one failed write twice. This last finding is low. The
normal test drain saved two events but the compiled shutdown saved
one with one pending. No duplicate on disk was demonstrated at exit.

Observe the reverse write where the host knows whether it entered
publication. Check evidence copies separately. Classify Notes reads
before the export check, including the two partial scopes. Retain
ordinary project and digest changes as quiet outcomes. Give the
registry ownership of the session write error before it reaches the
clipboard. The [source register](diagnose-sources.md) links the
regressions. Keep classification optional. No new stored fields,
privileges, dependencies or engine imports.

The first checks reproduced missing and duplicate events. The test
of cleanup initially waited on an intentionally unretired owner.
Check intake and the closed recording instead. The initial Notes
fixture also had to start before project binding. After correction
106 focused tests passed and four optional cases skipped. The first
type check required a literal union on the simulated chord answer.

All 28 workspace tasks and seven builds passed, 24 and six cached
respectively. CLI passed 37,565 and skipped 84. The 177 bootstrap
controls and bundle closure passed with 256 outputs, 1,220 inputs
and 18 dependencies. The 23 usage and 141 secret targets remained
unique. Carry the corrected revision into both integrated rounds
with the final interactive and documentation work.

## Step 8c · Integrated interaction and documentation checks

Start at `480b2f3ff` and group the remaining interactive checks,
corrections and bilingual record in one unit. Use two fresh rounds,
each with an integrated product review, a separate defensive sitting
and an independent documentation review. Include the corrected
[recording work](#step-8b--local-incident-recording) in the cumulative
scope. See [development results](results.md) for the scenarios,
source dispositions and qualification holds.

### Decision and language coverage

The engine refused ordinary conjuncts before they could reach an
approval card. Two independent reviewers checked the proposed
[ADR-0253](../../../decisions/0253-admit-bounded-conjuncts-in-structured-questions.md)
against the engine and host, including storage, replay and sizing.
Clarify the 24-byte header limit, retained original text and the
difference between an accepted answer and its display. Reserve the
next free number after separate Managed work. Decision commit
`81d4a6423` precedes the engine change. Keep the existing segmenter,
normalization, control checks and every field and total byte limit.
No dependency, platform import or vendor type enters the engine.

The tests reproduced the refusal before correction. The focused
trial passed 194 core tests and 120 question tests. Select
`राष्ट्रीय` and compare the actual answer on both chat hosts in
inline and alternate renderers at 80×24. Keep the Auto explanation
and stop controls available. No claim of font coverage follows from
terminal column measurements.

### Entry points, consent and recovery

- Exercise the real [drivers](../../../../apps/cli/src/render/tui/surface-matrix/driver-entries.test.ts).
  The matrix includes the first automatic Home setup and twelve
  resize cases below the floor. The measured inventory is 98 Home,
  60 hosted chat, 59 standalone chat and one run, including 65 popup
  placements. Remove the obsolete popup allowances and synthetic
  mode surface. Keep the independent static header test. The two
  focused checks passed 150 and 94 tests.
- Both mounted command cards exceeded the 12-row allocation on a
  long protected command. The masked denial advertised an inspection
  key while that key typed into the reason box. Combine the warnings,
  retain the omission counts, command risks and scope and show only
  usable instructions. The first corrected trial passed 112 tests.
  On author review the trial also said “Blocked” where ADR-0174
  requires a one-time decision. Added a protected operand alongside
  a remote stop. Three checks reproduced the wrong label, then all
  five focused checks passed, including the actual one-time answer
  in both hosts. No command was run. Discard the interrupted workspace
  run and its overlapping bootstrap attempt, which could not witness
  the untouched build. Repeat from the corrected source.
- A built-in workflow instruction must consult the current tool list
  after a mode change. If a generic validation failure follows tool
  activity, offer a model check and warn about repeating work. The
  two regressions failed first and the focused trial passed 209 tests.
  The compiled 80×24 [worker case](results.md#integrated-chat-and-history)
  repeated on the corrected build. Three fixture requests, 84 tokens,
  one finished worker and a delivery pause. Both `/models` and
  `/activity` were visible.
- Repeat the two-process duration change with the shorter Stop
  receipt. The first assertion on the earlier build failed on a row
  break. After correction both the panel and the receipt kept
  `Previous · 0 saved · 0 pending · 1 lost` together at 80×24.
  The draft remained, consent ended and the provider saw no request.

### Manuals and website

Review the English and Turkish sources by unit, including the earlier
10.6d update. Amend 26 topic pairs, including the Projects link correction. The [manual register](manuals.md#unit-11-results)
links all 30 pairs and the [generated site](../../../../site/docs/index.html).
Python 3.13 regeneration and byte comparison passed at 276,473 bytes.
Chromium 156 passed the six-language site smoke including both manual
editions at 375 pixels, search by title, source links, switching the
same topic, keyboard focus and the English fallback without scripts.
The browser logged display-link and fragment autofocus notices. The
explicit focus checks passed. Website and tools type checks, tools
lint and the seven installer tests passed. The final repeat belongs
after both reviews.

The tested changes are in `c827cc295..f73c65b58` including
`c827cc295`. All 28 workspace tasks and seven builds passed, with
24 and six cached. CLI passed 37,641 and skipped 84. Core passed
6,873 and skipped one. All 177 bootstrap controls and the closure
check passed with 256 outputs, 1,220 inputs and 18 dependencies.
The 23 usage and 141 secret targets remained unique. The permanent
CLI inventory stayed at 574.

### Step 8c · First integrated review

Three independent reviews covered `854c2bd1c`. The two cumulative
D64 reviews started at `18885df0e` and excluded unrelated Managed
planning. Product held acceptance for two medium findings. The
separate defensive sitting passed with no blocker, high or medium
security findings. It checked host custody, state, local storage,
authority, privacy and measurement. Product passed 1,398 focused
tests and security 894, each with three opt-in skips. Do not add
overlapping counts.

- **Undo.** Rechecking a path can return a blocked observation.
  Applying the change can throw a typed refusal with no effect.
  The negative cases for stale files had hidden access failures too.
  Verify the current inspection, unreadable files, busy files, failed
  journal operations and uncertain effects with a closed diagnostic
  file. Keep stale files, changed scope and missing turns quiet.
  Both new test paths initially failed. Sixteen focused tests
  subsequently passed, three timing checks skipped.
- **Notes.** A failed fourth snapshot read after staging became
  both a storage incident and an uncertain write. A stale review
  could also appear uncertain. Use the existing pre-publication
  hook after capturing the creation mask. The native owner preserves
  the original refusal on successful cleanup. Cleanup uncertainty
  remains a separate outcome. Reproduced the duplicate, then
  passed 57 focused tests, including both late cases without a
  published target. See [source boundaries](diagnose-sources.md).
- **Capacity.** A slow in-memory measurement prompted an independent
  run through the compiled writer. With a missing ordinal, 157,747
  synthetic rows across ten parts occupied 19,922,767 bytes. First
  page 616 ms, later and cold pages 1,062–1,121 ms. With intact
  ordering the sample took 537–569 ms. All eleven responses held
  32 rows with the expected gap flag. None crossed the 2,500 ms
  deadline. This fixture establishes no physical-device guarantee.
- **Documentation.** The independent documentation review found
  three medium items. Resume confirms a path and replacement status
  before writing. It does not preview the YAML. A private marker
  was absent at review and present after export. Activity requires
  a selected revision before saving a fixed workflow. A brief opens
  for reading or copying. All seven focused host cases passed,
  including the English and Turkish instructions with and without
  a selection. Update both editions and explain standalone resume
  and the effect of a duration change on peer writers. Replace the
  retired matrix allowances and distinguish existing module paths
  from proof of routing. Narrow the grant wording and link actual
  review and qualification results.
- **D1.** The third documentation finding concerned the unanswered
  height decision. The independent document and defensive reviewers
  checked [ADR-0254](../../../decisions/0254-keep-twelve-inspection-rows-at-the-terminal-floor.md).
  The latter measured eleven evidence rows with the Ask reason.
  The decision in `63a321f6b` retains twelve **base** rows. Four
  mounted cases in two hosts check both budgets, the target, the
  message row and the first line after Page Down (38 or 37). The
  independent 12-row command dock retains its own budget.
- **Site.** Regenerate both editions together. An intermediate
  one-language change was discarded as evidence. The corrected
  278,989-byte page passed regeneration, browser and website type
  checks. Lint requested the retained Undo spies in place of
  detached session methods.

On `854c2bd1c`, `pnpm run ci` passed test isolation, workspace
checks, database sync, tool checks, build, formatting, the catalog
contract, lint fences, engine boundaries and bundle closure. The
first CLI package smoke stopped at `INCOMPLETE`. This is not a
green CI result. `pnpm coverage:enforced` passed with 525 files,
14,057 tests passing and 13 skipped. Package line and branch
coverage were 93.96% and 91.23% respectively.

On the first corrections, all 28 tasks and seven builds passed
with 24 and six cached. CLI passed 37,646 and skipped 84.
All 23 usage and 141 secret targets remained unique and the
permanent CLI inventory stayed at 574.

### Step 8c · Second integrated review

Fresh product and defensive reviewers checked the full
`18885df0e..1724cb110` increment excluding the unrelated Phase 6
planning commit. A third reviewer checked both manuals, the
references and the generated site. The first corrections held.

- The product reviewer checked six command cases across 41 widths,
  two reasons and both denial states. All 984 model frames fit
  twelve rows. Mounted tests covered inline and alternate renderers
  in Home and standalone at 80×24. Both hosts preserved command
  risks and refusal controls. All four structured question trials
  returned the exact selected label. The clipboard saved one error.
- The defensive review passed 1,557 focused tests with three timing
  skips. No blocker, high or medium authorization or privacy finding.
  Both reviews held overall acceptance. Two medium omissions concerned
  Undo. The separate security sitting independently reproduced one
  of them with a successful effect, durable retirement and failed
  cleanup.
- A sweep could report incomplete cleanup with no event. A failed
  release after a successful restore also disappeared. Observe a
  failed pass once and report failed reclamation without changing
  the result. Keep a skipped sweep and a bounded continuation quiet.
  A further real-file case reproduced a failed capacity debit during
  release. Use one accounting path for voided and retired images.
- Unavailable storage, settlement and notice failures could leave
  the journal unavailable while a tool write succeeded. Observe
  opens, capacity reads, durable capture and notice updates at the
  journal itself. A freshly failed open reaching the popup must not
  count twice. Disabled Undo and the ordinary size limit remain
  controls. No additional alert, retry, retention or capture authority.
  The failed storage, sweep, image and accounting regressions each
  failed before the correction and then passed. See the
  [observation register](diagnose-sources.md).
- The manual review passed with three low findings. Explain Enter
  after paging through an Undo plan and after typing a model search.
  Refer to a recorded change turn in both languages. Describe
  the popup mappings as mounted fixtures. The generated 279,594-byte
  bilingual page passed regeneration, browser and website type
  checks.

On `1724cb110` the independent CLI bootstrap and closure checks
passed all 177 controls, 256 outputs, 1,220 inputs and 18 dependencies.
The CI command reached the same incomplete package gate after passing
the preceding checks. Map controls independently required the same
missing inventory. CLI, media packaging, overflow capture, budget
replay and 21 reviewer evaluation checks passed separately. Replay
verified 16 prefixes, 16 strict refusals and two positive controls
with zero fetches or provider calls.

On `1724cb110`, `pnpm coverage:enforced` passed with 525 files,
14,057 passed, 13 skipped, 93.96% lines and 91.23% branches.
An isolated check of disabled Undo and repeated status reads stayed
quiet. The first corrected workspace run exposed one additional
storage failure in a budget test. Its fake session name failed real
journal UUID validation. A deterministic UUID keeps the test focused
on the single expected budget warning. The three focused suites passed
35 tests with three skipped. The full rerun passed all 28 tasks and
seven builds, with 24 and six cached. CLI passed 37,650 and skipped
84. Core passed 6,873 and skipped one. All 23 usage and 141 secret
targets remained unique and the permanent CLI inventory stayed at 574.

### Step 8c · First cumulative D64 review

Two new reviewers checked `18885df0e..b4a5ab91e`, excluding the
independent `b20440331` planning change. The separate defensive
sitting passed with no findings. It exercised 27 suites, 994 tests
passing and three timing probes skipped. The product review covered
20 CLI files, with 759 passed and three skipped. The second-round
corrections held. One medium recording omission prevented acceptance.

After creating a directory, the host waits for the journal to save
its identity. A failed write already left the effect unsettled and
visible for inspection, but only the tool failure reached Diagnose.
In an isolated real journal, extending the index outside the writer
after its intent reproduced zero events instead of one. Use the same
failure handler as notices and reversal records. The
[regression](../../../../apps/cli/src/undo/journal.test.ts) checks a
quiet successful parent record and one failed child record. It also
checks that the original parent proof remains and the effect is still
unsettled. The correction leaves the host outcome and retry policy
unchanged. A fresh scan found 337 calls to `catch`, up by one.

On `b4a5ab91e`, bootstrap passed 177 controls. Bundle closure passed
with 256 outputs, 1,220 inputs and 18 declared external dependencies.
The CI command passed its workspace, tools and build checks through
closure, then stopped at the incomplete native inventory. A separate
map run hit the same requirement. The CLI, media packaging, overflow,
budget replay, 1,233 acceptance-tool and 21 reviewer checks passed
independently. The replay had zero provider calls or fetches.

The `packages/` coverage run started on `b4a5ab91e` and finished
with the CLI-only correction in progress. 525 files passed, with
14,057 passing tests, 13 skipped, 93.96% lines and 91.23% branches.
On the corrected code all 28 workspace tasks and seven builds passed
with 24 and six cached. CLI passed 37,651 and skipped 84. Core passed
6,873 and skipped one. The 574 permanent CLI cases and 23 usage and
141 secret anchors remained intact.

### Step 8c · Second cumulative D64 review

On `18885df0e..8ddc00a1e`, two new independent reviewers found no
blocker, high, medium or low issue. Product passed 2,335 tests in
50 files with three opt-in skips. The separate security sitting passed
1,198 tests in 34 files with three opt-in and one Windows-only skip.
Both verified the failed checkpoint and retained parent proof. The
bootstrap and closure checks passed 177 controls, 256 outputs, 1,220
inputs and 18 declared external dependencies. The later walkthrough
extends the development scope before final integration.

## Maintainer walkthrough on 2026-12-19

The maintainer supplied two terminal frames and five follow-ups. Finish
the previous scope on `8ddc00a1e`, then review these in two increments.
Preserve D64, both independent rounds and the separate security check.
Repeat the final documentation check after the changes.

- **9 · Reading a chat.** Compare all 138 published setup deployments
  against the publisher. Put model, provider and context ahead of
  secondary facts. Keep exact connection, pricing, support and spending
  controls in inspection and review. Test compact notices and mixed
  workflow results with mouse, keyboard, narrow layouts and the plain
  form. Improve local names without granting permission for a model call
  or changing a workflow identifier. Test both title surfaces and the
  retained name after restart.
- **10 · Managing local history.** Reorder Settings around common tasks,
  put Diagnostics with support, expose the removal path and test it
  end to end. Distinguish saved chats, workflows and historical Activity
  records. Require a separate decision and review of retention, identity,
  writer exclusion, settlement, compatibility and recovery before adding
  single and batch actions. Keep active work, model context and accounting
  intact. Do not operate on the maintainer's history.

The sibling `relavium-catalog` was read locally at
`3d7f957a95da8d5403afcacb0d353d2a87e530c4`. Its unrelated worktree
changes were outside curation and releases. Decode the bundle in
`releases/stable/1-4/offline.json` and compare numeric context tokens
by provider, route (default when omitted) and model against
[the embedded setup](../../../../apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts).
All 138 triples matched, including 37 without a number. Of those,
eight Anthropic entries now have an exact value in the December 18
curation, 1,000,000 tokens each. Check each model's `limits` table
against the provider, model, default route and method in its referenced
evidence file. The other 29 remain unknown in this comparison. No
existing number changed. SubQ Savant 1.4 has 4,000,000 tokens and
DeepSeek Flash has 1,048,576. A shared output window does not promise
that many tokens of output. The 148-deployment browser inventory
cannot replace the 138-deployment setup.

The independent review of [ADR-0255](../../../decisions/0255-keep-compact-chat-views-separate-from-execution.md)
requested an explicit exception to successful-only folding. Restrict
it to consecutive typed workflow receipts within one turn. Keep each
outcome count, separate omissions and warnings, and test parity with
Details. The reviewer confirmed the revised decision and its links.

## Step 9 · Compact comparison, transcript and chat names

The Models row identifies a model, provider and window. Routed choices
remain distinguishable. Price status stays with the selection and the
basis is available for review. The picker displays the eight exact
Anthropic references separately from connection limits. An offline
projection of all 30 bundled native choices with the official resolver
showed no repeated tariff caveat. The Anthropic rows showed `1M ctx
(catalog)`. DeepSeek Flash showed `1M ctx` and the Google and OpenAI
examples showed `1M ctx` and `1.1M ctx` respectively. The built-in list
and the operator's installed connections have different membership.
There was no external catalog publication, account request or change
to budget, admission, endpoint or runtime limits.

In a screen with a retained viewport, the restore header and immediate
retained-text boundary share a disclosure. The stopped turn keeps its
reason, saved state and effect warning. The mounted 80×24 tests in both
hosts expand and collapse the notes and workflow details by pointer
and use Details by keyboard. Four accepted, two denied and one unknown
remain distinguishable without expanding. Inline history keeps the
text. The reading controls do not acknowledge an operation.

An offline probe through the actual CLI title policy caught a rejected
separator that the shared identity projection admitted. The reproduced
test failed on the clipped first sentence. Use a plain hyphen. The
Turkish launch now yields `Dinamik iş akışı - Projeyi incele` through
the terminal and saved-title policies. The name, preview and persister
suites passed all 99 tests. The database test fixes the initial export
seed and preserves it through a later rename. No existing names were
rewritten and automatic model titles still need a separate choice.

The model matrix originally used a different name resolver for a
standalone chat. Use the same provider display name function as the
command. All 58 selected model, EVREN and interrupted-notice cases
passed. Regenerated English and Turkish Docs passed the freshness
check, six-language browser smoke, 18 templates and site type check.

After the title correction, all 28 workspace lint, type and test tasks
and all seven builds passed. The six libraries passed 14,059 tests
with 13 skipped. CLI passed 37,659 with 84 skipped. The control anchors
and relative links resolved.

### Step 9 · First independent review

The initial 177 bootstrap controls and bundle closure passed (256
outputs, 1,220 inputs, 18 external packages). Three fresh reviewers
examined the committed changes through `3f378d3ba`. The model and
naming reviewer ran 609 checks and verified the sibling catalog and
saved-name restart. The interaction reviewer exercised mounted hosts
and measured a 10,000-call projection with 30 cache hits. The separate
D64 sitting passed 1,486 checks on the first pass. An ancillary
budget screen test was sensitive to a cold import. Keep that case
with the Settings work below. The interaction suite picked up two
new failing regression tests during the review. Do not attribute that
mixed-tree run to the committed revision.

The reviewers requested corrections. Reproductions and changes follow.

- A successful worker launch removed from a restored tool list left a
  gap invisible to grouping. Both launch types reproduced a group of
  three where one standalone call and a pair were expected. Require
  the same turn and adjacent dispatch slots. Check both projections.
- At 80×24 in both hosts, a pointer expansion could leave the entire
  note below the viewport. An older note reached by keyboard could
  remain several pages away. Keep the header, reveal the opening rows
  and show the selected note in Details. Retain effect guidance in the
  shorter failure summary. Keep expired previews and accepted, queued
  or completed outcomes distinct. Use plain separators and the correct
  singular. Both new pointer and keyboard cases failed before correction.
- A long alias clipped the catalog qualifier. Place it before the
  number. Keep an unavailable connection's provider and context in
  the row, its reason on selection and the active tag searchable.
  Show no official size for unchecked or custom native connections.
  An official native model with an independent matching ceiling can
  retain that size when a named route publishes it. The offline picker
  kept the 30 native choices, withheld the unconfirmed named-only
  `gpt-6.3-astra` window and retained `1.1M ctx` for `gpt-5.6-terra`.
  No change to the inventory or worker capacity inputs.
- Two different requests beginning with a team greeting could both
  produce that greeting as the name. The CLI now derives distinct
  Turkish payment and sign-in subjects. Keep the checked opening when
  the addressee cannot be separated with confidence.

All 28 workspace tasks passed without cache, including 37,669 CLI
tests with 84 skipped. All seven builds passed. The English and
Turkish references and manuals now describe the qualifier and keyboard
changes. Docs freshness, browser smoke and site type checking passed.

### Step 9 · Second independent review

Three new reviewers examined `8ddc00a1e..935a00239`. The prior
bootstrap passed 177 controls, with 256 outputs, 1,220 inputs and 18
external dependencies in the bundle check. The model reviewer passed
291 focused cases and verified all 138 context and output pairs.
The transcript reviewer passed 1,914 with one CI-only skip. The
separate D64 reviewer found no outstanding security issue. That
sitting passed 1,992 tests with one skip and 111 additional checks
with 12 loopback cases excluded. Corrections began while the longest
suite was still running. Do not treat those counts or the overlapping
follow-up runs as an isolated final revision.

One medium interaction finding and four smaller issues were confirmed.

- At the floor, a 200-turn fixture could lose every keyboard hint. Both
  mounted cases and the four-outcome unit case failed on the previous
  projection. Keep `/details` visible and wrap when necessary. The
  seven-request example still fits a row. Name one omitted call in
  the singular in both projections and the expanded history.
- Use one salutation check for both local labels and excerpt eligibility.
  Standalone team greetings wait for the task. Use the matched
  language for Turkish dotted capital İ, including after punctuation.
  Keep the full checked task in an eligible request excerpt.
- Keep `current` visible for an unavailable but inspectable choice.
  Drop picker-only window fields before comparing a worker grant.
  A regression fixture demonstrated a display-only change cancelling
  the grant. It now stays valid until the real capacity changes.

The interaction and model reviewers checked the fixes in progress,
including a fresh in-memory title round trip. A separate cold run
of the Settings budget test reproduced the early assertion at
`operator-settings-budgets.test.ts:54`. Correct the wait in Step 10.

The grid test still expected the plural for one omission. Split its
expected strings, preserving the marker and geometry assertions. All
50 grid tests passed, followed by all 28 workspace tasks, 37,672 CLI
tests with 84 skipped, and seven successful builds.

### Step 9 · Cumulative D64 review

The post-build checks passed all 177 bootstrap controls. Closure
confirmed 256 outputs, 1,220 inputs and 18 external dependencies.
The cumulative product review and separate protective review covered
`8ddc00a1e..5d0897cfa` and the final low correction. Fully uppercase
Turkish greetings with dotted capital İ had still reached the name
and excerpt paths. Reproduced the failure and extended both the
salutation and fallback checks. The product reviewer passed 403 cases
in 12 files and confirmed the 138 publisher pairs. The separate
D64 sitting repeated 1,872 cases in 41 files on the corrected sources
with 12 local network cases excluded. Neither reviewer identified any
remaining finding.

With the uppercase correction, all 28 workspace tasks passed uncached.
The CLI passed 37,672 cases with 84 skipped and all seven packages built.

## Step 10 · Settings and individual history maintenance

[ADR-0256](../../../decisions/0256-recover-individual-workflow-and-agent-history-items.md)
governs this extension to the walkthrough. Two separate reviewers
checked the draft against the archive, route ledger, Activity, pin,
Settings and Home paths. Both confirmed the revised decision. The
retention limit must include hidden summaries even with earlier writers.
The existing run archive check needs terminal and settlement evidence.
A prior reader can show a missing pin. Refresh must also release stale
last-result views without losing safety evidence.

- Share the existing selection and guarded publication flow. Add an
  additive database migration, project-scoped workflow and Activity
  readers, separate recovery records, retention guards and settlement
  checks. Exercise legacy writes, recovery, held writers, mixed
  archive ownership, late changes, busy storage and atomic rollback.
- Put frequently used tasks first and move Diagnostics to support.
  Retain direct links, search and section navigation. Give idle Home
  separate tasks for chats, workflow runs and agent or inline Activity.
  Use the existing review, complete-read and fresh confirmation rules.
  Show the single and multi-select actions, unavailable reasons, a way
  to refresh and a receipt with a route to recovery. Keep live work,
  one-shot accounting and operator content out of the chooser.
- Exercise input, paging, review and return focus in the terminal.
  Check current and cached history, pin visibility, exit status, empty
  and blocked lists, stale selection, recovery and retention notices.
  Update the schema and CLI references and both manuals, regenerate Docs,
  run integrated checks and complete two independent review rounds.

### Step 10 · Implementation and verification

- Reuse the [bounded selection](../../../reference/cli/settings.md#runs-and-activity)
  and the same review, lock, transaction and receipt as Chat history.
  A selected member must keep the revision and owner that the operator
  saw. New archives also check the terminal event, pending reservations
  and grants and match every settled USD receipt by invocation and
  amount. Remove a pin from the list before paging. Keep its rank
  for recovery. Invalidate a hidden result independently of exit facts.
- [Migration 0064](../../../../packages/db/drizzle/0064_recoverable_run_history.sql)
  distinguishes run and archive provenance and moves earlier Activity
  into recovery. Keep the parent chat, its text, authority and receipts.
  Require lossless UTF-8 for the payload and a bounded, valid terminal
  projection. Compare scopes, preserve identity and keep the newest
  32 summaries across both lists with earlier writers too.
- Put history beside the first section on Home, with its own entries
  above archives and preference reset. Keep the unavailable explanation
  in chat. Put Diagnostics with support. Preserve commands and task
  search. Make the focused entry and selected group explicit in Actions
  and let the user check availability again on blocked or empty pages.
- The first terminal-floor test found a review row too long to be
  credited as fully read. Wrap the complete identity and shorten the
  retention sentence. Keep the full-read check. The focused UI, host
  and Activity set passed 220 tests. The first combined run found three
  old-schema tests that replayed 0064 over its existing tables. Extend
  both test resets and add an independent failure at the last trigger,
  then verify atomic rollback, replay and earlier row discovery.
  All 82 cases in the four targeted suites passed. Wait for the real
  cold-open budget frame in the earlier intermittent test.
- On the built CLI, six independent 80×24 tmux sessions covered chats,
  workflows and agent/inline summaries in full-screen and inline mode.
  Each synthetic Home had 12 chats, eight runs and two summaries.
  Select two, review in Actions, move, press `d`, restore one. Each
  database retained exactly one removal in the intended list, zero in
  the other two and no foreign-key errors. No assignment, worker report
  or workflow output marker appeared in captured frames. Two extra
  sessions held another read connection through chat confirmation.
  Both reported the conflict. After release, `r`, fresh review, move one
  and restore one left all three removal counts zero. The maintainer's
  earlier inability to remove a chat has no confirmed single cause.
- Update six manual pairs and regenerate the website. The Chromium
  smoke passed six languages and 18 templates including search, mobile
  navigation, examples and recovery. The site script type check passed.
- The combined CLI run flagged two hard-coded refresh hints. Use
  the shared key formatter and shorten the repeated heading. The six
  focused suites passed all 255 tests. The complete rerun passed all
  28 lint, type and test tasks (24 cached), with 37,678 CLI tests
  passing and 84 skipped, and 14,067 library tests passing with 13
  skipped. All seven build tasks passed, six cached.

### Step 10 · First independent review

Three independent reviewers examined `830597594..e18cd3bce`. The
product reviewer passed 220 targeted CLI tests, the database reviewer
114 tests and the separate D64 reviewer 180 tests. The original build
passed 177 bootstrap controls, bundle closure (256 outputs, 1,221
inputs, 18 externals) and migration sync. Six additional terminal trials
opened bare Settings, chose Maintenance, then repeated the move and
partial restore. The resulting databases each contained one expected
removal and passed foreign key checks.

Treat the stale result as high. Two reviewers reproduced the issue
with real gated workflows on isolated WAL connections. One Home hands
off a paused run and another completes it and exits. The first Home
moves the run successfully, but Activity still offers to read a
paused run. Verify visibility before keeping the earlier handoff.
Test move and archive with a second host and preserve a current pause,
retained work and exit facts.

Resolve the following medium findings together.

- The all-eligible preview became stale on lease expiry without a
  database revision. Bind the folder review to the earliest relevant
  expiry. Test the archive too and keep unrelated explicit choices valid.
- A retained contradictory worker link could make a different summary
  appear or disappear when moving its parent. Check retained lineage
  across both lists. Keep missing ancestors valid. Block contradictions
  in both directions. Correct the low documentation finding as well.
  Eight reviewed members can have one additional bounded lookahead.
- Compare by the workflow ID used in History, start time and a shared
  Activity reference in the context of the parent chat. For an
  incomplete ledger, identify the affected runs without emitting IDs in
  errors. Move none and let the operator review the other choices again.
- Cover literal phrases such as `delete chats`, `workflow history` and
  `agent runs` and name all three Home choices in the in-chat guidance.
- Read selected batches by primary key with the scope check intact.
  Check cancellation and the database revision throughout replay.
  Read the full held-run set at review boundaries and under lock,
  avoiding one outbox parse per event page. Add plan and read-count
  tests. With 32,000 synthetic summaries and 2,048 selected, the
  database reviewer's in-memory probe measured 402/742 ms for
  preparation/publication initially and 53/99 ms on the first key
  correction before the additional lineage check. The matching run
  probe counted 2,071 full outbox reads during review, then two.
  These are diagnostic comparisons, not a timing guarantee.
- A follow-up load check found repeated lineage validation across
  pages. Retain just one boolean per parent during a single reviewed
  revision. Recheck members and the database under exclusive access.
  The synthetic probe used 1,000 chats of 32 worker summaries each,
  with 2,048 selected by time across those chats. With empty JSON and
  a counting inspector it visited 65,536 sibling records in preparation
  and 65,536 in publication before the change. Afterward it visited
  32,000 and zero. This isolates repeat reads from payload processing.
  A regression test verifies that a changed revision invalidates the
  review and that a new review checks lineage again.
- The first complete run passed all 28 tasks, 37,694 CLI tests
  (84 skipped), 14,070 library tests (13 skipped), seven builds,
  177 bootstrap checks and bundle closure. The website checks passed
  after regenerating both editions. Repeat the full run because
  the last per-review optimization landed during testing.
- With the final lineage change, all 28 tasks passed (21 cached).
  37,694 CLI tests passed with 84 skipped and 14,071 library tests
  passed with 13 skipped. All seven build tasks passed, six cached.
  All 574 permanent CLI cases remained in the inventory.

### Step 10 · Second independent review

Three new reviewers checked `26ec5f84a`, including a separate D64
sitting. The interaction reviewer ran 240 CLI and 106 database tests,
the completion reviewer 155 and 176, and the D64 reviewer 195 and
110. These overlap. The original failed attempt to remove a chat
was not reproducible. Keep the new recovery paths and address the
following observed cases.

- Two valid workflow IDs with a common eight-character prefix could
  prevent reading or restoring a whole page. Compare full validated
  UUIDs, show the prefix and suffix together and show the full UUID
  on focus, review and the named confirmation entries. Cover equal
  prefixes on one page and equal prefixes and suffixes across pages.
- Distinguish unverified completion, invalid summaries and conflicting
  worker links from unsettled costs. Keep the UTC time and chat
  reference on blocked items, and show the earlier Activity time in
  chat. Name all three lists in command help and rejected chat routes.
- Probe each parent's writer once per phase, including across batches,
  with a separate fresh check under the publication lock. With 2,048
  summaries across 64 parents the reviewer counted 2,048 file probes
  per phase. Test two parents across eight batches, external changes
  and the independent publication check.
- Recheck archive claims in both directions. Include the external
  session and title writers as well as Home holds. Refuse to restore
  held members. Exercise real writer files with an isolated home.
  Invalidate the last-chat exit hint and Resume selection when a whole
  archive hides a saved chat. Drive Home through a synthetic chat,
  archive and exit on both hosts.
- A concurrent full run on the preceding revision missed the second
  Enter in one streaming Activity journey. The three isolated repeat
  runs passed all 12 combinations. Require the selected assignment
  and submitted text and flush the child before advancing its clock.
  Keep the original final assertion and production guards.
- The 47 database cases passed. So did the 442 focused CLI cases and
  a separate 56-case command and help run, with overlap. The website
  smoke and site type check passed again.

### Step 10 · Integrated rechecks

- The cumulative product review across `830597594..a2390fbdf`
  and the first lease correction covered 821 distinct tests in 30
  files. The reviewer also drove Home in both renderers. At 80×24,
  the reviewer selected two items on separate pages and restored
  one in each of the three lists. At 110×30, the reviewer created a
  chat, left it, filtered by name, declined removal, reviewed again
  and moved and restored it. Home stayed idle. The original failure
  could not be reproduced on the revised screens.
- The separate D64 sitting (166 database and 364 CLI tests) found
  that restoring a whole archive checked Home claims but omitted live
  workflow leases. A backwards clock correction can make a lease live
  again. The new test failed on `a2390fbdf`. Check the lease in the
  archive scope under the exclusive lock at the restoration time.
  Leave the sibling chat hidden too. The reviewer repeated all
  48 cases after `b6b2a8d9d`.
- Two new independent reviews around `285f0845e` agreed on a second
  clock case. The product review covered 141 database and 339 CLI
  cases and the separate D64 review 261 and 128. A selected run
  could pass its last check at 2,000,000 and be removed at 1,999,999,
  inside the lease. Reproduced in the database test with a sibling.
  `a27e56c3f` uses one validated instant for all selected records and
  their change under the exclusive lock. Retain exclusion checks and
  test both directions. Both reviewers verified the correction against
  the 49 archive cases. These counts overlap.
- During correction the combined workspace run passed 28 tasks.
  The CLI passed 37,703 tests with 84 skipped, the libraries 14,073
  with 13 skipped. The archive lease change landed after the database
  suite. The subsequent seven builds therefore have different inputs.
  Three acceptance-tool controls correctly reported changed source
  or Git state during edits. On a stable `285f0845e` all 1,233 passed.
  The startup control inventory caught the extra two Home cases.
  Move them unchanged to their own file in `7b851a611`. The original
  42 startup tests and two archive cases passed separately from the
  189 focused database tests.

### Step 10 · Final cumulative reviews

Two more independent reviewers covered `830597594..7b851a611`.
The product review passed 760 focused tests in 33 files (573 CLI
and 187 database cases) and confirmed the unchanged 42-case startup
inventory. The separate D64 sitting passed 489 tests in 14 files
(286 CLI and 203 database cases). Both examined the two lease
corrections, project and owner checks, earlier history, selection,
recovery, claims, retained accounting and last-result behaviour.
Neither found a remaining material issue.

In an in-memory measurement through the built database package,
64 parent chats held 32 summaries each. An explicit 2,048-item
selection invoked the writer predicate 64 times during preparation
and 64 more during publication. Worker validation visited 2,048
sibling records and then zero under the same verified revision.
The predicates used synthetic values. The counts measure call volume,
not filesystem or terminal latency.

### Integrated local checks on 7b851a611

The tested development revision was
`7b851a61138300870ce14ffb20f2c643d98b4b58`. As in previous runs,
independent Managed planning edits were present outside the product,
manuals and test controls. Leave those edits with their author.

Six new pseudo-terminal runs used isolated synthetic homes with
12 chats and eight workflow runs, three tasks in each renderer at
80×24. Open Settings, move down to Maintenance and open each list.
Select two rows with Space. Use Actions, page through the review,
arm with Enter and approve with Ctrl+Y. Open recovery with `d` and
restore one. Compare the receipts, final lists and databases.

| Task | Result in each renderer | Final chat, run and summary removal counts |
|---|---|---|
| Chat history | Two moved and one chat restored | 1, 0, 0 |
| Workflow runs | Two moved and one run restored | 0, 1, 0 |
| Agent & inline runs | Two moved and one summary restored | 0, 0, 1 |

Each database passed `foreign_key_check`. None of the six sets of
captured frames displayed the private fixture marker. The checks
used no personal history or actual provider account.

- `pnpm turbo run build` passed all seven tasks, six cached.
  `pnpm run ci` passed isolation, 20 lint, type and prerequisite
  tasks (15 cached), 14 test and prerequisite tasks (11 cached),
  migration sync, tool types and lint, eight build and format tasks
  (six cached), the catalog contract, import fences, dependency
  allowlists and bundle closure. It stopped at `smoke:cli-package`
  with `INCOMPLETE`. This is not a passing CI run.
- 37,703 CLI tests passed with 84 skipped. The libraries passed
  14,075 with 13 skipped. The 1,456 CLI files retained all 574
  permanent cases in 11 files and the expected control populations.
  The streaming Activity test passed in the full run.
- `pnpm coverage:enforced` passed with 525 files and 14,075 tests
  (13 skipped). Coverage in `packages/` was 94% of lines and 91.22%
  of branches. CLI tests are outside this measurement.

The independently run bootstrap suite passed 177 controls. A closure
check started while the workspace test dependency was rebuilding the
CLI and saw no inventory. Repeating after build passed with 256 outputs,
1,221 inputs and 18 declared external dependencies. The independent
CLI, media packaging, overflow capture and budget replay checks
passed. Replay used 16 prefixes, 16 strict refusals and two positive
controls, with no fetches. All 1,233 acceptance-tool tests and all 21
reviewer evaluations passed on the unchanged source.

The [native manifest](../../../../tools/native-fs/README.md) had
`development-current` with one Apple silicon asset. Map controls and
production into an empty package directory each stopped at
`INCOMPLETE`. An initial pack invocation without a destination only
checked argument handling. The required eight native receipts must
come from the matching CI run. Do not substitute local source output.
The previous mutation and native results in this log remain attached
to their respective revisions.

Codex repeated the [Unit 11 documentation review](manuals.md#checks-for-both-updates)
after the walkthrough. Compare the [command changes](../../../../apps/cli/CHANGELOG.md)
with the real Settings menu, title and transcript fixtures and the
three sets of history receipts. The latest changes in both editions
included comparing complete workflow IDs and matching Activity by
reference and UTC time. Python 3.13.14 regenerated and checked 289,034
bytes with no remaining diff. The core dependency build, website
smoke with Chrome 156, strict site JavaScript check and seven installer
tests passed. The browser checks include six site languages and 18
templates. They cover all 30 guide topics in English and Turkish,
phone width, keyboard search, source links, keeping the topic across
language changes, Diagnose navigation and English without scripts.
The installed-candidate and physical-user conditions remain open.
See [the review handoff](review-handoff.md).

## PR #110 review corrections

2026-12-20 · The [correction record](pr-110-corrections.md) maps the two
reviews of `a367c3070` to the changes, independent review rounds and
qualification limits. The [CI record](results.md#qualification-and-rollback)
identifies the failed checks on the original PR head.

The product changes through `e2f8d83ef` were checked on macOS arm64
with Node 22.23.1 and pnpm 9.12.3. Commit `cea2091e8` subsequently
formatted three CLI tests. The native suite passed 86 tests with five
ignored. The development build passed all 177 bootstrap controls on the
stable 247-module graph. Two probes that overlapped replacement of the
compiled entry produced no usable witness. The bundle limit stays at 256.

The six library workspaces passed 14,138 tests with 13 skipped. Under
concurrent load the CLI passed 37,839 tests with 85 skipped and one
failure. The Home refresh ratio was 2.104 against a strict limit of 2.
All 13 query and timing tests then passed three consecutive times in
isolation. The threshold and workloads are unchanged.

Workspace lint, types, build, database sync, tool types and lint,
test isolation, catalog contract, dependency and bundle checks passed.
The CLI, media packaging, overflow capture and budget replay smokes
passed, as did all 21 reviewer evaluations. The manual and site checks
are in the [manual record](manuals.md).

### Final correction checks

2026-12-20 · A fresh cumulative review found a negated final role that
could be parsed as a model name. Seven failing examples drove the
shared rule at `d385a37ab`. The reviewer verified the change. The
separate defensive review through `d0d41b699` found no remaining
blocker, high or medium issue in its scope. It preceded that grammar
change. The reference review also corrected consent, legacy name,
catalog and workflow evidence descriptions.

- On `3dd5db748`, the CLI passed 37,847 tests in 1,451 files with 85
  tests skipped. The run used `pnpm --dir apps/cli exec vitest run --minWorkers=1 --maxWorkers=9`.
  The Home performance group passed. An earlier keychain fixture left
  its simulated Home running after teardown. The test now unmounts and
  joins Home before closing SQLite. All 133 Home driver tests passed
  separately and in the full run, with no unhandled errors. Intermediate
  runs that loaded code while it was changing are excluded.
- The package coverage run passed 14,138 tests with 13 skipped, 94.08%
  lines and 91.29% branches. The enforced floors apply to LLM and MCP.
  All 1,233 acceptance-tool tests passed on `3dd5db748`.
- The full `pnpm check:usage-mutations` ran on an isolated local copy
  of `development` at `d385a37ab`. All 23 mechanisms detected their
  mutations and passed after restoration. All 652 permanent cases passed
  with 71 joined native children. An earlier local run on `49c2ae6b2`
  passed the original logs case but two native worker deadlines expired
  under load. The repeat preserved the deadlines and case checks.
- The final product build at `d385a37ab` passed the 247-module closure,
  177 bootstrap controls, CLI, media, overflow and budget smokes. Workspace
  lint and type checks passed. The only subsequent test change passed
  lint and CLI type checks. Formatting passed after three test files
  were formatted. No runtime dependency changed.
- The local `smoke:cli-package` check stopped at `INCOMPLETE`. This host
  has one development asset. The eight-target package and map controls,
  remote analysis and platform qualification retain their own gates.
  These checks do not certify a merge or a release.

### Native profile follow-up

The [push run on `9870766da`](https://github.com/HodeTech/Relavium/actions/runs/50547993930)
stopped Unix profile production at the exact Rust test inventory.
The new failed-stamp cleanup test had run locally but its name was
absent from the [profile catalog](../../../../tools/native-fs/profile-catalog.mjs).
Commit `5dafce7d3` requires that case on Linux and macOS and keeps it
out of Windows. All 19 profile tests passed. The four Linux listings
and the macOS arm64 listing from that run matched the corrected
parser. Local `node tools/native-fs/build.mjs --verify-profile` passed
on macOS arm64 with 86 Rust parents, five ignored fixtures and 13
Node lifecycle cases. The [current PR checks](https://github.com/HodeTech/Relavium/pull/110/checks)
remain the authority for the other targets and the installed CLI.

### Compiled recording and title follow-up

The [run on `9a3d7796b`](https://github.com/HodeTech/Relavium/actions/runs/50548325641)
passed all eight native profiles, production of the packed CLI, product
map controls and all four installed CLI consumer jobs. The [macOS arm64
advisory job](https://github.com/HodeTech/Relavium/actions/runs/50548325641/job/155972347727)
passed nine host mapping tests. Its compiled recording probe expected
four concurrent incident logs and found zero. The support process had
confirmed activation and returned the initial empty collection.

The [compiled probe](../../../../tools/cli-bootstrap/diagnostics.mjs)
at `a34073f1d` checks workflow lookup, a direct join with the exact
consent identity, a single recording and four concurrent recordings.
It still checks distinct log identities, incident sites, private content
exclusion, closure, withdrawal and unchanged command output. The original
failure did not reproduce on local macOS arm64 with matching native
dependencies on Node 22.23.1 or 24.24.0. No timeout, permission or
enrolment rule changed.

SonarCloud reported two TypeScript findings in the title work owner
and the [0064 backfill](pr-110-corrections.md#static-analysis-on-the-reviewed-revision).
A regression test failed when a rejected request left the next suggestion
unavailable. Commit `63d987e31` releases the unused request and distinguishes
a closing owner from an admitted job that rejects. Both independent readers
reviewed the change. The title and rename suites passed 40 tests with one
skipped. CLI types, lint, build and the 247-module closure passed. The
compiled entry passed 177 bootstrap controls on both Node versions.
Tool lint and types passed. The acceptance-tool suite passed 1,233 tests.
These focused checks overlap the earlier local runs.

### Activity backfill and SonarCloud

On `eb649b099`, the only failed SonarCloud metric was new-code reliability.
The [Activity backfill](../../../../packages/db/drizzle/0064_recoverable_run_history.sql)
updated every row. Commit `0fb9aac46` scopes it to missing project keys.
The new column starts null even for a hidden chat. The [regression test](../../../../packages/db/src/history-archive-store.test.ts)
ran the actual statement on one missing and one populated key. It counted
two writes before the change, one afterward and zero on repeat.

At review time `main` ended at 0061. No release tag contained 0064.
Following the [pre-release precedent](../../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md),
the draft SQL changed without changing its journal entry, snapshot or
schema. The file hash differs. Earlier development databases retain
their recorded hash. Drizzle uses the journal timestamp to decide which
migrations to run.

For a local compatibility check, use the migrations from `eb649b099`
through 0063, 0064 and 0065 in three temporary databases. Add a worker
and an inline workflow under two separate projects at 0063, with one
soft-deleted parent. Reopen each database with the new migrator twice.
An update trigger observed two Activity writes for the 0063 database
and zero for both later databases. All three finished with the same
schema and project keys, 66 journal rows, the expected migration hashes,
clean foreign keys and a passing SQLite integrity check.

All 1,599 database tests passed in 109 files. Database lint, types,
formatting, migration sync, the CLI build, its migration copy and
the 247-module bundle check passed. The remote analysis on `eb649b099`
predates the SQL correction.

### Workspace deadline after the full test suite

On `eb649b099`, the [workspace job](https://github.com/HodeTech/Relavium/actions/runs/50549800498/job/155977278997)
passed 37,859 CLI tests and 14,138 package tests. Lint, types and
the serialized test run took 53m25s together. The build, bootstrap
checks and migration sync passed. Formatting began 54m35s into the
job. GitHub reported that the job exceeded its 55-minute limit.
Eight subsequent checks were skipped. The [required aggregate](https://github.com/HodeTech/Relavium/actions/runs/50549800498/job/155993999860)
rejected the cancelled workspace job. The other 28 jobs passed,
including [W8 usage](https://github.com/HodeTech/Relavium/actions/runs/50549800498/job/155977278956)
with 23 restored mechanisms and 652 permanent cases.

The last three successful runs on each of `main` and `development`
before this check took [105 seconds](https://github.com/HodeTech/Relavium/actions/runs/49052661724/job/150886020667)
to [167 seconds](https://github.com/HodeTech/Relavium/actions/runs/49736851443/job/153217486833)
from the start of formatting to job completion. Commit `d9b0bbec4`
allows 75 minutes for `ci-work` to cover that work and runner variance.
The [workspace tests](../../../../tools/ci/workspace-scheduling.test.mjs)
and [source smoke tests](../../../../tools/ci/require-packed-cli.test.mjs)
pin the limit. Test ordering, individual deadlines and the requirement
for every job in the aggregate to succeed are unchanged.

Local checks on `d9b0bbec4` passed formatting without a cache hit and
all eight remaining workspace checks, including the offline budget replay.
`actionlint` passed. Comparing the parsed workflow to `eb649b099` showed
only the `ci-work` timeout changed. The scheduling and source smoke
checks failed on the old value and passed with the correction. All
1,234 acceptance-tool tests passed. A fresh hosted run is still required.

### Second PR review and regression checks

The [two follow-up reports](pr-110-follow-up.md) reviewed the published
`09241d059` on 2026-12-20. Keep its [CI failure and SonarCloud result](pr-110-follow-up.md#published-checks)
separate from local changes beginning at `2466ace45`. The description
of PR #110 was corrected against that same published SHA. No branch
update, remote rerun or release accompanied the correction.

**First round.** Independent engine and terminal reviewers and a
separate security review inspected the cumulative correction. Tests
confirmed uncancelled one-shot replies could hit a post-cancellation
limit, model exclusions could attach to the wrong role and a timed-out
Doctor check could leave stale Home state. The review also caught a
split paste marker, uncertain delegation cleanup, a second fatal event
during recording closure and combined MCP sync and cleanup warnings.
Each fix has a regression test. Broader checks caught the setup wait,
the retained Home writer transition, the emphasis and glyph rules,
duplicate dispatch in a test double and a changed catalog validator.
Restoring the reviewed portable schema left all publisher pins intact.

**Second round.** New reviewers covered the combined product changes
through `007d27717`, including a separate security sitting. Planning
and verification tools were reviewed independently through `0d0af755d`.
The prior writer's end time advances in production. A moving clock
reproduced a failed model change, and the replacement now verifies
the timestamp the prior writer actually committed. A normal resume
still rejects a changed time. Additional cases cover coordinated
English and Turkish exclusions and an invalid Web result count. A
proven local refusal remains local after SQLite replay. Ambiguous old
errors retain their restrictions. A separate count check guards the
48-case parser control.

**Local verification.** macOS arm64, Node 22.23.1 and pnpm 9.12.3.
These results describe runs at different stages of the correction.
They are not additive.

- The full CLI run (`pnpm --dir apps/cli exec vitest run --minWorkers=1 --maxWorkers=10`)
  passed 38,084 tests with 85 skipped. The earlier run overlapped
  regression development and failed on nine files. The repeat passed
  all nine. The final focused pass on the code through `17d2f079e`
  covered the changed Home, writer, Web, adaptive, provider, input and
  Doctor suites. All 819 tests in 16 files passed.
- The six package suites passed 14,220 tests with 13 skipped. An earlier
  `pnpm coverage:enforced` run passed 14,219 tests with 13 skipped and
  measured 94.18% line and 91.49% branch coverage, before the additional
  Web count test.
- `pnpm turbo run build` and `pnpm turbo run lint typecheck format:check`
  passed. Tool lint and types, database sync, test isolation, engine
  and SDK fences, catalog contract and CLI module closure passed.
  CLI, bootstrap, media, overflow and budget replay smoke checks
  passed. See the [manual verification](manuals.md#unit-11-results)
  for the bilingual sources and generated site.
- `pnpm test:acceptance-tools` initially detected the stale custom fetch
  anchor. After updating the control, all 1,240 tests passed.
  `pnpm test:reviewer-eval` passed 21 cases. In an isolated local
  checkout of `0d0af755d`, `pnpm check:secrets-mutations --mechanism`
  with each named control passed. The dormant wire, public provider
  projection and parser controls respectively passed 18, 29 and 48
  tests before and after restoration and detected six, four and six
  failures when the corresponding behaviour was removed. Selected runs
  do not certify the entire mutation workload.
- The host adapter passed 86 tests with five ignored using
  `cargo test --release --offline --locked --lib` under
  `apps/cli/native/fs-metadata`. In a clean local copy of `17d2f079e`,
  `pnpm smoke:cli-package` stopped at `INCOMPLETE`. Only the Apple
  silicon development asset was present. The [assembly check](../../../../tools/native-fs/README.md)
  requires eight targets bound to one run and source commit. The
  earlier hosted assets cannot qualify this revision.

The [qualification and rollback record](results.md#qualification-and-rollback)
remains authoritative. This review supplies no hosted result for the
local commits, cross-platform asset set, live provider billing approval,
physical terminal or participant evidence. It does not certify a release.

### Local follow-up to the six acceptance findings on 2026-12-20

The starting point was `6697f305b`. Use the [history checks](../../../reference/shared-core/database-schema.md),
[chat evidence](../../../reference/cli/chat-session.md#the-transcript-grid-mvp-11-unit-9-2026-11-27)
and [local admission decision](../../../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md)
for the contracts. All interaction used disposable profiles on Apple silicon
with Node 22.23.1. The test database was a copy of the earlier UAT profile.

- **History and Activity** (14, 15). All 19 affected chats and three
  complete-usage controls became selectable. The 101 incomplete usage
  records remained incomplete. Removing and restoring two chats changed
  the count from 30 to 28 and back. Two worker summaries and one failed
  inline workflow summary also returned. All four runs remained. SQLite
  quick check passed with no foreign key errors.
- **Local requests** (12, 13). After denying a write, repeating the prompt
  at 32,768 tokens produced a new approval, as at 131,072. A separate
  explicit approval wrote 43 bytes. Undo removed the file and both new
  directories. Two denials on the final build left the target absent.
  A 12,288-token profile refused an oversized request locally. Only the
  subsequent short message reached the controlled server.
- **Worker load**. The baseline lost two of nine workers in the simultaneous
  local fixture. One intermediate run still lost one. Final simultaneous,
  rapid grouped and spaced trials at 32,768 each retained nine of nine.
  The physical limit remained eight. These trials do not attribute every
  earlier failure to the same cause.
- **Notes and Settings** (01). For 200 notes across two scopes, 50 cold
  reads per trial with a warm OS cache gave p95 values of 13.365, 14.404,
  12.559 and 12.301 ms in isolation. An earlier post-change trial reached
  15.495 ms. The 15 ms target is unchanged. At 80 by 24 the history search
  selected Chat history first and the database search still found setup.
- **Tool evidence** (04, 06, 08, 12). A local Qwen 3.6 35B retry found the
  50 TL boundary error and the unsupported speed claim. Two workers finished,
  though the model mischaracterized one result. A real write asked for
  permission and was declined. An initial dynamic plan encountered a protocol
  refusal. Fresh sessions encountered unsupported effort choices. The final
  chat displayed one denied call and Details showed a failed workflow.
  The controlled preview started no work and the reviewed run retained
  four of four results. A prose plan alone does not meet scenario 08.

Two independent review rounds each covered history, provider handling and
the terminal experience. The first led to indexed seeks, session and model
coverage checks, a bounded default output allowance and corrections to
tool evidence and fallback advice. The second found that reported usage
could exceed the combined window and denials could go missing from the
summary. Regression tests reproduced both failures. If an optional effort
filter returns no matches, the model can search visible choices again
without the filter. The search grants no permissions.

The integrated workspace run before those review corrections passed all
28 tasks with 52,342 tests passed and 98 skipped. Earlier attempts had
timing-sensitive failures under load. For the corrections through
`17e7106ed`, 22 build, type, lint and format tasks passed. The full DB
suite passed 1,607 tests, the profiled Chat suite passed 138 and the
19-file CLI selection passed 566 with one opt-in timing test skipped.
These counts overlap the workspace run. Bundle closure, test isolation,
CLI smoke, budget replay and 21 reviewer evaluations passed.

With other local checks running, one compiled diagnostic comparison returned
a different MCP consent result during a CLI rebuild. A second comparison
with unchanged JavaScript missed an incident for an MCP detach. The isolated
`pnpm smoke:cli-bootstrap` run passed all 177 controls and its diagnostic
comparisons on the same 247 JavaScript files. The separate diagnostic
comparison then passed again in isolation. The cause of the transient
failures is unconfirmed. The checks kept their existing timeouts,
permission rules and assertions.

The [permanent usage inventory](../../../../tools/usage-coverage-controls/README.md)
caught the two added transcript tests. The only changed cohort file was
`session-view-model.test.ts`. Collection rose from 652 to 654 cases, with
the native child requirement unchanged at 71. All 1,240 acceptance-tool
tests passed after updating the count. Tool types and lint passed. This
collection check does not certify a new full mutation run.

Updated chat, sessions, delegation and troubleshooting in both
[English](../../../usermanuals/en/README.md) and [Turkish](../../../usermanuals/tr/README.md).
The Python 3.13 generator and its check passed. Reviewed the eight additions
in [generated Docs](../../../../site/docs/index.html). The core dependency
build and Chrome website smoke passed, including topic search, language
switching, keyboard and mobile navigation and the English guide without
scripts. These were local checks. The
[qualification checks](results.md#qualification-and-rollback) and real
participant acceptance remain open.

### Extended acceptance corrections on 2026-12-20

The local acceptance pass on `56556348d` identified eleven issues. Two
independent review rounds covered project reviews, spend, terminal behavior
and Notes. A separate security review checked the approval and accounting
boundaries. The changes keep the existing approval policy, reservation
rules, storage schema and machine output. The budget fixture now checks
that the first message was persisted before a much larger queued request
reaches the spending limit. Only its test cap changed. The checks below
used an isolated operator home and a temporary project on macOS arm64.

#### Dynamic reviews and source accuracy (B01, B05)

The opening example follows the granted reads and the requested final role.
The planner receives guidance on budgeting for serial reads, separate
reports and synthesis.
Only a route with declared parallel support and a compatible control gets a
batching suggestion for multiple inputs. The scout must stay within its
assignment. A failed report can lead to a separately reviewed repair.
Declining a repair in the regression test left just one dispatch.

The local model was `qwen3.6:35b`. The comparison used the same
DEMO-421 files that exposed the original issues.

- The Turkish Plan request produced a preview. The Turkish Ask request
  reached scope and revision review, ran once and produced five usable
  results with no gaps in 2 min 54 s. Four intermediate calls were denied
  before recovery. The result distinguished a strict threshold from an
  inclusive one.
- The English request with “Ask for approval before starting” initially
  produced a preview. After the second review correction the same request
  reached a two-page approval. Cancelling left the project untouched.
  Quoted, translated, negative and preview examples retain their checks.
- Two independent reviewers returned their reports in the local run
  (2 min 48 s). The final answer located the strict comparison on line 2
  of the source, the different thresholds on line 3 of the acceptance and
  release notes, and the unsupported speed claim on line 4 against the
  absence of measurement on line 5 of the acceptance criteria.
- A controlled local endpoint returned an unoffered tool, non-object
  arguments and a conflicting finish reason in separate runs. Each produced
  a distinct fixed diagnostic and recovery guidance, with one request, no
  tool execution and no echo of the supplied names or argument values.

These are observed runs. A different response still omitted a parent
directory and misstated a boundary in its recap. Reviewers now receive
explicit evidence instructions. Delivery alone cannot establish accuracy.

#### Approval, export and recovery (B02, B03, B11)

The compact confirmation leaves room for the full destination, overwrite
state, content warning and separate provider requirement. The guard still
requires a complete review. At 80 × 24, the compiled CLI passed all twelve
combinations of the two screen modes, new and existing destinations, and
Ctrl+N, Esc and Ctrl+Y. Each decline left the file state unchanged. Each
approval produced one workflow file. Reopening dismissed the old refusal.
Mounted tests shrank each inline host to 80 × 17 and restored it for slug
lengths 30, 64 and 128, with no scrollback clear. In the compiled inline chat, shrinking to
80 × 17 closed the review without answering it.

Plain output explains how to check an imported provider. A separate
`chat export` check preserved one `session:exported` JSON event. A chat
grant never authorizes the workflow connection. Running that exported
workflow on the chat-only route remains unsupported.

In Ask, a controlled seven-byte write was declined. Its exact replay
produced no second approval. A ten-byte revision and a parent directory
request each explained that the earlier refusal still stood. After the
repeated-error stop, independent work and the original target were both
reviewable in new turns. No rejected file or directory appeared. In both
hosts, the reminder survived 18 intervening reads and expired with the
turn. The rejection message directs the model to stop the declined action.

#### Accounting and one-shot diagnostics (B04, B10)

A controlled 120-second timeout on a reviewed no-charge route went from
zero reserved at dispatch to zero reserved and realized at settlement.
HTTP 413 left zero reserved and an unconfirmed outcome. After resume,
`/cost` distinguished those outcomes, missing token counts and the absence
of open USD receipts. The read checks one stored price basis and conveys
only the outcome of an individual no-charge attempt. It cannot turn missing
receipts into a free session. Mixed, paid and unpriced cases have separate
checks. Uncertain delivery still prevents automatic retry and fallback.
An oversized one-shot request explained how to shorten the input or check
`/models` on human stderr. Quiet and JSON output kept their contracts.

#### Terminal, Notes and verification fixtures (B06–B09)

A pseudo-terminal run reproduced a stale wrapped line even after the
first height correction. The alternate buffer now homes the cursor for
the width change and the replacement frame. It preserves shell history.
The draft and focus survived 80 × 24, 80 × 19, 27 × 23, 80 × 24 and
120 × 36. A second pass included consecutive height reductions and 13 × 18.
During a 14-second controlled reply, three attempts at `/activity`
produced one visible hint that cleared at turn end.
The Down hint is conditional on Activity being available.

- **B07.** Projection stops measuring full text on first overflow and
  memoizes only the redacted lines it needs. A read resolves its project
  once. All 567 comparison cases agreed on the projected text.
  Three alternating pairs on the same Mac used the unchanged
  opt-in Notes test. The cold p95 values in milliseconds were 16.219,
  13.289 and 13.093 before, then 11.470, 10.985 and 11.512 for the
  corresponding corrected runs. The repository rerun measured 2.469
  warm, 11.539 cold and 61.506 for first publication. A separate timing
  probe over 25 first publications found median wall time 57.078 ms,
  process CPU 10.587 ms and 48.110 ms in 14 sync calls. Disk load can
  still affect the tail. Durability and thresholds are unchanged.
- **B08.** Three POSIX test setups now apply and verify their fixture
  modes explicitly. Two swap cases need a readable file. The other two
  checks must exercise refusal of a permissive directory. Four runs
  crossed umasks 022 and 077 with the system temporary directory and
  `/tmp`. Each passed 134 cases with three skipped, including the
  separate admission and first-render checks. Production
  permission checks did not change.

#### Verification and remaining limits

The plain export hint initially failed the command-language guard.
Keeping the wording in a shell-only module preserved the guard and
the full-screen actions. Both human and JSON paths have regression tests.

The final workspace test command passed 14 of 14 tasks, including 12
cache hits. Its seven package summaries totalled 52,389 passing and 98
skipped tests. The CLI reran with six workers and passed 38,155 tests.
An earlier run overlapped edits and combined different module versions.
The subsequent full run caught the command-language failure described
above. All 435 tests in the affected six files then passed before the
final workspace run. The counts overlap.

Build passed 7 of 7 tasks. Lint and type checking passed 20 of 20.
Tool lint and type checking, schema synchronization, bundle closure, test
isolation, compiled CLI smoke and offline budget replay passed. The usage
inventory now has 655 permanent cases and 71 native children. All 1,240
acceptance-tool tests passed with two workers after the default parallel
run exited 137. This inventory check does not certify a full mutation run.

The [English](../../../usermanuals/en/README.md) and
[Turkish](../../../usermanuals/tr/README.md) guides now cover export
prerequisites, changed file proposals, interrupted reviews and no-charge
routes. The generated site passed its consistency check and the browser
smoke test including manual search and mobile navigation.

The isolated compiled bootstrap run passed 177 controls on 247 JavaScript
outputs with Node 22.23.1. No paid external account was used. The resize
runs used tmux and the built CLI. In the final two terminal traces neither
Home nor the inline export path emitted a scrollback clear. The physical
Terminal window could not be inspected through Computer Use. This run
does not qualify physical assistive technology, Linux or Windows.

### CLI acceptance corrections on 20–21 December 2026

The [F01–F12 correction record](cli-uat-corrections.md) tracks the retests
after `fb1663642`, two review rounds and a separate security review.
It distinguishes the export verification fix from the remaining package,
platform, provider and participant checks. Release stays on hold.

### Concurrent history changes on 21 December 2026

A second idle Home reproduced the reported chat deletion refusal in
a disposable local database. Selective changes had inherited the
whole-project archive's exclusive connection requirement.
[ADR-0258](../../../decisions/0258-allow-readers-during-selective-history-changes.md)
now governs chat, workflow and Activity moves and restores. The
[operator guide](../../../reference/cli/settings.md#concurrent-history-changes)
covers retries, older clients and the separate archive rule.

#### Review outcomes

- The first independent round found gaps during adoption, draft recovery,
  hosted cleanup and refresh of another Home's results. Preserve chat and
  title claims through commit or rollback, keep retained work protected,
  load Activity after adoption and check hosted retirement separately from
  the lease. The amendment to ADR-0258 records the mixed-version limit.
- The second round found a gap while standalone chat switched writers,
  obsolete resume hints after `/clear`, synchronous database reads during
  dock redraws, missing contention diagnostics and unclear guidance when
  a large reservation failed. Eight regression cases reproduced these
  behaviors before the fixes. Both reviewers verified the corrections.
- A separate D64 review covered the ownership, settlement, privacy and
  terminal changes through `4be068556` and rechecked the final code
  through `2db715a0f`. No unresolved finding remained in that scope.

#### Local acceptance

On macOS with Node 22.23.1, the compiled CLI used an isolated operator
home, synthetic data and tmux. The tests included an 80 by 24 terminal
and inline rendering. No operator conversations or paid providers were
used.

- With 267 chats and four terminals open, one separately held chat stayed
  visible while the other 266 moved and were restored. All four Homes
  returned to 267 chats and one workflow. SQLite integrity and foreign
  key checks passed.
- At a hard limit of 128 open files, the full move stopped without a
  partial result. The inline view offered smaller groups. Moving and
  restoring two chats then worked in the same process.
- A real competing writer refused the move. Pressing `v` reopened the
  original selection and required fresh confirmation. A separate stale
  review kept the selected identities without adding new arrivals.
- A completed local workflow and a saved worker summary each moved and
  returned with other terminals open. Restoring ran no work.

The operating system can limit the number of simultaneous claims below
the review limit. Earlier clients cannot report every handoff or workflow
cleanup. These checks do not qualify older hosts, physical terminals,
Linux or Windows. They do not change the release decision.

#### Automated verification

- The workspace run passed all 14 tasks on the second round's code.
  The package summaries totalled 52,433 passes and 98 skips. An earlier
  run overlapped active edits. The successful workspace runs used stable
  package sources.
- Two new standalone chat cases initially tripped the acceptance tooling's
  exact inventory. The pinned collection now contains 661 cases with 71
  native children. Both live export controls used all 231 chat cases.
  Removing the notice failed three cases and misrouting it failed one.
  The entry taint control failed seven of eight after removal. All three
  controls passed before mutation and after restoration. These selected
  checks do not certify complete mutation suites.
- All 1,240 acceptance-tool tests passed after the inventory update.
  The tool lint and type checks, schema synchronization, engine dependencies,
  bundle closure, test isolation, compiled CLI smoke and offline budget
  replay passed. The English and Turkish manuals were rebuilt. The browser
  smoke passed across six languages and 18 templates.
- A further two-process test found that simultaneous ownership probes
  could mark idle chats as in use. Of 70 synchronized pairs of list reads
  over 15 chats, 68 had at least one temporary exclusion. Repeating the
  experiment after `3eee63de3` produced none. Only preview probes allow a
  2 ms busy timeout per claim file. A longer conflict still protects the
  item. Two independent checks, including D64, confirmed that final
  ownership checks and publication keep their zero timeout.
- In 20 simultaneous move or restore attempts over the same nine chats,
  exactly one of each pair committed. The other reported contention.
  Both processes restored their connection timeouts, all nine chats
  returned and both integrity checks passed.
- After the preview adjustment the database suite passed all 1,611 tests
  and 638 CLI tests passed across 20 affected files. After removing an
  unused test parameter, the two affected database test files passed
  all 82 cases again. These counts overlap the workspace run.

#### Reviewer handoff

```text
Review 46842a737..development for MVP-12. Check packages/db and apps/cli
against ADR-0173, ADR-0232, ADR-0256 and ADR-0258. Verify that only
previews allow a brief ownership probe wait. Trace contested confirmation,
rollback, resume and tool handoffs, held workflows and exact selection on
retry. Check that accounting, grants, archive access and diagnostics remain
independent of the visible history. Match the tools inventory to Vitest.
```

### Live chat notes and reply statistics on 2026-12-21

The reviewer startup notice and first workspace context message
bypassed the disclosure used by restored history. The session host now identifies
informational receipts at their source. Both chat hosts follow the
[chat layout](../../../reference/cli/chat-session.md#selection-copy-and-the-documents).
The change uses [ADR-0255](../../../decisions/0255-keep-compact-chat-views-separate-from-execution.md)
without changing execution, stored messages, reviewer authority or requests.

- `670bb6ea6` added one-line headings for live notes, automatic
  compaction and archived history boundaries. The ordinary notice channel
  keeps approval decisions, unavailable reviewers and faults visible.
- The first review and separate security review identified a clipped
  history warning, an incomplete reviewer heading and a pause in automatic
  scrolling. `86214af2b` keeps the extra call and possible error visible,
  separates context restrictions from counts and preserves follow mode
  when a heading fits. Pointer and keyboard views retain separate caches.
- The second review reproduced an overflowing note that left the reader
  behind after collapse, inaccessible keyboard details in a small terminal
  and unnecessary rewrapping on append. `e9fa4250c` also applies the
  maintainer's sizing and colour refinements. Complete one-line notes
  have no control. Longer notes have a text action without a bracket
  marker. A note that paused following can restore it at the bottom
  unless the reader navigated elsewhere.
- `6d09d6fb1` handles nested toggles and preserves the reading position
  when a change in terminal height affects keyboard access to a note.

#### Verification of chat notes

Mounted tests exercise Home and standalone chat with synthetic messages,
including click, keyboard inspection, anchored scrollback, an overflowing
note and subsequent arrivals. A wide-character receipt fits exactly at
68 content cells and becomes expandable one column below. The restored
history case keeps counts and a visible warning together for 250 turns.

A separate local Ink probe checked 72 combinations of 54, 58, 80, 90,
100 and 132 columns at 24 rows, mouse on and off, colour on and off, and
the terminal and two pastel palettes. The simulated display used the real
reviewer text and a workspace receipt. No provider or personal history
was needed. The probe checks emitted styling and cell layout. The
terminal controls the final appearance of faint text.

The workspace suite at `6d09d6fb1` passed 52,442 tests across seven
packages with 98 skipped. The CLI accounted for 38,203 passes and
85 skips. Build, lint and type checks passed all 21 tasks.

#### Reply statistics

`dc9eb7d99` renders routine completion statistics in the same secondary
colour and faint weight as the notes. In both interactive renderers the
shorter zero-call label requires explicit evidence. The full transcript
keeps the original wording. Summaries keep full contrast when a reply
has no visible text or the turn includes incomplete usage, failed calls,
errors, interruptions, denials or fallback attribution. Token accounting
and timing stay intact.

The local screen probe repeated the 72 combinations with an example
reply using 371 input tokens, 714 output tokens, 97% cache share and
11.5 seconds. Another 16 inline cases covered Home and standalone
chat at 54, 80, 100 and 132 columns, with and without colour.

After the statistics change, 1,469 tests passed across 35 affected
CLI files. These overlap the earlier workspace run. All 21 build, lint
and type check tasks passed. Test isolation, bundle closure, CLI and
budget replay smoke checks and all 1,240 acceptance tool tests passed.
The probes used synthetic replies in Ink and made no provider requests.

Two independent reviews checked the difference between source text
and visible text. The first found that Markdown could leave a blank
reply above a faint summary. Three failures reproduced before
`d5f17785a` moved the visibility check after layout. The second found
that a zero-width character could survive trimming. `5b4c19f6f` measures
the non-space cells in a copy of the rendered text. The original text
stays available for display, selection and the transcript document.
Tests cover blank Markdown, zero-width characters, combining accents,
a wide character and an emoji sequence.

The final run passed 2,331 tests in 83 CLI files covering Markdown,
transcript rendering, selection and chat. All 88 local display checks,
21 build, lint and type check tasks, smoke checks and 1,240 acceptance
tool tests passed again. The test counts overlap. The English and
Turkish chat guides and the generated manual were checked together.
The website smoke test passed using local headless Chromium, including
search, language selection and mobile navigation.

#### Review of chat notes and statistics

```text
Review fbdc60bf8..development in apps/cli for MVP-12 against ADR-0255,
ADR-0145, ADR-0068, ADR-0158 and ADR-0230. Check one-line notes and
keyboard access across resizes, follow mode after nested disclosures,
reviewer and history warnings, and the contrast of routine summaries
versus stopped or incomplete turns. Compare both interactive renderers
and the transcript document. Verify the zero-call evidence, cache
share and time spent waiting for approval.
```

### Project Search and scrolling during replies on 2026-12-21

#### Project Search

The reported built-in session showed three turns with no tool calls.
The local permissions file passed SQLite and access checks, but the
physical identity differed from the one recorded by the journal.
Settings showed a generic permissions error. The checks cannot establish
why the identity changed.

[ADR-0259](../../../decisions/0259-review-account-free-search-after-a-store-identity-change.md)
keeps the prior decisions closed. `dfa3ba359` distinguishes a supported
identity mismatch. `1b6ef6cb7` offers a fresh project choice in
[Web access](../../../reference/cli/chat-session.md#interactive-web-access).
An operator can review account-free Exa or turn Search off. Page reads,
saved accounts and MCP attachments still require the original store to
pass verification.

- The first review and a separate security review covered operator
  ownership, the project marker and withdrawal. `75c687145` preserves
  withdrawal when a service is unavailable. The offline journey test
  admits only the reviewed search to a simulated Exa service.
- The second review checked chats that require a personal key and a
  request awaiting approval. `ecaa27a4b` directs those chats to the
  built-in agent. Restoring the original journal before dispatch causes
  the pending request to stop without a connection.

The compiled CLI ran at 92×27 and 80×24 with a temporary home, two
projects, outbound network disabled and no access to the operator's
journal or keychain. A copied journal reproduced the mismatch. Enter
before the end of the review could not authorize Search. After review
and confirmation, the isolated project showed Search enabled and
inactive because it had no model. Turning it off survived restart.
Cancelling the review kept it off. The second project required its own
review. The original journal in the test stayed byte-for-byte intact.
No live Exa request was made.

#### Scrolling and selection

`d17dac938` places the streaming answer in the full-screen conversation
viewport in both hosts. The host keeps the fast bounded preview while
following. Scrolling up freezes the published segment for reading and
selection. The temporary rows never enter the stored transcript or
acknowledge a tool result. See [Markdown rendering](../../../reference/cli/markdown-rendering.md)
and the [chat controls](../../../reference/cli/chat-session.md).

- The first review covered the handoff from following to reading, pending
  Markdown and selection as more text arrives. `7d907d538` keeps the
  visible text and pointer coordinates aligned across that handoff.
- The second review covered a pending token or tool event, clipped
  paragraphs, open tables and resizing. `ebe50b7ab` uses the published
  text boundary and preserves the source row through reflow.
- A 120×80 check caught a selection that copied row 19 when the pointer
  was on row 32. `424b3f632` keeps the underfilled preview in place during
  selection. The next paging action can still reach all 64 rows. The
  code block gutter now comes from the Markdown layout module.

A terminal session with a synthetic 260-row Turkish reply verified the
wheel, paging, Ctrl+Home, Ctrl+End and a pending draft in colour and plain
output. The viewport held the reader's place across a resize from 90×24
to 70×22. Completion left row 236 at the top until the reader followed
the tail again. At 120×80 the test clipboard received row 32 in both
modes. These checks used the actual Ink renderer with simulated tokens.

#### Local verification of Search and live replies

The affected render suite passed 676 tests in 13 files, including all
50 live reply cases across Home and standalone chat. The single symbol
ownership failure from the preceding workspace run passed without an
exception to the symbol policy. All 21 build, lint and type check tasks
passed. The migration check, tool checks, dependency and import rules,
catalog contract and 21 reviewer evaluation tests passed. The English and
Turkish manuals and generated site passed the documentation check. The
browser smoke test covered language selection, search and mobile navigation.

At `424b3f632` the full workspace run passed 52,515 tests with 98
skipped across seven packages. The CLI passed 38,275 with 85 skipped.
Test isolation, bundle closure, CLI and budget replay smoke checks and
all 1,240 acceptance tool tests passed.

A further tall terminal check found that a complete paragraph could
still show the earlier-text notice. Four cases reproduced it before
`8b8cf35d5`. With that correction, 1,852 tests passed across 58 files,
including all 54 live reply cases. Those counts overlap the workspace
run. All 21 build, lint and type check tasks, formatting, test isolation,
bundle closure and the compiled CLI smoke check passed again. The
terminal checks above also passed again, including a paragraph of over
4,000 characters that fit on one screen without a clipping notice.

#### Review of project Search and live replies

```text
Review a12dea1b6..development in packages/db and apps/cli for MVP-12
against ADR-0259, ADR-0217, ADR-0224, ADR-0068, ADR-0114 and ADR-0145.
Trace the original journal, the independent project marker and the
account-free choice across confirmation, dispatch, restoration and
withdrawal. Check that no old permission or search phrase is reused.
In both chat hosts compare the painted and copied rows through paging,
resize, table completion and tool boundaries. Check inline output and
the separation between a paused view and stored history.
```

### Search outcomes and account recovery on 2026-12-21

The reported transcript showed one completed account-free search,
a response the host could not use and a local refusal. The final
`tool_denied` came from a later attempt to search in the same turn.
The report did not establish the reason for the unusable response.
A separate Settings report showed a changed permission store. The
supported development build includes the account option. The physical
identity check on the existing file still failed. File modes and
ownership passed. The cause of the identity change remains unknown.

#### Tool activity

`70f83f352`, `862cf6368` and `aa66d1167` distinguish routine activity
from conversation text and retain full contrast for warnings. An
account-free success ends at `completed`. [Details](../../../reference/cli/chat-session.md#interactive-web-access)
explains what returned and distinguishes it from a page read.
The first review found blank targets, imprecise paid status labels
and an unnecessary change to recorded receipts. The second found
that eviction also removed the fact that a response was shortened.
The display now retains that fact without retaining the excerpt.

In a pseudo-terminal, injected live events exercised the terminal,
pastel dark, pastel light and plain palettes in each renderer. Eight
80-column checks covered normal calls and a refusal. Eight narrower
component checks covered a success, a service error and a skipped call.
The compiled Home requires at least 80 columns and 24 rows.

#### A failed search in a batch

[ADR-0260](../../../decisions/0260-finish-chat-after-a-failed-search.md)
keeps Search closed after a failure while allowing a model answer.
The [offline chat journey](../../../../apps/cli/src/chat/web-journey.test.tsx)
reproduced the missing answer in Ask and Auto. With `8dd0af6ba` the
provider got the first excerpt, the failure and an empty argument
object for the skipped call. Only two queries went out to the
fixture. The third triggered no prompt or charge. A paid search
failure on the last allowed call retained its own reason.

Both review rounds and a separate defensive review covered the
dispatch and handoff boundaries. `6af762ee8` checks the query before
classifying a skip and aligns the Details list with the transcript.
`4c576846b` retains the unknown-outcome warning and separates mixed
skips and command denials. The command pause still requires a new
instruction. Cancellation, changed recipients and an uncertain send
retain their existing handling.

#### A separate personal key

[ADR-0261](../../../decisions/0261-review-a-new-search-account-after-a-store-change.md)
extends the separate journal to a fresh account and its test receipts.
`a9dd09d9b` keeps the existing project marker and isolates the new
account. Two reviews and a separate defensive review covered restoration,
operator claims, masked entry and withdrawals. `75f9276a5` rechecks
custody before each native mutation. A damaged project marker still
allows independently verified local removal. `ab506839f` keeps a pending
charge warning visible in that state.

In an isolated home, the compiled CLI reproduced the changed identity.
At 80×24 in full screen and 100×30 with `--no-alt-screen`, Settings
reached the masked field after the review and Ctrl+Y. Esc returned
to the account screen. The original file was byte-identical after
cancellation. [Popup checks](../../../../apps/cli/src/popups/search-session.test.ts),
[account checks](../../../../apps/cli/src/web/keyed-account.test.ts) and
[transport checks](../../../../apps/cli/src/web/keyed-transport.test.ts)
used synthetic keys, in-memory keychain services and offline connections.
No real Exa request or charge was tested. The original operator account,
permissions and keychain were left unchanged.

#### Verification

All 21 build, lint and type check tasks passed. Formatting, the CLI
and budget replay smoke checks, tool lint and type checks, isolation,
bundle closure, schema synchronization, catalog contract, dependency
and import checks and 21 reviewer evaluation tests passed.
The mixed denial test added one case to the permanent collection.
`a3cbdbf22` updated the expected count to 662 without changing the
71 native children. All 1,240 acceptance-tool tests passed on rerun.
The updated English and Turkish manuals, site generator, seven
installer tests and browser smoke check passed.

An intermediate workspace run overlapped the new restoration and
damaged-marker tests and their fixes. The rerun on stable package
sources passed all 14 tasks with 52,567 tests passing and 98 skipped
across seven packages. The CLI accounted for 38,326 passes and 85
skips. The 221 checks in the four Search journey, popup, account and
transport files are included in those totals.

#### Review of search outcomes and account recovery

```text
Review 9fe9ee241..development for MVP-12 against ADR-0215, ADR-0218,
ADR-0225, ADR-0247, ADR-0260 and ADR-0261. Trace a successful query,
a service error and an unsent search in one batch. Compare the
transcript, Details, model handoff and history through source eviction
and recipient changes. Verify that failures never select a different
route. Exercise the separate account across review, test, activation,
interruption, restoration and removal. Check both chat hosts and Home.
```

### Paid search activity in chat on 2026-12-21

A paid search took the same foreground as a reply because the service
preview and every paid outcome selected the warning style. `43e8a4065`
applies the [routine tool style](../../../reference/cli/chat-session.md#the-speaker-marker)
to progress and successful responses. The wording, approval flow and
charge information are unchanged.

Two independent review rounds covered `39b0432cc..43e8a4065`. The
registry reports throttling as a failed call. Live paid results stay
outside routine groups. Restoring a chat still recovers structural
outcomes only. The test without a preview covers the current session.
Neither round found a defect requiring a code change.

Before the fix, three colour profiles and the wrapped progress case
reproduced the problem. After it, 24 pseudo-terminal checks passed
across both renderers and four colour settings. These used simulated
search events without spending credits. Workspace lint, type checks,
build, the compiled CLI smoke check and 52,568 tests passed. The test
run reported 98 skips and reused cached results for six packages.

#### Review of paid search activity

```text
Review 39b0432cc..development in apps/cli for MVP-12 against ADR-0145
and ADR-0220. Compare paid progress, results, no matches and rate limits
in both chat renderers. Check the credit reminder through a line wrap
and verify that status words survive with colour disabled.
```

### Chat reports and transcript reading on 2026-12-21

A design review preceded [ADR-0262](../../../decisions/0262-browse-the-current-chat-without-an-external-editor.md)
and the implementation in `20dade760`. The [transcript reader](../../../reference/cli/chat-session.md#selection-copy-and-the-documents)
lets a person search the current view in either chat. The configured editor
still receives a temporary copy. The cost report groups usage, models,
context and limits. The [context report](../../../reference/cli/instruction-files.md#12-context-the-status-segment-the-doctor-init)
gives each section a detail view. Ordinary notes share the same muted
style and width check. The instruction sheet and Doctor explain their
decisions. Approval rules, provider requests and confinement grants are
unchanged.

Two independent review rounds covered the reader, reports, keyboard
navigation and notice classification, including a separate security review.
The first corrections in `95f91b518` kept actionable notices visible,
protected text before indexing and after Unicode normalization, preserved
file changes in narrow lists and made room for receipt controls. In both
chat hosts Home and End could drop `--here` and select the configured
editor. Regression tests reproduced this before `3849924be`, which also
kept incomplete usage visible after manual compaction and aligned the
`/clear` feedback. The workspace suite caught a missing recording for
the long-note return hint. `ddaec158c` covers the actual Details rows
at 80 and 100 columns.

Local pseudo-terminal checks used the interactive renderer with synthetic
data at 80×24 and 115×35. They covered click to expand and collapse,
context details, filtering and returning to chat. At 80×24 the cost report
also showed copy, receipts and release together. The main views remained
readable with colour off. A local test executable verified the wait flag,
private temporary file, cleanup, unsuccessful exit and missing editor
paths. These checks used no live provider or personal conversation and
did not launch a graphical editor.

Workspace lint, type checks, build, test isolation, the compiled CLI smoke
check and the documentation site checks passed.
The final workspace run passed 52,599 tests and skipped 98 across seven
packages. The CLI ran from source. Six unchanged packages reused cached
results.

#### Review of chat reports and transcript reading

```text
Review 57190d2fe..development in apps/cli and the CLI references for
MVP-12 against ADR-0145, ADR-0148, ADR-0255 and ADR-0262. Check both chat
hosts with and without a configured editor. Test /edit --here after Home
and End, filtering, copy and return. Check text masking and entry limits.
Compare cost totals and controls, changed context sources, approval and
recovery notices, and Doctor guidance at the minimum terminal size.
```

### Guided Node setup

On 2026-12-21, `93758758e` implemented [ADR-0263](../../../decisions/0263-guide-node-setup-for-confined-tests.md)
and [ADR-0264](../../../decisions/0264-qualify-node-22-24-for-guided-current-project-setup.md)
on `development`. The [Settings reference](../../../reference/cli/settings.md#node-for-confined-tests)
owns the controls. The [release record](node-test-setup.md#release-record)
now reflects the [revised distribution scope](#node-setup-across-compatible-macs). The official
22.24.0 archive was checked separately from the local 22.23.1 option.
The CLI never changes the machine’s Node installation.

A single implementation step covered the shared Doctor and Settings view,
project choice, admission and optional private copy. The separate D64
review led to identity checks before cleanup, renewed checks before
publication and clearer project access disclosure. Three independent
reviewers examined each of two rounds.

- `b72cd37b2` refreshed access after another terminal changed the project,
  separated new chats from chats that had observed a grant, kept the
  session preferences across a rebuild, preserved completed local checks
  across batches and kept a completed path editable. It also rechecked
  eligibility before connection, distinguished a saved reference from
  a storage fault and waited for cancellation cleanup.
- `8cfe20ed3` refreshed Permissions and Mode, retained an unverified
  outcome across same-chat rebuilds, discarded outdated probe results and
  applied both current preferences for a new chat. It separated read-only
  cancellation from publication, serialized late checks and kept a
  withdrawn installation removable without executing it. Starting the
  CLI on its own private copy still requires a selection for each project.

#### Local verification

- On the reported Mac, a real pseudo-terminal ran the compiled CLI with a
  temporary home, separate Git projects, keyboard controls and colour off.
  At 80×24 Doctor explained the failed signature check. The first setup
  frame took 10 ms in the last run. A real HTTPS download finished without
  a project selection. Back, reopen and resize to 108×33 reused the
  retained copy. A separate confirmation saved it. Home reported the
  result for new chats. A second project opened Settings directly, reused
  the copy and returned to the same row. Its stored access remained off.
  A damaged file in a third fixture produced an inconclusive check.
  Retrying with `r` preserved the record and offered no download.
- Automated popup and provider cases cover both chat hosts, inline and
  overlay rendering, narrow and paged paths, resize, focus, cancellation,
  status refresh and the approval guards. Controlled tests cover the
  wrong-version marker, unknown helper failures, interrupted reads,
  malformed downloads, expiry and a changed project. No live model was
  required. There was no change to the shell or JSON vocabulary.
- The [native project tests](../../../../apps/cli/src/engine/tool-host/confinement/macos-current-project.evidence.test.ts),
  [private installation test](../../../../apps/cli/src/engine/tool-host/confinement/node-setup.evidence.test.ts)
  and [provider cases](../../../../apps/cli/src/engine/tool-host/confinement/provider-node-setup.test.ts)
  passed four times on Apple silicon, Darwin 27.0.0, build 26A434
  (15 tests each time). These repeats used the exact downloaded archive
  as a local stream. The tests exercised real isolated Node execution,
  publication, withdrawal, a concurrent user, another project’s reference,
  reset, a simulated release withdrawal and removal. Four launches per
  run used a clean copy of the Git-visible Relavium content. Readiness
  took 1.10–1.19 seconds. Snapshot preparation took 4.09–10.52 seconds on the
  first launch and 1.38–1.87 seconds on subsequent launches. Other
  workspace checks ran concurrently. These are local observations for
  the existing opt-in profile.
- One attempt on the original checkout stopped during the native input
  check. Two HTML files had extra macOS metadata (`com.apple.macl` and
  `com.apple.lastuseddate#PS`). A clean copy of the Git-visible files
  passed. No file attributes were cleared and the native input rules
  remain in force. Setup reports runtime readiness separately from the
  checks at test launch.

The native library built with the pinned toolchain. Rust format and
offline checks passed. The tests added in `7ca53e830` covered expired
and invalid inputs and the private directory transition. The native
suite passed 88 cases with five ignored. An additional Clippy run with all
targets and warnings as errors failed, including unused native exports
in the test target. Ordinary Clippy completed. A library comparison
against `df59be255` reported the same 13 warnings in both trees.
With the two tests, the aggregate all-target count fell from 325 to
299. The difference came from fewer unused items in the test build.
No lint rule or threshold changed.

The workspace run passed 52,685 tests and skipped 101. The CLI ran
38,444 tests from source and skipped 88. Six unchanged packages reused
cached results. The two native test cases above were added separately
after the workspace run. The workspace build, lint, strict type checks,
test isolation, compiled CLI smoke, bootstrap and generated documentation
checks passed. The documentation site smoke covered desktop and mobile
navigation. The installer suite passed seven cases.

#### Review of guided Node setup

```text
Review df59be255..development in apps/cli, its native metadata adapter
and the CLI references against ADR-0148, ADR-0185, ADR-0263 and ADR-0264.
Check Doctor and Settings on Home and in both chat hosts. Retry a slow
scan, edit a completed path, cancel a download, and select a retained
copy in a second project. Confirm separate approval for each change.
Compare an open chat and a new one after withdrawal. Verify that a stale
review or failed identity check blocks changes. Check that a withdrawn
release cannot run and that removal needs valid ownership, no project
references and no active use. Check the release dates and offline
behavior. Keep machine-readable output stable.
```

### Node setup across compatible Macs

On 2026-12-21 the maintainer requested that setup survive calendar and OS
updates and work across processors wherever isolation is available.
[ADR-0265](../../../decisions/0265-check-node-setup-by-host-capability.md)
superseded ADR-0264 in `d0b4da64a`. The [release record](node-test-setup.md#release-record)
owns verification and withdrawal. The [user guide](../../../reference/cli/settings.md#node-for-confined-tests)
covers the two approvals and offline reuse.

One step in `5b9041ec3` changed both discovery and the optional download
for the current project. Local checks replace the exact Apple build and
the download deadline for the reviewed release. The separate D64 review
covered the executable, native backend, network and withdrawal boundaries.
Two rounds of three independent reviewers followed.

- In the first round, `38c9f5a92` checked isolated Git before offering a
  download, distinguished a private copy for another architecture and
  clarified the controls on unsupported hosts. An existing preference
  can still be turned off there. Managed checkout qualification is separate.
- In the second round, `ab45c8d93` aligned the required Darwin test list
  with three missing cases and enabled the isolated Git cases in the
  optional Mac workflow. `665568676` included Git in the scan budget,
  added a continuation and specific recovery guidance, checked Git again
  before transfer and publication, and preserved an uncertain launch stop
  across replacements within the same chat.

#### Verification and limits

- Both official Mac archives passed the [release checks](node-test-setup.md#release-record)
  and the [archive extraction tests](../../../../apps/cli/src/engine/tool-host/confinement/node-distribution.evidence.test.ts).
  The [selection tests](../../../../apps/cli/src/engine/tool-host/confinement/node-distribution.test.ts)
  cover different builds, 2027-01-20, a later clock in 2035, withdrawal and
  unsupported targets. The x64 adapter and its Rust test executable
  cross-compiled. This arm64 host rejected the x64 Node before launch.
  It could not run Intel code. The optional [Mac workflow](../../../../.github/workflows/confinement-evidence.yml)
  was not dispatched. Intel execution, translation and other macOS versions
  remain unmeasured here.
- The compiled CLI ran in a temporary home and Git project without colour
  at 80×24. After the real HTTPS download, backing out and reopening at
  92×26 reused the copy. Saving that choice left project access off.
  Starting on the compatible Node showed the verified current installation
  without offering a download. With Git absent, the screen gave installation
  guidance, a retry and an offline choice, including after resizing.
- On Apple silicon the final 19 opt-in checks used the signed archive
  as a local stream and exercised isolated tests, checked publication,
  access withdrawal, reset and removal. Four launches used a clean copy
  of the Git-visible tree due to the [existing metadata refusal](#local-verification).
  No metadata was cleared on the original checkout. A separate HTTPS run
  also completed installation, isolated execution and removal.
- An offline Linux arm64 container reported the unavailable publication
  step and offered no download. Windows coverage used controlled cases.
  No Linux or Windows isolated execution is claimed.

The Darwin profile check passed against the real native library with
89 Rust tests passing and five ignored. The native tooling suite passed
72 cases. Workspace build, lint, strict type checks, code formatting for
the changed sources, workflow syntax, test isolation, dependency and
bundle checks passed. The compiled CLI smoke and bootstrap passed.
One bootstrap run returned 9 instead of 2 for an invalid workflow import.
The same build returned 2 on ten separate imports. Both the diagnostic
suite and the complete bootstrap rerun passed without changes. The cause
of that one exit remains unconfirmed. The generated manual, seven
installer cases and website smoke across six languages passed.

An intermediate workspace run overlapped edits to the provider and
popup. Five new assertions failed against the earlier behavior. A fresh
run on the completed implementation passed all 14 Turbo tasks with no
cache hits. Across seven workspaces 52,719 tests passed and 105 were
skipped. The CLI accounted for 38,478 passes and 92 skips. The separate
focused run with both archive fixtures passed 257 tests. These counts
overlap and must not be added together.

#### Review of capability-based Node setup

```text
Review f97455862..development against ADR-0265 and the release record.
Compare the Mac archive and executable digests with the signed manifest
and extracted files. Check a matching and mismatched architecture, clock
changes and withdrawal. Exercise a Git failure before and after approval,
a slow scan, offline reuse, two projects, changed settings, cancellation
and cleanup. Confirm isolation still requires separate project access
and a valid snapshot. Verify the Linux and Windows guidance. Distinguish
native dispatch evidence from cross-compilation and controlled tests.
```

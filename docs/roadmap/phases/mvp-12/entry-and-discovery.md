# MVP-12 unit 5 — First use, Home and command discovery

> [Development results](results.md#entry-decisions-and-shell) · Plan for the [CLI experience phase](../mvp-12.md). Examples are design targets. The [Home reference](../../../reference/cli/home.md) and [surface language](../../../reference/cli/surface-language.md) describe the running product.

A person opening Relavium for the first time should see something run locally without supplying a key. A returning person should be able to tell which folder is in view, what needs attention and how to get back to a [chat or run](../../../glossary.md). Keep Home two pages deep. Reserve visual prominence for the next action and the result of the last one.

Work in `apps/cli/src` unless a step says otherwise. Use unit 1's display widths, input, notice and legend controls and unit 2's unsent-work rules. Confirm the current [provider handover](../mvp-9/implementation-log.md) and settings section IDs before touching those integrations. Keep project setup on Home, the placement rules of [ADR-0145](../../../decisions/0145-the-cli-has-one-surface-language.md) and the Runs entry in [D83](../../current.md#wave-gating-decisions). Land any required decision notes before altering [first-run behaviour](../../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md), confirmations or first-message routing. Apply the full D64 review tier to each affected increment.

## 5.1 A first useful minute

S02, S08, S09 and S10 P0-5, P0-6, P1-1, P1-2, P1-12, P2-4. U02 IA-11, U05 T-03, T-04, T-14, T-18, U06 A-04, A-08, U09 J-02, J-09, J-12, J-13.

Use the existing automatic first-run popup above an idle Home. Offer a sample before any field requests credentials, including the path that would otherwise open directly on a key or source review. Keep the account setup, local connection and reviewed source options reachable. Do not introduce a second auto-opening surface. Preserve the opening guard, one input owner, and the refusal to open over a draft, palette, pending question, permissions entry or active work.

```text
  First run                                             from Home

  > Try a sample workflow        No account or key needed
    Connect a provider           Start a chat with a model
    Connect a local server       Use a model on this device

  Runs on this device. No files or run history saved.
  Up/Down select   Enter review   Esc skip setup
```

1. Add the sample as a branch of `home/provider-setup.ts` and the Home flow in `home/drive-home.tsx`. Expose the same branch from Home's explicit `/providers` when setup was skipped, and the empty workflows view. It must not appear among real connections. The stand-alone chat setup card remains a chat entry point. Tell a keyless person there how to reach the sample on Home.
2. Select **Try a sample workflow** to review a built-in greeting with two example inputs, text `who` set to `Ada` and number `times` set to `3`. Explain the three steps in one line, “Read inputs → make a greeting and double the count → show the result”. Offer a deliberate **Run sample** confirmation using the normal launch guard. Choosing, paging or holding Enter cannot start it. Leaving returns to the invoking row with the draft intact.
3. Ship the fixed [keyless workflow](../../../../site/hello.relavium.yaml) as application data. Check it against the [getting-started example](../../../../README.md#get-started) using the [website smoke test](../../../../tools/website/smoke.mjs). Validate it using the existing parser and run it on the real engine with the in-memory store. Use the engine composition in `chat/inline-workflow.ts` as a precedent, without creating a chat, requiring a provider or resolving a project file by name. Limit the definition to the built-in input, transform and output. No agent, tool, network, secret, project import, saved definition or run record. The input is data, never inserted into executable source. Give the invocation an owner, normal cancellation, a finite run limit and joined cleanup. A missing or invalid fixture leaves a readable failure with a way back. Never substitute a canned result.
4. Show the actual greeting “Hello, Ada!” and count `6`, the completed steps and **Local sample · no model used · not saved**. Keep it on screen. Offer **Change inputs**, **Connect a provider** and **Back to Home**. Change each input independently and check both outputs. Keep the sample distinct from opening or publishing a real workflow. Choosing the sample neither remembers a skip nor writes provider choices. Test with an unrelated project workflow of the same name.

### What Home knows

`home/drive-home.tsx` currently condenses the key samples to usable booleans. Project the finite availability states from `engine/providers.ts` to `render/tui/home-view.tsx`, `popups/doctor-session.ts` and `popups/doctor-popup.ts`. Never forward key values. Sample at entry and after setup or explicit refresh, never on every paint. Keep the usable default, connection availability and model eligibility as distinct facts.

| Evidence and focus | Primary line when the prompt owns Enter | Next view |
|---|---|---|
| No usable connection and no eligible key present | No provider connected · Enter connect | Setup with local and hosted choices |
| Environment source present, unapproved | Key found · Enter review source | Show the source name, destination and scope. Default to **Not now** |
| Ineligible endpoint, inaccessible keychain, interrupted key change | State the specific cause and offer **Review connection** | Connect or repair using the matching provider's existing flow |
| Connection available, no eligible default | Connected · Enter choose chat model | Open the same review as `/models` |
| Ready, including a qualified local connection | Display provider, model, mode and folder as space allows | The typed message starts a chat |
| Connection check unavailable or timed out | Connection status unavailable · /doctor | Recheck, with no claim that a key is absent |

A focused row, a running run or an overlay may own Enter. In that case name the available slash route instead. Explain exactly whether a key step will check once or only save, where it goes, what was stored and whether the default was saved. Reuse `onboarding/setup-notes.ts` and `onboarding/wizard.ts`. Preserve the keychain-only path and interrupt-after-save disclosure. When a review is declined show **Key not enabled · review in /providers**. Never promote an environment key by pressing Enter repeatedly. Keep an ordinary draft through setup. Preserve the key-shaped draft refusal without echo or recall.

**Skip.** Replace “skip for now” with **Esc skip setup** and describe the actual consequence before the key. Retain the current no-overwrite rule in `rememberSkip`. An absent global config permits saving the existing skip preference. An existing config is left unchanged. Say **Setup skipped · reopen in /providers** only on confirmed persistence. Distinguish **Skipped this time · setup may reopen** for a non-persistent skip, interrupted setup or unconfirmed write. For a stand-alone chat name the actual route back. A temporary refusal of a particular source remains **Not now**.

**Unavailable history.** `createHomeController` calls `homeStore.read()` on construction. Handle a classified recoverable snapshot failure with **History unavailable · retrying**, disable actions needing that snapshot, retain known unreadable-run rows and reuse the idle refresh backoff. Do not report an empty project or create a replacement database. Keep setup or the sample available only with a healthy host. Recoverable setup failures should reach a persistent failed step with a retry or close action, retaining known partial writes. Distinguish these from database-open, ownership, cleanup and unexpected fatal faults in `failSetup`. The latter still follow [ADR-0110](../../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md). Test both categories separately. A catch-all return to an apparently healthy Home is unsafe.

## 5.2 The landing and returning to work

U02 IA-02, IA-03, IA-07, IA-10, IA-12, U03 V-04, V-09, V-10, V-14, U04 U-08, U-10, U-13, U05 T-06, T-09, T-20, T-29, U09 J-05 to J-07. S02, S08, S09 and S10 P2-5.

- Keep the wordmark and a single short product line on the empty landing. Remove the false “step 1 of 3” impression there. Reserve numbered progress for real setup steps. On a populated landing let real counts and the most urgent item replace decoration. Align any retained rail labels and values from the same column starts. Test at 80, 82, 87, 99, 100, 120 and 200 columns. The prompt, rule, status, notice and hint share the grid edge. `render/tui/home-layout.ts`, `home-pages.ts`, `home-landing.tsx` and `home-notice.ts` must agree before the view paints.
- The status row owns the primary action. For an empty example at 80×24 the hint can read `[/] commands · Tab fill example · [Ctrl+D] exit`. Tab must insert editable text without sending it. Suppress that hint when the example is absent. Give urgent work and an armed exit priority. Do not advertise Ctrl+D with text. Keep the first chat composer bottom-docked for reading space. Move there once with the chat transition, preserving text, selection and horizontal alignment. Do not introduce a temporary composer that jumps again as the response starts.
- Tell the user which action owns Escape. A picker closes first. On a bare landing with pending attachments, Escape opens a guarded discard review. Cancel preserves the draft and attachments. Only explicit discard removes the reviewed work. With neither present, it does not exit. Use the same discard review for unsent Home or hosted-chat work as [unit 2](transcript.md). Do not use a fixed interrupt count when a draft or paused queue changes the action. The startup hint says **Ctrl+C exits Relavium**. Keep the running-workflow exit guard.
- On the work page emphasize **Attention required** and **Continue** in monochrome too. A paused model admission is a distinct disposition. Show **Model request paused · Enter review permanent closure** and explain the precise reason on the card if known. Do not imply Enter itself closes it. Keep “History stays” and the consequence for future model calls. Retain read-only unreadable rows. A stale selection never opens a different run.
- Label the non-interactive agents section **Recent agents · /agents** without a selection marker. Down reaches actionable rows and the docked prompt, never this section. In the prompt a multiline move still wins before a page change. `/resume` and a session row lead through the same admission and saved-chat selection rules. Retain both for different starting points.
- Say **This folder** next to the work summary. Give an empty folder a small secondary route, **Other folders · /resume then Tab · Runs via /workflows [h]**. The Runs screen's **[a] all** remains explicit. Do not read or leak other project names, counts, conversations or prompts on the default landing. No change of directory, authority or workflow root follows a preview.
- Below 80×24 use unit 1's **Enlarge to 80x24** instruction with the action for leaving. Add the current size and `relavium --help` where space permits. Preserve the draft and the unspent setup offer. Offer once after a safe resize. Do not let a hidden key field or confirmation accept input.

## 5.3 Help that answers a task

U02 IA-01 to IA-04, IA-06 to IA-09, IA-13, IA-14. U04 U-13, U05 T-02, T-07 to T-09, T-13, T-15 to T-18, T-22, T-23, T-27, T-30. U09 J-03, J-04. S05, S06, S07, S09 and S10 P1-7, P1-8, P1-11.

Use one scrollable Help document with **Keys**, grouped **Commands** and a small **Elsewhere** section. Start with the current host's highest-value tasks. Keep established command groups and order, give them task-oriented headings and expose page position and navigation on overflow. At 80×24 the first page must say how to move and return. Keep examples beside the command that accepts them.

```text
  Help                                                  from Home
  Keys
    Tab       Fill the example       @   Add a file
    Down      Continue work here     /   Find a command

  Work
    /resume         Continue a saved chat
    /workflows      Browse workflows · [h] Runs and history
    /create         Make an agent or workflow
    /author         Describe a workflow for a model to draft

  More below                    PgDn next page   Esc back to Home
```

The sketch omits intervening rows. Build the actual list from `commands/repl-commands.ts` placements, including availability, arguments and flags. Reuse this projection in `popups/home-help-popup.ts`, `popups/help-popup.ts`, `render/tui/help-sheet.ts`, the palette and the [plain command path](scripting.md). Include `/doctor --deep`, `/cost --release`, `/trim [n]`, `/settings [section]`, `/remember [--global]` with text, `/thinking` with Ctrl+T and the mode shortcut only where supported. Read valid section IDs from the live settings registry. Show the accessible renderer's purpose on Done, Help, Doctor, shell help and in the README. Make **Screen reader · restart with --no-alt-screen** discoverable before the first chat.

| Task | Design and correction |
|---|---|
| Find a run | Search “runs” or “history” to find Home's `/workflows`. Name **[h] Runs** even in the empty state. Route an exact typed `/runs` to a helpful pointer, never an effect or a new registered command. Preserve a valid skill invocation with that name. |
| Make something in an empty project | Replace “see /init” in `home/run-launch.ts`, both workflow views and `popups/home-agents-popup.ts` with **/create** for an agent or workflow, **/author** for a draft or **Try sample** for the first result. Reserve `/init` for optional folder setup. When the catalog is known empty, lead with `/create` ahead of an unavailable run. Preserve the keyless `/providers` lead, a valid resume and the route to the sample. Unknown catalog state does not mean empty. |
| Connect or repair a provider | No “login” without a login flow. Home opens `/providers`. Hosted chat says **/exit to Home → /providers → /resume**. Stand-alone chat says **End with /exit. Start Relavium without arguments, open /providers, then /resume** when the chat can be resumed. For a non-resumable chat avoid promising recovery. Distinguish key repair, model selection, provider credit and local budget limits. |
| Scope a command | Chat `/workflows` is a report. Name Home for running or exporting a definition. Distinguish `/agent` from Home's `/agents`, Home's skill browsing from chat use, and **Activity** from the work page. Explain `/context` as loaded instructions and sources. Reserve “window used” for model capacity. List **This install** and **Maintenance** as Home-only guidance in chat, outside selectable settings. Test exact Home-only words, including `/import`, against the actual host pointer. |
| Attach or run | Bare Home `submit` builds a chat and forwards its first line. Only `applySubmitAction` and `chat-ink.tsx` in a live chat parse a command with a wired runner. Prevent accidental disclosure of a command-like first line by keeping the draft and saying **! commands work inside a chat. Edit this line to send a message.** Do not run it or send it automatically. Explain how the live chat uses command output on the next message. Plain drivers retain literal input. For `@`, show **1 file attached · Esc review discard** only after a successful read. Match count and removal to real markers, clearing stale attachments on edits, failed reads and abandonment. |
| End, switch or change a chat | `/cancel` ends the chat and stops its turn. Explain Escape for stopping only the current turn in an interactive chat. `/exit` names its destination. `/resume` names the chat it leaves. `/clear` starts a fresh chat and keeps the previous one if saved. Preserve OD-20's omission of IDs and shell commands in the interactive notice. |
| Rename a conversation | Open [Rename chat](chat-titles.md#user-journey) with `/rename` or **Ctrl+X then r** in an idle chat. Use **Ctrl+X Actions** or the **Ctrl+R** shortcut on a ready Resume row. Preserve the composer, paused queue and literal filter. No send, resume or export follows. |
| Export a saved chat | Place **Review export** in the selected row’s **Ctrl+X Actions** menu on supported hosts. Keep `x` and all printable characters for filtering. Require fresh navigation and confirmation after the menu opens. Apply the [safe target check](chat-titles.md#workflow-identity) before the first preview. If safe ownership or disclosure cannot be proven, keep the action unavailable. Require the 10.7a identity guard before enabling new writes. Use `chat/export.ts` and the existing `popups/export-popup.ts` review. Recheck identity, sequence, original workspace, eligibility and destination before committing. On mismatch or an active writer, refuse and suggest reopening the saved chat. Show the actual target, overwrite status and scaffold limitations. Never start a model, auto-write or run. Return to the original row and scroll offset on dismissal. |

The successful-turn export hint already exists in `commands/chat.ts`. Keep that one hint, subject to `export_hint`, an eligible completed answer, no waiting message and no duplicate on resume. Prefer “Save a workflow scaffold with /export”. A scaffold needs review. Distinguish this from exporting a catalog definition and from the shell's saved-chat export.

**Palette and errors.** In `render/tui/palette-entries.ts`, `palette-reducer.ts` and `palette-view.tsx`, put the verb, consequence and necessary key before expendable details. Keep a distinct selection mark, exact disabled-name explanations, disabled rows skipped by arrows, group ordering, skill-name collision rules and `/exit` last. Name Home and End in Help. Mark destructive rows in words, including **Starts fresh** and **Reverts files**. A single Enter on `/clear` must open a review in interactive hosts. Use one guarded confirmation including pending losses, keep by default, and preserve the existing `/undo` review. No second prompt on top of an existing confirmation. No action from a description-only destructive match, a held Enter or an unseen focus change. Keep scripting command semantics.

Unknown words and flags get one short explanation plus the closest safe repair, e.g. “Unknown command. Type / for commands.” or “/doctor accepts --deep.” Do not echo arbitrary arguments. Test host reachability, including an agent with no permission port, and route errors to the relevant section only when its setting actually controls the limit.

## 5.4 · Find a saved conversation

Use [the chat history plan](chat-history.md) for arrow movement, title
filtering, scoped results, conflicts and a guarded return to work. Keep
Resume focused on browsing and continuation. A hint can point to Home
Settings for management. No deletion key in the picker.

## Completion evidence

- [ ] Extend `home/keyless-journey.test.ts`, `onboarding/wizard-journeys.test.ts` and Home frame tests for all rows above, including automatic and manual opening, source refusal, inaccessible keychain, missing and existing config, unchanged config comments, partial save, setup failure, unreadable history, restored polling, resize and a busy run. Verify no sample-triggered provider or project activity with recording ports.
- [ ] Extend registry, palette, help, first-message, export and return-focus tests in both hosts. Compare actual rendered actions and descriptors in both directions. Exercise English, long Unicode paths and monochrome. Include the automatic first-run popup in the surface matrix and capture real inline and alternate-screen runs. Track Windows evidence separately.
- [ ] With five first-time participants and disposable homes, time installation to sample output (target three minutes), first launch to sample output (one minute), a prepared connection to first reply (two minutes), finding a model change (30 seconds) and identifying urgent work in a returning folder (five seconds). Target at least four of five unassisted completions for each task and zero unintended sends, approvals or losses. Log time, wrong turns, prompts and failures separately without credentials or content. Treat unrun studies as open.
- [ ] Update [Home](../../../reference/cli/home.md), [chat](../../../reference/cli/chat-session.md), [settings](../../../reference/cli/settings.md), [accessibility](../../../reference/cli/accessibility.md) and the README alongside the implementation. Keep design sketches separate from actual frames.

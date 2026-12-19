# MVP-12 unit 7 — Settings, Web access and Permissions

> [Development results](results.md#entry-decisions-and-shell) · Plan · [Phase](../mvp-12.md) · [MCP lifecycle](mcp.md) · [Vocabulary](management.md)

A developer wants search, accepts a limited free service, then notices a surprising request. They need two different starting points. **Settings** answers “How do I make this work?” **Permissions** answers “What can happen here, why, and how do I stop it?” Either route must lead to the same effective facts. A new user should never have to guess what `w` means.

## 7.1 Navigation and return

Currently [Permissions](../../../../apps/cli/src/popups/permissions-session.ts) builds a shortcut line as well as a legend. It owns the Web and MCP child callbacks and reconstructs itself after some edits. [Web access](../../../../apps/cli/src/popups/web-access-session.ts) mixes task rows with a list of machine-wide names. The search flow can enter MCP and has its own return hooks. Simply adding another menu link would keep the wrong parent, duplicate setup and risk losing the selection when the model changes.

Use the existing centred popup host and one active input owner. The following names and routes are **targets**. Keep the [current reference](../../../reference/cli/settings.md) valid until the implementing change. Preserve existing section IDs, including `models`. Introduce `web` as a searchable navigational section, outside the preferences writer. No settings save can grant a tool.

```mermaid
flowchart TD
    S["Settings"] --> W["Web access · /settings web"]
    S --> M["MCP servers · /mcp"]
    S --> P["Permissions · /permissions"]
    W --> Q["Search the web · this project"]
    W --> R["Read pages · this project"]
    W --> H["Allowed domains · this device"]
    P --> G["Commands, tools and decisions"]
    P --> A["Web and MCP access here"]
    A --> D["Review withdrawal"]
    A -->|Manage Web| W
    A -->|Manage server| M
    Q -->|Exact guided connection| M
```

| Entry | Result and return |
|---|---|
| Home, hosted or standalone idle chat → `/settings` | Show Web access and MCP servers on the first page alongside Models, Permissions and Auto. Search “web”, “search”, “page”, “fetch”, “domain”, “internet”, “MCP”, “tools”, “permissions”. Filter locally. Each task is at most two selections from Settings. |
| `/settings web` or matching palette result | Open Web directly. Escape returns to the caller when invoked directly, to the exact Settings row when invoked there. Keep `/settings models` → Permissions working. |
| `/permissions` | Open the access overview. Select a category to inspect it. Keep `w` and `m` as shortcuts to that category and show a named Manage action there. Preserve `t` for an eligible chat refresh and `r` for recent decisions on the overview. Avoid a second set of editors. |
| `/mcp` or Web → Manage connection | Open the same server view with the exact registration in focus. Return to Search and its project, even after a conflict. An unavailable or ambiguous binding leads to repair, never the first match by name. |
| A live question, a busy chat or a missing port | Keep the foreground owner. Show the existing unavailable reason. No model switch, queued action, partial form or automatic reopen after a busy refusal. On Home show project and startup facts only. |

Implement a shared navigation helper in `apps/cli/src/popups` with typed, finite destinations. Hold only host, originating section, filter, opaque selection identity, scroll anchor and project generation in volatile state. Discard expired IDs. Unwind cycles to the already open destination. Explicit Back dismisses the active field, then its review, then its parent. On return reread local facts, announce one outcome, restore the anchor or its next neighbour, and leave draft, pending attachments, queue and transcript unchanged. Preserve a pending draft across a failed refresh. Wipe secrets on every transition. A completed operation with an invalidated parent reports its result to the current owner once. It cannot reopen an old chat.

Start in [section definitions](../../../../apps/cli/src/config/operator-settings.ts), [operator settings](../../../../apps/cli/src/popups/operator-settings-session.ts), `settings-port.ts`, `settings-session.ts`, `permissions-session.ts` and both hosts' port factories. Extend argument validation and Help from the same list. Update the settings inventory and docs tests together. Share a single capability read per projection. Never open sockets, discover, sample key values or persist during navigation.

**Motion preference.** In `/settings terminal` add **Reduce motion** as a typed, operator-only boolean with a visible default, preview and explicit save. Absent or reset preserves ordinary movement on supported full-screen displays. On suppresses the Home slide and animation ticks immediately at the next safe frame and after restart. Inline stays static in either case. Preserve real expiry, unlock and cancellation clocks. Confirm saving, cancelling and clearing while a draft is present. Save through the same [settings owner](management.md) and document schema and precedence alongside the [colour choice](palette.md).

## 7.2 Permissions as an answer

Design sketches show the 66-cell body of a 68-column popup at 80×24. Each first column has one stable start. Keep the category name and state ahead of the secondary count. In monochrome a word carries every status. Show the active scope in the header and the reason or consequence under the selection. Use the unit 1 legend once, exit last.

```text
  Permissions                                     Chat · Ask
  This chat
    Commands and tools                    2 allowed
    Recent decisions                      4 recorded
  This project
  > Web                                   Search on · 2 sites
    MCP servers                           2 tools attached
    Repository commands                   View only
  This device
    Auto and command isolation            Review
    Local program approvals               1 remembered

  See which services can receive a request.
  Up/Down select · Enter inspect · Esc close
```

The numbers are fixture facts. “Search on” means a valid selection exists. A selected route that cannot act reads **Needs review**, **Refresh tools** or **Unavailable**. Use separate badges only in details. Show `Allowed in Auto` only for evidence of actual authority. Never show an unreadable category as zero.

- **Chat.** Group exact commands, verify-kind approvals and other tools separately with consistent counts including zero. Show scope, when it expires, current mode, confinement, reviewer state, pauses and overlap with any narrower approval. Use the current [Auto and legacy rules](../../../reference/cli/command-permissions.md#legacy-grant-cleanup). A repository entry is read-only. Historic shell grants are housekeeping. Removing a session exception cannot make Auto promise a prompt. Use “This chat loses this approval. Other permissions and Auto rules still apply.” Give specific consequences for a paused kind or an overlapping exact command.
- **Decisions.** Newest first, with time, action, outcome, reason and scope from available facts. A historical event has no revoke key. Select a matching *current* grant independently. If it ended, say so. No reconstructed command from a digest. Present “No decisions recorded” separately from read failure.
- **Project.** Show the current Search recipient, reviewed models, page origins including port, MCP identities, effective source, tool subset, separate unattended state, connection readiness and live versus pending effect. Web has **Turn off Search** and **Stop here** per origin. MCP has **Stop Auto** and **Detach** per scope. On Home omit the chat rows. If a host lacks a project binding, display the reason and keep the read-only machine view. Represent project withdrawal overriding broader eligibility. Do not label a machine-wide grant as project-only.
- **This device.** Route Auto to the same safeguards view as Settings. Show the isolation result per relevant workload, including unavailable or unverified. Offer [Local program approvals](mcp.md#withdraw-remembered-local-program-consent) for remembered MCP starts. Surface approved instructions and skills via their existing management owners in [unit 6](reviews-and-questions.md). Access here does not imply a working model, a valid credential or eligibility on a future turn.
- **Action.** `Enter` always inspects the category or item first. Preserve `d` or Delete for a withdrawable command. Review the whole pinned target and residual permissions, then use its existing guarded Enter. A held, pasted, premature or stale answer changes nothing. If disarmed, say “Nothing changed. Press d again, then wait for Enter.” Do not keep a stale armed row to reduce keystrokes. Web and MCP retain their own guarded confirmation and revision checks. Cancel returns to the same item. After success re-read, remove the exact row and announce the result once. If reread fails, separate the known change from unknown residual state. An already sent request may still finish.
- **Fit.** Remove the duplicated `keyHint` lead in `land` only once all destinations are rows. Use the legend priority rules for the current row, including its withdrawal key and exit. Overflow moves to named actions or Help, never a cut chord. With no permission retain meaningful next steps, including local retry and diagnostics if available. A failed local read cannot hide independently readable withdrawal controls.

Use [the command projection](../../../../apps/cli/src/permissions/chat-permissions.ts) and [popup builders](../../../../apps/cli/src/popups/permissions-popup.ts) for their own facts. Join with the existing Web and MCP projections, with separate loading and failure states per source. Keep a snapshot identity through review. Never derive authority from this view.

## 7.3 Web access by task

```text
  Web access                                   Project · Atlas

  > Search the web                      Off
    Read pages                          2 sites selected
    Authored HTTP domains on this device      3 · 1 pending restart

  Search sends a phrase. Page reading sends a URL.
  Choose a service and review the data it receives.

  Up/Down select · Enter open · Esc back
```

Keep the machine allowance one level below the two tasks. A fresh install with no qualified service says **Unavailable** and explains why. Under [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md), show **Available on request** for eligible built-in anonymous search and public HTTPS reads without a prior decision. Respect each explicit **Off**, prior restriction and empty restricted list. Missing proof never restores the default. Keep authored HTTP separate. Provide **How permissions work** with the active mode and the exact three scopes. A page hit does not authorize a read, a saved hostname does not select a page, and search via MCP cannot grant general MCP tools.

### Search

1. Start with current service, scope, eligible mode and a plain-language summary. Choose **Without an account · Exa MCP** or **With my search key · Exa API** only where qualified. Keep account type visible when a key exists. No implicit key lookup or change on exhaustion. The [backup assessment](../../../analysis/account-free-search-2026-12-14.md) determines what can be offered.
2. For guided Search show the exact destination, query and identical objective, result type, participating models, retention caveat, rate limit uncertainty, any needed connection checks and Auto effect. Use `web/guided-setup.ts`. Preserve the reviewed test, exact attachment, project selection and separate unattended decision. **Skip Auto** leaves the reviewed interactive choice intact. Return from mismatched registration repair to this step, recomputing the preview.
3. For keyed Search separate masked storage, explicit account test with potential charge, result inspection and project selection. Use `keyed-account`, `keyed-test` and `keyed-setup`. A missing, pending, superseded or withdrawn key, locked backend or unresolved paid attempt needs its own repair. Show **May have been charged · inspect account test** for uncertainty. Never retry it as a side effect of navigation. State that provider charges can exceed the model budget.
4. Show **Saved for Atlas**, then a separate effective state. Offer **Refresh tools** only if supported and idle. Carry forward provider, model, effort and mode. Describe any scope changes or lost approvals before rebuilding. A failed refresh leaves the saved fact visible and the unverified capability unavailable. Explain whether Plan can review this host-owned read. **Turn off Search** is always reachable for a saved choice, including a broken one. Do not imply that switching off deletes the key, registration or a separately saved Auto decision.
5. During a lookup, name the actual recipient and show a single changing progress row. Keep hits, suggestions and opened pages distinct. Preserve access to the live source view while owned. On expiry say **Source details expired**. A limit offers **Continue locally**, a separate **Read a known URL**, or a later manual setup change. No side effect follows a suggestion.

### Read pages and allowed domains

```text
  Read pages                                      Atlas
  > docs.example.org:443                On here
    docs.example.org:8443               Off here
    api.example.org:443                 Needs review

  This project may read https://docs.example.org on port 443.
  Stopping here leaves other projects unchanged.

  Enter inspect · [d] stop here · Esc back
```

Offer **Enter a hostname**, **Paste an HTTPS link**, and **From recent results** only with eligible live evidence. Treat URL parsing as local. Before saving show what is discarded, the normalized exact host and the affected port. Never display credentials or store a path or query in domain settings. For authored HTTP explain the device hostname ceiling across HTTPS ports before a device-level save. A project can separately restrict public research to specific origins. Do not combine the two grants. Use the existing port control and reject impossible or ambiguous input with an inline reason. Never imply adding a wildcard or a redirect target.

| Observed state | Next step and effect |
|---|---|
| Authored HTTP missing a required device allowance | Review exact domain on this device. Explain the broader scope. No connection. |
| Authored HTTP domain saved but not loaded | **Restart required**. Explain what survives, how to protect an unsent draft and resume a saved chat. Tool refresh cannot load a new startup domain. |
| Restricted page list | Review project origin, data sent, recipients and Auto before selecting. Distinguish default 443 and other ports. |
| Selected, recipient drift or service disabled | Keep Stop here available. Re-review before further use. A new model plan cannot inherit data. |
| Remove one origin / remove device allowance | Name the different scopes and affected sites. Re-read at confirmation. Preserve withdrawal through process races. Another origin should survive a single-origin removal. Removing a device allowance fences the authored requests subject to that ceiling. Test built-in reads independently. |
| Batch selection from recent results | Count selected hosts and refused or expired entries. Page the normalized list. Require an exact review. Cancel or a stale list preserves the previous confirmed state. No URL visit. |
| Fetch failed, redirected, non-text or incomplete | Name the observed limitation. Keep the original source and extraction status separate. No implied page read, automatic Search or new grant. |

**After a restart.** Reuse MVP-7's host-specific save status if available. Test Home, hosted chat and standalone separately with saved turns, no saved turn, a failed save and unknown status. Identify unsent drafts before leaving. Describe the correct return path for the host and explicitly say that live page text is unavailable after relaunch. A new lookup or page read requires a fresh request. Never infer from a successful startup that a draft, source number, old approval or report made it into the new chat.

Reuse `web-access-session.ts`, `search-session.ts` and `page-session.ts` with a shared return path. Preserve [MVP-7's execution boundaries](../mvp-7/web-execution.md) and the [live evidence decision](../../../decisions/0219-read-static-pages-as-bounded-live-evidence.md). Keep evolving code in MVP-7 authoritative for transport facts.

**Adjacent routes.** Check [direct command preference](tool-choice.md)
and [specialist and workflow model selection](worker-choice.md) against these same
decisions. A withdrawn or declined request cannot be rerouted to a
command. A new model choice cannot become a recipient for evidence
shared under a different approval. Keep [model budgets](usage-and-budgets.md)
separate from service fees and optional Web request limits.

## 7.4 Prove it

- [ ] For each host start with zero network calls, walk all three entries and back, then deep-link `/settings web`. Check focus, filter, selection, no duplicated footer, one notice and no draft loss on resize, nested management, expiry, unknown and empty data.
- [ ] Compare two concurrent projects and two terminals. Withdraw during preparation, at review, after send and during model handoff. Prove immediate fencing of later admissions, honest uncertainty and no replay. Preserve unrelated approvals. Repeat when an unrelated store fails.
- [ ] In Ask and Accept Edits require the full request review. In Plan review host-owned reads, warn on paid search and refuse independent server access. In Auto require [version 6](../../../decisions/0226-make-web-turn-limits-optional.md), check a routine request without a card, a risky URL with a once-only card and a secret-shaped request blocked before send. Test guided attachment permission separately. Verify no new authority on unqualified hosts, workers and one-shot flows. Keep authored HTTP separate. Test old `w/m/t` users and a novice using arrows alone.
- [ ] Extend `permissions-{session,hosts,home,popup}`, `operator-settings-session`, `settings-hosts`, `web-access-session`, network permission and page suites. Check 80×24, 40×12 refusal, monochrome, inline, held keys and return during cancellation. Link updated [permissions](../../../reference/cli/command-permissions.md), [chat](../../../reference/cli/chat-session.md), Settings, Help, MCP and accessibility pages in the change. Record before/after frames and D64 evidence.

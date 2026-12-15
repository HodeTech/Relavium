# MVP-7 operator journeys and terminal design

> **2026-12-15 · [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)**
> amends the original design below. In built-in chat on the
> [standard build](qualification.md#try-the-standard-build), public page
> reads and account-free search are available on demand. Earlier project
> restrictions and registered connections retain their scope. See the
> [current mode rules](../../../reference/cli/command-permissions.md#interactive-network-actions).

> Original design with development amendments · [Production checks still open](results.md) · 2026-12-15 · [scope and mode decisions](../mvp-7.md#proposed-mode-matrix)

## What a person should know at a glance

Answer three questions in order. **Can this chat do it? What will leave
the machine? What came back?** Use words that describe a task. “Search the
web” sends a query to one service. “Read a page” sends a URL to
one site. “Use a server tool” can read or change remote state. A result can
reach the configured model. A model answer can remain in conversation history.

These sketches show proposed content inside the existing [surface language](../../../reference/cli/surface-language.md).
They use example data and the selected search destinations. No new dashboard, slash command or
persistent status row is needed.

| Place | First useful action | Return and ownership |
|---|---|---|
| Home `/providers` | Select **Web search** alongside connection management. Label the existing list filter **Filter providers**. | Reuse one search form. Stay on the selected row. Never replace a model connection. |
| First run | After model setup, **Close** stays selected. **Set up Web search** is optional. | Skip or cancel without losing the chosen model, default or draft. Finishing model setup needs no search key. |
| `/permissions` in Home, Home chat and standalone chat | Proposed `[w] Web access` and existing `[m] MCP permissions`. Show effective outgoing access, including Auto scope, next to the relevant entry. | Return to the same parent row and scroll position. In Home report the current project and next chat. Show which choices carry into Auto across chats. |
| `/mcp` | Choose a registration and review selected tools, scope, unattended use and withdrawal. | `[m]` inspects and withdraws. **Manage in /mcp** transfers to the full [MCP flow](network-mcp.md). |
| `/agent`, `/mode`, `/doctor` | Show effective tools, effects of changing mode and local repair steps respectively. | Reuse the same availability facts. Local diagnostics make no query, credential read or discovery call. |
| Chat `/details` | Inspect one live call and its sources using the keyboard or a retained tool row. | Return to the call list or original chat position. Never open a URL as a side effect. |

Extend the [command descriptions](../../../../apps/cli/src/commands/repl-commands.ts),
help and palette search terms to include “web”, “domains” and “MCP”.
Keep `/providers` on the bare Home. In either chat, `/permissions` opens the
same setup directly. Do not instruct a person to run a shell command in the
composer. Keep the existing permissions sections and keyboard shortcuts.
The ability to add requires a new reviewed step beyond the [current withdrawal-only path](../../../../apps/cli/src/popups/permissions-session.ts).
A bare `relavium permissions` on a TTY opens the same Home view. Preserve
the existing non-TTY help, `list` and `revoke` behavior. The new Web setup
uses interactive review. Keep key material out of command arguments.

### Outbound permissions

Group Web and MCP destinations under **Network access** inside the existing
permissions list. Lead with the effective counts of search recipients,
page hosts and network tools, then the number allowed in Auto. Let each
entry open its owner for add, review and removal. Show a reason for a
saved destination excluded from this turn. Never imply these counts cover
LLM traffic, commands or independently authorized local programs. Load
the detail lists only on request. If a count is unavailable, show **Check
access** in place of a guessed zero.

## 1. Set up only what is needed

On the standard development build, a new built-in chat can ask for a public
page or an anonymous search immediately. The setup examples below cover an
explicit Off choice, a restricted list, a guided attachment or a paid account.
No setup step is required before the first on-demand request.

A developer already has a model and wants to check a migration guide.
Open the palette **before composing**. The [palette trigger](../../../../apps/cli/src/render/tui/palette-reducer.ts)
requires an empty, idle prompt. With text in the composer a slash stays
literal. Never replace the draft to open setup. If they already asked,
the assistant should state the missing capability and invite them to paste
the relevant passage or enable access between turns. When the local
reason is known, give one precise hint such as **Web search is off for
this project. Open /permissions → Web access → Search the web.** Avoid
a setup prompt after every message. In Auto use a single status line
for the missing capability and proceed where possible. No automatic replay.
Pasting, selecting, highlighting and opening a popup never contact the site.

```text
── /permissions ─────────────────────────────────── from chat ──
 Web access                                          Project A

 › Search the web       Off                 Set up
   Read pages           1 active · 1 saved for next launch
   In Auto              1 site              Search off

 Search sends your terms to the service you choose.
 You can read an allowed page without a search account.

 ↑/↓ select · Enter review · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

When returning from a repair step, focus the relevant row. Prefer a short
explanation under the selection over repeating instructions on every row.
If a row cannot act, show why and the nearest repair. A selected
text-only model gives **Choose a tool-capable model in /models**. It may
still be possible to manage future access. A saved setting alone never
gets a green “Ready”.

### Search setup

Lead with the task. Focus **Without an account** on first visit. Focus is
not permission. Opening this panel has no network side effects. On later
visits return to the active route, showing the recipient and scope.

```text
── Search the web ──────────────────────────────── Project A ──
 › Without an account     Exa via MCP      Limited free access
   With my search key     Exa API          Uses account credits
   Read a known URL       Choose a site    No search required

 Exa receives the search text. Use public information only.
 Your model may charge for processing the results.

 ↑/↓ select · Enter review · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

Before confirming either route, explain that Exa receives the text, the
reviewed model providers can receive the results, and the conversation
can retain quoted information. Offer local details on limits and data use.
A person can still cancel here without a connection.

**Without an account** keeps the person in one guided flow. Use the
[existing MCP operations](network-mcp.md#search-without-an-account)
inside the same popup slot. Label each action by what happens next.
Show **Unavailable** with the specific reason while policy or qualification
is pending. Never redirect the user to billing.

1. **Save connection** previews the operator registration with the address,
   proposed name, file effect and no authentication. Skip creation for a
   reviewed, exact existing registration. A new save makes no connection.
2. **Check available tools** shows who receives the connection and that
   no query will be sent. It starts bounded live discovery only on
   confirmation. Keep a stop action visible. On failure show the saved
   connection, **Check again** and **Continue without search**.
3. **Use in this project** offers only the compatible search tool, initially
   unchecked. Select it explicitly and review the exact change. Explain
   the fresh connection check on confirmation and possible discovery
   when starting an eligible chat. The same confirmation may record
   the project choice and this exact attachment. A failure between writes
   leaves [no new authority](search.md#project-selection-and-failure-recovery).
4. **Use in Auto** is an optional, separate terminal decision immediately
   after attachment in the same flow. Show the exact search tool, project,
   service, query disclosure, eligible model recipients and use on queued
   turns. Start unchecked. **Allow in Auto** applies to this selection
   across chats until changed or withdrawn. **Skip** keeps interactive
   access. Reuse an unchanged decision. Never open this step on a call.

```text
── Use search in this project ───────────────────── Project A ──
 Exa · https://mcp.exa.ai/mcp · No account
 › [ ] Search the web     web_search_exa

 Other server tools stay off. No search sent during setup.
 Exa may see connection checks when eligible chats start.
 Ask and Accept Edits ask each time. Choose Auto next.

 Space select · Enter review · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

Never require the operator to edit a transport field, switch to a second
command, paste a URL or re-enter a saved name on the ordinary path. Esc
returns one step. Cancelling leaves any completed save visible with
**Finish setup** and **Manage connection**. It never deletes a prior
registration. Returning to a working chat puts focus in the composer.
Confirm **Search ready · Exa · No account** only when this chat can
offer the tool. In Home say **Selected for Project A · Check at chat start**.
A pending rebuild offers **Refresh tools** without submitting a message.
If a model, mode or permission blocks use, show that reason in the same
place. For registered tools excluded from Plan offer **Switch to Ask**. For a skipped Auto choice show
**Attached · Off in Auto** with a link to the saved tool in management.
Show **Ready in Auto** only when the global acceptance also applies.

If both routes are configured, mark one **In use** and the other
**Saved · inactive**. Preview the old and new destination, billing,
scope and Auto consequences before switching between turns. A cancelled
switch keeps the working route. **Turn off search** leaves both inactive.
Show independently attached tools separately. The known-URL row goes
directly to **Read pages**. Never submit the last question on return.

**With my search key** uses the following flow.

1. **Review provider.** Show the service, exact destination, search type,
   what is sent and whose credits may be used. Keep the query in
   the user's language unless they ask for a translation. Never infer
   geographic location or send a device identifier. No hidden test on entry.
2. **Save key.** Use the existing masked input owner. Never echo on paste,
   resize, error or back navigation. Reject an over-limit paste as a whole.
   Clearing a field, leaving the form or losing ownership discards its bytes.
   Report **Key saved · not checked** or the actual failed step.
3. **Optional test.** Show a fixed, harmless test query and destination, and
   **This test may use search credits**. A deliberate confirmation sends it once.
   “Checked just now” is dated evidence. On cancellation or late completion
   keep the last verified observation tied to its revision.
4. **Use in this project.** Show the project, service, destination, model
   recipients and affected agents. State **Ask and Accept Edits ask each
   time. Auto can spend search credits without asking, including on queued
   turns.** Confirm once for this binding, the built-in agent and explicitly
   granted search tools in this project. Saving a key alone enables nothing.
   Apply at the next safe turn when eligible. The selection carries across
   chats until changed or withdrawn. Other projects require their own
   selection. Show the effective mode status on return. Never submit.
5. **Change later.** Replace a key with a reviewed binding, disable use in
   this project, or remove the key separately. Show affected projects by
   safe count. A key saved before a later write failed remains **Saved ·
   setup incomplete** with **Finish setup** and **Remove unused key**. A
   stale review returns to the changed item with no secret prefilled.

### Read a known URL

Public on-demand GET does not require adding a domain. For a restricted list,
choose **Read pages**. Show an exact hostname per row with two separate
facts, the operator's global HTTP allowance and this project's built-in
selection. Say that the global allowance also affects explicitly authored
HTTP agents, including their wider request types. An authored agent still
needs its own tool grant. Adding a domain does not attach an MCP server.

In a Home-hosted chat, the saved change points back to Home's resume list.

```text
── /permissions ─────────────────────────────────── from chat ──
 Read pages                               Global HTTP allowance

   docs.example.org       Allowed now       Project A on
 › guide.example.org      Next launch       Project A on

 Saved. Restart Relavium to use guide.example.org.
 From Home, select this project's chat in /resume.

 [a] add · Enter review · [d] remove · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

- **Add.** Accept one exact DNS name. An explicit “Use host from link”
  affordance may propose just the validated hostname from a retained hit.
  For a link the user already has, let them paste one HTTPS URL into
  that same local action instead of manually transcribing the hostname.
  Show only the extracted exact host and the scope of the change. Discard
  the rest of the URL. Reject malformed or credential-bearing input
  without echoing it. Neither paste nor review starts a request.
  Direct domain input explains rejected URLs, wildcards and ports. Never
  turn a pasted URL into a silent grant.
- **Review.** Show the whole canonical ASCII name, exact-host scope,
  **all HTTPS ports**, no subdomains, the operator-global impact and the
  existing-file comment/order warning. The separate project selection
  defaults off. It covers GET on HTTPS port 443 by default. A different
  port must be identified and selected explicitly for this project.
  Name the eligible model recipients and show
  **Auto can send paths and query values to this site without asking**
  and the next-launch consequence before saving. A confirmed change
  returns to that domain. Expose independent **Stop using here** and
  **Remove global allowance** actions, each with its actual effect.
  Explain that removing a global allowance also retires the affected
  built-in choices and that re-adding requires fresh selection.
- **Continue.** Review several wanted hosts before relaunch using the
  [source selection](#from-results-to-a-domain-review) below. Keep the
  current chat useful for search and existing destinations. A **next
  launch** row never offers “Retry now”. Returning Home, starting a new
  chat in the same process, clearing or changing model cannot expand the
  ceiling. Before leaving, explain how to keep unsent text and whether the
  current chat is saved. Never promise to restore an unsaved draft. On
  fresh launch, use Home's `/resume` or the existing standalone resume
  entry. Let the person resend the request. Resume recovers no page body.
- **Refresh.** An explicit refresh rechecks the pinned global policy.
  Removal in this panel narrows the current invocation on publication.
  Another open process observes file edits on its own refresh or rebuild.
  Distinguish **Suspended · check global settings** from an empty list.
  A restored setting that had actually been removed still waits for restart.

## 2. Review a request in the conversation

These approval sheets apply to **Ask** and **Accept Edits**. **Plan** also
reviews host-owned research once, including a selected billable search.
Authored HTTP, authored search and registered network tools stay hidden in Plan.
For routine eligible Auto calls follow [the activity flow](#4-auto-without-interruptions).
Riskier research requires a private once-only decision.

For “Find the migration guide for Atlas 4 and check the timeout default”,
show one sheet per call. The transcript stays visible above it. The
[account-free example](network-mcp.md#search-without-an-account) displays
one phrase used in both fields. For a person who explicitly selected
their own key, show the possible charge in the primary view. Use
**Balanced search** for the API's `auto` type. The details show its exact
value. The chat mode stays visible separately.

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━ waiting 0:04 ━━
 Search the web with Exa · Balanced search · My search key
 POST   https://api.exa.ai/search
 Query   Atlas 4 migration guide timeout default
 Up to 5 results · Your search account may be charged
 Results go to the Atlas chat model at Provider A.
 Asked because: ask mode asks before every action
 [Ctrl+Y] Allow once · [v] inspect
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · Esc stops the turn
```

After a hit, a page read gets a different review even when the provider
returned exactly one result. A domain must already be effective.

```text
━━ Approval needed · accept-edits mode ━━━━━━━━━━ waiting 0:02 ━━
 Read a page from docs.example.org
 GET   https://docs.example.org/atlas/4/migration
 HTTPS port 443 · No account key or cookies
 Page text goes to the Atlas chat model at Provider A.
 Asked because: accept-edits applies file edits only
 [Ctrl+Y] Allow once · [v] inspect
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · Esc stops the turn
```

Use the verified connection label and distinguish a non-default port.
If the approved model plan has additional recipients, show the count
and require inspection of the complete list before Allow. A
custom HTTP write names the method, exact destination and payload scope.
For a server action [show the tool and possible effect](network-mcp.md#operator-review).
Never label every remote operation a read.

- Use the existing [approval controls](../../../reference/cli/chat-session.md#the-full-view-and-the-tool-details).
  `Ctrl+N` declines this call and continues. `Ctrl+R` collects an optional
  reason under the existing disclosure rules. Escape on the card or
  Ctrl+C rejects first and stops the turn. Escape in inspection steps
  back. Enter, paste, held keys and queued text cannot approve. No tool-wide
  `Ctrl+G` or Remember. A denial must not solicit a substitute shell call.
- Keep the destination, effect, disclosure and answer rows on screen.
  If the payload does not fit, lock Allow and name the outstanding pages.
  Use `[v]` for complete, paged, local inspection. Acknowledge only fully
  drawn pages of the same request. Unreviewable, secret-bearing or oversize
  requests cannot be approved. Changing the call, destination or permission
  invalidates the review. The old keypress never applies to the next one.
- Respect the existing paint, dwell, quiet-gap, repeat and resize guards.
  Inspection has no action that changes permissions. A new approval owns
  input over inspection. A running turn keeps popup shortcuts unavailable.
  Explain how to stop first or withdraw persistent access from another
  process where supported.

## 3. Read an answer and inspect its evidence

Replace a running tool row in place. Keep the assistant's intervening text.
Use the existing disclosure grouping for completed calls. Keep failures,
denials, partial reads and uncertain outcomes visible. A completed search
with a confirmed empty list is a distinct result.

For the first, account-free lookup show a single live server observation.
The server may include links and excerpts. Keep them inspectable as inert
text. A user can supply an exact URL separately for a page read. When
this is the only evidence, describe what the service returned and avoid
claiming the current page agrees.

```text
 ✓ Exa search completed · Server excerpt · 0.8 s
   Exa mentions a 30-second timeout. I have not read the guide.

── /details ────────────────────────────────────── from chat ──
 Exa · web_search_exa · Unverified server text
 Atlas 4 migration guide
 https://docs.example.org/atlas/4/migration
 Some text omitted. No page opened.

 ↑/↓ scroll · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

For a keyed search the response contains separate hits. The second row
below gains page evidence only after a separate successful GET.

```text
 ✓ Search completed · 3 results · 0.8 s
 ✓ Page read · docs.example.org · excerpt · 1.2 s
   The guide gives 30 seconds as the new default [K7.2].
   I could not check the older guide.

── /details ────────────────────────────────────── from chat ──
 Sources for this turn
   K7.1   Search hit    Atlas 4 notes         news.example.org
 › K7.2   Page read     Migration guide       docs.example.org
   K7.3   Search hit    Atlas 3 guide         archive.example.org

 K7.2   https://docs.example.org/atlas/4/migration
 Read at 14:08 UTC · excerpt · section “Timeouts”

 ↑/↓ select · Enter details · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

The numbers and timing are illustrative. From `/details` select a retained
Web call, then **Sources for this turn**. Show the matching excerpt, its
location and the call outcome. Use a host-issued live-generation label
and ordinal. Start a new generation after resume, clear or reseat. Never
resolve a citation from a different generation against current evidence. Preserve
the original hit when attaching a successful read of the same URL. A manual
URL read gets its own source. Show the time retrieved separately from any
publisher date. An unavailable date reads **Publication date unknown**.

The assistant should cite specific sources close to claims, flag conflicting
dates and say when it relied on snippets. The host shows only observed facts.
A model-typed `[K7.2]` is ordinary text. It cannot create a host row, change
a search hit into a page read or establish that the claim is correct. A
failed or redirected call is an attempt, never a read. Keep full validated
targets inspectable as inert text. No OSC 8 link, preview request or browser
launch. Follow [Markdown display](../../../reference/cli/markdown-rendering.md).
After eviction, clear, reseat or resume, explain that live details expired.
Do not reconstruct them from assistant text.

### From results to a domain review

Avoid making someone transcribe a long host or restart once per hit.
Keep inspection read-only. While the evidence is live, **Read pages** →
**Add from recent results** lists distinct eligible hostnames. Use the
same domain editor as manual entry. Opening it contacts no site. Show
already allowed and pending hosts alongside available candidates.
Use only host-recorded, structured destinations from the keyed search.
A text-only MCP response supplies no candidates here. For that case say
**No structured links · Enter a hostname or paste a link** and open the
same local editor. This requires deliberate user input.
Never parse the assistant's answer into a permission proposal.

```text
── /permissions ─────────────────────────────────── from chat ──
 Add from recent results                           1 selected

   docs.example.org                Allowed now
 › guide.example.org               Selected
   archive.example.org             Not selected

   Review 1 domain

 Space select · Enter review · Esc back · [Ctrl+C] close
────────────────────────────────────────────────────────────────
```

Start with nothing selected. Space toggles one row. Enter previews the
exact change without saving it. Show every selected hostname before a
guarded confirmation. No “select all”, suggested parent domain or automatic
project opt-in. Recheck the file revision and remaining capacity. If the
set no longer fits, keep the selection for edits without a partial write.
Summarize the committed changes once. If the evidence expired, offer
manual entry. Make the distinction between saving the domain and granting
project use visible even when only one site is selected.

## 4. Auto without interruptions

The following journey assumes routine requests. Sensitive phrases,
query-bearing URLs and action-like paths can still need a once-only review.
At version 6 acceptance, include a brief, plain-language warning for each
available capability. Keep the existing disclosures and
one acceptance. With all three capabilities enabled, the added text for
interactive chat could read as follows.

```text
 Auto can send searches and page URLs without asking.
 Search may use your credits, including on queued turns.
 No default search cap. Set one in /settings limits.
 Selected server tools can
 send project data or change remote records.
 Review access in /permissions. Press Esc to stop a turn.
```

After acceptance, switching into Auto is the ordinary mode change.
Do not open a permissions checklist, require an empty Web setup or
wait for an unused server. An empty selection still permits local work.
Show a reason in the existing permissions view if a capability is off.

A developer has enabled search, the guide site and the team's lookup
tool. They accepted the current Auto disclosure. They ask “Check the
migration guide against our team's rollout notes and cite both.” From
submission to the answer they can take their hands off the keyboard.

```text
 ✓ Exa search · Server excerpt                            0.8 s
 ✓ Read docs.example.org · Migration guide                0.4 s
 ✓ Team docs · lookup                                     0.6 s

 The guide recommends 30 seconds. Our rollout notes use 45.
 Sources   Migration guide · Team docs / lookup
```

Use the existing running row and replace it in place. The numbers above
are illustrative. Show a potential charge on a keyed attempt. Keep the
composer and the normal stop action available. Never focus an approval
sheet, pause on a countdown, request a key, open a browser or ask the
model to obtain permission. No extra reviewer call. Keep the same
behavior for the first call, ordinary queued requests, resumed sessions
and later turns. Preserve separate command hard stops.

If page access is off, the model has no page tool. A source may still
appear in a search excerpt. Show the gap once, without repeating a setup
suggestion for every hit or waiting for a reply.

```text
 ✓ Exa search · Server excerpt                            0.8 s
 – Page reading off · No page requested
 ✓ Team docs · lookup                                     0.6 s

 The team uses 45 seconds. I could not verify the guide.
```

Here the page call was never offered. If a direct request instead reaches
a fatal domain refusal, end the turn with the local reason and no card.
Keep final claims within the evidence. Continue with independent allowed
work on a recoverable failure. Never retry through another route, a shell
or an approval question. Keep uncertain effects visible. Follow the
[terminal failure rules](web-execution.md#outcomes-and-data-lifetime).
When idle, `/details` shows available evidence. `/permissions` shows
what will run next, why a saved choice is inactive and how to remove it.
No request is replayed by opening settings or changing mode.

[ADR-0216](../../../decisions/0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md)
keeps setup outside execution. In Web access show **In Auto** as a summary,
with the exact keyed destination, potential charges and selected sites
in details. **Turn off search** and **Stop using here** stop project use
in all modes. For network MCP expose **Stop Auto use** independently.
To keep using Web with per-call review, choose Ask. Withdrawing global
Auto acceptance immediately downgrades the mode. Never convert work
prepared under the old policy into a new approval prompt.

## 5. Recover without guessing

| Situation | Operator-facing outcome | Next useful action |
|---|---|---|
| Missing selection or unsupported model | **Web search is off** or **This model cannot use tools** | Open `/permissions` or `/models` as appropriate. Keep the draft. |
| Keyed search has no key, locked keychain or rejected key | **Add a search key**, **Unlock the keychain**, or **Check the search key** | Offer the exact step. Never retry anonymously or erase a valid prior selection. |
| Check failed or tool changed | **Connection saved · Check failed** or **Search tool changed** | Keep the chat usable. Offer a deliberate new check and tool review. Never grant another tool. |
| No-account route throttled or blocked | **Search rate limited** or **Search unavailable on this network** | Keep the draft. Show a known reset time or offer a direct URL. No automatic change to a funded account. |
| Account budget or credits exhausted | **Search account limit reached** | Distinguish from a rate limit. Leave model settings alone. Offer a URL or return to setup. No automatic payment or retry. |
| No matches, all results unusable | **No results** or **No readable sources returned** | Refine the query or provide a URL. Keep the two outcomes distinct. |
| Host missing, newly saved or removed | **Site not allowed**, **Available next launch**, or **Access removed** | Review domains between turns. No automatic permission dialogue or redirect follow. |
| Timeout or 429 | **Timed out** or **Provider rate limit** | State whether a request left. Show a safe retry time if known. Require a deliberate new attempt. |
| Local turn allowance | **Search limit reached for this turn** or **Page limit reached for this turn** | Mark the last attempt. Skip excess requests without a card and [keep the evidence](../../../decisions/0225-keep-web-evidence-at-the-turn-limit.md) for the current answer. |
| Redirect, unsupported file, client-rendered page, cut text | **Redirect not followed**, **Unsupported format**, **No readable text**, or **Excerpt** | Explain the missing evidence. Offer a different URL or pasted text. |
| Config conflict, write refused, authority unavailable | **Settings changed**, **Edit the selected file manually**, or **Local permissions unavailable** | Reopen the changed row, give the specific repair or continue without that capability. |
| Cancellation before or after send | **Cancelled before send**, **Stopped waiting · request sent** or **Send uncertain** | Preserve charges or unknown remote outcome. Inspect before repeating. |

Use the [execution outcomes](web-execution.md#outcomes-and-data-lifetime)
to distinguish a recoverable refusal from a terminal failure. No raw service
message or credential is a repair hint.

## Terminal and accessibility review

Exercise all journeys on Home and standalone chat in the alternate screen
and inline mode. At 80×24 use the existing 68-column popup, 66 content
cells and approval row budget. At 100×30 allow the 76-column popup.
At 60×20 show the resize instruction with working back, deny and stop
paths. No hidden affirmative input. Inline uses a static wait time, at most
ten list rows and no timer or spinner. Use the glyph table's ASCII fallback
and a word for each state. Test wide text, combining characters, right-to-left
text, long punycode names and long paths. Measure the final painted cells.

Preserve selection by identity through filtering, pagination and refresh.
After removal choose the nearest safe row. If the selected identity changes,
discard a queued Enter. Restore focus, draft, cursor and scroll on return.
No stacked management popups or unsolicited screen-reader announcements.
Use the existing [accessibility checks](../../../reference/cli/accessibility.md)
and [usability protocol](qualification.md#human-trials).

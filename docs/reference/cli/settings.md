# Operator settings

[ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md)
adds `/settings` to the Home and both interactive chats. Open it with the
palette or type `/settings`. In a chat, open it between turns. A section name
opens that section directly, for example `/settings limits`.

| Section name | What you can do |
| --- | --- |
| `models` | Open the existing model, mode, effort and permissions views. The Home sets startup effort through Models. |
| `safeguards` | Review Auto consent, set up Confinement and configure the Reviewer. |
| `limits` | Set session turns, tool rounds per task, the continue checkpoint, the separate no-progress correction count, command time and independent Web search and page limits. |
| `delegation` | Set the live-worker ceiling and delegation depth, and optional USD or token budgets for the chat and each delegated worker. |
| `context` | Configure automatic compaction, instruction and rule loading, Skills, Notes capture, and Undo. |
| `terminal` | Set the alternate screen, mouse reporting, copy on select, the Home banner and the attention bell. |
| `requests` | Set prompt caching. |
| `catalog` | Manage catalog refresh on model listing and open [Signed catalog](provider-and-model-management.md#catalog-health-and-change-review) for local status, manual updates and import. |
| `install` | On the Home, inspect the CLI version, platform, Node runtime, launch entry, local files and repository layers. Open local diagnostics with `Enter`. |
| `maintenance` | On the Home, restore editable preferences, archive settled history for this project, and restore an archive. |

Use the arrows and `Enter` to open a section. Highlight a row to read
what it changes, where it applies and when a saved value takes effect.
Press `/` to search by setting name or description. A search result
opens its section on the matching row. Select an unavailable setting to
read why it is unavailable. Press `f` for the full operator
config path. On a setting row, `Enter` changes a switch or opens a value
editor. An integer editor shows the allowed range. Type a
value, use the arrows to adjust it, or press `Esc` to discard the draft.
Use `d` to reset a saved value. A switch or accepted value is saved to the
selected config one setting at a time. The popup stays open and shows the
result. Where a change needs confirmation, read the effect and press
`Ctrl+Y`. This covers the consent-sensitive settings and writes that
would reformat a manually edited file. If the full config path spans
several pages, scroll through it and press `Enter` to reach the save
confirmation.

The three optional session and tool-round limits are Off by default. Setting one to Off
removes the operator value. A repository or agent can still provide a
limit. A lower operator cap can conflict with an existing setting in
another repository. Chats show the saved operator value and the live
driver's limit separately. Start a new chat, reopen one or rebuild its
driver to use updated turn limits. See
[config precedence and limits](../contracts/config-spec.md#chat-limits) and
[authored agent limits](../contracts/agent-yaml-spec.md#turn-limits).
Terminal preferences marked for the next start use the invocation flags
when Relavium next starts.

## Web limits

Open `/settings limits` on the Home or between messages in a chat.
**Off** means there is no per-turn count limit. Both rows start Off.

| Setting | What counts | Suggested value when editing |
| --- | --- | --- |
| Web searches per turn | Exa requests sent through on-demand account-free MCP, a selected personal key or guided search | 3 |
| Web page reads per turn | Built-in page requests sent with `http_request` | 5 |

Choose a row, press `Enter`, enter a whole number from 1 to 1,000
and press `Enter` again. Press `d` on a saved row to turn its limit off.
Increasing or removing a saved cap requires confirmation with `Ctrl+Y`.
A suggestion only takes effect when saved. Settings apply across
projects. Each chat loads them on start, resume, a model switch or
**Refresh tools**. To refresh in a supported chat, open `/permissions`
and press `t`. In Plan, switch to Ask first. Compare the saved
row with **This chat**. To stop access itself use [Web access](chat-session.md#interactive-web-access).

A request counts once sent, even if it fails. An unsent request does
not count. Each new turn starts fresh counts. Waiting messages
[sent together](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs)
share one turn's limits. The two caps are independent. A model budget
does not cover [personal Exa charges](chat-session.md#use-a-personal-exa-key).
Other chat limits, request reviews and service limits still apply.

## Agents & budgets

**Live workers** is the most delegated workers that may run at once across a chat's whole delegation tree. The
default is 20; `0` is unlimited. **Delegation depth** is 1 to 3: 1 means a chat and its workers, 2 lets a worker
start its own worker, and 3 is the contract maximum.

The four budget rows are independent. **Chat cost budget** and **Worker cost budget** are USD amounts entered in
dollars and stored as exact integer micro-cents; **Chat token budget** and **Worker token budget** are whole token
counts. `0` means Off. The chat cost cap is checked before each provider call; the chat token cap is checked before
each new user turn. A worker checks its cost cap before every provider call, including the first, and its token
cap before each follow-up turn. No budget is set by default.

A project or workspace `[chat]` value can only lower an operator value; a repository `0` does not erase a positive
budget. New chats and reopened sessions read the values when they start. See
[config precedence and budgets](../contracts/config-spec.md#delegation-and-budgets--phase-26n) and
[delegation limits](../contracts/delegation-io.md#limits).

In **Context & memory**, use **Automatic compaction** to enable or disable the
operator default. **Automatic compaction threshold** takes a whole percentage
from 1 to 100 and defaults to 80%. Relavium measures the projected next request
against the known context window. It can compact earlier to leave room for the
response. The rows show when a project or workspace supplies the effective
value. An authored agent's memory policy governs whether compaction is allowed.
Use `/compact` to request manual compaction independently of the automatic
threshold. Changes apply to new or reopened chats. [Compaction settings](../contracts/config-spec.md#chat-limits)

The target defaults to the operator's `~/.relavium/config.toml`. When
`--config` is supplied the selected file is read and edited. Discovered
project and workspace layers are read-only. If the operator file changes
while a save is pending, the popup refuses that save and shows how to retry.
The file can still be edited by another program in the interval between
the final check and atomic rename. For configuration, defaults and
publication outcomes, see the [operator config contract](../contracts/config-spec.md).

## Auto & safeguards

Open this section with `/settings safeguards`. Use `←` and `→` to move
between **All**, **Auto**, **Confinement** and **Reviewer**. Each tab keeps
its highlighted setting when you switch away. **All** presents the complete
list with titled dividers. Use **Auto mode risks** to review the current
acceptance or withdraw it.

**Reviewer** controls a separate model request for certain actions in Auto.
Home shows the potential approval in `/mode` when the setting is On.
A chat checks the actual connection and remaining allowance.
Off skips the review. Shadow records what the reviewer would decide. On
can approve an eligible action and falls back to your approval when the
reviewer cannot approve it. Each review sends your eligible recent typed
messages and the command as shown to the session’s model provider.
**Reviewer model** defaults to the selected session model, using the same
operator-approved account and route. A different model needs its own
qualification on the same official provider. Review can cost extra.
A pending account, a withdrawal or an unmet spending requirement leaves
the decision with you. **Reviewer time limit**
sets how long it can take in milliseconds.
**Reviewer calls per chat** limits the number of extra requests. New chats
and model switches check the saved model against the provider again.
Switching clears the previous typed messages sent for review and keeps
prior refusals, counters and any pause.
[Reviewer configuration](../contracts/config-spec.md#reviewer)

**Confinement for Node tests** starts Off. Enable it for the next eligible
macOS chat. Use `node --test --experimental-test-isolation=none`
with Node 22 or `node --test --test-isolation=none` with Node 24. Test files share
one Node process. The signed Node version and macOS build must match a
[current-project profile](../../decisions/0189-enable-the-first-current-project-node-confinement-profile.md)
or a [managed checkout profile](../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md).
`/mode`, `/permissions`, and `/doctor` show confinement status.
[Supported scope](command-permissions.md#confinement-in-auto)

In **Auto & safeguards**, the global switch applies to new chats and
**Current project confinement** gives eligible tests access to a private
copy of the current checkout. **Node for confined tests** chooses which
executable runs those tests. It can use the absolute path of an official
signed executable. Select **Use Relavium’s Node for confined tests** to
restore the default. The project grant opens a review of the exact project
and what tests can read and send as output. After reading the scope, press
`Enter` and confirm with `Ctrl+Y`. Use the same row to withdraw a grant.
The grant takes effect across open chats. Start a new chat to apply a
changed global Node confinement switch. Each eligible call prepares its
own copy.
[Current-project confinement](command-permissions.md#current-project-confinement)

See [catalog controls](provider-and-model-management.md#catalog-health-and-change-review)
and [model preferences](provider-and-model-management.md#model-picker-and-preferences) for their scope and review steps.

## Installation and maintenance

`This install` shows the running version first. A bundled CLI reports its package version,
including a locally built bundle. Running the source directly reports `0.0.0-dev`.

To restore editable preferences, open Maintenance on the Home and select **Restore editable
preferences**. Scroll through all changes, press `Enter`, then confirm with `Ctrl+Y`.
The preview shows what the next chat uses in the current project, including any repository turn
limit that still applies. Startup model and mode choices, credential and permission data,
file-only preferences, and repository files are outside this action's scope.
The reset publishes an owner-only config and requires an operator-owned, writable file in a
trusted directory. The bulk action is unavailable on Windows, where this writer cannot verify
durable private recovery publication. Individual editors remain available.

The result shows where Relavium kept the original configuration bytes under
`~/.relavium/settings-recovery/`. To recover those settings, use the copy identified in the result,
review it against the current operator file, and restore the desired values in that file. These
copies are retained on disk. See [ADR-0173](../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md).

**Archive local history** previews the settled conversations and workflow runs in the current
project. Scroll through the preview, press `Enter`, and confirm with `Ctrl+Y`. The entries are
hidden from History and Resume. They remain on disk with their saved costs, pins, and media
references. Active or unsettled records remain visible. Archiving does not reclaim space.

**Restore archived history** lists this project's archives by date. Choose one and confirm its
preview to return its entries to History and Resume. Both actions require sole access to the local
database at publication. If another Relavium instance has it open, close the other instance and
retry from a fresh preview.

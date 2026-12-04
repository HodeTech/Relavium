# Operator settings

[ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md)
adds `/settings` to the Home and both interactive chats. Open it with the
palette or type `/settings`. In a chat, open it between turns. A section name
opens that section directly, for example `/settings limits`.

| Section name | What you can do |
| --- | --- |
| `models` | Open the existing model, mode, effort and permissions views. The Home sets startup effort through Models. |
| `limits` | Set session turns, tool rounds per task, the continue checkpoint, and the separate no-progress correction count. |
| `context` | Choose instruction and rule loading, Skills, Notes capture, and Undo coverage and retention. |
| `terminal` | Set the alternate screen, mouse reporting, copy on select, the Home banner and the attention bell. |
| `requests` | Set prompt caching and automatic catalog refresh when listing models from the shell. |
| `install` | On the Home, inspect the CLI version, platform, Node runtime, launch entry, local files and repository layers. Open local diagnostics with `Enter`. |
| `maintenance` | On the Home, restore editable preferences, archive settled history for this project, and restore an archive. |

Use the arrows and `Enter` to open a section. Press `/` for search or
`f` for the full operator config path. `Enter` changes a switch or
opens a value editor. An integer editor shows the allowed range. Type a
value, use the arrows to adjust it, or press `Esc` to discard the draft.
Use `d` to reset a saved value. A switch or accepted value is saved to the
selected config one setting at a time. The popup stays open and shows the
result. Where a change needs confirmation, read the effect and press
`Ctrl+Y`. This covers the consent-sensitive settings and writes that
would reformat a manually edited file. If the full config path spans
several pages, scroll through it and press `Enter` to reach the save
confirmation.

The three optional turn limits are Off by default. Setting one to Off
removes the operator value. A repository or agent can still provide a
limit. A lower operator cap can conflict with an existing setting in
another repository. Chats show the saved operator value and the live
driver's limit separately. Start a new chat, reopen one or rebuild its
driver to use updated turn limits. See
[config precedence and limits](../contracts/config-spec.md#chat-limits) and
[authored agent limits](../contracts/agent-yaml-spec.md#turn-limits).
Terminal preferences marked for the next start use the invocation flags
when Relavium next starts.

The target defaults to the operator's `~/.relavium/config.toml`. When
`--config` is supplied the selected file is read and edited. Discovered
project and workspace layers are read-only. If the operator file changes
while a save is pending, the popup refuses that save and shows how to retry.
The file can still be edited by another program in the interval between
the final check and atomic rename. For configuration, defaults and
publication outcomes, see the [operator config contract](../contracts/config-spec.md).

## Auto mode and reviewer

Use **Auto mode risks** to review the current acceptance or withdraw it. Use
**Command time limit** to set the deadline for chat and print commands. The
**Reviewer** mode and model rows configure the optional second call. Its default
mode is Off. A model choice is saved to the global operator configuration. A
saved model that is unavailable for the current provider can be kept as-is or
changed explicitly. New chats and model reseats check the selection again.
[Configuration contract](../contracts/config-spec.md#reviewer)

**Confinement for Node tests** starts Off. Enable it for the next eligible
macOS chat. Use `node --test --experimental-test-isolation=none`
with Node 22 or `node --test --test-isolation=none` with Node 24. Test files share
one Node process. The signed Node version and macOS build must match a
[current-project profile](../../decisions/0189-enable-the-first-current-project-node-confinement-profile.md)
or a [managed checkout profile](../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md).
`/mode`, `/permissions`, and `/doctor` show confinement status.
[Supported scope](command-permissions.md#confinement-in-auto)

For a normal macOS project, **Models & permissions** shows **Current project
confinement** and **Node for confined tests**. The project grant is separate
from the global switch and Auto risk acceptance. The Node row can select the
absolute path of an official signed executable. Use **Relavium’s Node** to
restore the default. The project grant opens a review of the exact project
and what tests can read and send as output. After reading the scope, press
`Enter` and confirm with `Ctrl+Y`. Use the same row to withdraw a grant.
The grant takes effect across open chats. Start a new chat to apply a
changed global Node confinement switch. Each eligible call prepares its
own copy.
[Current-project confinement](command-permissions.md#current-project-confinement)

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

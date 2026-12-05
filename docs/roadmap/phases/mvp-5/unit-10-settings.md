# MVP-5 Unit 10 — Operator settings

> Status: **Passed local acceptance on `development` (2026-12-03).** The [acceptance record](implementation-log.md#u10-maintenance-acceptance) covers Settings and maintenance under [ADR-0172](../../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md) and [ADR-0173](../../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md).
>
> Order and size: **L, D64 rigor.** After U7 and before U9 under D102. One integrated review cycle.

- **Decisions**: [ADR-0063](../../../decisions/0063-cli-config-write-contract.md), [ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0171](../../../decisions/0171-agent-turn-limits-are-opt-in.md), [ADR-0172](../../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md)
- **Siblings**: [requests](unit-1-request-foundation.md), [auto and bell](unit-2-auto-flow.md), [instructions](unit-3-instruction-files.md), [Notes](unit-4-notes.md), [Skills and rules](unit-5-skills-and-rules.md), [Undo](unit-6-undo.md), [confinement](unit-8-os-confinement.md), [reviewer](unit-9-reviewer.md)
- **Canonical homes**: [config keys and authority](../../../reference/contracts/config-spec.md), [command inventory](../../../reference/cli/commands.md), [popup conventions](../../../reference/cli/surface-language.md). The implementing change adds the CLI settings reference.

## Delivery

| Internal work | Visible scope | Code boundary |
| --- | --- | --- |
| Navigation and existing preference table | Models & permissions, Turn limits, Terminal & display, This install on Home | Shared popup routing, navigation, bounded entry, revision checks and rewrite chord. Bind the three existing limit setters and add the correction-count and terminal setters. |
| Context and requests | Context & memory and Requests & data | Use module-private whole-config staging behind a closed set of typed setters. Add guarded transitions and close the documentation. |

Both internal changes belong to the same unit. Run a first independent review,
commit the verified fixes, run a fresh cumulative review with new reviewers,
and commit the second round's verified fixes. Record the separate security
sitting and rerun the gates on the resulting tree. Use the existing
`development` branch.

Phase 2.6.L extends this command. Later update diagnostics, a shell settings
interface and controls for future configuration keys each need their own
runtime contract.

## Maintenance follow-up

The maintainer accepted [ADR-0173](../../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md)
on 2026-12-03. The first increment puts the running version and environment
at the top of This install and adds a guarded reset for the typed registry
editors. The second increment adds recoverable, project-scoped history
archiving with the session and run ownership checks that D33 requires.
Both increments received two independent review rounds and a separate D64 security sitting.

## Surface and controls

Home uses Set up, rank 55. Both chat hosts use Model and behavior, rank 60,
after the existing in-chat model controls. The registry separates operator
preferences from the four existing setting command routes.

| Section (in order) | Home landing | Home chat | Standalone chat |
| --- | --- | --- | --- |
| Models & permissions | Models and startup effort via `/models`, startup mode via `/mode`, and `/permissions` | `/models`, `/mode`, `/permissions`, and `/effort` when the active model has tiers | Same as Home chat |
| Turn limits | Saved value and resolved next-chat value with project/workspace attribution | Saved value and actual driver value | Same as Home chat |
| Context & memory | Editable | Editable | Editable |
| Terminal & display | Editable and invocation context | Editable and invocation context | Same as Home chat |
| Requests & data | Editable | Editable | Editable |
| This install | Operator config, home, history file, version, local execution, local layer filenames and diagnostics link | Operator path in header and detail only | Same as Home chat |
| Maintenance | Guarded editable preference restore, project history archive and archive restoration | Home only | Home only |

Start the root on Models & permissions. Search across the available sections
from root or a section. A result jumps to its section and highlights the row.
The bare palette opens the root. A fixed section argument such as
`/settings limits` navigates without submitting a model turn. A busy chat
refuses with the existing popup reason and keeps its running turn and queue.
Incoming sheets close the popup unanswered. Dedicated settings links close
the hub before opening their existing guarded popup. Its close returns to the
original Home or chat.

Use the popup list, report and chord steps. The integer field reuses bounded
text/paste admission and adds an explicit current draft and discard behavior.
Render plain text counts and focus indicators. The inline variant uses the
same keys and a windowed linear list. Every host shows the sanitized target
summary and offers a full, scrollable path readout. A guarded write offers
its chord when its target and effect fit its measured report.

```text
── /settings › Turn limits ─────────────────────────── from Home ──
 Editing ~/.relavium/config.toml

 › Session turns          Off    Next chat: 24 (Project)
   Tool rounds            Off
   Continue checkpoint    Off
   No-progress corrections  Default · 3

 Session turns
 Caps the number of user turns in a session.
 Enter edit   / search   [f] config file   Esc back
───────────────────────────────────────────────────────────────────
```

```text
 Session turns   50
 Whole number from 1 to 1000. Applies when a chat opens again.
 Lower caps can conflict with settings in other repositories.
 Enter save   Esc discard
```

```text
 Save Session turns as 50?
 File: ~/.relavium/config.toml
 Saving reformats this file and can remove comments and key order.
 Ctrl+Y save   Esc back
```

After save, the active section stays open with a persistent result naming
the row and file. On failure, a row or its active editor shows the reason
and a retry. Error messages use closed diagnostics and never the source
text or exception causes. A final directory sync failure is a published
write with uncertain durability. A settings result creates no Home notice,
transcript row or model input.

## Registry and transitions

Use a CLI-owned registry with stable section and row ids, kinds, local
labels, search terms, defaults and bounds, file-only reasons and apply-time
facts. Derive numeric bounds from shared contract data. Test coverage
against every operator field, treating dynamic, schema-owned arrays or
records as a whole where the UI has no editing capability. For every new
config key, add a documented registry decision. U9 will record
`[reviewer]` as file-only when its schema lands. That decision preserves
U9's own design gate and egress contract.

| Key in its operator table | Disposition and default | Apply time / effect |
| --- | --- | --- |
| `preferences.max_turns`, `max_tool_turns`, `checkpoint_tool_turns` | Optional integer, off, bounds and suggestions from `CHAT_LIMITS` | Driver construction, including new/reopened chat, clear and model switch where those rebuild. Off removes this operator value. In `auto`, the removed count stops imposing that operator limit. Approval and cost rules still apply. |
| `preferences.max_tool_corrections` | Integer, default 3, accepts 0 for no no-progress corrections | Driver construction, independent from optional hard limits. |
| `preferences.alt_screen`, `mouse`, `copy_on_select` | Toggle, interactive defaults from the render resolver | Next invocation, respecting `--no-alt-screen` and `--no-mouse`. Mouse requires the alternate screen. Copy on select requires effective mouse reporting and writes the selection to the clipboard when used. |
| `preferences.show_banner`, `attention_bell` | Toggle, both default On | Next Home startup and next chat driver respectively. |
| `preferences.default_model`, `default_provider`, `reasoning_effort` | Existing models and effort commands | Existing command effects and scope. |
| `preferences.default_mode` | Existing mode command, default Ask | Existing startup setting and authority rules. |
| `preferences.confinement` | Effective status via the existing permissions surface, policy file-only | Qualification governs availability under ADR-0168. |
| `preferences.verify_scripts` | File-only, sensitive command-class list | Changing it can change which verify commands a session kind grant covers. |
| `preferences.prompt_cache` | Choice, Auto or Off, default Auto | Next driver. Off to Auto discloses provider prompt-prefix retention. |
| `preferences.prompt_cache_ttl` | File-only, 5m runtime lifetime today | A requested 1h value appears as a diagnostic hint, never as an active lifetime. |
| `preferences.theme`, `update_channel` | File-only, behavior depends on future work | Add when the corresponding CLI feature consumes it. |
| `preferences.standard_env_key_consent`, `keychain_unavailable_acknowledged`, `first_run_setup_skipped`, `default_mode_hint_shown` | Dedicated consent and internal state | Kept outside the preference editor. |
| `instructions.enabled`, `load_global` | Toggle, default On | Next driver. Turning instructions off also disables scoped rules. Existing content consent and global trust rules apply. |
| `instructions.max_tokens`, `max_file_tokens`, `extra_files`, `silent_drift_lines`, `reconfirm_days` | File-only, detailed sources, trust and context controls | Existing config limits and consent. |
| `skills.enabled` | Toggle, default On | Next driver. Turning off also makes the skills picker unavailable. |
| `skills.catalog_tokens` | File-only, advanced context budget | Existing config contract. |
| `notes.capture` | Choice, Off, Inbox, or By mode | Next driver. Inbox offers pending proposals. By mode can file eligible project Notes automatically in `auto`. |
| `notes.index_tokens`, `stale_days`, `max_notes_per_scope` | File-only, retention and context controls | Existing Notes contract. |
| `undo.enabled`, `retention_days` | Toggle/default On and count/default 14 | Next driver. Covered operations in accept-edits/auto may skip their card. Turning off stops recovery coverage. Shorter retention may remove old recovery history. |
| `undo.max_session_mb`, `max_store_mb` | File-only, related storage quotas | Existing atomic schema validation. |
| `catalog.auto_refresh` | Toggle, default Off | Next shell model listing. Contacts models.dev for metadata, without prompts or keys. The interactive model picker has its own refresh action. |
| `mcp_servers` | File-only, structured registrations and credential references | Dedicated config contract. |

| Action | Candidate and write rule |
| --- | --- |
| Enter a section, search, view path, step back | Navigation only. |
| Enter on a toggle, or Enter on an edited count or enum | Preview the intended patch and resolve its effect. The ordinary patch publishes immediately. An optional limit enables only when its numeric value commits. |
| Reset a configured row | Delete its key. Use the same effect and rewrite checks as an explicit change. There is no Off state for the no-progress correction count. |
| Same value already stored or implicit default selected | No-op. Keep the popup open with a short result. An explicit reset on an existing key is a change even if its resolved value equals the default. |
| First reformat of authored TOML, or a newly reformatted external revision | Show the file and possible loss of comments and ordering. Require guarded Ctrl+Y. Files with canonical serialization, including the popup's own writes, skip the rewrite chord. |
| Catalog Off to On, Notes into By mode, cache Off to Auto, either direction of Undo enablement, shorter Undo retention | Show the exact effect in the row's scope. Combine with a rewrite disclosure if needed and require guarded Ctrl+Y. |
| Esc, paste of a chord, resized/clipped report, loss of ownership | Discard or disarm through the popup host. No publication. |
| Revision mismatch or invalid repository value | Reject, retain the draft if editing and show the actionable row error. A retry prepares a fresh write and any required disclosure. |

Use the same limit resolution for validation and source attribution. Where
the Home has no selected agent, report its resolved startup context. In chat,
use the admitted driver values. Lowering an operator maximum can invalidate
a cap elsewhere even if this project's layers pass. Explain this effect
instead of scanning other repositories.

## Publication and review checks

1. Use the existing bounded loader to obtain the validated operator object
   and its exact source revision from one admission. Capture descriptor
   identity, length and bytes. Keep the existing final symlink refusal.
2. Prepare a single-key patch in the CLI writer. For a limit, re-read the
   current workspace and project layers and check both against the operator
   value. Pass the same starting-mode observer on reads and writes.
3. Compare source identity and bytes at publication entry and immediately
   before rename. Recheck the repository constraint at the final admission.
   Keep the window small and retain the existing independent external-write
   race limitation. Avoid a lock file, a wait on another editor and a new
   startup dependency.
4. Republish through a private temp, file sync and atomic rename. Return
   existing publication/durability classification. Preserve unrelated keys
   and use safe display only for paths and typed diagnostics.
5. Exercise the revision race with a second writer between preparation and
   publication. Verify a competing existing key, same-length content change,
   create/remove/replace, symlink, invalid file, lost host ownership and
   publish failure. Inject the pre-rename and directory-sync paths.
6. At 80×24 and 100×30 in a real terminal check root, detail, search, empty,
   overflow, number draft, clipped confirmation, result and retry in both
   renderers. Repeat no-color and the inline accessibility path. Check
   first-visible local read (aim below 50 ms), local filter response (aim
   below a frame at 60 Hz) and zero settings polling while idle. Use the
   direct limits path to reach an editor in at most two actions after
   dispatch. Record measured timings separately from typing and chord waits.
7. Verify idle, busy, sheet and queue ownership on all three entry paths.
   Run schema-to-registry coverage, closed writer, default, range and
   transition tests. Verify the configured target and untouched repository
   layers, including a custom operator file inside a repository. Add terminal
   evidence rows for Windows. Record the available evidence once run.
8. Security review verifies terminal input ownership and S14 for disclosed
   paths, S8 for operator and repository authority, S7 and S13 for the
   Notes and Undo controls, and S15 for measurement. Check that the popup
   cannot widen egress, stored approvals or confinement. Exercise existing mode
   revocation with an unrelated setting write and without a new grant.
   Mutation-check stale publication, no-op, Esc and guarded reset.
9. Update the command and surface references, Home/chat guide entries, popup
   golden frames, registry order and placement pins, and the Windows terminal
   evidence inventory. Reconcile the config contract's chat limits, OD-CFG3
   and concurrency descriptions. Link the amended decisions from ADR-0063,
   ADR-0148, ADR-0171 and MVP-11 OD-2. Run repository lint, typecheck, tests
   and build, and the full local gate for unit close-out.

# Coverage inventory for the CLI candidate

[Primary cases](cases.md) · [Execution rules](plan.md). Baseline development `fb1663642`. These are required variants. A listing, command registration or rendered component alone cannot close a workflow.

## Shell paths

R01 checks discovery, help, option spellings, required positionals, conflicts and legacy aliases. Exercise effects under W, C and I. Compare [definitions](../../../../apps/cli/src/commands/descriptors.ts) with current help. The registry includes [staged spellings](../../../../apps/cli/src/commands/descriptors.ts#L426). The machine discovery contract is future work.

72 canonical paths, plus `chat-resume`, `chat-export`, `chat-list`.

- `agent`, `agent run`
- `budget`, `budget resume`
- `catalog`, `catalog diff`, `catalog export`, `catalog import`, `catalog pin`, `catalog status`, `catalog unpin`, `catalog update`, `catalog verify`
- `chat`, `chat export`, `chat list`, `chat resume`
- `create`
- `export`
- `gate`, `gate list`
- `import`
- `init`
- `list`
- `logs`
- `mcp`, `mcp add`, `mcp attach`, `mcp detach`, `mcp disable`, `mcp edit`, `mcp enable`, `mcp list`, `mcp remove`, `mcp remove-secret`, `mcp set-secret`, `mcp test`
- `media`, `media prune-temporaries`
- `models`, `models add`, `models alias`, `models default`, `models explain`, `models favorite`, `models hide`, `models pricing`, `models refresh`, `models show`
- `permissions`, `permissions list`, `permissions revoke`
- `provider`, `provider add`, `provider checks`, `provider disable`, `provider enable`, `provider explain`, `provider export`, `provider import`, `provider init`, `provider list`, `provider probe`, `provider rebind`, `provider refresh`, `provider remove`, `provider remove-key`, `provider set-key`, `provider test`, `provider validate`
- `run`
- `status`

The source registry includes 87 long option spellings. Of these, 85 are active in this build. Five additional short aliases are -V, -h, -p, -q and -v. The [current pricing contract](../../../reference/cli/commands.md#relavium-models) uses --input and --output. The two staged pricing flags return exit 2.

Options include `--abort`, `--accept-auto-risks`, `--agent`, `--agents`, `--all`, `--allow-fs-root`, `--allow-local-endpoint`, `--allow-mcp-stdio`, `--approve`, `--approve-amount`, `--arg`, `--audio`, `--auth-mode`, `--authorize-checks`, `--auto-only`, `--base-url`, `--bearer-secret`, `--binding-policy`, `--cached`, `--catalog`, `--clear`, `--color`, `--command`, `--comment`, `--config`, `--connect-timeout-ms`, `--context-tokens`, `--continue`, `--cwd`, `--dry-run`, `--env-secret`, `--failed`, `--fixture`, `--follow`, `--force`, `--format`, `--gate`, `--help`, `--if-draft`, `--if-revision`, `--image`, `--input`, `--input-price`, `--json`, `--legacy-offline`, `--local-execution`, `--managed`, `--max-output-tokens`, `--mode`, `--model`, `--mount`, `--no-alt-screen`, `--no-color`, `--no-instructions`, `--no-mouse`, `--offset`, `--out`, `--output`, `--output-price`, `--page`, `--pricing-url`, `--print`, `--protocol`, `--provider`, `--providers`, `--quiet`, `--rate-file`, `--reject`, `--remove`, `--replace`, `--revision`, `--route`, `--runs`, `--scope`, `--secret-inputs-stdin`, `--secret-stdin`, `--server`, `--sse-continuation-path`, `--streaming`, `--tool`, `--transport`, `--trust-instructions`, `--url`, `--verbose`, `--verify`, `--version`, `--video`, `-V`, `-h`, `-p`, `-q`, `-v`.

## Interactive hosts

T04, T08 and C15 use the [placements](../../../../apps/cli/src/commands/repl-commands.ts). Test typed and selected actions, unknown arguments, unavailable reason, Esc return and retained draft.

- Home (22) `/help`, `/exit`, `/create`, `/author`, `/library`, `/skills`, `/workflows`, `/doctor`, `/mode`, `/mcp`, `/settings`, `/notes`, `/permissions`, `/clear`, `/models`, `/providers`, `/init`, `/import`, `/pricing`, `/resume`, `/run`, `/agents`
- Hosted (34) `/help`, `/exit`, `/cancel`, `/create`, `/author`, `/library`, `/export`, `/activity`, `/agent`, `/skills`, `/workflows`, `/cost`, `/doctor`, `/mode`, `/effort`, `/mcp`, `/settings`, `/thinking`, `/details`, `/undo`, `/context`, `/remember`, `/notes`, `/rename`, `/compact`, `/permissions`, `/trim`, `/clear`, `/models`, `/scrollback`, `/edit`, `/copy`, `/copy-last`, `/resume`
- Standalone (33) `/help`, `/exit`, `/cancel`, `/create`, `/author`, `/library`, `/export`, `/activity`, `/agent`, `/skills`, `/workflows`, `/cost`, `/doctor`, `/mode`, `/effort`, `/mcp`, `/settings`, `/thinking`, `/details`, `/undo`, `/context`, `/remember`, `/notes`, `/rename`, `/compact`, `/permissions`, `/trim`, `/clear`, `/models`, `/scrollback`, `/edit`, `/copy`, `/copy-last`

T10 uses `models`, `web`, `safeguards`, `limits`, `delegation`, `context`, `terminal`, `requests`, `catalog`, `diagnostics`, `install`, `maintenance`.

T08 compares 222 [render states](../../../../apps/cli/src/render/tui/surface-matrix/product-surfaces.ts) with the matrix and separate driver entries. Prefix each suffix with its host.

- home (98) `empty-keyless`, `empty-keyed`, `empty-title`, `populated-parked-run`, `strip-focus`, `strip-focus-parked`, `work-prompt`, `work-palette`, `loading`, `palette`, `mention`, `work-mention`, `help`, `agents-list`, `agents-detail`, `workflows-list`, `workflows-detail`, `workflows-detail-run`, `workflows-detail-long`, `workflows-detail-long-mid`, `workflows-detail-empty`, `workflows-overflow`, `workflows-empty`, `workflows-unreadable`, `agents-empty`, `agents-unreadable`, `permissions-popup`, `notice`, `settings-operator`, `doctor-checks`, `doctor-detail`, `doctor-line`, `doctor-running`, `doctor-done`, `doctor-empty`, `doctor-error`, `tab-active`, `tab-history`, `tab-history-here`, `run-detail`, `node-detail`, `run-view`, `gate-card`, `gate-card-list`, `budget-card`, `mcp-consent-card`, `exit-guard`, `provider-first-run`, `native-provider-list`, `native-key-step`, `native-env-consent`, `native-keychain-card`, `native-failed-check-card`, `provider-done`, `provider-done-failed`, `settings-models`, `settings-models-apply`, `mode-flow`, `mode-confirm`, `mode-done`, `pricing-card`, `import-card`, `export-card`, `init-card`, `init-done`, `init-done-failed`, `init-refused`, `import-path`, `import-done`, `import-done-failed`, `pricing-rates`, `pricing-done`, `pricing-done-failed`, `export-done`, `export-done-failed`, `resume-picker`, `resume-restore`, `run-launch`, `run-launch-stacked`, `run-launch-secret`, `create`, `library`, `author`, `skills`, `notes`, `mcp`, `first-run-setup`, `popup`, `popup-populated`, `popup-selected-row`, `unreadable-run-card`, `native-popup-select`, `native-popup-text`, `native-popup-password`, `native-popup-busy`, `native-popup-chord`, `native-popup-picker`, `native-popup-done`
- chat (62) `resume`, `skills`, `undo`, `create`, `author`, `library`, `mcp`, `notes`, `queue`, `attachment`, `dock`, `activity`, `idle`, `running-turn`, `palette`, `settings-models`, `settings-models-apply`, `permissions-list`, `permissions-armed`, `permissions-empty`, `mode-confirm`, `mode-done`, `rename`, `approval-file-edit`, `web-review`, `approval-command`, `question-card`, `continue-checkpoint`, `instruction-consent`, `model-review`, `project-review`, `report-context`, `full-view`, `details-list`, `details-view`, `mention`, `reverse-search`, `reasoning-panel`, `popup`, `popup-rich`, `doctor-checks`, `doctor-line`, `doctor-done`, `report-agent`, `report-cost`, `report-cost-held`, `report-cost-release`, `report-cost-done`, `report-cost-loading`, `report-cost-error`, `report-workflows`, `report-workflows-empty`, `report-workflows-loading`, `report-workflows-error`, `report-help`, `export-confirm`, `settings-effort`, `settings-operator`, `settings-form`, `settings-effect`, `settings-mode`, `settings-mode-use`
- standalone-chat (61) `skills`, `undo`, `create`, `author`, `library`, `mcp`, `notes`, `queue`, `attachment`, `dock`, `activity`, `idle`, `running-turn`, `palette`, `settings-models`, `settings-models-apply`, `permissions-list`, `permissions-armed`, `permissions-empty`, `mode-confirm`, `mode-done`, `rename`, `approval-file-edit`, `web-review`, `approval-command`, `question-card`, `continue-checkpoint`, `instruction-consent`, `model-review`, `project-review`, `report-context`, `full-view`, `details-list`, `details-view`, `mention`, `reverse-search`, `reasoning-panel`, `popup`, `popup-rich`, `doctor-checks`, `doctor-line`, `doctor-done`, `report-agent`, `report-cost`, `report-cost-held`, `report-cost-release`, `report-cost-done`, `report-cost-loading`, `report-cost-error`, `report-workflows`, `report-workflows-empty`, `report-workflows-loading`, `report-workflows-error`, `report-help`, `export-confirm`, `settings-effort`, `settings-operator`, `settings-form`, `settings-effect`, `settings-mode`, `settings-mode-use`
- run-app (1) `live`

## Integrated journeys

Use the full [Q steps and exit evidence](../../../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys), including the combined checks after the table. Record both supported steps and missing variants.

| ID | Journey | Primary evidence to inspect |
|---|---|---|
| Q01 | First entry | T01–02 |
| Q02 | Unsent work | C14 |
| Q03 | Decisions | T13/W10 |
| Q04 | Nine workers | C17 |
| Q05 | Report | C13 |
| Q06 | Reuse | C17 |
| Q07 | Access | I10 |
| Q08 | Servers | I07–08 |
| Q09 | Return | T03/C03 |
| Q10 | Plain shell | W03–04 |
| Q11 | Command or MCP | C08 |
| Q12 | Activity | C17 |
| Q13 | Live model choice | C17 |
| Q14 | Older chats | C21 |
| Q15 | Chat removal | T14 |
| Q16 | Usage | C18 |
| Q17 | Budget | C18 |
| Q18 | Diagnose mode | T15 |
| Q19 | Privacy, stop and storage | I12 |
| Q20 | Live choices | C19 |
| Q21 | Adaptive team | C19 |
| Q22 | Live control | C19 |
| Q23 | Repair | C19 |
| Q24 | Join and usage | C19 |
| Q25 | Reuse and rollback | C19 |
| Q26 | Return to a child | C20 |
| Q27 | Workflow reviewer | C20 |
| Q28 | Choice and races | C20 |
| Q29 | Context limits | C20 |
| Q30 | Edit and find | C21 |
| Q31 | Persistence and export | C21 |
| Q32 | Title selection | C22 |
| Q33 | Request and settlement | C22 |

C21 and C22 include `H1`, `H2`, `H3`, `H4`, `H5`, `H6`, `M1`, `M2`, `M3`, `M4`, `M5`, `M6` from the [title review controls](../../../roadmap/phases/mvp-12/verification.md#title-review-controls). R09 uses all 18 [participant prompts](../../../roadmap/phases/mvp-12/verification.md#participant-protocol).

## Web and network MCP

I09–11 and R11 use [the full actions, qualification constraints and exit evidence](../../../roadmap/phases/mvp-7/qualification.md).

- WEB01 · Default
- WEB02 · 13a
- WEB03 · 13b
- WEB04 · 13c
- WEB05 · Editing
- WEB06 · Search setup
- WEB07 · Search call
- WEB08 · Page
- WEB09 · Policy
- WEB10 · Session boundary
- WEB11 · MCP gate
- WEB12 · MCP use
- WEB13 · MCP change
- WEB14 · Privacy
- WEB15 · Interrupt
- WEB16 · Platform and package
- WEB17 · Concurrent Web change
- WEB18 · Model recipient change
- WEB19 · No account
- WEB20 · Paid boundary
- WEB21 · Guided projection
- WEB22 · Setup interrupted
- WEB23 · Evidence pressure
- WEB24 · Recipient drift

## Windows and cross-platform checks

R08 inherits each [Windows runbook](../../../runbooks/windows-interrupt-evidence.md) action and oracle, including the separate Settings and signal sections. All rows require their stated physical hosts.

`WIN01`, `WIN02`, `WIN03`, `WIN04`, `WIN05`, `WIN06`, `WIN07`, `WIN08`, `WIN09`, `WIN10`, `WIN11`, `WIN12`, `WIN13`, `WIN14`, `WIN15`, `WIN16`, `WIN17`, `WIN18`, `WIN19`, `WIN20`, `WIN21`, `WIN22`, `WIN23`, `WIN24`, `WIN25`, `WIN26`, `WIN27`, `WIN28`, `WIN29`, `WIN30`, `WIN31`, `WIN32`, `WIN33`, `WIN34`, `WIN35`, `WIN36`, `WIN37`, `WIN38`, `WIN39`, `WIN40`, `WIN41`, `WIN42`, `WIN43`, `WIN44`, `WIN45`, `WIN46`, `WIN47`, `WIN48`, `WIN49`, `WIN50`, `WIN51`, `WIN52`, `WIN53`, `WIN54`, `WIN55`, `WIN56`, `WIN57`, `WIN58`, `WIN59`, `WIN60`, `WIN61`, `WIN62`, `WIN63`, `WIN64`, `WIN65`, `WIN66`, `WIN67`, `WIN68`.

Also require [macOS metadata](../../../runbooks/verify-macos-write-metadata.md) and the [native targets](../../../../tools/native-fs/README.md).

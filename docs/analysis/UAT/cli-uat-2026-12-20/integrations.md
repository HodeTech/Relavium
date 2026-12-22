# Connections, permissions and provider acceptance

- **Date** 2026-12-20
- **Build** Development `fb1663642`, macOS 27.0.1 arm64, Node 22.23.1
- **Contract** [I01–I14 and expected results](cases.md#i--connections-and-effective-access) · [Shell commands](../../../reference/cli/commands.md)

Each command launched the compiled CLI in a separate Node process with a disposable home and no inherited provider credentials. The macOS user directory and keyring were substituted at process startup. The keyring double stored a presence bit for one known fixture and rejected unexpected writes. Only the built-in catalog update used its public service. A [separate Devstral trial](local-model.md) used a real locally installed model. Provider requests stayed on loopback or used recorded responses. The surrounding shell and SQLite were real.

| ID | Result | Evidence and limits |
|---|---|---|
| I01 | PASS | An empty list returned zero records. Registering OpenAI twice left one record. The no-key verification returned one row with no key. Migrated fixture custody was present, then absent after remove-key, then present after a fresh set-key. The legacy list reports the stored reference independently of a locked store or an environment source. In a separate fresh home the scripted SDK recipient distinguished synthetic sources by label. No key, a locked store alone and a removed key alone each returned 2 with zero calls. Either environment name alone worked. Stored won twice and with either environment source present. When locked or removed, the configured operator environment worked. Each successful trial sent once. No fixture value appeared in stdout, stderr or history. Native keyring access and its physical prompt remain unqualified. |
| I02 | PASS | Imported the same definition twice, both at revision 1. Disable without confirmation returned 2. With --force the custom provider became disabled at lifecycle revision 1. A fresh process re-enabled its current reviewed route at revision 2. On another profile a model edit made the earlier review stale. Enable then returned needs_review. Forced removal appeared as removed in explain. Fresh listings showed enabled, disabled, unchanged disabled after an unreviewed enable, then removed. A second removal returned 0 at the same revision. For a missing ID, explain returned draft_not_found. Disable, enable and remove each returned 2 with missing. Native lifecycle calls returned invalid_provider for imported-only commands. |
| I03 | PASS | Generated a TOML draft, filled a loopback OpenAI chat declaration and validated, imported, exported to YAML and revalidated with equal definition digest. Rebind refused an absent binding policy, then accepted the exact private operator policy. An unknown field failed. A stale replacement conflicted. Current replaceVersion accepted a label change and the previous approval then refused with binding_policy_mismatch. |
| I04 | PASS | The synthetic server counted exactly two GET requests to /v1/models across test and refresh and one POST to /v1/chat/completions for the explicitly selected probe. The CLI showed the possible charge. An undeclared model returned 2 without an additional send. Two subsequent explicit streaming chats each made one POST. On the first fixture the receiver could not parse chunked uploads. The CLI reported outcome_unknown with no automatic repeat. A fresh corrected fixture produced the counts above. |
| I05 | FAIL | Manual declaration, explanation, alias, favorite, unfavorite, hide, show, pricing at 3 and 9 USD per million tokens, clearing and default inheritance succeeded. A confirmed, working local deployment could not be selected as a project or user default. See [finding F01](findings.md#f01--a-working-local-model-cannot-be-saved-as-the-default-on-macos). |
| I06 | PASS | A fresh status gave partial, empty, shipped_seed. No installed catalog could be verified or exported. After explicit public update, status and verify reported setup, verified and 138 deployments. Diff worked. Pin selected pinned_generation and unpin cleared it. Export wrote 36,604 bytes. A second home imported and verified the same release. Importing an empty object failed with verification_failed and verification still reported all 138. |
| I07 | PASS | A local stdio fixture recorded no process on registration, two project listings or refused discovery. An explicit exact invocation digest produced one process, initialize, initialized and tools/list with 12 tools, none skipped or called. The cache was reported. The next invocation required consent again. |
| I08 | PASS | A new project attachment in a pipe refused with interactive_approval_required before spawn. Detach of the absent attachment reported attachment_unknown. Disable, stale enable rejection, fresh enable, edit and removal all matched the previewed revisions. Cached state was retired. A changed declaration rejected the former digest. In a fresh project, the default Enter action canceled after discovery. A separate 110×32 terminal approval attached exactly the two requested tools of twelve. The second project still had none. A repeat in a pipe returned 0 without discovery. Detach with the current revision returned 0, replay returned 2 with revision_changed and the list was empty. These two interactive checks started exactly two processes with zero tool calls. |
| I09 | PARTIAL | Fresh dry-run and conditional writes accepted HTTPS, SSE and explicitly allowed local WebSocket. Remote WebSocket was refused. Listing showed three registrations with no traffic to those endpoints. The [Web and MCP ledger](web.md) adds two-tool attachment, schema drift and withdrawal. Live recipient behaviour is unqualified. See the guidance gap in [F08](findings.md#f08--unsupported-remote-websocket-gives-no-specific-remedy). |
| I10 | PARTIAL | The [controlled Web suite](web.md) covered reviewed calls and evidence across both hosts. Production recipient, multilingual quality and physical trials remain separate. |
| I11 | PARTIAL | The [Web controls](web.md) exercised access withdrawal, Auto and caps. A real free allowance and a billed service were not exercised. |
| I12 | PASS | The [terminal run](terminal.md) started local recording, triggered a second-project failure and verified stop. The [extended trial](diagnostics.md) compared 28 scripts and concurrent writers. It checked folder failure, rotation, quota and a 271-byte report. Eight diagnostic suites passed 92 tests on this revision. Physical disk exhaustion, multiple real hosts and a participant's understanding of support export remain unverified. |
| I13 | PASS | Empty list returned 0, withdrawing a nonexistent index returned 2 with a remedy, and revoke-all reported removed false. Live session withdrawal was exercised in [C08](conversation.md). The permission command and command-grant suites passed 52 and 78 tests. The [additional terminal trials](permissions.md) exercised exact command and device withdrawal across projects, three legacy records, Auto withdrawal and an unavailable confinement state. Native key deletion and active confinement remain unqualified. |
| I14 | PARTIAL | The initial workspace run passed 3,140 LLM tests in 86 files with 11 skipped. The scripted OpenAI protocol, usage tests and [real local model](local-model.md) cover only their stated recipients. No inference service was billed and no live conformance result is claimed. |

## Reproduction details

The local provider fixture follows [the route discovery test](../../../../apps/cli/src/commands/provider-route-discovery.test.ts). Use a temporary keyless OpenAI-compatible server with a model named `uat-model`, 65,536 context and 4,096 output tokens, local execution, streaming and tools. Enable discovery. Save a private operator policy outside the project with the exact route and definition returned by `provider explain`, no credential and bind, discover, probe and generate operations. Keep the same policy selected through RELAVIUM_PROVIDER_BINDING_POLICY. Launch each command in a new process.

For MCP, supply a disposable stdio server responding to initialize and listing twelve empty-input tools. Count starts and methods separately. Use `mcp add demo --transport stdio --command <node> --arg <fixture> --if-revision absent` in a fresh profile. Use `mcp test demo --json` to obtain the current review digest and repeat with `--allow-mcp-stdio <digest>`. For each subsequent mutation use its own dry run and --if-revision, with --force on remove. Check a second project's list and the program counter between transitions.

## Adapter replay and provider journeys

An independent `pnpm --dir packages/llm exec vitest run --maxWorkers=2 --minWorkers=1 --reporter=json` replay matched all 3,140 passes and 11 skipped tests. Counts below are overlapping evidence with the workspace gate. The [conformance harness](../../../../packages/llm/src/conformance/README.md) and [testing standard](../../../standards/testing.md#per-provider-conformance-tests) distinguish recorded exchanges from live service checks.

| Shared scenarios | Passed | Skipped and reason |
|---|---:|---|
| Anthropic | 14 | Image generation fixture absent and live text off |
| OpenAI | 14 | Reasoning stream fixture absent and live text off |
| Gemini | 15 | Live text off |
| DeepSeek | 14 | Image generation fixture absent and live text off |
| Effort | 1 | Four live model tier checks off |

The installed SDK exchange tests passed 32 cases, usage evidence 62, fallback chain 188, overflow 40, reasoning wire 35, Anthropic caching 8, OpenAI Responses 117 and profiled chat 144. Do not add those figures to the release total. A provider family without an applicable fixture cannot inherit a pass from another provider.

The [16 provider execution journeys](../../../roadmap/phases/mvp-9/provider-model-journeys.md#execution-and-recovery-tests) extend I01–I14. Each row below names this run's strongest evidence and what remains. Unmeasured permutations in the linked protocol remain open.

| Journey | Controlled evidence | Required follow-up |
|---|---|---|
| First use and shell | I01–04, T01, T11, C01 | All real starter accounts, curated and HTTPS setup |
| Identity and scope | I05 and F01. The same default succeeds in Linux | Both scopes on macOS, collisions and retired routes |
| Account and rotation | I01, I04, R04 | Real listings, rotation, quota and pagination |
| Request control | C01, C07, C15 and reasoning wire | Full recipient and effort matrix, including Terra |
| Agent and MCP tools | I07–09, C05–09 | Coexistence on every supported account and mode |
| Switch and resume | C02, C15, C20 and F11 | Switch with pending input and recovery after withdrawal |
| Context and caching | C15, C23 and cache replay | Cross-route windows and automatic thresholds together |
| Draft, reviewer and sample | [C16 extension](authoring.md) | Delivery after qualification changes and actual account policy |
| Delegation | C17–20 | Live effort, selection changes and control over running work |
| Workflow from chat | C16, C19 | Complete combined journey under each charge policy |
| Workflow and fallback | W07, W14–16, fallback tests | Actual secondary route and provider cooldown |
| Retry and stream failure | I04, W14, C23 | Loss and cancellation at each live transport boundary |
| Export, import and resume | C03, C21, W13 | Ambiguous or missing deployment after cross-account import |
| Billing and recovery | C18, W15–16 | Mixed actual recipient prices and uncertain settlement |
| Media and auxiliary work | W17, C22 | Real asynchronous job, polling, cancellation and restart |
| Catalog change | I06 | Revocation or expiry while a request is paused or active |

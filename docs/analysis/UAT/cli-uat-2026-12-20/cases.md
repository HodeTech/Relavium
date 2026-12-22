# CLI user acceptance cases

[Plan and common variants](plan.md) · [Source inventory](inventory.md). Run each numbered row independently except where it explicitly continues a preceding fixture. A vertical sequence in one row is conjunctive. The MVP-A column links back to the [acceptance register](../../../roadmap/phases/phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04). A dash denotes standing product behaviour.

## W · Workflow author and CI operator

Use [workflow YAML](../../../reference/contracts/workflow-yaml-spec.md), [node behaviour](../../../reference/shared-core/node-types.md), [shell](../../../reference/cli/commands.md) and [regression fixtures](../../../reference/cli/regression-harness.md).

| ID | MVP-A | Setup and action | Required observation |
|---|---|---|---|
| W01 | 18,19 | Initialize an empty project, repeat with a user file, try at temporary home, inspect the starter catalog | Report created paths accurately, no clobber, safe refusal at home, three expected directories, check starters through C16 |
| W02 | 1,2 | Run the public example with Ada and 3, repeat with Unicode and zero, inspect human logs by copied ID | Correct greeting, double, unique ID and matching history |
| W03 | 1,35 | Repeat via pipe, quiet and JSON, compare stdout, stderr, ordering and exit to the shell contract | Parseable events, stable run ID, ordered sequenceNumber and one terminal event, no diagnostic mixed into data |
| W04 | 35 | Omit inputs, give a wrong type, unknown key, typo, duplicate and nonexistent file | Invalid input, duplicate key and unknown input must give actionable usage errors, no started work on refusal |
| W05 | — | Try malformed YAML, duplicate IDs, cycle, missing edge target, unsupported version, reserved node and extra key | Actionable validation failure without execution |
| W06 | — | Run both condition branches with transform and output, then a failing expression | Only selected branch contributes, failure identifies node and no false success |
| W07 | — | Run parallel with reversed completion and first, concat, object merge and custom joins | Values follow declared order and strategy, no duplicated effects |
| W08 | — | Attempt loop, subworkflow, direct tool, best_of_n, invalid parallel membership and unsupported timeout action in v1.0 | Reject reserved and invalid shapes before dispatch |
| W09 | 35 | Pause an approval workflow headless, list pending, approve in a new process, repeat answer | Exit 3 on pause, one legitimate continuation and no replay |
| W10 | 35 | Reject approval, answer input with 0042, exercise review and two parallel gates | Exact answer and branch, only intended gate consumed, pending siblings visible |
| W11 | — | Use synthetic input via run --secret-inputs-stdin and gate --secret-stdin, missing/wrong input and gate restart | No secret in public output or history, require resupply when needed, reject unsupported source |
| W12 | 1,2 | Compare list, status, logs, failed filter and follow on running, failed, parked and finished IDs | Correct identity, output, error scope, end-of-stream and diagnostics |
| W13 | — | Create each kind in terminal, cancel and try non-TTY. Import and export both, test invalid and same/cross-kind conflicts with --force | Cancel 0 with no writes, wizard pipe 2, force only same kind, usable round-trip |
| W14 | — | Exercise retries, timeout, cancellation and pause with concurrent work in controlled executor | Bounded attempts, settled siblings and truthful terminal result |
| W15 | — | Race two resumes, stale contract, interrupted append, unreadable log, unresolved effect and receipt | One owner, no replay, recoverable diagnostics for exits 5–9 per contract |
| W16 | 39 | Run budget stop, resume, refusal and repeat under lower or unknown allowance | No unapproved execution, durable receipts and no double charge |
| W17 | — | Supply valid, missing and oversized media, then prune eligible and retained temporaries | Bounded handling, correct counts and no referenced file removed |
| W18 | 17,35 | Run a saved agent with controlled input, then missing reference, model and no TTY | Correct result or actionable refusal with no hanging prompt |

## T · Home and terminal operator

Use [Home](../../../reference/cli/home.md), [surface language](../../../reference/cli/surface-language.md), [accessibility](../../../reference/cli/accessibility.md), [settings](../../../reference/cli/settings.md) and [chat](../../../reference/cli/chat-session.md). Exercise with a real built PTY and use mounted cases for secondary evidence.

| ID | MVP-A | Setup and action | Required observation |
|---|---|---|---|
| T01 | 5,19,33 | Fresh Home at 80×24, run reviewed sample, change name then number, repeat inline and via /workflows with invalid definitions | Correct independent results, no key, provider call or saved run |
| T02 | 5,28 | Back out of sample and connection, reopen, skip setup and restart, vary unavailable history and found unapproved key | Esc backs one step, dwell respected, no accidental save or setup loop |
| T03 | 24,25 | Seed a parked run, session and second project, use Down and Up and resume filter | Attention first, retained draft, correct project and stable selected identity |
| T04 | 29 | Inspect slash palette, help, typo and unavailable entry, open and close each Home popup | Intent order, helpful reason, harmless default, exit last, correct return focus |
| T05 | 18,28 | Use /init, /import, /agents and /workflows on empty and populated roots | Review targets and cancellation, created items visible in the same directory |
| T06 | 1,2,24 | Launch from Home, open Runs Active and History, answer gate, inspect details and run again, change reviewed file, attempt duplicate launch, park behind chat, review exit | One executing leg, correct ID and output, second distinct run after confirmation |
| T07 | 12,31 | Resize below minimum and back with mixed-width draft, paste and @ file, test Esc and Ctrl+C | No accidental submit, loss or stuck raw terminal, exit semantics match host |
| T08 | 28,31 | Inspect each registered surface and driver entry, plain glyphs, no colour, narrow and wide | No unclassified or stale placement, key labels readable, selection and wait state clear |
| T09 | 13,33 | Select mode, cancel default change, save and restart, test stale and current Auto acceptance | Active and persisted choices distinguished, no silent escalation |
| T10 | 34 | Visit every Settings section, change then discard a limit, save, remove, race file change | Correct scope, source and range, no stale rewrite or unrelated edit |
| T11 | 34 | Open quick doctor, inspect /permissions, providers, models, pricing and MCP without credentials | Offline browsing, truthful status, deep checks gated, draft remains |
| T12 | 31 | Exercise inline and alternate scrollback, long markdown, tables, code, mouse-off, keyboard paging | Legible wrapped content, retained position and no repeated inline idle updates |
| T13 | 33 | Open native text, select and masked prompts, resize and send early or held keys | Mask cleared on resize, no unintended decisions, legends and focus match state |
| T14 | 38 | Review, cancel, archive selected chats, runs and Activity, restart and restore one of each | Only eligible reviewed items move, identities survive, replay refused |
| T15 | 40 | Enable Diagnose in isolated Settings, cause a known failure and stop, inspect local report | Clear state, local classified record, no private content, later failures excluded |
| T16 | 12,30 | Compare Home exit, hosted back and standalone exit, Ctrl+C while busy then idle, EOF | Correct disposition, resume hint where owed, shell restored |

## C · Conversation, tools and teams

Use [session](../../../reference/contracts/agent-session-spec.md), [command policy](../../../reference/cli/command-permissions.md), [delegation](../../../reference/contracts/delegation-io.md), [authoring](../../../roadmap/phases/mvp-6.md) and [MVP-12](../../../roadmap/phases/mvp-12/verification.md). Use synthetic, counted requests and a local scripted adapter only. Run linked steps in the same project and session.

| ID | MVP-A | Setup and action | Required observation |
|---|---|---|---|
| C01 | 4,5,17 | Start without a provider, then connect to a disposable local model and send one-shot text and JSON | Actionable setup or single intended answer, no hidden retry or prompt |
| C02 | 17,30 | Start chat, two turns, exit, list, resume in new process, ask for the prior fixture value, resume from another project and recheck grants | Correct session, ordered context and result, exit 4 for chat exit |
| C03 | 3 | Export that session, inspect metadata and agent references, repeat into existing target and try cancel | Correct directory, useful scaffold, no silent clobber or extra send |
| C04 | 7,11 | Force streaming, interrupted reply, correction, limit checkpoint, continue and restart | No phantom completed text, bounded attempts, marker and resumed context correct |
| C05 | 8,9,14 | Read a range, search, find, inspect long output, unavailable path and details | Range and spill accurate, failed rows truthful, no false positive receipt |
| C06 | 8,10,14 | Propose a file change, inspect diff, deny with reason then allow fresh review | Zero denied writes, visible reason on next turn, exact approved result with metadata preserved |
| C07 | 10,13 | Repeat an edit in Plan, Ask, Accept edits and Auto, test a protected target | Mode-specific effect and clear refusal when required |
| C08 | 15,36 | Run a harmless command, deny, allow once, grant session, withdraw and repeat after edit | Scope and count correct, suspension after change, no silent alternate tool |
| C09 | 33 | Ask a structured question, choose, supply own answer, skip and resume | Answer preserved only as intended, no execution permission inferred |
| C10 | 16 | Compare new and changed AGENTS, scoped rule and global advice with trust and memory disabled | Applicable consent and source labels, no extra authority or unintended persistence |
| C11 | 16 | Add project and global notes, review proposal, edit, export, reject overwrite and remove | Scope and content correct through restart, no unrelated project exposure |
| C12 | 16 | Discover built-in, global and local skill, import, resolve collision, open and request a script | Only chosen body loaded, changes reviewed, script subject to mode |
| C13 | 14 | Edit, move, undo, repeat after external change, recover a missing parent and exhaust corrections | Correct pre-image or safe refusal, one effect after correction |
| C14 | 31 | Exercise multiline and Ctrl+R, remove an @ chip, compare interactive ! and literal headless @ and !, queue messages and file during a slow response, recall, stop, discard and resume | Correct order and attachment checks, no unintended answer or loss |
| C15 | 7,31 | Inspect context, compact, trim, clear, scrollback, copy, edit, switch effort and model | Accurate controls and retained limits, restricted data stays restricted, confirmation before loss |
| C16 | 3,19 | Draft an agent and workflow, validate, revise, test with sample, inspect built-in, project and personal library, check 64 references and long review, compare draft, inline, saved and refused agent save | Reviewed artifacts, private test separated from saved run, no launch on decline |
| C17 | 32,37 | Contrast Auto independent perspectives, launch catalog and ephemeral workers, nest and relay questions, inspect dock and Activity, attach result | Task and recipient identity, counts and automatic delivery match Q04, Q06, Q12 and Q13 |
| C18 | 39 | Compare known, missing and mixed prices, nested usage, retries, token stop and resumed balance | Q16–17 totals match disjoint receipts, no invented free use or double spend |
| C19 | 41 | Run controlled adaptive team through Q20–25 with partial failure and selective repair | Chosen recipients, one replacement, no rerun of completed work, explicit gaps |
| C20 | 42 | Return to same agent and compare fresh review, context expiry and restart | Q26–29 correct reuse, independent check and history boundaries |
| C21 | 25,38,43 | Find older duplicate names, rename offline, restart, filter, compare exports and restored chat | Q14–15 and Q30–31 stable identity and no model request on local rename |
| C22 | 43 | Compare automatic title Off and On, delay result, rename manually, settle usage | Q32–33 manual choice wins, selected recipient and accounting accurate |
| C23 | 31,35 | Compare hosted, standalone and one-shot tool failure, model error, no answer and stop. Check [local capacity](../../../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md) on no-charge follow-up after refusal, size ceiling, saturated queue cancellation and withdrawal | Truthful diagnostic, correct exit and no duplicated effect |

## I · Connections and effective access

Follow [providers](../../../reference/cli/provider-and-model-management.md), [MCP](../../../reference/cli/mcp-management.md), [Web cases](../../../roadmap/phases/mvp-7/qualification.md) and [diagnostics](../../../reference/cli/diagnose-mode.md). Distinguish offline inspection from active probes.

| ID | MVP-A | Setup and action | Required observation |
|---|---|---|---|
| I01 | 4,6,20,26,27 | Compare empty, environment, stored, unavailable and removed key on a controlled adapter, repeat selection | Correct source and default, no value displayed or hidden generation |
| I02 | 20,26 | Add, repeat, list, inspect, disable, enable and remove a disposable provider | Intent confirmed, state survives restart, clear conflict and missing-target behaviour |
| I03 | 26,34 | Create definition, validate, import, export, edit and rebind, try invalid config | No partial change, receiver and profile explicit, prior binding protected |
| I04 | 4,7 | Exercise controlled discovery, check, refresh, probe and unavailable model | Per-operation charge visibility, cached evidence and recovery without surprise generation |
| I05 | 34 | List, explain, add manual model, alias, favorite, hide, show, set default and price | Opaque ID and effort preserved, exact preference scope, no route confusion |
| I06 | 34 | Read packaged catalog offline, verify, export, diff, import and pin/unpin in temporary store | Valid identity and stable selection, invalid candidate refused, no silent update |
| I07 | 21 | Register synthetic stdio server, list, test with and without consent, inspect tools | No process on register or passive browse, only intended discovery, count matches |
| I08 | 21,34 | Attach selected tool, change descriptor, detach, disable, enable and remove, compare second project | No implied execution permission, stale or disabled use refused |
| I09 | 21,34 | Review HTTP, SSE and WebSocket fixture registration, secrets, endpoint change and withdrawal | Per-transport policy, separate custody and no stale use per Web 11–13 |
| I10 | 34 | Exercise reviewed search and page, denied request, empty result, multilingual sources and interruption | Bounded evidence, origin and no extra send per Web 01–10 and 14–18 |
| I11 | 34 | Compare optional limits, account-free setup, exhausted allowance, stale recipient and Auto v6 | Earlier evidence retained, no silent charge or alternate route per Web 19–24 |
| I12 | 40 | Compare recording Off, On and unavailable storage, two projects, writers, stop, rotation and quota | Q18–19 no changed script output, content-free incident and correct scope |
| I13 | 15,34 | List and withdraw exact command and device permissions, inspect unavailable confinement | No accidental access, stale decisions remain closed, platform capability truthful |
| I14 | 4,7,39 | Replay each adapter family for normal, stream, retry, fallback, effort, cache and usage | Correct receiver, bounded retry, classified failure and cost, no vendor detail crossing seam |

## R · Release engineering, usability and documentation

| ID | MVP-A | Setup and action | Required observation |
|---|---|---|---|
| R01 | 23 | Verify source identity, build production entry, compare bare stdin/stdout pipe, --json and CI true, false and 0, inspect help, version and discovery for every path | All listed commands reachable, groups and aliases consistent, identity recorded |
| R02 | 23 | Run workspace lint, types, isolation, tests, tools, smoke and enforced coverage | Green per gate, note skips and exact failures, line and branch results per package |
| R03 | 23 | Check native inventory, release guard, Node break and changelog, candidate version, CI, package/map smoke, trusted tag controls, provenance, 2FA and job-only credential scope from release evidence | Valid eight-target artifact and policy evidence before trusted release |
| R04 | 22 | Create a populated 0.1.1 profile with migrations 0000–0004, config and test keychain, upgrade a copy, inspect migration, rerun and older reader | Preserved sessions, runs, config and identities, no duplicated effect or renewed authority |
| R05 | 19,23 | Test normal isolated install from verified tarball, bootstrap, sample, chat, native write and uninstall | Same artifact throughout, no workspace dependency, preserved operator data |
| R06 | 19,23 | Build and check both guide editions, anchors, website Docs, keyboard search, mobile and language switching | Matching topics, working links and examples, no clipping or dead navigation |
| R07 | 19,23 | Run local site playground, swap model, check YAML, installation copy, failure and no-JS paths | Scripted demo and accurate version-specific advice, no real model activity |
| R08 | 12,31 | Execute all Windows rows, additional Settings trials, Linux and macOS terminal and metadata runbooks | Terminal-specific outcomes and native file properties per target, no inferred portability |
| R09 | 31,33 | Execute participant and accessibility protocols with qualified users and devices | Per-task times, anonymous denominators and error counts meet protocol |
| R10 | 31,34 | Measure startup, idle and warm interactions on candidate and baseline, repeat under load | Matched performance table and regressions investigated per display protocol |
| R11 | 21,34 | Qualify the selected production Web route and manual three-provider turn and service accounts by provider, language and tool | Live evidence meets Web and provider gates without switching route |
| R12 | 23 | Reconcile ADRs, acceptance owners, D64, historical obligations and rollback before signing | No undisposed required gate, no stale sign-off or unowned failure |

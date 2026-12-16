# Provider and model journeys and qualification

> Target experience and acceptance criteria · Revision 2 · 2026-12-12

[Redesign and delivery order](provider-model-redesign.md) · [Evidence](provider-model-evidence.md) ·
[CLI experience](../../../reference/cli/provider-and-model-management.md) ·
[Required acceptance](../mvp-9.md#acceptance-and-evidence)

A person should be able to answer three questions without knowing the
[provider](../../../glossary.md#providers--tools) API. Can I use this for my
task? Who receives my work and what can they charge? If something changes,
what can I do next? Keep the answers in the existing Home, chat and scripting
surfaces. [ADR-0212](../../../decisions/0212-preserve-operator-intent-across-provider-refreshes.md)
records the target changes to first use and selection. The current CLI
reference remains authoritative until the corresponding behavior ships.

## Connect and choose

### First use

1. **Start locally.** Open Home immediately. With no usable selection, offer
   `Connect a provider` and `Connect a local server`. Keep existing offline
   workflows accessible. A saved connection needing repair should reopen at
   the relevant action instead of starting onboarding again.
2. **Find the provider.** Search one directory, with usable setup first and
   browse-only entries clearly identified. Show available tasks before
   requesting a key. Preserve a route that only supports listing when the
   user explicitly wants that operation. An unsupported profile shows the
   missing driver or evidence before anyone enters a credential.
3. **Review the destination.** For a curated entry, prefill the candidate.
   When routes differ, label them by the tasks they support and disclose
   the effective destination, protocol, auth kind and applicable account
   scope. Advanced options lead to manual HTTPS, import, reviewed intranet
   or explicit loopback setup. Never scan for a local server on ordinary open.
4. **Connect.** Show where credentials will be kept and which operations
   are authorized. Reuse the existing private input owner and explicit
   host confirmation. Save an approved binding without an automatic
   generation. A permitted account list can verify access to that list.
   Show `Saved · access unchecked` if it has not been checked. A draft,
   a binding, a listed model and a successful generation are separate facts.
   On a platform without qualified custody, offer offline review and the
   supported operator provisioning path before showing any key field.
5. **Choose a first model.** Filter by the intended task and expose the first
   qualified starter, its basis and scope. State when a model can only chat
   without tools. Do not displace a saved default while adding a provider.
   Return to the draft message with its text intact. The first actual request
   follows current destination, workspace, tool and spending checks.
6. **Reopen.** Show current selection, its origin and relevant status from
   local data. A subsequent refresh can update facts in place. It cannot
   change the selected model or steal keyboard focus.

Keep user-initiated flows in popups and system questions in sheets under
the [surface language](../../../reference/cli/surface-language.md). Preserve
keyboard operation, back and cancel, time spent waiting, inline rendering
and bounded untrusted labels. One action should return to the interrupted
task without repeating a successful step.

### Connection checks and billing

**H5.** Default to the shortest useful route. When one choice qualifies,
show its receiver, supported task, scope and cost status beside `Start chat`.
Return to the composed message. Only the person's send initiates inference.
A missing list is not a reason to run a synthetic generation. A person
may instead request `Test this model` with the exact target visible.
The first real answer also supplies evidence for its own tested scope.

| Operation | What runs | What the user can conclude |
|---|---|---|
| Save, reconnect or replace | Save only after confirmation. Stage a replacement independently. Check what currently owns the connection before committing the swap. | Show saved, inactive or changed. Preserve the old working binding on cancellation or failed replacement. Saving alone supplies no model proof. |
| Discover models, inspect account or run a custom `provider test` | Only the approved read for the selected account and route. Keep unsupported and failed reads visible. | A complete list can constrain the models it covers. A billing observation is separate. |
| `Test this model`, native `provider test` or custom `provider probe` | One deliberate bounded test on the selected binding and model. Show receiver, protocol, model, operation, bounds and possible charge first. Disable fallback and implicit retries. | Show the tested scope and usage. A starter denied on Chat Completions does not rule out a qualified Responses model. |
| `provider list --verify` or `/doctor --deep` | Separate non-generating checks from generation checks. Show the affected targets and number of potentially paid checks before any interactive batch. A script needs explicit authorization for the exact paid scope. | Return checked, skipped, unsupported or failed per target. An ordinary list, Home open, account refresh or offline explanation starts zero generations. |

Use the [command contract](../../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands)
for scripted changes. Version a change to legacy verification semantics
before switching a writer. Never silently turn a legacy flag into broader
paid consent. Keep masked input, resize handling and cancellation. A
replacement test can run only after the new binding is committed and
active. A draft, staged credential or unsaved buffer permits no generation.
A failed swap keeps the original binding and starts no diagnostic.

Every paid check has its own [accounting owner](provider-model-execution.md#one-disposition-per-send).
If a cap cannot be enforced, explain the missing evidence before the
test. Eligible uncapped use needs no extra spending confirmation. A
timeout after possible dispatch leaves a visible uncertain check in Usage.
A subsequent failed default write or later rotation cannot lose that record. Give
`Review activity` priority over starting another test. If a saved
connection's read failed, retry that read without repeating the save.

**Acceptance.** Cancel before saving and after saving. Verify that
the previous default survives both. Refuse the starter, qualify another
model and send a real task once. Verify zero generations on the read-only
paths, one on an authorized single test, separate receipts in a batch,
no replay after lost acknowledgement and surviving history after removal.

### A first answer and the next morning

Consider a person who has already typed a question, with one eligible
connection after setup. The example is a synthetic fixture with approved
text and tool support, no local cap and no confirmed charge.

```text
Connected    Example AI
Model        Atlas    Chat with tools
Sends to     Example AI    api.example.com    Responses
Billing      Provider managed    Final charge unknown
Use for      This chat

Start chat     Choose another model     Details
```

Environment-key adoption is a separate consent and configuration
operation. Test acceptance, deferral and cancellation against existing
project and global defaults. Compare the actual configuration diff and
contacted services. Neither starting a chat nor skipping setup implies
environment consent.

`Start chat` restores the draft with the selected model in the composer.
It does not submit the draft or assign a permanent default. Show any
required workspace or tool decision at the operation that needs it.
After the first answer, Usage shows what was observed and what remains
unknown. If an authorized fallback answered, show the actual receiver
and reason in Activity. The next turn still starts from the selected
primary. Reopening tomorrow restores the choice and restrictions from
local state. A new chat uses its own defaults. If an account check is
slow, the person can still inspect the selection and edit the draft.

### Daily selection

A compact row identifies the model and receiver. A route qualifier becomes
prominent when another route has the same ID or a protocol matters to the
task. Provide details on demand. This illustration assumes a synthetic
account and deliberately incomplete evidence.

```text
Models    This chat    Task: Chat with tools
Search    glm-5.3

  Chat
> GLM 5.3    EVREN    Tools advertised    Round trip unverified
  GLM 5.3    ZAI      Inspect limits and connection

  EVREN / glm-5.3                         Chat Completions
  Account list    Seen 2 hours ago        Limits    View details
  Billing         Provider managed        Charge    Unverified

  Show all models with tools     Use for text only     Details
```

**M5.** `Show all models with tools` temporarily removes the text query
and optional filters that hide alternatives. Show which filters were
relaxed. Keep required capabilities, policy, account scope and authorized
recipients. Explain when a different recipient would need new review.
Escape restores the exact query, filters, selection and message. With no
eligible result, offer a connection action or return to the task. A
tool-required workflow cannot choose a text-only substitute.

- **Find.** Begin with connected choices. Rank exact qualified matches first,
  then favorites, recent and stable names. Retain explicit views for hidden
  and disconnected favorites. Search aliases, provider, upstream ID and
  name. Support filters for task, route, effort, tools, vision and price.
  Show disabled matches with a reason. Keep `Clear filters` and the relevant
  connection action available in empty states.
- **Understand.** Use details for the exact upstream ID, billing provider,
  approved destination and protocol, selection source, observed and
  published timestamps, lifecycle, effective limits, controls, tool proof,
  cost basis and the first actionable blocker. Explain why two results
  sharing a model name differ. Allow copying a portable reference, with
  a warning if a local route choice is still needed elsewhere.
- **Apply.** Resolve a route before choosing scope. On Home use New chats,
  This project or Next chat only. In chat make This chat the explicit
  switch action and editing a future default separate. One-shot flags never
  write preferences. Show the effective choice when a higher-priority
  preference masks a newly saved one. Consume a one-shot Home choice on
  successful fresh open only.
- **Switch.** Preview any recipient, context, tool, effort and pricing
  changes. Wait for a safe turn boundary, retain permitted transcript,
  cost and turn count and honor [reseat rules](../../../decisions/0059-cli-mid-session-model-reseat.md).
  Rebuild the new primary's plan, without carrying the old agent's
  fallback chain. Do not carry incompatible continuation state. An
  effort-only change takes effect on the next turn. Leave a failed
  replacement recoverable without restoring revoked access.
- **Resume or repair.** Display history even when the stored deployment
  is unavailable. Offer an explicit replacement for future work. A changed
  recipient or missing fallback pin is a repair, never an implicit lookup of
  today's default. Headless invocation returns the matching scripted remedy.

### The lifetime of text-only use

**H8.** `Use for text only` is available for a text-qualified route when
the task permits it. The action is labeled `This chat · Text only` and
requires a deliberate choice. Distinguish it from a model that currently
lacks tool proof. Persist the restriction with the chat selection using
the [compatible reader](provider-model-execution.md#reader-and-writer-transition).
Apply it before attaching servers, assembling schemas or starting work.

| Transition | Rule |
|---|---|
| Fallback, model switch, account change, newly verified tools, resume, compaction or `/clear` | Keep the restriction visible, including when clearing replaces the underlying session. No automatic tool grant. |
| Fork and inherited work | A continuation inherits the restriction. No agent tool can start delegation, a workflow or a provider tool from a restricted turn. Independent user-launched tasks have their own operation and grants. |
| Export | Give each restricted turn an explicit empty tool selection so omission cannot inherit an agent grant. Exclude unused servers, retain permitted earlier effect evidence separately and require review if historical permissions are ambiguous. Refuse a silent change to required tools. Portable data cannot recreate grants. |
| `Enable tools for this chat` | At a safe boundary, preview what becomes available. Re-evaluate the selected route, agent ceiling, mode and MCP permissions. Only a successful change removes the restriction. Cancel leaves it in force. |
| New independent chat | Apply its own intent and settings. Selecting text only in one chat never edits a project or global default. |

The restriction covers model tools and delegation. User-supplied attachments and explicit shell actions retain their independent policies. Test enabled → restricted → enabled through resume, export, parse and run.

Test a tool-free chat that gains verified support, reopens and switches.
Require zero automatic MCP starts, attached schemas and tool invocations.
Verify normal permission checks after deliberate enablement and isolation
from another simultaneous chat.

### Connection maintenance

| Action | State to show before committing | Outcome to prove |
|---|---|---|
| Test or refresh | Whether this is account listing, quota, a connection check or a potentially charged request. | Disclose scope, elapsed time, cancellation, success and the last complete evidence separately. |
| Replace a key | Target and active credential source, with no key value or handle. | Preserve the prior complete binding until replacement commits. Retire old account observations, keep unrelated connections. |
| Remove a key | Identify any allowed source that may remain available. | Report whether the route still has a source, needs repair or has pending cleanup. No false disconnect confirmation. |
| Re-import or edit | Show meaningful old and proposed destination, protocol, profile and limit differences. Identify affected defaults and stored work locally where known. | A changed approval requires review. A stale edit reloads current facts. Identical import avoids unnecessary churn. |
| Disable, remove or reset | Separate hiding a model, disabling a route, clearing a preference and removing custody. State what happens to pending or historical work. | Cancel preserves state. A new dispatch cannot use a disabled connection. History remains readable, including pending charges. |
| Local or manual entry | Show the selected server, opaque model, declared bounds, task support and billing assumption. | Distinguish a responding port, a returned list and a usable request. A loopback address alone proves no billing class. |

### Patterns worth adopting

Comparable multi-provider tools separate the short connection journey from
session selection, model controls from the model name, and model roles from
capabilities. Others allow local metadata for an unfamiliar model. Apply
those ideas selectively.

| Useful pattern | Relavium adaptation | Verification |
|---|---|---|
| Connect then select | Continue directly to the eligible models for the saved connection. | No second provider search, no overwritten default. |
| Task-specific choices | Filter one inventory for chat, tools, reviewer or draft. | The same model can show a different reason for each task with identical underlying facts. |
| Variants and overrides | Expose effort and permitted controls for the chosen route. Keep the upstream ID opaque. | Switching effort does not create a duplicate favorite or alter the endpoint. |
| Private model metadata | Allow a reviewed local definition and explain uncertain limits and pricing. | Local claims cannot create a verified tariff, official status or cross-route proof. |
| Recovery from an unavailable default | Offer qualified alternatives with the receiver and cost visible. | No automatic move to a newer model, another provider or another price class. |

## One explanation across surfaces

Order repairs by what the person can act on safely. Start with changed or
withdrawn authority, then unsupported operation or missing binding, current
account restrictions, request compatibility and applicable spending proof.
Show secondary reasons in details. Distinguish an unavailable fact from a
known refusal and a failed refresh from a completed empty result.

| Example | Suggested user-facing message | Next action |
|---|---|---|
| No admitted setup | “This provider is listed. Setup is unavailable in this version.” | View status or a supported alternative. |
| Destination changed | “The connection changed since you selected it. Nothing was sent.” | Review the change. Use this message only with proof of no dispatch. |
| Saved key, check timed out | “Key saved. The model list could not be refreshed.” | Retry account check or use the last eligible view. |
| Incomplete coverage | “The last account check did not cover this model.” | Refresh this connection or inspect the available evidence. |
| Completed exclusion | “This account did not list the selected model.” | Refresh this connection, inspect account scope or choose a model. |
| Unsupported tool combination | “This request needs tools on Responses. The selected connection uses Chat Completions.” | Review a qualified route or choose a model. Do not suggest disabling reasoning as a general fix. |
| Explicit monetary cap without a supported rate | “The cost of this request cannot be bounded in USD.” | Inspect the missing meter, verify the rate or choose an eligible deployment. |
| Provider-managed charge | “Your provider sets the limit. Final charge unavailable.” | Inspect usage or a supported balance, with no extra spending prompt for eligible uncapped work. |
| Temporary throttle or exhausted plan | Show the provider's supported retry time or an actionable account refusal. | Wait only when transient. Give a plan-specific remedy when confirmed. |
| Uncertain outcome | “The request may have run. Automatic retry stopped.” | Inspect the attempt or an independently supported status check. |

Use the existing [commands](../../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands)
and output policy. `provider explain` describes the connection, `models explain`
distinguishes published facts from the effective operation, and the picker,
`/doctor` and run detail should project the same diagnosis at the appropriate
depth. Keep read-only explanation offline. Unchecked key status stays unknown.
Use existing stable errors and exit codes. Version any incompatible machine
output before changing writers. Avoid unsolicited progress in NDJSON.
Test with TTY, redirected stdin, no keychain, no project and a read-only home.

## Account evidence and refresh order

**H6, M3, M4.** Use the [account discovery limits](../../../reference/shared-core/provider-and-model-resolution.md#account-discovery)
and the existing observation store. Keep three questions separate. What
did the account report? What does the current roster admit? What can this
request use? A successful listing never installs a route or grants a feature.

1. Join identical work for the same source, operation, coverage and active
   binding. For each new durable refresh allocate an increasing start
   number in a short transaction under the approved registration, route,
   approval and binding revisions. A joined waiter shares that number.
   Keep elapsed time and evidence timestamps for display and expiry.
   Order results by the start number, even across processes.
2. Capture a bounded, validated account inventory **before** intersecting
   with published or declared models. Store exact identifiers and permitted
   facts only. Keep the observation format, list scope, coverage and
   completeness with the observation. Keep environment-only evidence
   within its invocation. Keep native observations positive-only until
   durable revisioned key publication survives a same-clock rotation,
   interrupted replacement and late old response. A new unlisted ID is inspectable in account
   details without becoming an executable managed entry.
3. Recheck the binding when committing. Compare last attempt and last
   complete result independently per coverage domain. A newer failure
   remains visible if an older success finishes later. That success may
   replace an even older complete list. An older result cannot displace
   a newer complete result. Replace the inventory and complete marker in
   one transaction. A retired binding accepts no late write.
4. Apply a negative only to a model covered by an authoritative complete
   observation in the current scope. Treat legacy filtered results as
   positive-only outside provable coverage. Preserve known restrictions
   while their evidence remains applicable. An inconclusive refresh never
   clears a known exclusion or a narrower limit. If required evidence
   is unknown, explain the missing check. Follow the existing rules for
   manual entries, verified empty results and historical records.
5. Apply [ADR-0064](../../../decisions/0064-live-model-catalog.md)'s
   narrow Anthropic sibling exception before presenting legacy availability.
   Only collapse at display time when both shipped rows qualify. A saved
   dated ID keeps its exact wire request, price and receipt. Never copy a
   sibling's control, rate or feature proof.

**Counterexamples.** The account returned A and B when only A was
published. B is published later and refresh times out. A legacy filtered
snapshot cannot justify “your account did not list B”. A proven complete
inventory covering B that omits B can. Repeat with a changed binding,
identical start timestamps, clock rollback and reverse completion. Check
a dated-only Anthropic listing, a rolling-only listing, neither, and an
unshipped sibling. Compare the picker, explanation and actual admission.

## Performance and invalidation

The [new dense measurement](provider-model-evidence.md#local-projection-measurements)
puts local projection on the critical path. Optimize in this order, measuring
each change against the same fixtures.

1. Record monotonic times for process start, first usable frame, popup
   submission, local read, projection, first meaningful row, stable rows,
   filter input and paint. Count DB statements, decoded rows, profile
   resolutions, price lookups, keychain checks, bytes and allocations.
   Profile dense and sparse data before selecting an index or adding storage.
2. Read the eligible generation and revisions once for a view. Batch
   approved routes, observation headers, prices and preferences. Avoid
   loading full model lists to check only freshness. Scope connected reads
   before decoding drafts. Reuse compiled profiles per definition, route
   and exact override. Prepare normalized search fields once.
3. Keep a bounded in-memory projection with stable keys and viewport
   rendering. Cache static facts separately from volatile eligibility.
   Prepare it after the first usable frame, in bounded chunks. For a cold
   miss return meaningful local rows and resolve remaining details
   progressively. A spinner or an empty frame cannot satisfy the timing gate.
4. Coordinate refresh in the host. Join duplicate requests by source and
   current binding. Share the [account concurrency and deadline limits](../../../reference/shared-core/provider-and-model-resolution.md#account-discovery)
   across families. Prioritize a foreground connection while other work
   remains bounded. Stop an individual waiter independently, cancel orphaned
   work and discard late results after revision changes. Never let an
   earlier completion overwrite a newer list.
5. Reuse prepared rows on open. On a keystroke perform **zero** database,
   network, keychain or verifier calls. Apply the rendered selection rule
   below. Check live facts on activation and again at dispatch.

### Rendered selection and focus

**H7.** Preserve native preferences under the actual legacy route, never the
display-only published route. Test a favorite, alias and hidden row alongside
a named deployment with the same pair. Key actions carry the last presented choice and its material
revision. Track the effective receiver, route, protocol, task, controls,
scope, eligibility and pricing disclosure. A reorder or label change
keeps focus on the same deployment. A material change cancels pending
confirmation and shows what changed. A removed row stays temporarily
in place as `No longer available` with no submit action. Announce it
once. The user can navigate or back out. Neither queued input nor held
Enter can select a neighbor. A new selection requires a new user action
after the replacement frame appears.

During progressive loading, mark incomplete results as still searching.
Do not auto-focus the first provisional alternative. Direct selection of
a displayed exact deployment still requires complete local identity and
current admission checks. A uniqueness decision waits for the entire
relevant candidate set. Delay an exact match to the final chunk, then
race deletion, paste, resize, refresh and repeated Enter on two same-name
destinations. Require zero unintended selection, writes or sends. Verify
keyboard-only, inline and assistive output.

### What invalidates a view

| Change | Invalidate | Preserve |
|---|---|---|
| Catalog selection, profile, proof or withdrawal | Affected route facts, compatibility and rate decisions. Check current withdrawal state even when the generation is pinned. | Valid operator preferences, immutable receipts and unaffected rows. |
| Approval, destination, credential, account or policy revision | Old observations where binding changed, affected model readiness, pending quotes and previews, cached adapter and learned compatibility state for that binding. | History and remaining independent connections. |
| Account refresh | Recompute affected eligibility and restrictive bounds using [coverage and ordering](#account-evidence-and-refresh-order). | Last admissible complete evidence, publication, rate authority and preferences. |
| Alias, hide, favorite, project or default change | Local ranking, view and scope. | Underlying deployment, credential and billing facts. |
| Time boundary or another process writes | Recheck the earliest expiry, tariff boundary, lifecycle and durable revisions on activation and before use. Refresh only affected entries where possible. | The current UI draft. Never use wall-clock age alone as a change detector. |

**Three separate refresh actions** are account models, public provider
directory and verified catalog. Display source, last success, last attempt,
why it failed or was skipped and its next eligible check independently.
An account balance has its own explicit read. The legacy metadata command
retains its documented behavior until the [catalog transition](catalog-delivery.md#third-joint-change--reader-compatibility-and-offline-transition).
Refreshing a directory cannot make a model callable.

**Qualification.** Run at least 30 paired cold and warm trials against the
pre-MVP-9 comparison required by the phase, plus the recorded redesign base.
Use the same packaged mode, power mode, terminal size and seeded operator
state with alternating order. Test a small first-run home, 300 mostly draft
providers, 300 active providers and 10,000 models, duplicate names, multiple
routes and changing observations. Inject offline policy, 30-second stalls,
429, cancellation, concurrent edits and repeated open/close cycles.

| User-visible outcome | Gate from MVP-9 or proposed diagnostic |
|---|---|
| Warm local popup to usable rows | p95 ≤150 ms. Record settled time separately and show current selection on first useful paint. |
| Warm filter to matching paint | p95 ≤50 ms for typing and paste. Report first match and time to the intended stable match separately. A provisional wrong match cannot satisfy the gate. |
| Selection integrity | Report dropped input and focus movement. Zero accidental switches, changed defaults or wrong recipients during refresh and progressive loading. |
| Cold Home | p95 regression ≤100 ms. Zero blocking catalog or account network waits on Home or selection. |
| Resource use | Report p50/p95 and peak RSS. Investigate sustained growth above 32 MiB and check retained views after close. |
| Inference | Separate local plan, admission, queue, provider first byte, first visible token, tool wait, final token and settlement. Establish baselines by protocol and request class before proposing new latency limits. |

## Execution and recovery tests

For every row compare the intent, projected reason, actual synthetic transport
call or proven absence, effective cost basis, emitted outcome and reopened
history. Include negative controls which deliberately remove a decision in a
test harness and must fail the corresponding assertion.

| Journey | Critical cases and expected result |
|---|---|
| First use and shell | All four starters, reviewed curated, custom HTTPS, imported file, local keyless and offline home. Same effective choice from Home, standalone chat and one-shot with equivalent intent. A custom test lists only. A custom probe and a built-in generation test each need their own explicit scope and receipt. No new default on failed or cancelled onboarding. |
| Identity and scope | Same ID across providers, two named routes within one provider, case and slash collisions, ambiguous alias, hidden favorite, retired default, unknown historical ID. Require exact selection or actionable repair. Project settings cannot supply operator authority. |
| Account and rotation | Listing-only, absent check, known complete exclusion, accepted empty, inconclusive empty, 401, 403, 429, timeout, partial pagination, simultaneous rotate and refresh. Discard obsolete observations. Environment-only access never masquerades as a persistent verified account. |
| Request control | Terra text, tools, omitted effort, explicit off, supported effort, incompatible combination and a second tool round. Check the exact path, tool IDs, output bound, continuity, cache hints and normalized usage. Unsupported controls fail or follow the specific approved fallback policy. |
| Agent and MCP tools | Tool-free, required tools, optional tools, denied tool and cancelled prompt. A text-only session starts no attached servers. Keep [MCP acceptance](../../../reference/cli/mcp-management.md#acceptance-through-the-normal-entry-points) including stdio consent and separate network permission. |
| Switch and resume | Change to another route under the same name, during a tool request, with pending input, then reopen after rotation, withdrawal or re-import. No stale grant, opaque continuation or automatic replacement. Prior spend and usage remain attributable. |
| Context and caching | Unknown custom window, narrower account bound, mixed fallback windows, manual compaction, automatic threshold and admission refusal. Match footer, request measurement and compaction authority. Count cache hits only from observed usage. |
| Draft, reviewer and sample | Official text, qualified tool-free catalog draft, one bounded correction, stale binding on delivery, same-provider official reviewer, missing price and unsupported sample. No extra retry or inherited approvals. Decline or return to the person according to the operation. |
| Delegation | Ephemeral inherited target versus independently authored worker, live effort, nesting, budgeted worker refusal, concurrent children and stopped parent. Keep one accountable owner per attempt and wait for the required parent acknowledgement. No claim of full tree budgeting. |
| Workflow from chat | Exercise [inline generated read-only work and saved workflow confirmation](../../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md). Resolve every node and fallback independently. Attribute inline work once to the parent session. A saved slug awaits operator confirmation and uses the launched run's own accounting. |
| Workflow and fallback | Effective node model, authored secondary, same provider different route, narrower output cap, parallel nodes, cooldown and cancellation. Recheck each candidate. Preserve grants and isolate continuation. A generated project reference remains ambiguous with two approved routes even if one is the chat default. |
| Retry and stream failure | Use the [ordered outcome rules](provider-model-execution.md#one-disposition-per-send) at every layer. Compare actual transport counts for dispatch uncertainty versus safe advancement, including repeated targets and outer node retries. |
| Export, import and resume | Switch, invoke fallback, export, review requested references, import in another home with no matching binding or two eligible routes. Keep the scaffold portable, require local resolution and preserve the original run's provenance. |
| Billing and recovery | Strict versus uncapped, explicit zero, missing and partial counters, cache write, price increase and held decline, provider credits versus USD, two concurrent claims, lost acknowledgement and repeated settlement. Compare independent totals by unit and owner before and after restart. |
| Media and auxiliary work | Unsupported input modality, submission, pending job, status check, cancel, restart and settlement. Bind follow-up to its original target and basis. A text qualification cannot authorize media or provider-executed tools. |
| Catalog change | Install, pin, revoke, expire or lose the selected bundle while browsing, awaiting approval, streaming or resuming. Pending work rechecks current authority, admitted work settles once and historical evidence survives. |

## Observability and diagnosis

Use the [existing event stream](../../../reference/contracts/sse-event-schema.md)
and [logging standard](../../../standards/logging-and-observability.md).
A local event explains what happened. A log helps diagnose why. A durable
receipt explains what may have been billed. Keep their audiences separate.

| Question | Evidence to collect locally | Where a person sees it |
|---|---|---|
| Why this model? | Intent source, scope, selected deployment, operation, effective controls, qualification source and limiting reason. | Model details, provider details, preflight and explanation commands. |
| Why did it wait? | Queue, local evaluation, refresh, provider delay, first visible token, approval wait, tool time and settlement. Distinguish cached reads from actual checks. | Activity or local diagnostics, with bounded summaries and one action. |
| What changed or failed? | Decision before send, attempt number, normalized failure, retry or fallback reason, committed or uncertain state and next action. | Live status, terminal failure, restored run or chat, script output where the contract allows it. |
| What did it cost? | Usage evidence, charge basis and unit, settled, reserved and uncertain amounts and any incomplete counters. | Usage and run detail. Separate quota snapshots and reset times from per-attempt receipts. |

Correlate via existing run or session, node or worker, attempt and usage
identities. Use canonical event names and `sequenceNumber` for ordered
events. Do not add a second event stream. Propose any missing durable field
through its canonical reference and compatible readers first. Bound debug
storage and metric dimensions. Aggregate locally by operation, protocol,
result and reason. Keep arbitrary model IDs, aliases, URLs and account
identifiers out of metric labels.

Measure user-visible disagreements alongside speed. Count selection-to-send
recipient mismatches, eligibility changes explained by a later revision, sends
after refusal, duplicate settlements, affected unknown charges, fallback
reasons, cancelled refreshes, stale results discarded and cache hit rates.
For parity, compare the same operation and revision. **Zero unexplained
mismatches, zero sends after refusal and zero duplicate settlements** are
release conditions. A real change in authority that stops a request is
correct behavior and must be explainable.

Keep all measurement local. No default telemetry. A support export is an
explicit previewed action with a bounded allowlist. Exclude prompts, responses,
tool inputs and results, secrets and handles, raw provider errors, account
values, private targets and paths. Use synthetic markers in tests to verify
terminal, logs, events, NDJSON and exported diagnostics. Keep untrusted label
rendering under the existing terminal rules.

### Independent verification during rollout

**M6.** Use three independent observations in fixtures. Record the
rendered or scripted choice, capture actual destination class, protocol
and effective controls at the test transport, then reopen the stored
receipt. Derive the expected result from fixture data independently of
the evaluator. Join by operation, plan entry, logical attempt and actual
send. A preflight refusal expects no transport. A fallback requires its
own authorization and reason. Compare a worker on the old path and a
chat on the new path in the same build, then suspend just the pilot.

Report refused operations, started sends and settled identities as the
respective denominators for sends after refusal, recipient mismatch and
duplicate settlement counts. Also record incomplete joins. A missing
observation or an unexercised path cannot pass by reporting zero.
Test a deliberately wrong adapter, missing receipt and duplicated start
in controlled fixtures. Each must fail the check. Production metrics
remain aggregate and local.

## Release evidence

The [December 15 handover](handover-2026-12-15.md) closed the packaged
scope on `development`. The checks below distinguish that local evidence
from release qualification and [PR #108 verification](implementation-log.md#pr-108-merge-checkpoint-2026-12-16).

- **Platform checks remain open.** The [local terminal exercises](handover-2026-12-15.md#local-verification)
  covered monochrome 80×24 and 120×30 on macOS arm64.
  Exercise keyboard-only, monochrome, inline, narrow, 80×24, 120×30,
  resize during key entry and long CJK and RTL labels across macOS, Linux
  and Windows. Preserve focus and meaningful announcements under the
  [accessibility reference](../../../reference/cli/accessibility.md).
- **Post-release feedback.** Invite novice and frequent users to report
  issues voluntarily. [ADR-0227](../../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md)
  removes the sample size and timing study from milestone acceptance. Keep the phase medians
  below 60 seconds for curated setup with a key ready and below 10 minutes
  for a straightforward data-only definition. Measure first useful answer,
  selection, recovery and next-day reopen separately. Count abandonment,
  mistakes, backtracking, lost drafts and assistance across all attempts.
  Record counts and consented redacted observations for each task.
- During a voluntary study, have each participant identify the
  receiver, tool access and whether a charge is possible or unknown.
  Include identical model names, a local gateway that may bill upstream,
  uncapped unknown cost, a blocked search, a failed account check and
  a one-chat switch with a different project default. Require correct
  predictions for each tested critical choice, zero unintended billable
  checks, wrong-recipient sends and lost drafts. Revise the affected
  interaction and repeat any failed scenario. A passing median cannot
  clear a comprehension failure. Report the sample size without claiming
  population-wide accuracy.
- **Provider evidence recorded.** See the [fixture and documentation checks](handover-2026-12-15.md#provider-evidence)
  and [later live checks](implementation-log.md#live-protocol-checks-2026-12-16). Keep paid
  probes separate and require specific authorization. Capture exact client, publisher and fixture revisions,
  host, checks, skipped cases, unsupported combinations and evidence expiry.
  [Manual setup](../../../decisions/0229-publish-signed-setup-metadata-on-request.md)
  is live. Retain the [catalog trial gates](catalog-delivery.md#promotion-and-recovery) for full seed migration and scheduled refresh.
- **Local checks recorded, CI pending.** Use strict TypeScript, no `any` or unsafe casts, seam and import-zone
  lint, package tests, artifact build, migration checks, `pnpm run ci` and
  `pnpm coverage:enforced`. Verify the [testing standard](../../../standards/testing.md)
  of ≥90% lines and branches for core, LLM and MCP with local coverage.
  CI currently enforces LLM and MCP and reports core. Include both
  [Node verification tiers](../../../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md).
- **Review each change.** The [handover reviews](handover-2026-12-15.md#reviews-and-corrections)
  cover the recorded revisions. Apply D64 to credentials, approvals, external requests, untrusted
  terminal output, durable writes, resume, catalog trust and publication.
  Require a rigor pass, one fresh complete cumulative review with no blocker,
  high or medium findings and a separate [security sitting](../../../standards/security-review.md).
  Review money and recovery independently. Attach the evidence and remaining
  limits to the [implementation log](implementation-log.md).

# Dynamic workflows, failed parallel reviews and agent continuity

**Investigation** · 2026-12-16 session, recorded 2026-12-17 · `development` at `35fcd3bd1` · [MVP-12 plan](../roadmap/phases/mvp-12/dynamic-workflows.md)

**Extended investigation** · 2026-12-17 · `development` at `3ae919ba7` · [Agent continuity](../roadmap/phases/mvp-12/agent-continuity.md)

## Reading guide

- [Incident](#what-the-record-establishes) separates the retained evidence
  from the final account and explains the missing work and charges.
- [Authoring](#how-the-running-design-works) traces how the root learns,
  validates and executes a workflow. [Failure analysis](#six-failure-mechanisms)
  explains why rewriting the whole document was a poor recovery strategy.
- [Continuity](#what-survives-a-completed-task) compares a chat child with
  a workflow node, reports controlled follow-ups and evaluates reuse.
- [Product direction](#from-a-retry-loop-to-managed-work) connects design
  options, the user experience and the acceptance scenario to MVP-12.

The original investigation had access to the conversation and read-only
session records. This extension reconciles its written report with the
checked-out code and new offline probes. The historical observations below
come from that investigation. They were not reconstructed by asking a model
to remember the session. Examples are synthetic. This document is research.
The linked decisions and phase plan own the design and delivery criteria.

A developer asked for a scout to inspect a project and divide the work,
parallel SubQ Savant reviewers with effort suited to each task, and a
Grok synthesis. The developer wanted the workflow to run immediately.
The host started six inline runs. Every scout finished. Only one reviewer
left a non-empty report. The synthesizer never started. Repeating the full
graph consumed most of a 40 minute 43 second conversation.

The most consequential design gap is where the decision happens. The
root chose the review jobs **before** the scout returned. It had no
opportunity to use the findings to change the team during the run.
A branch failure could end other useful work. The evidence reaching the
root was too weak to select a safe, narrow repair.

## What the record establishes

The investigation compared the supplied transcript with matching local
session and Activity records, then traced the checkout and exercised
controlled doubles. No chat database, raw prompts, private paths, tool
arguments, outputs, account identifiers or credentials belong in this
document. These totals describe the incident. They are unsuitable as a
benchmark for a provider.

The root used Savant 1.4 with high effort. It loaded the workflow authoring
skill, read two skill files, searched 13 times, read two files, ran one
file discovery and made six inline workflow calls. One search failure in
the root conversation allowed further work. The final narrative described
five attempts and used the wrong workflow name. The six records identify
`savant-parallel-review`. They show no successful standalone run or saved
workflow file.

Each retained summary listed ten nodes and eight authored edges. The
following picture groups the roles by intent. It cannot reconstruct the
exact edges, prompts, merge policy or YAML.

```mermaid
flowchart LR
    A[Input] --> B[Savant scout]
    B --> C[Four predefined Savant reviews]
    C --> D[Merge]
    D --> E[Grok 4.7 without tools]
    E --> F[Output]
```

| Run | Elapsed ms | Recorded input / output tokens | Error visible for the run | Reviewers marked complete and retained output |
|---|---:|---:|---|---|
| 1 | 521,444 | 1,031,726 / 63,304 | `tool_failed` on `search_files` | Types empty |
| 2 | 236,683 | 429,784 / 15,804 | `turn_limit` with 24 tool calls in one response, ceiling 16 | None |
| 3 | 311,891 | 199,115 / 16,334 | `tool_failed` on `read_file` | None |
| 4 | 411,270 | 366,129 / 29,718 | `provider_unavailable`, outcome unconfirmed | Types 5,488 characters, security and tests empty |
| 5 | 104,573 | 63,690 / 4,531 | `tool_failed` on `read_file` | None |
| 6 | 224,077 | 103,104 / 10,088 | `provider_unavailable`, outcome unconfirmed | Security empty |

### Why run four matters

| Role | Recorded state | Retained deliverable |
|---|---|---|
| Discovery | Completed | 10,722 characters |
| Security | Completed | Empty, zero characters |
| Types and engine | Completed | 5,488 characters |
| Test coverage | Completed | Empty, zero characters |
| Documentation | Failed | No report |
| Grok synthesis | Never started | No answer |

This was the closest attempt to a complete review. Even a successful
documentation answer could have left two silent gaps at the join.
A synthesizer fed two empty strings might conclude that security and
tests were clear. The retained data cannot show what the merge would
have done. A safe product must distinguish “examined, no findings”,
“no usable response”, “never started” and “cancelled by another failure”.
Only the first supports a clean conclusion for its stated scope.

### Time and usage

The six durations total 1,809,938 ms, about 74% of the conversation.
Of 24 planned reviewer slots, five had completion markers. Four contained
empty strings. On run 4 only documentation showed a failure. It would be
wrong to infer that every other failed marker represents a distinct
provider error, or that Grok refused a request.

| Scope | Recorded input | Recorded output |
|---|---:|---:|
| Root | 122,234 | 20,465 |
| Inline runs | 2,193,548 | 139,779 |
| Combined | 2,315,782 | 160,244 |

Both usage and cost were incomplete for every inline run. Keep the
8,750,208 cache-read tokens separate unless the applicable provider's
accounting proves additivity. The record also showed 222 unpriced calls
and 15 with unknown coverage. These observations cannot establish a
charge, a free run or which individual requests reached a provider.

Restored chat contains structural call facts and a bounded activity
projection. It cannot recover complete arguments, individual effort
parameters, HTTP responses, finish reasons or independent causal receipts
for every sibling. In particular, the record cannot identify a bad path,
a rate limit, an outage or the reason for each empty answer.

The footer reported 122,234 input, 20,465 output and 78% cache for
the parent. Its scope is critical. The six inline runs accounted for
about 94.7% of the combined recorded input and 87.2% of the output.
Showing parent counters alone hides most of this task's work. The
repeated successful scout is an opportunity to save time. The exact
savings are unknown because input freshness, per-node totals and the
differences between drafts cannot be reconstructed. Do not subtract five
scouts from a bill or derive a cache hit rate from incompatible counters.

## How the running design works

1. **Choose an entry point.** The [chat instructions](../../apps/cli/src/chat/default-agent.ts)
   and [built-in skill](../../apps/cli/src/skills/builtin.ts) teach the model
   how to author a graph. The [tools](../../packages/core/src/tools/builtins.ts)
   distinguish a generated inline definition from launching a saved slug
   through user confirmation and from an explicit protected project write.
   [Direct requests](../../apps/cli/src/authoring/direct-request.ts) can
   take a separate isolated, tool-free drafting path. Quoting a request,
   preparing a draft, writing a file and executing it are distinct actions.
2. **Validate before execution.** [Generated definitions](../../packages/authoring/src/generated.ts)
   and the [inline host](../../apps/cli/src/chat/inline-workflow.ts) check
   shape, grants and routes. Inline runs reject human gates, allow up to
   four concurrent nodes and default to 15 minutes with a 30 minute
   ceiling per run. The grammar helps the model form a definition. It
   cannot tell the model which accounts, efforts, tool combinations and
   client bounds will be usable on the next send.
3. **Execute a known graph.** The [DAG](../../packages/core/src/dag.ts)
   can branch on values and schedule independent work. The node set is
   fixed at admission. A scout can pass data to predeclared jobs. Its
   report cannot create more jobs or remove irrelevant ones. The root
   waits for the inline result. Activity and cancellation give the user
   some visibility. The root lacks the in-flight control it can exercise
   over ordinary delegated workers.
4. **Handle an error.** The [turn runner](../../packages/core/src/engine/agent-turn.ts)
   distinguishes interactive correction from workflow failure. The
   [registry](../../packages/core/src/tools/registry.ts) can collapse
   several failures to one public reason. The [engine](../../packages/core/src/engine/engine.ts)
   retries eligible work, can abort siblings on failure and preserves
   partial outputs and node context. The inline projection reduces that
   evidence to a run-level error and bounded results. A valid tool
   envelope, a completed node and a useful report are three different facts.
5. **Interpret an answer.** Without a required result schema the
   [agent runner](../../packages/core/src/engine/agent-runner.ts) can
   complete with empty text. Unsupported effort can be omitted. The
   [route adapter](../../apps/cli/src/providers/route-adapter.ts) and
   [chat adapter](../../packages/llm/src/adapters/profiled-chat.ts)
   determine the effective output request. The summary alone cannot
   establish what was transmitted.

The earlier “interactive chat support” refusal occurred at a different
boundary. [ADR-0239](../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md)
allows independently admitted catalog attempts in workflow agent nodes.
Six scouts executing rules out a blanket admission refusal for this case.
A worker, an isolated draft and an agent node still have different rules.

### What the model was taught

Three sources work together. The root prompt explains when a project
write, a queued launch or an inline run is appropriate. The tool
descriptions explain arguments, side effects and the skill entry point.
The built-in skill supplies the generated subset and worked examples.
The session actually loaded the skill and read two supporting files.
The question is whether the model can make a good operational decision
with that information.

| Authoring knowledge | Evidence at the inspected revision | Consequence |
|---|---|---|
| Agent, node, inputs, outputs, branches, parallelism and merge | Grammar, examples, tool list and common validation issues are supplied. | A valid graph is possible even with no access to the source repository. |
| Current per-model effort, output allowance and tool compatibility | A static document cannot describe current effective routes. | A plausible model name and effort may fail, be withheld or have different semantics. |
| Files and large projects | Tool descriptions cover basic shapes. Task partitioning, reading strategy and size planning remain weak. | A broad assignment encourages oversized batches, duplicate discovery and invalid ranges. |
| Execution constraints | The single-response call ceiling and failure propagation are not clear in the authoring guidance. | The root may treat cancellation as several independent model mistakes. |
| Recovery | The guide does not establish when a completed report is usable, when to repair one branch or when a new send would be unsafe. | A new YAML document can repeat the same underlying problem. |

The 13 searches and two file reads are consistent with the root looking
for additional guidance. The record cannot prove the motive for each
call. A user working in an unrelated repository should get the same
quality of authoring guidance. Keep the instructions, live schemas,
examples, preflight and dispatch policy in agreement. The
[workflow input contract](../reference/contracts/workflow-yaml-spec.md#inputs)
and [input declaration parser](../../packages/shared/src/workflow.ts)
allow string, number, boolean, file path, code diff and secret. Array
and object are invalid at that boundary even if valid in a JSON schema.
The generated policy further excludes file paths, secrets and authored
validation patterns. The current skill correctly lists the four remaining
kinds. That earlier validation error is separate from these six admitted
runs. Use supported input kinds and explicit data references. Never rely on a
general YAML example as proof of acceptance by the current host.

### Dynamic authoring and a fixed execution plan

```mermaid
flowchart LR
    U[Request] --> H[Root guidance and skill]
    H --> Y[Generated YAML]
    Y --> V[Validate shape, grants and models]
    V --> P[Build the DAG]
    P --> X[Execute admitted nodes]
    X --> R[Final result or failure]
    R --> H
```

The root can write a different graph for every request and replace it
after a failed run. The engine can select a predeclared branch and run
ready vertices in parallel. It cannot turn a scout's suggestion of eight
new areas into eight new jobs during this fixed run. A list of suggested
tasks in output is data. It does not change the number of nodes. In the
observed design the scout was already followed by security, types, tests
and documentation roles. A new planning boundary after scouting makes
that distinction observable. Arbitrary runtime subworkflow invocation
remains a separate question under [D57](../roadmap/current.md#wave-gating-decisions).

| Operation at this revision | Direct chat child | Inline workflow |
|---|---|---|
| Start and let the root work independently | Accepted launch returns an ID before the child necessarily starts | The calling turn awaits a terminal tool result |
| Send instructions or relay a question | The immediate parent uses its control tool at a safe boundary | No node-addressed channel to the root |
| Inspect model-visible progress and collect a result | Status can wait and read a settled revision | The root gets a bounded summary and available outputs after return |
| User inspection and interruption | Activity can inspect and stop live work | Activity and turn cancellation can observe and interrupt the run |
| Ask one successful agent to do more | A retained child can reopen | No retained node session |
| Repair a single failed job | A failed child needs a separate launch | Eligible engine retries exist, but the root cannot selectively restart a terminal vertex |

## Controlled checks and limits of inference

| Local stimulus | Observed outcome | What to retain in regression tests |
|---|---|---|
| Missing file, directory, binary file or read starting beyond EOF | Same generic read failure | Distinguish safe repair categories without exposing blocked paths. A zero starting line was separately correctable at validation. |
| Search a file as a directory, then search a directory | Failure, then success | Show expected target kind before dispatch. |
| Return 16 calls, then 24 in one response | 16 accepted, oversized batch refused before any tool ran | Teach the real ceiling and preserve atomic rejection. |
| Four reviewers, only one requesting 24 calls | All four could appear failed and successors skipped. The valid control merged. | Preserve cause, sibling cancellation and skipped dependencies separately. |
| Simulated provider 503 | Same unconfirmed outcome | Never infer the incident HTTP status or replay a possibly billed call from this label. |
| Packaged Savant route with a capturing transport | Implicit `max_tokens` 4,096, explicit 16,384 forwarded. Low, high and max forwarded, medium omitted. | Check actual outgoing fields, aliases and client versus provider bounds. |
| Empty stop and reasoning-only length with null content | Each could complete with an empty string | Require a usable deliverable for a review and surface truncation separately. |

At investigation time the provider's [chat API](https://docs.subq.ai/endpoints/chat-completions-api/)
recommended omitting the output limit or setting it above 16,000.
Reasoning can exhaust that allowance before text appears. Medium maps to
the high default, minimal to low and xhigh to max. The provider rejects the literal effort value `none`.
This makes the observed client default a plausible contributor. The
original per-request limits and reasons are unavailable. A [large context
window](https://docs.subq.ai/using-the-api/models/) does not establish a
maximum answer length. [Parallel tools](https://docs.subq.ai/using-the-api/function-calling/)
do not override host admission. Four jobs alone cannot establish a breach
of the [account rate limits](https://docs.subq.ai/using-the-api/rate-limits/).
Recheck provider evidence before implementing policy. Preserve lower
operator limits and avoid a universal increase.

The investigation recorded 171 passing existing tests. From `apps/cli`
the focused selection was

```bash
pnpm exec vitest run src/commands/chat-inline-authoring.test.ts \
  src/chat/inline-workflow.test.ts src/authoring/direct-request.test.ts \
  src/delegation/catalog-worker.test.ts src/authoring/workflow-tool.test.ts \
  src/chat/inline-worker-budget.test.ts src/skills/builtin.test.ts \
  src/commands/chat-direct-authoring.test.ts
```

The probes above were temporary, offline experiments. They are separate
from that suite and from any live qualification. Unit 0 must capture
permanent, synthetic reproductions before changes.

## Six failure mechanisms

The priorities below refer to the risk observed during investigation.
They do not assert that every mechanism occurred on every run.

### P0 · A small output allowance can exhaust itself in reasoning

The [packaged proposal](../../apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts)
at `d9fac70d` and the sibling catalog at `9237056` in
`curation/models/subq/subq-savant-1.4.toml` agree on 4,000,000 context
tokens, documented tools, streaming, vision, structured output and
the three named effort levels. Cache mode is unverified. Neither entry
establishes a numeric maximum output. The preview's zero-rate observations
are explicitly observation-only. The [provider model description](https://docs.subq.ai/using-the-api/models/)
and a customer invoice answer different questions.

**Qualification on 2026-12-18.** Sibling revision `dbd31df` records
4,000,000 as the upper bound shared with input and now documents
automatic caching. The curation evidence is dated 2026-12-17. Neither
snapshot supplies a recommended output setting. A shared maximum leaves
less room when input is present. The controls below describe the
original investigation. They cannot establish a historical request's
actual limit, charge or cause of failure.

Trace the client request through the [route adapter](../../apps/cli/src/providers/route-adapter.ts),
[output cap](../../packages/llm/src/output-cap.ts) and
[profiled chat transport](../../packages/llm/src/adapters/profiled-chat.ts).
The same controlled path accepted a larger explicit budget. The implicit
4,096 is a client choice. The [provider's token guidance](https://docs.subq.ai/endpoints/chat-completions-api/)
allows a successful HTTP 200 with no visible content when reasoning uses
the entire allowance. Such a request can still incur charges. An explicit
16,384 is a useful comparison above the provider recommendation. It
neither establishes a hard maximum nor guarantees an answer. Input and
output must still fit the shared window.

| Requested effort | Provider semantics | Captured Relavium behaviour in the original probe |
|---|---|---|
| Low | Native | Low sent, implicit 4,096 |
| Medium | Compatibility alias for high | Field omitted on the tested path. The provider default is high. |
| High | Native default | High sent, implicit 4,096 |
| Max | Native | Max sent, implicit 4,096 |
| Minimal and xhigh | Compatibility aliases for low and max | Provider documentation only. No corresponding wire claim. |
| Off | Disabling reasoning is unsupported | Never advertise as available on this route. |

The historical root described a medium-effort test reviewer. Even if that
request reached this path it would not establish a distinct medium level.
The actual historical node fields remain unavailable. Show intent,
resolution, transmitted setting and output request separately. An
illustrative plan could look like this.

| Task | Model | Intent | Resolution to show before launch | Output allowance |
|---|---|---|---|---|
| Scout | Savant | High | High | 16,384 if admitted |
| Security | Savant | Max | Max | Size for reasoning and a complete report |
| Types | Savant | High | High | 16,384 if admitted |
| Tests | Savant | Medium | High equivalent, explain mapping | 16,384 if admitted |
| Documentation | Savant | Low | Low | Fit to input and expected review |
| Synthesis | Grok 4.7 | High | Check the selected route first | Reserve room for all permitted reports |

In the catalog, distinguish an evidenced hard limit from recommended
operating guidance, date, applicability and source. In Relavium, use the
task, effort, context headroom, stricter user settings, spending policy
and installed adapter to choose a safe request. Test tighter caps, missing
evidence, omission when safe and provider-specific mappings. A larger
unconditional default could over-reserve money or exclude a valid input.

### P0 · Completion can carry no answer

The unstructured text path can return success for normal text, an empty
stop and a length-limited reasoning-only response. Validate the terminal
reason before assessing the task. A report can legitimately say “I read
18 files, found no issues in the covered scope and have no known omissions.”
That is useful if the evidence agrees. Zero text supplies none of those
facts. A non-empty fragment cut off after file two still fails a required
18-file review. Keep explicit no-output tasks valid. Refusal, truncation,
empty text and invalid structure require different remedies.

### P0 · A local cause can look like four failures

The engine's first terminal error records a node and signals cancellation.
In the controlled graph only A requested 24 calls. B, C and D were
prepared to answer normally. All four could be reported failed and the
merge skipped. The historical claim that every reviewer asked for 24
calls remains unverified. Preserve the initiating node, separately failed
nodes, cancelled siblings and skipped successors with their dependencies.

Separate the scheduling choice from the evidence required to join.
These are design alternatives from the investigation, not YAML fields.

| Question | Policy idea | Appropriate use |
|---|---|---|
| Stop the group on a critical error? | `fail_fast` | Existing fixed workflows, dependent actions and global stops |
| Keep unrelated useful work running? | `continue_independent` | Parallel read-only reviews |
| How much outcome information should return? | `collect_all` | Every terminal disposition, including cancelled or skipped jobs |
| May synthesis begin with a required gap? | `require_all` | Default for required coverage |
| May the user accept named omissions? | `allow_partial` | Explicitly limited synthesis with visible omissions |

Collecting all outcomes never authorizes more calls. A global stop,
lost authority or a hard budget failure still fences dispatch.

### P0 · The public error loses the repair clue

The [filesystem host](../../apps/cli/src/engine/tool-host/fs.ts) can
differentiate conditions that converge at the registry and inline
projection. A read beyond the end of an admitted file needs a narrower
range. A directory needs a listing. A binary file needs a supported
representation or an explicit omission. A directory search given a file
needs a different target. A missing permitted file may need fresh
discovery. The generic tool name alone cannot select that remedy.

Return the task, attempt, operation, safe category and permissible next
action. For example, the security review could report an out-of-range
read and suggest a smaller range. Do not disclose protected existence,
raw paths, OS errors or credential details. The observed narrative
described removing search, shrinking file sets and changing ranges.
Without the submitted YAML those are claimed adjustments only.

### P1 · Chat and workflow have different correction paths

The [chat host](../../apps/cli/src/chat/session-host.ts) enables recovery
for eligible tool failures. The workflow turn can correct invalid
arguments before dispatch but end the node on a runtime read failure.
The contrast matters for a missing file, wrong file kind or wrong search
target. In a read-only job let the agent inspect an allowed directory and
correct a proven input mistake within bounds. Keep denials, writes,
remote operations and ambiguous provider outcomes under their own rules.
Continuing blindly would hide real failures in unattended automation.

### P1 · Sixteen calls is a single response boundary

The [engine limit](../../packages/core/src/limits.ts) governs a single
batch. It does not set the total reads per job or per workflow.
Executing the first sixteen and dropping the rest would create misleading
progress. Reject oversized batches atomically, teach the limit in advance
and let the model propose smaller groups of independent reads, for example
twelve plus twelve. Respect ordering, approvals and progress limits.
Never silently split an effectful batch or replay a previously sent call.

### Why an unconfirmed provider result deserves its own decision

Runs four and six did not establish whether the provider had processed
the request. A lost connection before a reply, a disconnect after sending
or some server errors can look similar. A simulated 503 reproduced the
label. No historical status code or network phase was recovered. The
[standard Savant limits](https://docs.subq.ai/using-the-api/rate-limits/)
listed 10 concurrent requests and 250 requests per minute. Four parallel
nodes alone do not establish excess concurrency. Account-specific limits,
other callers, repeated rounds and token throughput matter. Keep a
confirmed, unpriced success under eligible uncapped use distinct from an
unknown send. [ADR-0211](../decisions/0211-send-once-and-recover-by-operation-outcome.md)
governs the latter even if the root proposes the same work in fresh YAML.

## Assessment of the surviving report

The surviving types report disclosed that its review budget did not reach
`engine.ts`, `agent-turn.ts`, `agent-runner.ts` or `budget-governor.ts`.
Those omissions alone rule out a complete review of execution and cost.
Treat a worker's claims as leads. The following checks demonstrate why
a synthesis needs sources, verification status and explicit gaps.

| Lead | Assessment at the inspected revision | Decisive follow-up |
|---|---|---|
| Duplicate spend in `acknowledgeRouteSessionCost` | [Acknowledgement](../../packages/db/src/route-spend-store.ts) does not inspect every change count. Only certain priced receipts require a match. Double charging was unproven. | Repeat settlement with missing, matching and already acknowledged receipts. |
| Invalid spend rows in `readUsdExposure` | Per-row checks and [aggregate replay](../../apps/cli/src/providers/route-spend-replay.ts) differ. | Inject inconsistent rows whose totals look valid. |
| Capacity overflow in `assertSessionCapacity` | Non-negative checks and subtraction reject exhausted capacity in the inspected path. | Exercise boundary amounts before claiming a bypass. |
| Cross-server tool collisions in `refreshDiscovery` | [Discovery refresh](../../packages/mcp/src/manager.ts) builds a fresh set. Reviewed names also constrain dispatch. | Compare two servers across refresh and actual resolution. |
| Misplaced comment | Confirmed in [limits](../../packages/core/src/limits.ts). | Correct at source during the limits review. |
| Similar clamps around `cappedMaxTokens` | [Output cap](../../packages/llm/src/output-cap.ts) has different eligibility conditions. Similarity alone proves no defect. | Compare both paths against a shared set of route cases. |

## What survives a completed task

**Short answer.** A successful direct worker can receive another message
in the same open chat, even after an unrelated parent turn. A workflow
agent currently finishes a node invocation. A second node referencing
the same definition does not regain the first invocation's conversation.
A reopened chat can show history without owning either live context.

### Four different identities

| Identity | Answers | What it cannot prove |
|---|---|---|
| Agent definition | Which reusable role, instructions, model preferences and allowed tools were selected? | A particular conversation exists. |
| Worker or execution context | Which live child owns earlier turns? | A previous result is still correct, or another send is allowed. |
| Task and attempt | What did this unit of work request, and which calls ran? | Every response was usable or every cost was measured. |
| Result revision | Which deliverable reached which consumer? | The recipient understood it or the full underlying context was retained. |

Using the same name, YAML agent reference, model, account or prompt cache
does not restore a worker. A conversation is maintained by the host using
authorized messages. The next call can involve a new provider request and
additional cost. There is no assumption of a permanently running model,
private reasoning memory or uninterrupted provider-side session.

### How a completed chat worker reopens today

1. The [interactive CLI](../../apps/cli/src/commands/chat.ts) owns a
   [delegation host](../../apps/cli/src/delegation/host.ts) for the open
   chat. Both a catalog launch and a one-off assignment create a child
   under its immediate parent. The [session factory](../../apps/cli/src/delegation/session.ts)
   builds a separate in-memory `AgentSession`. It supplies the root
   accounting owner and no durable child persister. The one-shot
   configuration excludes several interactive facilities. It still
   permits more than one turn on the same built child.
2. A successful turn settles after its descendants drain. The host
   releases the shared active slot and clears its timer. The worker entry,
   built session, lineage and usage remain. The active-worker ceiling
   governs running work. It is not a bound on idle session memory.
3. A later parent turn can use `delegation_status` to recover direct IDs
   and `delegation_control` with action `send`, that exact ID and a
   follow-up. An omitted ID list on the status tool enumerates the
   parent's workers at the host boundary. The [registry](../../packages/core/src/tools/registry.ts)
   bounds the result later. Reading many large reports can mark results
   consumed before a middle item is clipped. The [default result budget](../../packages/core/src/tools/types.ts)
   is 50 KiB and 2,000 lines. Two 32,000-character results can exceed it.
   Host enumeration alone does not prove model receipt. The
   [encoder](../../packages/core/src/tools/bounding.ts) escapes line
   breaks inside compact JSON. A report with thousands of lines can
   occupy one encoded line. Test the byte and decoded line limits apart.
   The [built-in descriptions](../../packages/core/src/tools/builtins.ts)
   emphasize “live” workers. They do not explain completed-worker reuse
   well. A model status read can consume pending delivery. Activity
   inspection is separate. A follow-up needs neither a fresh catalog
   launch nor a new one-off worker.
4. On successful re-admission the host keeps the worker ID and same
   built child, re-arms its timeout and sends another message. It clears
   the previous current result and delivery reference. A prior answer
   in conversation history and a separately retrievable result version
   are different things. A failed follow-up can therefore leave the
   original good result unavailable from the current-result slot.
5. At shutdown the host stops work, joins cleanup and disposes child
   resources. A model switch through `/models` can rebuild this host
   within an otherwise continuous root conversation. The old worker is
   no longer addressable when its owning host closes. Root session ID
   equality alone is insufficient. Reopening chat builds a new host. The
   [Activity journal](../../apps/cli/src/chat/session-activity.ts)
   can display bounded results or omissions. The root may also have
   received a framed report. Neither constitutes a callable child.
   Saving a specialist saves a reviewed definition, never this conversation.

**Where a copy can survive.** The [chat host](../../apps/cli/src/commands/chat.ts)
formats a worker result or question as data and batches frames at the
next safe boundary. The operator sees a notice. Parent history can
contain a user-role message with the worker name, identifier, assignment
and answer or question. The child may have finished long before that
delivery if the parent was busy. Even without a manual attachment,
there can be evidence in the parent after the child disappears.

The [session exporter](../../packages/core/src/export/serializer.ts)
builds an executable prompt from user text and also keeps ordinary text
in transcript metadata. Excluding a delegation tool from grants does
not remove an already embedded report. This is a code path to test,
not a claim that the incident produced an exported file. New permissions
need an explicit [end to the original return path](../roadmap/phases/mvp-12/worker-choice.md#return-a-settled-result)
and [origin checks on later use](../roadmap/phases/mvp-12/recovery.md#preserve-the-origin-of-automatic-worker-messages).
For example, a parent allowed to receive a review once should not
silently forward it to a different provider after a model switch.

| Child state | Current response to follow-up |
|---|---|
| Starting | Wait for the first turn to begin. |
| Running | Queue a labelled message for a safe boundary. Up to eight follow-ups can wait. |
| Waiting on a question | Supply the person's answer through the separate answer action. A follow-up cannot answer it implicitly. |
| Draining its descendants | Wait until settlement. Only the immediate parent can steer each child. |
| Completed with a live owner | Reacquire a shared slot and reuse the session. A full tree can refuse. The default worker timeout is 15 minutes and is re-armed on reopening. |
| Failed, timed out or stopped while active | The current host refuses continuation. Stop on an already settled success leaves its disposition intact. |
| Closed or restored history only | There is no live target. Starting another worker requires a new admission. |

See the [existing host tests](../../apps/cli/src/delegation/host.test.ts)
for queued sends, timeouts, re-admission, descendant draining and stale
delivery. The [shared bounds](../../packages/shared/src/delegation.ts)
limit the worker's result to 32,000 characters. The operator transcript
has separate entry and text bounds. None of these is a guarantee about
what fits in the next model request. The [one-off builder](../../apps/cli/src/delegation/catalog.ts) sets
`max_turns` to eight. The first engaged child turn counts. Tool requests
within a turn do not each consume another turn. A queue of eight pending
messages is a separate bound and offers no promise that all can run.
A catalog child can have different authored limits. Its clamped
definition also retains its [memory policy](../decisions/0095-what-an-agent-session-remembers-across-turns.md).
Under `none` the next request has no earlier conversation. A window
can exclude the original task. A summary is a lossy projection. The
one-off role is labelled data in the first message and may leave the
effective context. An ID alone cannot promise that role is still visible.

The host's elapsed interval starts
at original launch. Reopening after a long idle gap can include idle time
in the displayed interval. Distinguish lifespan from active time.

### Which context is really reused

The [session implementation](../../packages/core/src/engine/agent-session.ts)
appends the user message and final assistant text on successful turns.
It can use bounded tool receipts, history selection and compaction.
Intermediate tool payloads and provider reasoning signatures do not form
a replayable cross-turn conversation. The worker factory suppresses
speculative after-turn compaction. A real follow-up can still need
compaction before sending. The root's unrelated discussion is not
automatically injected. Pass the specific new evidence the worker needs.

This creates a useful middle ground. The same worker may remember its
earlier interpretation of a file without having the text of that file
available. A targeted reread of a changed range can be necessary.
Conversely, creating a fresh worker with every file pasted back into
its prompt can waste context and broaden exposure. Neither the word
“same” nor a high cache percentage establishes that evidence is fresh.

### Why a workflow node behaves differently

The [node runner](../../packages/core/src/engine/agent-runner.ts) resolves
an authored prompt, assembles system instructions and a user message and
executes an agent turn. Multiple model and tool rounds can occur **within**
that turn. A later invocation assembles a new request. A template can
explicitly reference a prior output. That passes data to the next job,
without importing the producing session. A saved workflow checkpoint
can preserve eligible graph progress under [ADR-0195](../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md).
It does not turn a terminal node into a chat session. The inline host
does not create a durable independent run in the first place.

### Additional controlled evidence on 2026-12-17

Three temporary, offline Vitest cases extended the setup from
[catalog-worker.test.ts](../../apps/cli/src/delegation/catalog-worker.test.ts)
in a disposable home. They exercised the actual delegation host, chat
session builder, workflow path and packaged Savant adapter. The transport
was replaced with scripted responses. The tests inspected outgoing
message roles and unique synthetic markers. They required no private
files, account or live inference. They are separate from the original
171 tests.

| Controlled case | What crossed the adapter |
|---|---|
| A direct worker made three reads in the first tool round and returned an answer. The parent completed an unrelated turn. The host sent a follow-up to the completed worker ID. | The next child request had system, user, assistant and user roles. It contained the first task, first answer and follow-up. The raw file marker present on the previous tool round and the unrelated parent marker were absent. The worker kept its ID. Synthetic cumulative usage rose from 60/24 to 90/36 input/output tokens. |
| Within that case a new child was created with the same name, then the host closed. | The new ID differed and neither prior task nor answer was present. Sending to the old child after closure was refused without another request. |
| Two sequential workflow nodes shared one agent reference, used distinct literal prompts and had tools disabled. | The second request contained only the second task among the markers. Neither first prompt nor answer crossed automatically. |
| Repeat with tools enabled and three successful reads in the first node. | The extra within-node round occurred. The second node still lacked the first prompt and answer. |

The first two rows are one test. The other two are variants of one node
fixture. Three further controls checked the difference between passing
an output and retaining a session, and what happens to the first report
when a follow-up is refused.

| Additional control | Observed outcome |
|---|---|
| Explicitly pass the first answer into the second node's prompt using a prior-output reference. Run once without tools and once with the earlier reads enabled. | Both requests included the referenced answer as part of a new user message. Each had only system and user roles. The first node's task was absent. Sharing output works without conversational continuity. |
| Set the worker budget to 84 synthetic tokens. Let its first two calls consume exactly 60 input and 24 output tokens. Complete an unrelated parent turn, then ask the worker to continue. | The next worker send was blocked. The worker showed failed, and neither model status nor the host's current result returned the prior answer. Receiver count stayed at three including the parent. This does not establish that all historical copies were lost. |

All six cases passed with the stated expectations. In the explicit
reference pair the expected marker was the scripted first answer.

Two additional timing controls separated the child turn limit from
local transport saturation. With the same two-call initial child turn
and one intervening parent request, adding a 40 ms interval in this
fixture allowed child turns two through eight. Turn nine ended at the
eight-turn cap. The receiver saw ten requests in total and none for
turn nine. With back-to-back sends, the eighth child turn instead
reported a generic route, credential or policy refusal. A transport
observer identified `ProviderRouteCapacityError` before that send.
There were nine receiver calls in that case.

The [route transport](../../apps/cli/src/providers/route-transport.ts)
has its own maximum of eight active permits per provider and route,
independent of child turns or workflow concurrency. The [validated
fetch](../../apps/cli/src/engine/validated-fetch.ts) releases a permit
after retained work settles. The [adapter](../../apps/cli/src/providers/route-adapter.ts)
maps capacity to `route_busy` but shares a generic human explanation
with other admission failures. This is a scheduling-sensitive local
control. It does not establish a provider outage, a permanent permit
leak or a cause of either historical unconfirmed send. Use explicit
disposal barriers to test it. Sleeping for 40 ms is no production remedy.

The driver addressed the host directly. This
proves context transport on the tested path, not that a model will choose
the correct worker in natural conversation. The tests did not demonstrate
long-history fidelity, reuse after restart or a live provider's response.
[Q26–Q29](../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys)
must exercise those boundaries on the integrated hosts.

### Choosing the right recipient for later work

Consider a reviewer that found a race in a queue. Several turns later
the user asks whether a change has fixed it. The original reviewer can
reuse its understanding of the failure and read just the changed code
and tests. If the user asks for an independent opinion, that same context
can anchor the review to a previous interpretation. Start fresh and keep
the first verdict out of the second review. Compare both only afterwards.

| Approach | Benefit | Failure mode and appropriate use |
|---|---|---|
| Always start fresh | Isolation and independent evidence | Repeated reads, repeated explanations and lost task history. Good for blind checks. |
| Always continue | Preserves available history | Stale beliefs, unwanted disclosure, context pressure and hidden dependence. A weak default for unrelated work. |
| Transfer a reviewed summary to a new agent | Portable, small and easy to inspect | Omissions and loss of nuance. Identify the source and label the receiver as new. |
| Select by task and current evidence | Preserves context when it helps while keeping independent work possible | Requires reliable identity, bounded retention, freshness checks and an explanation of the choice. |

Prefer the last approach. A completed job should be immutable while
its agent can acquire another assignment. Preserve prior accepted
deliverables even if a follow-up fails. A new investigation of the same
subject after final synthesis is linked work. It must not rewrite an
earlier terminal run or silently refresh a prior deadline or budget.
The [earlier child execution analysis](chat-child-execution-2026-12-04.md#continue-from-the-last-safe-boundary)
also considers durable recovery. The new [continuity decision](../decisions/0242-continue-eligible-agents-across-chat-turns.md)
specifies what the live chat can safely promise.

## From a retry loop to managed work

The original failure loop generated a definition, ran it, guessed at
the reason, changed the definition and ran the group again. Two useful
design comparisons are separating discovery from assignment and
[retaining successful steps during selective recovery](https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html).
Separate [observation, new instructions and acknowledged changes](https://docs.temporal.io/encyclopedia/workflow-message-passing)
so that reading progress never starts work. Relavium must independently
check current files, recipients and charges before relying on an earlier
result.

| Form | Best fit | Important boundary |
|---|---|---|
| Saved YAML | Versioned, repeatable work, CI, gates and governed automation | The reviewed graph is stable. Generated answers can still vary. |
| Inline generated workflow | A bounded read-only job with known structure and no project write | Preserve today's contract while improving evidence and refusal quality. |
| Root-managed dynamic workflow | Discovery, evolving teams, follow-up, independent checks and selective repair | Keep pending work revisable, execution host-controlled and settled facts immutable. |

### Operations the model needs

The investigation used these candidate names to express user needs.
They are not registered tools or a proposal to introduce eight separate
commands. Combine related operations when that reduces context overhead.
The admission and dispatch checks apply regardless of the final names.

| Candidate | User outcome |
|---|---|
| `workflow_validate` | Preview the graph, required data, compatible models, effective limits and missing approvals. |
| `workflow_start` | Start authorized work once and return a live identity. |
| `workflow_status` | Observe progress, questions and blocked tasks without side effects. |
| `workflow_results` | Inspect settled, versioned evidence and identify omissions. |
| `workflow_retry` | Repair an eligible failed task after checking prior delivery and costs. |
| `workflow_control` | Pause, stop, send guidance or request another assignment for an eligible agent. |
| `workflow_replan` | Admit a checked revision with new jobs and a visible difference. |
| `workflow_save` | Offer a separate operator-reviewed snapshot for representable work. |

### An interaction worth testing

```text
Project review                                      06:42 elapsed
Discovery       Savant High     142 files identified    4 jobs
Reviews         3 usable        1 needs attention
  Security      Savant Max      Report 1 available
  Types         Savant High     Report 1 available
  Tests         Savant High     Report 1 available
  Docs          Savant Low      Read starts beyond file end
Synthesis       Grok 4.7        Waiting for documentation

Retaining 3 reports. Proposing one smaller read with the same reviewer.
Usage           384K input      26K output      Cost unverified
Inspect         Review repair   Stop            Back
```

These are illustrative values and action labels. The user must be able
to inspect the model, effort, task, progress, attempt count, time,
usage, missing evidence and effects of stopping. Show the reason for a
replacement and whether previous context is available. The user should
see meaningful changes without reading a stream of identical failed
workflow tool rows. [Activity](../roadmap/phases/mvp-12/delegation.md)
is the existing home for this inspection.

### Preserve the original acceptance scenario

Use this synthetic equivalent of the Turkish request alongside its
[English counterpart](../roadmap/phases/mvp-12/dynamic-workflows.md#reference-journey).

> SubQ Savant ile projeyi keşfet. Keşiften çıkan işleri paralel inceleme
> ajanlarına dağıt. Her ajan için işin zorluğuna göre uygun reasoning
> düzeyini seç. Bulguları bir Grok ajanıyla birleştir ve akışı şimdi çalıştır.

Then ask the security reviewer several turns later to check a change.
Repeat asking for a fresh independent opinion. Verify that the first case
retains permitted context and the second receives no previous verdict.

| Original priority | Required proof | Delivery owner |
|---|---|---|
| P0 · Validity | Produce an executable graph, check supported effort and output space, distinguish bad reads, invalid batches, empty text and actual causes. | 3I.1, 3H and catalog evidence |
| P0 · Recovery | Preserve successful independent jobs, recheck changed dependencies, retry only safe work and reconcile every attempt and omission. | 3I.1 and 3I.3 |
| P1 · Orchestration | Discover the real scope before forming the team. Let the root direct live work and choose an eligible existing or new agent. Only verified, authorized evidence reaches synthesis. | 3I.2–3 and [continuity](../roadmap/phases/mvp-12/agent-continuity.md) |
| P1 · Experience | Show accurate usage, time and gaps. Let the user intervene, stop, reopen history and review a reusable snapshot. Include large projects, multiple providers, performance and security checks. | 3I.4 and unit 11 |

The four delivery increments in [MVP-12](../roadmap/phases/mvp-12/dynamic-workflows.md#delivery-and-dependencies)
sequence the work by dependency. The original priority order explains
why reliable evidence and preserving successful work come first.

## Product conclusion

Improved authoring examples help with syntax. The decisive change is to
return control to the root between decisions, expose current eligible
models and give each branch a verifiable outcome. Keep ordinary saved
workflows predictable. For exploratory work let the scout determine the
next tasks, preserve accepted work, repair only a proven gap and let the
person decide whether incomplete coverage is acceptable.

Completing a task should release execution capacity. Keep the eligible
conversation available separately so a later instruction can go back to
the reviewer who investigated the issue. Tell the user what that agent
can still see. For an independent review start with clean evidence. If
only a report survives, offer inspection or a deliberate handoff. The
[delivery plan](../roadmap/phases/mvp-12/dynamic-workflows.md) owns the
work and the [integration checks](../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys)
own the evidence.

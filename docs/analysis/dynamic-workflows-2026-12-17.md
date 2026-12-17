# Why a parallel project review never reached synthesis

**Investigation** · 2026-12-16 session, recorded 2026-12-17 · `development` at `35fcd3bd1` · [MVP-12 plan](../roadmap/phases/mvp-12/dynamic-workflows.md)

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
the high default, minimal to low and xhigh to max. None is unsupported.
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

## Assessment of the surviving report

Treat a worker's claims as leads. The following checks demonstrate why
a synthesis needs sources, verification status and explicit gaps.

| Lead | Assessment at the inspected revision | Decisive follow-up |
|---|---|---|
| Duplicate spend | [Acknowledgement](../../packages/db/src/route-spend-store.ts) does not inspect every change count. Only certain priced receipts require a match. Double charging was unproven. | Repeat settlement with missing, matching and already acknowledged receipts. |
| Invalid spend rows | Per-row checks and [aggregate replay](../../apps/cli/src/providers/route-spend-replay.ts) differ. | Inject inconsistent rows whose totals look valid. |
| Capacity overflow | Non-negative checks and subtraction reject exhausted capacity in the inspected path. | Exercise boundary amounts before claiming a bypass. |
| Cross-server tool collisions | [Discovery refresh](../../packages/mcp/src/manager.ts) builds a fresh set. Reviewed names also constrain dispatch. | Compare two servers across refresh and actual resolution. |
| Misplaced comment | Confirmed in [limits](../../packages/core/src/limits.ts). | Correct at source during the limits review. |
| Similar clamps | [Output cap](../../packages/llm/src/output-cap.ts) has different eligibility conditions. Similarity alone proves no defect. | Compare both paths against a shared set of route cases. |

## Product conclusion

Improved authoring examples help with syntax. The decisive change is to
return control to the root between decisions, expose current eligible
models and give each branch a verifiable outcome. Keep ordinary saved
workflows predictable. For exploratory work let the scout determine the
next tasks, preserve accepted work, repair only a proven gap and let the
person decide whether incomplete coverage is acceptable. The
[delivery plan](../roadmap/phases/mvp-12/dynamic-workflows.md) owns the
work and the [integration checks](../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys)
own the evidence.

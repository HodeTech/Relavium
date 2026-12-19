# CLI incident source register

[Diagnose mode](diagnose-mode.md) · [Evidence rules](../../../decisions/0234-record-classified-cli-failures-without-user-content.md) · [Local custody](../../../decisions/0235-keep-diagnostic-recordings-under-local-operator-control.md)

## Observation boundary review

A classified failure can be invisible to the person or recovered before
the final result. Count the occurrence once at its origin when known.
A later parent failure without a proven cause remains distinct. Never
correlate by time, user text or rendered wording.

Before introducing an engine observation, exercise three existing
[suites](../../../../packages/core/src/engine/) at `ab294cb75`.
The turn, session and M2 end-to-end harness passed all 433 cases.

| Reproduction | Available information | Gap and owner |
|---|---|---|
| `agent-session.test.ts`, retries a retryable failure | One normalized rate limit, then a successful reply. The completed turn reports success. | Only `agent-turn.ts` receives that internal chain attempt. |
| `m2-e2e-harness.e2e.test.ts`, flagship retry and failover | Three provider failures across two dispatches, one node retry and one cost update. | Inferring provider failures from retries or billed calls loses individual attempts. |
| `agent-turn.test.ts`, recoverable host execution failure | A failed read can become a tool result and the turn can succeed. | `agent:tool_result.success` also covers a normal refusal. A fatal tool dispatch can omit a result. The live tool observer is optional, with consumer-specific coverage. The dispatch owner still knows the classification. |

**Reviewed port (2026-12-19).** Add one optional synchronous `onTurnFailure`
to the existing session and workflow dependencies. Forward it to the
shared turn implementation including compaction. It receives only
a new discriminated union with these fields.

- A failed provider attempt supplies the closed reason class, positional
  attempt number and a coarse delivery fact from the normalized chain
  result. Distinguish an unknown delivery from a confirmed refusal.
  Keep real failures separate from cooldown skips, late coverage and
  cancellation. Link a later recovery only inside the same chain
  operation. A successful call alone produces no observation.
  Independent review identified a native repair predecessor with the
  same position. Count each physical occurrence, including that predecessor.
  Ignore final receipts. Pass an ephemeral symbol per chain operation.
  The CLI assigns recording-local ordinals and never serializes the
  symbol. Give the recovery its own order, retaining the initial reason.
- A tool failure supplies a fixed class at the classified result or
  refusal boundary. Skip an ordinary user decision, a pause to ask a
  question and cancellation. A declined or failed operation with an
  uncertain effect needs its delivery qualification. Include no tool
  name, destination, ID, feedback or duration-derived guess.
  Include classified returned failures once, excluding journal replay.
  Keep approval wiring faults, unresolved effects and managed-command
  attention distinct even when cancellation wins.
- No full tool result, attempt record, exception, pipeline context or
  free text is an argument. A throwing observer cannot affect accounting,
  authorization, retries, error propagation or the public event stream.
  The host chooses the subscription. No new listener on a stream,
  general logging port, vendor type, platform import or producer-side
  persistence. The LLM seam already carries normalized outcomes.

After wiring, those cases and `turn-failure.test.ts` passed all 437
tests. The workflow harness saw three failures and the successful
fallback in two distinct operations. A throwing callback left the one
charge, retry, gate and resumed output intact. The session harness
saw the rate limit and recovery despite a rejecting observer. The tool
harness saw one recoverable execution failure and the successful reply.
Direct checks covered native repair, late acknowledgements, overlapping
operations, unsuccessful returns, refusals, replay, cancellation,
managed effects and getters. These are producer tests only.

## Register before wiring

These are producer checks to run with and without the recorder.
[Source inventory](../../../analysis/diagnose-mode-2026-12-16.md#source-inventory-and-implementation-owners)
owns the population. The [closed vocabulary](../../../../packages/shared/src/diagnostic-incident.ts)
owns the machine codes and fixed report wording. Do not count a
rendered notice, read from history or Activity update again.

| Family | Existing observation or missing fact | Evidence to reproduce |
|---|---|---|
| Startup, CLI, authoring | Command entry after the global parser, configuration and typed command refusals | Invalid config, validation failure, early grammar outside activation |
| Workflow | Driver after its run guard, inline workflows and Home sample | Warning, retry, failed or paused work, timeout, settled failure and normal cancel |
| Session | Existing stamped consumer for Home, standalone, plain, JSON, print and agent execution. Budget warning at the governor | Failed tool under a successful turn, failed compaction and turn, normal rejection, warning with no display |
| Delegation | Child observer and first settlement, then parent delivery | Launch failure, failed nested child, late or uncertain delivery with a successful parent |
| Provider | Chain attempt, explicit provider and route checks, account refresh and catalog fallback | Recovered refusal, unknown send, stale list, unreachable endpoint and caller stop |
| Tools and access | Tool owner, reviewed file writes, Web, MCP startup, discovery, result, teardown and key lookup | Unsupported operation, returned error, partial write, unexpected denial, failed close and routine refusal |
| Storage | Store boundary, persister, history readers, resume and maintenance | Unreadable store, partial append, skipped or failed sweep, same failure before a healthy DB |
| Runtime | Native exit and background owners, terminal output and process warnings | Suppressed warning, failed sink, recoverable rejection, late fault and process termination |

No reliable observation covers an import before admission, native abort,
hard kill, power loss or complete resource exhaustion. A missing close
record does not prove the cause of termination. A provider or child can
hide its own internal failure. Only the outcome exposed to Relavium
is in scope. Diagnostics cannot inspect opaque SDK or child output.

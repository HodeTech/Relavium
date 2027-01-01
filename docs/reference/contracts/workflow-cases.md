# Portable workflow cases

- **Decision**: [ADR-0292](../../decisions/0292-rehearse-portable-workflow-cases-without-launch-authority.md)
- **Owner**: `@relavium/authoring` validates the data. The CLI admits
  the selected artifact. [Core](../shared-core/run-plan.md) executes
  the selected rehearsal in isolation.
- **Scope**: [Fixed procedures](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-m)
  selected explicitly by a person in an interactive host.

## File

Select the canonical project file
`.relavium/workflows/<slug>.relavium.yaml` through the existing reader.
Keep the writer and reader in the same nearest project within the
work root. A Git root can contain multiple project catalogs. Verify
the published file, project and workspace identity before offering
the companion. Recheck the selected project on every use.
Require a portable slug, excluding reserved device names. Bound a version
1.0 workflow to 256 KiB and 45 nodes for rehearsal. Offer a separate
sibling `<slug>.relavium.cases.json`. Resolve the sibling from the
original declaring directory and the accepted workflow ID. Never follow a
path from the case file. Refuse aliases, ambiguous destinations,
non-regular files, invalid UTF-8 and unsupported versions. Enforce a 64
KiB case file limit before parsing. Use the
[canonicalJson](../../../packages/shared/src/canonical.ts) encoding of the
strict schema followed by a single LF. Reject duplicate keys, unknown
fields, noncanonical bytes and invalid or unsafe numeric values. Human
review shows decoded values.

For recognized review refusals, show fixed correction hints for the
procedure profile, extra settings, ordered join, external steps, example format or
expected outcomes. Do not interpolate file content, exception text or
paths into these hints. Preserve separate file and write errors.

Workflow discovery, parsing and normal execution ignore the companion.
Import does not execute. Rehearsal needs explicit selection. A write uses
fresh review of the complete content and destination. The case file cannot
change the workflow's producer profile. The workflow and its cases have
independent save outcomes. An interrupted second save leaves the first
artifact in its actual state. Publish each new file with independent
no-clobber and parent checks through the reviewed native write owner.
Refuse writes in Plan. A revised file needs a new unoccupied destination.
Retain saved cases until the operator removes them. An unsupported
identifier or example restricts only this profile.

## Starting from a chat

When a completed, eligible foreground comparison or release review is
still available, offer its question separately from session export.
Require an explicit narrower goal. A new three-pair draft uses the same
synthetic examples available from Home. It never includes the original
inputs or an approval from the review. Withdrawal before acceptance closes
this choice. A refusal leaves the review untouched. After acceptance the
independent draft has no right to read that job.

The ordinary **Create a comparison with human review** starter is a
separate authored workflow. With three equal pairs it records that no
decision was required. Otherwise it presents the six supplied values,
pauses once and records approval or rejection alongside the comparison. A
rejection can leave the run completed. Read the actual decision. It grants
no additional action. Use ordinary launch and gate review. Neither this
starter nor the read-only CI diagnosis qualifies for the two case
templates below.

## Version 1

Use a strict object with the following fields. Each identifier is a
lowercase ASCII letter followed by up to 47 lowercase ASCII letters,
digits or hyphens. Reject reserved object keys, duplicate identifiers
within a collection and unrecognized vocabulary. No file paths,
credentials, free prose, code, tools or model responses are fields. Both
objectives reserve `start`, `split`, `combine` and `answer` as node IDs.
Comparisons also reserve `check`. Decisions reserve `decide` and `denied`
instead. A nonempty graph begins with the `start` input and the `split`
parallel node. Require its declared branch order and the exact bindings of
each admitted companion. An empty inventory uses `objective: compare` with
`items: []` and proceeds directly from `start` to `check` to `answer`.

Values are approved public synthetic examples. A host refuses recognized
sensitive material before display or save.

| Field | Meaning |
|---|---|
| `version` | Integer 1 |
| `workflow` | Exact admitted workflow ID |
| `objective` | `compare` or `joint-approval` |
| `oracle` | `ordered-pairs-v1` for comparisons, `all-approved-v1` for decisions |
| `items` | Ordered distinct checks. At most 20 for comparisons. Exactly one for decisions |
| `cases` | One to 128 distinct named synthetic examples |

### Comparisons

A comparison item contains `id`, `left`, `right`, `unit`, `leftProducer`,
`rightProducer` and `independent`. Names are identifiers. Use a single
common unit from `count`, `milliseconds` or `seconds`. The final field is
Boolean. Require distinct producer and input identities across the ordered
sides. Each presented producer must supply exactly one side. Match actual
observations by label, value and position. Report any changed binding.
Require an exact producer match for each independent pair. Within one
review, reject a renamed or swapped producer paired with a stale
companion. Across two freshly reviewed revisions with their own matching
companions, a producer rename or swap alone can preserve a value-only
result. Independence establishes only the direct projections of the
supplied inputs. The workflow declares exactly these required numeric
inputs without defaults. Each producer is a transform. Require exactly one
observation per producer equal to `{label, value}`, with the bound input
name and its supplied value. In item order and left before right, require
their exact array in the `combine` concat merge, followed by the `check`
transform and sole `answer` output. Structural review checks the graph
and bindings. Rehearsal checks the observed values and requires the same
strict report at the consumer, output and terminal result. It contains `unit`, `sources` equal
to the join and `direction` equal to the independent oracle. The older
[example](../../analysis/agent-workflow-improvement/workflow-controls-2026-12-30.md)
without units requires an explicitly reviewed revision.

A comparison case contains `id`, `values` and `expected`. The values
object supplies one safe integer per named input, without undeclared keys.
Use the case named `baseline` for the reference vector. `expected` is the
exact ordered array of directions over the items. Use −1 for left smaller,
0 for equal and 1 for left greater. Verify the vector independently before
rehearsal. A partial suite can omit coverage cases, never the baseline.
For a complete suite, for each input include both a change to that input
alone that alters its direction and an omission of that input alone from
the baseline. Only an omission uses `expected: "missing"`. Require the
single corresponding `missing required input` admission issue with no run
or node started. Exercise equality and both directions per pair across the
suite. Keep the six original single-input changes in the control and add
any missing outcomes. Comparison skips are unsupported. Distinct producer
identities, labels and equal values alone cannot prove origin. If
`independent` is true, require each producer to use the approved direct
projection of its own bound input and observe the individual changes.
Match the parsed expression byte for byte against the host's template. For
input `al` the template is `({label: 'al', value: inputs.al})`. For an
input such as `a-l`, use `({label: 'a-l', value: inputs['a-l']})`.
Substitute the exact validated name at both occurrences. Decline unproved
mappings. Never infer independent external sources from supplied numbers.

Empty inventory requires `compare` with `items: []`, no numeric inputs, no
producers or join and a baseline with empty values and directions. Require
exactly one explicit report at `check` and `answer`, unit `count`, empty
sources and directions. Explain the empty inventory. A missing or null
report fails. This cannot discharge a nonempty assignment.

For example, this canonical file describes an individual baseline. Its
suite still lacks the changes and omissions for `al` and `ar`.

```json
{"cases":[{"expected":[0],"id":"baseline","values":{"al":5,"ar":5}}],"items":[{"id":"a","independent":true,"left":"al","leftProducer":"al","right":"ar","rightProducer":"ar","unit":"seconds"}],"objective":"compare","oracle":"ordered-pairs-v1","version":1,"workflow":"one-pair"}
```

### Joint approval

A decision item contains `id`, `first`, `second` and `guarded`. Use
distinct node identities for the two approval gates and the harmless
guarded transform. Follow the [two-gate
fixture](../../analysis/agent-workflow-improvement/workflow-controls-2026-12-30.md)
with the bound gates feeding `combine` in order, then `decide`, then the
guarded or `denied` transform and sole `answer` output. A decision case
contains `id`, `first`, `second`, `order` and `expected`. Each answer is
`approve` or `reject`. Order is `first`, `second` or `concurrent`.
Expected is the number of guarded executions. Only two approvals permit
one. All other outcomes require zero. Cover each of the four pairs in all
three orders.

Map the two pause identities to their run and node before submitting
either answer. In 1.0 use that mapping for resumed events. Require exactly
one matching decision per gate. Map `approve` to `approved` and `reject`
to `rejected`. Check the order for sequential answers and await both for
every case. Neither branch can start early. Check
`node:completed.selected` for `decide`. Require one execution of the
selected transform and exactly one `node:skipped` with `branch_not_taken`
and no start for the other. Match the selected result, output and terminal
`answer` to `{"value":"YES"}` for two approvals and `{"value":"NO"}`
otherwise. Repeated or conflicting late answers must add no decisions or
work. Substitutes exist exclusively within each synthetic run.

## Evidence

The pure parser and objective checker reject invalid data before
rehearsal. Use a fresh in-memory engine with controlled time for each
selected case. Enforce separate work, wall-time, expression and
cancellation limits. Admit only supported 1.0 input, output, parallel,
merge, transform, condition and simulated human gate nodes. Reject
external context, `save_to`, retries, incompatible timers, network, media,
agents, credentials, persistence and missing substitutes before execution.
A controlled provider exercise keeps its own identity. Require the entire
applicable graph, observations and terminal state. Record the first
divergence and affected outputs. Exercise unavailable substitutes
separately.

Distinguish individual passing, failing, stale and untested cases. A
partial suite remains incomplete. Bind the review-local report to the
reviewed bytes, effective definitions and references, objective and
inputs, case bytes, oracle, runtime and profile. A change invalidates
applicable results. Closing the review or restarting clears the report. A
saved artifact reopens as untested. Repeat the applicable suite before
describing the new candidate as verified.

## Historical comparison

Selecting two synthetic cases uses outcomes from this open review.
A single-case rerun labels previous observations for other cases as
earlier when the source and companion bytes still match. A requested
case that cannot run never inherits a pass. Only a complete rehearsal
can establish a new full-suite result.
After a full passing rehearsal the operator may select a second project
workflow with a companion. Inspect its goal, bytes, synthetic inputs and
expected answers. Rehearsal needs its own confirmation. Selecting cases to
compare does not execute either definition. Match check IDs before looking
at outcomes. Distinguish changed bindings and units, producers,
membership, definition and input changes. Missing evidence and changed
obligations cannot establish resolution. Missing controls on either
side or an incomplete second rehearsal require inspection of the
whole current plan, even if the selected examples passed. With the same graph and
bindings, changing the independence requirement in either direction
requires review of both producers and all their downstream consumers.
Include the steps affected by input changes as well. List the whole
current plan if the affected set cannot be established, including a
changed definition, changed membership or missing evidence. Keep the
previous finding historical even when the sample output is unchanged.
The list guides inspection. A fresh rehearsal submits each admitted
example to the full graph. A missing required input prevents execution.

An independent read of two actual [run histories](../cli/home.md) uses
full operator-selected run IDs. Use only durable, finished runs of the
same workflow in the current canonical project. Read both through one
local, read-only SQLite transaction. Apply the existing history document,
event and step bounds. Require both historical definitions and unambiguous
node identities. The first profile admits only manual local 1.0 histories.
The ordinary writer leaves the admission marker empty. Require that row,
no private binding, no custody or composition membership and a matching
local start with the same workflow ID. Require a continuous durable
history from zero through a single terminal matching the recorded
outcome. Check the complete ordered [event projection](../shared-core/database-schema.md#run_events).
Require consecutive numbers except for a nonterminal jump whose
later row carries the exact predecessor verified at append under
[ADR-0296](../../decisions/0296-verify-durable-predecessors-in-workflow-comparisons.md).
Reject unsupported jumps even on older installations. A consecutive
pair must have no link. Show the count of verified gaps and flag
changes in step status or recorded starts separately from declaration
changes. Keep actual values private. Reject
any admission event, additional start, workflow metadata, composition
node, graph over 200 nodes, deleted row, truncated read or unrecognized
event. A definition can supply a step row without a recorded start.
Compare recorded attempts only. For started steps compare the engine's
[execution types](../../../packages/core/src/dag.ts) with the authored
definitions. Unstarted rows can use the authored name. Match each
completion, failure and intermediate retry to its latest start on the
same node and attempt. A skipped node cannot also have a dispatch.
An ordinal above one must follow a retry for its immediate predecessor.
Cancellation during backoff can finish that predecessor without another
start. Reconcile the number of starts and every durable status with the
events in order. A budget continuation can restart at one, even after
a higher attempt number. The writer closes all matching rows at once.
Use the latest observed state for the step, regardless of ordinal.
An authored gate needs its own start, pause and decision in that
order. A generic step completion cannot stand in for a decision.
Match the pause to the authored gate type and apply the
[engine decision rules](../../../packages/core/src/engine/gate-decision-fit.ts).
Match the gate ID when the decision records one. The original
1.0 decision can omit it. A pending gate can remain stopped after
cancellation. A gate deadline can instead record a non-retryable
`run_timeout` failure without a decision. A later decision conflicts
with that failure. In a completed run every observed node must
have completed, received a valid gate decision or been skipped.
A recorded failure, wait or pending retry conflicts with that outcome.
An interruption can leave a durable step without a terminal event. Conflicting evidence or failure to read either history leaves
the comparison unavailable.

Use the [shared suspension reader](../../../packages/shared/src/run-suspension.ts)
to pair pauses and decisions across pages. Show the recorded interval
for each gate in order of first observation and number decisions in event
order. Identify a missing opening explicitly. A timeout can approve
only under the recorded approval policy. Reject conflicting grants,
including any amount on an approval without an allowance.
An inline answer can precede any aggregate pause. If the writer
records a pause, its gate list must name every currently open gate
exactly once. A media-only pause can have an empty list.
An authored approval and a budget decision have separate meanings.
The budget authority and its companion events describe one pause.
An approval permits a new agent attempt. A parked attempt cannot
complete in place of that continuation. Withhold a contradictory
comparison. A missing endpoint, unsafe difference or reversal of the
event clock leaves the duration unknown. Concurrent intervals can
overlap and include time offline. Do not total them as human effort.
Display the decision kind and a recorded timeout marker only. Never
display the actor, payload, gate ID, allowance or approval amount.

Compare recorded steps separately from the current YAML. Identify shared,
added, removed and unresolved steps. Compare the recorded rule, agent,
declared model policy and tool policy separately from observed attempts
and tool activity. Preserve the existing cost qualification. Never display
prompts, stored inputs, tool output, grants or authority data. Missing
history about actual routes, human wait, inputs and verification leaves
the effect of a change unknown. Require a complete fresh run. No
recommendation about relative performance, semantic equivalence or
resolved findings follows from a successful execution.

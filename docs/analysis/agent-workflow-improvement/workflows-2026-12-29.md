# Turn an investigation into a repeatable workflow

```mermaid
flowchart TD
    B["Brief and acceptance criteria"] --> S{"Is the work known?"}
    S -->|One dependent investigation| C["Agent session"]
    S -->|Unknown scope| D["Adaptive discovery and reviewed revisions"]
    S -->|Known set| G["Proposed bounded work group"]
    S -->|Existing procedure| W["Authored workflow and normal launch"]
    C --> E["Results with source and limitations"]
    D --> E
    G --> E
    W --> E
    E --> P["Review what can be repeated"]
    P -->|Faithful fixed behavior| V["Validate graph, grants and sample outcomes"]
    P -->|Requires live policy| L["Keep the brief or revise the procedure"]
    V --> H["Review file and destination"]
    H --> Y["Versioned workflow"]
    Y -->|Fresh inputs and launch decision| W
```

> Proposed product direction · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

Relavium should help a person discover a good procedure in conversation and
then decide which parts deserve to run again. The transferable unit is the
work the operator intends to repeat, including the evidence the answer needs.
A successful run supplies examples. It cannot authorize the next one.

## Four ways to start, with different owners

| Starting point | What exists | What to preserve in the proposed experience |
|---|---|---|
| Conversational [agent session](../../reference/contracts/agent-session-spec.md) | One ongoing question, direct workers and scoped follow-ups. [Session export](../../../packages/core/src/export/serializer.ts) creates a scaffold | Offer a separately reviewed procedure where the work is representable. Preserve the original scaffold action and warn about conversation content |
| [Adaptive project](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) | Read-only foreground discovery followed by validated revisions. The root proposes changes. The host admits each one | Use a scout only for real uncertainty. No hidden expansion beyond the live profile. Preserve usable siblings on a selective repair |
| [Generated inline or saved workflow request](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md) | A restricted generated document can run inside an interactive turn. A saved slug goes to a launch view | Keep generated validation, private execution, reviewed write and launch as separate actions. A saved request has not run until confirmed |
| [Authored workflow](../../reference/contracts/workflow-yaml-spec.md) | Known graph, declared dependencies, run outputs, events, governance and checkpoint rules | Show where evidence is joined, which branches are optional and why the next node is waiting. Do not change the meaning of old files |

The proposed **work group** is a finite execution option within an eligible
owner. It should fill a gap between single starts and open-ended planning.
A dynamic plan with sixteen slots cannot hide a hundred tasks in one node
or silently open six more projects. First implement groups under their
own reviewed chat admission. Share tested mechanics with other owners where
their semantics match. A future adaptive or authored integration requires
an explicit expansion and resource decision.

The operator can inspect a local catalog without disclosing its names
to the planner. Preserve the [current name-sharing rules](../../reference/cli/chat-session.md#model-authored-workflows-in-chat)
for a supplied, newly saved or expressly shared name. A specialist cannot
inherit the root's discovery rights. Keep a queued request distinct from
the launch decision and the verified result.

## A workflow control that can run today

This is an ordinary authored workflow. Its JavaScript transform is outside
the initial marked private launch profile under [ADR-0196](../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md). Test that profile
with a separately eligible artifact and retain its producer restrictions.

I used the existing local CLI build in a temporary project and home on
2026-12-29, with no provider credentials or model. This synthetic example
tests a known comparison *after* values have been established. It does
not read the manual or observe a real queue. Both values are supplied as
numbers. The [workflow language](../../reference/contracts/workflow-yaml-spec.md)
and [run plan](../../reference/shared-core/run-plan.md#fan-in-branch-order)
own the behavior.

Save this trial input as `review.relavium.yaml` in a scratch project.

```yaml
schema_version: '1.0'
workflow:
  id: compare-limits
  name: Compare local limits
  inputs:
    - {name: guide, type: number, required: true}
    - {name: actual, type: number, required: true}
  nodes:
    - {id: start, type: input}
    - {id: split, type: parallel, parallel_of: [document, implementation]}
    - {id: implementation, type: transform, transform: "({source: 'runtime', value: inputs.actual})"}
    - {id: document, type: transform, transform: "({source: 'manual', value: inputs.guide})"}
    - {id: combine, type: merge, merge_strategy: concat}
    - id: compare
      type: transform
      transform: "({same: run.outputs.combine[0].value === run.outputs.combine[1].value, sources: run.outputs.combine})"
    - {id: answer, type: output}
  edges:
    - {from: start, to: split}
    - {from: implementation, to: combine}
    - {from: document, to: combine}
    - {from: combine, to: compare}
    - {from: compare, to: answer}
```

Run `relavium run ./review.relavium.yaml --input guide=21 --input actual=12 --json`
and repeat with `actual=21`. For the two diagnostic controls change the strategy
and replace the comparison expression with `run.outputs.combine` to inspect the
joined value directly. The actual trials invoked the checkout's
`apps/cli/dist/index.js` with Node. They test the local build, independently
of what an installed release might contain.

| Strategy | Guide / actual | Local observation | What it establishes |
|---|---|---|---|
| `concat` then compare | 21 / 12 | Both labelled records, manual first, comparison false | A deterministic check can detect a conflict without another model |
| `concat` then compare | 21 / 21 | Both labelled records, comparison true | Positive control for the rule |
| `first` then inspect | 21 / 12 | Manual, 21 | Selects by declared branch order after settlement. The implementation branch completed earlier |
| `object_merge` then inspect | 21 / 12 | Runtime, 12 | Later identical keys replace earlier ones. The final object alone cannot explain the discrepancy |

All four exited successfully with seven completed nodes, contiguous event
numbers 0 through 16 and zero recorded model tokens. A completed graph can
perform exactly the merge requested and still lose the information needed
for the user's decision. These observations are consistent with [ADR-0091](../../decisions/0091-first-means-first-declared-not-first-to-finish.md).
Changing established merge behavior would break existing workflows.

**Authoring implication.** When the goal requires comparison, flag a selecting
merge or possible field collision. Show a small sample of both branch outputs
and the projected result before saving. Recommend labelled observations and
an explicit comparator. For a conditional graph bind identity to the surviving
producer. The fixed two-index comparison above is appropriate only because
both branches are required and neither can be skipped. An optional branch
can shift an array index. A selecting merge remains useful when the operator
actually wants the first declared alternative.

## Design the workflow around decisions

For a release review, the operator should be able to inspect five stages.
Each stage answers a different question.

1. **Select the release and inventory.** Show revision, local profile, included
   sources and reason for exclusions. Freeze required identities. A truncated
   listing blocks an exhaustive claim. A verified empty selection and an empty
   model answer have different meanings.
2. **Extract independently.** Separate document and implementation evidence.
   An eligible specialist maps ambiguous statements to the same subject and
   units. Use deterministic transforms where the values are already supplied.
   Neither reviewer should see the other's proposed answer during blind work.
3. **Compare after actual dependencies.** A completed pair unblocks its own
   comparison. An unrelated slow pair need not block it. A default value
   and an effective override are distinct properties. Route incomparable
   inputs to a gap or an explicit review step.
4. **Resolve exceptions.** Retain both observations. Ask one concrete question
   or request a focused review. For an authored graph choose predeclared
   branches. A [human gate](../../reference/contracts/workflow-yaml-spec.md#human_gate-node)
   is an option only for a host and document that admit it. An inline generated
   run cannot acquire that capability.
5. **Deliver.** Produce a discrepancy list, an inventory of checked positions,
   exact omissions and a recommendation. Expose plan revision, source lineage,
   attempts, usage and the last trustworthy step. An operator may promote a
   reviewed result to a separate action through existing policy.

For the first reusable version, fix the input set and procedure. A live
scout that discovers different branches on every run has no equivalent in
a fixed snapshot. A directory with changing membership requires a fresh
inventory and admission. An unbounded map, peer conversation or live
assignment pool is outside the current authored language.

## A portability review before save

The proposed review answers “What stays the same next time?” Existing
[fixed-project preparation](../../../apps/cli/src/chat/adaptive-project.ts)
and the [authoring projection](../../../packages/authoring/src/adaptive-workflow.ts)
are deliberately narrow. For example, the host looks for complete, unlinked
work with suitable inherited choices and occurrences. The projection expects
two to sixteen occurrences starting with a scout and rejects continuation,
optional work and narrower non-synthesis input scopes it cannot enforce.
It requests fresh goal and assignment inputs. Saving a plan does not save
the evidence that made the previous decision correct.

| Review line | Suitable for a fixed copy | Requires a different choice |
|---|---|---|
| Inputs | Fresh typed values, safe required parameters and reproducible source selectors | A hidden chat assumption, ephemeral file, narrowed scope the destination cannot enforce |
| Graph | Explicit executable nodes, known edges, stable producer order and supported predicates | Live replanning, dynamic task generation, continuing an agent or a peer negotiation |
| Output | Labelled observations and a check expressible in the destination with the same failure meaning | A natural-language instruction standing in for a required host check |
| Models | Portable authored intent whose occurrences pass current profile validation | Live account handles, unverified fallback, private deployment binding or changed data audience |
| Authority | Independently reviewed portable grants narrowed at launch | Session permission, expiring return proof, secrets or model-authored widening |
| Recovery | Existing workflow checkpoints, retry and budget contract as explicitly reviewed | A promise to continue an in-memory conversation, replay an uncertain call or preserve an ad hoc omission waiver |

Show three outcomes. **Ready to review** means the destination can enforce
the intended procedure. **Needs input** lists missing parameters or model
decisions and retains the draft. **Requires live work** names precisely what
would be lost and refuses an equivalent-run claim. Offer a clearly different
scaffold only when the user chooses it and export rules allow. Never turn a
protected report into system instructions or save a transient approval in YAML.
Preserve the separate warning for transcript-bearing export under [ADR-0026](../../decisions/0026-session-export-to-workflow.md)
and [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md). Respect the [generated artifact checks](../../../packages/authoring/src/generated.ts).

### Proposed repeatability test

Run a no-effect sample with known facts. Change one input, remove one required
source and reverse finish order. Compare covered positions, genuine differences,
missing input behavior, tool set, recipients, cost bounds and data that would
leave the machine. One matching prose sample is insufficient. At save time show
the file, location, new inputs and unsupported behavior. Validate before the
reviewed write. Reload the exact artifact through the normal parser. Reopen
through Home and test the same inputs through the CLI when supported.
Keep a visible distinction between a preview, a saved file and a completed run.

Include a fresh [authored launch](../../reference/contracts/workflow-yaml-spec.md#authored-workflow-pre-flight)
whose top-level file has identical bytes but a referenced agent has changed.
Recompute the effective plan relative to its actual destination. Review a
changed prompt, permission or audience before launching. Resume uses the
already admitted snapshot. Test it separately from a fresh launch.

### Rerun and change review

On a later run propose an operator view comparing the previous and current
input versions, rules, agent definitions, effective model choices, source
membership and result statuses. Distinguish a changed answer at identical
inputs from a changed source or model. Label missing historical details as unknown.
The initial comparison is descriptive. A changed-items-only run requires a
dependency and freshness proof for every retained claim and a fresh operation
decision. A new run cannot inherit earlier authority. A regular workflow
resume stays under its admitted catalog and checkpoint contract.

## Engine compatibility and future composition

- Preserve [ordered events](../../reference/contracts/sse-event-schema.md),
  per-run sequence numbers and gap detection. Activity can coalesce rendering.
  A dropped rendering update cannot remove durable accounting or a gate.
- The [existing run plan](../../reference/shared-core/run-plan.md) distinguishes
  control dependencies from value producers. Conditions settle unchosen paths
  according to the graph. A skipped required observation still needs an explicit
  explanation in an opt-in coverage review. Do not reinterpret normal static
  failures as best-effort group behavior.
- Retain ancestor-only expression visibility under [ADR-0093](../../decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md) and tool narrowing
  under [ADR-0094](../../decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md). Templates, transforms and merge functions do not read a
  hidden shared board. Never add a new scripting runtime for orchestration.
- Keep workflow budgets and the [effect journal](../../reference/shared-core/effect-journal.md)
  authoritative. Grouping cannot convert a dispatched uncertain action into
  a retryable read. Reconciliation and operator inspection are distinct from replay.
- [Phase 2.6.P](../../roadmap/phases/phase-2.6-conversational-authoring.md)
  reserves the opt-in 1.1 change for authored subworkflows. Keep 1.0 files
  unchanged. There is no proposal here to put a group, loop, racing merge
  or dynamic workflow invocation into 1.1. Future composition should preserve
  parent and child run identities, cap aggregate expansion, reject recursive
  cycles, bind inputs and outputs explicitly, and account for child usage once.
- Future desktop and extension clients should project the same accepted state.
  A canvas can highlight the blocking dependency, proposed change and affected
  outputs. The desktop remains an agent-management center under [ADR-0025](../../decisions/0025-agent-surface-refines-desktop-scope.md).
  **Phase 2 (cloud)** coordination and hosted schedules are outside this design.

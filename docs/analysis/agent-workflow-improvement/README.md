# Designing Relavium agents and workflows around verifiable outcomes

> Product research and design proposal · Updated 2026-12-30 · [Analysis](../README.md) · [Glossary](../../glossary.md)

The [Phase 2.7 plan](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md)
maps these findings to engineering work, operator journeys and acceptance tests.
The experiments below describe the tested revisions. Implementation and
qualification of the proposed features remain open.

**Make it easy to answer three questions after any piece of work. What did
Relavium establish? What could still change the answer? What is the smallest
safe step to finish or repeat it?**

A developer asks whether the limits in a release guide match the program.
They get the three differences, the affected profiles, links to the actual
evidence and one unconfirmed entry. They can inspect that entry without
spending money, correct one comparison, see what changed and turn the reliable
part of the investigation into a reviewed workflow for the next release.
They can also see why the system chose a single investigator for a related
migration question. [Walk through the proposed screens](experience-2026-12-29.md).

That is the product bet. Team size is a constraint when the person requests
it and an implementation choice otherwise. Judge the product by correct
decisions within the person's budget and by how easily they can verify,
correct and repeat the work.

## Why start here

The [December 28 study](../subagent-scaling-2026-12-28.md) identified multiple
limits between a request and an automatic return. Six synchronized runs
recorded 500 successful tool calls each, with only 40 distinct reports
reaching new parent messages in each run. A larger live-worker limit alone
cannot fix that.

Our [controlled chat experiment](experiments-2026-12-29.md) tested a later
decision and the effect of release order. With 100 scripted workers, no
child tools and returns released in
groups of eight, **100 full reports reached successive parent messages,
84 remained in the last delivery request and 76 appeared in the next summary
request**. Reversing the release groups changed which 24 were missing.
Only 52 reports were common to both final sets. Home and standalone chat
agreed. These numbers concern complete bodies in specific requests. They
do not measure model comprehension or prove all copies were lost.

The [80–200 report replay](delivery-boundaries-2026-12-30.md) found a
drop from 80 complete reports to 73 in the next summary when just one
more worker returned. At 200, reversing the return groups produced two
sets of 80 with no common report. This is why the phase checks exact
identities at every delivery boundary.

The [decision trial](reduction-trial-2026-12-29.md) shows how one omitted fact
can reverse a release decision. A [separate assessment control](experiments-2026-12-29.md#separate-valid-evidence-from-a-true-sentence)
shows a different problem. Current evidence and structurally usable output
can accompany an incorrect sentence. A [real local workflow](workflows-2026-12-29.md#a-workflow-control-that-can-run-today)
demonstrates how an explicit numerical check can preserve both sources and
settle a comparison. Together these findings favor checking scope, actual
delivery and the claim itself.

## Recommended design

```mermaid
flowchart LR
    Q["User question and constraints"] --> R["Choose a way to answer"]
    R --> A["One agent or exact check"]
    R --> B["Discover unknown scope"]
    R --> C["Known list in a bounded task pool"]
    R --> D["Existing authored workflow"]
    B -->|verified list and new admission| C
    A --> E["Inspect current evidence and gaps"]
    B --> E
    C --> E
    D --> E
    E -->|one disputed finding| F["Review or repair affected work"]
    F --> E
    E --> G["Answer with sources and limits"]
    G -->|repeatable procedure| H["Review a fixed workflow and try a sample"]
```

1. **Choose the smallest adequate method.** Preserve the user's intent,
   especially scope, genuine independence and who may receive data. Keep a
   dependent diagnosis with one investigator. Use discovery when the list
   is unknown. Use a fixed graph when its behavior is already understood.
2. **Separate promised work from simultaneous work.** For a known list,
   validate the whole scope, reserve room for the evidence and admit a finite
   group. Start only the assignments that fit. A hundred distinct reviews
   can run on four slots when the resource and evidence limits permit it.
3. **Let specialists work independently.** They can choose local methods,
   pull eligible tasks, identify missing dependencies and challenge a fact.
   The local host owns claims, budgets, permissions and the final check.
   Completion, collection and routine progress do not need a manager model
   turn. Reviewers who must remain blind receive no peer conclusions.
4. **Share only what the next decision needs.** Keep versioned observations,
   negative findings, contrary evidence and limitations in local working
   memory with separate views. Begin with immediate-parent returns. Test
   addressed fact exchange later, only for a declared dependency.
5. **Repair the smallest affected part.** A changed source invalidates
   dependent conclusions. Keep unrelated work, prior expense and the reason
   for the change visible. A partial answer identifies the exact omissions.
   An uncertain action cannot be repeated just to clear an alert.
6. **Promote a procedure after it proves useful.** Preview which inputs,
   checks, dependencies and outputs can survive a move to YAML. Test a sample
   and a changed input. Keep live investigations available as such when a
   fixed graph cannot preserve their behavior.

These are proposed capabilities. Existing [AgentSession](../../reference/contracts/agent-session-spec.md)
and [workflow](../../reference/contracts/workflow-yaml-spec.md) behavior remains
authoritative. The proposal adds no new public syntax, permission, background
service or release commitment.

## Can 200 agents collaborate on one assignment?

In a [local engineering trial](team-trial-2026-12-29.md), 200 distinct child
sessions completed 20 initial checks, 160 comparisons and 20 rechecks
selected from the findings. The coordinator kept at most four assignments
outstanding. In a second run, one missing input left 198 completed positions.
After restoration the coordinator repeated one assignment and released one
waiting check. The run used 201 worker identities in total. The sessions
and file reads were real. The provider, parent queue and acknowledgements
were simulated. End-to-end product delivery remains an open test.

Each worker needs a clear role, current source versions, applicable
`AGENTS.md` guidance, the relevant part of a skill when required, an
accurate tool offer and its own task record. Current children receive
explicit assignments with restricted tools. The proposed child guidance
and scratchpad require separate design decisions. A separate
[message simulation](directed-communication-2026-12-29.md) examines what
can move directly between authorized roles without a manager model turn.

## Where the product could stand out

| User test | Demonstration worth building | Reason to reject the design |
|---|---|---|
| “Explain this one failure” | Reach the decisive observation with one coherent investigation | Ordinary questions pay for a manager or an unnecessary plan |
| “Check every entry” | A shuffled return order gives the same evidence-backed answer. One missing check is named even after 500 successful reads | A green result depends on the timing of the last message |
| “What changed after my correction?” | Show affected decisions, reused work and incremental cost. Leave the rest intact | All workers restart or a stale answer survives |
| “Can they help each other?” | A shared fact unblocks two readers while a third remains blind. Measure both corrections and newly introduced errors | Peer traffic leaks information, biases blind work or costs more than independent checks |
| “Do it again next release” | A reviewed, versioned procedure demonstrates what will and will not carry over | A saved file silently drops a check, approval or failure condition |

The [research synthesis](research-2026-12-29.md) relates published findings
to local experiments. Test the choice of approach separately for each task
family. The evidence gives no universal best team size.

## Reading guide

| To decide | Read |
|---|---|
| What operators should see before, during and after work | [Product journeys, decisions and CLI sketches](experience-2026-12-29.md) |
| When to stay solo, delegate, change models or stop | [Agent behavior and answer quality](answer-quality-2026-12-29.md) |
| What the root and each worker should remember and receive | [Project instructions, skills and private scratchpads](agent-context-2026-12-29.md) |
| How to choose tools, recover from incomplete reads and confirm outcomes | [Tool use from offer to verification](tool-use-2026-12-29.md) |
| How to avoid a manager bottleneck or a stalled tree | [Task pool, scheduling, cost and return capacity](coordination-2026-12-29.md) |
| How to investigate, integrate and verify a code change | [Developer journey, conflicting edits and future writers](coding-journey-2026-12-29.md) |
| What agents may know, share, dispute and retract | [Decentralized choices, communication and shared working memory](collaboration-2026-12-29.md) |
| How to adapt a plan when one observation changes many decisions | [Directed communication and a 200-role simulation](directed-communication-2026-12-29.md) |
| What happened with 100 and 200 child sessions on four slots | [Data-dependent checks and one targeted repair](team-trial-2026-12-29.md) |
| How to move from conversation to repeatable execution | [Workflow design, working YAML example and promotion review](workflows-2026-12-29.md) |
| Can a completed workflow reach the wrong conclusion? | [Reproducible input and approval controls](workflow-controls-2026-12-30.md) |
| Which evidence informed each design choice | [Research, limitations and local tests](research-2026-12-29.md) |
| What was measured on this checkout | [Local experiments, controls and reproduction instructions](experiments-2026-12-29.md) |
| Which reports reach the next summary in both hosts | [Delivery boundaries and reproducible 80, 81, 100 and 200 report trials](delivery-boundaries-2026-12-30.md) |
| How to test completeness and a single contrary finding | [Executable reduction experiment](reduction-trial-2026-12-29.md) |
| How to compare quality, cost, latency and usability fairly | [Evaluation protocol and qualification gates](evaluation-2026-12-29.md) |
| Which trade-offs informed the phase | [Roadmap fit, delivery order, recovery and rollback](phase-inputs-2026-12-29.md) |

## First group experiment in Phase 2.7

Start with the **read-only group and evidence experiment**. Use six
assignments on two slots, a silent parent and one incorrect or missing fact.
Qualify 100 and 200 positions with five checks each only after demonstrating exact
coverage, a useful local answer and safe repair in both hosts. Keep
peer exchange, new durable payloads and effectful workers separate.

If a strong single agent or a small deterministic workflow performs better
at the same quality and cost, choose it. The proposed design earns its
place only when the operator gets a better, faster or cheaper answer and
can still account for the work.

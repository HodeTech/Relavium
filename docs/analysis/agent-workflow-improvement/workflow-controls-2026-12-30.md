# Can the workflow tests catch a wrong decision?

> 2026-12-30 · [Design index](README.md) · [Glossary](../../glossary.md) · [Phase 2.7 workflow tests](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#workflow-regression-tests)

Two incorrect bindings produced the expected answer on the original
example. A change to one input exposed each fault. A separate workflow
completed successfully for all four approval pairs. Only one pair ran
the guarded transform.

## Scope and setup

These are local controls against the existing [authored language](../../reference/contracts/workflow-yaml-spec.md)
and [execution model](../../architecture/execution-model.md#4-human-gate).
I used the existing CLI build in a checkout at `92fbbf397` on macOS
arm64 with Node 22.23.1. The examples use no models, external tools or
user files. Use an empty scratch project and isolated home. In the
commands below `relavium` represents Node running the checkout's
`apps/cli/dist/index.js`. Keep the same home across a run and its
[gate commands](../../reference/cli/commands.md#relavium-gate).

## Six supplied values

Save as `pairs.relavium.yaml`. All six producers are mandatory. The
[declared branch order](../../reference/shared-core/run-plan.md#fan-in-branch-order)
makes these fixed indexes appropriate for this particular graph.

```yaml
schema_version: '1.0'
workflow:
  id: six-values
  name: Six inputs
  inputs:
    - {name: al, type: number, required: true}
    - {name: ar, type: number, required: true}
    - {name: bl, type: number, required: true}
    - {name: br, type: number, required: true}
    - {name: cl, type: number, required: true}
    - {name: cr, type: number, required: true}
  nodes:
    - {id: start, type: input}
    - {id: split, type: parallel, parallel_of: [al, ar, bl, br, cl, cr]}
    - {id: al, type: transform, transform: "({label: 'al', value: inputs.al})"}
    - {id: ar, type: transform, transform: "({label: 'ar', value: inputs.ar})"}
    - {id: bl, type: transform, transform: "({label: 'bl', value: inputs.bl})"}
    - {id: br, type: transform, transform: "({label: 'br', value: inputs.br})"}
    - {id: cl, type: transform, transform: "({label: 'cl', value: inputs.cl})"}
    - {id: cr, type: transform, transform: "({label: 'cr', value: inputs.cr})"}
    - {id: combine, type: merge, merge_strategy: concat}
    - id: check
      type: transform
      transform: >-
        ({direction: [
          run.outputs.combine[0].value === run.outputs.combine[1].value ? 0 :
            run.outputs.combine[0].value > run.outputs.combine[1].value ? 1 : -1,
          run.outputs.combine[2].value === run.outputs.combine[3].value ? 0 :
            run.outputs.combine[2].value > run.outputs.combine[3].value ? 1 : -1,
          run.outputs.combine[4].value === run.outputs.combine[5].value ? 0 :
            run.outputs.combine[4].value > run.outputs.combine[5].value ? 1 : -1
        ], sources: run.outputs.combine})
    - {id: answer, type: output}
  edges:
    - {from: start, to: split}
    - {from: al, to: combine}
    - {from: ar, to: combine}
    - {from: bl, to: combine}
    - {from: br, to: combine}
    - {from: cl, to: combine}
    - {from: cr, to: combine}
    - {from: combine, to: check}
    - {from: check, to: answer}
```

```sh
relavium run ./pairs.relavium.yaml --json \
  --input al=5 --input ar=5 --input bl=21 --input br=12 --input cl=0 --input cr=0
```

Inspect `outputs.answer` in the completion event. Directions are ordered
A, B, C. Positive one means left greater, zero equal and negative one
left smaller. Check the labelled values as well.

- The original returned `[0, 1, 0]`. All [six individual changes](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#six-input-changes)
  matched the expected directions and source values in both test orders.
  Omitting each input separately produced exit 2 naming that input.
- On independent copies keep the labels. Read `inputs.br` in producer
  `bl` to lose the original difference. Read `inputs.ar` in `al`, or
  return zero in `cl`, to hide a defect until `al=7` or `cl=1`
  respectively. In each revealing case only the faulty producer returned
  the wrong value. Restoring it restored the expected result.

## Two approvals

Save as `approvals.relavium.yaml`. A harmless transform identifies the
branch taken. Both gates must settle before evaluating the condition.

```yaml
schema_version: '1.0'
workflow:
  id: approvals
  name: Double approval
  nodes:
    - {id: start, type: input}
    - {id: split, type: parallel, parallel_of: [a, b]}
    - {id: a, type: human_gate, gate_type: approval, message_template: First}
    - {id: b, type: human_gate, gate_type: approval, message_template: Second}
    - {id: combine, type: merge, merge_strategy: concat}
    - id: decide
      type: condition
      expression: "run.outputs.a.decision === 'approved' && run.outputs.b.decision === 'approved'"
      branches:
        - {when: true, target_node: allowed}
      default: denied
    - {id: allowed, type: transform, transform: "({value: 'YES'})"}
    - {id: denied, type: transform, transform: "({value: 'NO'})"}
    - {id: answer, type: output}
  edges:
    - {from: start, to: split}
    - {from: a, to: combine}
    - {from: b, to: combine}
    - {from: combine, to: decide}
    - {from: allowed, to: answer}
    - {from: denied, to: answer}
```

Run `relavium run ./approvals.relavium.yaml --json`. Take the run ID and
each gate ID from its pause event. For each gate, in a separate process,
run `relavium gate <runId> --gate <gateId> --approve --json` or substitute
`--reject`. Use fresh runs for the [four decision pairs](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#two-gate-matrix)
in each answer order.

- All eight runs paused twice (exit 3 with two gates, then one) and
  completed after the second answer (exit 0). The guarded transform
  started once on joint approval and never otherwise. The observed answer
  was `YES` twice and `NO` six times. Check each `human_gate:resumed`
  event for the deciding node and its decision. The answer alone cannot
  distinguish the three pairs that return `NO`. Submitting approve and reject again
  to the last gate after completion produced no new decision or execution.
- Replace the condition with A alone, B alone, logical OR or constant
  false. Use approve/reject, reject/approve, reject/approve and
  approve/approve respectively, in A then B order. Each mutation chose
  the wrong branch. Restoring the condition restored the expected route.

These controls exercise ordinary shell runs and sequential answers across
processes. Concurrent clients, deadline races, edited definitions during
recovery, Home, the proposed rehearsal and save experience and real-model
qualification remain separate phase checks.

/** ADR-0292. A rehearsal owns only memory, a controlled clock and an
 * expression sandbox. No ambient launch profile or chat session. */
import { setImmediate as yieldToHost } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { reviewProcedure } from '@relavium/authoring';
import {
  WorkflowEngine,
  createExpressionSandbox,
  createStandardNodeExecutor,
  createInMemoryHost,
  resolveAndValidateWorkflowInputs,
  type ExpressionSandbox,
} from '@relavium/core';
import {
  canonicalJson,
  type RunEvent,
  type ComparisonCases,
  type JointApprovalCases,
} from '@relavium/shared';

type Review = ReturnType<typeof reviewProcedure>;
type Decision = JointApprovalCases['cases'][number];
type Comparison = ComparisonCases['cases'][number];
type Example =
  | {
      readonly kind: 'compare';
      readonly items: ComparisonCases['items'];
      readonly sample: Comparison;
    }
  | {
      readonly kind: 'approval';
      readonly gates: JointApprovalCases['items'][0];
      readonly sample: Decision;
    };
export interface CaseResult {
  readonly id: string;
  readonly state: 'passed' | 'failed' | 'untested';
  readonly issue?: string;
  readonly earlier?: true;
  readonly steps: readonly string[];
  /** Per-session only. Retain no raw node payload for a later comparison. */
  readonly outputs?: ReadonlyMap<string, string>;
}
const equal = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const decision = (value: Decision['first']) => (value === 'approve' ? 'approved' : 'rejected');

function verdict(plan: Review['plan'], example: Example, events: readonly RunEvent[]) {
  const starts = events.filter((e) => e.type === 'node:started');
  // A 1.0 human gate completes with human_gate:resumed. Require the
  // matching decision below instead of a second node:completed.
  const completions = events.filter((e) => e.type === 'node:completed');
  const skips = events.filter((e) => e.type === 'node:skipped');
  const terminal = events.at(-1);
  const completed = (key: string) => completions.find((e) => e.nodeId === key);
  if (example.kind === 'approval') {
    const expected = example.sample.expected ? example.gates.guarded : 'denied';
    const actual = completed('decide')?.selected;
    if (!equal(actual ?? [], [expected])) {
      const observed =
        actual?.length === 1 && (actual[0] === example.gates.guarded || actual[0] === 'denied')
          ? actual[0]
          : 'no single valid branch';
      return (
        'Wrong choice at decide, expected ' +
        expected +
        ', observed ' +
        observed +
        '. Output answer affected.'
      );
    }
  }
  const unselected =
    example.kind === 'approval'
      ? example.sample.expected
        ? 'denied'
        : example.gates.guarded
      : undefined;
  let expected: unknown;
  const values = new Map<string, { value: unknown; issue: string }>();
  if (example.kind === 'compare') {
    const { sample, items } = example;
    const sources: { label: string; value: number }[] = [];
    for (const item of items) {
      for (const [producer, label] of [
        [item.leftProducer, item.left],
        [item.rightProducer, item.right],
      ] as const) {
        const value = sample.values[label];
        if (value === undefined) return 'Missing reviewed input at ' + producer;
        const source = { label, value };
        values.set(producer, { value: source, issue: 'Incorrect observation at ' + producer });
        sources.push(source);
      }
    }
    if (items.length) values.set('combine', { value: sources, issue: 'Order or value at combine' });
    expected = { sources, unit: items[0]?.unit ?? 'count', direction: sample.expected };
    values.set('check', { value: expected, issue: 'Directions, sources or unit at check' });
  }
  // A malformed projection can fail a downstream transform. Check
  // each completed observation before advancing to its consumers.
  for (const id of plan.order) {
    const count = id === unselected ? 0 : 1;
    if (
      starts.filter((s) => s.nodeId === id).length !== count ||
      completions.filter((c) => c.nodeId === id).length !==
        (plan.vertices.get(id)?.type === 'human_in_the_loop' ? 0 : count)
    )
      return 'Execution count at ' + id + '. Output answer affected.';
    const expectedValue = values.get(id);
    if (expectedValue && !equal(completed(id)?.output, expectedValue.value))
      return expectedValue.issue + '. Output answer affected.';
  }
  if (terminal?.type !== 'run:completed' || terminal.totalCostMicrocents !== 0)
    return 'Missing local completion';
  if (example.kind === 'compare') {
    if (skips.length) return 'Skipped comparison';
  } else {
    const { sample, gates } = example;
    const pauses = events.filter((e) => e.type === 'human_gate:paused');
    const resumed = events.filter((e) => e.type === 'human_gate:resumed');
    const first = resumed[0],
      second = resumed[1];
    if (pauses.length !== 2 || resumed.length !== 2 || !first || !second)
      return 'Missing or repeated decision';
    for (const side of ['first', 'second'] as const) {
      const original = pauses.find((e) => e.nodeId === gates[side]);
      const answer = resumed.find((e) => e.nodeId === gates[side]);
      if (
        !original ||
        !answer ||
        (answer.gateId !== undefined && answer.gateId !== original.gateId) ||
        answer.decision !== decision(sample[side]) ||
        answer.decidedBy !== 'rehearsal'
      )
        return 'Wrong decision at ' + gates[side];
    }
    if (sample.order !== 'concurrent' && first.nodeId !== gates[sample.order])
      return 'Decision order changed';
    const selected = sample.expected ? gates.guarded : 'denied';
    const start = starts.find((e) => e.nodeId === selected);
    if (!start || events.indexOf(start) < events.indexOf(second))
      return 'Execution before both decisions';
    if (
      skips.length !== 1 ||
      skips[0]?.nodeId !== unselected ||
      skips[0]?.reason !== 'branch_not_taken'
    )
      return 'Unproved skipped branch';
    expected = { value: sample.expected ? 'YES' : 'NO' };
    if (!equal(completed(selected)?.output, expected)) return 'Wrong guarded result at ' + selected;
  }
  if (
    !equal(completed('answer')?.output, expected) ||
    !equal(terminal.outputs, { answer: expected })
  )
    return 'Wrong terminal answer';
  return undefined;
}

async function run(
  review: Review,
  example: Example,
  sandbox: ExpressionSandbox,
  signal: AbortSignal,
  deadline: number,
): Promise<CaseResult> {
  const { definition, plan } = review;
  const { id } = example.sample;
  const steps: string[] = [];
  const outputs = new Map<string, string>();
  function result(issue?: string): CaseResult {
    if (issue) return { id, steps, state: 'failed', issue };
    return { id, steps, state: 'passed', ...(outputs.size ? { outputs } : {}) };
  }
  const inputs = example.kind === 'compare' ? example.sample.values : {};
  const admission = resolveAndValidateWorkflowInputs(definition, inputs);
  if (example.kind === 'compare' && example.sample.expected === 'missing') {
    const key = example.items
      .flatMap((pair) => [pair.left, pair.right])
      .find((name) => !Object.hasOwn(inputs, name));
    return result(
      !admission.ok &&
        key &&
        admission.issues.length === 1 &&
        admission.issues[0]?.name === key &&
        admission.issues[0].message === 'missing required input'
        ? undefined
        : 'Incorrect omission admission',
    );
  }
  if (!admission.ok) return result('Input admission refused');
  const host = createInMemoryHost({ baseEpochMs: 1_800_000_000_000 });
  const expires = Math.min(performance.now() + 5000, deadline);
  const local = createStandardNodeExecutor({ sandbox });
  const engine = new WorkflowEngine({
    host,
    executor: {
      async execute(ctx) {
        // A warm sandbox can otherwise drain a whole graph without
        // servicing the operator's interrupt or a timeout callback.
        await yieldToHost();
        if (ctx.signal.aborted || signal.aborted || performance.now() >= expires)
          throw new Error('Interrupted rehearsal');
        return local.execute(ctx);
      },
    },
  });
  const handle = engine.start({ workflow: definition, inputs: admission.inputs });
  const cancel = () => handle.cancel();
  const trace: RunEvent[] = [];
  const pending = new Map<string, string>();
  const timer = setTimeout(cancel, 5000);
  let outcome: CaseResult;
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) cancel();
    for await (const event of handle.events) {
      if (event.runId !== handle.runId || trace.length >= 256)
        throw new Error('Invalid rehearsal event sequence.');
      trace.push(event);
      if (event.type === 'node:started') steps.push(event.nodeId);
      if (example.kind === 'compare' && event.type === 'node:completed')
        outputs.set(
          event.nodeId,
          createHash('sha256')
            .update(canonicalJson([event.output]))
            .digest('hex'),
        );
      if (event.type !== 'human_gate:paused') continue;
      if (example.kind !== 'approval' || pending.has(event.nodeId) || event.gateType !== 'approval')
        throw new Error('Unexpected rehearsal approval.');
      const { sample, gates } = example;
      pending.set(event.nodeId, event.gateId);
      if (pending.size === 1) continue;
      if (pending.size !== 2 || new Set(pending.values()).size !== 2)
        throw new Error('Expected two distinct rehearsal gates.');
      const resolve = async (side: 'first' | 'second') => {
        const gate = pending.get(gates[side]);
        if (!gate || signal.aborted) throw new Error('Rehearsal gate unavailable.');
        await engine.resume(handle.runId, gate, {
          decision: decision(sample[side]),
          decidedBy: 'rehearsal',
        });
      };
      if (sample.order === 'concurrent') {
        const answers = await Promise.allSettled([resolve('first'), resolve('second')]);
        if (answers.some((a) => a.status === 'rejected'))
          throw new Error('Concurrent rehearsal decisions failed.');
      } else {
        await resolve(sample.order);
        await resolve(sample.order === 'first' ? 'second' : 'first');
      }
    }
    outcome =
      signal.aborted || performance.now() >= expires || handle.durability() !== 'durable'
        ? result('Interrupted rehearsal')
        : result(verdict(plan, example, trace));
  } catch {
    cancel();
    outcome = result('Incomplete rehearsal');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
  if ((await handle.depart()).kind !== 'closed') throw new Error('Rehearsal cleanup failed.');
  return outcome;
}

export async function rehearseProcedure(
  source: string,
  cases: string,
  signal: AbortSignal,
  selected?: ReadonlySet<string>,
  earlier?: { readonly candidate: string; readonly results: readonly CaseResult[] },
) {
  const deadline = performance.now() + 60000;
  const timed = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const expired = () => timed.aborted || performance.now() >= deadline;
  const review = reviewProcedure(source, cases);
  const { suite, missing } = review;
  const candidate = createHash('sha256')
    .update(canonicalJson([source, cases]))
    .digest('hex');
  const prior = earlier?.candidate === candidate ? earlier.results : [];
  const all: Example[] =
    suite.objective === 'compare'
      ? suite.cases.map((sample) => ({ kind: 'compare', items: suite.items, sample }))
      : suite.cases.map((sample) => ({ kind: 'approval', gates: suite.items[0], sample }));
  const ids = new Set(selected ?? all.map((x) => x.sample.id));
  if (!ids.size || [...ids].some((id) => !all.some((x) => x.sample.id === id)))
    throw new Error('Select available examples.');
  const results: CaseResult[] = [];
  const sandbox = expired() ? undefined : await createExpressionSandbox();
  for (const example of all) {
    const id = example.sample.id;
    if (ids.has(id) && !expired()) await yieldToHost();
    if (!ids.has(id) || !sandbox || expired()) {
      // A test we requested but could not run must never inherit a pass.
      const previous = prior.find(
        (r) => r.id === id && (r.state === 'failed' || (!ids.has(id) && r.state === 'passed')),
      );
      results.push(
        previous ? { ...previous, earlier: true } : { id, state: 'untested', steps: [] },
      );
    } else results.push(await run(review, example, sandbox, timed, deadline));
  }
  return {
    results,
    candidate,
    missing,
    complete:
      !expired() && !selected && !missing.length && results.every((x) => x.state === 'passed'),
  };
}

/** Read two selected, terminal histories as one local observation.
 * Historical definitions can describe offers. They never prove an
 * execution, a finding, current authority or equal private inputs. */
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  createRunHistoryReader,
  loadComparisonDefinition,
  comparisonContinuity,
  openReadOnlyClient,
  type Db,
} from '@relavium/db';
import { engineNodeType, gateAcceptsDecision } from '@relavium/core';
import { WorkflowSnapshotSchema, type RunEvent } from '@relavium/shared';
import { globalConfigDir, projectPathIsAllowed } from '../config/paths.js';
import { fsPolicyCanonicalPath } from '../engine/tool-host/fs-policy.js';
import { readRunDetail } from '../history/run-detail-source.js';
import { isFinishedRun, scrubbedBounded, type NodeRow } from '../history/run-detail-model.js';
import type { FramedChordFlow } from '../home/framed-flow.js';
import { recordedPauses } from './run-comparison-pauses.js';
import { inspectPages } from './private-preview.js';
import type { DraftHostOptions } from './draft.js';

const identifier = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const unavailable =
  'Choose two different finished runs of the same workflow in this project. A private, incomplete or unavailable history cannot establish a comparison.';

type RecordedSteps = ReturnType<ReturnType<typeof createRunHistoryReader>['listStepSummaries']>;

// Track dispatch order across pages separately from the writer's row
// updates. A restart can reuse an ordinal. The writer closes every row
// already present under that ordinal, including an earlier retry.
function attemptHistory(
  types: ReadonlyMap<string, string>,
  steps: RecordedSteps,
  gates: ReadonlyMap<string, Parameters<typeof gateAcceptsDecision>[0]>,
) {
  type Life = {
    ordinal: number;
    state: 'running' | 'retrying' | 'skipped' | 'completed' | 'failed' | 'paused' | 'decided';
    gate?: string;
  };
  const last = new Map<string, Life>();
  const counts = new Map<string, { running: number; completed: number; failed: number }>();
  const key = (node: string, ordinal: number) => JSON.stringify([node, ordinal]);
  let starts = 0;
  function observe(event: RunEvent) {
    // The writer keeps an authored gate's step running on resume.
    // A decision completes that gate only after its own durable pause.
    // Budget pauses on agents have a different continuation protocol.
    if (event.type === 'human_gate:paused' || event.type === 'human_gate:resumed') {
      const type = types.get(event.nodeId);
      if (!type) return false;
      if (type !== 'human_in_the_loop') return true;
      const gate = gates.get(event.nodeId);
      const attempt = last.get(event.nodeId);
      if (!attempt || !gate) return false;
      if (event.type === 'human_gate:paused') {
        if (attempt.state !== 'running' || gate !== event.gateType) return false;
        attempt.gate = event.gateId;
        attempt.state = 'paused';
      } else {
        if (
          attempt.state !== 'paused' ||
          !gateAcceptsDecision(gate, event.decision) ||
          (event.gateId !== undefined && event.gateId !== attempt.gate)
        )
          return false;
        attempt.state = 'decided';
      }
      return true;
    }
    if (event.type === 'run:completed') {
      // Definitions can contain unstarted nodes. Every observed
      // execution must have reached a successful terminal or a skip.
      for (const { state } of last.values())
        if (state !== 'decided' && state !== 'completed' && state !== 'skipped') return false;
    }
    if (
      event.type !== 'node:started' &&
      event.type !== 'node:completed' &&
      event.type !== 'node:failed' &&
      event.type !== 'node:retrying' &&
      event.type !== 'node:skipped'
    )
      return true;
    const id = event.nodeId;
    const prior = last.get(id);
    if (!types.has(id)) return false;
    if (event.type === 'node:skipped') {
      if (prior) return false;
      last.set(id, { state: 'skipped', ordinal: 0 });
      return true;
    }
    const ordinal = event.attemptNumber ?? 1;
    const address = key(id, ordinal);
    const rows = counts.get(address) ?? { running: 0, completed: 0, failed: 0 };
    if (event.type === 'node:started') {
      if (++starts > steps.length || types.get(id) !== event.nodeType) return false;
      // A budget continuation or a fresh life after interruption starts
      // at one. A higher ordinal must follow exactly the preceding retry.
      if (prior && prior.state !== 'running' && prior.state !== 'retrying') return false;
      if (ordinal !== 1 && (prior?.state !== 'retrying' || ordinal !== prior.ordinal + 1))
        return false;
      rows.running++;
      counts.set(address, rows);
      last.set(id, { ordinal, state: 'running' });
      return true;
    }
    if (!prior || prior.ordinal !== ordinal) return false;
    // An authored gate can fail during preparation or expire. Only
    // a matching decision above can classify it as completed.
    if (gates.has(id) && event.type !== 'node:failed') return false;
    // Cancellation in backoff can finish a retry. A gate deadline
    // can fail its paused attempt directly, without a decision.
    if (prior.state !== 'running') {
      if (event.type !== 'node:failed') return false;
      const timedOut =
        prior.state === 'paused' && event.error.code === 'run_timeout' && !event.error.retryable;
      if (prior.state !== 'retrying' && !timedOut) return false;
    }
    if (event.type === 'node:retrying' && !event.error.retryable) return false;
    const total = rows.running + rows.failed + rows.completed;
    rows.running = 0;
    rows.completed = event.type === 'node:completed' ? total : 0;
    rows.failed = total - rows.completed;
    prior.state =
      event.type === 'node:retrying'
        ? 'retrying'
        : event.type === 'node:completed'
          ? 'completed'
          : 'failed';
    return true;
  }
  function matches() {
    if (starts !== steps.length) return false;
    return steps.every((step) => {
      const rows = counts.get(key(step.nodeId, step.attemptNumber));
      if (!rows || types.get(step.nodeId) !== step.nodeType) return false;
      if (step.status !== 'running' && step.status !== 'completed' && step.status !== 'failed')
        return false;
      return --rows[step.status] >= 0;
    });
  }
  function status(row: NodeRow): NodeRow['status'] {
    const state = last.get(row.nodeId)?.state;
    if (state === 'retrying') return 'failed';
    if (state === 'running' || state === 'paused') return 'stopped';
    if (state === 'decided') return 'completed';
    return state ?? row.status;
  }
  return { observe, matches, status, running: (id: string) => last.get(id)?.state === 'running' };
}

function selected(db: Db, projectRoot: string, runId: string) {
  const source = loadComparisonDefinition(db, runId, projectRoot);
  if (!source) return;
  const parsed = WorkflowSnapshotSchema.safeParse(JSON.parse(source));
  if (!parsed.success || parsed.data.schema_version !== '1.0') return;
  const { workflow } = parsed.data;
  // An export can carry an entire conversation. Child invocations
  // need their own identity. Both are outside this local projection.
  if (
    workflow.metadata ||
    workflow.nodes.length > 200 ||
    workflow.nodes.some((n) => n.type === 'subworkflow')
  )
    return;
  const reader = createRunHistoryReader(db);
  const run = reader.loadRunSummariesByIds([runId]).get(runId);
  if (!run || !isFinishedRun(run.status)) return;
  // The ordinary manual writer emits an unmarked start. Require it
  // to agree with the row, independently of the page cursor below.
  const first = reader.loadRunEventsAfter(runId, -1, 1).events[0];
  if (
    first?.type !== 'run:started' ||
    first.sequenceNumber !== 0 ||
    first.executionMode !== 'local' ||
    first.workflowId !== run.workflowId
  )
    return;
  // Verify the original event and durable attempt before the detail
  // model can collapse retries or supply a type from the snapshot.
  const types = new Map(workflow.nodes.map((node) => [node.id, engineNodeType(node)]));
  const steps = reader.listStepSummaries(runId);
  const gates = new Map(
    workflow.nodes.flatMap((n) => (n.type === 'human_gate' ? [[n.id, n.gate_type] as const] : [])),
  );
  const history = attemptHistory(types, steps, gates);
  const autoApproval = new Map(
    workflow.nodes.flatMap((node) =>
      node.type === 'human_gate' &&
      node.timeout_action === 'approve' &&
      node.timeout_ms !== undefined
        ? [[node.id, node.timeout_ms] as const]
        : [],
    ),
  );
  const pauses = recordedPauses(types, autoApproval);
  let consistent = true;
  const loaded = readRunDetail({
    reader: {
      ...reader,
      listStepSummaries: () => steps,
      loadRunEventsAfter: (id, after, limit) => {
        const page = reader.loadRunEventsAfter(id, after, limit);
        if (consistent)
          consistent = page.events.every(
            (event) => history.observe(event) && pauses.observe(event, history.running),
          );
        return page;
      },
    },
    runId,
    projectRoot,
    snapshotJson: source,
    terminalHeld: false,
  });
  if (loaded.kind !== 'ready' || !consistent || !history.matches()) return;
  const { detail } = loaded;
  if (
    detail.directory !== 'here' ||
    !detail.eventsComplete ||
    !detail.stepsComplete ||
    detail.skippedRows ||
    detail.events.at(-1)?.type !== 'run:' + run.status ||
    detail.events.some(
      ({ type }, index) =>
        type === 'run:admission_contract' ||
        (index > 0 && type === 'run:started') ||
        (index < detail.events.length - 1 &&
          (type === 'run:failed' || type === 'run:completed' || type === 'run:cancelled')),
    ) ||
    detail.workflowSlug !== workflow.id
  )
    return;
  const continuity = comparisonContinuity(db, runId, detail.events);
  if (!continuity) return;
  const rows = new Map(
    detail.model.rows.map((row) => [row.nodeId, { ...row, status: history.status(row) }]),
  );
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
  if (
    nodes.size !== workflow.nodes.length ||
    rows.size !== nodes.size ||
    detail.model.rows.length !== rows.size
  )
    return;
  for (const [id, node] of nodes) {
    const row = rows.get(id);
    if (!row || scrubbedBounded(id) !== id) return;
    // A definition-only row can retain its authored spelling. Durable
    // attempts carry the type emitted by the engine's DAG builder.
    if (
      row.nodeType !== engineNodeType(node) &&
      (row.attemptCount > 0 || row.nodeType !== node.type)
    )
      return;
  }
  return {
    workflow,
    jumps: continuity.jumps,
    rows,
    nodes,
    header: detail.model.header,
    workflowId: run.workflowId,
    pauses: pauses.lines(),
  };
}

type History = NonNullable<ReturnType<typeof selected>>;
type Step = History['workflow']['nodes'][number];
function declaration(h: History, node: Step) {
  if (node.type !== 'agent') return;
  const agents = h.workflow.agents?.filter((a) => 'id' in a && a.id === node.agent_ref);
  const agent = agents?.[0];
  if (!agent || !('id' in agent) || agents?.length !== 1) return;
  return {
    definition: agent,
    rule: [agent.system_prompt, node.system_prompt_append, node.prompt_template],
    route: [agent.provider, node.model ?? agent.model, agent.fallback_chain],
    offer: [h.workflow.tools, agent.tools, node.tools, agent.mcp_servers],
  };
}
function summary(h: History) {
  const { header } = h;
  return [
    header.runId + ' - ' + header.status,
    header.costText.replaceAll(' · ', ' - ') +
      ' - ' +
      (header.durationMs === undefined ? 'duration unknown' : header.durationMs + ' ms'),
    h.nodes.size + ' declared steps',
    'Stream gaps with verified durable predecessors - ' + h.jumps,
    ...h.pauses,
  ];
}
function delivery(history: History, step: Step, row: NodeRow) {
  if (step.type !== 'agent') return '';
  const agent = declaration(history, step)?.definition;
  const outputBound = () => {
    if (step.max_tokens !== undefined) return String(step.max_tokens) + ' (node)';
    if (agent?.max_tokens !== undefined) return String(agent.max_tokens) + ' (agent)';
    return 'unspecified';
  };
  const bound = outputBound();
  return [
    ...(step.require_read
      ? [
          'One required ' +
            step.require_read.tool +
            (step.require_read.snapshot_input ? ' with snapshot' : ''),
        ]
      : []),
    step.require_answer ? 'Answer required' : 'No required-answer check',
    'Declared effort ' + (agent?.reasoning_effort ?? 'unspecified') + ' / output limit ' + bound,
    ...(row.deliveryLines ?? ['Delivery and adapter settings unknown']),
  ].join(' - ');
}
function attempt(row: NodeRow) {
  const trace = row.toolActivity;
  const activity = trace.recorded
    ? 'last terminal - ' +
      (trace.entries.length + trace.truncated) +
      ' tool calls recorded' +
      (trace.truncated ? ' (' + trace.truncated + ' omitted)' : '')
    : 'tool activity unknown';
  return (
    row.status +
    ', ' +
    row.attemptCount +
    (row.attemptCount === 1 ? ' start, ' : ' starts, ') +
    activity
  );
}
function describe(a: History, b: History) {
  if (a.workflowId !== b.workflowId || a.workflow.id !== b.workflow.id) return;
  const removed = [...a.nodes.keys()].filter((id) => !b.nodes.has(id));
  const added = [...b.nodes.keys()].filter((id) => !a.nodes.has(id));
  const shared = [...a.nodes.keys()].filter((id) => b.nodes.has(id));
  const execution = shared.filter((id) => {
    const first = a.rows.get(id);
    const second = b.rows.get(id);
    return first?.status !== second?.status || first?.attemptCount !== second?.attemptCount;
  });
  const lines = [
    ...summary(a),
    ...summary(b),
    'By declared step ID - ' +
      shared.length +
      ' shared, ' +
      added.length +
      ' added, ' +
      removed.length +
      ' removed.',
    ...(execution.length
      ? [
          ...execution.map((id) => 'Recorded execution changed - ' + id),
          'Status or start count differs. Review both selections for each step below.',
        ]
      : []),
    ...removed.map((id) => 'Removed - ' + id),
    ...added.map((id) => 'Added - ' + id),
    'A rename is unresolved. Read status as execution history only.',
    isDeepStrictEqual(a.workflow, b.workflow)
      ? 'Same recorded workflow definition.'
      : 'Workflow definition changed.',
    'Private inputs, human effort, live route and verification coverage unknown. No efficiency or resolution claim.',
    'Adapter settings describe the recorded request only. Provider defaults and effective effort are unverified.',
    'The definition can include steps with no recorded start. Counts describe recorded events only.',
    'Recheck all current steps. Missing input history can affect every path. No prior authorization carries over.',
  ];
  for (const id of shared) {
    const x = a.nodes.get(id),
      y = b.nodes.get(id),
      before = a.rows.get(id),
      after = b.rows.get(id);
    if (!x || !y || !before || !after) return;
    const changes: string[] = [];
    if (x.type !== y.type) changes.push('different step type, unresolved identity');
    else {
      if (!isDeepStrictEqual(x, y)) changes.push('step definition');
      if (x.type === 'agent') {
        const prior = declaration(a, x),
          current = declaration(b, y);
        if (!prior || !current) changes.push('unknown agent or grant');
        else {
          if (!isDeepStrictEqual(prior.definition, current.definition))
            changes.push('agent definition');
          if (!isDeepStrictEqual(prior.rule, current.rule)) changes.push('rule');
          if (!isDeepStrictEqual(prior.route, current.route)) changes.push('declared route');
          if (!isDeepStrictEqual(prior.offer, current.offer)) changes.push('tool policy');
        }
      }
    }
    lines.push(
      id +
        ' - ' +
        (changes.length ? 'Changed or unknown - ' + changes.join(', ') : 'same recorded step'),
      'First selection - ' + attempt(before),
      'Second selection - ' + attempt(after),
      ...(x.type === 'agent' ? ['First - ' + delivery(a, x, before)] : []),
      ...(y.type === 'agent' ? ['Second - ' + delivery(b, y, after)] : []),
    );
  }
  return lines.join('\n');
}
export function compareHistory(options: DraftHostOptions, first: string, second: string) {
  if (first === second || !identifier.test(first) || !identifier.test(second)) return;
  const path = join(globalConfigDir(options.home), 'history.db');
  options.assertAdmitting?.();
  try {
    if (!projectPathIsAllowed(options.cwd, options.home)) return;
    const project = fsPolicyCanonicalPath(options.cwd);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return;
    const client = openReadOnlyClient(path);
    try {
      return client.sqlite.transaction(() => {
        const a = selected(client.db, project, first);
        if (!a) return;
        const b = selected(client.db, project, second);
        return b && describe(a, b);
      })();
    } finally {
      client.sqlite.close();
    }
  } catch {
    // Incompatible schema, unreadable document and missing history have
    // the same disclosure. Never put a stored exception on this page.
    return;
  }
}
export async function compareRunFlow(
  options: DraftHostOptions,
  flow: FramedChordFlow,
  signal: AbortSignal,
) {
  const choose = (message: string, exclude?: string) =>
    flow.at(2).text({
      message,
      validate: (value) =>
        identifier.test(value) && value !== exclude
          ? undefined
          : 'Paste a different full run ID from History.',
    });
  const from = await choose('First completed run ID from History');
  if (typeof from !== 'string' || signal.aborted) return;
  const to = await choose('Second completed run ID', from);
  if (typeof to !== 'string' || signal.aborted) return;
  flow.at(2).busy('Comparing local history…');
  const observed = compareHistory(options, from, to);
  if (!signal.aborted)
    await inspectPages(flow, signal, 'Historical comparison', observed ?? unavailable);
}

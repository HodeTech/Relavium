/** Read two selected, terminal histories as one local observation.
 * Historical definitions can describe offers. They never prove an
 * execution, a finding, current authority or equal private inputs. */
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  createRunHistoryReader,
  loadComparisonDefinition,
  openReadOnlyClient,
  type Db,
} from '@relavium/db';
import { engineNodeType } from '@relavium/core';
import { WorkflowSnapshotSchema } from '@relavium/shared';
import { globalConfigDir, projectPathIsAllowed } from '../config/paths.js';
import { fsPolicyCanonicalPath } from '../engine/tool-host/fs-policy.js';
import { readRunDetail } from '../history/run-detail-source.js';
import { isFinishedRun, scrubbedBounded, type NodeRow } from '../history/run-detail-model.js';
import type { FramedChordFlow } from '../home/framed-flow.js';
import { inspectPages } from './private-preview.js';
import type { DraftHostOptions } from './draft.js';

const identifier = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const unavailable =
  'Choose two different finished runs of the same workflow in this project. A private, incomplete or unavailable history cannot establish a comparison.';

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
  // A budget approval can redispatch under the same attempt
  // number. Require one durable row per start before collapsing.
  const attempts = new Map<
    string,
    { remaining: number; status: 'running' | 'completed' | 'failed' }
  >();
  const key = (id: string, attempt: number) => JSON.stringify([id, attempt]);
  for (const step of steps) {
    const attempt = key(step.nodeId, step.attemptNumber);
    if (types.get(step.nodeId) !== step.nodeType) return;
    const expected = attempts.get(attempt);
    if (expected) expected.remaining++;
    else attempts.set(attempt, { remaining: 1, status: 'running' });
  }
  // Keep the current node dispatch across pages. A budget continuation
  // can redispatch with the same ordinal. Only the latest start may
  // supply a terminal, and a genuinely unstarted definition needs none.
  const active = new Map<string, number>();
  let consistent = true;
  const loaded = readRunDetail({
    reader: {
      ...reader,
      listStepSummaries: () => steps,
      loadRunEventsAfter: (id, after, limit) => {
        const page = reader.loadRunEventsAfter(id, after, limit);
        for (const event of page.events) {
          if (event.type === 'node:started') {
            const ordinal = event.attemptNumber ?? 1;
            const expected = attempts.get(key(event.nodeId, ordinal));
            if (
              !expected ||
              expected.remaining === 0 ||
              expected.status !== 'running' ||
              types.get(event.nodeId) !== event.nodeType
            )
              consistent = false;
            else expected.remaining--;
            active.set(event.nodeId, ordinal);
          } else if (
            event.type === 'node:completed' ||
            event.type === 'node:failed' ||
            event.type === 'node:retrying'
          ) {
            const ordinal = event.attemptNumber ?? 1;
            const expected = attempts.get(key(event.nodeId, ordinal));
            if (!expected || active.get(event.nodeId) !== ordinal) consistent = false;
            else expected.status = event.type === 'node:completed' ? 'completed' : 'failed';
            active.delete(event.nodeId);
          }
        }
        return page;
      },
    },
    runId,
    projectRoot,
    snapshotJson: source,
    terminalHeld: false,
  });
  if (loaded.kind !== 'ready' || !consistent) return;
  // The writer closes every durable row for a node and ordinal in the
  // same transaction. An interrupted dispatch or gate may stay running.
  for (const step of steps) {
    const expected = attempts.get(key(step.nodeId, step.attemptNumber));
    if (!expected || expected.remaining || expected.status !== step.status) return;
  }
  const { detail } = loaded;
  if (
    detail.directory !== 'here' ||
    !detail.eventsComplete ||
    !detail.stepsComplete ||
    detail.skippedRows ||
    detail.events.at(-1)?.type !== 'run:' + run.status ||
    detail.events.some(
      ({ seq, type }, index) =>
        seq !== index ||
        type === 'run:admission_contract' ||
        (index > 0 && type === 'run:started') ||
        (index < detail.events.length - 1 &&
          (type === 'run:failed' || type === 'run:completed' || type === 'run:cancelled')),
    ) ||
    detail.workflowSlug !== workflow.id
  )
    return;
  const rows = new Map(detail.model.rows.map((row) => [row.nodeId, row]));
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
  return { workflow, rows, nodes, header: detail.model.header, workflowId: run.workflowId };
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
  ];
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
    ...removed.map((id) => 'Removed - ' + id),
    ...added.map((id) => 'Added - ' + id),
    'A rename is unresolved. Read status as execution history only.',
    isDeepStrictEqual(a.workflow, b.workflow)
      ? 'Same recorded workflow definition.'
      : 'Workflow definition changed.',
    'Private inputs, human wait, live route and verification coverage unknown. No efficiency or resolution claim.',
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

import { previewWorkflow, type EffectiveWorkflow, type reviewProcedure } from '@relavium/authoring';
import { parseWorkflow } from '@relavium/core';
import { flowText } from '../render/tui/flow-text.js';
import { resolveAuthoredWorkflow, withAuthoringFacts, advisoryLines } from './preflight.js';

type Step = EffectiveWorkflow['graph']['steps'][number];

function properties(step: Step) {
  const { flow, route, read } = step;
  const rows = [
    'Stage ' + step.stage + ', ' + step.id + ', ' + step.kind,
    'Wait for ' + (step.after.join(', ') || 'no prior steps'),
  ];
  if (read.inputs.length) rows.push('Read inputs ' + read.inputs.join(', '));
  if (read.producers.length) rows.push('Read outputs ' + read.producers.join(', '));
  if (read.scopes.length) rows.push('Other scopes ' + read.scopes.join(', '));
  if (step.conditional) rows.push('Depends on an earlier condition');
  if (step.attempts > 1) rows.push('Up to ' + step.attempts + ' node attempts');
  if (step.requiredRead)
    rows.push(
      'One complete ' +
        step.requiredRead +
        (step.snapshotInput
          ? ' · checked locally against input ' + step.snapshotInput
          : ' · at read time'),
    );
  if (step.requiredAnswer) rows.push('Required answer · incomplete or blank output stops the run');
  if (step.validatedOutput) rows.push('Output schema checked at runtime');
  if (route) {
    rows.push(
      'Agent ' +
        route.agent +
        ', ' +
        route.provider +
        ' / ' +
        route.model +
        (route.inherited ? ' (inherited)' : ' (node override)'),
      'Effort ' +
        (route.effort ?? 'host default') +
        ', token limit ' +
        (route.maxTokens === undefined
          ? 'host default'
          : String(route.maxTokens) + ' (' + route.maxTokensSource + ')'),
      (route.narrowed ? 'Narrowed tools ' : 'Declared tools ') +
        (route.tools.join(', ') || 'none') +
        (route.discovery ? ', discovery pending' : ''),
      'Primary attempts per node attempt, up to ' + route.primaryAttempts,
    );
    for (const fallback of route.fallback)
      rows.push(
        'Possible fallback ' +
          fallback.provider +
          ' / ' +
          fallback.model +
          ' times ' +
          fallback.attempts,
      );
  }
  switch (flow?.kind) {
    case 'fan_in':
      rows.push('Join after all branches, ' + flow.strategy + ', ' + flow.order.join(' to '));
      break;
    case 'output':
      rows.push(
        'Contributors ' +
          (flow.contributors.join(', ') || 'none') +
          (flow.writes ? ', requests a file write' : ''),
      );
      break;
    case 'condition':
      rows.push(
        'Targets ' +
          flow.branches.join(', ') +
          (flow.otherwise ? ', default ' + flow.otherwise : ''),
      );
      break;
    case 'subworkflow':
      rows.push(
        ...flow.inputs.map(
          (m) =>
            ('input' in m.from ? 'Input ' + m.from.input : 'Result ' + m.from.node) +
            ' to ' +
            m.input,
        ),
        ...flow.outputs.map((m) => m.output + ' to ' + m.as),
      );
      break;
    case 'human_in_the_loop':
      rows.push(
        'Human ' +
          flow.gate +
          (flow.timeoutMs
            ? ', ' + flow.timeoutMs + ' ms, ' + (flow.onTimeout ?? 'runtime policy')
            : ', no gate timeout'),
      );
      break;
  }
  return [...rows, ...step.issues.map((s) => 'Check, ' + s)].join('\n');
}
export function graphReport(view: EffectiveWorkflow) {
  const { graph } = view;
  const attention = graph.attention;
  const lines = [
    view.workflow + ', version ' + view.version + ', offline plan',
    graph.steps.length +
      ' steps, ' +
      graph.edges +
      ' dependencies, ' +
      view.implicit.length +
      ' implicit',
    graph.stages +
      ' stages at unit duration, widest stage ' +
      graph.widestStage +
      ', request limit ' +
      graph.concurrency,
    'Up to ' +
      graph.attempts +
      ' node attempts across paths, runtime ceiling ' +
      graph.dispatchLimit,
    'Limits in bytes, output ' +
      graph.limits.nodeOutputBytes +
      ', state ' +
      graph.limits.workflowStateBytes,
    'Human waits ' + (view.waits.join(', ') || 'none') + ', duration unknown',
    view.hasModels || view.calls.length
      ? 'Costs unknown. Confirm live destinations, tools and limits before launch.'
      : 'No model requests in this graph.',
    ...(view.budget ? ['A budget applies before dispatch.'] : []),
    ...(view.policy ? ['The workflow tool policy also applies.'] : []),
    ...(view.context ? ['Context entries, ' + view.context] : []),
    ...(graph.timeoutMs ? ['Run timeout ' + graph.timeoutMs + ' ms'] : []),
    ...(attention
      ? [
          'Check ' +
            attention.id +
            ' first, affects ' +
            (attention.outputs.join(', ') || 'no known output'),
        ]
      : []),
    ...view.inputs.map(
      (slot) =>
        slot.name + ', ' + slot.type + ', ' + slot.source + (slot.sensitive ? ', withheld' : ''),
    ),
    ...graph.steps.map(properties),
  ];
  return lines.join('\n');
}

export function authoredGraph(source: string, path: string, home: string) {
  const definition = parseWorkflow(source);
  if (definition.workflow.nodes.some((node) => node.type === 'subworkflow')) {
    return 'Open the composition review in Home to inspect admitted children and their routes. No files resolved, expressions evaluated or launches performed.';
  }
  const resolved = resolveAuthoredWorkflow(definition, path, home);
  const view = withAuthoringFacts(home, (facts) =>
    previewWorkflow(resolved.definition, new Set(), facts),
  );
  return [
    graphReport(view),
    ...advisoryLines(view.advisories),
    'No expression evaluated. Approval, execution, effects and coverage remain unverified.',
  ].join('\n');
}

export function objectiveReport(review: ReturnType<typeof reviewProcedure>) {
  const compare = review.suite.objective === 'compare';
  return [
    ...(compare
      ? [
          'Compare only supplied integer pairs. Left smaller gives -1, equal gives 0, left greater gives 1.',
          'Example, 5 and 5 agree. With 4 and 5 the expected direction is -1. A missing input must stop admission.',
          'Require each label and value in order, then the unit, sources and directions at check and answer.',
          ...(review.checks.length
            ? []
            : ['Empty inventory. Only an explicit empty result passes.']),
          ...review.checks.map(
            (c) =>
              c.id +
              ', ' +
              c.unit +
              ', ' +
              c.origin +
              ', ' +
              c.inputs.join(', ') +
              ' to ' +
              c.producers.join(', '),
          ),
        ]
      : [
          'Run the guarded transform once only when both decisions approve. Two approvals give YES. Either rejection gives NO.',
          'Wait for both original approvals. Verify both orders and concurrent answers. No real approval carries over.',
        ]),
    'Only synthetic inputs. No chat, discovery, tools, external recipients or dynamic review selection.',
    'Rehearsal runs locally with simulated time and decisions. Live inputs and model quality remain untested.',
    'Opening a saved workflow clears prior results. Launch separately through the ordinary workflow host.',
    'Oracle ' + review.suite.oracle + ', ' + review.suite.cases.length + ' examples.',
    ...review.missing.map((m) => 'Missing, ' + flowText(m)),
  ].join('\n');
}

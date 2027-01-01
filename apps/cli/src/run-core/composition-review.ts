import { previewComposition } from '@relavium/authoring';
import { relative } from 'node:path';
import { createHash } from 'node:crypto';
import { catalogModel, type PricingOverlay } from '@relavium/llm';
import {
  DEFAULT_MAX_TOKENS_ESTIMATE,
  DEFAULT_MAX_PARALLEL,
  type CompositionPlan,
} from '@relavium/core';
import { workflowPrimaryAttempts, type HumanGatePausedEvent, type Agent } from '@relavium/shared';
import { formatUsdExact } from '../render/notation.js';
import { authorLine } from '../render/tui/run-card-model.js';
import { CliError } from '../process/errors.js';
import type { ReviewedComposition } from '../workflows/composition-files.js';
import type { TreeReview } from './composition-prompts.js';

function label(name: string) {
  if (authorLine(name) !== name || !name.trim())
    throw new CliError(
      'invalid_invocation',
      'A workflow name or path cannot be shown safely. Check the project files.',
    );
  return name;
}

/** The review describes the admitted bytes. Never interpolate prompts,
 * input values, assistant output, credentials or tool arguments here. */
export function treeReview(
  reviewed: ReviewedComposition,
  inputs: Readonly<Record<string, unknown>>,
  prices: PricingOverlay,
  estimate = DEFAULT_MAX_TOKENS_ESTIMATE,
): TreeReview {
  const effective = previewComposition(reviewed.plan, new Set(Object.keys(inputs)));
  const details = [
    'Across all calls · ' +
      effective.nodes +
      ' steps · ' +
      effective.edges +
      ' dependencies · ' +
      effective.waits +
      ' human waits',
    'Up to ' +
      effective.attempts +
      ' node attempts across all paths. A stop or budget hold can leave unfinished work.',
    'Manual project workflows only. No tools, file writes or project context.',
    'Each child has its own history. A request must fit every budget on its path.',
  ];
  for (const input of reviewed.plan.definition.workflow.inputs ?? []) {
    details.push(
      'Root input · ' +
        label(input.name) +
        ' · ' +
        input.type +
        ' · ' +
        (Object.hasOwn(inputs, input.name) ? 'bound' : 'absent'),
    );
  }
  let showsPrices = false;
  let count = 0;
  function file(source: CompositionPlan['source']) {
    const location = label(relative(reviewed.project, source.location));
    return location + ' · ' + createHash('sha256').update(source.text).digest('hex').slice(0, 12);
  }
  function visit(plan: CompositionPlan, path: string, parallel: number) {
    count++;
    const { workflow } = plan.definition;
    const width = Math.min(parallel, workflow.max_parallel ?? DEFAULT_MAX_PARALLEL);
    details.push(path + ' · ' + label(workflow.id) + ' · ' + file(plan.source));
    const view = effective.workflows[count - 1]?.review;
    if (!view || view.workflow !== workflow.id)
      throw new CliError('invalid_invocation', 'Review the effective workflow tree again.');
    details.push(
      view.graph.stages +
        ' stages at unit duration · ' +
        view.implicit.length +
        ' implicit dependencies',
    );
    for (const step of view.graph.steps) {
      if (step.flow?.kind === 'fan_in')
        details.push(
          'Join ' +
            label(step.id) +
            ' · ' +
            step.flow.strategy +
            ' · ' +
            step.flow.order.map(label).join(', '),
        );
      if (step.issues.length)
        details.push('Check ' + label(step.id) + ' · ' + step.issues.join('. '));
    }
    const timeout =
      workflow.timeout_ms === undefined
        ? 'no local timeout'
        : String(workflow.timeout_ms) + ' ms local timeout';
    const { budget } = workflow;
    const cost =
      budget?.max_cost_microcents === undefined
        ? 'no local USD cap'
        : formatUsdExact(budget.max_cost_microcents) + ' · ' + budget.on_exceed;
    details.push('Up to ' + String(width) + ' parallel · ' + cost + ' · ' + timeout);
    if (budget?.strict_cost_cap) details.push('Verified prices required');
    for (const { source } of plan.agents) details.push('Agent file · ' + file(source));
    const agents = new Map<string, Agent>();
    for (const agent of workflow.agents ?? []) if ('id' in agent) agents.set(agent.id, agent);
    for (const { definition } of plan.agents) agents.set(definition.id, definition);
    const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
    const indices = new Map<string, number>();
    for (const { nodeId, route } of plan.routes) {
      const node = nodes.get(nodeId);
      const agent = node?.type === 'agent' ? agents.get(node.agent_ref) : undefined;
      if (!agent || node?.type !== 'agent')
        throw new CliError('invalid_invocation', 'The reviewed agent is unavailable.');
      const index = indices.get(nodeId) ?? 0;
      indices.set(nodeId, index + 1);
      const attempts =
        index === 0
          ? workflowPrimaryAttempts(agent, node)
          : agent.fallback_chain?.[index - 1]?.max_attempts;
      if (attempts === undefined)
        throw new CliError('invalid_invocation', 'The reviewed route is unavailable.');
      if (!showsPrices) {
        details.push(
          'Default output estimate for budgeting · ' + String(estimate) + ' tokens',
          'Prices per million tokens · fallback routes in order',
        );
        showsPrices = true;
      }
      if (index === 0) {
        const output = node.max_tokens ?? agent.max_tokens;
        const retry = node.retry ?? agent.retry;
        details.push(
          'Text · ' +
            label(nodeId) +
            ' · ' +
            (output === undefined
              ? 'no authored output cap'
              : String(output) + ' output tokens max') +
            ' · ' +
            (node.timeout_ms === undefined
              ? 'no node timeout'
              : String(node.timeout_ms) + ' ms node timeout') +
            ' · node attempts up to ' +
            String(retry?.max ?? 1),
        );
        if (node.require_read)
          details.push(
            'One complete ' +
              node.require_read.tool +
              (node.require_read.snapshot_input
                ? ' · checked locally against input ' + node.require_read.snapshot_input
                : ' · at read time'),
          );
        if (node.require_answer)
          details.push('Required answer · a blank or incomplete response stops this workflow.');
        if (node.output_schema || agent.output_schema)
          details.push('Output schema checked on completion.');
        if (agent.reasoning_effort || output !== undefined)
          details.push(
            'Declared effort · ' +
              (agent.reasoning_effort ?? 'unspecified') +
              ' · output limit source · ' +
              (node.max_tokens !== undefined
                ? 'node'
                : agent.max_tokens !== undefined
                  ? 'agent'
                  : 'unspecified'),
          );
      }
      details.push(
        (index === 0 ? 'Primary' : 'Fallback ' + String(index)) +
          ' · ' +
          label(route.provider) +
          ' / ' +
          label(route.model) +
          ' · up to ' +
          String(attempts) +
          ' attempts per node attempt',
      );
      const price = prices.get(route.model) ?? catalogModel(route.model, route.provider);
      if (!price || price.provider !== route.provider)
        throw new CliError('invalid_invocation', 'The reviewed model price is unavailable.');
      for (const rate of [price, ...(price.contextTiers ?? [])]) {
        details.push(
          ('aboveContextTokens' in rate
            ? '  Above ' + String(rate.aboveContextTokens) + ' tokens · '
            : '  Base · ') +
            formatUsdExact(rate.inputPerMtokMicrocents) +
            ' in · ' +
            formatUsdExact(rate.outputPerMtokMicrocents) +
            ' out' +
            (rate.cachedInputPerMtokMicrocents === undefined
              ? ''
              : ' · ' + formatUsdExact(rate.cachedInputPerMtokMicrocents) + ' cache read') +
            (rate.cacheWritePerMtokMicrocents === undefined
              ? ''
              : ' · ' + formatUsdExact(rate.cacheWritePerMtokMicrocents) + ' cache write'),
        );
      }
    }
    for (const node of workflow.nodes) {
      if (node.type === 'human_gate')
        details.push(
          'Question · ' +
            label(node.id) +
            ' · ' +
            node.gate_type +
            (node.timeout_ms === undefined
              ? ''
              : ' · ' +
                String(node.timeout_ms) +
                ' ms · ' +
                (node.timeout_action === 'approve' ? 'automatic approval' : 'fail on timeout')),
        );
      if (node.type !== 'subworkflow') continue;
      details.push('Call · ' + label(node.id));
      for (const item of node.input_mapping)
        details.push(
          '  ' +
            ('input' in item.from
              ? 'Input ' + label(item.from.input)
              : 'Node ' + label(item.from.node)) +
            ' → ' +
            label(item.input),
        );
      for (const item of node.output_mapping)
        details.push('  Result ' + label(item.output) + ' → ' + label(item.as));
    }
    for (const call of plan.calls) visit(call.child, path + ' / ' + label(call.nodeId), width);
  }
  visit(reviewed.plan, 'Root', Number.POSITIVE_INFINITY);
  details.push('Review digest · ' + reviewed.planDigest);
  return { message: 'Run this tree of ' + String(count) + ' workflows once?', details };
}
export function treeGateScope(event: HumanGatePausedEvent): string[] {
  const ids =
    event.allowanceQuote?.kind === 'quoted' ? event.allowanceQuote.quote.limitingRunIds : undefined;
  return [
    'Run ' + event.runId + ' · step ' + label(event.nodeId),
    'Request ' + event.gateId,
    ...(ids ?? []).map((id) => 'Budget owner ' + id),
  ];
}

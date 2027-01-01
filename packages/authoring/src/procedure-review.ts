/** ADR-0292. Compare the effective plan against a closed profile.
 * Validation alone cannot establish what an expression returns. */
import { buildRunPlan, type WorkflowDefinition, type RunPlan } from '@relavium/core';
import {
  canonicalJson,
  compareCodeUnits,
  utf8ByteLength,
  type WorkflowCases,
} from '@relavium/shared';
import { AuthoringError, detectAndParse } from './document.js';
import { parseWorkflowCases } from './workflow-cases.js';
import { projection, procedureDraft } from './procedure-draft.js';
import { validateAuthoredWorkflow } from './validation.js';

function refuse(
  reason: string,
  procedureIssue: 'profile' | 'options' | 'join' | 'external' = 'profile',
): never {
  throw new AuthoringError('Procedure review · ' + reason, { procedureIssue });
}
function admitted(text: string) {
  try {
    return parseProfile(text);
  } catch (cause) {
    if (cause instanceof AuthoringError && cause.procedureIssue) throw cause;
    throw new AuthoringError('Cannot review this workflow.', { procedureIssue: 'profile', cause });
  }
}
function parseProfile(text: string) {
  if (text.length > 262144 || utf8ByteLength(text) > 262144)
    refuse('Reduce the workflow below 256 KiB.');
  const parsed = detectAndParse(text, 'review', 'review.relavium.yaml');
  if (parsed.kind !== 'workflow' || parsed.definition.schema_version !== '1.0')
    return refuse('Choose a version 1.0 workflow for this rehearsal.');
  const body = parsed.definition.workflow;
  if (
    Object.keys(body).some(
      (key) =>
        !['id', 'name', 'description', 'version', 'tags', 'inputs', 'nodes', 'edges'].includes(key),
    )
  )
    refuse(
      'Remove external context, triggers, timers and other launch settings for the isolated control.',
      body.agents || body.context || body.tools ? 'external' : 'options',
    );
  if (body.nodes.length > 45) refuse('Reduce the procedure to at most 45 steps.');
  validateAuthoredWorkflow(parsed.definition);
  return parsed.definition;
}
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
function graph(expected: RunPlan, actual: RunPlan) {
  if (expected.vertices.size !== actual.vertices.size)
    refuse('Use exactly the selected checks and a single answer.');
  for (const [id, prior] of expected.vertices) {
    const found = actual.vertices.get(id);
    if (
      !found ||
      found.type !== prior.type ||
      !same(
        [...prior.dependencies].sort(compareCodeUnits),
        [...found.dependencies].sort(compareCodeUnits),
      )
    )
      return refuse('Check the role and dependencies of ' + id + '. The answer depends on them.');
    const config = found.config;
    if (
      config.kind === 'fan_in' &&
      (config.mergeStrategy !== 'concat' ||
        prior.config.kind !== 'fan_in' ||
        !same(config.branchNodeIds, prior.config.branchNodeIds))
    )
      refuse('The join must retain every result in the reviewed order.', 'join');
    if (
      config.kind === 'fan_out' &&
      (prior.config.kind !== 'fan_out' || !same(config.branchNodeIds, prior.config.branchNodeIds))
    )
      refuse('The branch order changed. Review the positions at the join.', 'join');
  }
}
function settings(def: WorkflowDefinition, expected: WorkflowDefinition, suite: WorkflowCases) {
  const body = def.workflow;
  const canonicalInputs = (d: WorkflowDefinition) =>
    [...(d.workflow.inputs ?? [])].sort((a, b) => compareCodeUnits(a.name, b.name));
  if (!same(canonicalInputs(def), canonicalInputs(expected)))
    refuse('Declare each reviewed input once as a required number without a default.');
  const independent = new Map<string, string>();
  if (suite.objective === 'compare')
    for (const pair of suite.items)
      if (pair.independent) {
        independent.set(pair.leftProducer, pair.left);
        independent.set(pair.rightProducer, pair.right);
      }
  for (const node of body.nodes) {
    const reference = expected.workflow.nodes.find((n) => n.id === node.id);
    if (!reference || node.type !== reference.type) return refuse('An unreviewed step is present.');
    const fields = (allowed: string[]) => {
      if (Object.keys(node).some((key) => !['id', 'type', ...allowed].includes(key)))
        refuse('Remove unsupported options from ' + node.id + '.', 'options');
    };
    switch (node.type) {
      case 'transform': {
        fields(['transform']);
        const input = independent.get(node.id);
        if (input && node.transform !== projection(input))
          refuse(
            'Independent origin unproved at ' +
              node.id +
              '. Use the direct projection of ' +
              input +
              '.',
          );
        break;
      }
      case 'human_gate':
        fields(['gate_type', 'message_template']);
        if (node.gate_type !== 'approval' || node.message_template?.includes('{{'))
          refuse('Only simulated approvals with a fixed prompt are supported.');
        break;
      case 'condition':
        fields(['expression', 'branches', 'default']);
        if (
          reference.type !== 'condition' ||
          !same(reference.branches, node.branches) ||
          reference.default !== node.default
        )
          refuse('Review the guarded and denied outcomes.');
        break;
      case 'input':
      case 'output':
        fields([]);
        break;
      case 'merge':
      case 'parallel':
        fields(node.type === 'merge' ? ['merge_strategy'] : ['parallel_of']);
        if (!same(node, reference)) refuse('Review the complete order and join strategy.', 'join');
        break;
      default:
        refuse('This step cannot run in a portable rehearsal.');
    }
  }
}
export function reviewProcedure(source: string, text: string) {
  const definition = admitted(source);
  const { suite, missing } = parseWorkflowCases(text, definition.workflow.id);
  const template = admitted(procedureDraft(text, definition.workflow.id));
  const plan = buildRunPlan(definition);
  graph(buildRunPlan(template), plan);
  settings(definition, template, suite);
  const checks =
    suite.objective === 'compare'
      ? suite.items.map((item) => ({
          id: item.id,
          unit: item.unit,
          producers: [item.leftProducer, item.rightProducer],
          inputs: [item.left, item.right],
          origin: item.independent ? 'direct projection' : 'values only',
        }))
      : [];
  return { definition, suite, plan, checks, missing };
}

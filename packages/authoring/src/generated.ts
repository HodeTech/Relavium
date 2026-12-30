import {
  collectReferences,
  templateReferences,
  type InterpolationReference,
  type AgentDefinition,
  type WorkflowDefinition,
  type WorkflowIssue,
} from '@relavium/core';
import { AuthoringError, type ParsedAuthored } from './document.js';
import {
  validateAuthoredAgent,
  validateAuthoredWorkflow,
  type AuthoringFacts,
} from './validation.js';

/** Generated drafts have an explicit, small effect vocabulary; ordinary authored files are unchanged. */
export const GENERATED_READ_TOOLS: ReadonlySet<string> = new Set([
  'read_file',
  'find_files',
  'search_files',
  'list_directory',
]);

export class GeneratedPolicyError extends AuthoringError {
  constructor(
    readonly field: string,
    readonly reason: string,
  ) {
    super(`${field}: ${reason}`);
  }
}

function refuse(field: string, reason: string): never {
  throw new GeneratedPolicyError(field, reason);
}

function checkSchemaEntry(key: string, entry: unknown, field: string): void {
  if (key === 'pattern' || key === 'patternProperties' || (key === 'format' && entry === 'regex'))
    refuse(field, 'Generated schemas cannot contain authored regex constraints.');
}
function schemaObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const SCHEMA_CHILD_KEYS = new Set([
  'items',
  'additionalItems',
  'additionalProperties',
  'propertyNames',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contentSchema',
]);
const SCHEMA_ARRAY_KEYS = new Set(['items', 'prefixItems', 'allOf', 'anyOf', 'oneOf']);
const SCHEMA_MAP_KEYS = new Set([
  'properties',
  '$defs',
  'definitions',
  'dependencies',
  'dependentSchemas',
]);

function enqueueSchemaChildren(pending: unknown[], key: string, entry: unknown): void {
  // Only schema positions, never annotation/literal data or property names.
  if (SCHEMA_CHILD_KEYS.has(key)) pending.push(entry);
  if (SCHEMA_ARRAY_KEYS.has(key) && Array.isArray(entry))
    for (const child of entry) pending.push(child);
  if (SCHEMA_MAP_KEYS.has(key) && schemaObject(entry))
    for (const child of Object.values(entry)) pending.push(child);
}

function checkSchema(schema: unknown, field: string): void {
  const pending: unknown[] = [schema];
  let count = 0;
  while (pending.length > 0) {
    if (count > 4096) refuse(field, 'Use a smaller schema without authored regex constraints.');
    count += 1;
    const value = pending.pop();
    if (!schemaObject(value)) continue;
    for (const [key, entry] of Object.entries(value)) {
      checkSchemaEntry(key, entry, field);
      enqueueSchemaChildren(pending, key, entry);
    }
  }
}

function checkTools(tools: readonly string[] | undefined, field: string): void {
  if (tools?.some((id) => !GENERATED_READ_TOOLS.has(id)) === true)
    refuse(field, 'Generated drafts may grant only read-only project tools.');
}

function checkAgent(agent: AgentDefinition, field: string): void {
  checkTools(agent.tools, `${field}.tools`);
  checkSchema(agent.input_schema, `${field}.input_schema`);
  checkSchema(agent.output_schema, `${field}.output_schema`);
  if ((agent.mcp_servers?.length ?? 0) > 0)
    refuse(`${field}.mcp_servers`, 'Generated drafts cannot connect MCP servers.');
}

function checkTemplate(references: readonly InterpolationReference[], field: string): void {
  if (
    references.some(
      ({ filters, kind }) => filters.length > 0 || (kind !== 'inputs' && kind !== 'node'),
    )
  )
    refuse(field, 'Generated templates must use direct data references, without filters.');
}

type GeneratedWorkflow = WorkflowDefinition['workflow'];
function checkInputs(workflow: GeneratedWorkflow): void {
  for (const [index, input] of (workflow.inputs ?? []).entries()) {
    if (
      input.type === 'secret' ||
      input.type === 'file_path' ||
      input.validation?.pattern !== undefined
    )
      refuse(
        `workflow.inputs[${index}]`,
        'Use ordinary data inputs without authored patterns or file access.',
      );
  }
}

function checkNode(node: GeneratedWorkflow['nodes'][number], field: string): void {
  if (node.type === 'subworkflow')
    refuse(field, 'Generated workflows cannot invoke other workflows.');
  if ('output_schema' in node) checkSchema(node.output_schema, `${field}.output_schema`);
  if (node.type === 'agent') {
    checkTools(node.tools, `${field}.tools`);
    if (node.output_modalities?.some((modality) => modality !== 'text') === true)
      refuse(`${field}.output_modalities`, 'Generated drafts produce text only.');
  }
  if (node.type === 'output' && node.save_to !== undefined)
    refuse(`${field}.save_to`, 'Generated workflows cannot write output files.');
}

function checkNodes(workflow: GeneratedWorkflow): void {
  for (const [index, node] of workflow.nodes.entries()) checkNode(node, `workflow.nodes[${index}]`);
}

/** No reference resolution or effects occur before this policy validates the parsed generated draft. */
export function validateGeneratedArtifact(
  parsed: ParsedAuthored,
  facts?: AuthoringFacts,
): readonly WorkflowIssue[] {
  if (parsed.kind === 'agent') {
    checkAgent(parsed.definition, 'agent');
    checkTemplate(templateReferences(parsed.definition.system_prompt), 'agent.system_prompt');
    return validateAuthoredAgent(parsed.definition, facts);
  }
  const { workflow } = parsed.definition;
  if (workflow.trigger !== undefined && workflow.trigger.type !== 'manual')
    refuse('workflow.trigger', 'Generated workflows run only when manually launched.');
  if (workflow.tools !== undefined)
    refuse('workflow.tools', 'Generated workflows cannot declare effect approval policies.');
  for (const [index, agent] of (workflow.agents ?? []).entries()) {
    if ('$ref' in agent) refuse(`workflow.agents[${index}]`, 'Use inline agents.');
    checkAgent(agent, `workflow.agents[${index}]`);
  }
  checkInputs(workflow);
  // Context can carry a template; generated candidates use direct node and input references instead.
  if ((workflow.context?.length ?? 0) > 0)
    refuse('workflow.context', 'Use direct data references in node prompts.');
  checkNodes(workflow);
  // Use the same sites as the DAG builder, including inline agents and appended system text.
  for (const site of collectReferences(parsed.definition))
    checkTemplate(site.references, site.location);
  return validateAuthoredWorkflow(parsed.definition, facts);
}

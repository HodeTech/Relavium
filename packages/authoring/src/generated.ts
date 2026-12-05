import { parseTemplate, type AgentDefinition } from '@relavium/core';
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

function checkSchema(schema: unknown, field: string): void {
  const pending: unknown[] = [schema];
  for (let count = 0; pending.length > 0; count++) {
    if (count > 4096) refuse(field, 'Use a smaller schema without authored regex constraints.');
    const value = pending.pop();
    if (typeof value !== 'object' || value === null) continue;
    if (Array.isArray(value)) {
      for (const entry of value) pending.push(entry);
      continue;
    }
    for (const [key, entry] of Object.entries(value)) {
      if (
        key === 'pattern' ||
        key === 'patternProperties' ||
        (key === 'format' && entry === 'regex')
      )
        refuse(field, 'Generated schemas cannot contain authored regex constraints.');
      pending.push(entry);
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

function checkTemplate(value: string | undefined, field: string): void {
  if (value === undefined) return;
  for (const part of parseTemplate(value)) {
    if (
      part.kind === 'reference' &&
      (part.reference.filters.length > 0 || !['inputs', 'node'].includes(part.reference.kind))
    )
      refuse(field, 'Generated templates must use direct data references, without filters.');
  }
}

/** No reference resolution or effects occur before this policy validates the parsed generated draft. */
export function validateGeneratedArtifact(parsed: ParsedAuthored, facts?: AuthoringFacts): void {
  if (parsed.kind === 'agent') {
    checkAgent(parsed.definition, 'agent');
    validateAuthoredAgent(parsed.definition, facts);
    return;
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
  // Context can carry a template; generated candidates use direct node and input references instead.
  if ((workflow.context?.length ?? 0) > 0)
    refuse('workflow.context', 'Use direct data references in node prompts.');
  for (const [index, node] of workflow.nodes.entries()) {
    const field = `workflow.nodes[${index}]`;
    if ('output_schema' in node) checkSchema(node.output_schema, `${field}.output_schema`);
    if (node.type === 'agent') {
      checkTools(node.tools, `${field}.tools`);
      checkTemplate(node.prompt_template, `${field}.prompt_template`);
      if (node.output_modalities?.some((modality) => modality !== 'text') === true)
        refuse(`${field}.output_modalities`, 'Generated drafts produce text only.');
    }
    if (node.type === 'output' && node.save_to !== undefined)
      refuse(`${field}.save_to`, 'Generated workflows cannot write output files.');
    if (node.type === 'human_gate') {
      checkTemplate(node.message_template, `${field}.message_template`);
      checkTemplate(node.assignee, `${field}.assignee`);
    }
  }
  validateAuthoredWorkflow(parsed.definition, facts);
}

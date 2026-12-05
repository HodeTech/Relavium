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

function refuse(field: string, reason: string): never {
  throw new AuthoringError(`${field}: ${reason}`);
}

function checkTools(tools: readonly string[] | undefined, field: string): void {
  if (tools?.some((id) => !GENERATED_READ_TOOLS.has(id)) === true)
    refuse(field, 'Generated drafts may grant only read-only project tools.');
}

function checkAgent(agent: AgentDefinition, field: string): void {
  checkTools(agent.tools, `${field}.tools`);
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

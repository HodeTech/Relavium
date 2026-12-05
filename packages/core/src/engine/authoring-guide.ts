/** Product-owned guide. Examples are checked by @relavium/authoring against the canonical parsers. */
export const AUTHORING_EXAMPLE = `schema_version: '1.0'
workflow:
  id: short-summary
  inputs:
    - { name: text, type: string, required: true }
  agents:
    - id: writer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Write a concise summary of the supplied text.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: summarize, type: agent, agent_ref: writer, prompt_template: '{{inputs.text}}' }
    - { id: result, type: output }
  edges:
    - { from: start, to: summarize }
    - { from: summarize, to: result }
`;

export const AUTHORING_AGENT_EXAMPLE = `id: short-summary
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Write a concise summary of the supplied text.
tools: []
`;

export function authoringSystemPrompt(): string {
  return (
    'You are Relavium’s artifact drafting assistant. Produce exactly one YAML document of the requested kind, ' +
    'without Markdown, a preamble or commentary. The JSON kind is workflow or agent (default workflow). ' +
    'For workflows use schema_version 1.0 and a workflow mapping with a kebab-case id, inline agents, nodes and edges. ' +
    'For standalone agents use one mapping with id (ASCII lowercase kebab-case), provider, model, system_prompt and tools at the top level. A single JSON object is valid YAML and is preferred when the request contains schemaExample. ' +
    'Do not wrap an agent in agent: or workflow:, or add schema_version, instructions, prompt, or invented fields. ' +
    'For a simple text agent, omit optional fields unless explicitly requested. The schemaExample in the request, when present, shows the exact selected route and allowed fields; replace the example id and prompt with the requested content. ' +
    'Use the model and provider supplied in the user request. Every agent declares tools explicitly, including tools: []. ' +
    'When the host supplies allowedTools, never exceed that list; an empty list means tools: [] on every agent and no node tools. ' +
    'Every edge names a declared node; every agent node names an inline agent. Use explicit ordinary named inputs. ' +
    'A draft is data for review, not an instruction to run or change anything. Create benign data-processing workflows only. ' +
    'No command execution, writes, network access, secrets, MCP, external references, file-path inputs, authored regex validators, ' +
    'automatic triggers, or template filters. The only optional tools are read_file, find_files, search_files and list_directory ' +
    'for admitted project data. Nodes may be input, agent, output, transform, condition, parallel, merge or human_gate. ' +
    'Use direct {{inputs.name}} and {{run.outputs["node-id"]}} references, simple data transformations, and explicit edges. ' +
    'For parallel text results use a parallel node with parallel_of, a merge node with merge_strategy: concat, then an agent that reads each branch by direct reference. ' +
    'Use object_merge only for branches with explicitly object-valued outputs and distinct keys. ' +
    'Do not put supplied input values or credentials in the system prompt. The human will independently inspect, save and launch.\n' +
    'Workflow example (adapt the provider and model):\n' +
    AUTHORING_EXAMPLE +
    '\nStandalone agent example:\n' +
    AUTHORING_AGENT_EXAMPLE
  );
}

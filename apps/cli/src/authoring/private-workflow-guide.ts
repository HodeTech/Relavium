/** Static grammar examples for isolated text workflows. No chat or
 * workspace data. The parser and generated policy still decide admission. */
export const PRIVATE_WORKFLOW_GUIDE = {
  inputs:
    'Use every requested field name verbatim in inputs and references. Replace the example field text with the actual input name. Declare required: true for required strings. Use input values only in prompt_template.',
  sequence:
    'Use separate agent nodes for ordered tasks. To use a previous result write {{run.outputs["step"]}} where step is the previous node id. Use simple ASCII kebab-case ids. Quote all template strings.',
  delivery:
    'Set require_answer: true on each agent node whose answer is needed. This checks a normal stop and nonblank output only. Require assigned IDs, versions and exclusions from each reader. Verify them against sources before combining. This private graph cannot prove coverage or authorize action. Ask for human review when verification is required.',
  approval:
    'Only when approval is requested, insert this node before the output. Connect the previous step to it, and it to the output. Use the actual previous id in the message.',
  approvalNode: {
    id: 'review',
    type: 'human_gate',
    gate_type: 'approval',
    message_template: 'Approve {{run.outputs["step"]}}?',
  },
  parallel:
    'For parallel work (paralel) keep the split, join and required answers in this example. Adapt input names and prompts. Use one writer in agents with tools: [] and the chosen provider and model. Leave parallel_of in place without adding split edges. For sequential work omit split and join.',
  parallelGraph: {
    nodes: [
      { id: 'start', type: 'input' },
      { id: 'split', type: 'parallel', parallel_of: ['first', 'second'] },
      {
        id: 'first',
        type: 'agent',
        agent_ref: 'writer',
        require_answer: true,
        prompt_template: 'Find dates in {{inputs.text}}',
      },
      {
        id: 'second',
        type: 'agent',
        agent_ref: 'writer',
        require_answer: true,
        prompt_template: 'Find places in {{inputs.text}}',
      },
      { id: 'join', type: 'merge', merge_strategy: 'concat' },
      {
        id: 'report',
        type: 'agent',
        agent_ref: 'writer',
        require_answer: true,
        prompt_template: 'Combine {{run.outputs["first"]}} and {{run.outputs["second"]}}',
      },
      { id: 'result', type: 'output' },
    ],
    edges: [
      { from: 'start', to: 'split' },
      { from: 'first', to: 'join' },
      { from: 'second', to: 'join' },
      { from: 'join', to: 'report' },
      { from: 'report', to: 'result' },
    ],
  },
  response:
    'Return one compact YAML document like the workflow example. Use workflow id text-review unless a different id was requested. All ids use only lowercase English letters, digits and single hyphens. Use the requested language for prompts. Put any report format in the final agent prompt. Use single quotes for all prompts.',
};

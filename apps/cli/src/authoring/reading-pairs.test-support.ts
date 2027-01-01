/** Phase 2.7.O. Fresh counts outside the saved examples. The model
 * variant is an independent authored file, never an editor conversion. */
import { parseWorkflow } from '@relavium/core';

const labels = ['al', 'ar', 'bl', 'br', 'cl', 'cr'];
const original = { al: 13, ar: 13, bl: 18, br: 12, cl: 4, cr: 7 };
export const readingCases = [
  { values: original, direction: [0, 1, -1] },
  { values: { ...original, al: 11 }, direction: [-1, 1, -1] },
  { values: { ...original, ar: 10 }, direction: [1, 1, -1] },
  { values: { ...original, bl: 12 }, direction: [0, 0, -1] },
  { values: { ...original, br: 23 }, direction: [0, -1, -1] },
  { values: { ...original, cl: 8 }, direction: [0, 1, 1] },
  { values: { ...original, cr: 4 }, direction: [0, 1, 0] },
];

export function readerGraph(source: string, profile: 'initial' | 'checked') {
  const { workflow } = parseWorkflow(source);
  const checked = profile === 'checked';
  // Check each label against its declared slot and each value against
  // its original input. A plausible direction cannot validate either.
  const matches = labels.map(
    (label, index) =>
      'rows[' +
      index +
      "].label === '" +
      label +
      "' && rows[" +
      index +
      '].value === inputs.' +
      label,
  );
  return JSON.stringify({
    schema_version: '1.0',
    workflow: {
      ...workflow,
      id: 'read-pairs',
      max_parallel: 4,
      timeout_ms: 30000,
      budget: { max_cost_microcents: 2400000, on_exceed: 'fail', strict_cost_cap: true },
      agents: [
        {
          id: 'reader',
          provider: 'deepseek',
          model: 'deepseek-flash',
          system_prompt:
            'Copy this one reading as JSON with the two keys label and value. Keep label a string and value an integer. No additional text.',
          reasoning_effort: 'off',
          tools: [],
          memory: { type: 'none' },
          max_tokens: 128,
          retry: { max: 1, backoff: 'linear' },
        },
      ],
      nodes: workflow.nodes.map((node) => {
        if (checked && node.id === 'check' && node.type === 'transform')
          return {
            ...node,
            transform:
              '((rows) => rows.length === 6 && ' +
              matches.join(' && ') +
              ' ? ' +
              node.transform +
              " : ({status: 'unverified'}))(run.outputs.combine)",
          };
        return labels.includes(node.id)
          ? {
              id: node.id,
              type: 'agent',
              agent_ref: 'reader',
              prompt_template: checked
                ? '{"label":"' + node.id + '","value":{{inputs.' + node.id + '}}}'
                : node.id + ' {{inputs.' + node.id + '}}',
              retry: { max: 1, backoff: 'linear' },
              output_schema: {
                type: 'object',
                required: ['label', 'value'],
                additionalProperties: false,
                properties: { label: { type: 'string' }, value: { type: 'integer' } },
              },
            }
          : node;
      }),
    },
  });
}

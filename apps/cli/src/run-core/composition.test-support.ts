/** Small independent files shared by the two interactive producer tests. */
export const TREE_ROOT = `schema_version: '1.1'
workflow:
  id: morning
  nodes:
    - id: fetch
      type: subworkflow
      workflow_id: { file: leaf.relavium.yaml }
      input_mapping: []
      output_mapping: [{ output: report, as: summary }]
    - id: publish
      type: output
  edges: [{ from: fetch, to: publish }]
`;
export const TREE_LEAF = `schema_version: '1.0'
workflow:
  id: daily
  nodes:
    - { id: confirm, type: human_gate, gate_type: approval, message_template: 'Review this item?' }
    - { id: report, type: output }
  edges: [{ from: confirm, to: report }]
`;

// One unmodified root calls this leaf. The recursive variant would
// return its own report. The wider leaf fits alone but adds 499
// nodes to a two-node root.
export const invalidChildren = ['cycle', 'future', 'over-expanded'] as const;
export function childSource(mode: string) {
  if (mode === 'cycle')
    return TREE_ROOT.replace('id: morning', 'id: daily').replaceAll('publish', 'report');
  if (mode === 'future') return TREE_LEAF.replace("'1.0'", "'9.0'");
  if (mode === 'over-expanded')
    return JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'daily',
        nodes: [
          ...Array.from({ length: 497 }, (_, i) => ({ id: 'extra-' + String(i), type: 'input' })),
          { id: 'start', type: 'input' },
          { id: 'report', type: 'output' },
        ],
        edges: [{ from: 'start', to: 'report' }],
      },
    });
  return TREE_LEAF;
}

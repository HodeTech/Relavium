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

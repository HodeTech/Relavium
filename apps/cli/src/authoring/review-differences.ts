/** Separate ordinary workflow. The portable comparison cases do not
 * qualify an additional human decision or transfer an approval. */
import { procedureDraft, suppliedExamples, validateAuthoredWorkflow } from '@relavium/authoring';
import { parseWorkflow } from '@relavium/core';
import { canonicalJson } from '@relavium/shared';
import { draftFromParsed, type DraftHostOptions } from './draft.js';

export function makeDifferenceDraft(options: DraftHostOptions) {
  const slug = 'review-differences';
  const base = parseWorkflow(procedureDraft(suppliedExamples('compare', slug), slug));
  const workflow = base.workflow;
  const definition = parseWorkflow(
    canonicalJson({
      schema_version: '1.0',
      workflow: {
        ...workflow,
        name: 'Review differences in three supplied pairs',
        description:
          'Compare three pairs of public counts. Record one human decision if any pair differs. No other action.',
        nodes: [
          ...workflow.nodes.filter((n) => n.id !== 'answer'),
          {
            id: 'different',
            type: 'condition',
            expression:
              'run.outputs.check.direction[0] !== 0 || run.outputs.check.direction[1] !== 0 || run.outputs.check.direction[2] !== 0',
            branches: [{ when: true, target_node: 'review' }],
            default: 'same',
          },
          {
            id: 'review',
            type: 'human_gate',
            gate_type: 'approval',
            message_template:
              'Accept these differences? A {{inputs.al}} vs {{inputs.ar}}, B {{inputs.bl}} vs {{inputs.br}}, C {{inputs.cl}} vs {{inputs.cr}}. Records a decision only.',
          },
          {
            id: 'decided',
            type: 'transform',
            transform: '({comparison: run.outputs.check, review: run.outputs.review.decision})',
          },
          {
            id: 'same',
            type: 'transform',
            transform: "({comparison: run.outputs.check, review: 'unnecessary'})",
          },
          { id: 'answer', type: 'output' },
        ],
        edges: [
          ...workflow.edges.filter((e) => e.to !== 'answer'),
          { from: 'check', to: 'different' },
          { from: 'review', to: 'decided' },
          { from: 'decided', to: 'answer' },
          { from: 'same', to: 'answer' },
        ],
      },
    }),
  );
  validateAuthoredWorkflow(definition);
  return draftFromParsed({ kind: 'workflow', slug, definition }, false, options);
}

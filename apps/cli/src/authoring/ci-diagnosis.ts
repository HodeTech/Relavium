/** A fixed read-only objective. Only explicitly supplied public codes
 * travel. No raw log, project path, permission or reader conclusion. */
import { parseWorkflow } from '@relavium/core';
import { draftFromParsed, type DraftHostOptions } from './draft.js';

export const diagnosisExample = `schema_version: '1.0'
workflow:
  id: diagnose-ci
  name: Compare two public CI observations
  description: Use only the reviewed public log codes for one build and platform. No collection or remediation.
  inputs:
    - name: platform
      type: string
      required: true
      validation:
        enum: [linux, macos, windows]
    - name: first
      type: string
      required: true
      validation:
        enum: [passed, timeout, missing-linux, missing-macos, missing-windows, unknown]
    - name: repeat
      type: string
      required: true
      validation:
        enum: [passed, timeout, missing-linux, missing-macos, missing-windows, unknown]
  nodes:
    - id: start
      type: input
    - id: diagnose
      type: transform
      transform: >-
        ({platform: inputs.platform, attempts: [inputs.first, inputs.repeat],
          finding: inputs.first === 'missing-' + inputs.platform && inputs.first === inputs.repeat
            ? 'repeated missing artifact, cause unconfirmed'
            : (inputs.first === 'timeout' && inputs.repeat === 'passed') ||
              (inputs.first === 'passed' && inputs.repeat === 'timeout')
            ? 'intermittent timeout'
            : inputs.first === 'passed' && inputs.repeat === 'passed'
            ? 'no failure observed'
            : 'insufficient evidence'})
    - id: summary
      type: output
  edges:
    - {from: start, to: diagnose}
    - {from: diagnose, to: summary}
`;

export function makeDiagnosisDraft(options: DraftHostOptions) {
  const definition = parseWorkflow(diagnosisExample);
  return draftFromParsed(
    { kind: 'workflow', slug: definition.workflow.id, definition },
    false,
    options,
  );
}

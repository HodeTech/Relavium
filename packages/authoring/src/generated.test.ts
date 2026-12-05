import { describe, expect, it } from 'vitest';
import { AUTHORING_EXAMPLE } from '@relavium/core';
import { detectAndParse, buildAuthored } from './document.js';
import { validateGeneratedArtifact } from './generated.js';

describe('generated artifact policy', () => {
  it('validates the product guide example against the real parser', () => {
    expect(() =>
      validateGeneratedArtifact(detectAndParse(AUTHORING_EXAMPLE, 'guide', '.relavium.yaml')),
    ).not.toThrow();
  });
  const example = () => detectAndParse(AUTHORING_EXAMPLE, 'guide', '.relavium.yaml');
  it('permits only explicit read-only tool grants', () => {
    const agent = buildAuthored({
      kind: 'agent',
      name: 'Summary',
      provider: 'anthropic',
      model: 'fixture-model',
      systemPrompt: 'Summarize text.',
      tools: ['read_file'],
    });
    expect(() => validateGeneratedArtifact(agent)).not.toThrow();
    if (agent.kind !== 'agent') throw new Error('Expected agent');
    expect(() =>
      validateGeneratedArtifact({
        ...agent,
        definition: { ...agent.definition, tools: ['notify'] },
      }),
    ).toThrow(/read-only/);
  });
  it('rejects references, output files and secret inputs at the effective graph boundary', () => {
    const parsed = example();
    if (parsed.kind !== 'workflow') throw new Error('Expected workflow');
    expect(() =>
      validateGeneratedArtifact({
        ...parsed,
        definition: {
          ...parsed.definition,
          workflow: { ...parsed.definition.workflow, agents: [{ $ref: 'writer.agent.yaml' }] },
        },
      }),
    ).toThrow(/inline/);
    expect(() =>
      validateGeneratedArtifact({
        ...parsed,
        definition: {
          ...parsed.definition,
          workflow: { ...parsed.definition.workflow, inputs: [{ name: 'token', type: 'secret' }] },
        },
      }),
    ).toThrow(/ordinary data/);
    expect(() =>
      validateGeneratedArtifact({
        ...parsed,
        definition: {
          ...parsed.definition,
          workflow: {
            ...parsed.definition.workflow,
            nodes: parsed.definition.workflow.nodes.map((node) =>
              node.type === 'output' ? { ...node, save_to: 'result.txt' } : node,
            ),
          },
        },
      }),
    ).toThrow(/output files/);
  });
});

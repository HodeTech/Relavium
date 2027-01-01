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
  it('refuses composition before resolving a generated reference', () => {
    const parsed = detectAndParse(
      JSON.stringify({
        schema_version: '1.1',
        workflow: {
          id: 'daily',
          nodes: [
            {
              id: 'work',
              type: 'subworkflow',
              workflow_id: { file: 'missing.relavium.yaml' },
              input_mapping: [],
              output_mapping: [{ output: 'out', as: 'first' }],
            },
          ],
          edges: [],
        },
      }),
      'daily',
      '.relavium.yaml',
    );
    expect(() => validateGeneratedArtifact(parsed)).toThrow(/cannot invoke other workflows/u);
  });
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
  it.each([
    { type: 'object', properties: { word: { type: 'string', pattern: '^[a-z]+$' } } },
    { type: 'array', items: { type: 'string', pattern: '^[a-z]+$' } },
    { type: 'object', additionalProperties: { type: 'string', pattern: '^[a-z]+$' } },
  ])('refuses regex constraints inside generated output schemas (%j)', (output_schema) => {
    const agent = buildAuthored({
      kind: 'agent',
      name: 'Example',
      provider: 'anthropic',
      model: 'fixture-model',
      systemPrompt: 'Describe a word.',
      tools: [],
    });
    if (agent.kind !== 'agent') throw new Error('Expected agent');
    expect(() =>
      validateGeneratedArtifact({
        ...agent,
        definition: { ...agent.definition, output_schema },
      }),
    ).toThrow(/regex/);
  });
  it.each([
    { allOf: [{ pattern: 'literal' }] },
    { anyOf: [{ pattern: 'literal' }] },
    { oneOf: [{ pattern: 'literal' }] },
    { not: { format: 'regex' } },
    { if: { pattern: 'literal' }, then: {}, else: {} },
    { if: {}, then: { pattern: 'literal' }, else: {} },
    { if: {}, then: {}, else: { pattern: 'literal' } },
    { $defs: { word: { pattern: 'literal' } } },
    { dependentSchemas: { word: { pattern: 'literal' } } },
    { prefixItems: [{ pattern: 'literal' }] },
  ])('refuses authored regex constraints in input subschemas (%j)', (input_schema) => {
    const agent = buildAuthored({
      kind: 'agent',
      name: 'Example',
      provider: 'anthropic',
      model: 'fixture-model',
      systemPrompt: 'Describe a word.',
      tools: [],
    });
    if (agent.kind !== 'agent') throw new Error('Expected agent');
    expect(() =>
      validateGeneratedArtifact({
        ...agent,
        definition: { ...agent.definition, input_schema },
      }),
    ).toThrow(/regex/);
  });
  it('accepts parsed property names and annotation values that resemble schema keywords', () => {
    const yaml = `id: schema-example
provider: anthropic
model: fixture-model
system_prompt: Describe the result.
tools: []
input_schema:
  properties:
    anyOf: { type: string }
    not: { type: string }
  $defs:
    pattern: { type: string }
  default: { anyOf: [{ pattern: literal }], format: regex }
output_schema:
  type: object
  properties:
    pattern: { type: string }
    format: { type: string }
  examples:
    - { pattern: literal, format: regex }
`;
    expect(() =>
      validateGeneratedArtifact(detectAndParse(yaml, 'schema', '.agent.yaml')),
    ).not.toThrow();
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

import { AgentSchema } from '@relavium/shared';
import { describe, expect, it } from 'vitest';
import { buildAuthored, detectAndParse, serializeAuthored, AuthoringError } from './document.js';
import { validateAuthoredAgent, validateAuthoredWorkflow } from './validation.js';

const spec = {
  kind: 'workflow',
  name: 'Daily summary',
  provider: 'anthropic',
  model: 'fixture-model',
  systemPrompt: 'Summarize this text.',
  tools: ['read_file'],
} as const;

describe('shared authoring', () => {
  it('round-trips both artifact kinds', () => {
    const workflow = buildAuthored(spec);
    expect(detectAndParse(serializeAuthored(workflow), 'workflow', 'workflow.yml')).toEqual(
      workflow,
    );
    const agent = buildAuthored({ ...spec, kind: 'agent' });
    expect(detectAndParse(serializeAuthored(agent), 'agent', 'agent.agent.yaml')).toEqual(agent);
  });

  it('reports a typed error for an unusable name', () => {
    expect(() => buildAuthored({ ...spec, name: '...' })).toThrow(AuthoringError);
  });

  it('validates context in evaluation order and preserves an explicit default', () => {
    const document = buildAuthored(spec);
    if (document.kind !== 'workflow') throw new Error('Expected workflow');
    const validate = (value: string) =>
      validateAuthoredWorkflow({
        ...document.definition,
        workflow: {
          ...document.definition.workflow,
          context: [
            { key: 'first', value },
            { key: 'next', value: '{{ctx.first}}' },
          ],
        },
      });
    for (const value of [
      '{{inputs.missing}}',
      '{{ctx.next}}',
      '{{inputs.missing | default("x") | unknown}}',
    ])
      expect(() => validate(value)).toThrow();
    expect(validate('{{inputs.missing | default("x")}}')).toEqual([]);
  });
  it('requires resolved bindings and a structurally valid plan', () => {
    const document = buildAuthored(spec);
    if (document.kind !== 'workflow') throw new Error('Expected workflow');
    expect(validateAuthoredWorkflow(document.definition)).toEqual([]);
    expect(() =>
      validateAuthoredWorkflow({
        ...document.definition,
        workflow: { ...document.definition.workflow, agents: [{ $ref: 'summary.agent.yaml' }] },
      }),
    ).toThrow(/resolve external agents/);
    expect(() =>
      validateAuthoredWorkflow({
        ...document.definition,
        workflow: { ...document.definition.workflow, agents: [] },
      }),
    ).toThrow(/agent_ref/);
  });

  it('advises when a known output cap is exceeded without changing the artifact', () => {
    const result = buildAuthored({ ...spec, kind: 'agent' });
    if (result.kind !== 'agent') throw new Error('Expected agent');
    const agent = { ...result.definition, max_tokens: 10_000 };
    expect(
      validateAuthoredAgent(agent, {
        catalog: () => undefined,
        unwired: [],
        maxOutputTokens: () => 4096,
      }),
    ).toEqual([expect.objectContaining({ field: 'max_tokens' })]);
    expect(agent.max_tokens).toBe(10_000);
    expect(() =>
      validateAuthoredAgent(agent, undefined, {
        parentGrants: new Set(),
      }),
    ).toThrow(/parent grant/);
  });
});

it('admits reusable generative agents and enforces intrinsic session ceilings', () => {
  const result = buildAuthored({ ...spec, kind: 'agent', tools: [] });
  if (result.kind !== 'agent') throw new Error('Expected agent');
  const facts = {
    catalog: () => ({
      tools: false,
      streaming: false,
      parallelToolCalls: false,
      vision: false,
      promptCache: false,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
        surface: 'generative' as const,
      },
    }),
    unwired: [],
  };
  expect(() => validateAuthoredAgent(result.definition, facts)).not.toThrow();
  expect(() =>
    validateAuthoredAgent(
      {
        ...result.definition,
        fallback_chain: Array.from({ length: 100 }, () => ({
          provider: 'anthropic',
          model: 'fixture-model',
          max_attempts: 1,
        })),
      },
      facts,
    ),
  ).toThrow(/fallback_chain/);
});

it('matches MCP grants to a declared namespace, allowlist and supplied runtime registry', () => {
  const result = buildAuthored({ ...spec, kind: 'agent' });
  if (result.kind !== 'agent') throw new Error('Expected agent');
  const agent = {
    ...result.definition,
    mcp_servers: [{ ref: 'docs', tools_allowlist: ['read.doc'] }],
  };
  for (const tool of ['mcp_', 'mcp_docs_', 'mcp_other_read', 'mcp_docs_delete']) {
    expect(() => validateAuthoredAgent({ ...agent, tools: [tool] })).toThrow(/not registered/);
  }
  const open = AgentSchema.parse({ ...agent, mcp_servers: [{ ref: 'my.docs' }] });
  expect(validateAuthoredAgent({ ...open, tools: ['mcp_my_docs_read_doc'] })).toEqual([]);
  for (const tool of ['mcp_my_docs_', 'mcp_my_docs_' + 'a'.repeat(117)]) {
    expect(() => validateAuthoredAgent({ ...open, tools: [tool] })).toThrow(/not registered/);
  }
  const declared = { ...agent, tools: ['mcp_docs_read_doc'] };
  expect(validateAuthoredAgent(declared)).toEqual([]);
  expect(() => validateAuthoredAgent(declared, undefined, { knownTools: new Set() })).toThrow(
    /not registered/,
  );
  expect(
    validateAuthoredAgent(declared, undefined, { knownTools: new Set(declared.tools) }),
  ).toEqual([]);
});

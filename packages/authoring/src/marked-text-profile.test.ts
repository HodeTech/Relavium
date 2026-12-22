import { describe, expect, it } from 'vitest';
import { AUTHORING_EXAMPLE } from '@relavium/core';

import { detectAndParse } from './document.js';
import {
  assertMarkedTextProfile,
  MarkedTextProfileError,
  type MarkedTextProfileFacts,
} from './marked-text-profile.js';

const facts: MarkedTextProfileFacts = {
  unwired: ['egress', 'os'],
  catalog: () => ({
    streaming: true,
    tools: true,
    parallelToolCalls: true,
    vision: false,
    reasoning: false,
    promptCache: false,
    media: {
      surface: 'chat',
      input: { image: false, audio: false, video: false, document: false },
      outputCombinations: [],
    },
  }),
  verifiedTextChatRoute: (provider, model) =>
    (provider === 'anthropic' && model === 'claude-sonnet-4-6') ||
    (provider === 'openai' && model === 'gpt-5.4'),
};

const PARALLEL = `schema_version: '1.0'
workflow:
  id: book-summary
  inputs:
    - { name: notes, type: string, required: true }
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Summarize supplied book notes.
      tools: []
      fallback_chain:
        - { provider: openai, model: gpt-5.4, max_attempts: 1 }
  nodes:
    - { id: start, type: input }
    - { id: split, type: parallel, parallel_of: [plot, style] }
    - { id: plot, type: agent, agent_ref: reviewer, prompt_template: 'Summarize the plot: {{inputs.notes}}' }
    - { id: style, type: agent, agent_ref: reviewer, prompt_template: 'Summarize the writing style: {{inputs.notes}}', output_modalities: [text] }
    - { id: combined, type: merge, merge_strategy: concat }
    - { id: review, type: human_gate, gate_type: review }
    - { id: out, type: output }
  edges:
    - { from: start, to: split }
    - { from: plot, to: combined }
    - { from: style, to: combined }
    - { from: combined, to: review }
    - { from: review, to: out }
`;

function check(content: string, hostFacts: MarkedTextProfileFacts = facts): void {
  const parsed = detectAndParse(content, 'draft', 'draft.relavium.yaml');
  assertMarkedTextProfile(parsed, hostFacts);
}

describe('marked text/data profile', () => {
  it('qualifies the simple text guide example and a parallel text aggregation with a human review', () => {
    expect(() => check(AUTHORING_EXAMPLE)).not.toThrow();
    const checked: string[] = [];
    check(PARALLEL, {
      ...facts,
      verifiedTextChatRoute: (provider, model) => {
        checked.push(`${provider}/${model}`);
        return facts.verifiedTextChatRoute(provider, model);
      },
    });
    expect(checked).toEqual([
      'anthropic/claude-sonnet-4-6',
      'openai/gpt-5.4',
      'anthropic/claude-sonnet-4-6',
    ]);
  });

  it('refuses standalone agents even with a known route and explicit empty grant', () => {
    const parsed = detectAndParse(
      'id: summary\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Summarize text.\ntools: []\n',
      'draft',
      'draft.agent.yaml',
    );
    expect(() => assertMarkedTextProfile(parsed, facts)).toThrow(MarkedTextProfileError);
  });

  it.each([
    ['missing explicit tools', AUTHORING_EXAMPLE.replace('      tools: []\n', '')],
    ['read grant', AUTHORING_EXAMPLE.replace('tools: []', 'tools: [read_file]')],
    ['command grant', AUTHORING_EXAMPLE.replace('tools: []', 'tools: [run_command]')],
    ['network grant', AUTHORING_EXAMPLE.replace('tools: []', 'tools: [http_request]')],
    ['write grant', AUTHORING_EXAMPLE.replace('tools: []', 'tools: [write_file]')],
    [
      'MCP configuration',
      AUTHORING_EXAMPLE.replace('tools: []', 'tools: []\n      mcp_servers: [{ ref: registered }]'),
    ],
    [
      'session context',
      AUTHORING_EXAMPLE.replace(
        'tools: []',
        'tools: []\n      session_context: { notes: some-data }',
      ),
    ],
    [
      'workflow context',
      AUTHORING_EXAMPLE.replace(
        '  inputs:',
        '  context: [{ key: notes, value: some-data }]\n  inputs:',
      ),
    ],
    [
      'workflow tool policy',
      AUTHORING_EXAMPLE.replace(
        '  inputs:',
        '  tools: { allowedDomains: [example.com] }\n  inputs:',
      ),
    ],

    [
      'node grant',
      AUTHORING_EXAMPLE.replace('agent_ref: writer,', 'agent_ref: writer, tools: [read_file],'),
    ],
    [
      'secret input',
      AUTHORING_EXAMPLE.replace('type: string, required', 'type: secret, required').replace(
        '{{inputs.text}}',
        'Summarize text.',
      ),
    ],
    [
      'file input',
      AUTHORING_EXAMPLE.replace('type: string, required', 'type: file_path, required'),
    ],
    [
      'media output',
      AUTHORING_EXAMPLE.replace(
        'agent_ref: writer,',
        'agent_ref: writer, output_modalities: [image],',
      ),
    ],
    [
      'media volume',
      AUTHORING_EXAMPLE.replace('agent_ref: writer,', 'agent_ref: writer, count: 2,'),
    ],
    [
      'file output',
      AUTHORING_EXAMPLE.replace(
        'id: result, type: output',
        'id: result, type: output, save_to: result.txt',
      ),
    ],
    [
      'external agent',
      AUTHORING_EXAMPLE.replace(
        / {4}- id: writer[\s\S]*? {2}nodes:/,
        '    - { $ref: writer.agent.yaml }\n  nodes:',
      ),
    ],
    [
      'expression',
      AUTHORING_EXAMPLE.replace(
        /\{ id: summarize,[^\n]*\}/,
        "{ id: summarize, type: transform, transform: 'inputs.text' }",
      ),
    ],
    [
      'custom merge',
      PARALLEL.replace('merge_strategy: concat', "merge_strategy: custom, merge_fn: 'inputs'"),
    ],
    [
      'metadata',
      AUTHORING_EXAMPLE.replace('  inputs:', '  metadata: { note: imported }\n  inputs:'),
    ],
    [
      'automatic trigger',
      AUTHORING_EXAMPLE.replace(
        '  inputs:',
        '  trigger: { type: schedule, schedule: daily }\n  inputs:',
      ),
    ],
  ])('excludes %s from the narrower profile', (_name, content) => {
    expect(() => check(content)).toThrow(MarkedTextProfileError);
  });

  it('retains the independent generated-policy floor for regex constraints and template filters', () => {
    expect(() =>
      check(
        AUTHORING_EXAMPLE.replace(
          'required: true',
          "required: true, validation: { pattern: 'x+' }",
        ),
      ),
    ).toThrow(/ordinary data inputs/);
    expect(() =>
      check(AUTHORING_EXAMPLE.replace('{{inputs.text}}', '{{inputs.text | json}}')),
    ).toThrow(/direct data references/);
  });

  it('refuses absent text proof even when the general workflow capability lookup returns chat', () => {
    expect(() =>
      check(AUTHORING_EXAMPLE, { ...facts, verifiedTextChatRoute: () => false }),
    ).toThrow(MarkedTextProfileError);
    expect(() => check(AUTHORING_EXAMPLE, { ...facts, catalog: () => undefined })).toThrow(
      MarkedTextProfileError,
    );
    expect(() => check(AUTHORING_EXAMPLE, { ...facts, customEndpoint: () => true })).toThrow(
      MarkedTextProfileError,
    );
  });

  it('refuses any unverified node override and any fallback, even after a known good fallback', () => {
    expect(() =>
      check(AUTHORING_EXAMPLE.replace('agent_ref: writer,', 'agent_ref: writer, model: unknown,')),
    ).toThrow(/workflow.nodes\[1\].model/);
    expect(() => check(PARALLEL.replace('model: gpt-5.4', 'model: unknown'))).toThrow(
      /fallback_chain\[0\]/,
    );
    expect(() =>
      check(
        PARALLEL.replace(
          'max_attempts: 1 }',
          'max_attempts: 1 }\n        - { provider: openai, model: unknown, max_attempts: 2 }',
        ),
      ),
    ).toThrow(/fallback_chain\[1\]/);
  });

  it('qualifies effective overrides without requiring an unused agent default', () => {
    const overridden = AUTHORING_EXAMPLE.replace(
      'model: claude-sonnet-4-6',
      'model: not-verified',
    ).replace('agent_ref: writer,', 'agent_ref: writer, model: claude-sonnet-4-6,');
    expect(() => check(overridden)).not.toThrow();
    expect(() =>
      check(
        PARALLEL.replace('model: claude-sonnet-4-6', 'model: not-verified').replace(
          'id: plot, type: agent, agent_ref: reviewer,',
          'id: plot, type: agent, agent_ref: reviewer, model: claude-sonnet-4-6,',
        ),
      ),
    ).toThrow(/workflow.agents\[0\].model/);
  });

  it('does not reinterpret the general capability projection as verified chat', () => {
    const catalog: MarkedTextProfileFacts['catalog'] = (model, provider) => {
      const known = facts.catalog(model, provider);
      return known === undefined || model !== 'gpt-5.4'
        ? known
        : { ...known, media: { ...known.media, surface: 'generative' } };
    };
    expect(() => check(PARALLEL, { ...facts, catalog })).toThrow(MarkedTextProfileError);
    expect(() => check(PARALLEL, { ...facts, catalog })).toThrow(/fallback_chain\[0\]/);
  });
});

it('applies direct-reference policy to both system fields before approving the marked profile', () => {
  for (const yaml of [
    AUTHORING_EXAMPLE.replace(
      'Write a concise summary of the supplied text.',
      "'{{inputs.text | read_file}}'",
    ),
    AUTHORING_EXAMPLE.replace(
      'agent_ref: writer',
      "agent_ref: writer, system_prompt_append: '{{inputs.text | read_file}}'",
    ),
  ])
    expect(() => check(yaml)).toThrow(/without filters/);
});

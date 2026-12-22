import { describe, expect, it } from 'vitest';
import { AUTHORING_EXAMPLE } from '@relavium/core';
const AUTHORING_AGENT_EXAMPLE = `id: short-summary
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Write a concise summary of the supplied text.
tools: []
`;
import { validateReviewedDraft } from './reviewed-draft.js';
import type { AuthoringFacts } from './validation.js';

const facts: AuthoringFacts = {
  unwired: [],
  verifiedTextChatRoute: (provider, model) =>
    provider === 'anthropic' && model === 'claude-sonnet-4-6',
  catalog: (model, provider) =>
    model === 'claude-sonnet-4-6' && provider === 'anthropic'
      ? {
          tools: true,
          streaming: true,
          parallelToolCalls: true,
          vision: false,
          promptCache: false,
          reasoning: false,
          media: {
            input: { image: false, audio: false, video: false, document: false },
            outputCombinations: [],
          },
        }
      : undefined,
};

describe('reviewed generated draft validation', () => {
  it('validates the two product guide examples under the selected kind', () => {
    expect(
      validateReviewedDraft('agent', AUTHORING_AGENT_EXAMPLE, facts, new Set()).parsed.kind,
    ).toBe('agent');
    expect(validateReviewedDraft('workflow', AUTHORING_EXAMPLE, facts, new Set()).parsed.kind).toBe(
      'workflow',
    );
    expect(() => validateReviewedDraft('agent', AUTHORING_EXAMPLE, facts, new Set())).toThrow();
  });

  it('refuses absent explicit tools and unadmitted parent grants', () => {
    expect(() =>
      validateReviewedDraft(
        'agent',
        AUTHORING_AGENT_EXAMPLE.replace('tools: []', ''),
        facts,
        new Set(),
      ),
    ).toThrow(/explicit tool/);
    expect(() =>
      validateReviewedDraft(
        'agent',
        AUTHORING_AGENT_EXAMPLE.replace('tools: []', 'tools: [read_file]'),
        facts,
        new Set(),
      ),
    ).toThrow(/parent grant/);
  });

  it('does not accept unknown or custom capability evidence', () => {
    expect(() =>
      validateReviewedDraft(
        'agent',
        AUTHORING_AGENT_EXAMPLE.replace('claude-sonnet-4-6', 'unknown'),
        facts,
        new Set(),
      ),
    ).toThrow(/verified/);
    expect(() =>
      validateReviewedDraft(
        'agent',
        AUTHORING_AGENT_EXAMPLE,
        { ...facts, customEndpoint: () => true },
        new Set(),
      ),
    ).toThrow(/verified/);
  });
});

describe('draft admission boundaries', () => {
  const filter = "'{{inputs.text | read_file}}'";
  const prompt = 'Write a concise summary of the supplied text.';
  it('checks the standalone system prompt even with a read grant', () => {
    expect(() =>
      validateReviewedDraft(
        'agent',
        AUTHORING_AGENT_EXAMPLE.replace(prompt, filter),
        facts,
        new Set(['read_file']),
      ),
    ).toThrow(/system_prompt.*without filters/);
  });

  it.each([
    AUTHORING_EXAMPLE.replace(prompt, filter),
    AUTHORING_EXAMPLE.replace(
      'agent_ref: writer',
      `agent_ref: writer, system_prompt_append: ${filter}`,
    ),
    AUTHORING_EXAMPLE.replace("'{{inputs.text}}'", filter),
  ])('rejects filtered data at every agent template site %#', (yaml) => {
    expect(() => validateReviewedDraft('workflow', yaml, facts, new Set())).toThrow(
      /without filters/,
    );
  });

  it('retains direct input references', () => {
    const yaml = AUTHORING_EXAMPLE.replace(prompt, "'{{inputs.text}}'");
    expect(validateReviewedDraft('workflow', yaml, facts, new Set()).content).toContain(
      '{{inputs.text}}',
    );
  });

  it('checks the original input and canonical output independently', () => {
    const atLimit = AUTHORING_AGENT_EXAMPLE.padEnd(48_000);
    expect(validateReviewedDraft('agent', atLimit, facts, new Set()).content.length).toBeLessThan(
      48_000,
    );
    expect(() => validateReviewedDraft('agent', atLimit + ' ', facts, new Set())).toThrow(
      /smaller draft/,
    );
    const compact = AUTHORING_AGENT_EXAMPLE.replace(prompt, '"' + 'a\\n'.repeat(15000) + '"');
    expect(compact.length).toBeLessThan(48_000);
    expect(() => validateReviewedDraft('agent', compact, facts, new Set())).toThrow(
      /smaller draft/,
    );
  });

  it('refuses a wider node grant and an unverified override', () => {
    const withNode = (setting: string) =>
      AUTHORING_EXAMPLE.replace('agent_ref: writer', 'agent_ref: writer, ' + setting);
    expect(() =>
      validateReviewedDraft('workflow', withNode('tools: [read_file]'), facts, new Set()),
    ).toThrow(/tool/i);
    expect(() =>
      validateReviewedDraft('workflow', withNode('model: unknown'), facts, new Set()),
    ).toThrow(/verified/);
  });
});

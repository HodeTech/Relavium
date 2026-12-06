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

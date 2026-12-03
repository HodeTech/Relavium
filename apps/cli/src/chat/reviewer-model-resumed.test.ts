import { describe, expect, it } from 'vitest';

import { DEFAULT_CHAT_AGENT_ID } from './default-agent.js';
import { modelOriginOf } from './reviewer-model.js';

/**
 * A resumed chat keeps the model it was saved with, and nothing saved says who chose it
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 9): a repository default
 * that has since gone would look like the operator’s own pick. A resumed model is the operator’s only when their global config names it now.
 */
const builtIn = { id: DEFAULT_CHAT_AGENT_ID, model: 'chosen' };

describe('where a resumed chat’s model came from', () => {
  it('is the operator’s when their own global default names the model the chat runs', () => {
    expect(
      modelOriginOf(builtIn, { defaultModel: 'chosen', defaultModelSource: 'global' }, true),
    ).toBe('operator');
  });

  it('is the repository’s when no layer is known to have chosen it (the repository default may have gone since)', () => {
    expect(modelOriginOf(builtIn, {}, true)).toBe('repository');
    expect(modelOriginOf(builtIn, { defaultModelSource: 'none' }, true)).toBe('repository');
    expect(
      modelOriginOf(builtIn, { defaultModel: 'chosen', defaultModelSource: 'none' }, true),
    ).toBe('repository');
  });

  it('is the repository’s when the global default is another model than the one the chat runs', () => {
    expect(
      modelOriginOf(builtIn, { defaultModel: 'other', defaultModelSource: 'global' }, true),
    ).toBe('repository');
  });

  it('is the repository’s for a project or workspace default, as for a fresh chat', () => {
    for (const source of ['project', 'workspace'] as const)
      expect(
        modelOriginOf(builtIn, { defaultModel: 'chosen', defaultModelSource: source }, true),
      ).toBe('repository');
  });

  it('is the repository’s for an authored agent, resumed or not', () => {
    expect(
      modelOriginOf(
        { id: 'my-agent', model: 'chosen' },
        { defaultModel: 'chosen', defaultModelSource: 'global' },
        true,
      ),
    ).toBe('repository');
  });

  it('leaves a fresh chat as it was: no layer, no repository, the operator’s', () => {
    expect(modelOriginOf(builtIn, {}, false)).toBe('operator');
    expect(modelOriginOf(builtIn, {})).toBe('operator');
  });
});

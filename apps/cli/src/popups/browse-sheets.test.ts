import { describe, expect, it } from 'vitest';

import { homeAgentsSpec } from './home-agents-popup.js';
import { homeWorkflowsSpec } from './home-workflows-popup.js';
import { workflowsSpec } from './workflows-popup.js';

describe('the read-only browse popups present as bottom sheets', () => {
  it('agents, workflows and the chat workflows catalogue ask for the bottom presentation', () => {
    expect(homeAgentsSpec('home').presentation).toBe('bottom');
    expect(homeWorkflowsSpec('home').presentation).toBe('bottom');
    expect(workflowsSpec('chat').presentation).toBe('bottom');
  });
});

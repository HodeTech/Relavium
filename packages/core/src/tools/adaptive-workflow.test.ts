import { describe, expect, it, vi } from 'vitest';
import {
  activeWorkflowTools,
  modelInquiryParameters,
  workflowVariant,
} from './adaptive-workflow.js';
import { BUILTIN_TOOLS } from './builtins.js';

describe('adaptive model offers', () => {
  it('offers only project roles during a workflow', () => {
    expect(modelInquiryParameters(false).properties.purpose.enum).toEqual([
      'worker',
      'workflow',
      'authoring',
      'synthesis',
    ]);
    expect(modelInquiryParameters(true).properties.purpose.enum).toEqual(['workflow', 'synthesis']);
    expect(modelInquiryParameters(true)).toMatchObject({
      required: ['purpose', 'tools'],
      additionalProperties: false,
    });
  });
  it('narrows an active workflow offer without touching other tools or the opening schema', () => {
    const original = { name: 'run_workflow', parameters: {} };
    const other = { name: 'read_file', parameters: {} };
    const active = activeWorkflowTools([original, other]);
    expect(active[1]).toBe(other);
    expect(original.parameters).toEqual({});
    expect(active[0]?.parameters).toMatchObject({
      properties: {
        adaptive: {
          properties: {
            action: {
              enum: [
                'lookup',
                'observe',
                'revise',
                'repair',
                'answer',
                'skip',
                'pause',
                'resume',
                'stop',
                'join',
              ],
            },
          },
        },
      },
    });
  });
  it('publishes only authorized linked actions', () => {
    const tool = BUILTIN_TOOLS.find((t) => t.id === 'run_workflow');
    if (!tool) throw new Error('Missing workflow tool');
    const linked = workflowVariant(tool, {
      linked: true,
      previewOnly: false,
      run: vi.fn(),
      attempts: { reserve: () => true, current: () => true },
    });
    expect(linked.llmVisibleParams).toMatchObject({
      properties: {
        adaptive: {
          properties: {
            action: { enum: ['follow', 'observe', 'answer', 'skip', 'pause', 'resume', 'stop'] },
          },
        },
      },
    });
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  activeWorkflowTools,
  modelInquiryParameters,
  workflowVariant,
} from './adaptive-workflow.js';
import { unwiredEffectJournal } from '@relavium/shared';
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
  it('offers only model inquiries during adaptive discovery and keeps ordinary contexts independent', () => {
    const tool = BUILTIN_TOOLS.find((t) => t.id === 'delegation_status');
    if (!tool) throw new Error('Missing discovery tool');
    expect(
      workflowVariant(tool, {
        started: false,
        previewOnly: false,
        run: vi.fn(),
        attempts: { reserve: () => true, current: () => true },
      }).llmVisibleParams,
    ).toMatchObject({ properties: { view: { enum: ['models'] } }, required: ['view', 'inquiry'] });
    expect(tool.llmVisibleParams).toMatchObject({
      properties: { view: { enum: ['contexts', 'models'] } },
    });
    expect(tool.llmVisibleParams).not.toHaveProperty('required');
  });
  it.each([true, false])(
    'refuses out-of-stage adaptive operations before host entry (started=%s)',
    async (started) => {
      const tool = BUILTIN_TOOLS.find((t) => t.id === 'run_workflow');
      if (!tool) throw new Error('Missing workflow tool');
      const run = vi.fn();
      const adaptive = {
        started,
        previewOnly: false,
        run,
        attempts: { reserve: () => true, current: () => true },
      };
      const candidate = workflowVariant(tool, adaptive);
      const operation = started
        ? { action: 'follow', operation: 'begin' }
        : { action: 'lookup', operation: 'list', page: 1 };
      const result = await candidate.dispatch(
        { adaptive: operation },
        {},
        {
          adaptive,
          nodeId: 'chat',
          grantedToolIds: new Set(['run_workflow']),
          config: {},
          toolPolicy: {},
          fsScope: 'sandboxed',
          gateApproved: false,
          effects: unwiredEffectJournal(),
          effectSlot: 0,
        },
      );
      expect(result).toMatchObject({ status: 'refused' });
      expect(run).not.toHaveBeenCalled();
    },
  );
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

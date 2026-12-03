/**
 * A run with no person that refuses an action it names (ADR-0174 §3.5): the host says `unattendedStop` on an `unavailable`
 * refusal, the registry hands it to the error, and the model's text carries the host's fixed reason. Any other refusal keeps the
 * one fixed text, so nothing a target's state could change reaches the model.
 */
import { describe, expect, it } from 'vitest';

import { denialResultText } from '../engine/denial-text.js';
import { createInMemoryEffectJournal } from '../engine/execution-host.js';
import { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './builtins.js';
import { ToolDeniedByUserError } from './errors.js';
import { createToolRegistry } from './registry.js';
import type { ToolApprovalDecision, ToolCallPart, ToolDispatchContext, ToolHost } from './types.js';

const CALL: ToolCallPart = {
  type: 'tool_call',
  id: 'c1',
  name: 'run_command',
  args: { command: 'ls', args: ['-la'] },
};

async function refusal(decision: ToolApprovalDecision): Promise<ToolDeniedByUserError> {
  const host = {
    process: { spawn: () => Promise.reject(new Error('must not run')) },
  } as unknown as ToolHost;
  const context = {
    nodeId: 'n1',
    grantedToolIds: new Set(BUILTIN_TOOL_IDS),
    config: {},
    toolPolicy: { allowedCommands: ['ls -la'] },
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: createInMemoryEffectJournal({ kind: 'run', runId: 'r', nodeId: 'n1', attempt: 1 }),
    effectSlot: 0,
    approval: { confirm: () => Promise.resolve(decision) },
  } as ToolDispatchContext;
  const error: unknown = await createToolRegistry({ tools: BUILTIN_TOOLS, host })
    .dispatch(CALL, context)
    .catch((cause: unknown) => cause);
  if (!(error instanceof ToolDeniedByUserError)) throw new Error('expected a refusal');
  return error;
}

describe('the host names the stop it refused for a run with no person', () => {
  it('an unavailable refusal flagged as a stop keeps the flag and its words on the error', async () => {
    const error = await refusal({
      outcome: 'reject',
      denialClass: 'unavailable',
      reason: 'it changes things outside this project',
      unattendedStop: true,
    });
    expect(error.unattendedStop).toBe(true);
    expect(error.explanation).toBe('it changes things outside this project');
  });

  it('control: the same refusal without the flag is not a stop', async () => {
    const error = await refusal({
      outcome: 'reject',
      denialClass: 'unavailable',
      reason: 'interactive approval is unavailable on this non-interactive driver',
    });
    expect(error.unattendedStop).toBe(false);
  });

  it.each(['user', 'mode'] as const)('the flag is ignored on a %s refusal', async (denialClass) => {
    const error = await refusal({
      outcome: 'reject',
      denialClass,
      reason: 'words',
      unattendedStop: true,
    });
    expect(error.unattendedStop).toBe(false);
  });
});

describe('what the model reads of an unavailable refusal', () => {
  const reason = 'it throws away uncommitted work';

  it('carries the stop’s words only for a stop of a run with no person', () => {
    expect(denialResultText('unavailable', reason, undefined, true)).toBe(
      'No one is available to approve this action in this session (it throws away uncommitted work), so it was not run. ' +
        'Nothing was changed. Continue without it, or describe what you would have done.',
    );
  });

  it('is the one fixed text otherwise, whatever explanation the host passed', () => {
    const fixed =
      'No one is available to approve this action in this session, so it was not run. ' +
      'Nothing was changed. Continue without it, or describe what you would have done.';
    expect(denialResultText('unavailable', reason)).toBe(fixed);
    expect(denialResultText('unavailable', reason, undefined, false)).toBe(fixed);
    expect(denialResultText('unavailable', undefined, undefined, true)).toBe(fixed);
  });

  it('flattens and bounds the words as every explanation is', () => {
    const text = denialResultText(
      'unavailable',
      `line one\nline two${'x'.repeat(400)}`,
      undefined,
      true,
    );
    expect(text).not.toContain('\n(');
    expect(text).toContain('(line one line two');
    expect(text).toContain('…)');
  });
});

import { describe, expect, it } from 'vitest';
import { confinementCheck } from '../../../chat/doctor.js';
import { resolveConfig } from '../../../config/resolve.js';
import { previewIsolation } from './isolation.js';
import { describeCall } from '../../../render/tui/chat-projection.js';

describe('command isolation', () => {
  it('projects only the operator setting', () => {
    expect(
      resolveConfig({ global: { preferences: { command_isolation: 'isolated' } } }).chat
        .commandIsolation,
    ).toBe('isolated');
    expect(resolveConfig({}).chat.commandIsolation).toBeUndefined();
  });
  it('separates an unused profile from an unsatisfied requirement', () => {
    const state = {
      kind: 'unavailable',
      reason: 'node-launch-unverified',
      commandIsolation: 'standard',
    } as const;
    expect(confinementCheck(state).status).toBe('ok');
    expect(confinementCheck({ ...state, currentProjectRequired: true }).status).toBe('warn');
    expect(confinementCheck({ ...state, commandIsolation: 'isolated' }).status).toBe('warn');
  });
  it('never promotes unsupported commands and separates grammar from readiness', () => {
    expect(previewIsolation('pnpm test', 'standard', undefined).join(' ')).toContain('normal');
    expect(previewIsolation('pnpm test', 'protected', undefined).join(' ')).toContain(
      'Local approval',
    );
    expect(previewIsolation('pnpm test', 'isolated', undefined).join(' ')).toContain(
      'cannot start',
    );
    expect(
      previewIsolation(
        'node --test --experimental-test-isolation=none',
        'protected',
        undefined,
      ).join(' '),
    ).toContain('or stops');
    expect(previewIsolation('node "oops', 'standard', undefined).join(' ')).toContain('quotes');
  });
  it('only reports host facts and keeps a nonzero exit visible', () => {
    const call = { id: 'a', toolId: 'run_command', resolved: true, success: true };
    expect(describeCall(call).text).not.toContain('isolated');
    expect(
      describeCall({ ...call, commandExecution: { route: 'isolated', exitCode: 3 } }).text,
    ).toMatch(/exit 3.*isolated.*network off/);
    expect(
      describeCall({ ...call, commandExecution: { route: 'blocked' }, outcome: 'denied' }).text,
    ).toContain('not started');
  });
});

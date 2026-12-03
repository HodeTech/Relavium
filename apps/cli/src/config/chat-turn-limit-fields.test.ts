/**
 * A chat the host opens after the operator changed a setting reads the new value, not the one the process started with: the fields that
 * `chatTurnLimitFields` carries are applied over the startup snapshot at each of the four places that build a chat (ADR-0174 §3.6).
 */
import { describe, expect, it } from 'vitest';

import { chatTurnLimitFields, resolveConfig } from './resolve.js';

const chatWith = (seconds: number | undefined) =>
  resolveConfig({
    global: { preferences: seconds === undefined ? {} : { command_timeout_seconds: seconds } },
  }).chat;
const chatCorrecting = (corrections: number) =>
  resolveConfig({ global: { preferences: { max_tool_corrections: corrections } } }).chat;

describe('the fields a new chat reads again', () => {
  it('carry the command time limit over the one the process started with', () => {
    const startup = chatWith(45);
    const now = chatWith(90);
    expect({ ...startup, ...chatTurnLimitFields(now) }.commandTimeoutSeconds).toBe(90);
  });

  it('carry its removal too: a limit reset since startup is the default again', () => {
    const startup = chatWith(45);
    const reset = chatWith(undefined);
    expect({ ...startup, ...chatTurnLimitFields(reset) }.commandTimeoutSeconds).toBeUndefined();
  });

  it('carry the correction budget over the one the process started with', () => {
    const startup = chatCorrecting(5);
    const now = chatCorrecting(7);
    expect({ ...startup, ...chatTurnLimitFields(now) }.maxToolCorrections).toBe(7);
  });
});

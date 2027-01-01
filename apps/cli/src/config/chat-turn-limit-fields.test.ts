/**
 * A chat the host opens after the operator changed a setting reads the new value, not the one the process started with: the fields that
 * `chatDriverPreferenceFields` carries are applied over the startup snapshot where a host builds a chat (ADR-0174 §3.6).
 */
import { describe, expect, it } from 'vitest';

import { chatDriverPreferenceFields, resolveConfig } from './resolve.js';

const chatWith = (seconds: number | undefined) =>
  resolveConfig({
    global: { preferences: seconds === undefined ? {} : { command_timeout_seconds: seconds } },
  }).chat;
const chatCorrecting = (corrections: number) =>
  resolveConfig({ global: { preferences: { max_tool_corrections: corrections } } }).chat;

describe('the fields a new chat reads again', () => {
  it('refreshes the route for the same model and clears it after removal', () => {
    const first = {
      provider: 'meta',
      model: 'muse-ember-1.1',
      route: 'first',
      routeKey: 'a'.repeat(64),
    };
    const second = { ...first, route: 'second', routeKey: 'b'.repeat(64) };
    const startup = { ...chatWith(undefined), defaultDeployment: first };
    expect(
      { ...startup, ...chatDriverPreferenceFields({ ...startup, defaultDeployment: second }) }
        .defaultDeployment,
    ).toEqual(second);
    expect(
      { ...startup, ...chatDriverPreferenceFields(chatWith(undefined)) }.defaultDeployment,
    ).toBeUndefined();
  });

  it('carries the latest budgets, delegation controls and their removal', () => {
    const startup = resolveConfig({}).chat;
    const current = resolveConfig({
      global: {
        preferences: {
          chat_max_total_tokens: 5_000,
          stop_on_unknown_usage: true,
          chat_max_cost_microcents: 250,
          delegation_max_active: 5,
          delegation_max_depth: 2,
          delegation_child_max_total_tokens: 50,
          delegation_child_max_cost_microcents: 5,
        },
      },
    }).chat;
    expect({ ...startup, ...chatDriverPreferenceFields(current) }).toEqual(current);
    // A cold default omits this optional preference. A refresh must
    // explicitly switch it off over the previous operator snapshot.
    expect({ ...current, ...chatDriverPreferenceFields(startup) }).toEqual({
      ...startup,
      stopOnUnknownUsage: false,
    });
  });

  it('carry the command time limit over the one the process started with', () => {
    const startup = chatWith(45);
    const now = chatWith(90);
    expect({ ...startup, ...chatDriverPreferenceFields(now) }.commandTimeoutSeconds).toBe(90);
  });

  it('carry its removal too: a limit reset since startup is the default again', () => {
    const startup = chatWith(45);
    const reset = chatWith(undefined);
    expect(
      { ...startup, ...chatDriverPreferenceFields(reset) }.commandTimeoutSeconds,
    ).toBeUndefined();
  });

  it('carry the correction budget over the one the process started with', () => {
    const startup = chatCorrecting(5);
    const now = chatCorrecting(7);
    expect({ ...startup, ...chatDriverPreferenceFields(now) }.maxToolCorrections).toBe(7);
  });

  it('uses the current global switch on a new chat and drops a reset override', () => {
    const auto = resolveConfig({}).chat;
    const off = resolveConfig({ global: { preferences: { confinement: 'off' } } }).chat;
    expect({ ...auto, ...chatDriverPreferenceFields(off) }.confinement).toBe('off');
    expect({ ...off, ...chatDriverPreferenceFields(auto) }.confinement).toBeUndefined();
  });

  it('carry a confinement opt-in and its removal over the startup snapshot', () => {
    const resolve = (enabled?: boolean) =>
      resolveConfig({
        global: { preferences: enabled === undefined ? {} : { node_test_confinement: enabled } },
      }).chat;
    const enabled = { ...resolve(false), ...chatDriverPreferenceFields(resolve(true)) };
    expect(enabled.nodeTestConfinement).toBe(true);
    expect(
      {
        ...enabled,
        ...chatDriverPreferenceFields(resolve()),
      }.nodeTestConfinement,
    ).toBeUndefined();
  });
});

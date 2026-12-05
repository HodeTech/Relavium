/**
 * The command time limit as an operator setting (ADR-0174 §3.6): a count row in "Turn limits" whose bounds are the schema's, so the Settings
 * editor can never save a value the loader would reject.
 */
import { COMMAND_TIMEOUT_SECONDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { OPERATOR_SETTINGS, settingId, settingValueFits } from './operator-settings.js';

const row = OPERATOR_SETTINGS.find(
  (candidate) => settingId(candidate) === 'preferences.command_timeout_seconds',
);

describe('the command time limit setting', () => {
  it('is a count row in the turn limits, with the default and the bounds of the schema', () => {
    expect(row).toMatchObject({
      section: 'limits',
      kind: 'count',
      default: COMMAND_TIMEOUT_SECONDS.default,
      bounds: { min: COMMAND_TIMEOUT_SECONDS.min, max: COMMAND_TIMEOUT_SECONDS.max },
      timing: 'chat',
    });
  });

  it.each([10, 120, 600])('saves %s', (value) => {
    expect(row !== undefined && settingValueFits(row, value)).toBe(true);
  });

  it.each([0, 9, 601, 1.5, 10.5, 120.5, '120', true])('refuses %s', (value) => {
    expect(row !== undefined && settingValueFits(row, value)).toBe(false);
  });
});

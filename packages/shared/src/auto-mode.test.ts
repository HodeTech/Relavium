import { describe, expect, it } from 'vitest';

import { AUTO_RISKS_VERSION, isAutoRisksAccepted } from './auto-mode.js';
import { GlobalConfigSchema, ProjectConfigSchema } from './config.js';

describe('the auto acceptance record (ADR-0174 §3)', () => {
  it('counts the current version and any higher one as accepted', () => {
    expect(isAutoRisksAccepted(AUTO_RISKS_VERSION)).toBe(true);
    expect(isAutoRisksAccepted(AUTO_RISKS_VERSION + 1)).toBe(true);
  });

  it.each([undefined, null, 0, -1, AUTO_RISKS_VERSION - 1, 1.5, Number.NaN, '1', true, {}, []])(
    'does not count %s as accepted',
    (value) => {
      expect(isAutoRisksAccepted(value)).toBe(false);
    },
  );

  it('is an operator-only preference: the global schema takes it, a repository layer refuses it', () => {
    expect(
      GlobalConfigSchema.parse({ preferences: { auto_risks_accepted: 1 } }).preferences,
    ).toEqual({ auto_risks_accepted: 1 });
    expect(ProjectConfigSchema.safeParse({ preferences: { auto_risks_accepted: 1 } }).success).toBe(
      false,
    );
    expect(ProjectConfigSchema.safeParse({ chat: { auto_risks_accepted: 1 } }).success).toBe(false);
  });

  it.each([0, -1, 1.5, '1', true, null])('refuses the stored value %s', (value) => {
    expect(
      GlobalConfigSchema.safeParse({ preferences: { auto_risks_accepted: value } }).success,
    ).toBe(false);
  });
});

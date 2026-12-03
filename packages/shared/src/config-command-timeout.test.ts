/**
 * `[preferences].command_timeout_seconds` (ADR-0174 §3.6): an integer from 10 to 600, a rejection outside it rather than a clamp, and an
 * operator-only key: no repository layer has a place for it.
 */
import { describe, expect, it } from 'vitest';

import { COMMAND_TIMEOUT_SECONDS } from './chat-limits.js';
import { GlobalConfigSchema, ProjectConfigSchema } from './config.js';

const global = (value: unknown) =>
  GlobalConfigSchema.safeParse({ preferences: { command_timeout_seconds: value } });

describe('[preferences].command_timeout_seconds', () => {
  it('has the bounds the host reads: 10 to 600, default 120', () => {
    expect(COMMAND_TIMEOUT_SECONDS).toEqual({ min: 10, max: 600, default: 120 });
  });

  it.each([10, 120, 600])('accepts %s', (value) => {
    expect(global(value).success).toBe(true);
  });

  it.each([9, 601, 0, -1, 1.5, 10.5, 120.5, '120', null])(
    'rejects %s instead of clamping it',
    (value) => {
      expect(global(value).success).toBe(false);
    },
  );

  it('is optional, so an absent key stays absent', () => {
    const parsed = GlobalConfigSchema.safeParse({ preferences: {} });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.preferences?.command_timeout_seconds).toBeUndefined();
  });

  it('is not a key a repository can set, in its [chat] block or in a [preferences] block of its own', () => {
    expect(ProjectConfigSchema.safeParse({ chat: { command_timeout_seconds: 600 } }).success).toBe(
      false,
    );
    expect(
      ProjectConfigSchema.safeParse({ preferences: { command_timeout_seconds: 600 } }).success,
    ).toBe(false);
  });
});

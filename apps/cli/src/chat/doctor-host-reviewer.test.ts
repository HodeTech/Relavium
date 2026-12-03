import { describe, expect, it } from 'vitest';

import type { ProviderResolver } from '../engine/providers.js';
import { assembleDoctorProbes } from './doctor-host.js';
import type { ReviewerFacts } from './reviewer-surfaces.js';

/**
 * The `/doctor` probe of the reviewer ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 12): present only where a chat supplied its reviewer facts, read when `/doctor` runs and not when the probes are built, and silent while
 * the reviewer is off.
 */
const resolver: ProviderResolver = {
  resolveProvider: () => undefined,
  keyFor: () => {
    throw new Error('no key');
  },
};
const base = { noticeSurface: 'tui', cwd: '/work', resolver } as const;
const facts = (over: Partial<ReviewerFacts> = {}): ReviewerFacts => ({
  mode: 'on',
  modelLabel: 'small-model',
  availability: { ok: true },
  paused: false,
  cap: 50,
  capReached: false,
  large: false,
  checked: true,
  tally: {
    calls: 0,
    approvals: 0,
    abstentions: 0,
    failures: 0,
    shadowApprovals: 0,
    shadowAbstentions: 0,
    inputTokens: 0,
    outputTokens: 0,
  },
  ...over,
});

describe('the reviewer probe of the doctor', () => {
  it('is absent on a surface with no chat, and present where a chat supplied its facts', () => {
    expect(assembleDoctorProbes(base).reviewer).toBeUndefined();
    expect(assembleDoctorProbes({ ...base, reviewer: () => facts() }).reviewer).toBeDefined();
  });

  it('gives the reviewer rows from the facts, and the deep flag changes only how reachability is worded', () => {
    const probes = assembleDoctorProbes({ ...base, reviewer: () => facts() });
    const fast = probes.reviewer?.(false);
    const deep = probes.reviewer?.(true);
    expect(fast?.map((check) => check.id)).toEqual(['reviewer', 'reviewer-model']);
    expect(fast?.[0]?.detail).toContain('nothing was sent');
    expect(deep?.[0]?.detail).toContain('provider is checked with the provider keys');
  });

  it('reads the facts when /doctor runs, not when the probes were built', () => {
    let current = facts({ paused: false });
    const probes = assembleDoctorProbes({ ...base, reviewer: () => current });
    expect(probes.reviewer?.(false)[0]?.status).toBe('ok');
    current = facts({ paused: true });
    expect(probes.reviewer?.(false)[0]?.status).toBe('warn');
  });

  it('has no row while the reviewer is off', () => {
    const probes = assembleDoctorProbes({ ...base, reviewer: () => undefined });
    expect(probes.reviewer?.(false)).toEqual([]);
  });
});

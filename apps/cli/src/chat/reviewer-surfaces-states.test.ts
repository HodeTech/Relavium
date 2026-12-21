import { REVIEWER_UNAVAILABLE_REASONS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { REVIEWER_NOTICES } from './reviewer-port.js';
import {
  showReviewerRisk,
  reviewerDoctorChecks,
  reviewerPermissionsBody,
  type ReviewerFacts,
} from './reviewer-surfaces.js';

/**
 * What the surfaces say about every state the reviewer can be in ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 12): ready, not running, paused and used up are four different sentences, a model nothing was recorded for is a warning and not an `ok`, and
 * a second model that cannot act is never advertised as a risk of `auto`.
 */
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
    calls: 4,
    approvals: 1,
    abstentions: 2,
    failures: 1,
    shadowApprovals: 0,
    shadowAbstentions: 0,
    inputTokens: 1200,
    outputTokens: 40,
  },
  ...over,
});

describe('the four states a chat’s reviewer can be in, on /permissions', () => {
  const body = (over: Partial<ReviewerFacts>) => reviewerPermissionsBody(facts(over))[0] ?? '';

  it('ready says where it is asked, and is not "Running"', () => {
    expect(body({})).toContain('Ready in Auto: it may review eligible remote changes');
    expect(body({})).not.toContain('Running');
  });

  it('used up says it is not asked again, and the count', () => {
    const line = body({ capReached: true, tally: { ...facts().tally, calls: 50 } });
    expect(line).toContain('Not asked again in this chat: its calls are used up.');
    expect(line).toContain('50 of 50 calls used.');
  });

  it('paused and not running keep their own sentences, and win over used up', () => {
    expect(body({ paused: true, capReached: true })).toContain('Paused for this chat');
    expect(body({ availability: { ok: false, reason: 'no_key' }, capReached: true })).toContain(
      'Not running in this chat',
    );
  });

  it('says where to turn it off: the settings sheet, and the operator’s own config', () => {
    const text = reviewerPermissionsBody(facts()).join('\n');
    expect(text).toContain('/settings');
    expect(text).toContain('[reviewer]');
    expect(text).toContain('new chats');
  });
});

describe('whether Auto can use a reviewer on the next turn', () => {
  it.each([
    ['on and able', {}, true],
    ['in shadow: it approves nothing', { mode: 'shadow' as const }, false],
    ['paused', { paused: true }, false],
    ['used up', { capReached: true }, false],
    ['its model cannot serve', { availability: { ok: false, reason: 'no_key' } as const }, false],
  ])('%s', (_name, over, expected) => {
    expect(showReviewerRisk(facts(over))).toBe(expected);
  });

  it('is false while it is off', () => {
    expect(showReviewerRisk(undefined)).toBe(false);
  });

  it('discloses pending account approval only for an enabled reviewer with calls left', () => {
    const availability = { ok: false, reason: 'connection_pending' } as const;
    expect(showReviewerRisk(facts({ availability }))).toBe(true);
    expect(showReviewerRisk(facts({ availability, mode: 'shadow' }))).toBe(false);
    expect(showReviewerRisk(facts({ availability, paused: true }))).toBe(false);
    expect(showReviewerRisk(facts({ availability, capReached: true }))).toBe(false);
  });

  it('is false for every reason a model cannot serve', () => {
    for (const reason of REVIEWER_UNAVAILABLE_REASONS)
      expect(showReviewerRisk(facts({ availability: { ok: false, reason } }))).toBe(false);
  });
});

describe('/doctor for the states it did not tell apart', () => {
  const checks = (over: Partial<ReviewerFacts>, deep = false) =>
    reviewerDoctorChecks(facts(over), deep);

  it('warns for a model nothing is recorded for, and is ok for one that passed', () => {
    expect(checks({ checked: false })[1]).toMatchObject({
      id: 'reviewer-model',
      status: 'warn',
    });
    expect(checks({ checked: false })[1]?.detail).toContain('No evaluation');
    expect(checks({ checked: false })[1]?.detail).toContain('does not test connectivity');
    expect(checks({ checked: true })[1]).toMatchObject({ id: 'reviewer-model', status: 'ok' });
  });

  it('warns when its calls are used up, and says so', () => {
    expect(checks({ capReached: true })[0]).toMatchObject({ id: 'reviewer', status: 'warn' });
    expect(checks({ capReached: true })[0]?.detail).toContain('calls are used up');
  });

  it('carries the risk word while it is on, and not in shadow', () => {
    expect(checks({})[0]?.detail).toContain('it can be wrong');
    expect(checks({ mode: 'shadow' })[0]?.detail).not.toContain('it can be wrong');
  });
});

describe('the notices say what leaves the machine, and what shadow means', () => {
  it('the start notices name the provider route and what is sent', () => {
    for (const text of [REVIEWER_NOTICES.startOn, REVIEWER_NOTICES.startShadow]) {
      expect(text).toContain('your last messages');
      expect(text).toContain("your session's provider");
    }
  });

  it('a first approval is said while it runs, not after', () => {
    expect(REVIEWER_NOTICES.firstApproval).toContain('is running without asking');
  });

  it('a failure in shadow does not claim that anyone was asked', () => {
    expect(REVIEWER_NOTICES.firstFailureShadow).not.toContain('you were asked');
    expect(REVIEWER_NOTICES.firstFailure).toContain('you were asked');
  });
});

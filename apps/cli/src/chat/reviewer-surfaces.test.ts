import { REVIEWER_UNAVAILABLE_REASONS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { modeContent } from '../popups/mode-popup.js';
import { permissionsContent } from '../popups/permissions-popup.js';
import type { PermissionsSnapshot } from '../permissions/chat-permissions.js';
import { toolCallText } from '../render/tui/chat-projection.js';
import { approvalReasonWords, APPROVAL_WHY, STOP_WHY } from './approval-why.js';
import { runDoctorChecks } from './doctor.js';
import { costNotice } from './repl-info.js';
import { REVIEWER_UNAVAILABLE_TEXT } from './reviewer-model.js';
import {
  REVIEWER_EFFECT_CLAUSE,
  REVIEWER_RISK_ROW,
  reviewerCostLine,
  reviewerDoctorChecks,
  reviewerPermissionsBody,
  reviewerPermissionsHeading,
  type ReviewerFacts,
} from './reviewer-surfaces.js';

/**
 * Where the reviewer is shown ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 10 and 12): fixed words and counts on `/permissions`, `/doctor`, `/mode`, `/cost`, the card's reason and the call's row.
 */
const TALLY = {
  calls: 4,
  approvals: 1,
  abstentions: 2,
  failures: 1,
  shadowApprovals: 0,
  shadowAbstentions: 0,
  inputTokens: 1200,
  outputTokens: 40,
};

const facts = (over: Partial<ReviewerFacts> = {}): ReviewerFacts => ({
  mode: 'on',
  modelLabel: 'small-model',
  availability: { ok: true },
  paused: false,
  cap: 50,
  capReached: false,
  large: false,
  checked: false,
  tally: TALLY,
  ...over,
});

describe('/permissions', () => {
  it('heads the section with the mode and the model, and says it can be wrong and how to turn it off while on', () => {
    expect(reviewerPermissionsHeading(facts())).toBe('Reviewer: on · small-model');
    const body = reviewerPermissionsBody(facts()).join('\n');
    expect(body).toContain('Ready in Auto: it may review eligible remote changes');
    expect(body).toContain('4 of 50 calls used.');
    expect(body).toContain('It can be wrong.');
    expect(body).toContain('/settings → Auto & safeguards → Reviewer');
    expect(body).toContain('mode = "off" under [reviewer]');
  });

  it('says in shadow that nothing runs because of it, and does not say it can be wrong', () => {
    const body = reviewerPermissionsBody(facts({ mode: 'shadow' })).join('\n');
    expect(body).toContain('nothing runs because of it');
    expect(body).not.toContain('It can be wrong.');
  });

  it('says why it is not running, and that it is paused', () => {
    expect(
      reviewerPermissionsBody(facts({ availability: { ok: false, reason: 'no_key' } })).join('\n'),
    ).toContain(`Not running in this chat: ${REVIEWER_UNAVAILABLE_TEXT.no_key}.`);
    expect(reviewerPermissionsBody(facts({ paused: true })).join('\n')).toContain(
      'Paused for this chat after three failures in a row.',
    );
  });

  const snapshot = (reviewer?: ReviewerFacts): PermissionsSnapshot => ({
    session: [{ argv: ['pnpm', 'test'], text: 'pnpm test' }],
    ...(reviewer === undefined ? {} : { reviewer }),
  });
  const labels = (content: ReturnType<typeof permissionsContent>): string[] =>
    content.kind === 'list'
      ? content.rows.map((row) => row.label)
      : content.kind === 'report'
        ? [...content.lines]
        : [];

  it('shows the reviewer status even when it is off', () => {
    expect(labels(permissionsContent(snapshot(facts()), 'auto'))).toContain(
      'Reviewer: on · small-model',
    );
    expect(labels(permissionsContent(snapshot(undefined), 'auto'))).toContain('Reviewer: off');
  });

  it('shows it in the empty state too, where it is the only thing to say', () => {
    const empty: PermissionsSnapshot = { session: [], reviewer: facts() };
    expect(labels(permissionsContent(empty, 'auto')).join('\n')).toContain('Reviewer: on');
  });

  it('draws a model id through the popup scrub: a hostile id does not reach the frame', () => {
    const hostile = facts({ modelLabel: 'm\u001b[31m\u202e[Enter]' });
    const rows = labels(permissionsContent(snapshot(hostile), 'auto')).join('\n');
    expect(rows).not.toContain('\u001b');
    expect(rows).not.toContain('\u202e');
    expect(rows).not.toContain('[Enter]');
  });
});

describe('/doctor', () => {
  const checks = (f: ReviewerFacts | undefined, deep = false) => reviewerDoctorChecks(f, deep);

  it('has no row while the reviewer is off', () => {
    expect(checks(undefined)).toEqual([]);
  });

  it('reads its state locally: nothing is sent, and --deep points at the provider check', () => {
    const [state] = checks(facts());
    expect(state).toMatchObject({ id: 'reviewer', status: 'ok' });
    expect(state?.detail).toContain('nothing was sent');
    expect(checks(facts(), true)[0]?.detail).toContain(
      'provider is checked with the provider keys',
    );
  });

  it('does not promise a deep probe of a portable deployment', () => {
    for (const deep of [true, false])
      expect(checks(facts({ localCheckOnly: true }), deep)[0]?.detail).toContain(
        'local connection check only',
      );
  });
  it('warns when it is not running or paused', () => {
    expect(checks(facts({ availability: { ok: false, reason: 'unpriced' } }))[0]).toMatchObject({
      status: 'warn',
    });
    expect(checks(facts({ paused: true }))[0]).toMatchObject({ status: 'warn' });
  });

  it('says whether the model passed the local checks, and never that it is safe', () => {
    expect(checks(facts({ checked: true }))[1]).toMatchObject({
      id: 'reviewer-model',
      detail: 'passed local checks',
    });
    expect(checks(facts({ checked: false }))[1]?.detail).toMatch(/^not checked/u);
    for (const row of [...checks(facts({ checked: true })), ...checks(facts())])
      expect(row.detail).not.toMatch(/safe|secure|proven/iu);
  });

  it('names the reason when the model cannot serve, in the closed words', () => {
    for (const reason of REVIEWER_UNAVAILABLE_REASONS)
      expect(checks(facts({ availability: { ok: false, reason } }))[1]?.detail).toBe(
        `not checked · ${REVIEWER_UNAVAILABLE_TEXT[reason]}`,
      );
  });

  it('adds the size row only for a large model that can serve', () => {
    expect(checks(facts()).map((row) => row.id)).toEqual(['reviewer', 'reviewer-model']);
    expect(checks(facts({ large: true })).map((row) => row.id)).toEqual([
      'reviewer',
      'reviewer-model',
      'reviewer-size',
    ]);
  });

  it('runs inside the doctor report, after the fast checks, only when the probe is wired', async () => {
    const base = { keychain: () => undefined, config: () => undefined, toolHost: {} };
    const without = await runDoctorChecks(false, base);
    const withRows = await runDoctorChecks(false, {
      ...base,
      reviewer: (deep) => reviewerDoctorChecks(facts(), deep),
    });
    expect(withRows.checks.length).toBe(without.checks.length + 2);
    expect(withRows.checks.map((check) => check.id)).toEqual(
      expect.arrayContaining(['reviewer', 'reviewer-model']),
    );
  });
});

describe('/mode', () => {
  const autoRow = (reviewerOn: boolean | undefined) => {
    const content = modeContent({
      surface: 'chat',
      current: 'ask',
      startup: 'ask',
      autoAccepted: true,
      reviewerOn,
    });
    if (content.kind !== 'list') throw new Error('expected a list');
    const row = content.rows.find((entry) => entry.id === 'auto');
    if (row === undefined) throw new Error('no auto row');
    return row;
  };

  it('adds one risk row and one clause to auto while the reviewer is on', () => {
    const on = autoRow(true);
    expect(on.effectDetails).toContain(REVIEWER_RISK_ROW);
    expect(on.effect?.endsWith(REVIEWER_EFFECT_CLAUSE)).toBe(true);
  });

  it.each([false, undefined])('adds neither while it is %s', (reviewerOn) => {
    const row = autoRow(reviewerOn);
    expect(row.effectDetails).not.toContain(REVIEWER_RISK_ROW);
    expect(row.effect).not.toContain('second model');
  });

  it('adds nothing to another mode', () => {
    const content = modeContent({ surface: 'chat', current: 'ask', reviewerOn: true });
    if (content.kind !== 'list') throw new Error('expected a list');
    for (const row of content.rows.filter((entry) => entry.id !== 'auto'))
      expect(row.effect ?? '').not.toContain('second model');
  });
});

describe('/cost', () => {
  it('has no line before the reviewer has made a call, or while it is off', () => {
    expect(reviewerCostLine(undefined)).toBeUndefined();
    expect(reviewerCostLine(facts({ tally: { ...TALLY, calls: 0 } }))).toBeUndefined();
  });

  it('counts calls, approvals, the ones left to the person, failures and tokens, and says its cost is in the total', () => {
    expect(reviewerCostLine(facts())).toBe(
      'Reviewer: 4 calls · 1 approved · 2 left to you · 1 failed · 1200 in / 40 out tok (included in the total)',
    );
  });

  it('counts a shadow chat by what it would have done', () => {
    expect(
      reviewerCostLine(
        facts({
          mode: 'shadow',
          tally: {
            ...TALLY,
            approvals: 0,
            abstentions: 0,
            shadowApprovals: 2,
            shadowAbstentions: 1,
          },
        }),
      ),
    ).toContain('2 would approve · 1 would ask');
  });

  it('is a line of the cost notice', () => {
    const line = reviewerCostLine(facts()) ?? '';
    expect(line).not.toBe('');
    expect(costNotice(0, [], { reviewerLine: line })).toContain(line);
    expect(costNotice(0, [], {})).not.toContain('Reviewer');
  });
});

describe('the card’s reason', () => {
  it('keeps the stop’s words in front of the reviewer’s when it was not sure', () => {
    for (const stop of ['remote', 'outside', 'discard'] as const)
      expect(approvalReasonWords('reviewer_abstained', stop)).toBe(
        `${APPROVAL_WHY[STOP_WHY[stop]]} · reviewer was not sure`,
      );
  });

  it('is the reason alone for every other reason, and without a stop', () => {
    expect(approvalReasonWords('stop_remote', 'remote')).toBe(APPROVAL_WHY.stop_remote);
    expect(approvalReasonWords('reviewer_abstained', undefined)).toBe(
      APPROVAL_WHY.reviewer_abstained,
    );
  });
});

describe('the call’s row', () => {
  const call = { id: 'c', toolId: 'run_command', resolved: true } as const;
  const display = { callId: 'c', toolId: 'run_command', outcome: 'success' as const };

  it('ends `· reviewed` when the reviewer approved the call, and not otherwise', () => {
    expect(toolCallText(call, { ...display, reviewed: true })).toMatch(/ · reviewed$/u);
    expect(toolCallText(call, display)).not.toContain('reviewed');
  });
});

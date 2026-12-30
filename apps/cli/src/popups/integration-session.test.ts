import { expect, it, vi } from 'vitest';
import { IntegrationReview } from '@relavium/core';
import { integrationHost } from '../chat/integration-host.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { activityAvailable } from '../render/tui/agents-panel.js';
import { reportRig, settleWork } from './report.test-support.js';

function fixture() {
  const owner = {};
  const review = new IntegrationReview(owner, {
    scope: 'project',
    baseline: 'base',
    operatorEdits: 'user',
    failures: ['old-case'],
    changes: [
      {
        file: 'resolver',
        before: 'old',
        after: 'proposed',
        expectedCandidate: 'whole',
        metadata: 'mode',
        rule: 'ceiling',
        consumers: ['display', 'tree'],
      },
    ],
    command: {
      executable: 'node',
      arguments: 'specific',
      environment: 'minimal',
      directory: 'project',
      permission: 'once',
      isolation: 'local',
      output: 'private',
    },
    checks: ['default', 'matrix'],
    heldOut: ['matrix'],
  });
  review.observe({
    reader: 'policy',
    file: 'resolver',
    version: 'old',
    rule: 'ceiling',
    proposal: 'proposed',
    severity: 'high',
    evidence: 'policy-line',
  });
  let candidate = 'base';
  let stamp = {};
  const binding = {
    sessionId: 'root',
    directory: 'here',
    ...review.preview(),
    attach: vi.fn(),
    read: () => ({ scope: 'project', candidate }),
    revision: () => stamp,
    generation: () => owner,
    context: () => undefined,
    fileFor: () => undefined,
  };
  const host = integrationHost(
    () => binding,
    'root',
    'here',
    () => true,
    { recordsFor: () => [] },
  );
  if (!host) throw Error('Missing editor');
  const operator = { ...new WorkerProjection().operator, integration: host };
  const activity = createDelegationsActivityPort({
    operator,
    list: () => [],
    result: operator.result,
    stop: vi.fn(() => false),
  });
  return {
    activity,
    host,
    binding,
    change: () => {
      candidate = 'edited';
    },
    retire: () => {
      stamp = {};
    },
  };
}

it('does not attach a foreign editor or project', () => {
  const { binding } = fixture();
  for (const [session, dir] of [
    ['foreign', 'here'],
    ['root', 'there'],
  ] as const)
    expect(
      integrationHost(
        () => binding,
        session,
        dir,
        () => true,
        { recordsFor: () => [] },
      ),
    ).toBeUndefined();
});
it.each(
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    ['accept', 'edit', 'withdraw', 'turn'].map((action) => ({ surface, action })),
  ),
)('reviews the exact proposal from Activity · $surface $action', async ({ surface, action }) => {
  const f = fixture();
  const r = reportRig();
  expect(activityAvailable(f.activity, undefined, 1)).toBe(true);
  async function show() {
    await settleWork();
    r.show();
    r.clock.advance(2400);
  }
  try {
    r.open({ surface, activity: f.activity }, { kind: 'activity' });
    await show();
    expect(r.words()).toContain('Integration review');
    r.press('', { return: true });
    await show();
    expect(r.words()).toContain('Baseline');
    expect(r.words()).toContain('old-case');
    expect(r.words()).toContain('display, tree');
    expect(r.words()).toContain('Independent checks');
    r.press('y', { ctrl: true });
    expect(f.host.open()?.state.sealed).toBe(false);
    r.press('', { return: true });
    expect(r.words()).toContain('Baseline');
    r.host.bindPageRows(() => 100);
    await show();
    r.press('', { return: true });
    await show();
    expect(r.words()).toContain('No edit');
    if (action === 'edit') f.change();
    if (action === 'withdraw') {
      f.retire();
      expect(r.host.getSnapshot().frame).toBeUndefined();
    }
    if (action === 'turn') r.setTurn(true);
    r.press('y', { ctrl: true });
    expect(f.host.open()?.state).toMatchObject({
      sealed: action === 'accept',
      files: [{ effect: action === 'edit' ? 'skipped' : 'proposed' }],
      check: action === 'edit' ? 'stale' : 'pending',
    });
  } finally {
    r.host.dispose();
  }
});
it.each(['missing', 'opposed'])('prevents agreement when supporting evidence is %s', (mode) => {
  const { binding } = fixture();
  const host = integrationHost(
    () => ({
      ...binding,
      findings:
        mode === 'missing' ? [] : binding.findings.map((row) => ({ ...row, proposal: 'other' })),
    }),
    'root',
    'here',
    () => true,
    { recordsFor: () => [] },
  );
  for (let i = 0; i < 2; i++) {
    const view = host?.open();
    expect(view?.pending).toBe(false);
    expect(view?.lines.join(' ')).toContain('Missing supporting evidence - resolver');
    expect(view?.accept()).toBe(false);
  }
});

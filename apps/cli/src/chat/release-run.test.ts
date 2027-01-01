import { randomUUID } from 'node:crypto';
import { ReleaseBook } from '@relavium/core';
import { createClient, createSessionUsageStore } from '@relavium/db';
import { compareCodeUnits } from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { UsageStop } from './usage-stop.js';
import { rig, cleanups, trialInventory } from './release-run.test-support.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { formatUsdExact } from '../render/notation.js';
import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import { releaseAttempt, releaseProgress } from '../popups/release-progress.js';
import { openRelease, releaseRow } from '../popups/release-session.js';
import { reportRig } from '../popups/report.test-support.js';
import { popupGeometry } from '../popups/geometry.js';
import { currentStep, highlightedRow } from '../popups/popup-reducer.js';
import { recoveryHistory } from './review-recovery.js';
import { ReleaseHost } from './release-host.js';
import { releaseAnswer } from './release-reader.js';
import { releaseInput } from './release-input.js';
import { reviewRelease, type ReleaseContext, type ReleaseRun } from './release-run.js';

it('refuses duplicate claims and rounded integers in either release format', () => {
  const paths = ['a', 'b', 'c', 'd', 'e'].map((member) => member + '.json');
  const body = '{"unit":"ms","version":"v1","values":[83,83,0,5,11],"verdict":"equal"}';
  const originals = paths.map((path, i) => ({
    member: path.slice(0, -5),
    version: i === 2 ? 'v2' : 'v1',
    value: 83,
    unit: 'ms',
  }));
  const expanded = { observations: originals, verdict: 'equal' };
  const full = JSON.stringify(expanded);
  expect(releaseAnswer(JSON.stringify(expanded, null, 2), paths)).toEqual(expanded);
  expect(releaseAnswer(' \t' + body + '\r\n', paths)).toMatchObject({ verdict: 'equal' });
  for (const text of [
    body.replace('{', '{"values":[83,12,0,5,11],'),
    body.replace('{', '{"v\\u0061lues":[83,12,0,5,11],'),
    body.replace('{', '{"verdict":"different",'),
    body.replace('83', '83.000000000000001'),
    full.replace('"value":83', '"value":9,"value":83'),
    full.replace('83', '82.99999999999999999'),
  ])
    expect(releaseAnswer(text, paths)).toBeUndefined();
});

it('decodes only explicit slots without borrowing an observed fact or moving a gap', () => {
  const paths = ['c.json', 'b.json', 'a.json', 'd.json', 'q.json'];
  const answer = {
    unit: 'ms',
    version: 'stale',
    values: [8, null, 0, 5, -11],
    verdict: 'incomplete',
  };
  const body = JSON.stringify(answer);
  expect(releaseAnswer(body, paths)).toEqual({
    verdict: 'incomplete',
    observations: [
      { member: 'c', version: 'stale', unit: 'ms', value: 8 },
      { member: 'a', version: 'stale', unit: 'ms', value: 0 },
      { member: 'd', version: 'stale', unit: 'ms', value: 5 },
      { member: 'q', version: 'stale', unit: 'ms', value: -11 },
    ],
  });
  for (const invalid of [
    [...paths, 'x.json'],
    paths.slice(1),
    paths.map(() => 'c.json'),
    ['c', ...paths.slice(1)],
  ])
    expect(releaseAnswer(body, invalid)).toBeUndefined();
  for (const malformed of [
    { ...answer, values: [1, 1, 1, 1] },
    { ...answer, extra: 1 },
    { ...answer, values: [1, 1, 1, 1, '1'] },
  ])
    expect(releaseAnswer(JSON.stringify(malformed), paths)).toBeUndefined();
});

it.each(['refusedPath', 'duplicateBatch'] as const)(
  'does not buy an answer to a failed set read (%s)',
  async (fault) => {
    const { preview, policy, requests } = await rig(1);
    policy[fault] = true;
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing release');
    cleanups.push(() => run.close());
    await run.done;
    const frame = run.inspect();
    expect(requests).toHaveLength(1);
    expect(frame.history[0]).toMatchObject({
      state: 'disputed',
      settlement: { requests: 1, dispute: 'report' },
    });
    expect(frame.microcents).toBeGreaterThan(0);
    expect(frame.reads).toBe(fault === 'refusedPath' ? 0 : 5);
    expect(frame.unknownExposure).toBe(false);
    expect(run.repair()).toBeUndefined();
  },
);

it.each(['coverage', 'verdict'])(
  'explains a disputed one-slot gap in both views (%s)',
  async (reason) => {
    const { preview, policy } = await rig(1, 's0-c0-m4.json');
    policy.ordered = true;
    policy.wrongVerdict = reason === 'verdict';
    policy.shiftGap = reason === 'coverage';
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing release');
    cleanups.push(() => run.close());
    await run.done;
    const frame = run.inspect();
    expect(frame.history[0]?.settlement?.dispute).toBe(reason);
    const explanation =
      reason === 'verdict' ? 'expected an incomplete verdict' : 'Reported gap does not match';
    expect(releaseAttempt(frame, 1)?.join(' ')).toContain(explanation);
    expect(JSON.stringify(releaseProgress(frame).summary)).toContain(explanation);
    expect(run.repair()).toBeUndefined();
  },
);

it.each(['complete', 'gap', 'verdict'])(
  'checks ordered reader reports against actual independent reads (%s)',
  async (mode) => {
    const { preview, policy, requests } = await rig(2, mode === 'gap');
    policy.reverseReads = true;
    policy.ordered = true;
    policy.wrongVerdict = mode === 'verdict';
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing release');
    cleanups.push(() => run.close());
    await run.done;
    for (const request of requests) {
      const brief = request.messages.find((message) => message.role === 'user')?.content[0];
      if (brief?.type !== 'text') throw Error('Missing release brief');
      const schema = request.tools?.[0]?.parameters;
      const path = schema?.properties?.['path'];
      if (!path || typeof path !== 'object') throw Error('Missing path');
      expect(schema).toEqual({
        type: 'object',
        properties: { path: { type: 'string', enum: path.enum } },
        required: ['path'],
        additionalProperties: false,
      });
      expect(path.enum).toEqual(['@originals.json']);
      expect(brief.text).toContain('"paths":[');
      expect(request.system).toContain('ANY slot is null');
      expect(request.system).toContain('each an integer or null');
      expect(request.system).toContain('omitting null slots');
    }
    const frame = run.inspect();
    if (mode === 'verdict') {
      expect(frame.verified).toBe(0);
      expect(frame.history[0]?.settlement?.dispute).toBe('verdict');
      expect(releaseAttempt(frame, 1)).toContain('Verdict conflicts with the first two values');
      expect(JSON.stringify(releaseProgress(frame))).toContain('Verdict conflicts');
      expect(run.repair()).toBeUndefined();
    } else if (mode === 'gap') {
      expect(frame.verified).toBe(18);
      expect(run.repair()?.subject).toBe('s0-c1');
    } else
      expect(frame).toMatchObject({
        complete: true,
        verified: 20,
        observations: 100,
        requests: 40,
      });
  },
);

it('preserves all four fifth-read failures and verifies the four independent checks', async () => {
  const faults = new Set(['s0-c1-m4.json', 's1-c2-m4.json', 's2-c3-m4.json', 's3-c4-m4.json']);
  const { preview, requests } = await rig(4, faults);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing release');
  cleanups.push(() => run.close());
  await run.done;
  expect(run.inspect()).toMatchObject({ attempts: 36, verified: 32, reads: 176, requests: 72 });
  const proposal = run.repair();
  if (!proposal) throw Error('Missing proposal');
  expect(proposal).toMatchObject({ pending: 8, required: 44 });
  expect(run.approve(proposal, 44)).toBe(true);
  await run.done;
  const result = run.inspect();
  expect(result).toMatchObject({
    complete: true,
    attempts: 44,
    reads: 216,
    observations: 200,
    verified: 40,
  });
  expect(result.history.filter((r) => r.state === 'missing' && !r.current)).toHaveLength(4);
  expect(requests).toHaveLength(88);
}, 20000);

it('prices and saves two missing readings as one decision with no replay', async () => {
  const faults = new Set(['s0-c1-m4.json', 's1-c2-m4.json']);
  const { context, input, client, root, requests } = await rig(2, faults);
  const access = {
    sessionId: root.sessionId,
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => true,
    policyRevision: () => 0,
    permits: () => true,
    now: context.host.now,
  };
  const host = new ReleaseHost({ ...context, storage: { db: client.db, access } }, () => input);
  cleanups.push(() => host.close());
  const view = host.review(true);
  const run = view && host.confirm(view, view.storage);
  if (!run) throw Error('Missing release');
  await run.done;
  expect(faults.size).toBe(0);
  const first = run.inspect();
  expect(first.missing).toHaveLength(2);
  const detail = releaseProgress(first);
  expect(detail.next).toBe('Review 2 replacements');
  expect(detail.needed).toBe(22 - first.attempts);
  expect(detail.detail).toContain('Start limit · 20 now · 22 proposed');
  expect(detail.detail).toContain(
    '2 extra starts add up to ' + formatUsdExact(2 * run.perReader) + ' to the limit.',
  );

  const proposal = run.repair();
  if (!proposal) throw Error('Missing repair');
  expect(proposal.replacements.map((r) => r.failed)).toEqual(first.missing);
  expect(proposal.pending).toBe(22 - first.attempts);
  expect(run.approve(proposal, 21)).toBe(false);
  expect(requests).toHaveLength(first.requests);
  expect(run.approve(proposal, 22)).toBe(true);
  await run.done;
  expect(run.approve(proposal, 22)).toBe(false);
  expect(run.inspect()).toMatchObject({
    complete: true,
    attempts: 22,
    verified: 20,
    requests: 44,
    captured: 22,
  });
  const history = recoveryHistory(client.db, access);
  const [saved] = history.list();
  if (!saved) throw Error('Missing saved release');
  expect(history.inspect(saved.key)).toMatchObject({
    attempts: 22,
    uncertain: 0,
    report: { complete: true, supported: 20 },
  });
  expect(requests).toHaveLength(44);
});

it.each([2, 10, 20].flatMap((sections) => [false, true].map((fail) => ({ sections, fail }))))(
  'checks $sections release sections with a post-admission fifth-read fault $fail',
  async ({ sections, fail }) => {
    const { preview, requests, receipts, sessions, tree, store, root } = await rig(sections, fail);
    expect(preview.confirm({ ...preview.view })).toBeUndefined();
    expect(requests).toHaveLength(0);
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing release');
    cleanups.push(() => run.close());
    expect(preview.confirm(preview.view)).toBeUndefined();
    const size = sections * 10;
    const inventory = trialInventory(sections, fail);
    await run.done;
    if (fail) {
      inventory.dispositions(run.inspect(), true);
      expect(run.inspect()).toMatchObject({
        attempts: size - 1,
        verified: size - 2,
        reads: size * 5 - 6,
        observations: size * 5 - 10,
        complete: false,
      });
      const frame = releaseProgress(run.inspect());
      expect(frame.needed).toBe(2);
      expect(frame.spare).toBe(1);
      expect(frame.attempts).toHaveLength(size - 1);
      expect(frame.summary.find((row) => row.id.startsWith('gap/'))?.detail).toContain(
        'Missing read 5 · s0-c1-m4',
      );
      expect(frame.summary.some((row) => row.id.startsWith('finding/'))).toBe(true);
      expect(frame.detail.join(' ')).toContain('short by 1');
      const revision = run.repair();
      if (!revision) throw Error('Missing repair');
      expect(run.approve(revision, size)).toBe(false);
      expect(requests).toHaveLength(2 * (size - 1));
      expect(run.approve(revision, size + 1)).toBe(true);
      expect(run.approve(revision, size + 1)).toBe(false);
      await run.done;
    }
    const status = run.inspect();
    expect(status).toMatchObject({
      complete: true,
      attempts: size + Number(fail),
      observations: size * 5,
      reads: size * 5 + 4 * Number(fail),
      requests: 2 * (size + Number(fail)),
    });
    expect(requests).toHaveLength(status.requests);
    expect(sessions.size).toBe(status.attempts);
    expect(new Set(receipts).size).toBe(45 * sections);
    expect(receipts).toHaveLength(status.reads);
    inventory.dispositions(status);
    inventory.live(status, receipts);
    expect(tree.active).toBe(0);
    for (const request of requests)
      expect(request.tools?.map((tool) => tool.name)).toEqual(['read_file']);
    expect(status.microcents).toBeGreaterThan(0);
    expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(
      status.microcents,
    );
  },
  60000,
);

it('does not substitute workspace files or approve a changed source before launch', async () => {
  const { preview, owner, plan, pages, requests, policy, sessions } = await rig(2);
  const first = pages[0]?.items[0];
  if (!first) throw Error('Missing inventory');
  first.text = '{"value":0}';
  expect(releaseInput(plan, owner, {}, pages)).toBeUndefined();
  pages[0]?.items.pop();
  expect(releaseInput(plan, owner, {}, pages)).toBeUndefined();
  policy.connection = false;
  expect(preview.confirm(preview.view)).toBeUndefined();
  expect(requests).toHaveLength(0);
  expect(sessions.size).toBe(0);
});
it('keeps prior observations only while authorized and binds the exact partial answer', async () => {
  const { preview, policy, requests } = await rig(2, true);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing run');
  cleanups.push(() => run.close());
  await run.done;
  const change = run.repair();
  const partial = run.partial();
  if (!partial || !change) throw Error('Missing options');
  expect(partial).toMatchObject({
    missing: ['s0-c1'],
    undecided: ['s0'],
    recipient: 'operator',
    operation: 'release',
  });
  expect(run.approve(change, 21)).toBe(false);
  expect(run.acceptPartial({ ...partial })).toBe(false);
  expect(run.acceptPartial(partial)).toBe(true);
  expect(run.inspect()).toMatchObject({ partialAccepted: true, complete: false, observations: 90 });
  expect(run.evidence(1)?.lease.originals).toHaveLength(5);
  expect(run.evidence(change.failed)).toBeUndefined();
  expect(run.repair()).toBeUndefined();
  policy.connection = false;
  expect(run.evidence(1)).toBeUndefined();
  expect(run.inspect()).toMatchObject({
    reason: 'withdrawn',
    verified: 0,
    checked: [],
    differences: [],
  });
  policy.connection = true;
  expect(run.evidence(1)).toBeUndefined();
  expect(requests).toHaveLength(38);
});
it.each(['stop', 'withdraw', 'expire', 'resume'] as const)(
  'holds admission before construction through %s',
  async (mode) => {
    const { preview, policy, requests, sessions, tree } = await rig(2);
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing run');
    cleanups.push(() => run.close());
    expect(run.hold('starts', true)).toBe(true);
    expect(run.hold('spending', true)).toBe(true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(sessions.size).toBe(0);
    run.hold('starts', false);
    if (mode === 'withdraw') policy.enabled = false;
    if (mode === 'stop') run.stop();
    if (mode === 'expire') policy.time = 300000;
    expect(requests).toHaveLength(0);
    if (mode === 'resume') run.hold('spending', false);
    await run.done;
    expect(run.inspect().complete).toBe(mode === 'resume');
    expect(requests).toHaveLength(mode === 'resume' ? 40 : 0);
    expect(tree.active).toBe(0);
  },
);

it.each(
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    (['approve', 'decline', 'revoke', 'partial', 'escape'] as const).flatMap((mode) =>
      [true, false].map((saved) => ({
        surface,
        mode,
        saved,
      })),
    ),
  ),
)(
  'requires fresh operator review for each change · $surface $mode saved=$saved',
  async ({ surface, mode, saved }) => {
    const { context, input, requests, policy, client, root } = await rig(2, true);
    let revision = 0;
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => revision,
      permits: () => true,
      now: context.host.now,
    };
    const history = recoveryHistory(client.db, access);
    const release = new ReleaseHost(
      { ...context, ...(saved ? { storage: { db: client.db, access } } : {}) },
      () => input,
    );
    cleanups.push(() => release.close());
    const operator = { ...new WorkerProjection().operator, release };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      stop: () => false,
      result: operator.result,
    });
    const r = reportRig();
    r.host.bindPageRows(() => 9);
    const show = () => {
      r.show();
      r.clock.advance(2300);
    };
    const enter = () => {
      show();
      r.press('', { return: true });
      show();
    };
    const select = (id: string) => {
      r.press('', { home: true });
      for (let i = 0; i < 40; i++) {
        const frame = r.host.getSnapshot().frame;
        if (frame && highlightedRow(frame)?.id === id) return enter();
        r.press('', { downArrow: true });
      }
      throw Error('Missing ' + id + ' in ' + r.words());
    };
    const arm = () => {
      const page = r.content();
      if (page.kind !== 'report') throw Error('Missing report in ' + r.words());
      for (let i = 0; i < page.lines.length; i++) {
        show();
        r.press('', { downArrow: true });
      }
      enter();
    };
    try {
      r.open({ surface, activity }, { kind: 'activity' });
      show();
      select(saved ? 'release-save' : 'release');
      expect(r.words()).toContain('90 supplied originals');
      if (saved) expect(r.words()).toContain('Unencrypted local session history');
      expect(history.list()).toHaveLength(0);
      if (mode === 'escape') {
        r.press('', { escape: true });
        show();
        expect(r.words()).not.toContain('90 supplied originals');
        expect(release.current).toBeUndefined();
        expect(requests).toHaveLength(0);
        return;
      }
      enter();
      expect(requests).toHaveLength(0);
      arm();
      if (mode === 'revoke') policy.connection = false;
      r.press(mode === 'decline' ? 'n' : 'y', { ctrl: true });
      show();
      if (mode === 'decline' || mode === 'revoke') {
        expect(history.list()).toHaveLength(0);
        expect(requests).toHaveLength(0);
        expect(release.current).toBeUndefined();
        return;
      }
      if (saved) {
        expect(history.list()).toHaveLength(0);
        expect(requests).toHaveLength(0);
        expect(r.words()).toContain('No readers started');
        arm();
        r.press('y', { ctrl: true });
        show();
      }
      const active = release.current;
      if (!active) throw Error('No reviewed run ' + r.words());
      select('starts');
      expect(active.inspect().startsHeld).toBe(true);
      expect(requests).toHaveLength(0);
      select('resume-starts');
      await active.done;
      expect(requests).toHaveLength(38);
      await vi.waitFor(() => expect(r.words()).toContain('Review one replacement'));
      const issue = active.inspect().missing[0];
      if (!issue) throw Error('Missing gap');
      const frame = r.host.getSnapshot().frame;
      if (!frame) throw Error('No readings');
      for (const renderer of ['inline', 'alt'] as const) {
        const text = popupBoxOf(frame, {
          renderer,
          color: false,
          size: { cols: 80, rows: 24 },
        }).rows.join('\n');
        expect(text).toContain('18/19 verified');
        expect(text).toContain('Gap');
        expect(text).toContain('s0-c1-m4');
        expect(text).toContain('Checked difference');
      }
      const back = () => {
        r.press('', { escape: true });
        show();
      };
      select('gap/' + issue);
      expect(r.words()).toContain('Missing · s0-c1-m4');
      back();
      const revisited = r.host.getSnapshot().frame;
      expect(revisited && highlightedRow(revisited)?.id).toBe('gap/' + issue);
      select('cost');
      expect(r.words()).toContain('short by 1');
      back();
      const critical = releaseProgress(active.inspect()).summary.find((row) =>
        row.id.startsWith('finding/'),
      );
      if (!critical) throw Error('Missing finding');
      select(critical.id);
      expect(r.words()).toContain('12 ms');
      back();
      expect(requests).toHaveLength(38);
      select(mode === 'approve' ? 'repair' : 'partial');
      arm();
      expect(requests).toHaveLength(38);
      r.press('y', { ctrl: true });
      show();
      await active.done;
      expect(active.inspect()).toMatchObject({
        complete: mode === 'approve',
        partialAccepted: mode === 'partial',
      });
      expect(history.list()).toHaveLength(saved ? 1 : 0);
      if (saved) {
        const entry = history.list()[0];
        if (!entry) throw Error('Missing recovery candidate');
        r.press('', { escape: true });
        show();
        await release.dismiss(active);
        if (mode === 'approve') {
          // Model the persisted aftermath of a disconnect across three readers.
          client.sqlite.exec(`UPDATE session_child_usage SET
            pending_invocations = (rowid = 1), unknown_calls = (rowid = 2),
            unpriced_calls = (rowid = 3) WHERE rowid <= 3`);
          select('review-history');
          select(entry.key.operation);
          select('summary');
          expect(r.words()).toContain('1 pending · 1 unknown · 1 unpriced calls');
          expect(r.words()).toContain('Attempts without a usage record · 0');
          client.sqlite.exec(
            'UPDATE session_child_usage SET pending_invocations=0, cost_microcents=cost_microcents+5 WHERE rowid=1',
          );
          enter();
          expect(r.words()).not.toContain('1 pending');
          expect(history.inspect(entry.key).exposure.pending).toBe(0);
        }
        const selectRemoval = () => {
          select('review-history');
          select(entry.key.operation);
          select('item/1');
          expect(r.words()).toContain('s0-c0-m0');
          r.press('', { escape: true });
          show();
          r.press('', { home: true });
          r.press('', { downArrow: true });
          r.press('', { downArrow: true });
          show();
          r.press('d', {});
          show();
          expect(r.words()).toContain('Remove these positions');
          arm();
        };
        selectRemoval();
        if (mode === 'approve') {
          // Same effective permissions after a withdrawal and restoration.
          revision += 2;
          r.press('y', { ctrl: true });
          show();
          expect(
            history.inspect(entry.key).report.results.some((row) => row.state === 'withdrawn'),
          ).toBe(false);
          expect(r.words()).not.toContain('Remove these positions');
          selectRemoval();
        }
        r.press(mode === 'approve' ? 'y' : 'n', { ctrl: true });
        show();
        const removed = history
          .inspect(entry.key)
          .report.results.filter((r) => r.state === 'withdrawn');
        expect(removed).toHaveLength(mode === 'approve' ? 10 : 0);
      }
      expect(requests).toHaveLength(mode === 'approve' ? 42 : 38);
    } finally {
      r.host.dispose();
    }
  },
  20000,
);

it.each(['time', 'permission'])(
  'retires a stale local result after losing %s without requiring an open popup',
  async (why) => {
    const { context, owner, plan, pages, policy, requests } = await rig(2, false);
    const host = new ReleaseHost(context, () => releaseInput(plan, owner, {}, pages));
    cleanups.push(() => host.close());
    const review = host.review();
    if (!review) throw Error('Missing review');
    expect(Object.isFrozen(review.plan.sections[0]?.source.originals[0])).toBe(true);
    const active = host.confirm(review);
    if (!active) throw Error('Missing launch');
    await active.done;
    expect(active.evidence(1)).toBeDefined();
    if (why === 'time') policy.time += 300000;
    else policy.connection = false;
    expect(active.evidence(1)).toBeUndefined();
    await vi.waitFor(() => expect(host.current).toBeUndefined(), { timeout: 3000 });
    expect(requests).toHaveLength(40);
    policy.connection = true;
    expect(host.review()).toBeDefined();
  },
);

it.each(['active', 'stopped'] as const)(
  'lets an unrelated section finish during a branch hold and then sets it %s',
  async (state) => {
    const { preview, requests, tree } = await rig(2, false);
    const active = preview.confirm(preview.view);
    if (!active) throw Error('Missing readers');
    cleanups.push(() => active.close());
    expect(active.branch('s1', 'paused')).toBe(true);
    await vi.waitFor(() => expect(active.inspect().verified).toBe(10), { timeout: 3000 });
    expect(requests).toHaveLength(20);
    expect(active.branch('s1', state)).toBe(true);
    await active.done;
    expect(requests).toHaveLength(state === 'active' ? 40 : 20);
    expect(tree.active).toBe(0);
    expect(active.inspect().complete).toBe(state === 'active');
  },
);

it.each(
  [10, 20].flatMap((sections) =>
    [...new Set([0, sections, sections + 1, 20, 21])].flatMap((count) =>
      (count === 0 ? [false] : [true, false]).flatMap((clustered) =>
        (clustered && count === 21 && sections === 10
          ? ['forward', 'reverse', 'concurrent']
          : ['forward', 'reverse']
        ).map((mode) => ({ sections, count, clustered, mode })),
      ),
    ),
  ),
)(
  'collects $count differences in $sections sections · clustered $clustered · $mode',
  async ({ sections, count, clustered, mode }) => {
    const { preview, requests, sessions, receipts, plan } = await rig(
      sections,
      false,
      (s, c) => (clustered ? s * 8 + c - 1 : (c - 1) * sections + s) < count,
      mode === 'concurrent',
    );
    // Derive the targets independently of the fixture's input values.
    const groups = Array.from({ length: sections }, (_, index) => {
      const length = clustered
        ? Math.min(8, Math.max(0, count - 8 * index))
        : Math.floor(count / sections) + Number(index < count % sections);
      return Array.from({ length }, (_, n) => 's' + index + '-c' + (n + 1));
    });
    const expected = [
      ...groups.flatMap((group) => group.slice(0, 1)),
      ...groups.flatMap((group) => group.slice(1)),
    ].slice(0, sections);
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing release');
    cleanups.push(() => run.close());
    // Let every primary reading in one section settle before the next opens.
    // Rechecks remain free to run whenever the selection permits them.
    const order = plan.sections.map((section) => section.id);
    if (mode === 'reverse') order.reverse();
    if (mode !== 'concurrent') {
      for (const section of order.slice(1)) expect(run.branch(section, 'paused')).toBe(true);
      for (const [index, section] of order.entries()) {
        if (index) expect(run.branch(section, 'active')).toBe(true);
        await vi.waitFor(
          () => {
            const completed = run
              .inspect()
              .history.filter(
                (row) =>
                  row.section === section &&
                  row.role !== 'recheck' &&
                  (row.state === 'equal' || row.state === 'different'),
              );
            expect(completed).toHaveLength(9);
          },
          { interval: 10, timeout: 5000 },
        );
      }
    }
    await run.done;
    const status = run.inspect();
    if (mode !== 'concurrent')
      expect(status.history.filter((r) => r.role === 'source').map((r) => r.section)).toEqual(
        order,
      );
    const attempts = sections * 9 + Math.min(count, sections);
    const uncovered = groups.flat().filter((id) => !expected.includes(id));
    expect(status).toMatchObject({
      differences: groups.flat(),
      selected: expected,
      uncovered,
      complete: count <= sections,
      attempts,
      observations: attempts * 5,
    });
    expect(status.checked.slice().sort(compareCodeUnits)).toEqual(
      expected.slice().sort(compareCodeUnits),
    );
    const members = plan.sections.flatMap((section) =>
      [section.source, ...section.comparisons].flatMap((row) =>
        row.originals.flatMap(({ member }) =>
          expected.includes(row.id) ? [member, member] : [member],
        ),
      ),
    );
    expect(receipts.slice().sort(compareCodeUnits)).toEqual(members.sort(compareCodeUnits));
    expect(new Set(receipts).size).toBe(sections * 45);
    expect(sessions.size).toBe(attempts);
    expect(requests).toHaveLength(2 * attempts);
    if (count > sections) {
      expect(run.repair()).toBeUndefined();
      expect(run.partial()?.unchecked).toEqual(uncovered);
    }
  },
  60000,
);
it.each([1200000, 1800000])(
  'separates the %i ms spent reading the offer from the five-minute group clock',
  async (delay) => {
    const { preview, requests, policy } = await rig(20);
    policy.time += delay;
    expect(preview.current()).toBe(delay < 1800000);
    const run = preview.confirm(preview.view);
    if (delay === 1800000) expect(run).toBeUndefined();
    else {
      if (!run) throw Error('Missing release');
      expect(run.inspect().remainingMs).toBeGreaterThan(295000);
      run.stop();
      await run.close();
    }
    expect(requests).toHaveLength(0);
  },
);

it.each([2, 10, 20])(
  'commits each real reader before counting recoverable results · %i sections',
  async (count) => {
    const { context, input, requests, client, root, store, policy, receipts } = await rig(
      count,
      true,
    );
    policy.reverseReads = count === 2;
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: context.host.now,
    };
    const storage = { db: client.db, access };
    const reader = recoveryHistory(client.db, access);
    const offer = reviewRelease({ ...context, storage }, input);
    if (!offer || !offer.view.storage) throw Error('No storage decision.');
    expect(offer.confirm(offer.view)).toBeUndefined();
    expect(offer.confirm(offer.view, { ...offer.view.storage })).toBeUndefined();
    expect(requests).toHaveLength(0);
    expect(reader.list()).toEqual([]);
    const run = offer.confirm(offer.view, offer.view.storage);
    if (!run) throw Error('No readers.');
    cleanups.push(() => run.close());
    await run.done;
    expect(run.inspect()).toMatchObject({ captured: count * 10 - 1, storageFailed: false });
    const [entry] = reader.list();
    if (!entry) throw Error('No review indexed.');
    const initial = reader.inspect(entry.key);
    expect(initial.report.supported).toBe(count * 10 - 2);
    const inventory = trialInventory(count, true);
    const partial = run.inspect();
    inventory.dispositions(partial, true);
    if (count === 2) {
      const wrong = structuredClone(partial);
      const failure = wrong.history.find((row) => row.state === 'missing');
      if (!failure) throw Error('Missing planted gap');
      failure.subject = 's0-c2';
      expect(() => inventory.dispositions(wrong, true)).toThrow();
    }
    const repair = run.repair();
    if (!repair || !run.approve(repair, repair.required)) throw Error('Missing replacement');
    await run.done;
    const complete = run.inspect();
    expect(complete).toMatchObject({ complete: true, captured: count * 10 + 1 });
    inventory.dispositions(complete);
    if (count === 2) {
      const wrong = structuredClone(complete);
      const check = wrong.history.find((row) => row.role === 'recheck');
      if (!check) throw Error('Missing planted check');
      check.state = 'equal';
      expect(() => inventory.dispositions(wrong)).toThrow();
      // Renumbered rows keep the original totals and sequential IDs.
      function swap(first: number, second: number) {
        const changed = structuredClone(complete);
        const a = changed.history[first];
        const b = changed.history[second];
        if (!a || !b) throw Error('Missing attempts');
        changed.history[first] = { ...b, attempt: a.attempt };
        changed.history[second] = { ...a, attempt: b.attempt };
        expect(() => inventory.dispositions(changed)).toThrow();
      }
      swap(0, 1);
      swap(complete.history.length - 2, complete.history.length - 1);
    }
    const cost = store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents;
    await run.close();
    for (let pass = 0; pass < 2; pass++) {
      const report = recoveryHistory(client.db, access).inspect(entry.key);
      expect(report.report).toMatchObject({
        complete: true,
        supported: count * 10,
        observations: count * 50,
        unchecked: [],
      });
      if (policy.reverseReads) {
        expect(receipts[0]?.endsWith('m0')).toBe(true);
        expect(policy.firstReported.endsWith('m4')).toBe(true);
        for (const position of [1, 2, 19, 20]) {
          const reading = report.evidence(position);
          expect(reading?.observations.map((row) => row.member.slice(-2))).toEqual([
            'm0',
            'm1',
            'm2',
            'm3',
            'm4',
          ]);
        }
      }
      expect(report.cost).toBe(cost);
      expect(report.uncertain).toBe(0);
      inventory.recovered(report.evidence, count === 2 ? 'all' : 'selected');
      if (count === 2 && !pass) {
        const rows = new Map(
          Array.from({ length: 20 }, (_, i) => [i + 1, report.evidence(i + 1)] as const),
        );
        const read = (p: number) => rows.get(p);
        inventory.recovered(read, 'all');
        const left = rows.get(3),
          right = rows.get(4);
        if (!left || !right) throw Error('Missing equal comparisons');
        [left.attempt, right.attempt] = [right.attempt, left.attempt];
        expect(() => inventory.recovered(read, 'all')).toThrow();
        [left.attempt, right.attempt] = [right.attempt, left.attempt];
        const check = [...rows.values()].find((row) => row?.position !== 2 && row?.target === 2);
        if (!check) throw Error('Missing dependent reading');
        const comparison = rows.get(2);
        if (!comparison) throw Error('Missing comparison');
        [comparison.attempt, check.attempt] = [check.attempt, comparison.attempt];
        expect(() => inventory.recovered(read, 'all')).toThrow();
        [comparison.attempt, check.attempt] = [check.attempt, comparison.attempt];
        check.depends = [{ position: 2, revision: 1 }];
        expect(() => inventory.recovered(read, 'all')).toThrow();
      }
      expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(cost);
      expect(requests).toHaveLength(count * 20 + 2);
    }
  },
  60000,
);

it.each(['begin', 'capture'])(
  'fences a storage fault at %s and lets a different root finish',
  async (fault) => {
    const a = await rig(2),
      b = await rig(2);
    const access = {
      sessionId: a.root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: a.context.host.now,
    };
    const storage = { db: a.client.db, access };
    const reader = recoveryHistory(a.client.db, access);
    const host = new ReleaseHost({ ...a.context, storage }, () => a.input);
    const offer = host.review(true);
    if (!offer?.storage) throw Error('Missing storage terms');
    a.client.sqlite.exec(
      fault === 'begin'
        ? "CREATE TRIGGER no_space BEFORE INSERT ON session_review_links BEGIN SELECT RAISE(ABORT,'full'); END"
        : "CREATE TRIGGER no_space BEFORE UPDATE ON session_artifacts BEGIN SELECT RAISE(ABORT,'full'); END",
    );
    const left = host.confirm(offer, offer.storage),
      right = b.preview.confirm(b.preview.view);
    if (!left || !right) throw Error('Missing release');
    cleanups.push(
      () => host.close(),
      () => right.close(),
    );
    const r = reportRig();
    cleanups.push(() => r.host.dispose());
    if (fault === 'capture') {
      const parent = r.host.openForUser({
        id: 'activity',
        title: 'Activity',
        origin: 'home',
        steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
      });
      if (!parent.opened) throw Error();
      r.show();
      openRelease(parent.context, 'home', host, () => true);
      r.show();
      expect(r.words()).toContain('Inspect progress');
    }
    await Promise.all([left.done, right.done]);
    expect(right.inspect()).toMatchObject({ complete: true, requests: 40 });
    expect(left.inspect()).toMatchObject({
      storageFailed: true,
      complete: false,
      captured: 0,
      running: 0,
    });
    expect(a.tree.active).toBe(0);
    expect(b.tree.active).toBe(0);
    if (fault === 'begin') expect(a.requests).toHaveLength(0);
    else expect(a.requests.length).toBeGreaterThan(0);
    expect(a.store.loadSessionCostBreakdown(a.root.sessionId).totalCostMicrocents).toBe(
      left.inspect().microcents,
    );
    const [entry] = reader.list();
    if (!entry) throw Error('Missing persistent header.');
    const report = reader.inspect(entry.key);
    expect(report.report.supported).toBe(0);
    expect(report.cost).toBe(left.inspect().microcents);
    expect(report.report.results[0]?.state).toBe(fault === 'begin' ? 'unstarted' : 'pending');
    const notice = 'Storage failed. Check Saved reviews and /cost.';
    if (fault === 'capture') {
      await vi.waitFor(() => expect(r.notifications.getSnapshot().current?.text).toBe(notice), {
        timeout: 2500,
      });
    }
    await vi.waitFor(() => expect(host.current).toBeUndefined(), { timeout: 3500 });
    expect(releaseRow(host)).toMatchObject({
      label: 'Release review · storage failed',
      detail: 'Check Saved reviews and /cost',
    });
    host.review();
    expect(releaseRow(host).label).toContain('storage failed');
  },
);

it('retires unused check reservations and renews only the selected check at sixteen seconds', async () => {
  const { preview, policy, requests, root, store } = await rig(
    2,
    false,
    (s, c) => s === 0 && c === 1,
  );
  policy.failRecheck = true;
  const run = preview.confirm(preview.view);
  if (!run) throw Error();
  cleanups.push(() => run.close());
  await run.done;
  const status = run.inspect();
  expect(status).toMatchObject({
    attempts: 19,
    verified: 18,
    remainingExposure: 0,
    unassigned: 0,
    canRepair: true,
  });
  expect(releaseProgress(status)).toMatchObject({ needed: 1, spare: 0 });
  const offer = run.repair();
  if (!offer) throw Error();
  expect(offer).toMatchObject({ pending: 1, required: 20, occurrence: 2 });
  policy.time += status.remainingMs - 16000;
  expect(run.approve(offer, offer.required)).toBe(true);
  await run.done;
  expect(requests).toHaveLength(40);
  expect(run.inspect()).toMatchObject({
    complete: true,
    attempts: 20,
    verified: 19,
    remainingExposure: 0,
  });
  expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(
    run.inspect().microcents,
  );
});
it('refuses a serial replacement and recheck with only sixteen seconds left', async () => {
  const { preview, policy, requests } = await rig(2, true);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing readers');
  cleanups.push(() => run.close());
  await run.done;
  const repair = run.repair();
  if (!repair) throw Error('Missing repair');
  expect(run.inspect().repairBefore).toBe(repair.expires - 20000);
  policy.time += run.inspect().remainingMs - 16000;
  expect(run.approve(repair, repair.required)).toBe(false);
  expect(run.repair()).toBeUndefined();
  expect(releaseProgress(run.inspect()).next).toBe('Too late for a replacement');
  await run.done;
  expect(requests).toHaveLength(38);
});
it('retires a reviewed host offer when its current reader allowance changes', async () => {
  const { context, owner, plan, pages, requests } = await rig(2);
  let allowance = 10000;
  const host = new ReleaseHost({ ...context, readReaderMs: () => allowance }, () =>
    releaseInput(plan, owner, {}, pages),
  );
  cleanups.push(() => host.close());
  const review = host.review();
  if (!review) throw Error('No review');
  expect(host.currentView(review)).toBe(true);
  allowance = 8000;
  expect(host.currentView(review)).toBe(false);
  expect(host.confirm(review)).toBeUndefined();
  expect(requests).toHaveLength(0);
});
it('uses one frozen reader allowance for scheduling, confirmation and selective repair', async () => {
  const { context, input, requests, preview, policy } = await rig(2, true);
  expect(preview.view.readerMs).toBe(5000);
  for (const readerMs of [0, 4999, 5000.5, NaN, Infinity, 10001]) {
    expect(reviewRelease({ ...context, readReaderMs: () => readerMs }, input)).toBeUndefined();
  }
  let readerMs = 10000;
  const host = { ...context, readReaderMs: () => readerMs };
  const stale = reviewRelease(host, input);
  if (!stale) throw Error('Missing reviewed allowance');
  readerMs = 8000;
  expect(stale.confirm(stale.view)).toBeUndefined();
  expect(requests).toHaveLength(0);
  const offer = reviewRelease(host, input);
  if (!offer) throw Error('Missing confirmation');
  expect(offer.view.readerMs).toBe(8000);
  const run = offer.confirm(offer.view);
  if (!run) throw Error('No run');
  cleanups.push(() => run.close());
  await run.done;
  const repair = run.repair();
  if (!repair) throw Error('Missing repair');
  expect(run.inspect().repairBefore).toBe(repair.expires - 26000);
  policy.time += run.inspect().remainingMs - 25000;
  expect(run.approve(repair, repair.required)).toBe(false);
  expect(requests).toHaveLength(38);
});
it.each([false, true])(
  'counts the elapsed reader wave only on the active clock (%s)',
  async (elapsed) => {
    const { context, input, requests, policy } = await rig(20);
    let wall = context.host.now();
    let monotonic = performance.now();
    const offer = reviewRelease(
      {
        ...context,
        host: { ...context.host, now: () => wall },
        readReaderMs: () => 5400,
      },
      input,
    );
    if (!offer) throw Error('Missing offer');
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    policy.onSend = () => {
      // 53 waves and close leave 3800 ms. Existing readers have
      // already used 4000 ms, leaving 1400 ms for their answers.
      if (requests.length === 1) {
        wall += 4000;
        if (elapsed) monotonic += 4000;
      }
      // Stop the short probe once one reader reaches its second handoff.
      if (requests.at(-1)?.messages.some((m) => m.role === 'tool')) wall += 300000;
    };
    try {
      const run = offer.confirm(offer.view);
      if (!run) throw Error('No readers');
      cleanups.push(() => run.close());
      await run.done;
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.some((r) => r.messages.some((m) => m.role === 'tool'))).toBe(elapsed);
      expect(run.inspect().complete).toBe(false);
    } finally {
      clock.mockRestore();
    }
  },
);
it('waits for a partial wave rather than spending elapsed time on a new reader', async () => {
  const { context, input, requests, policy, tree } = await rig(20);
  let wall = context.host.now();
  let measured = performance.now();
  const offer = reviewRelease(
    { ...context, host: { ...context.host, now: () => wall }, readReaderMs: () => 5400 },
    input,
  );
  if (!offer) throw Error('Missing offer');
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => measured);
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  policy.waitForRequest = async () => {
    await pending;
    return false;
  };
  expect(tree.admit()).toBe(true);
  const run = offer.confirm(offer.view);
  if (!run) throw Error('No readers');
  cleanups.push(() => run.close());
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    wall += 4000;
    measured += 4000;
    tree.release();
    run.hold('starts', true);
    run.hold('starts', false);
    await new Promise<void>((r) => setImmediate(r));
    await new Promise<void>((r) => setImmediate(r));
    expect(run.inspect().attempts).toBe(3);
    expect(run.inspect().pendingReaders.map((r) => r.stopping)).toEqual([false, false, false]);
  } finally {
    wall += 300000;
    release();
    await run.done;
    clock.mockRestore();
  }
});
it('keeps sibling time across settlement before the tree slot is released', async () => {
  const { context, input, requests, policy } = await rig(1);
  // The inspection inside settle must share its wall-clock tick with
  // the remainder of that synchronous settlement.
  const wall = context.host.now();
  const preview = reviewRelease({ ...context, host: { ...context.host, now: () => wall } }, input);
  if (!preview) throw Error('Missing offer');
  let measured = performance.now();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => measured);
  let release = () => {};
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  policy.waitForRequest = async (n) => {
    if (n > 2) await barrier;
    return false;
  };
  const run = preview.confirm(preview.view);
  if (!run) throw Error('No run');
  cleanups.push(() => run.close());
  const spy = vi.spyOn(ReleaseBook.prototype, 'settle');
  let during: number | undefined;
  try {
    // One source has finished. Four comparisons are now in flight.
    await vi.waitFor(() => expect(requests).toHaveLength(6));
    spy.mockImplementationOnce(function (this: ReleaseBook, ...args) {
      spy.mockRestore();
      const result = this.settle(...args);
      during = run.inspect().resumeBefore;
      return result;
    });
    measured += 2000;
    const before = run.inspect().resumeBefore;
    release();
    await run.done;
    expect(during).toBe(before);
    expect(run.inspect()).toMatchObject({
      attempts: 10,
      verified: 10,
      complete: true,
      reason: undefined,
    });
  } finally {
    release();
    spy.mockRestore();
    clock.mockRestore();
  }
});
it('checks elapsed time at dispatch even before a delayed expiry timer fires', async () => {
  const { preview, policy, requests } = await rig(2);
  const real = performance.now.bind(performance);
  let shift = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => real() + shift);
  policy.onSend = () => {
    shift += 6000;
  };
  try {
    const run = preview.confirm(preview.view);
    if (!run) throw Error('No readers');
    cleanups.push(() => run.close());
    await run.done;
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests)
      expect(request.messages.some((item) => item.role === 'tool')).toBe(false);
    expect(run.inspect().complete).toBe(false);
  } finally {
    clock.mockRestore();
  }
});
it('pins both ends of the flexible reader range at approval', async () => {
  const { context, input, requests } = await rig(1);
  const readReaderMs = () => 6000;
  for (const value of [0, 5999, 6000.5, 10001, NaN, Infinity]) {
    expect(
      reviewRelease({ ...context, readReaderMs, readReaderCeilingMs: () => value }, input),
    ).toBeUndefined();
  }
  let upper = 10000;
  const offered = reviewRelease(
    { ...context, readReaderMs, readReaderCeilingMs: () => upper },
    input,
  );
  if (!offered) throw Error('Missing timed offer');
  expect(offered.view).toMatchObject({ readerMs: 6000, readerCeilingMs: 10000 });
  upper = 9000;
  expect(offered.current()).toBe(false);
  expect(offered.confirm(offered.view)).toBeUndefined();
  expect(requests).toHaveLength(0);
});
it.each([false, true])(
  'allocates a reviewed margin only at claim (flexible=%s)',
  async (flexible) => {
    const { context, input, requests, policy } = await rig(1);
    let monotonic = performance.now();
    let wall = context.host.now();
    const offer = reviewRelease(
      {
        ...context,
        host: { ...context.host, now: () => wall },
        readReaderCeilingMs: () => (flexible ? 10000 : undefined),
      },
      input,
    );
    if (!offer) throw Error('Missing timed offer');
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    policy.onSend = () => {
      if (requests.length === 1) {
        monotonic += 6200;
        wall += 6200;
      }
    };
    try {
      const run = offer.confirm(offer.view);
      if (!run) throw Error('Missing run');
      cleanups.push(() => run.close());
      await run.done;
      expect(requests.some((r) => r.messages.some((m) => m.role === 'tool'))).toBe(flexible);
      expect(run.inspect().complete).toBe(flexible);
      if (flexible) expect(requests).toHaveLength(20);
    } finally {
      clock.mockRestore();
    }
  },
);
it.each([5000, 10000])(
  'rejects a late second answer without dropping paid observations (%i ms)',
  async (limit) => {
    const { context, input, policy, requests } = await rig(1);
    // Subtracting these fractional starts from their deadline rounds down.
    let monotonic = limit === 5000 ? 3192.013 : 6384.007;
    let wall = context.host.now();
    const offer = reviewRelease(
      { ...context, host: { ...context.host, now: () => wall }, readReaderCeilingMs: () => limit },
      input,
    );
    if (!offer) throw Error('Missing timed offer');
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    policy.onSend = () => {
      if (requests.length === 2) {
        monotonic += limit;
        wall += limit;
      }
    };
    try {
      const run = offer.confirm(offer.view);
      if (!run) throw Error('Missing run');
      cleanups.push(() => run.close());
      await run.done;
      const state = run.inspect();
      expect(state.complete).toBe(false);
      expect(state.verified).toBe(0);
      expect(state.requests).toBe(2);
      expect(state.reads).toBe(5);
      expect(state.microcents).toBeGreaterThan(0);
      expect(run.timing(1)).toContainEqual(
        expect.objectContaining({ phase: 'claimed', allowanceMs: limit }),
      );
      expect(releaseAttempt(state, 1, run.timing(1))?.join(' ')).toContain(
        'claimed · active limit ' + limit + ' ms',
      );
      expect(run.timing(1).map((t) => t.phase)).toContain('reader timeout');
      expect(run.timing(1).map((t) => t.phase)).not.toContain('return captured');
      expect(state.history[0]?.state).toBe('disputed');
    } finally {
      clock.mockRestore();
    }
  },
);
it('reports a lost time window at confirmation without attributing it to money', async () => {
  const { context, input, requests } = await rig(20);
  const refused = vi.fn();
  const now = Date.now();
  const clock = vi.fn(() => now);
  const offer = reviewRelease(
    { ...context, host: { ...context.host, now: clock }, readReaderMs: () => 5471, refused },
    input,
  );
  if (!offer) throw Error('No offer');
  clock.mockReturnValueOnce(now).mockReturnValue(now + 37);
  expect(offer.confirm(offer.view)).toBeUndefined();
  expect(refused).toHaveBeenCalledExactlyOnceWith('time');
  expect(requests).toHaveLength(0);
});
it('refuses a pilot reader allowance that cannot fit the entire group', async () => {
  const { context, input, requests } = await rig(20);
  const refused = vi.fn();
  expect(
    reviewRelease({ ...context, readReaderMs: () => 5471, refused }, input)?.view.readerMs,
  ).toBe(5471);
  expect(reviewRelease({ ...context, readReaderMs: () => 5472, refused }, input)).toBeUndefined();
  expect(refused).toHaveBeenCalledExactlyOnceWith('time');
  expect(requests).toHaveLength(0);
});

it('does not start a waiting release too late to close', async () => {
  const { preview, policy, requests } = await rig(2);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing readers');
  cleanups.push(() => run.close());
  run.hold('starts', true);
  policy.time += run.inspect().remainingMs - 1000;
  run.hold('starts', false);
  await run.done;
  expect(requests).toHaveLength(0);
});
it.each(['stop', 'reverse'] as const)(
  'preserves unrelated durable work during delayed construction · %s',
  async (mode) => {
    const { context, input, client, root, requests } = await rig(2);
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: context.host.now,
    };
    const reader = recoveryHistory(client.db, access);
    let resume = () => {};
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let first = true;
    const delayed: ReleaseContext = {
      ...context,
      storage: { db: client.db, access },
      host: {
        ...context.host,
        buildSession: async (options) => {
          if (first) {
            first = false;
            await gate;
          }
          return context.host.buildSession(options);
        },
      },
    };
    const preview = reviewRelease(delayed, input);
    if (!preview) throw Error('Missing offer');
    const run = preview.confirm(preview.view, preview.view.storage);
    if (!run) throw Error('Missing readers');
    cleanups.push(() => run.close());
    try {
      await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0), { timeout: 3000 });
      if (mode === 'stop') expect(run.branch('s0', 'stopped')).toBe(true);
    } finally {
      resume();
    }
    await run.done;
    expect(run.inspect()).toMatchObject({
      storageFailed: false,
      verified: mode === 'stop' ? 10 : 20,
    });
    const [entry] = reader.list();
    if (!entry) throw Error('Missing history');
    const view = reader.inspect(entry.key);
    expect(view.evidence(10)?.attempt).toBe(2);
    if (mode === 'reverse') expect(view.evidence(1)?.attempt).toBe(1);
    expect(requests).toHaveLength(mode === 'stop' ? 20 : 40);
  },
);
it.each([4, 12])(
  'preserves completed independent checks after removing unrelated position %i',
  async (position) => {
    const { context, input, client, root, requests } = await rig(
      2,
      false,
      (s, n) => s === 0 && n <= 2,
    );
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: context.host.now,
    };
    const reader = recoveryHistory(client.db, access);
    const preview = reviewRelease({ ...context, storage: { db: client.db, access } }, input);
    if (!preview) throw Error();
    const run = preview.confirm(preview.view, preview.view.storage);
    if (!run) throw Error();
    await run.done;
    await run.close();
    const [entry] = reader.list();
    if (!entry) throw Error();
    const before = reader.inspect(entry.key);
    expect(before.report.supported).toBe(20);
    const affected = before.affected(position);
    expect(affected).toEqual([position]);
    expect(reader.remove(entry.key, before.revision, affected, () => true)).toBe(true);
    const after = reader.inspect(entry.key);
    expect(after.report).toMatchObject({ supported: 19, complete: false, unchecked: [] });
    expect(after.evidence(19)).toBeDefined();
    expect(after.evidence(20)).toBeDefined();
    expect(requests).toHaveLength(40);
  },
);

it.each(['held', 'completed'])(
  'honors a second connection removing a %s saved release',
  async (state) => {
    const { context, input, client, root, requests } = await rig(2);
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: context.host.now,
    };
    const preview = reviewRelease({ ...context, storage: { db: client.db, access } }, input);
    if (!preview) throw Error();
    const run = preview.confirm(preview.view, preview.view.storage);
    if (!run) throw Error();
    cleanups.push(() => run.close());
    if (state === 'held') run.hold('spending', true);
    else await run.done;
    const other = createClient(client.path);
    try {
      const reader = recoveryHistory(other.db, access);
      const [entry] = reader.list();
      if (!entry) throw Error();
      const view = reader.inspect(entry.key);
      expect(reader.remove(entry.key, view.revision, undefined, () => true)).toBe(true);
    } finally {
      other.sqlite.close();
    }
    run.hold('spending', false);
    await run.done;
    expect(run.evidence(1)).toBeUndefined();
    expect(run.inspect()).toMatchObject({ reason: 'withdrawn', verified: 0, history: [] });
    expect(requests).toHaveLength(state === 'held' ? 0 : 40);
  },
);
it('bounds visible shutdown while the original host still owns a delayed reader', async () => {
  const { context, input, tree, requests } = await rig(2);
  let resume = () => {};
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const host = new ReleaseHost(
    {
      ...context,
      host: {
        ...context.host,
        buildSession: async (options) => {
          await pending;
          return context.host.buildSession(options);
        },
      },
    },
    () => input,
  );
  const view = host.review();
  if (!view) throw Error();
  const run = host.confirm(view);
  if (!run) throw Error();
  try {
    await vi.waitFor(() => expect(tree.active).toBeGreaterThan(0));
    expect(await host.close()).toMatchObject({ kind: 'abandoned', runId: run.operation });
    expect(tree.active).toBeGreaterThan(0);
  } finally {
    resume();
    await run.done;
    await host.close();
  }
  expect(tree.active).toBe(0);
  expect(requests).toHaveLength(0);
}, 10000);

it('never spends the answer reservation retrying the read request', async () => {
  const { policy, preview, requests, root, store } = await rig(1);
  policy.transport = true;
  const run = preview.confirm(preview.view);
  if (!run) throw Error();
  cleanups.push(() => run.close());
  await run.done;
  expect(requests).toHaveLength(1);
  expect(run.inspect()).toMatchObject({
    requests: 1,
    verified: 0,
    reads: 0,
    microcents: store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents,
  });
});

it('withdraws live results when only the producing reader is no longer allowed', async () => {
  const { preview, policy } = await rig(1);
  const run = preview.confirm(preview.view);
  if (!run) throw Error();
  cleanups.push(() => run.close());
  await run.done;
  expect(run.evidence(1)).toBeDefined();
  policy.reader = false;
  expect(run.evidence(1)).toBeUndefined();
  policy.reader = true;
  expect(run.inspect()).toMatchObject({ reason: 'withdrawn', verified: 0, history: [] });
});

it('leaves the root free after a configuration getter fails at confirmation', async () => {
  const { context, input, requests } = await rig(1);
  let changed = false;
  const preview = reviewRelease(
    {
      ...context,
      host: {
        ...context.host,
        get chat() {
          if (changed) throw Error('configuration unavailable');
          return context.host.chat;
        },
      },
    },
    input,
  );
  if (!preview) throw Error();
  changed = true;
  expect(preview.confirm(preview.view)).toBeUndefined();
  expect(requests).toHaveLength(0);
  const fresh = reviewRelease(context, input);
  if (!fresh) throw Error();
  const run = fresh.confirm(fresh.view);
  if (!run) throw Error();
  await run.close();
});

it('stops a fresh release from spending when uncertainty arises after preview', async () => {
  const { context, input, requests } = await rig(1);
  const parent = context.host.parentUsage;
  if (!parent) throw Error('Missing parent');
  const usageStop = new UsageStop(() => ({
    unverified: false,
    unknownCalls: 0,
    pendingInvocations: 0,
  }));
  const guarded = { ...context, host: { ...context.host, parentUsage: { ...parent, usageStop } } };
  const offer = reviewRelease(guarded, input);
  if (!offer) throw Error('Missing preview');
  expect(offer.current()).toBe(true);
  usageStop.hold();
  expect(offer.current()).toBe(false);
  expect(offer.confirm(offer.view)).toBeUndefined();
  expect(reviewRelease(guarded, input)).toBeUndefined();
  const capture = vi.fn(() => input);
  const blocked = new ReleaseHost(guarded, capture);
  cleanups.push(() => blocked.close());
  expect(blocked.review()).toBeUndefined();
  expect(blocked.usageNotice).toContain('/cost');
  expect(capture).not.toHaveBeenCalled();
  expect(requests).toHaveLength(0);
});

it('preserves receipts already in flight when an unrelated worker stops spending', async () => {
  const { context, input, requests, policy, tree } = await rig(1);
  const parent = context.host.parentUsage;
  if (!parent) throw Error('Missing parent');
  const usageStop = new UsageStop(() => ({
    unverified: false,
    unknownCalls: 0,
    pendingInvocations: 0,
  }));
  policy.toolOnly = true;
  policy.onSend = () => {
    if (requests.length === 2) usageStop.hold();
  };
  const offer = reviewRelease(
    { ...context, host: { ...context.host, parentUsage: { ...parent, usageStop } } },
    input,
  );
  const run = offer?.confirm(offer.view);
  if (!run) throw Error('Missing review');
  cleanups.push(() => run.close());
  await run.done;
  expect(requests).toHaveLength(2);
  expect(run.inspect()).toMatchObject({ requests: 2, unknownExposure: false, running: 0 });
  expect(tree.active).toBe(0);
  expect(run.timing(1).filter((item) => item.phase === 'receiving')).toHaveLength(2);
  expect(run.timing(1).map((item) => item.phase)).not.toContain('cancel requested');
  expect(run.timing(1).map((item) => item.phase)).toEqual(
    expect.arrayContaining([
      'group queued',
      'claimed',
      'return captured',
      'released',
      'group published',
    ]),
  );
});

it('waits for a sent release sibling when the first reader loses usage', async () => {
  const { preview, requests, policy, tree } = await rig(2);
  let first = () => {};
  let second = () => {};
  const opening = new Promise<void>((resolve) => {
    first = resolve;
  });
  const receiving = new Promise<void>((resolve) => {
    second = resolve;
  });
  policy.waitForRequest = async (n) => {
    if (n === 1) {
      await opening;
      return true;
    }
    if (n === 2) {
      first();
      await receiving;
    }
    return false;
  };
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing review');
  cleanups.push(() => run.close());
  try {
    await vi.waitFor(() => expect(run.inspect().unknownExposure).toBe(true), { timeout: 3000 });
    expect(requests).toHaveLength(2);
    expect(run.timing(2).map((item) => item.phase)).not.toContain('cancel requested');
  } finally {
    first();
    second();
  }
  await run.done;
  expect(run.inspect().requests).toBe(2);
  expect(run.inspect().microcents).toBeGreaterThan(0);
  expect(run.timing(2).map((item) => item.phase)).toContain('accounting');
  expect(requests).toHaveLength(2);
  expect(tree.active).toBe(0);
});

it('keeps an unpriced dispatch distinct from zero requests before the final join', async () => {
  const { context, input, requests, policy } = await rig(1);
  policy.missingUsage = true;
  const relinquish = vi.fn(() => input.release());
  let closing: Promise<void> | undefined;
  let release = () => {};
  const join = new Promise<void>((resolve) => {
    release = resolve;
  });
  const host = new ReleaseHost(
    {
      ...context,
      host: {
        ...context.host,
        buildSession: async (options) => {
          const child = await context.host.buildSession(options);
          return {
            ...child,
            whenHostSafeToClose: async () => {
              await child.whenHostSafeToClose();
              await join;
            },
          };
        },
      },
    },
    () => ({ ...input, release: relinquish }),
  );
  cleanups.push(() => host.close());
  const view = host.review();
  const run = view && host.confirm(view);
  if (!run) throw Error('Missing launch');
  try {
    await vi.waitFor(() => expect(run.inspect().unknownExposure).toBe(true), { timeout: 3000 });
    expect(requests).toHaveLength(1);
    const status = run.inspect();
    expect(status).toMatchObject({ running: 1, requests: 0, busy: true });
    await vi.waitFor(() =>
      expect(run.inspect().pendingReaders).toMatchObject([
        { assignment: 1, phase: 'joining', stopping: true },
      ]),
    );
    const trace = run.timing(1);
    expect(structuredClone(status)).toEqual(status);
    expect(trace.map((item) => item.phase)).toEqual(
      expect.arrayContaining([
        'claimed',
        'building',
        'registered',
        'admission',
        'invoked',
        'cancel requested',
        'joining',
      ]),
    );
    expect(trace.at(-1)?.phase).toBe('joining');
    expect(trace.every(({ at }, index) => at >= (trace[index - 1]?.at ?? 0))).toBe(true);
    expect(releaseAttempt(run.inspect(), 1, trace)?.join(' ')).toContain('ms · joining');
    expect(releaseProgress(run.inspect()).detail.join(' ')).toContain('stop requested · joining');
    expect(releaseProgress(status).summary[0]?.detail).toBe('Recorded calls 0');
    expect(releaseProgress(status).detail.join(' ')).toContain(
      '0 calls recorded · settlement uncertain',
    );
    expect(releaseRow(host).label).toContain('cost uncertain');
    policy.time = 300000;
    await vi.waitFor(() => expect(host.expired).toBeDefined(), { timeout: 3000 });
    expect(host.review()).toBeUndefined();
    expect(releaseRow(host).detail).toContain('Closing');
    expect(host.dismiss(run)).toBe(host.dismiss(run));
    closing = host.close().then((result) => {
      expect(result).toBeUndefined();
    });
    expect(host.review()).toBeUndefined();
    expect(relinquish).not.toHaveBeenCalled();
  } finally {
    release();
  }
  await run.done;
  await vi.waitFor(() => expect(host.current).toBeUndefined());
  await closing;
  expect(relinquish).toHaveBeenCalledTimes(1);
  expect(releaseRow(host).detail).toContain('provider usage');
  expect(
    run
      .timing(1)
      .map((item) => item.phase)
      .slice(-5),
  ).toEqual(['joined', 'closing', 'settling', 'released', 'group published']);
  expect(requests).toHaveLength(1);
});

it.each(['join', 'mcp', 'store', 'stopped'])(
  'retains known charges and shows uncertainty after a failed %s teardown',
  async (mode) => {
    const { context, input, requests, store, root } = await rig(1);
    let stopReader = () => {};
    const preview = reviewRelease(
      {
        ...context,
        host: {
          ...context.host,
          buildSession: async (options) => {
            const child = await context.host.buildSession(options);
            return {
              ...child,
              whenHostSafeToClose: async () => {
                await child.whenHostSafeToClose();
                if (mode === 'stopped') stopReader();
                if (mode === 'join' || mode === 'stopped') throw Error('Join failed');
              },
              closeMcp: async () => {
                await child.closeMcp?.();
                if (mode === 'mcp') throw Error('MCP close failed');
              },
              closeOutputStore: async () => {
                await child.closeOutputStore?.();
                if (mode === 'store') throw Error('Store close failed');
              },
            };
          },
        },
      },
      input,
    );
    if (!preview) throw Error();
    const run = preview.confirm(preview.view);
    if (!run) throw Error();
    stopReader = () => run.stop();
    cleanups.push(() => run.close());
    await run.done;
    expect(requests).toHaveLength(2);
    const cost = store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents;
    expect(cost).toBeGreaterThan(0);
    const s = run.inspect();
    expect(s).toMatchObject({
      reason: mode === 'stopped' ? 'stopped' : 'uncertain',
      verified: 0,
      requests: 2,
      reads: 5,
      microcents: cost,
    });
    expect(releaseProgress(s).summary[0]?.label).toContain('unknown exposure');
    expect(releaseProgress(s).summary[0]?.detail).toBe('Recorded calls 2');
    expect(releaseProgress(s).detail.join(' ')).toContain(
      '2 calls recorded · settlement uncertain',
    );
    expect(releaseAttempt(s, 1)?.join(' ')).toContain('unknown exposure');
  },
);

it.each(['exit', 'withdraw', 'expire', 'reader', 'pending', 'replacement'])(
  'fences delayed captures on %s while joining the root ledger',
  async (mode) => {
    const { context, input, requests, client, root, store, policy } = await rig(1);
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: context.host.now,
    };
    const reader = recoveryHistory(client.db, access);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const replacement = mode === 'replacement';
    const recheck = mode === 'pending' || replacement;
    const expected = replacement ? 11 : recheck ? 10 : 1;
    policy.failRecheck = replacement;
    let reached = false;
    const preview = reviewRelease(
      {
        ...context,
        storage: { db: client.db, access },
        host: {
          ...context.host,
          buildSession: async (options) => {
            const child = await context.host.buildSession(options);
            return {
              ...child,
              whenHostSafeToClose: async () => {
                await child.whenHostSafeToClose();
                if (requests.length === expected * 2) {
                  reached = true;
                  await gate;
                }
              },
            };
          },
        },
      },
      input,
    );
    if (!preview) throw Error();
    const run = preview.confirm(preview.view, preview.view.storage);
    if (!run) throw Error();
    cleanups.push(() => run.close());
    let closing: Promise<void> | undefined;
    try {
      if (replacement) {
        await run.done;
        const repair = run.repair();
        if (!repair) throw Error('Expected recheck replacement');
        expect(run.approve(repair, 11)).toBe(true);
      }
      await vi.waitFor(() => expect(reached).toBe(true), { timeout: 3000 });
      const live = run.inspect();
      const acknowledged = store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents;
      expect(acknowledged).toBeGreaterThan(0);
      expect(live.microcents).toBe(acknowledged);
      expect(live.requests).toBe(expected * 2);
      expect(releaseProgress(live).summary[0]?.detail).toContain(expected * 2 + ' settled calls');
      if (mode === 'withdraw') policy.enabled = false;
      else if (mode === 'expire') policy.time += 300000;
      else if (mode === 'reader') policy.reader = false;
      else closing = run.close();
    } finally {
      release();
    }
    await closing;
    await run.done;
    const [entry] = reader.list();
    if (!entry) throw Error();
    const view = reader.inspect(entry.key);

    expect(requests).toHaveLength(expected * 2);
    expect(run.inspect().microcents).toBe(
      store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents,
    );
    expect(view.report.results[recheck ? 9 : 0]?.state).toBe('pending');
    expect(view.attempts).toBe(expected);
    expect(run.inspect().captured).toBe(expected - 1);
    if (recheck) {
      expect(view.affected(10)).toEqual([10]);
      expect(view.affected(3)).toEqual([3]);
      expect(view.affected(2)).toEqual(replacement ? [2, 10] : [2]);
      expect(reader.remove(entry.key, view.revision, view.affected(3), () => true)).toBe(true);
      const after = reader.inspect(entry.key);
      expect(after.report.supported).toBe(8);
      expect(after.attempts).toBe(expected);
      expect(after.evidence(2)).toBeDefined();
      if (replacement) {
        expect(() => reader.remove(entry.key, after.revision, [2], () => true)).toThrow();
        expect(reader.remove(entry.key, after.revision, after.affected(2), () => true)).toBe(true);
        const removed = reader.inspect(entry.key);
        expect(removed.report.results[9]?.state).toBe('withdrawn');
        expect(removed.attempts).toBe(11);
      }
    }
  },
  10000,
);

it.each(
  (['home', 'chat'] as const).flatMap((origin) =>
    [
      'discard during replacement',
      'stop after section drains',
      'stop after completion',
      'stop after gap',
      'stop during replacement',
      'long sections',
      'drained first section',
      'summary',
      'cost',
      'stop',
      'stop/s0',
      'read/1',
      'starts',
      'spending',
      'pause/s0',
    ].map((id) => ({ origin, id })),
  ),
)(
  'keeps the displayed release action stable during live refreshes · $origin $id',
  async ({ origin, id }) => {
    const discard = id === 'discard during replacement';
    const delayed = discard || id.startsWith('stop ');
    const sectionStop = id === 'stop after section drains';
    const drained = id === 'drained first section';
    const target = drained
      ? 'pause/s0'
      : sectionStop
        ? 'stop/s1'
        : discard
          ? 'discard'
          : delayed
            ? 'stop'
            : id;
    const long = ['a', 'b'].map((suffix) => 'section_' + 'x'.repeat(87) + suffix);
    const { context, input, tree, owner } = await rig(
      2,
      delayed && id !== 'stop after completion',
      undefined,
      false,
      id === 'long sections' ? long : undefined,
    );
    let resume = () => {};
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const host = new ReleaseHost(
      {
        ...context,
        host: {
          ...context.host,
          buildSession: async (options) => {
            await gate;
            return context.host.buildSession(options);
          },
        },
      },
      () => input,
    );
    const view = host.review();
    if (!view) throw Error();
    const active = host.confirm(view);
    if (!active) throw Error();
    const r = reportRig();
    r.host.bindPageRows(() => 8);
    const show = () => {
      r.show();
      r.clock.advance(1200);
    };
    const offset = () => r.host.getSnapshot().frame?.steps[2]?.offset;
    try {
      await vi.waitFor(() => expect(tree.active).toBe(2));
      if (drained) expect(active.branch('s1', 'paused')).toBe(true);
      if (sectionStop) expect(active.branch('s0', 'paused')).toBe(true);
      if (discard) {
        resume();
        await active.done;
      }
      if (id === 'long sections')
        for (const section of long) expect(active.branch(section, 'paused')).toBe(true);
      let refresh = () => {};
      vi.spyOn(host, 'subscribe').mockImplementation((listener) => {
        refresh = listener;
        return () => true;
      });
      const parent = r.host.openForUser({
        id: 'activity',
        title: 'Activity',
        origin,
        steps: [
          {
            name: 'Review',
            content: { kind: 'list', rows: [{ id: 'release', label: 'Release' }] },
          },
        ],
      });
      if (!parent.opened) throw Error();
      show();
      openRelease(parent.context, origin, host, () => true);
      show();
      if (id === 'long sections') {
        for (const [index, section] of long.entries()) {
          for (let i = 0; i < 24; i++) {
            const next = r.host.getSnapshot().frame;
            if (next && highlightedRow(next)?.id === 'resume/' + section) break;
            r.press('', { downArrow: true });
          }
          show();
          const shown = r.host.getSnapshot().frame;
          if (!shown) throw Error();
          expect(highlightedRow(shown)?.id).toBe('resume/' + section);
          for (const renderer of ['inline', 'alt'] as const)
            expect(
              popupBoxOf(shown, { renderer, color: false, size: { cols: 80, rows: 24 } }).rows.join(
                ' ',
              ),
            ).toContain('Resume #' + (index + 1));
        }
        r.press('', { return: true });
        expect(active.inspect().sections.map((row) => row.state)).toEqual(['paused', 'active']);
        return;
      }
      for (let i = 0; i < 24; i++) {
        const frame = r.host.getSnapshot().frame;
        if (frame && highlightedRow(frame)?.id === target) break;
        r.press('', { downArrow: true });
      }
      const frame = r.host.getSnapshot().frame;
      expect(frame && highlightedRow(frame)?.id).toBe(target);
      show();
      if (drained) {
        resume();
        await vi.waitFor(() => expect(active.inspect().sections[0]?.pending).toBe(false), {
          timeout: 5000,
        });
        refresh();
        show();
        r.press('', { return: true });
        expect(active.inspect().sections[1]?.state).toBe('paused');
        return;
      }
      r.press('', { return: true });
      if (id === 'starts' || id === 'spending' || id === 'pause/s0') {
        const held = () =>
          id === 'starts'
            ? active.inspect().startsHeld
            : id === 'spending'
              ? active.inspect().spendingHeld
              : active.inspect().sections[0]?.state === 'paused';
        expect(held()).toBe(true);
        for (let repeat = 0; repeat < 5; repeat++) {
          r.show();
          r.clock.advance(350);
          r.press('', { return: true });
          expect(held()).toBe(true);
        }
        r.show();
        r.clock.advance(2300);
        r.press('', { return: true });
        expect(held()).toBe(false);
        return;
      }
      show();
      if (id === 'read/1') {
        expect(r.words()).toContain('Active reader');
        resume();
        await active.done;
        refresh();
        expect(r.words()).toContain('s0-c0-m0@v1');
        expect(r.words()).not.toContain('Active reader');
        const allowed = owner.canRead;
        vi.spyOn(owner, 'canRead').mockImplementation(
          (path, version, actor) =>
            !('assignment' in actor && actor.assignment === 1) && allowed(path, version, actor),
        );
        expect(r.host.getSnapshot().frame).toBeUndefined();
        expect(active.evidence(2)).toBeDefined();
        refresh();
        expect(r.words()).not.toContain('s0-c0-m0@v1');
      } else if (discard || id.startsWith('stop')) {
        r.press('', { return: true });
        // The renderer acknowledges each new frame once.
        r.show();
        for (let i = 0; i < 22; i++) {
          const shown = r.host.getSnapshot();
          r.clock.advance(100);
          refresh();
          if (shown !== r.host.getSnapshot()) r.show();
        }
        if (sectionStop) {
          resume();
          await vi.waitFor(() => expect(active.inspect().checked).toEqual(['s1-c2']), {
            timeout: 5000,
          });
          refresh();
          r.press('y', { ctrl: true });
          expect(active.inspect().sections[1]?.state).toBe('active');
          const content = r.host.getSnapshot().frame?.steps[1]?.content;
          if (content?.kind !== 'list') throw Error('Missing dashboard');
          expect(content.rows.map((row) => row.id)).not.toContain('stop/s1');
          expect(content.rows.map((row) => row.id)).not.toContain('pause/s1');
          expect(active.branch('s0', 'active')).toBe(true);
          await active.done;
          expect(active.inspect()).toMatchObject({ canRepair: true, verified: 18, requests: 38 });
          expect(active.repair()).toMatchObject({ pending: 2 });
          return;
        }
        if (delayed) {
          resume();
          await active.done;
          if (discard || id === 'stop during replacement') {
            const offer = active.repair();
            if (!offer || !active.approve(offer, offer.required)) throw Error('Missing repair');
            expect(active.inspect().busy).toBe(true);
          }
          refresh();
          r.press('y', { ctrl: true });
          await active.done;
          expect(host.current).toBe(active);
          const gap = id === 'stop after gap';
          expect(active.inspect()).toMatchObject({
            reason: undefined,
            complete: !gap,
            canRepair: gap,
            verified: gap ? 18 : 20,
          });
          return;
        }
        r.press('y', { ctrl: true });
        if (id === 'stop') expect(active.inspect().reason).toBe('stopped');
        else expect(active.inspect().sections[0]?.state).toBe('stopped');
      } else {
        for (let i = 0; i < 4; i++) {
          r.press('', { downArrow: true });
          show();
        }
        const before = offset();
        expect(before).toBeGreaterThan(0);
        refresh();
        expect(offset()).toBe(before);
      }
    } finally {
      r.host.dispose();
      resume();
      await host.close();
    }
  },
);

it.each(['starts', 'spending', 'section'] as const)(
  'closes a fully verified release when the last sent answer settles under a %s hold',
  async (mode) => {
    const { context, input, requests, tree, policy } = await rig(1, false, () => false);
    const offer = reviewRelease(context, input);
    const run = offer?.confirm(offer.view);
    if (!run) throw Error('No release');
    cleanups.push(() => run.close());
    let held = false;
    policy.onSend = () => {
      if (requests.length === 18)
        held = mode === 'section' ? run.branch('s0', 'paused') : run.hold(mode, true);
    };
    await vi.waitFor(() => expect(run.inspect().complete).toBe(true), { timeout: 5000 });
    expect(held).toBe(true);
    await vi.waitFor(() => expect(run.inspect().busy).toBe(false), { timeout: 1000 });
    await run.done;
    expect(tree.active).toBe(0);
    expect(run.inspect()).toMatchObject({
      complete: true,
      remainingExposure: 0,
      reason: undefined,
    });
    expect(run.hold('spending', false)).toBe(false);
    expect(run.branch('s0', 'active')).toBe(false);
    expect(requests).toHaveLength(18);
  },
  10000,
);
it.each(['launch', 'repair'] as const)(
  'rejects the reviewed %s after an affordable sibling charge',
  async (phase) => {
    const { preview, root, requests, context, input } = await rig(2, true);
    const governor = root.governor;
    if (!governor) throw Error('No ledger');
    if (phase === 'launch') {
      governor.updateCost(1);
      expect(preview.confirm(preview.view)).toBeUndefined();
      expect(requests).toHaveLength(0);
    }
    const offer = reviewRelease(context, input);
    const run = offer?.confirm(offer.view);
    if (!run) throw Error('No release');
    cleanups.push(() => run.close());
    await run.done;
    const previous = run.repair();
    if (!previous) throw Error('No replacement');
    const before = requests.length;
    governor.updateCost(governor.realizedCostMicrocents + 50);
    expect(run.approve(previous, previous.required)).toBe(false);
    expect(requests).toHaveLength(before);
    const next = run.repair();
    if (!next) throw Error('No new proposal');
    expect(run.approve(next, next.required)).toBe(true);
    await run.done;
    expect(run.inspect().complete).toBe(true);
    expect(requests).toHaveLength(before + 4);
  },
  15000,
);

it('retains the paid sources when another charge removes budget headroom', async () => {
  const { preview, policy, requests, root } = await rig(2);
  if (!root.governor) throw Error('Missing ledger');
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing review');
  cleanups.push(() => run.close());
  policy.onSend = () => {
    if (requests.length === 1) run.hold('starts', true);
  };
  await vi.waitFor(() => expect(run.inspect()).toMatchObject({ running: 0, verified: 2 }), {
    timeout: 3000,
  });
  root.governor.updateCost(preview.view.cap);
  run.hold('starts', false);
  await run.done;
  expect(run.inspect()).toMatchObject({
    reason: 'stopped',
    budgetStopped: true,
    verified: 2,
    unknownExposure: false,
  });
  expect(requests).toHaveLength(4);
  expect(run.evidence(1)).toBeDefined();
  expect(run.evidence(2)).toBeDefined();
});
it('does not charge a factory refusal as an uncertain provider dispatch', async () => {
  const { context, input, requests } = await rig(1);
  const offer = reviewRelease(
    {
      ...context,
      host: {
        ...context.host,
        buildSession: () => Promise.reject(Error('local refusal')),
      },
    },
    input,
  );
  const run = offer?.confirm(offer.view);
  if (!run) throw Error('Missing run');
  cleanups.push(() => run.close());
  await run.done;
  expect(requests).toHaveLength(0);
  expect(run.inspect()).toMatchObject({ unknownExposure: false, requests: 0, canRepair: true });
});
it('refuses saved consent if the parent changes after preview', async () => {
  const { context, input, client, root, requests } = await rig(1);
  if (!context.host.parentUsage) throw Error('Missing parent');
  const parent = { ...context.host.parentUsage };
  const access = {
    sessionId: root.sessionId,
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => true,
    policyRevision: () => 0,
    permits: () => true,
    now: context.host.now,
  };
  const owner = new ReleaseHost(
    {
      ...context,
      host: { ...context.host, parentUsage: parent },
      storage: { db: client.db, access },
    },
    () => input,
  );
  cleanups.push(() => owner.close());
  const view = owner.review(true);
  if (!view) throw Error('Missing preview');
  parent.sessionId = randomUUID();
  expect(owner.currentView(view)).toBe(false);
  expect(owner.confirm(view, view.storage)).toBeUndefined();
  expect(requests).toHaveLength(0);
});
it('binds the saved review reader to the opening chat for its full lifetime', async () => {
  const { context, root, client, input } = await rig(1);
  const other = randomUUID();
  createSessionUsageStore(client.db).createFreshSession({
    id: other,
    agentSlug: 'chat',
    context: { workingDir: context.host.cwd, fsScopeTier: 'project' },
    createdAt: '2026-12-30T00:00:00.000Z',
  });
  const access = {
    sessionId: root.sessionId,
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => true,
    policyRevision: () => 0,
    permits: () => true,
    now: context.host.now,
  };
  const storage = { db: client.db, access };
  const parent = context.host.parentUsage;
  if (!parent) throw Error('Missing parent');
  const host = { ...context.host, parentUsage: { ...parent } };
  const owner = new ReleaseHost({ ...context, host, storage }, () => input);
  cleanups.push(() => owner.close());
  const offer = owner.review(true);
  if (!offer) throw Error('No review');
  const { repeatQuestions } = await import('../authoring/repeat-question.js');
  expect(repeatQuestions(owner, undefined)).toEqual([]);
  owner.confirm(offer, offer.storage);
  expect(repeatQuestions(owner, undefined)).toEqual([]);
  await owner.current?.done;
  const [question] = repeatQuestions(owner, undefined);
  expect(question?.current()).toBe(true);
  expect(Object.keys(question ?? {}).sort()).toEqual(['current', 'source']);
  const bound = owner.storage;
  if (!bound) throw Error('Missing history');
  const history = recoveryHistory(bound.db, bound.access);
  const [entry] = history.list();
  if (!entry) throw Error('Missing entry');
  const review = history.inspect(entry.key);
  host.parentUsage.sessionId = other;
  const foreign = new ReleaseHost({ ...context, host, storage }, () => undefined);
  cleanups.push(() => foreign.close());
  expect(foreign.storage).toBeUndefined();
  expect(owner.storage).toBeUndefined();
  expect(() => history.page()).toThrow();
  expect(() => history.inspect(entry.key)).toThrow();
  expect(() => review.unchanged()).toThrow();
  expect(() => history.remove(entry.key, review.revision, undefined, () => true)).toThrow();
  expect(recoveryHistory(client.db, access).list()).toHaveLength(1);
  await owner.close();
  expect(question?.current()).toBe(false);
});

it('preserves active readers across a deliberate spending hold longer than the reader clock', async () => {
  const { preview, policy, requests, tree } = await rig(2);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing release');
  cleanups.push(() => run.close());
  policy.onSend = () => {
    if (requests.length === 1) run.hold('spending', true);
  };
  await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 3000 });
  await new Promise((resolve) => setTimeout(resolve, 5200));
  expect(requests).toHaveLength(1);
  expect(run.inspect()).toMatchObject({ spendingHeld: true, missing: [], running: 2 });
  expect(run.hold('spending', false)).toBe(true);
  await run.done;
  expect(run.inspect()).toMatchObject({ complete: true, verified: 20, requests: 40 });
  expect(tree.active).toBe(0);
}, 15000);

it.each(
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    (['alt', 'inline'] as const).map((renderer) => ({ surface, renderer })),
  ),
)(
  'opens a real release without regular workers at 80×24 in $surface $renderer',
  async ({ surface, renderer }) => {
    const { mountHostedChat, mountStandaloneChat } =
      await import('../render/tui/surface-matrix/chat-host.js');
    const { KEYS } = await import('../render/tui/surface-matrix/home-host.js');
    const { context, input, requests } = await rig(1);
    const release = new ReleaseHost(context, () => input);
    cleanups.push(() => release.close());
    const operator = { ...new WorkerProjection().operator, release };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      stop: () => false,
      result: operator.result,
    });
    const setup = { reports: { surface, activity } };
    const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, setup)
        : mountStandaloneChat(variant, setup);
    const press = async (key: string) => {
      m.skip(2300);
      m.key(key);
      await m.settle();
    };
    try {
      await m.settle();
      const view = release.review();
      if (!view) throw Error();
      const run = release.confirm(view);
      if (!run) throw Error();
      run.hold('starts', true);
      await vi.waitFor(() => expect(m.text()).toContain('Release review'), { timeout: 4000 });
      expect(m.text()).toContain('Ctrl+Down');
      await press('taslak');
      await press('\u001b[1;5B');
      await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('activity'));
      expect(m.text()).not.toContain('No delegated workers');
      await press(KEYS.enter);
      await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('release-review'));
      expect(m.text()).toContain('0/9 verified');
      for (let i = 0; i < 6; i++) {
        const frame = m.popupFrame();
        if (frame && highlightedRow(frame)?.id === 'stop') break;
        await press(KEYS.down);
      }
      await press(KEYS.enter);
      await vi.waitFor(() => expect(m.text()).toContain('Stop every outstanding reader'));
      await press(KEYS.enter);
      await press(KEYS.ctrlY);
      await vi.waitFor(() => expect(run.inspect().reason).toBe('stopped'));
      for (let i = 0; i < 4 && m.popupFrame(); i++) await press(KEYS.escape);
      await vi.waitFor(() => expect(m.text()).toContain('taslak'));
      expect(requests).toHaveLength(0);
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  20000,
);

it.each([true, false])(
  'retires a paused source without concealing the independent branch (manual stop %s)',
  async (manual) => {
    const { preview, policy, requests, owner } = await rig(2);
    const allowed = owner.canRead;
    let revoked = false;
    vi.spyOn(owner, 'canRead').mockImplementation(
      (path, version, actor) =>
        !(revoked && 'assignment' in actor && path.startsWith('s0-')) &&
        allowed(path, version, actor),
    );
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing run');
    cleanups.push(() => run.close());
    policy.onSend = () => {
      if (requests.length === 1) run.hold('starts', true);
    };
    await vi.waitFor(() => expect(run.inspect()).toMatchObject({ verified: 2, running: 0 }), {
      timeout: 3000,
    });
    expect(run.branch('s0', 'paused')).toBe(true);
    if (manual) expect(run.branch('s1', 'stopped')).toBe(true);
    revoked = true;
    expect(run.evidence(1)).toBeUndefined();
    run.hold('starts', false);
    await run.done;
    expect(run.evidence(1)).toBeUndefined();
    expect(run.evidence(2)).toBeDefined();
    expect(run.inspect()).toMatchObject({ reason: undefined, busy: false });
  },
  10000,
);
it('keeps an independent section after a source loses only its own grant', async () => {
  const { preview, policy, requests } = await rig(2);
  policy.denyInside = 1;
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing run');
  cleanups.push(() => run.close());
  await run.done;
  const status = run.inspect();
  expect(status).toMatchObject({ verified: 10, complete: false, unknownExposure: false });
  expect(status.history.every((row) => row.section === 's1')).toBe(true);
  expect(requests).toHaveLength(21);
  expect(run.evidence(1)).toBeUndefined();
  expect(run.evidence(2)?.lease.section).toBe('s1');
});
it.each([1, 2, 3])(
  'ends the release after one reader denial inside fifth read check %i',
  async (check) => {
    const { preview, requests, policy, input } = await rig(1);
    policy.throwOnDenial = check === 3;
    policy.denyInside = check;
    const run = preview.confirm(preview.view);
    if (!run) throw Error();
    cleanups.push(() => run.close());
    await run.done;
    expect(policy.denyOnFifth).toBe(0);
    expect(input.counts().logical).toBe(4);
    expect(requests).toHaveLength(1);
    expect(input.current()).toBe(true); // The originating inventory remains available.
    expect(run.inspect()).toMatchObject({ reason: 'withdrawn', verified: 0, canRepair: false });
  },
);

it.each(['enabled', 'policy', 'binding', 'connection', 'exception'])(
  'retires the approval on a transient %s denial inside the final tool read',
  async (grant) => {
    const { preview, policy, input, requests, tree } = await rig(1);
    policy.denyGrant = grant;
    const run = preview.confirm(preview.view);
    if (!run) throw Error();
    cleanups.push(() => run.close());
    await run.done;
    expect(input.counts().logical).toBe(4);
    expect(policy.checkGrant).toBe('');
    expect(requests).toHaveLength(1);
    expect(run.inspect()).toMatchObject({ reason: 'withdrawn', verified: 0, canRepair: false });
    expect(tree.active).toBe(0);
  },
);

it('handles an operator stop between fast batches before refilling every ready seat', async () => {
  const { preview, policy, requests, tree } = await rig(2);
  const run = preview.confirm(preview.view);
  if (!run) throw Error();
  cleanups.push(() => run.close());
  let settledAtStop = 0;
  let sendsAtStop = 0;
  const pressed = new Promise<void>((resolve) => {
    policy.onSend = () => {
      policy.onSend = () => {};
      setImmediate(() => {
        settledAtStop = run.inspect().verified;
        sendsAtStop = requests.length;
        run.stopRemaining(1);
        resolve();
      });
    };
  });
  await Promise.all([pressed, run.done]);
  expect(settledAtStop).toBeLessThan(20);
  expect(sendsAtStop).toBeGreaterThan(0);
  expect(sendsAtStop).toBeLessThan(40);
  expect(requests).toHaveLength(sendsAtStop);
  expect(tree.active).toBe(0);
  expect(run.inspect()).toMatchObject({ complete: false, reason: 'stopped' });
});

it('releases the popup owner even when a review expires on open', async () => {
  const { context, input, policy } = await rig(2);
  const host = new ReleaseHost(context, () => input);
  cleanups.push(() => host.close());
  const offer = host.review();
  if (!offer) throw Error('Missing offer');
  const run = host.confirm(offer);
  if (!run) throw Error('Missing run');
  const r = reportRig();
  cleanups.push(() => r.host.dispose());
  const parent = r.host.openForUser({
    id: 'activity',
    title: 'Activity',
    origin: 'home',
    steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
  });
  if (!parent.opened) throw Error('Missing parent');
  r.show();
  const subscribe = vi.spyOn(host, 'subscribe');
  try {
    policy.time += 300000;
    expect(run.inspect().remainingMs).toBe(0);
    openRelease(parent.context, 'home', host, () => true);
    expect(r.host.getSnapshot().depth).toBe(1);
    expect(subscribe).not.toHaveBeenCalled();
  } finally {
    subscribe.mockRestore();
  }
});

it('returns to the inspected attempt when another gap takes priority', async () => {
  const { context, input } = await rig(2);
  let release = () => {};
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const host = new ReleaseHost(context, () => ({
    ...input,
    scope: (lease, live) => {
      const original = input.scope(lease, live);
      const fs = original.host.fs;
      if (!fs) throw Error('Missing read scope');
      return {
        ...original,
        host: {
          ...original.host,
          fs: {
            ...fs,
            readFile: async (path, options, signal) => {
              if (path === 's0-c0-m4.json') await gate;
              if (path === 's0-c0-m4.json' || path === 's1-c0-m4.json')
                throw Error('Missing source');
              return fs.readFile(path, options, signal);
            },
          },
        },
      };
    },
  }));
  const r = reportRig();
  try {
    const offer = host.review();
    if (!offer) throw Error('Missing review');
    const run = host.confirm(offer);
    if (!run) throw Error('Missing run');
    await vi.waitFor(() => expect(run.inspect().missing).toHaveLength(1), { timeout: 6000 });
    const p = r.host.openForUser({
      id: 'activity',
      title: 'Activity',
      origin: 'home',
      steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
    });
    if (!p.opened) throw Error('Missing parent');
    const show = () => {
      r.show();
      r.clock.advance(1300);
    };
    const selection = () => {
      const frame = r.host.getSnapshot().frame;
      return frame && highlightedRow(frame)?.id;
    };
    show();
    openRelease(p.context, 'home', host, () => true);
    show();
    for (let i = 0; i < 12 && selection() !== 'gap/2'; i++) r.press('', { downArrow: true });
    show();
    expect(selection()).toBe('gap/2');
    r.press('', { return: true });
    show();
    release();
    await run.done;
    expect(run.inspect().missing).toHaveLength(2);
    expect(r.words()).toContain('Attempt 2');
    r.press('', { escape: true });
    show();
    expect(selection()).toBe('read/2');
  } finally {
    release();
    r.host.dispose();
    await host.close();
  }
}, 15000);

it('coalesces the first progress frames promptly and bounds later updates', async () => {
  const { context, input, requests } = await rig(2);
  const second = await rig(2);
  const inputs = [input, second.input];
  const host = new ReleaseHost(context, () => inputs.shift());
  cleanups.push(() => host.close());
  const offer = host.review();
  if (!offer) throw Error('Missing offer');
  const observed = vi.fn();
  host.subscribe(observed);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const run = host.confirm(offer);
    if (!run) throw Error('Missing run');
    run.hold('starts', true);
    for (let i = 1; i <= 8; i++) {
      run.hold('spending', true);
      run.hold('spending', false);
      vi.advanceTimersByTime(i === 1 ? 1 : 24);
      expect(observed).toHaveBeenCalledTimes(i);
    }
    run.hold('spending', true);
    vi.advanceTimersByTime(79);
    expect(observed).toHaveBeenCalledTimes(8);
    vi.advanceTimersByTime(1);
    expect(observed).toHaveBeenCalledTimes(9);
    await host.dismiss(run);
    const again = host.review();
    if (!again) throw Error('Missing next offer');
    const next = host.confirm(again);
    if (!next) throw Error('Missing next run');
    next.hold('starts', true);
    vi.advanceTimersByTime(1);
    expect(observed).toHaveBeenCalledTimes(10);
    vi.advanceTimersByTime(80);
    expect(observed).toHaveBeenCalledTimes(10);
    expect(requests).toHaveLength(0);
    next.stop();
  } finally {
    vi.useRealTimers();
  }
});

it.each(['home', 'chat'] as const)(
  'reviews an exact change of release priority without spending · %s',
  async (origin) => {
    const { context, input, requests, tree, receipts, store, root } = await rig(3);
    const host = new ReleaseHost(context, () => input);
    const r = reportRig();
    r.host.bindPageRows(() => 7);

    const show = () => {
      r.show();
      r.clock.advance(2300);
    };
    const enter = () => {
      show();
      r.press('', { return: true });
      show();
    };
    try {
      const offer = host.review();
      const run = offer && host.confirm(offer);
      if (!run) throw Error('No release');
      expect(run.hold('starts', true)).toBe(true);
      const parent = r.host.openForUser({
        id: 'activity',
        title: 'Activity',
        origin,
        steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
      });
      if (!parent.opened) throw Error('No Activity');
      show();
      openRelease(parent.context, origin, host, () => true);
      show();
      const preview = (arm: boolean) => {
        r.press('', { home: true });
        for (let i = 0; i < 24; i++) {
          const frame = r.host.getSnapshot().frame;
          if (frame && highlightedRow(frame)?.id === 'priority/s2') break;
          r.press('', { downArrow: true });
        }
        enter();
        expect(r.words()).toContain('Move s2 first');
        expect(r.words()).toContain('s2 / source / s2-c0');
        expect(r.words()).toContain('No extra allowance');
        if (!arm) return;
        const page = r.content();
        if (page.kind !== 'report') throw Error('No order');
        for (let i = 0; i < page.lines.length; i++) {
          show();
          r.press('', { downArrow: true });
        }
        enter();
        expect(r.words()).toContain('Keep starts paused');
      };
      preview(false);
      r.press('', { escape: true });
      show();
      expect(run.inspect().moved).toBe(false);
      expect(requests).toHaveLength(0);
      preview(true);
      r.press('y', { ctrl: true });
      show();
      expect(r.words()).toContain('Order updated · Next #3 · s2');
      expect(run.inspect()).toMatchObject({ moved: true, startsHeld: true, attempts: 0 });
      expect(tree.active).toBe(0);
      expect(requests).toHaveLength(0);
      expect(run.hold('starts', false)).toBe(true);
      await run.done;
      const status = run.inspect();
      expect(status.history.slice(0, 3).map((row) => row.section)).toEqual(['s2', 's0', 's1']);
      expect(receipts[0]).toMatch(/^s2-/u);
      expect(requests).toHaveLength(60);
      expect(status).toMatchObject({
        complete: true,
        attempts: 30,
        reads: 150,
        selected: ['s0-c1', 's1-c2', 's2-c3'],
      });
      expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(
        status.microcents,
      );
    } finally {
      r.host.dispose();
      await host.close();
    }
  },
);

it('invalidates changed release priority terms under overlapping holds', async () => {
  const { preview, policy, requests } = await rig(2);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing review');
  cleanups.push(() => run.close());
  run.hold('spending', true);
  expect(run.priority('s1')).toBeUndefined();
  run.hold('starts', true);
  const first = run.priority('s1');
  if (!first) throw Error('Missing priority');
  expect(run.prioritize({ ...first })).toBe(false);
  run.hold('starts', false);
  run.hold('starts', true);
  expect(run.prioritize(first)).toBe(false);
  const second = run.priority('s1');
  if (!second) throw Error('Missing priority');
  run.cancelPriority(second);
  expect(run.prioritize(second)).toBe(false);
  const last = run.priority('s1');
  if (!last) throw Error('Missing priority');
  policy.connection = false;
  expect(run.prioritize(last)).toBe(false);
  await run.done;
  expect(requests).toHaveLength(0);
  expect(run.inspect()).toMatchObject({ attempts: 0, reason: 'withdrawn', service: [] });
});

it('reopens 186 committed readers by original position after a priority move', async () => {
  const { context, input, client, root, requests, store, tree } = await rig(20);
  const access = {
    sessionId: root.sessionId,
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => true,
    policyRevision: () => 0,
    permits: () => true,
    now: context.host.now,
  };
  const scope: { live?: ReleaseRun } = {};
  let held = false;
  const offer = reviewRelease(
    {
      ...context,
      storage: { db: client.db, access },
      publish: () => {
        if (!held && scope.live?.inspect().attempts === 186) {
          held = true;
          scope.live.hold('starts', true);
        }
      },
    },
    input,
  );
  if (!offer?.view.storage) throw Error('Missing storage decision');
  const run = offer.confirm(offer.view, offer.view.storage);
  if (!run) throw Error('No readers');
  cleanups.push(() => run.close());
  scope.live = run;
  run.hold('starts', true);
  const move = run.priority('s19');
  if (!move || !run.prioritize(move)) throw Error('No priority choice');
  run.hold('starts', false);
  await vi.waitFor(
    () =>
      expect(run.inspect()).toMatchObject({
        startsHeld: true,
        running: 0,
        verified: 186,
        captured: 186,
      }),
    { timeout: 30000 },
  );
  run.stop();
  await run.done;
  await run.close();
  expect(tree.active).toBe(0);
  const cost = store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents;
  const [entry] = recoveryHistory(client.db, access).list();
  if (!entry) throw Error('No stored review');
  for (let pass = 0; pass < 2; pass++) {
    const view = recoveryHistory(client.db, access).inspect(entry.key);
    expect(view).toMatchObject({ attempts: 186, cost, uncertain: 0 });
    expect(view.report).toMatchObject({ supported: 186, observations: 930, complete: false });
    expect(view.report.results.filter((row) => row.state === 'unstarted')).toEqual(
      Array.from({ length: 14 }, (_, i) => ({
        position: 186 + i,
        state: 'unstarted',
      })),
    );
    expect(view.report.unchecked).toHaveLength(14);
    expect(view.evidence(172)).toMatchObject({ assignment: 1, target: 172 });
    expect(view.evidence(200)).toMatchObject({ target: 176 });
    expect(view.affected(176)).toEqual([176, 200]);
    expect(requests).toHaveLength(372);
  }
  const reader = recoveryHistory(client.db, access);
  const before = reader.inspect(entry.key);
  expect(reader.remove(entry.key, before.revision, before.affected(176), () => true)).toBe(true);
  const after = reader.inspect(entry.key);
  expect(after.report.supported).toBe(184);
  expect(after.evidence(200)).toBeUndefined();
  expect(after.evidence(181)).toMatchObject({ target: 2 });
  expect(after.cost).toBe(cost);
  expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(cost);
  expect(requests).toHaveLength(372);
}, 60000);

it.each(['home', 'chat'] as const)(
  'explains holds and retires a stale priority page before inspection expires · %s',
  async (origin) => {
    const { context, input, policy, requests } = await rig(20);
    const host = new ReleaseHost(context, () => input);
    const r = reportRig();
    const show = () => {
      r.show();
      r.clock.advance(2300);
    };
    const choose = (id: string) => {
      show();
      r.press('', { home: true });
      for (let i = 0; i < 24; i++) {
        const frame = r.host.getSnapshot().frame;
        if (frame && highlightedRow(frame)?.id === id) {
          show();
          r.press('', { return: true });
          show();
          return;
        }
        r.press('', { downArrow: true });
      }
      throw Error('Unavailable row ' + id);
    };
    try {
      const offer = host.review();
      const run = offer && host.confirm(offer);
      if (!run) throw Error('No review');
      policy.onSend = () => {
        if (requests.length !== 1) return;
        run.hold('spending', true);
        run.hold('starts', true);
        run.branch('s0', 'paused');
      };
      await vi.waitFor(() => expect(requests).toHaveLength(1));
      const parent = r.host.openForUser({
        id: 'activity',
        title: 'Activity',
        origin,
        steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
      });
      if (!parent.opened) throw Error('Missing Activity');
      show();
      openRelease(parent.context, origin, host, () => true);
      show();
      expect(r.words()).toContain('Holds can block active readers');
      choose('rotation');
      expect(r.words()).toContain('Resume requests');
      expect(r.words()).toContain('Resume #1');
      expect(r.words()).toContain('can incur charges');
      expect(r.words()).toContain('Stop remaining work');
      expect(requests).toHaveLength(1);
      run.hold('spending', false);
      run.branch('s0', 'active');
      await vi.waitFor(() => expect(run.inspect().running).toBe(0));
      await vi.waitFor(() => expect(r.words()).not.toContain('Resume #1'));
      expect(r.words()).toContain('Resume before');
      r.press('', { escape: true });
      await vi.waitFor(() => expect(r.words()).toContain('Prioritize'));
      choose('priority/s6');
      expect(r.words()).toContain('Resume before');
      expect(r.words()).toContain('Live inspection ends');
      if (origin === 'home') {
        r.press('', { escape: true });
        choose('time');
        expect(r.words()).toContain('Resume before');
      }
      const status = run.inspect();
      expect(status.remainingMs).toBeGreaterThan(260000);
      policy.time += 35000;
      if (origin === 'chat') expect(r.words()).not.toContain('Move s6');
      await run.done;
      expect(run.inspect()).toMatchObject({ reason: 'stopped', moved: false });
      await vi.waitFor(() => expect(r.words()).not.toContain('Resume before'));
      expect(requests).toHaveLength(8);
    } finally {
      r.host.dispose();
      await host.close();
    }
  },
  10000,
);

it('rejects a priority move when the last balance read crosses the dispatch cutoff', async () => {
  const { root, preview, policy, requests } = await rig(2);
  const run = preview.confirm(preview.view);
  const governor = root.governor;
  if (!run || !governor) throw Error('Missing release');
  cleanups.push(() => run.close());
  run.hold('starts', true);
  const view = run.priority('s1');
  if (!view) throw Error('Missing order');
  const read = governor.conservativeState.bind(governor);
  const spy = vi.spyOn(governor, 'conservativeState').mockImplementation(() => {
    policy.time = 270000;
    return read();
  });
  try {
    expect(run.prioritize(view)).toBe(false);
    expect(run.inspect().moved).toBe(false);
  } finally {
    spy.mockRestore();
  }
  await run.done;
  expect(requests).toHaveLength(0);
});

it('shows the stable next section number before a shared 95-character prefix', async () => {
  const names = ['a', 'b'].map((s) => 's'.repeat(95) + s);
  const { context, input } = await rig(2, false, undefined, false, names);
  const host = new ReleaseHost(context, () => input);
  const r = reportRig();
  const show = () => {
    r.show();
    r.clock.advance(2300);
  };
  try {
    const offer = host.review();
    const run = offer && host.confirm(offer);
    if (!run || !names[1]) throw Error('No review');
    run.hold('starts', true);
    const move = run.priority(names[1]);
    if (!move || !run.prioritize(move)) throw Error('No move');
    const parent = r.host.openForUser({
      id: 'activity',
      title: 'Activity',
      origin: 'home',
      steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
    });
    if (!parent.opened) throw Error('Missing Activity');
    show();
    openRelease(parent.context, 'home', host, () => true);
    show();
    for (let i = 0; i < 12; i++) {
      const frame = r.host.getSnapshot().frame;
      if (frame && highlightedRow(frame)?.id === 'rotation') break;
      r.press('', { downArrow: true });
    }
    show();
    const frame = r.host.getSnapshot().frame;
    if (!frame) throw Error('Missing dashboard');
    for (const renderer of ['inline', 'alt'] as const)
      expect(
        popupBoxOf(frame, { renderer, color: false, size: { cols: 80, rows: 24 } }).rows.join(' '),
      ).toContain('Order updated · Next #2');
    r.press('', { return: true });
    show();
    expect(r.words().replaceAll(/\s/gu, '')).toContain(names[1]);
  } finally {
    r.host.dispose();
    await host.close();
  }
});

function fifthReadBarrier() {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

function inspectReleaseGap(host: ReleaseHost, origin: 'home' | 'chat') {
  const ui = reportRig();
  const notices = vi.spyOn(ui.notifications, 'notifyFromPopup');
  const layout = popupGeometry({
    columns: 80,
    rows: 24,
    kind: 'standard',
    rail: true,
    placement: origin === 'home' ? 'overlay' : 'replace',
  });
  if (!layout.fits) throw Error('No release viewport');
  ui.host.bindPageRows(() => layout.bodyRows);
  const show = () => {
    ui.show();
    ui.clock.advance(1400);
  };
  const activity = ui.host.openForUser({
    id: 'activity',
    title: 'Activity',
    origin,
    steps: [{ name: 'Release', content: { kind: 'list', rows: [releaseRow(host)] } }],
  });
  if (!activity.opened) throw Error('Missing Activity');
  show();
  openRelease(activity.context, origin, host, () => true);
  show();
  const frame = () => {
    const shown = ui.host.getSnapshot().frame;
    if (!shown) throw Error('Missing release');
    return shown;
  };
  const select = (id: string) => {
    ui.press('', { home: true });
    for (let i = 0; i < 12; i++) {
      show();
      if (highlightedRow(frame())?.id === id) {
        ui.press('', { return: true });
        show();
        return;
      }
      ui.press('', { downArrow: true });
    }
    throw Error('Row unavailable ' + id);
  };
  const back = () => {
    ui.press('', { escape: true });
    show();
  };
  const pages = () => {
    const report = ui.content();
    if (report.kind !== 'report') throw Error('Missing report');
    const render = (renderer: 'alt' | 'inline') =>
      popupBoxOf(frame(), {
        renderer,
        color: false,
        size: { cols: 80, rows: 24 },
      }).rows.join(' ');
    const result = { alt: render('alt'), inline: render('inline') };
    for (let n = 0; n < report.lines.length; n++) {
      const offset = currentStep(frame()).state.offset;
      ui.press('', { pageDown: true });
      show();
      if (currentStep(frame()).state.offset === offset) break;
      result.alt += ' ' + render('alt');
      result.inline += ' ' + render('inline');
    }
    return Object.values(result);
  };
  return { ui, frame, select, back, show, notices, pages };
}

it.each(['early', 'middle', 'last'])(
  'keeps the same fifth-read gap and repair terms reachable · %s',
  async (timing) => {
    const section = timing === 'middle' ? 's'.repeat(95) + 'a' : 's0';
    const { context, input, requests, tree, receipts, store, root } = await rig(
      20,
      false,
      undefined,
      false,
      [section],
    );
    const failure = fifthReadBarrier(),
      others = fifthReadBarrier();
    const waiting = new Set<string>();
    let middle = () => {};
    const host = new ReleaseHost(context, () => ({
      ...input,
      scope: (lease, live) => {
        const scope = input.scope(lease, live);
        const fs = scope.host.fs;
        if (!fs) throw Error('No reader');
        if (lease.assignment === 100) middle();
        return {
          ...scope,
          host: {
            ...scope.host,
            fs: {
              ...fs,
              readFile: async (path, options, signal) => {
                if (/^s[0-3]-c1-m4\.json$/u.test(path) && lease.role !== 'recheck') {
                  waiting.add(path);
                  if (path === 's0-c1-m4.json') {
                    await failure.wait;
                    throw Error('Temporary fifth read failure');
                  }
                  await others.wait;
                }
                return fs.readFile(path, options, signal);
              },
            },
          },
        };
      },
    }));
    const views: ReturnType<typeof inspectReleaseGap>[] = [];
    // A held fifth read spans up to 194 further readers. Advance the
    // reader and display timers independently of the machine's speed.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const preview = host.review();
      const run = preview && host.confirm(preview);
      if (!run) throw Error('No release');
      const sections = Array.from({ length: 16 }, (_, n) => 's' + String(n + 4));
      for (const section of sections) expect(run.branch(section, 'paused')).toBe(true);
      const at = async (check: () => boolean) => {
        for (let tick = 0; tick < 1000; tick++) {
          if (check()) return;
          await vi.advanceTimersByTimeAsync(1);
        }
        throw Error('Did not reach the planned reader state');
      };
      await at(() => waiting.size === 4);
      expect(run.inspect()).toMatchObject({ attempts: 8, running: 4, verified: 4 });
      expect(run.hold('starts', true)).toBe(true);
      for (const section of sections) expect(run.branch(section, 'active')).toBe(true);
      if (timing !== 'early') {
        if (timing === 'middle')
          middle = () => {
            run.hold('starts', true);
          };
        others.release();
        expect(run.hold('starts', false)).toBe(true);
        await at(() => run.inspect().verified === (timing === 'middle' ? 99 : 198));
      }
      for (const origin of ['home', 'chat'] as const) views.push(inspectReleaseGap(host, origin));
      failure.release();
      await at(() => run.inspect().missing.length === 1);
      await vi.advanceTimersByTimeAsync(80);
      const first = run.inspect();
      others.release();
      if (timing !== 'last') expect(run.hold('starts', false)).toBe(true);
      const [gap] = first.missing;
      if (!gap) throw Error('Missing failure');
      const count = timing === 'early' ? 4 : timing === 'middle' ? 99 : 198;
      expect(first).toMatchObject({
        verified: count,
        attempts: timing === 'early' ? 8 : count + 1,
        running: timing === 'early' ? 3 : 0,
      });
      expect(first.history[gap - 1]).toMatchObject({
        subject: 's0-c1',
        state: 'missing',
        settlement: { missing: ['s0-c1-m4'] },
      });
      expect(first.waiting).toContain(section);
      expect(first.microcents).toBe(((count + 1) * 2 + first.running) * 3500);
      const sends = requests.length;
      for (const view of views) {
        expect(view.ui.words()).toContain(first.attempts + '/200 starts');
        expect(view.ui.words()).toContain(formatUsdExact(first.microcents));
        for (const renderer of ['alt', 'inline'] as const) {
          const shown = popupBoxOf(view.frame(), {
            renderer,
            color: false,
            size: { cols: 80, rows: 24 },
          }).rows.join(' ');
          expect(shown).toContain(String(count) + '/' + first.required + ' verified');
          expect(shown).toContain(String(first.running) + ' running');
          expect(shown).toContain(String(first.unassigned) + ' undecided');
          expect(shown).toContain(first.attempts + '/200 starts');
          expect(shown).toContain(formatUsdExact(first.microcents));
          expect(shown).toContain('Gap · section #1');
          expect(shown).toContain('Missing read 5');
          expect(shown).toContain('s0-c1-m4');
        }
        view.select('gap/' + gap);
        expect(view.ui.words()).toContain('Missing · s0-c1-m4');
      }
      expect(requests).toHaveLength(sends);
      await at(() => !run.inspect().busy);
      await run.done;
      const settled = run.inspect();
      expect(settled).toMatchObject({
        attempts: 199,
        verified: 198,
        required: 199,
        running: 0,
        reads: 994,
        observations: 990,
        requests: 398,
        microcents: 398 * 3500,
        unassigned: 1,
        canRepair: true,
        waiting: [section],
        missing: [gap],
      });
      expect(receipts).toHaveLength(994);
      expect(tree.active).toBe(0);
      expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(
        settled.microcents,
      );
      await at(() =>
        views.every((view) =>
          view.notices.mock.calls.some(([text]) => text.startsWith('Review one replacement')),
        ),
      );
      for (const { ui, frame, show, select, back, notices, pages } of views) {
        expect(notices.mock.calls.map(([text]) => text)).toEqual([
          ...(timing === 'last' ? [] : ['Release gap available for inspection.']),
          'Review one replacement for the missing reading.',
        ]);
        show();
        expect(ui.words()).toContain('Missing · s0-c1-m4');
        back();
        expect(highlightedRow(frame())?.id).toBe('gap/' + gap);
        expect(ui.words()).toContain('199/200 starts · 398 settled calls');
        select('cost');
        for (const text of pages()) {
          expect(text).toContain('199/200 starts · 398 settled calls');
          expect(text).toContain('Start limit · 200 now · 201 proposed');
          expect(text).toContain('2 further starts at most · 1 available · short by 1');
          expect(text).toContain('One extra start adds up to ' + formatUsdExact(preview.perReader));
          expect(text).toContain(formatUsdExact(2 * preview.perReader));
        }
        back();
        select('repair');
        expect(ui.words().replaceAll('\n', ' ')).toContain(
          'including any remaining checks · ' + formatUsdExact(2 * preview.perReader),
        );
        expect(ui.words()).toContain('Approve 201 total starts instead of 200?');
        for (const text of pages()) {
          expect(text).toContain('Results only for operator.');
          expect(text).toContain('anthropic / claude-haiku-4-5');
          expect(text).toContain('Approve before ');
          expect(text).toContain('Live inspection ends ');
          expect(text).toContain('Preserve 198 positions');
          expect(text).toContain('Approve 201 total starts instead of 200?');
        }
        back();
        expect(run.inspect()).toMatchObject({
          attempts: 199,
          generation: 1,
          canRepair: true,
          partialAccepted: false,
          verified: 198,
          missing: [gap],
          microcents: settled.microcents,
        });
      }
      expect(requests).toHaveLength(398);
    } finally {
      failure.release();
      others.release();
      for (const view of views) view.ui.host.dispose();
      vi.useRealTimers();
      await host.close();
    }
  },
  45000,
);

it('preserves the partial decision if the ledger read crosses the repair cutoff', async () => {
  const { root, preview, policy, requests } = await rig(2, true);
  const run = preview.confirm(preview.view);
  const governor = root.governor;
  if (!run || !governor) throw Error('Missing release');
  cleanups.push(() => run.close());
  await run.done;
  const view = run.repair();
  if (!view) throw Error('Missing repair');
  const read = governor.conservativeState.bind(governor);
  const spy = vi.spyOn(governor, 'conservativeState').mockImplementation(() => {
    policy.time = 281000;
    return read();
  });
  try {
    expect(run.approve(view, view.required)).toBe(false);
  } finally {
    spy.mockRestore();
  }
  expect(run.inspect()).toMatchObject({ generation: 1, ceiling: 20, verified: 18 });
  const partial = run.partial();
  expect(partial && run.acceptPartial(partial)).toBe(true);
  expect(requests).toHaveLength(38);
});

it.each(['cost', 'clock'] as const)(
  'retires the open replacement on a changed %s',
  async (reason) => {
    const prefix = 'release-original-reading-with-an-identical-prefix-';
    const { context, owner, plan, pages, policy, requests, root } = await rig(
      1,
      prefix + 's0-c1-m4.json',
    );
    const pair = plan.sections[0]?.comparisons[0]?.originals.slice(3);
    if (!pair) throw Error('Missing pair');
    for (const original of pair) {
      const record = pages[0]?.items.find((row) => row.id === original.member);
      if (!record) throw Error('Missing member');
      original.member = prefix + original.member;
      record.path = original.member + '.json';
      record.id = original.member;
      record.text = JSON.stringify(original);
    }
    const host = new ReleaseHost(context, () => releaseInput(plan, owner, {}, pages));
    cleanups.push(() => host.close());
    const offer = host.review();
    const run = offer && host.confirm(offer);
    if (!run || !root.governor) throw Error('No release');
    await run.done;
    const { ui, frame, select, pages: read } = inspectReleaseGap(host, 'home');
    cleanups.push(() => ui.host.dispose());
    for (const renderer of ['alt', 'inline'] as const)
      expect(
        popupBoxOf(frame(), { renderer, color: false, size: { cols: 80, rows: 24 } }).rows.join(
          ' ',
        ),
      ).toContain('Missing read 5');
    select('repair');
    read();
    expect(ui.words()).toContain('Approve 11 total starts');
    if (reason === 'clock') policy.time += run.inspect().remainingMs - 16000;
    else root.governor.updateCost(root.governor.realizedCostMicrocents + 10);
    expect(ui.host.getSnapshot().frame).toBeUndefined();
    ui.press('', { return: true });
    ui.press('y', { ctrl: true });
    expect(requests).toHaveLength(18);
    expect(run.inspect()).toMatchObject({ generation: 1, verified: 8, partialAccepted: false });
  },
);

it.each(['resume', 'stop'] as const)(
  'keeps a released section and automatic answer under the wider spending hold until %s',
  async (action) => {
    const { preview, policy, requests, root, store } = await rig(2);
    const run = preview.confirm(preview.view);
    if (!run) throw Error('Missing release');
    cleanups.push(() => run.close());
    let paused = false;
    policy.onSend = () => {
      if (requests.length === 1) paused = run.branch('s0', 'paused') && run.hold('spending', true);
    };
    await vi.waitFor(() => expect(paused).toBe(true));
    expect(run.branch('s0', 'active')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(requests).toHaveLength(1);
    expect(run.inspect()).toMatchObject({ spendingHeld: true, requests: 1 });
    if (action === 'resume') expect(run.hold('spending', false)).toBe(true);
    else run.stop();
    await run.done;
    expect(requests).toHaveLength(action === 'resume' ? 40 : 1);
    expect(run.inspect()).toMatchObject({
      complete: action === 'resume',
      microcents: store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents,
    });
    expect(run.hold('spending', false)).toBe(false);
  },
);

it('processes a queued operator stop before the first provider admission', async () => {
  const { preview, requests, tree } = await rig(1);
  const run = preview.confirm(preview.view);
  if (!run) throw Error('Missing release');
  cleanups.push(() => run.close());
  setImmediate(() => run.stop());
  await run.done;
  expect(requests).toHaveLength(0);
  expect(run.inspect()).toMatchObject({ requests: 0, verified: 0, unknownExposure: false });
  expect(tree.active).toBe(0);
});

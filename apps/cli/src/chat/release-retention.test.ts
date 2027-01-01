/** ADR-0290. Keep the live and stored decisions on different clocks
 * from host scheduling. Ordinary model returns get no extension. */
import type { LlmProvider, LlmRequest } from '@relavium/llm';
import { expect, it, vi } from 'vitest';
import { ReleaseHost } from './release-host.js';
import { rig, cleanups, checkTrialUsage } from './release-run.test-support.js';
import { recoveryHistory, type RecoveryAccess } from './review-recovery.js';
import { offlineResolution, scriptedProvider, textTurn } from './test-support.js';

it('keeps the first of 100 retired readers only for the approved local inspection', async () => {
  const ordinary: LlmRequest[] = [];
  let resume = () => {};
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const parent: LlmProvider = {
    ...scriptedProvider([]),
    stream: async function* (request) {
      ordinary.push(request);
      await wait;
      yield* textTurn('Ordinary answer');
    },
  };
  const { context, input, root, requests, tree, sessions, client, store, plan } = await rig(
    10,
    false,
    undefined,
    false,
    undefined,
    {
      ...offlineResolution((id) => (id === parent.id ? parent : undefined)),
      keyFor: () => 'test-key',
    },
  );
  const start = context.host.now();
  let elapsed = 0;
  const now = () => start + elapsed;
  let revision = 0;
  const access: RecoveryAccess = {
    sessionId: root.sessionId,
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => true,
    policyRevision: () => revision,
    permits: (row) => !revision || row.position !== 1,
    now,
  };
  const release = new ReleaseHost(
    { ...context, host: { ...context.host, now }, storage: { db: client.db, access } },
    () => input,
  );
  cleanups.push(() => release.close());
  const offer = release.review(true);
  if (!offer?.storage) throw Error('No storage consent');
  expect(offer.storage.retentionMs).toBe(86400000);
  const run = release.confirm(offer, offer.storage);
  if (!run) throw Error('No readers');
  run.hold('starts', true);
  let settled = false;
  const blocked = root.session.sendMessage('Independent parent turn').finally(() => {
    settled = true;
  });
  try {
    await vi.waitFor(() => expect(ordinary).toHaveLength(1));
    expect(run.hold('starts', false)).toBe(true);
    await run.done;
    expect(run.inspect()).toMatchObject({
      complete: true,
      verified: 100,
      captured: 100,
      reads: 500,
      requests: 200,
      microcents: 700000,
    });
    expect(sessions.size).toBe(100);
    expect(tree.active).toBe(0);
    const first = plan.sections[0]?.source.originals;
    if (!first) throw Error('Missing first source');
    elapsed = 299999;
    expect(run.evidence(1)?.lease.originals).toEqual(first);
    elapsed++;
    expect(run.evidence(1)).toBeUndefined();
    expect(run.inspect()).toMatchObject({ reason: 'expired', history: [], remainingMs: 0 });
    await release.dismiss(run);
    expect(release.current).toBeUndefined();
    elapsed = 900000;
    expect(settled).toBe(false);
    const history = recoveryHistory(client.db, access);
    const [entry] = history.list();
    if (!entry) throw Error('No retained readings');
    expect(entry.expiresAt).toBe(start + 86400000);
    const before = history.inspect(entry.key);
    expect(before.report).toMatchObject({ complete: true, supported: 100, observations: 500 });
    expect(before.evidence(1)).toMatchObject({
      assignment: 1,
      target: 1,
      revision: 1,
      observations: first,
    });
    // Rechecks are stored in actual activation order. Locate the one
    // for the first section by its independently known original target.
    const target = Array.from({ length: 10 }, (_, n) => 91 + n).find(
      (n) => before.evidence(n)?.target === 2,
    );
    if (!target) throw Error('Missing first recheck');
    const lost = [1, 2, 3, 4, 5, 6, 7, 8, 9, target];
    expect(before.affected(1)).toEqual(lost);
    revision++;
    expect(before.unchanged()).toBe(false);
    const after = recoveryHistory(client.db, access).inspect(entry.key);
    expect(after.report).toMatchObject({ complete: false, supported: 90, observations: 450 });
    expect(after.report.results.filter((row) => row.state !== 'supported')).toEqual(
      lost.map((position) => ({
        position,
        state: position === 1 ? 'withheld' : 'gap',
      })),
    );
    for (const n of lost) {
      expect(before.evidence(n)).toBeUndefined();
      expect(after.evidence(n)).toBeUndefined();
    }
    expect(after.evidence(10)?.observations).toEqual(plan.sections[1]?.source.originals);
    expect(after).toMatchObject({ cost: 700000, uncertain: 0, attempts: 100 });
    expect(requests).toHaveLength(200);
    expect(ordinary).toHaveLength(1);
    expect(settled).toBe(false);
    resume();
    await blocked;
    await root.session.sendMessage('Independent follow-up');
    expect(ordinary).toHaveLength(2);
    for (const request of ordinary)
      expect(JSON.stringify(request)).not.toMatch(/s[0-9]-c[0-8]|independent-[0-9]+/u);
    expect(history.inspect(entry.key).report.supported).toBe(90);
    elapsed = 86399999;
    expect(after.evidence(10)).toBeDefined();
    elapsed++;
    expect(history.list()).toEqual([]);
    expect(() => history.inspect(entry.key)).toThrow();
    expect(() => after.evidence(10)).toThrow();
  } finally {
    resume();
    await blocked;
  }
  expect(requests).toHaveLength(200);
  checkTrialUsage(store.loadSessionCostBreakdown(root.sessionId), offer.model, 202, 707000);
}, 30000);

import { expect, it, vi } from 'vitest';
import { FRAME_MS } from '../render/tui/tui-constants.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { recoveryHistory } from './review-recovery.js';
import { ReleaseHost } from './release-host.js';
import { trialInventory, checkTrialUsage, rig, cleanups } from './release-run.test-support.js';

const qualification = process.env['RELAVIUM_RELEASE_QUALIFICATION'] === '1';

const trials = ([2, 10, 20] as const).flatMap((sections) =>
  [false, true].flatMap((repair) =>
    [1, 2, 3, 4, 5].flatMap((trial) =>
      (['home-chat', 'standalone-chat'] as const).map((surface) => ({
        surface,
        sections,
        repair,
        trial,
      })),
    ),
  ),
);

it.each(
  qualification
    ? trials
    : trials.filter((row) => row.sections === 10 && row.trial === 1 && !row.repair),
)(
  'measures $sections sections in $surface repair=$repair repeat $trial',
  async ({ surface, sections, repair, trial }) => {
    const { mountHostedChat, mountStandaloneChat } =
      await import('../render/tui/surface-matrix/chat-host.js');
    const { KEYS } = await import('../render/tui/surface-matrix/home-host.js');
    const { context, input, requests, receipts, root, store, sessions, tree, client, policy } =
      await rig(sections, repair, undefined, trial % 2 === 0);
    policy.reverseReads = trial === 3;
    const access = {
      sessionId: root.sessionId,
      project: 'a'.repeat(64),
      recipient: 'b'.repeat(64),
      current: () => true,
      policyRevision: () => 0,
      permits: () => true,
      now: context.host.now,
    };
    const release = new ReleaseHost(
      { ...context, storage: { db: client.db, access } },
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
    const setup = { reports: { surface, activity } };
    const variant = { renderer: 'inline' as const, color: false, size: { cols: 80, rows: 24 } };
    const options = { maxFps: Math.max(1, Math.round(1000 / FRAME_MS)) };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, setup, options)
        : mountStandaloneChat(variant, setup, options);
    // settle() flushes Ink. After input let only the host paint the measured frame.
    const press = (key: string) => {
      m.skip(2300);
      m.key(key);
    };
    const sample = { interval: 5, timeout: 4000 };
    const size = sections * 10;
    const inventory = trialInventory(sections, repair);
    let watch: ReturnType<typeof setInterval> | undefined;
    try {
      await m.settle();
      const start = performance.now();
      const elapsed = () => Math.round(performance.now() - start);
      let confirmed: number | undefined;
      const view = release.review(true);
      if (!view?.storage) throw Error('No storage terms');
      const run = release.confirm(view, view.storage);
      if (!run) throw Error();
      run.hold('starts', true);
      await vi.waitFor(() => expect(m.text()).toContain('Release review'), sample);
      const feedback = elapsed();
      const inspect = elapsed();
      press(KEYS.down);
      await vi.waitFor(() => {
        expect(m.popupFrame()?.spec.id).toBe('activity');
        expect(m.text()).toContain('Inspect progress, pause or stop');
      }, sample);
      const activityMs = elapsed() - inspect;
      press(KEYS.enter);
      await vi.waitFor(() => {
        expect(m.popupFrame()?.spec.id).toBe('release-review');
        expect(m.text()).toContain('Resume starts');
      }, sample);
      expect(requests).toHaveLength(0);
      let first: number | undefined,
        partial: number | undefined,
        critical: number | undefined,
        gap: number | undefined;
      let occupancy = 0;
      policy.onSend = () => {
        occupancy = Math.max(occupancy, tree.active);
      };
      const observe = () => {
        if (confirmed === undefined && run.inspect().checked.length) confirmed = elapsed();
        const text = m.text();
        occupancy = Math.max(occupancy, tree.active);
        const progress = /(\d+)\/(\d+) verified/u.exec(text);
        const verified = Number(progress?.[1]);
        if (verified >= 1) first ??= elapsed();
        if (verified >= 10 && verified < Number(progress?.[2])) partial ??= elapsed();
        if (text.includes('Checked difference')) critical ??= elapsed();
        if (text.includes('s0-c1-m4')) gap ??= elapsed();
      };
      watch = setInterval(observe, 20);
      const released = elapsed();
      expect(run.hold('starts', false)).toBe(true);
      await run.done;
      const initial = elapsed();
      if (repair) {
        inventory.dispositions(run.inspect(), true);
        expect(run.inspect()).toMatchObject({
          complete: false,
          verified: size - 2,
          attempts: size - 1,
        });
        await vi.waitFor(() => expect(m.text()).toContain('s0-c1-m4'), { timeout: 4000 });
        observe();
        const offer = run.repair();
        if (!offer) throw Error('No repair');
        expect(run.approve(offer, size + 1)).toBe(true);
        await run.done;
      }
      await vi.waitFor(() => expect(m.text()).toContain(size + '/' + size + ' verified'), {
        timeout: 4000,
      });
      observe();
      clearInterval(watch);
      const answered = elapsed();
      const status = run.inspect();
      const attempts = size + Number(repair);
      expect(status).toMatchObject({
        complete: true,
        attempts,
        verified: size,
        storageFailed: false,
        microcents: 7000 * attempts,
        requests: 2 * attempts,
        observations: size * 5,
        reads: size * 5 + Number(repair) * 4,
      });
      expect(sessions.size).toBe(attempts);
      expect(tree.active).toBe(0);
      expect(occupancy).toBe(4);
      expect(receipts).toHaveLength(status.reads);
      inventory.dispositions(status);
      inventory.live(status, receipts);
      await release.close();
      checkTrialUsage(
        store.loadSessionCostBreakdown(root.sessionId),
        'claude-haiku-4-5',
        requests.length,
        status.microcents,
      );
      const closed = elapsed();
      for (let i = 0; i < 2; i++) {
        const history = recoveryHistory(client.db, access);
        const [entry] = history.list();
        if (!entry) throw Error('Missing review');
        const saved = history.inspect(entry.key);
        expect(saved.report).toMatchObject({
          complete: true,
          supported: size,
          observations: size * 5,
          unchecked: [],
        });
        expect(saved.cost).toBe(status.microcents);
        expect(saved.uncertain).toBe(0);
        inventory.recovered(saved.evidence, 'selected');
      }
      const recovered = elapsed();
      expect(requests).toHaveLength(2 * attempts);
      expect(m.submitted).toEqual([]);
      if (qualification)
        process.stdout.write(
          'Release measurements ' +
            JSON.stringify({
              surface,
              size,
              repair,
              trial,
              feedback,
              activityMs,
              released,
              first,
              partial,
              confirmed,
              critical,
              gap,
              initial,
              answered,
              closed,
              recovered,
              occupancy,
              attempts,
              reads: status.reads,
              cost: status.microcents,
            }) +
            '\n',
        );
      expect(confirmed).toBeDefined();
      expect(critical).toBeDefined();
      if (critical !== undefined && confirmed !== undefined)
        expect(critical).toBeGreaterThanOrEqual(confirmed);
      if (repair) expect(gap).toBeDefined();
      if (qualification || size >= 100) {
        expect(first).toBeLessThan(initial);
        expect(partial).toBeLessThan(initial);
      }
      if (qualification) expect(answered).toBeLessThanOrEqual(60000);
    } finally {
      clearInterval(watch);
      m.unmount();
    }
  },
  90000,
);

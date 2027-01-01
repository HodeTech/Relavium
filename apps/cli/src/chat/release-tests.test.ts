import { prepareOutputCapPlan } from '@relavium/llm';
import { expect, it, vi } from 'vitest';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { reportRig } from '../popups/report.test-support.js';
import { openRelease } from '../popups/release-session.js';
import { currentStep, highlightedRow } from '../popups/popup-reducer.js';
import { releaseProgress } from '../popups/release-progress.js';
import { formatUsdExact } from '../render/notation.js';
import { sharedWindow } from './comparison-host.js';
import { ReleaseHost } from './release-host.js';
import { releaseInput } from './release-input.js';
import { reviewRelease } from './release-run.js';
import { rig, cleanups, checkTrialUsage } from './release-run.test-support.js';

const tests = Array.from({ length: 5 }, (_, index) => ({
  member: 'tests-' + (index + 1),
  version: 'build-7',
  unit: 'ms',
  value: index + 5,
}));

async function fixture(fail = false, wait?: Promise<void>) {
  const shared = await rig(3, fail ? 'tests-5.json' : false, undefined, false, [
    'docs',
    'runtime',
    'package',
  ]);
  const { plan, owner, pages, context } = shared;
  shared.input.release();
  const items = [
    ...(pages[0]?.items ?? []),
    ...tests.map((item) => ({
      id: item.member,
      path: item.member + '.json',
      version: item.version,
      text: JSON.stringify(item),
    })),
  ];
  const all = [{ offset: 0, total: items.length, final: true, items }];
  const source = releaseInput(plan, owner, {}, all, tests);
  if (!source) throw Error('No test input');
  cleanups.push(() => source.release());
  const release = new ReleaseHost(context, () =>
    wait
      ? {
          ...source,
          scope(lease, live) {
            const scope = source.scope(lease, live);
            const fs = scope.host.fs;
            if (!fs) throw Error('No readers');
            return {
              ...scope,
              host: {
                ...scope.host,
                fs: {
                  ...fs,
                  readFile: async (path, options, signal) => {
                    if (lease.role === 'source') await wait;
                    return fs.readFile(path, options, signal);
                  },
                },
              },
            };
          },
        }
      : source,
  );
  cleanups.push(() => release.close());
  const start = () => {
    const offer = release.review();
    const run = offer && release.confirm(offer);
    if (!run) throw Error('No test offer');
    return { offer, run };
  };
  return { ...shared, all, release, source, start };
}

it.each(['home-chat', 'standalone-chat'] as const)(
  'preserves a draft and paid result through review of additional tests in %s',
  async (surface) => {
    const { mountHostedChat, mountStandaloneChat } =
      await import('../render/tui/surface-matrix/chat-host.js');
    const { KEYS } = await import('../render/tui/surface-matrix/home-host.js');
    let deliver = () => {};
    const wait = new Promise<void>((resolve) => {
      deliver = resolve;
    });
    const { release, start, requests, tree, store, root, policy, sessions, receipts } =
      await fixture(false, wait);
    const operator = { ...new WorkerProjection().operator, release };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      stop: () => false,
      result: operator.result,
    });
    const setup = { reports: { surface, activity } };
    const variant = {
      renderer: surface === 'home-chat' ? ('alt' as const) : ('inline' as const),
      color: false,
      size: { cols: 94, rows: 28 },
    };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, setup)
        : mountStandaloneChat(variant, setup);
    const press = async (key: string) => {
      m.skip(2500);
      m.key(key);
      await m.settle();
    };
    const visible = (text: string) =>
      vi.waitFor(() => expect(m.text()).toContain(text), { timeout: 3500 });
    const select = async (id: string) => {
      const steps: string[] = [];
      for (let n = 0; n < 24; n++) {
        const frame = m.popupFrame();
        steps.push((frame && highlightedRow(frame)?.id) ?? '?');
        if (frame && highlightedRow(frame)?.id === id) return press(KEYS.enter);
        await press(KEYS.down);
      }
      throw Error('Missing ' + id + ' ' + steps.join('>') + '\n' + m.text());
    };
    const read = async () => {
      let report = m.text();
      for (let page = 0; page < 10; page++) {
        const previous = m.text();
        await press(KEYS.pageDown);
        if (previous === m.text()) break;
        report += m.text();
      }
      await press(KEYS.enter);
      return report;
    };
    const draft = 'Gönderilmemiş sürüm notları';
    try {
      await m.settle();
      await press(draft);
      const { offer, run } = start();
      expect(offer).toMatchObject({
        originals: 140,
        positions: 32,
        initial: 27,
        conditional: 3,
        requests: 64,
        tests,
      });
      run.hold('starts', true);
      await visible('Release review');
      await press('\u001b[1;5B');
      await visible('Inspect progress, pause or stop');
      await select('release');
      await visible('Resume starts');
      await select('pause/docs');
      expect(run.inspect().sections[0]?.state).toBe('paused');
      const proposals = vi.spyOn(run, 'proposeTests');
      policy.onSend = () => {
        if (requests.length !== 1) return;
        run.hold('starts', true);
      };
      run.hold('starts', false);
      await vi.waitFor(() =>
        expect(run.inspect()).toMatchObject({ requests: 2, running: 2, startsHeld: true }),
      );
      // The service transitions before the popup publishes its new rows.
      // The old frame also says Resume starts and can retain the old cursor.
      await visible('2 running');
      await m.settle();
      await press('\u001b[H');
      await vi.waitFor(() => {
        const frame = m.popupFrame();
        expect(frame && highlightedRow(frame)?.id).toBe('summary');
      });
      await select('add-tests');
      const previewPage = await read();
      expect(previewPage).toContain('Preview only');
      const frame = m.popupFrame();
      if (!frame) throw Error('Missing provisional view');
      expect(currentStep(frame).state.chordArmed).not.toBe(true);
      const previewResult = proposals.mock.results.at(-1);
      const provisional = previewResult?.type === 'return' ? previewResult.value : undefined;
      if (!provisional) throw Error('No provisional preview');
      expect(run.testsCurrent(provisional)).toBe(true);
      deliver();
      await vi.waitFor(() =>
        expect(run.inspect()).toMatchObject({ running: 0, verified: 2, startsHeld: true }),
      );
      await vi.waitFor(() => expect(m.popupFrame()?.stepIndex).toBe(1));
      expect(run.testsCurrent(provisional)).toBe(false);
      expect(provisional.active).toBeGreaterThan(0);
      expect(run.addTests(provisional)).toBe(false);
      const prior = run.evidence(1);
      expect(prior?.lease.generation).toBe(1);
      run.hold('spending', true);
      await press('\u001b[H');
      await visible('Resume requests');
      await select('priority/package');
      expect(await read()).toContain('Move package first');
      await press(KEYS.ctrlY);
      await visible('Order updated');
      const before = run.inspect();
      expect(before).toMatchObject({
        moved: true,
        microcents: 14000,
        testReserve: offer.perReader * 2,
      });
      const preview = async () => {
        await press('\u001b[H');
        await select('add-tests');
        const words = (await read()).replaceAll(/\s+/gu, ' ');
        expect(words).toContain(offer.operation + ' Review revision');
        expect(words).toContain('generation 1 to 2');
        expect(words).toContain('revision ' + before.revision);
        expect(words).toContain('Keep the order');
        expect(words).toContain(formatUsdExact(before.testReserve));
        for (const item of tests)
          expect(words).toContain(item.member + '@build-7 · ' + item.value + ' ms');
        await visible('Add both test readings?');
      };
      await preview();
      await press(KEYS.escape);
      await visible('Order updated');
      expect(run.inspect().revision).toBe(before.revision);
      expect(requests).toHaveLength(4);
      await preview();
      await press(KEYS.ctrlY);
      const next = run.inspect();
      expect(next).toMatchObject({
        revision: before.revision + 1,
        generation: 2,
        testsAdded: true,
        startsHeld: true,
        spendingHeld: true,
        moved: true,
        ceiling: 32,
        verified: 2,
        microcents: 14000,
        testReserve: 0,
        remainingExposure: before.remainingExposure,
      });
      expect(next.sections[0]?.state).toBe('paused');
      expect(next.service.map((item) => item.section)).toEqual(['package', 'runtime', 'tests']);
      expect(run.evidence(1)?.lease).toBe(prior?.lease);
      expect(requests).toHaveLength(4);
      expect(tree.active).toBe(0);
      for (let n = 0; n < 4 && m.popupFrame(); n++) {
        const prev = m.popupFrame()?.spec.id;
        await press(KEYS.escape);
        await vi.waitFor(() => expect(m.popupFrame()?.spec.id).not.toBe(prev));
      }
      await visible(draft);
      expect(m.submitted).toEqual([]);
      run.branch('docs', 'active');
      run.hold('starts', false);
      expect(requests).toHaveLength(4);
      run.hold('spending', false);
      await run.done;
      const status = run.inspect();
      expect(status).toMatchObject({
        complete: true,
        attempts: 32,
        reads: 160,
        requests: 64,
        microcents: 224000,
        testDifference: true,
        selected: ['s0-c1', 's1-c2', 's2-c3'],
      });
      expect(status.history[2]?.section).toBe('package');
      expect(
        releaseProgress(status).summary.some((row) => row.label === 'Confirmed test difference'),
      ).toBe(true);
      expect(sessions.size).toBe(32);
      expect(tree.active).toBe(0);
      expect(requests).toHaveLength(64);
      const paths = tests.map((o) => o.member + '.json');
      const pair = requests.filter((request) =>
        JSON.stringify(request.messages).includes('tests-1.json'),
      );
      expect(pair).toHaveLength(4);
      for (const request of pair) {
        expect(request.tools?.map((tool) => tool.name)).toEqual(['read_file']);
        expect(request.messages.find((m) => m.role === 'user')?.content).toEqual([
          { type: 'text', text: JSON.stringify({ role: 'comparison', paths }) },
        ]);
        expect(JSON.stringify(request)).not.toMatch(/blind|Gönderilmemiş|s[012]-c|operator/u);
      }
      for (const tool of [false, true]) {
        const [a, b] = pair.filter(
          (request) => request.messages.some((m) => m.role === 'tool') === tool,
        );
        expect(a).toBeDefined();
        expect(a?.messages).toEqual(b?.messages);
        expect(a?.system).toEqual(b?.system);
      }
      for (const item of tests) expect(receipts.filter((id) => id === item.member)).toHaveLength(2);
      checkTrialUsage(
        store.loadSessionCostBreakdown(root.sessionId),
        offer.model,
        64,
        status.microcents,
      );
    } finally {
      deliver();
      m.unmount();
    }
  },
  20000,
);

it('rejects changed originals, unqualified routes and storage before reserving the addition', async () => {
  const { context, source, requests, plan, all, owner, client, root } = await fixture();
  expect(
    reviewRelease({ ...context, enabled: (_p, _m, size) => size === 30 }, source),
  ).toBeUndefined();
  const access = {
    sessionId: root.sessionId,
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => true,
    policyRevision: () => 0,
    permits: () => true,
    now: context.host.now,
  };
  expect(reviewRelease({ ...context, storage: { db: client.db, access } }, source)).toBeUndefined();
  const release = new ReleaseHost({ ...context, storage: { db: client.db, access } }, () => source);
  cleanups.push(() => release.close());
  const operator = { ...new WorkerProjection().operator, release };
  const activity = createDelegationsActivityPort({
    operator,
    list: () => [],
    stop: () => false,
    result: operator.result,
  });
  const r = reportRig();
  try {
    const notice = vi.spyOn(r.notifications, 'notifyFromPopup');
    r.open({ surface: 'home-chat', activity }, { kind: 'activity' });
    r.show();
    expect(r.words()).toContain('fixed scope only');
    expect(r.words()).toContain('Saved reviews');
    r.clock.advance(2300);
    r.press('', { home: true });
    for (let n = 0; n < 20; n++) {
      const frame = r.host.getSnapshot().frame;
      if (frame && highlightedRow(frame)?.id === 'release-save') break;
      r.press('', { downArrow: true });
    }
    r.show();
    r.clock.advance(2300);
    r.press('', { return: true });
    expect(notice.mock.calls.map(([text]) => text).join(' ')).toContain(
      'Optional tests are live only',
    );
    expect(release.current).toBeUndefined();
  } finally {
    r.host.dispose();
  }
  const item = all[0]?.items.at(-1);
  if (!item) throw Error('No last item');
  item.text = '{}';
  expect(releaseInput(plan, owner, {}, all, tests)).toBeUndefined();
  expect(requests).toHaveLength(0);
});

it.each(['withdrawal', 'balance', 'deadline', 'stop', 'overlap'] as const)(
  'refuses a stale proposal on %s without sending',
  async (reason) => {
    const { start, requests, root, owner, policy } = await fixture();
    const { run } = start();
    expect(run.proposeTests()).toBeUndefined();
    run.hold('starts', true);
    const view = run.proposeTests();
    const governor = root.governor;
    if (!view || !governor) throw Error('Missing test proposal');
    expect(run.addTests({ ...view })).toBe(false);
    if (reason === 'withdrawal')
      vi.spyOn(owner, 'canRead').mockImplementation((path) => path !== 'tests-4.json');
    if (reason === 'balance') governor.updateCost(governor.realizedCostMicrocents + 50);
    if (reason === 'deadline') policy.time = 280000;
    if (reason === 'stop') run.stop();
    if (reason === 'overlap') run.hold('spending', true);
    expect(run.addTests(view)).toBe(false);
    run.stop();
    await run.done;
    expect(run.inspect().testsAdded).toBe(false);
    expect(requests).toHaveLength(0);
  },
);

it.each([false, true])(
  'keeps replacement separate and returns unused holds · activated %s',
  async (added) => {
    const { start, requests, root, receipts } = await fixture(true);
    const { run } = start();
    run.hold('starts', true);
    const view = run.proposeTests();
    if (!view) throw Error('No addition');
    if (added) expect(run.addTests(view)).toBe(true);
    else run.cancelTests(view);
    run.hold('starts', false);
    await run.done;
    if (added) {
      const repair = run.repair();
      if (!repair) throw Error('Missing repair');
      expect(run.inspect()).toMatchObject({ complete: false, attempts: 32, testDifference: false });
      expect(run.approve(repair, 33)).toBe(true);
      await run.done;
      expect(run.inspect()).toMatchObject({
        complete: true,
        attempts: 33,
        generation: 3,
        reads: 164,
        testDifference: true,
      });
    }
    const count = added ? 33 : 30;
    expect(requests).toHaveLength(count * 2);
    expect(receipts.filter((member) => member.startsWith('tests-'))).toHaveLength(added ? 14 : 0);
    expect(run.inspect()).toMatchObject({
      complete: true,
      remainingExposure: 0,
      testReserve: 0,
      testOffer: undefined,
    });
    expect(root.governor?.exposureMicrocents).toBe(count * 7000);
  },
);

it('discloses the optional test hold and measurements before granting any readers', async () => {
  const { release, requests, root } = await fixture();
  const r = reportRig();
  r.host.bindPageRows(() => 7);
  try {
    const parent = r.host.openForUser({
      id: 'activity',
      title: 'Activity',
      origin: 'chat',
      steps: [{ name: 'Release', content: { kind: 'list', rows: [] } }],
    });
    if (!parent.opened) throw Error('No Activity');
    openRelease(parent.context, 'chat', release, () => true);
    r.show();
    const words = r.words().replaceAll(/\s+/gu, ' ');
    expect(words).toContain('Optional test measurements');
    expect(words).toContain('two more readers and four calls');
    for (const item of tests)
      expect(words).toContain(item.member + '@build-7 · ' + item.value + ' ms');
    r.clock.advance(2300);
    r.press('', { return: true });
    r.press('y', { ctrl: true });
    expect(release.current).toBeUndefined();
    expect(requests).toHaveLength(0);
    expect(root.governor?.exposureMicrocents).toBe(0);
  } finally {
    r.host.dispose();
  }
});

it.each(['review', 'late', 'short'] as const)(
  'rechecks a shared window before accepting test readers · %s',
  async (pressure) => {
    const { start, context, requests } = await fixture();
    const { run, offer } = start();
    run.hold('starts', true);
    const view = run.proposeTests();
    if (!view) throw Error('Missing offer');
    const now = context.host.now();
    const { window } = sharedWindow(offer.provider, now, view.until);
    window.throttle(
      now,
      pressure === 'review' ? undefined : pressure === 'late' ? view.resumeBefore : now + 200,
    );
    expect(run.addTests(view)).toBe(pressure === 'short');
    expect(run.inspect().generation).toBe(pressure === 'short' ? 2 : 1);
    run.stop();
    await run.done;
    expect(requests).toHaveLength(0);
  },
);
it('releases the optional reservation after the last active section stops under a hold', async () => {
  const { start, context, requests } = await fixture();
  const governor = context.host.parentUsage?.governor;
  function offersRelease(
    owner: typeof governor,
  ): owner is NonNullable<typeof governor> &
    Required<Pick<NonNullable<typeof governor>, 'reserveRelease'>> {
    return !!owner?.reserveRelease;
  }
  if (!offersRelease(governor)) throw Error('No review funds');
  const reserve = vi.spyOn(governor, 'reserveRelease');
  const { run, offer } = start();
  const allocation = reserve.mock.results[0];
  const funds = allocation?.type === 'return' ? allocation.value : undefined;
  if (!funds) throw Error('Missing test reservation');
  expect(funds.remaining()).toBe(offer.perReader * 32);
  run.hold('starts', true);
  for (const id of ['docs', 'runtime']) run.branch(id, 'stopped');
  run.branch('package', 'paused');
  expect(run.proposeTests()).toBeDefined();
  run.branch('package', 'stopped');
  expect(run.proposeTests()).toBeUndefined();
  expect(funds.remaining()).toBe(offer.perReader * 30);
  run.stop();
  await run.done;
  expect(requests).toHaveLength(0);
});

it('retires the displayed scope when a sibling reservation changes and then releases', async () => {
  const { start, root, requests } = await fixture();
  const { run, offer } = start();
  run.hold('starts', true);
  const view = run.proposeTests();
  const governor = root.governor;
  if (!view || !governor) throw Error('Missing test proposal');
  const before = governor.exposureMicrocents;
  const identity = {
    model: offer.model,
    provider: 'anthropic' as const,
    endpoint: 'official' as const,
    maxTokens: 1000,
    providerOptions: undefined,
  };
  const sibling = await governor.preEgress({
    ...identity,
    route: 'text',
    inputTokensEstimate: 10,
    maxTokensEstimate: undefined,
    outputCapPlan: prepareOutputCapPlan(identity),
  });
  if (!sibling) throw Error('Missing reservation');
  expect(run.testsCurrent(view)).toBe(false);
  sibling.release();
  expect(governor.exposureMicrocents).toBe(before);
  expect(run.addTests(view)).toBe(false);
  expect(run.proposeTests()).toBeDefined();
  run.stop();
  await run.done;
  expect(requests).toHaveLength(0);
});

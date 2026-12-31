/** Exercise each host separately using the inventory-checked package. */
import { createClient, createSessionStore } from '@relavium/db';
import type { LlmProvider, LlmRequest } from '@relavium/llm';
import { expect, it } from 'vitest';
import { installed, installedDriver, model, provider } from './installed-driver.test-support.js';
import { checkTrialUsage, originals, readerFixture } from './release-run.test-support.js';
import { releaseInput } from './release-input.js';
import { recoveryHistory, type RecoveryAccess } from './review-recovery.js';
import { offlineResolution, stop, textTurn } from './test-support.js';

function gate() {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

function trial() {
  const ordinary: LlmRequest[] = [];
  const readers: LlmRequest[] = [];
  const parent = gate(),
    child = gate();
  let pendingParent: LlmRequest['signal'];
  let pendingChild: LlmRequest['signal'];
  let block = () => {};
  const fixture = readerFixture(provider);
  const reader = fixture.providers.resolveProvider(provider, model);
  if (!reader) throw Error('No reader');
  const scripted: LlmProvider = {
    ...reader,
    stream: async function* (request, key, options) {
      const last = request.messages.at(-1);
      const message =
        last?.role === 'user'
          ? last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ')
          : '';
      if (
        ['Hello', 'Parent in progress', 'Ordinary follow-up'].some((line) => message.includes(line))
      ) {
        ordinary.push(request);
        if (message.includes('Parent in progress')) {
          yield { type: 'text_delta', text: 'Partial parent answer' };
          pendingParent = request.signal;
          await parent.wait;
          yield stop();
        } else yield* textTurn('Ordinary response');
        return;
      }
      readers.push(request);
      if (readers.length === 3) {
        block();
        yield { type: 'text_delta', text: 'Reading original values' };
        pendingChild = request.signal;
        await child.wait;
        yield stop();
        return;
      }
      yield* reader.stream(request, key, options);
    },
  };
  return {
    providers: {
      ...fixture.providers,
      ...offlineResolution((id) => (id === provider ? scripted : undefined)),
    },
    parent,
    child,
    ordinary,
    readers,
    paused: (pause: () => void) => {
      block = pause;
    },
    parentSignal: () => pendingParent,
    childSignal: () => pendingChild,
  };
}

const cases = [true, false].flatMap((home) => ['stop', 'disable'].map((mode) => ({ home, mode })));
it.skipIf(!installed).each(cases)(
  'keeps parent abort separate from $mode home=$home',
  async ({ home, mode }) => {
    const rig = trial();
    let enabled = true;
    let retained = 0;
    let access: RecoveryAccess | undefined;
    const path = await installedDriver(home, (cwd, dbpath) => ({
      providers: rig.providers,
      pilot: {
        releasePilot: {
          enabled: (p, m, n) => enabled && p === provider && m === model && n === 20,
          recovery: (sessionId) =>
            (access = {
              sessionId,
              project: 'a'.repeat(64),
              recipient: 'b'.repeat(64),
              current: () => true,
              policyRevision: () => 0,
              permits: () => true,
              now: Date.now,
            }),
          capture: () => {
            const { plan, pages } = originals(2);
            return releaseInput(
              plan,
              {
                project: cwd,
                selector: 'release',
                excluded: [],
                current: () => true,
                canRead: () => true,
              },
              {},
              pages,
            );
          },
        },
      },
      check: async (ctx) => {
        const owner = ctx.reports?.activity?.delegations?.operator?.release;
        const offer = owner?.review(true);
        if (!owner || !offer?.storage || !ctx.onAbort || !access) throw Error('Missing pilot');
        const run = owner.confirm(offer, offer.storage);
        if (!run) throw Error('Review not started');
        const db = createClient(dbpath);
        let turn: Promise<void> | undefined;
        try {
          const { sessionId } = access;
          const store = createSessionStore(db.db);
          const totals = () => store.loadSessionCostBreakdown(sessionId);
          expect(run.branch('s1', 'paused')).toBe(true);
          rig.paused(() => run.hold('spending', true));
          await expect.poll(() => rig.childSignal()?.aborted).toBe(false);
          const before = run.inspect();
          expect(before).toMatchObject({ busy: true, spendingHeld: true, verified: 1 });
          expect(rig.readers).toHaveLength(3);
          turn = ctx.processLine('Parent in progress');
          await expect.poll(() => rig.parentSignal()?.aborted).toBe(false);
          ctx.onAbort();
          expect(rig.parentSignal()?.aborted).toBe(true);
          expect(rig.childSignal()?.aborted).toBe(false);
          await expect.poll(() => totals().rows[0]?.conservativeMicrocents).toBeGreaterThan(0);
          const first = totals().rows[0]?.conservativeMicrocents ?? 0;
          expect(totals().totalCostMicrocents).toBe(350 * (2 + Number(home)));
          rig.parent.release();
          await turn;
          await expect.poll(() => totals().totalCostMicrocents).toBe(350 * (3 + Number(home)));
          expect(run.inspect().reason).toBeUndefined();
          expect(run.inspect().spendingHeld).toBe(true);
          if (mode === 'stop') expect(run.stopRemaining(before.generation)).toBe(true);
          else enabled = false;
          expect(run.inspect().reason).toBe(mode === 'stop' ? 'stopped' : 'withdrawn');
          expect(rig.childSignal()?.aborted).toBe(true);
          await expect.poll(() => totals().rows[0]?.conservativeMicrocents).toBeGreaterThan(first);
          // The two conservative commitments survive late recovery (ADR-0074).
          // Neither is a second realized charge.
          retained = totals().rows[0]?.conservativeMicrocents ?? 0;
          expect(retained).toBeGreaterThan(first);
          const paid = totals().totalCostMicrocents;
          expect(paid).toBe(350 * (3 + Number(home)));
          rig.child.release();
          await run.done;
          expect(rig.readers).toHaveLength(3);
          expect(totals().totalCostMicrocents).toBe(paid + 350);
          enabled = false;
          expect(await owner.dismiss(run)).toBe(true);
          expect(owner.review()).toBeUndefined();
          await ctx.processLine('Ordinary follow-up');
          expect(rig.ordinary).toHaveLength(2 + Number(home));
          expect(JSON.stringify(rig.ordinary.at(-1)?.messages)).not.toContain('s0-c0-m0');
          expect(totals().rows[0]?.conservativeMicrocents).toBe(retained);
          checkTrialUsage(
            totals(),
            model,
            5 + Number(home),
            350 * (5 + Number(home)),
            false,
            retained,
          );
        } finally {
          rig.parent.release();
          rig.child.release();
          run.stop();
          try {
            await Promise.all([turn, run.done]);
          } finally {
            db.sqlite.close();
          }
        }
      },
    }));
    if (!access) throw Error('No history audience');
    const db = createClient(path);
    try {
      const history = recoveryHistory(db.db, access);
      const entries = history.list();
      expect(entries).toHaveLength(1);
      const [entry] = entries;
      if (!entry) throw Error('Missing saved result');
      const saved = history.inspect(entry.key);
      expect(saved.report).toMatchObject({ complete: false, supported: 1 });
      expect(saved.evidence(1)?.revision).toBe(1);
      expect(saved.cost).toBe(1050);
      expect(saved.uncertain).toBe(0);
      checkTrialUsage(
        createSessionStore(db.db).loadSessionCostBreakdown(access.sessionId),
        model,
        5 + Number(home),
        350 * (5 + Number(home)),
        false,
        retained,
      );
      expect(rig.readers).toHaveLength(3);
    } finally {
      db.sqlite.close();
    }
  },
  25000,
);

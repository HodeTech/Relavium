/** Exercise each host separately using the inventory-checked package. */
import { createClient, createSessionStore, createSessionReviewStore } from '@relavium/db';
import { compareCodeUnits } from '@relavium/shared';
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
      // A stopped turn and the next message can share a single user envelope.
      const message =
        last?.role === 'user'
          ? last.content.findLast(
              (part) =>
                part.type === 'text' &&
                ['Hello', 'Parent in progress', 'Ordinary follow-up'].includes(part.text),
            )
          : undefined;
      if (message?.type === 'text') {
        ordinary.push(request);
        if (message.text === 'Parent in progress') {
          yield { type: 'text_delta', text: 'Partial parent answer' };
          pendingParent = request.signal;
          await parent.wait;
          yield stop();
        } else
          yield* textTurn(
            message.text === 'Ordinary follow-up' ? 'Reply after rollback' : 'Welcome',
          );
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
          await expect.poll(() => rig.childSignal()?.aborted, { timeout: 4000 }).toBe(false);
          await expect
            .poll(() => run.inspect().available, { timeout: 4000 })
            .toBe(offer.cap - 350 * (2 + Number(home)) - (offer.residents * offer.perReader) / 2);
          const before = run.inspect();
          expect(before).toMatchObject({ busy: true, spendingHeld: true, verified: 1 });
          expect(rig.readers).toHaveLength(3);
          expect(store.loadSession(sessionId)?.totalConservativeMicrocents).toBe(0);
          const readerHold = offer.perReader / 2;
          expect(before.available).toBe(
            offer.cap - 350 * (2 + Number(home)) - readerHold * before.running,
          );
          turn = ctx.processLine('Parent in progress');
          await expect.poll(() => rig.parentSignal()?.aborted, { timeout: 4000 }).toBe(false);
          const parentHold = before.available - run.inspect().available;
          expect(parentHold).toBeGreaterThan(0);
          ctx.onAbort();
          expect(rig.parentSignal()?.aborted).toBe(true);
          expect(rig.childSignal()?.aborted).toBe(false);
          await expect
            .poll(() => totals().rows[0]?.conservativeMicrocents, { timeout: 4000 })
            .toBeGreaterThan(0);
          expect(store.loadSession(sessionId)?.totalConservativeMicrocents).toBe(parentHold);
          expect(totals().totalCostMicrocents).toBe(350 * (2 + Number(home)));
          rig.parent.release();
          await turn;
          await expect
            .poll(() => totals().totalCostMicrocents, { timeout: 4000 })
            .toBe(350 * (3 + Number(home)));
          const afterParent = run.inspect();
          expect(afterParent.reason).toBeUndefined();
          expect(afterParent).toMatchObject({
            spendingHeld: true,
            busy: true,
            running: before.running,
            verified: 1,
          });
          expect(afterParent.running).toBeGreaterThan(0);
          expect(totals().rows[0]?.conservativeMicrocents).toBe(parentHold);
          expect(rig.childSignal()?.aborted).toBe(false);
          if (mode === 'stop') expect(run.stopRemaining(before.generation)).toBe(true);
          else enabled = false;
          expect(run.inspect().reason).toBe(mode === 'stop' ? 'stopped' : 'withdrawn');
          expect(rig.childSignal()?.aborted).toBe(true);
          await expect
            .poll(() => totals().rows[0]?.conservativeMicrocents, { timeout: 4000 })
            .toBeGreaterThan(parentHold);
          // The two conservative commitments survive late recovery (ADR-0074).
          // Neither is a second realized charge.
          retained = parentHold + readerHold;
          expect(totals().rows[0]?.conservativeMicrocents).toBe(retained);
          const paid = totals().totalCostMicrocents;
          expect(paid).toBe(350 * (3 + Number(home)));
          rig.child.release();
          await run.done;
          expect(rig.readers).toHaveLength(3);
          const settled = run.inspect();
          expect(settled).toMatchObject({
            busy: false,
            running: 0,
            requests: 3,
            microcents: 1050,
            storageFailed: false,
            remainingExposure: 0,
          });
          expect(totals().totalCostMicrocents).toBe(paid + 350);
          enabled = false;
          // The expiry watcher may have retired the withdrawn operation.
          if (owner.current) {
            expect(owner.current).toBe(run);
            await owner.dismiss(run);
          }
          expect(owner.current).toBeUndefined();
          expect(owner.review()).toBeUndefined();
          await ctx.processLine('Ordinary follow-up');
          expect(rig.ordinary).toHaveLength(2 + Number(home));
          expect(JSON.stringify(rig.ordinary.at(-1)?.messages)).not.toContain('s0-c0-m0');
          expect(totals().rows[0]?.conservativeMicrocents).toBe(retained);
          expect(store.loadSession(sessionId)?.totalConservativeMicrocents).toBe(retained);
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
      const charges = createSessionReviewStore(db.db, access.now).usage(
        access.sessionId,
        entry.key.operation,
      );
      // Use the actual third wire request to identify the interrupted sibling.
      const message = rig.readers[2]?.messages.at(-1);
      const ids = Array.from(
        new Set(JSON.stringify(message?.content ?? []).match(/s0-c[1-4]-m[0-4]/gu)),
      );
      expect(ids).toHaveLength(5);
      const target = Number(ids[0]?.[4]) + 1;
      expect(ids.toSorted(compareCodeUnits)).toEqual(
        Array.from({ length: 5 }, (_, n) => 's0-c' + (target - 1) + '-m' + n),
      );
      expect(new Set(charges.map((c) => c.childRunId)).size).toBe(5);
      expect(
        charges
          .toSorted((a, b) => a.position - b.position)
          .map((c) => [c.position, c.usage?.calls, c.usage?.costMicrocents]),
      ).toEqual(
        Array.from({ length: 5 }, (_, i) => {
          const calls = i === 0 ? 2 : i + 1 === target ? 1 : 0;
          return [i + 1, calls, calls * 350];
        }),
      );
      expect(saved.report.results.map((r) => r.state)).toEqual(
        Array.from({ length: 20 }, (_, i) => {
          if (i === 0) return 'supported';
          if (i >= 5) return 'unstarted';
          if (mode === 'disable') return 'pending';
          return i + 1 === target ? 'uncertain' : 'stopped';
        }),
      );
      expect(saved.cost).toBe(1050);
      expect(saved.uncertain).toBe(0);
      const store = createSessionStore(db.db);
      expect(store.loadSession(access.sessionId)?.totalConservativeMicrocents).toBe(retained);
      expect(store.loadMessages(access.sessionId).slice(-2)).toMatchObject([
        { role: 'user', content: [{ type: 'text', text: 'Ordinary follow-up' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Reply after rollback' }] },
      ]);
      checkTrialUsage(
        store.loadSessionCostBreakdown(access.sessionId),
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
);

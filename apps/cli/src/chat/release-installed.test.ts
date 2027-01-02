import { strict as assert } from 'node:assert';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createClient, createSessionStore } from '@relavium/db';
import type { ChatDriveContext } from '../commands/chat.js';
import { createProviderResolver } from '../engine/providers.js';
import { offlineResolution, scriptedProvider } from './test-support.js';
import { exerciseComparison, scriptedReadings } from './comparison.test-support.js';
import { installedDriver, installed, provider, model } from './installed-driver.test-support.js';
import { recoveryHistory, type RecoveryAccess } from './review-recovery.js';
import type { ReleasePilot } from './release-host.js';
import { releaseInput } from './release-input.js';
import {
  trialInventory,
  checkTrialUsage,
  originals,
  readerFixture,
} from './release-run.test-support.js';

// Start with the complete roster. A missing receipt or pending child must
// fail the trial even if the expected number of other children settled.
function checkChildren(
  db: ReturnType<typeof createClient>,
  parent: string,
  count: number,
  calls: 1 | 2,
) {
  const rows = z
    .array(
      z.object({
        child_run_id: z.string(),
        calls: z.literal(calls),
        pending_invocations: z.literal(0),
        unknown_calls: z.literal(0),
        unpriced_calls: z.literal(0),
        cost_microcents: z.literal(calls * 350),
        input_tokens: z.literal(calls * 10),
        output_tokens: z.literal(calls * 5),
      }),
    )
    .parse(
      db.sqlite
        .prepare(
          `
   SELECT c.child_run_id, u.calls, u.pending_invocations, u.unknown_calls,
          u.unpriced_calls, u.cost_microcents, u.input_tokens, u.output_tokens
   FROM session_children c LEFT JOIN session_child_usage u USING (child_run_id)
   WHERE c.session_id=?`,
        )
        .all(parent),
    );
  assert.equal(rows.length, count);
  assert.equal(new Set(rows.map((row) => row.child_run_id)).size, count);
  return rows.length;
}

const choices = [false, true].flatMap((repair) => [false, true].map((home) => ({ home, repair })));
it.skipIf(!installed).each(choices)(
  'checks installed comparison home=$home repair=$repair',
  async ({ home, repair }) => {
    const readings = scriptedReadings();
    const adapter = {
      ...scriptedProvider([]),
      stream: readings.stream,
      generate: vi.fn(readings.generate),
    };
    const dbpath = await installedDriver(home, (_cwd, path) => ({
      providers: {
        ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
        ...offlineResolution((id) => (id === provider ? adapter : undefined)),
        keyFor: () => 'test-key',
      },
      pilot: { comparisonPilot: 6, comparisonRootCheck: true },
      check: async (ctx) => {
        const db = createClient(path);
        try {
          const store = createSessionStore(db.db);
          const id = store.listSessions()[0]?.id;
          if (!id) throw Error('Missing parent session');
          await exerciseComparison(
            home ? 'home-chat' : 'standalone-chat',
            ctx.reports?.activity,
            readings,
            6,
            repair,
            {
              line: (line) => ctx.processLine(line),
              cost: () => store.loadSessionCostBreakdown(id).totalCostMicrocents,
            },
          );
          expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain('member3');
        } finally {
          db.sqlite.close();
        }
      },
    }));
    const db = createClient(dbpath);
    try {
      const store = createSessionStore(db.db);
      const id = store.listSessions()[0]?.id;
      if (!id) throw Error('Missing persisted parent');
      const attempts = 6 + Number(repair);
      checkChildren(db, id, attempts, 1);
      expect(readings.calls).toHaveLength(attempts + 5 + Number(home));
      const cost = (readings.calls.length - 1) * 350 + 1300;
      // The scripted adapter returns 10/5 on each stream and 30/20
      // on its single non-streaming request.
      expect(adapter.generate).toHaveBeenCalledTimes(1);
      checkTrialUsage(store.loadSessionCostBreakdown(id), model, readings.calls.length, cost, true);
      console.log(
        'PACKED_COMPARISON',
        JSON.stringify({ home, repair, attempts, requests: readings.calls.length, cost }),
      );
    } finally {
      db.sqlite.close();
    }
  },
  30000,
);
const cases = [2, 10, 20].flatMap((sections) =>
  choices.map(({ home, repair }) => ({ sections, home, repair })),
);
it.skipIf(!installed).each(cases)(
  'checks installed release with $sections sections home=$home repair=$repair',
  async ({ home, sections, repair }) => {
    const size = sections * 10;
    let measuredMs: number | undefined;
    const inventory = trialInventory(sections, repair);
    let fail = repair;
    const { requests, receipts, providers, greeted } = readerFixture(provider, false, home);
    let access: RecoveryAccess | undefined;
    let microcents = 0;
    const dbpath = await installedDriver(home, (cwd) => {
      const releasePilot: ReleasePilot = {
        // Exercise the separately reviewed ceiling at the largest size.
        ...(size === 200 ? { readerCeilingMs: 10000 } : {}),
        enabled: (p, m, n) => p === provider && m === model && n === size,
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
        capture: (sessionId, project) => {
          expect(project).toBe(cwd);
          const { plan, pages } = originals(sections);
          const input = releaseInput(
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
          if (!input) throw Error('Missing source');
          return {
            ...input,
            scope: (lease, live) => {
              const scope = input.scope(lease, live),
                fs = scope.host.fs;
              if (!fs) throw Error('Missing read scope');
              return {
                ...scope,
                host: {
                  fs: {
                    ...fs,
                    readFile: (path, options, signal) => {
                      if (fail && path === 's0-c1-m4.json') {
                        fail = false;
                        return Promise.reject(Error('Temporary read failure'));
                      }
                      return fs.readFile(path, options, signal);
                    },
                  },
                },
              };
            },
          };
        },
      };
      async function check(ctx: Pick<ChatDriveContext, 'reports'>) {
        const owner = ctx.reports?.activity?.delegations?.operator?.release;
        if (!owner) throw Error('Missing release owner');
        const v = owner.review(true);
        if (!v || !v.storage) throw Error('Missing review');
        expect(v.readerCeilingMs).toBe(size === 200 ? 10000 : 5000);
        expect(requests).toHaveLength(0);
        const start = performance.now();
        owner.confirm(v, v.storage);
        const run = owner.current;
        if (!run) throw Error('Missing run');
        await run.done;
        if (repair) {
          const initial = run.inspect();
          // Capture counts before validating identity. Hidden history can
          // represent revoked access or expiry even when attempts were made.
          console.log(
            'PACKED_BEFORE_REPAIR',
            JSON.stringify({
              home,
              size,
              elapsed: performance.now() - start,
              attempts: initial.attempts,
              visible: initial.history.length,
              verified: initial.verified,
              pending: initial.pendingReaders.length,
              reason: initial.reason,
              unknown: initial.unknownExposure,
              remainingMs: initial.remainingMs,
              storageFailed: initial.storageFailed,
              canRepair: initial.canRepair,
            }),
          );
          inventory.dispositions(initial, true);
          expect(initial).toMatchObject({
            attempts: size - 1,
            verified: size - 2,
            complete: false,
          });
          const revision = run.repair();
          if (!revision) throw Error('Missing replacement');
          expect(revision).toMatchObject({
            failed: initial.missing[0],
            subject: 's0-c1',
            occurrence: 1,
            required: size + 1,
          });
          expect(run.approve(revision, size + 1)).toBe(true);
          await run.done;
        }
        const status = run.inspect();
        const elapsed = performance.now() - start;
        // Preserve the measured interval even if a later assertion
        // fails. Only the completed test verifies the reopened ledger.
        console.log('PACKED_TIMING', JSON.stringify({ home, size, repair, elapsed }));
        measuredMs = elapsed;
        const expected = size + Number(repair);
        expect(status).toMatchObject({
          complete: true,
          attempts: expected,
          verified: size,
          observations: size * 5,
          reads: size * 5 + 4 * Number(repair),
          requests: 2 * expected,
          storageFailed: false,
        });
        expect(requests).toHaveLength(2 * expected);
        expect(receipts).toHaveLength(status.reads);
        for (const entry of status.history) {
          const granted = run
            .timing(entry.attempt)
            .find((event) => event.phase === 'claimed')?.allowanceMs;
          expect(granted).toBeGreaterThanOrEqual(v.readerMs);
          expect(granted).toBeLessThanOrEqual(v.readerCeilingMs);
        }
        inventory.dispositions(status);
        inventory.live(status, receipts);
        microcents = status.microcents;
        console.log(
          'PACKED_RESULT',
          JSON.stringify({
            home,
            size,
            roots: Number(greeted()),
            elapsed,
            requests: requests.length,
            reads: status.reads,
            observations: status.observations,
            microcents,
          }),
        );
      }

      return { pilot: { releasePilot }, providers, check };
    });
    if (!access) throw Error('Missing recovery access');
    for (let t = 0; t < 2; t++) {
      const db = createClient(dbpath);
      try {
        const children = checkChildren(db, access.sessionId, size + Number(repair), 2);
        assert.equal(microcents, children * 700);
        const led = createSessionStore(db.db).loadSessionCostBreakdown(access.sessionId);
        if (!t)
          console.log(
            'CHECKED_LEDGER',
            JSON.stringify({
              children,
              cost: led.totalCostMicrocents,
              readerCost: microcents,
            }),
          );
        checkTrialUsage(
          led,
          model,
          requests.length + Number(home),
          microcents + 350 * Number(home),
        );
        const history = recoveryHistory(db.db, access);
        const entries = history.list();
        expect(entries).toHaveLength(1);
        const [entry] = entries;
        if (!entry) throw Error('Missing review');
        const saved = history.inspect(entry.key);
        expect(saved.report).toMatchObject({
          complete: true,
          supported: size,
          observations: size * 5,
          unchecked: [],
        });
        expect(saved.cost).toBe(microcents);
        expect(saved.uncertain).toBe(0);
        expect(saved.report.results).toEqual(
          Array.from({ length: size }, (_, i) => ({ position: i + 1, state: 'supported' })),
        );
        inventory.recovered(saved.evidence, 'all');
      } finally {
        db.sqlite.close();
      }
    }
    expect(measuredMs).toBeDefined();
    expect(requests).toHaveLength(2 * (size + Number(repair)));
    expect(greeted()).toBe(home);
    // Keep the qualification gate, after all ledger and reopen checks.
    if (process.env['RELAVIUM_RELEASE_TIMING'] === '1')
      expect(measuredMs).toBeLessThanOrEqual(60000);
  },
  110000,
);

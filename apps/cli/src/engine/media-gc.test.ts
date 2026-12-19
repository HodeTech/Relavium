import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createMediaReferenceStore,
  FilesystemMediaStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedRun } from '../test-support.js';
import {
  runHostMediaGc,
  sweepHostMediaBestEffort,
  sweepMediaAtTerminal,
  type MediaGcDeps,
} from './media-gc.js';

const H = (c: string): string => `media://sha256-${c.repeat(64)}`;

/** A fake CAS recording deletes + returning a fixed `{handle, mtimeMs}` listing — isolates the orchestration. */
function fakeCas(handles: Array<{ handle: string; mtimeMs: number }> = []): {
  store: MediaGcDeps['casStore'];
  deleted: string[];
} {
  const deleted: string[] = [];
  return {
    deleted,
    store: {
      sweepTemporaries: () => Promise.resolve({ removed: 0, retained: 0, reasons: {} }),
      delete: (handle) => {
        deleted.push(handle);
        return Promise.resolve();
      },
      listHandles: () => Promise.resolve(handles),
    },
  };
}

/** A fake reference junction; `removeCount` lets a test exercise the `> 0` reclaim guard. */
function fakeRefs(over: {
  expired?: string[];
  objectHandles?: string[];
  runRefRunIds?: string[];
  removeCount?: (runId: string) => number;
}): { refs: MediaGcDeps['references']; removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    refs: {
      reclaimExpired: () => over.expired ?? [],
      removeRunReferences: (runId) => {
        removed.push(runId);
        return over.removeCount?.(runId) ?? 1;
      },
      listObjectHandles: () => over.objectHandles ?? [],
      runReferenceRunIds: () => over.runRefRunIds ?? [],
    },
  };
}

/** Base deps with the orphan age-guard disabled (orphanMinAgeMs 0) and a fixed clock, so a test opts into age. */
function baseDeps(over: Partial<MediaGcDeps>): MediaGcDeps {
  return {
    casStore: fakeCas().store,
    references: fakeRefs({}).refs,
    isReclaimableRun: () => true,
    hasOtherActiveRuns: () => false,
    graceMs: 0,
    now: () => 10_000,
    orphanMinAgeMs: 0,
    currentRunId: 'current',
    ...over,
  };
}

describe('runHostMediaGc (2.S/D-GC, ADR-0042 §4)', () => {
  it.each(['grace', 'orphan'] as const)(
    '%s synchronous entry refusal joins prior work and does not start later deletes',
    async (batch) => {
      let release: () => void = () => undefined;
      const raw = new Promise<void>((resolve) => {
        release = resolve;
      });
      const cause = new Error('Synthetic synchronous entry refusal.');
      const handles = [H('a'), H('b'), H('c')];
      const cas = fakeCas(
        batch === 'orphan' ? handles.map((handle) => ({ handle, mtimeMs: 0 })) : [],
      );
      const deletion = vi.fn((handle: string) => {
        if (handle === handles[0]) return raw;
        throw cause;
      });
      let settled = false;
      const result = runHostMediaGc(
        baseDeps({
          casStore: { ...cas.store, delete: deletion },
          references: fakeRefs({ expired: batch === 'grace' ? handles : [] }).refs,
        }),
      ).then(
        () => {
          settled = true;
          return undefined;
        },
        (failure: unknown) => {
          settled = true;
          return failure;
        },
      );
      try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(deletion.mock.calls.map(([handle]) => handle)).toEqual(handles.slice(0, 2));
        expect(settled, 'GC_SYNC_REFUSAL_RETAINS_ENTERED_SIBLING').toBe(false);
      } finally {
        release();
        await result;
      }
      expect(await result).toBe(cause);
    },
  );

  it('reclaim-retry: sweeps ONLY reclaimable (settled), non-current runs with lingering run-refs', async () => {
    const { refs, removed } = fakeRefs({ runRefRunIds: ['settled-a', 'active-b', 'current'] });
    const report = await runHostMediaGc(
      baseDeps({
        references: refs,
        isReclaimableRun: (id) => id === 'settled-a', // active-b is live; current is excluded by id
      }),
    );
    expect(removed).toEqual(['settled-a']);
    expect(report.reclaimedRuns).toBe(1);
  });

  it('reclaim-retry: a run whose removeRunReferences returns 0 is NOT counted as reclaimed', async () => {
    const { refs } = fakeRefs({
      runRefRunIds: ['a', 'b'],
      removeCount: (id) => (id === 'a' ? 0 : 1), // `a` had no rows left to remove
    });
    const report = await runHostMediaGc(baseDeps({ references: refs, currentRunId: 'x' }));
    expect(report.reclaimedRuns).toBe(1); // only `b`
  });

  it('grace-GC: deletes the CAS bytes of every grace-expired handle reclaimExpired returns', async () => {
    const cas = fakeCas();
    const { refs } = fakeRefs({ expired: [H('a'), H('b')] });
    const report = await runHostMediaGc(baseDeps({ casStore: cas.store, references: refs }));
    expect(cas.deleted).toEqual([H('a'), H('b')]);
    expect(report.graceReclaimed).toBe(2);
  });

  it('orphan-sweep: deletes settled row-less blobs (no media_objects row), keeps the known ones', async () => {
    const cas = fakeCas([
      { handle: H('a'), mtimeMs: 0 },
      { handle: H('b'), mtimeMs: 0 },
      { handle: H('c'), mtimeMs: 0 },
    ]);
    const { refs } = fakeRefs({ objectHandles: [H('a')] }); // only `a` has a row
    const report = await runHostMediaGc(baseDeps({ casStore: cas.store, references: refs }));
    expect(cas.deleted).toEqual([H('b'), H('c')]); // the row-less orphans, never `a`
    expect(report.orphansDeleted).toBe(2);
    expect(report.orphanSweepRan).toBe(true);
  });

  it('orphan-sweep: age-guard SKIPS a fresh blob, DELETES one exactly at the cutoff (strict > skip)', async () => {
    // now 10_000, orphanMinAgeMs 5_000 ⇒ settledBefore 5_000. The skip is `mtimeMs > settledBefore`, so a blob
    // AT the boundary (mtimeMs === 5_000, age exactly the window) is deleted; a younger one is protected.
    const cas = fakeCas([
      { handle: H('old'), mtimeMs: 1_000 }, // older than the window → deleted
      { handle: H('boundary'), mtimeMs: 5_000 }, // exactly at the window (age === orphanMinAgeMs) → deleted
      { handle: H('fresh'), mtimeMs: 9_999 }, // within the window → protected
    ]);
    const { refs } = fakeRefs({ objectHandles: [] });
    const report = await runHostMediaGc(
      baseDeps({ casStore: cas.store, references: refs, now: () => 10_000, orphanMinAgeMs: 5_000 }),
    );
    expect(cas.deleted).toEqual([H('old'), H('boundary')]); // the fresh blob alone is protected
    expect(report.orphansDeleted).toBe(2);
  });

  it('orphan-sweep: SKIPPED entirely while another run is active (protects a concurrent writer)', async () => {
    const cas = fakeCas([{ handle: H('a'), mtimeMs: 0 }]);
    const temporarySweep = vi.spyOn(cas.store, 'sweepTemporaries');
    const report = await runHostMediaGc(
      baseDeps({ casStore: cas.store, hasOtherActiveRuns: () => true }),
    );
    expect(cas.deleted).toEqual([]);
    expect(report.orphansDeleted).toBe(0);
    expect(report.orphanSweepRan).toBe(false);
    expect(temporarySweep, 'MEDIA_TEMP_SWEEP_INDEPENDENT').toHaveBeenCalledTimes(1);
  });

  it('runs the steps in order: reclaim retry → grace GC → orphan sweep (the fresh-window ordering)', async () => {
    // The grace GC (step 2) must run AFTER the reclaim retry (step 1) so a handle the retry just dropped to zero
    // refs keeps the fresh window removeRunReferences gave it, rather than being reclaimed the same pass. The
    // invariant is structural (unobservable in one pass — the handle is referenced when grace would otherwise
    // run, or fresh-windowed after), so pin the CALL ORDER directly.
    const calls: string[] = [];
    const refs: MediaGcDeps['references'] = {
      runReferenceRunIds: () => ['settled'],
      removeRunReferences: () => {
        calls.push('removeRunReferences');
        return 1;
      },
      reclaimExpired: () => {
        calls.push('reclaimExpired');
        return [];
      },
      listObjectHandles: () => {
        calls.push('listObjectHandles');
        return [];
      },
    };
    await runHostMediaGc(
      baseDeps({ references: refs, isReclaimableRun: () => true, currentRunId: 'x' }),
    );
    expect(calls).toEqual(['removeRunReferences', 'reclaimExpired', 'listObjectHandles']);
  });
});

describe('sweepHostMediaBestEffort (the run/gate run-end wrapper — real db + CAS)', () => {
  let client: DbClient;
  let casRoot: string;
  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    casRoot = mkdtempSync(join(tmpdir(), 'relavium-gc-cas-'));
  });
  afterEach(() => {
    try {
      client.sqlite.close();
    } catch {
      // already closed by a test
    }
    rmSync(casRoot, { recursive: true, force: true });
  });

  it('returns a report on the happy path (empty db + CAS ⇒ nothing reclaimed)', async () => {
    const report = await sweepHostMediaBestEffort({
      db: client.db,
      casRoot,
      currentRunId: 'run-1',
    });
    expect(report).toEqual({
      reclaimedRuns: 0,
      graceReclaimed: 0,
      orphansDeleted: 0,
      orphanSweepRan: true,
    });
  });

  it('swallows a fault and returns undefined — a GC failure is never a run-correctness break', async () => {
    client.sqlite.close(); // any store query now throws — the wrapper must not propagate it
    const report = await sweepHostMediaBestEffort({
      db: client.db,
      casRoot,
      currentRunId: 'run-1',
    });
    expect(report).toBeUndefined();
  });

  it('reclaims a terminal run’s lingering ref but DEFERS the orphan sweep while another run is active', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'terminal-run', state: 'completed' });
    await seedRun(client.db, { slug: 'wf', runId: 'active-run', state: 'running' });
    const refs = createMediaReferenceStore(client.db);
    refs.recordObject({ handle: H('a'), mimeType: 'image/png', modality: 'image', byteLength: 5 });
    refs.addReference(H('a'), 'run', 'terminal-run'); // a crash-dropped run-ref on the terminal run
    refs.addReference(H('a'), 'run', 'active-run'); // a legitimately-live ref on the running run

    const report = await sweepHostMediaBestEffort({
      db: client.db,
      casRoot,
      currentRunId: 'gate-run',
      orphanMinAgeMs: 0,
    });
    expect(report?.reclaimedRuns).toBe(1); // ONLY the terminal run — never the active (running) one
    expect(report?.orphanSweepRan).toBe(false); // the active run defers the sweep (TOCTOU protection)
    // The active run keeps its ref; the terminal run's ref is gone.
    expect(refs.runReferenceRunIds()).toEqual(['active-run']);
  });

  it('PRESERVES a PAUSED run’s media ref and DEFERS the orphan sweep — paused media must survive a cross-process resume', async () => {
    // The single highest-stakes invariant of the deletion surface: a paused run's media MUST survive — it backs a
    // human-gate / budget cross-process resume. The protection rests entirely on 'paused' being ABSENT from
    // TERMINAL_RUN_STATUSES (so its run-ref is never reclaimed) and PRESENT in the active set (so it defers the
    // destructive orphan sweep). Pin it at the real-DB integration level so a future status-set regression that
    // would delete a paused run's media mid-resume fails CI.
    await seedRun(client.db, {
      slug: 'wf',
      runId: 'paused-run',
      state: 'paused',
      gate: { gateId: 'g1', gateType: 'approval' }, // parked on a human gate — the canonical resume scenario
    });
    const refs = createMediaReferenceStore(client.db);
    refs.recordObject({ handle: H('a'), mimeType: 'image/png', modality: 'image', byteLength: 5 });
    refs.addReference(H('a'), 'run', 'paused-run'); // a legitimately-live ref on the paused run
    const cas = new FilesystemMediaStore(casRoot);
    const orphan = await cas.put(new Uint8Array([9, 9, 9, 9]), 'audio/L16'); // a row-less blob the sweep WOULD delete if it ran

    const report = await sweepHostMediaBestEffort({
      db: client.db,
      casRoot,
      currentRunId: 'gate-run',
      orphanMinAgeMs: 0, // even with the age-guard off, the paused run must defer the sweep
    });
    expect(report?.reclaimedRuns).toBe(0); // the paused run is NON-terminal — its ref is NEVER reclaimed
    expect(report?.orphanSweepRan).toBe(false); // a paused run counts as active — the destructive sweep defers
    expect(report?.orphansDeleted).toBe(0);
    expect(refs.runReferenceRunIds()).toEqual(['paused-run']); // the ref survives for the resume
    await expect(cas.get(orphan)).resolves.toBeDefined(); // sweep deferred ⇒ even a row-less blob survives
  });

  it('reclaims the run-refs of a GONE run (no live history row — soft-deleted / pruned)', async () => {
    // A run-ref whose run is absent from live history (`loadRun` undefined) is a retention leak: its ref kept the
    // handle's refcount > 0 forever. The reclaim retry treats a GONE run as reclaimable (status === undefined),
    // so its lingering ref is swept. (No `seedRun` for `pruned-run` → no `runs` row ⇒ loadRun returns undefined.)
    const refs = createMediaReferenceStore(client.db);
    refs.recordObject({ handle: H('a'), mimeType: 'image/png', modality: 'image', byteLength: 5 });
    refs.addReference(H('a'), 'run', 'pruned-run');

    const report = await sweepHostMediaBestEffort({
      db: client.db,
      casRoot,
      currentRunId: 'gate-run',
      orphanMinAgeMs: 0,
    });
    expect(report?.reclaimedRuns).toBe(1); // the gone run's lingering ref was reclaimed
    expect(refs.runReferenceRunIds()).toEqual([]); // ...and no run-ref lingers
  });

  it('sweeps a row-less CAS orphan when no run is active (the current run is excluded)', async () => {
    const cas = new FilesystemMediaStore(casRoot);
    const orphan = await cas.put(new Uint8Array([1, 2, 3, 4]), 'audio/L16'); // bytes written, NO media_objects row recorded
    const report = await sweepHostMediaBestEffort({
      db: client.db,
      casRoot,
      currentRunId: 'run-1',
      orphanMinAgeMs: 0,
      // Inject a clock a minute in the FUTURE so `settledBefore` (now − 0) is unambiguously past the orphan's
      // filesystem `mtimeMs`. Without it (`now = Date.now`), a coarse/rounded-up mtime can land above the
      // just-captured `now`, so `mtimeMs <= settledBefore` is false and the orphan is skipped as a concurrent
      // writer — the source of this test's flake.
      now: () => Date.now() + 60_000,
    });
    expect(report?.orphanSweepRan).toBe(true);
    expect(report?.orphansDeleted).toBe(1);
    await expect(cas.get(orphan)).rejects.toThrow(); // the orphan bytes are gone
  });
});

describe('sweepMediaAtTerminal (the shared run/gate run-end GC guard)', () => {
  let client: DbClient;
  beforeEach(() => {
    client = createClient(':memory:');
  });
  afterEach(() => {
    client.sqlite.close();
  });

  /** A `sweep` spy of the real sweeper's shape, recording every args object it was called with. */
  function spySweep(impl?: typeof sweepHostMediaBestEffort): {
    sweep: typeof sweepHostMediaBestEffort;
    calls: Array<Parameters<typeof sweepHostMediaBestEffort>[0]>;
  } {
    const calls: Array<Parameters<typeof sweepHostMediaBestEffort>[0]> = [];
    const sweep: typeof sweepHostMediaBestEffort =
      impl ??
      ((args) => {
        calls.push(args);
        return Promise.resolve(undefined);
      });
    return { sweep, calls };
  }

  recordingCase('records one failed sweep and ignores a skipped sweep', async () => {
    await verifyRecording(['media_cleanup_failed'], async () => {
      const { sweep, calls } = spySweep();
      for (const isTerminal of [false, true])
        await sweepMediaAtTerminal({
          sweep,
          isTerminal,
          db: client.db,
          casRoot: '/PRIVATE_PATH',
          currentRunId: 'PRIVATE_RUN',
          graceMs: undefined,
        });
      expect(calls).toHaveLength(1);
    });
  });
  it('does NOT sweep on a non-terminal (paused) outcome', async () => {
    const { sweep, calls } = spySweep();
    await sweepMediaAtTerminal({
      sweep,
      isTerminal: false,
      db: client.db,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: undefined,
    });
    expect(calls).toHaveLength(0);
  });

  it('does NOT sweep when db is undefined (the in-memory unit/harness path)', async () => {
    const { sweep, calls } = spySweep();
    await sweepMediaAtTerminal({
      sweep,
      isTerminal: true,
      db: undefined,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: undefined,
    });
    expect(calls).toHaveLength(0);
  });

  it('does NOT sweep when casRoot is undefined', async () => {
    const { sweep, calls } = spySweep();
    await sweepMediaAtTerminal({
      sweep,
      isTerminal: true,
      db: client.db,
      casRoot: undefined,
      currentRunId: 'r1',
      graceMs: undefined,
    });
    expect(calls).toHaveLength(0);
  });

  it('sweeps with the configured graceMs when terminal + fully wired', async () => {
    const { sweep, calls } = spySweep();
    await sweepMediaAtTerminal({
      sweep,
      isTerminal: true,
      db: client.db,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: 12345,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      db: client.db,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: 12345,
    });
  });

  it('OMITS the graceMs key when it is undefined (so the GC default 7-day window applies)', async () => {
    const { sweep, calls } = spySweep();
    await sweepMediaAtTerminal({
      sweep,
      isTerminal: true,
      db: client.db,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: undefined,
    });
    expect(calls).toHaveLength(1);
    expect('graceMs' in (calls[0] ?? {})).toBe(false); // conditional-spread omitted the key, never graceMs: undefined
  });

  it.each([undefined, 1, 0])('respects the original remaining budget %s', async (remaining) => {
    const { sweep, calls } = spySweep();
    const budget = { deadline: () => 3000, remainingMs: () => remaining };
    await sweepMediaAtTerminal({
      sweep,
      isTerminal: true,
      db: client.db,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: undefined,
      budget,
    });
    expect(calls, 'TERMINAL_MEDIA_MAINTENANCE_ENTRY_BUDGET').toHaveLength(remaining === 0 ? 0 : 1);
  });

  it('still joins a sweep entered before expiry without renewing the budget', async () => {
    let remaining = 1;
    let release: () => void = () => undefined;
    const raw = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined);
    });
    const sweep = vi.fn(() => raw);
    let settled = false;
    const pending = sweepMediaAtTerminal({
      sweep,
      isTerminal: true,
      db: client.db,
      casRoot: '/cas',
      currentRunId: 'r1',
      graceMs: undefined,
      budget: { deadline: () => 3000, remainingMs: () => remaining },
    }).then(() => {
      settled = true;
    });
    try {
      expect(sweep).toHaveBeenCalledOnce();
      remaining = 0;
      await Promise.resolve();
      expect(settled, 'ENTERED_MEDIA_SWEEP_REMAINS_OWED').toBe(false);
    } finally {
      release();
      await pending;
    }
    expect(settled).toBe(true);
  });

  it('SWALLOWS a throwing sweep — the run-end GC must NEVER fail the run', async () => {
    const { sweep } = spySweep(() => Promise.reject(new Error('gc boom')));
    await expect(
      sweepMediaAtTerminal({
        sweep,
        isTerminal: true,
        db: client.db,
        casRoot: '/cas',
        currentRunId: 'r1',
        graceMs: undefined,
      }),
    ).resolves.toBeUndefined();
  });
});

describe('native CAS physical containment through both host GC paths (ADR-0105)', () => {
  it.each(['grace', 'orphan'] as const)(
    '%s GC refuses a symlinked shard and never deletes its sibling bytes',
    async (kind) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-gc-containment-')));
      try {
        const casRoot = join(root, 'cas');
        const sibling = join(root, 'sibling');
        mkdirSync(casRoot);
        mkdirSync(sibling);
        const bytes = Buffer.from('correct-hash GC sibling');
        const digest = createHash('sha256').update(bytes).digest('hex');
        const handle = 'media://sha256-' + digest;
        const outsideFile = join(sibling, digest.slice(2));
        writeFileSync(outsideFile, bytes);
        symlinkSync(sibling, join(casRoot, digest.slice(0, 2)), 'junction');
        const references = fakeRefs(kind === 'grace' ? { expired: [handle] } : {}).refs;
        await expect(
          runHostMediaGc(
            baseDeps({
              casStore: new FilesystemMediaStore(casRoot),
              references,
              now: () => Date.now() + 60_000,
            }),
          ),
        ).rejects.toThrow(/admitted/);
        expect(readFileSync(outsideFile)).toEqual(bytes);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

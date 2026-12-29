import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { planUndo, UndoApplyRefusal, type UndoWorkspace } from './plan.js';
import { applyUndo } from './revert.js';
import { undoDigest } from './files.js';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { appendFile, mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as yieldToLoop } from 'node:timers/promises';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodeUndoIndex, encodeUndoRecord, type UndoRecord } from './index-codec.js';
import { UndoJournal, type UndoJournalOptions } from './journal.js';
import { ChatUndo } from './session.js';
import { withOwnedAsyncClaim } from '../instructions/owned-state-claim.js';
import { openUndoRoot } from './owner.js';
import { sweepEndedUndo } from './sweep.js';

const roots: string[] = [];
const publicationIdentity = { dev: '1', ino: '42', birthNs: '100' };

async function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'relavium-undo-journal-'));
  roots.push(home);
  const workspace = join(home, 'workspace');
  await mkdir(workspace, { mode: 0o700 });
  const options: UndoJournalOptions = {
    home,
    workspace,
    sessionId: randomUUID(),
    config: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
  };
  const folder = join(home, '.relavium', 'undo-v1', options.sessionId);
  const journal = new UndoJournal(options);
  const before = Buffer.from([0, 0xff, 0xe8]);
  const after = Buffer.from('edited');
  const input = {
    op: 'write',
    path: join(workspace, 'example'),
    pre: {
      bytes: before.length,
      sha256: undoDigest(before),
      identity: publicationIdentity,
    },
    post: { bytes: after.length, sha256: undoDigest(after) },
  } as const;
  return { options, folder, journal, before, input };
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true });
});

describe('the workspace-owned undo journal', () => {
  it('settles only after preserving exact binary evidence and a private durable intent', async () => {
    const { folder, journal, before, input } = await fixture();
    const capture = await journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    expect(await readFile(join(folder, '1.pre'))).toEqual(before);
    expect(decodeUndoIndex(await readFile(join(folder, 'index.ndjson')))).toEqual([capture.entry]);
    if (process.platform !== 'win32') {
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      expect((await stat(join(folder, '1.pre'))).mode & 0o777).toBe(0o600);
    }
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    expect(journal.readOnlyIndex.entries.get(1)?.settled).toEqual({
      t: 'settlement',
      v: 1,
      n: 1,
      identity: publicationIdentity,
      dirs: [],
    });
    await journal.close();
  });

  it.skipIf(process.platform !== 'darwin')(
    'checks inherited snapshot ACLs before writing any bytes',
    async () => {
      const { folder, journal, before, input } = await fixture();
      const first = await journal.begin(input, before);
      if ('state' in first) throw new Error(first.reason);
      await first.voidBeforeEffect();
      execFileSync('/bin/chmod', ['+a', 'everyone allow read,file_inherit', folder]);
      try {
        expect(await journal.begin(input, before)).toEqual({
          state: 'uncovered',
          reason: 'store_unavailable',
        });
        await expect(stat(join(folder, '2.pre'))).rejects.toHaveProperty('code', 'ENOENT');
        expect((await readFile(join(folder, '2.pre.tmp'))).length).toBe(0);
      } finally {
        execFileSync('/bin/chmod', ['-N', folder]);
        await journal.close();
      }
    },
  );

  it('excludes a second writer and permits an ended session on the original workspace', async () => {
    const { journal, before, input, options } = await fixture();
    const capture = await journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    const second = new UndoJournal(options);
    await second.openExisting();
    expect(second.coverageFor(before.length)).toEqual({
      state: 'uncovered',
      reason: 'store_unavailable',
    });
    await journal.close();

    const other = join(options.home, 'other');
    await mkdir(other);
    const misplaced = new UndoJournal({ ...options, workspace: other });
    await misplaced.openExisting();
    expect(misplaced.coverageFor(before.length).state).toBe('uncovered');

    const resumed = new UndoJournal(options);
    await resumed.openExisting();
    const next = await resumed.begin(input, before);
    if ('state' in next) throw new Error(next.reason);
    expect(next.entry).toMatchObject({ n: 2, u: 2 });
    await next.voidBeforeEffect();
    await resumed.close();
  });

  it('retains a torn tail and does not authorize more effects through an unreadable journal', async () => {
    const { folder, journal, before, input, options } = await fixture();
    const capture = await journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    capture.leaveUnsettled();
    await journal.close();
    const path = join(folder, 'index.ndjson');
    await appendFile(path, '{"t":"settle');
    const torn = await readFile(path);

    const resumed = new UndoJournal(options);
    await resumed.openExisting();
    expect(await resumed.begin(input, before)).toEqual({
      state: 'uncovered',
      reason: 'store_unavailable',
    });
    expect(await readFile(path)).toEqual(torn);
    expect(await readFile(join(folder, '1.pre'))).toEqual(before);
    await resumed.close();
  });

  it('appends the first intent after an interrupted index creation', async () => {
    const { folder, journal, before, input, options } = await fixture();
    const initial = await journal.begin(input, before);
    if ('state' in initial) throw new Error(initial.reason);
    initial.leaveUnsettled();
    await journal.close();
    await writeFile(join(folder, 'index.ndjson'), '');
    const reopened = new UndoJournal(options);
    const capture = await reopened.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    expect(capture.entry.n).toBe(1);
    await capture.voidBeforeEffect();
    await reopened.close();
  });

  it('retains every image when an expired folder contains an unexpected entry', async () => {
    const { folder, journal, options, input, before } = await fixture();
    const capture = await journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    await journal.close();
    const old = Date.now() / 1000 - 30 * 86_400;
    await utimes(join(folder, 'index.ndjson'), old, old);
    const unexpected = join(folder, 'operator-file');
    await writeFile(unexpected, 'keep', { mode: 0o600 });
    expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('incomplete');
    expect(await readFile(join(folder, '1.pre'))).toEqual(before);
    expect(await readFile(unexpected, 'utf8')).toBe('keep');
    await rm(unexpected);
    await expect.poll(() => sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('complete');
    await expect(stat(folder)).rejects.toHaveProperty('code', 'ENOENT');
  });

  it('reclaims an eligible folder containing more than one pass of image names', async () => {
    const { folder, journal, options, input, before } = await fixture();
    const capture = await journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    await journal.close();
    for (let n = 2; n <= 650; n++)
      await writeFile(join(folder, `${n}.pre`), before, { mode: 0o600 });
    const old = Date.now() / 1000 - 30 * 86_400;
    await utimes(join(folder, 'index.ndjson'), old, old);
    // Hold the elapsed-time budget steady so this case exercises the per-pass name limit.
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('incomplete');
      await expect.poll(() => sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('complete');
      await expect(stat(folder)).rejects.toHaveProperty('code', 'ENOENT');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an expired session resumed between scanning and cleanup', async () => {
    const { folder, journal, options, input, before } = await fixture();
    const capture = await journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    await journal.close();
    const old = Date.now() / 1000 - 30 * 86_400;
    await utimes(join(folder, 'index.ndjson'), old, old);
    const resumed = new UndoJournal(options);
    const resume = yieldToLoop().then(() => resumed.openExisting());
    try {
      await expect.poll(() => sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('complete');
      await resume;
      expect(resumed.coverageFor(before.length)).toEqual({ state: 'covered' });
      expect(await readFile(join(folder, '1.pre'))).toEqual(before);
    } finally {
      await resume;
      await resumed.close();
    }
  });

  it.each([false, true])(
    'continues a sweep interrupted after intent, with the empty staging directory present: %s',
    async (directoryExists) => {
      const { folder, journal, options, input, before } = await fixture();
      const capture = await journal.begin(input, before);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.settle({ identity: publicationIdentity, dirs: [] });
      await journal.close();
      const marker = join(folder, '.owner.json');
      const old = Date.now() - 30 * 86_400_000;
      const owner: unknown = JSON.parse(await readFile(marker, 'utf8'));
      if (owner === null || typeof owner !== 'object') throw new Error('Missing owner marker.');
      await writeFile(marker, JSON.stringify({ ...owner, sweepStartedAt: old }));
      if (directoryExists) await mkdir(join(folder, '.sweep-images'), { mode: 0o700 });

      await expect.poll(() => sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('complete');
      await expect(stat(folder)).rejects.toHaveProperty('code', 'ENOENT');
    },
  );

  it.skipIf(process.env['RELAVIUM_UNDO_TIMINGS'] !== '1')(
    'bounds a sweep of 2,000 session directories and yields to other terminal work',
    async () => {
      const { options, journal, input, before } = await fixture();
      const capture = await journal.begin(input, before);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.voidBeforeEffect();
      // Leave one live owner, and keep the other directories deliberately unmarked.
      const root = join(options.home, '.relavium', 'undo-v1');
      const ids = Array.from({ length: 1_999 }, () => randomUUID());
      for (const id of ids) await mkdir(join(root, id), { mode: 0o700 });
      await appendFile(join(root, '.sessions.ndjson'), `${ids.join('\n')}\n`);
      const start = performance.now();
      let yielded = false;
      const paint = yieldToLoop().then(() => {
        yielded = true;
      });
      try {
        expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('incomplete');
        const elapsed = performance.now() - start;
        expect(yielded).toBe(true);
        expect(elapsed).toBeLessThanOrEqual(100);
        const cursor = Number(await readFile(join(root, '.sweep-cursor'), 'utf8'));
        expect(cursor).toBeGreaterThan(0);
        expect(cursor).toBeLessThanOrEqual(512);
        expect((await stat(join(root, options.sessionId))).isDirectory()).toBe(true);
        console.log(`Undo sweep 2,000 directories ${elapsed.toFixed(3)} ms, ${cursor} slots`);
      } finally {
        await paint;
        await journal.close();
      }
    },
  );

  it.skipIf(process.env['RELAVIUM_UNDO_TIMINGS'] !== '1')(
    'loads and retains the check view of 500 entries within budget',
    async () => {
      const { before, folder, input, journal, options } = await fixture();
      const capture = await journal.begin(input, before);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.voidBeforeEffect();
      await journal.close();
      const records: UndoRecord[] = [];
      for (let n = 1; n <= 500; n++) {
        records.push(
          {
            t: 'entry',
            v: 1,
            n,
            u: n,
            at: Date.now(),
            op: 'create',
            path: join(options.workspace, `item-${n}`),
            post: input.post,
          },
          { t: 'settlement', v: 1, n, identity: publicationIdentity, dirs: [] },
        );
      }
      await writeFile(join(folder, 'index.ndjson'), Buffer.concat(records.map(encodeUndoRecord)));
      const cold: number[] = [];
      const warm: number[] = [];
      for (let index = 0; index < 22; index++) {
        const session = new ChatUndo(options);
        const start = performance.now();
        const first = await session.list();
        const loaded = performance.now();
        const second = await session.list();
        const reread = performance.now();
        expect(first).toHaveLength(500);
        expect(second).toHaveLength(500);
        if (index >= 2) {
          cold.push(loaded - start);
          warm.push(reread - loaded);
        }
        await session.journal.close();
      }
      for (const [kind, times] of [
        ['cold', cold],
        ['warm', warm],
      ] as const) {
        const p95 = times.sort((a, b) => a - b)[18];
        if (p95 === undefined) throw new Error('Missing timing evidence.');
        process.stdout.write(`Undo Check 500 entries ${kind} p95 ${p95.toFixed(3)} ms\n`);
        expect(p95).toBeLessThanOrEqual(50);
      }
    },
    60_000,
  );

  it('checks complete fit before releasing any older turn', async () => {
    const { journal, input, folder } = await fixture();
    const image = Buffer.alloc(8 * 1024 * 1024, 0x61);
    const change = {
      ...input,
      pre: { ...input.pre, bytes: image.length, sha256: undoDigest(image) },
    };
    for (let i = 0; i < 2; i++) {
      const capture = await journal.begin(change, image);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.settle({ identity: publicationIdentity, dirs: [] });
    }
    expect(await journal.coverageForEntry(change)).toEqual({
      state: 'uncovered',
      reason: 'store_full',
    });
    expect(await journal.begin(change, image)).toEqual({
      state: 'uncovered',
      reason: 'store_full',
    });
    expect(journal.readOnlyIndex.releasedThrough).toBe(0);
    await expect(stat(join(folder, '1.pre'))).resolves.toHaveProperty('size', image.length);
    journal.nextTurn();
    const capture = await journal.begin(change, image);
    if ('state' in capture) throw new Error(capture.reason);
    expect(journal.readOnlyIndex.releasedThrough).toBe(1);
    await expect(stat(join(folder, '1.pre'))).rejects.toHaveProperty('code', 'ENOENT');
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    await journal.close();
  });

  it('recovers an unreferenced next image and preserves an unresolved reverse image', async () => {
    const { folder, options, journal, input, before } = await fixture();
    const image = Buffer.alloc(8 * 1024 * 1024, 0xa7);
    const large = {
      ...input,
      pre: { ...input.pre, bytes: image.length, sha256: undoDigest(image) },
    };
    for (let i = 0; i < 2; i++) {
      const capture = await journal.begin(large, image);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.settle({ identity: publicationIdentity, dirs: [] });
    }
    await journal.recordRevert({ t: 'revert', v: 1, id: 1, from: 1, at: Date.now() });
    await journal.recordRevert({
      t: 'reverse_intent',
      v: 1,
      id: 1,
      n: 2,
      step: 0,
      path: input.path,
    });
    await journal.close();
    const orphan = join(folder, '3.pre');
    await writeFile(orphan, before, { mode: 0o600 });
    const resumed = new UndoJournal(options);
    await resumed.openExisting();
    await expect(stat(orphan)).rejects.toHaveProperty('code', 'ENOENT');
    expect(await resumed.coverageForEntry(large)).toEqual({
      state: 'uncovered',
      reason: 'store_full',
    });
    await expect(stat(join(folder, '2.pre'))).resolves.toHaveProperty('size', image.length);
    await resumed.close();
  });

  it('queues an inspection notice for an undo with only an unconfirmed outcome', async () => {
    const { options, input, before } = await fixture();
    const undo = new ChatUndo(options);
    const capture = await undo.journal.begin(input, before);
    if ('state' in capture) throw new Error(capture.reason);
    await capture.settle({ identity: publicationIdentity, dirs: [] });
    await undo.journal.recordRevert({ t: 'revert', v: 1, id: 1, from: 1, at: Date.now() });
    await undo.journal.recordRevert({
      t: 'reverse_intent',
      v: 1,
      id: 1,
      n: 1,
      step: 0,
      path: input.path,
    });
    await undo.journal.recordRevert({
      t: 'undone',
      v: 1,
      id: 1,
      n: 1,
      step: 0,
      result: 'kept',
      why: 'needs inspection',
    });
    await undo.journal.recordRevert({
      t: 'finished',
      v: 1,
      id: 1,
      files: 1,
      restored: 0,
      deleted: 0,
      skipped: 1,
    });
    expect(undo.pendingNote()).toMatchObject({
      ids: [1],
      notice: { changed: 0, kept: 0, uncertain: 1, keptPaths: ['example'] },
    });
    await undo.noteDelivered([1]);
    expect(undo.pendingNote()).toBeUndefined();
    await undo.journal.close();
  });

  it.skipIf(process.env['RELAVIUM_UNDO_TIMINGS'] !== '1')(
    'captures a prepared image at or below the five millisecond p95 target',
    async () => {
      for (const bytes of [1024, 65536, 1048576]) {
        const { journal, input } = await fixture();
        const image = Buffer.alloc(bytes, 0xa7);
        const change = {
          ...input,
          pre: { ...input.pre, bytes, sha256: undoDigest(image) },
        };
        const times: number[] = [];
        for (let i = 0; i < 1020; i++) {
          const start = performance.now();
          const capture = await journal.begin(change, image);
          if ('state' in capture) throw new Error(capture.reason);
          if (i >= 20) times.push(performance.now() - start);
          await capture.voidBeforeEffect();
        }
        const p95 = times.sort((a, b) => a - b)[949];
        if (p95 === undefined) throw new Error('Missing timing evidence.');
        process.stdout.write(`Undo capture ${bytes} bytes p95 ${p95.toFixed(3)} ms\n`);
        expect(p95).toBeLessThanOrEqual(5);
        await journal.close();
      }
    },
    120_000,
  );
});

recordingCase(
  'reports an uncertain reverse write and damaged evidence but keeps stale checks quiet',
  async () => {
    const cases = [
      ['stale', []],
      ['uncertain', ['write_uncertain']],
      ['damaged', ['storage_failed']],
      ['missing', ['storage_failed']],
      ['unreadable', ['access_failed']],
      ['recheck', ['access_failed']],
      ['busy', ['access_failed']],
      ['outside', []],
    ] as const;
    for (const [mode, expected] of cases) {
      const { journal, before, input, folder } = await fixture();
      try {
        const capture = await journal.begin(input, before);
        if ('state' in capture) throw new Error(capture.reason);
        await capture.settle({ identity: publicationIdentity, dirs: [] });
        let confirmed = false;
        const workspace: UndoWorkspace = {
          observe: (path) =>
            confirmed && mode === 'recheck'
              ? Promise.resolve({ kind: 'blocked' as const, why: 'unreadable now' as const })
              : Promise.resolve({
                  kind: 'file' as const,
                  canonical: path,
                  ...input.post,
                  identity: publicationIdentity,
                }),
          apply: async (_effect, _image, beforePublish) => {
            if (mode === 'stale') throw new UndoApplyRefusal('changed since');
            if (mode === 'outside') throw new UndoApplyRefusal('outside scope now');
            if (mode === 'unreadable') throw new UndoApplyRefusal('unreadable now');
            if (mode === 'busy') throw new UndoApplyRefusal('in use');
            await beforePublish();
            throw new Error('PRIVATE_REVERSE');
          },
        };
        const plan = await planUndo(journal.readOnlyIndex, capture.entry.u, workspace);
        confirmed = true;
        if (mode === 'damaged') await writeFile(join(folder, '1.pre'), 'bad');
        if (mode === 'missing') await rm(join(folder, '1.pre'));
        await verifyRecording([...expected], async () => {
          const result = await applyUndo(journal, plan, workspace);
          expect(result.needsInspection).toBe(mode === 'uncertain');
          expect(result.rows[0]?.status).toBe('kept');
          if (mode === 'unreadable' || mode === 'recheck')
            expect(result.rows[0]?.why).toBe('unreadable now');
        });
      } finally {
        await journal.close();
      }
    }
  },
);

recordingCase(
  'skips a competing Undo root writer without recording a cleanup failure',
  async () => {
    const { options, journal, before, input } = await fixture();
    try {
      const capture = await journal.begin(input, before);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.voidBeforeEffect();
      await verifyRecording([], async () => {
        const root = openUndoRoot(options.home, false);
        if (!root) throw new Error('Missing journal root');
        await withOwnedAsyncClaim(root, '.claim', async () => {
          expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('incomplete');
        });
        const competing = new Database(join(options.home, '.relavium', 'undo-v1', '.claim'), {
          fileMustExist: true,
        });
        try {
          competing.exec('BEGIN EXCLUSIVE');
          expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('incomplete');
        } finally {
          competing.close();
        }
        await expect
          .poll(() => sweepEndedUndo(options.home, 14, 64 * 1024 * 1024))
          .toBe('complete');
      });
    } finally {
      await journal.close();
    }
  },
);

recordingCase(
  'distinguishes a failed background sweep from a skipped or bounded pass',
  async () => {
    const { options } = await fixture();

    await verifyRecording([], async () => {
      expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('complete');
      const clock = vi.spyOn(performance, 'now');
      try {
        await mkdir(join(options.home, '.relavium', 'undo-v1'), { recursive: true, mode: 0o700 });
        clock.mockReturnValueOnce(0).mockReturnValue(200);
        expect(await sweepEndedUndo(options.home, 14, 64 * 1024 * 1024)).toBe('incomplete');
      } finally {
        clock.mockRestore();
      }
    });
    const broken = await fixture();
    await mkdir(join(broken.options.home, '.relavium'), { mode: 0o700 });
    await writeFile(join(broken.options.home, '.relavium', 'undo-v1'), 'PRIVATE_UNDO', {
      mode: 0o600,
    });
    const session = new ChatUndo(broken.options);
    const [warning] = await verifyRecording(['cleanup_failed'], async () => {
      session.startSweep();
      await vi.waitFor(() => expect(session.describe().cleanupIncomplete).toBe(true));
      session.startSweep();
      await yieldToLoop();
    });
    expect(warning?.stage).toBe('cleanup');
  },
);

recordingCase(
  'reports a retained undo image without revoking a successful restoration',
  async () => {
    const { journal, before, input } = await fixture();
    try {
      const capture = await journal.begin(input, before);
      if ('state' in capture) throw new Error(capture.reason);
      await capture.settle({ identity: publicationIdentity, dirs: [] });
      const workspace: UndoWorkspace = {
        observe: (path) =>
          Promise.resolve({
            kind: 'file' as const,
            canonical: path,
            ...input.post,
            identity: publicationIdentity,
          }),
        apply: async (_effect, _image, beforePublish) => {
          await beforePublish();
          return publicationIdentity;
        },
      };
      const plan = await planUndo(journal.readOnlyIndex, capture.entry.u, workspace);
      vi.spyOn(journal, 'reclaim').mockRejectedValueOnce(new Error('PRIVATE_IMAGE'));
      await verifyRecording(['cleanup_failed'], async () => {
        expect(await applyUndo(journal, plan, workspace)).toMatchObject({
          restored: 1,
          needsInspection: false,
        });
        expect(journal.readOnlyIndex.retired.has(capture.entry.n)).toBe(true);
      });
    } finally {
      await journal.close();
    }
  },
);

recordingCase(
  'records failed Undo storage once across load, capture, settlement and notice callbacks',
  async () => {
    await verifyRecording(
      [
        'storage_failed',
        'storage_failed',
        'persistence_failed',
        'persistence_failed',
        'persistence_failed',
        'persistence_failed',
      ],
      async () => {
        for (const mode of [
          'read',
          'create',
          'capture',
          'settle',
          'notice',
          'delivered',
        ] as const) {
          const { options, folder, input, before } = await fixture();
          const undo = new ChatUndo(options);
          const { journal } = undo;
          try {
            if (mode === 'read' || mode === 'create') {
              await mkdir(join(options.home, '.relavium'), { mode: 0o700 });
              await writeFile(join(options.home, '.relavium', 'undo-v1'), 'PRIVATE_INDEX', {
                mode: 0o600,
              });
              if (mode === 'read') await expect(undo.list()).rejects.toThrow();
              else
                expect(await journal.begin(input, before)).toMatchObject({
                  reason: 'store_unavailable',
                });
              expect(journal.unavailable).toBe(true);
              continue;
            }
            const capture = await journal.begin(input, before);
            if ('state' in capture) throw new Error(capture.reason);
            const settle = () => capture.settle({ identity: publicationIdentity, dirs: [] });
            if (mode !== 'settle') await settle();
            if (mode === 'delivered')
              await journal.recordRevert({ t: 'revert', v: 1, id: 1, from: 1, at: Date.now() });
            await appendFile(join(folder, 'index.ndjson'), 'x');
            if (mode === 'capture')
              expect(await journal.begin(input, before)).toMatchObject({
                reason: 'store_unavailable',
              });
            else if (mode === 'settle') await expect(settle()).rejects.toThrow();
            else if (mode === 'notice') await expect(undo.firstTeachingNotice()).rejects.toThrow();
            else await expect(undo.noteDelivered([1])).rejects.toThrow();
            expect(journal.unavailable).toBe(true);
          } finally {
            await journal.close();
          }
        }
      },
    );
  },
);

recordingCase(
  'observes failed release accounting but not an ordinary release or an excluded size',
  async () => {
    for (const mode of ['normal', 'void', 'reclaim'] as const) {
      const { journal, before, input, folder } = await fixture();
      try {
        await verifyRecording(mode === 'normal' ? [] : ['cleanup_failed'], async () => {
          expect(journal.coverageFor(9 * 1024 * 1024)).toMatchObject({
            state: 'uncovered',
            reason: 'file_over_8_mib',
          });
          const capture = await journal.begin(input, before);
          if ('state' in capture) throw new Error(capture.reason);
          if (mode !== 'normal') await rm(join(folder, '..', '.capacity.json'));
          if (mode === 'reclaim') {
            await capture.settle({ identity: publicationIdentity, dirs: [] });
            await journal.recordRevert({ t: 'revert', v: 1, id: 1, from: 1, at: Date.now() });
            await journal.recordRevert({
              t: 'undone',
              v: 1,
              id: 1,
              n: 1,
              step: 0,
              result: 'already_restored',
            });
            await journal.recordRevert({ t: 'retired', v: 1, id: 1, n: 1 });
            await journal.reclaim(capture.entry);
          } else await capture.voidBeforeEffect();
        });
      } finally {
        await journal.close();
      }
    }
  },
);

recordingCase('records a failed directory checkpoint before an unsettled write', async () => {
  const { folder, journal, input } = await fixture();
  try {
    const path = join(input.path, 'nested');
    const capture = await journal.begin({ op: 'mkdir', path, plannedDirs: [input.path, path] });
    if ('state' in capture) throw new Error(capture.reason);
    const parent = { path: input.path, identity: publicationIdentity };
    try {
      await verifyRecording([], () => capture.createdDirectory(parent));
      await appendFile(join(folder, 'index.ndjson'), 'x');
      await verifyRecording(['persistence_failed'], async () => {
        await expect(
          capture.createdDirectory({ path, identity: { ...publicationIdentity, ino: '43' } }),
        ).rejects.toThrow('could not be made durable');
      });
    } finally {
      capture.leaveUnsettled();
    }
    expect(journal.unavailable).toBe(true);
    const entry = journal.readOnlyIndex.entries.get(capture.entry.n);
    expect(entry?.directories).toEqual([parent]);
    expect(entry?.settled).toBeUndefined();
  } finally {
    await journal.close();
  }
});

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatUndo } from '../../undo/session.js';
import { undoDigest } from '../../undo/files.js';
import { replayUndoIndex, type UndoRecord } from '../../undo/index-codec.js';
import { planUndo } from '../../undo/plan.js';
import { applyUndo } from '../../undo/revert.js';
import { createNodeFsEnvironment } from './fs.js';
import * as nativeMetadata from './fs-native-metadata.js';

const homes: string[] = [];

async function fixture() {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'relavium-structural-'));
  homes.push(home);
  const workspace = join(home, 'workspace');
  await mkdir(workspace, { mode: 0o700 });
  const options = {
    home,
    workspace,
    sessionId: randomUUID(),
    config: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
  };
  const session = new ChatUndo(options);
  const undo = session.journal;
  const { capability: fs, undoWorkspace } = createNodeFsEnvironment({
    tier: 'project',
    workspaceDir: workspace,
    operatorHomeDir: home,
    structuralOperations: true,
    readOnly: false,
    undo,
  });
  if (
    fs.prepareStructural === undefined ||
    fs.prepareWrite === undefined ||
    undoWorkspace === undefined
  )
    throw new Error('Fixture has no undo-enabled filesystem.');
  return {
    workspace,
    options,
    undo,
    session,
    prepare: fs.prepareStructural.bind(fs),
    prepareWrite: fs.prepareWrite.bind(fs),
    undoWorkspace,
  };
}

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { force: true, recursive: true });
});

describe('checked structural file tools', () => {
  it.each(['next', 'last'] as const)(
    'never adopts a concurrent replacement for the %s reviewed directory',
    async (race) => {
      const { undo, workspace, prepareWrite } = await fixture();
      const begin = undo.begin.bind(undo);
      const path = race === 'next' ? 'base/new/report.md' : 'base/report.md';
      const original = vi.spyOn(undo, 'begin').mockImplementation(async (...args) => {
        const capture = await begin(...args);
        if ('state' in capture) return capture;
        return {
          ...capture,
          createdDirectory: async (dir) => {
            await capture.createdDirectory(dir);
            if (race === 'next') await mkdir(join(dir.path, 'new'));
            else {
              await rename(dir.path, dir.path + '-old');
              await mkdir(dir.path);
            }
          },
        };
      });
      try {
        const prepared = await prepareWrite({
          kind: 'write',
          path,
          content: 'hello',
          createDirs: true,
        });
        try {
          expect(prepared.foldersToCreate).toBe(race === 'next' ? 2 : 1);
          await expect(prepared.execute()).rejects.toMatchObject({
            runErrorCode: 'effect_needs_attention',
          });
          expect(existsSync(join(workspace, path))).toBe(false);
          expect(undo.readOnlyIndex.entries.get(1)?.settled).toBeUndefined();
        } finally {
          await prepared.release();
        }
      } finally {
        original.mockRestore();
        await undo.close();
      }
    },
  );

  it('retires a proved native mkdir refusal without claiming that an effect needs inspection', async () => {
    const { undo, workspace, prepare } = await fixture();
    const native = await nativeMetadata.loadNativeMetadataWriteAdapter();
    if (!nativeMetadata.supportsStructuralChanges(native))
      throw new Error('The fixture needs a structural native adapter.');
    const rejected: nativeMetadata.NativeStructuralAdapter = {
      ...native,
      makeCheckedDirectory: () =>
        Promise.reject(new Error('RELAVIUM_NATIVE_WRITE:changed:not_needed')),
    };
    const load = vi
      .spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter')
      .mockResolvedValue(rejected);
    try {
      const requested = await prepare({ kind: 'mkdir', path: 'refused' });
      const mutated = vi.fn<() => void>();
      try {
        await expect(
          requested.execute(undefined, { onCheckedMutation: mutated }),
        ).rejects.toMatchObject({ reason: 'stale_file' });
        expect(existsSync(join(workspace, 'refused'))).toBe(false);
        expect(
          mutated,
          'a refusal that changed nothing reports no mutation',
        ).not.toHaveBeenCalled();
        expect(requested.didMutate?.()).toBe(false);
        expect(undo.readOnlyIndex.entries.get(1)?.settled).toBe('void');
      } finally {
        await requested.release();
      }
    } finally {
      load.mockRestore();
      await undo.close();
    }
  });

  it('treats a directory created with an unverified native result as an uncertain write', async () => {
    const { undo, workspace, prepare, prepareWrite } = await fixture();
    const native = await nativeMetadata.loadNativeMetadataWriteAdapter();
    if (!nativeMetadata.supportsStructuralChanges(native))
      throw new Error('The fixture needs a structural native adapter.');
    const mkdir = native.makeCheckedDirectory?.bind(native);
    if (mkdir === undefined) throw new Error('The fixture needs a native directory operation.');
    const unverified: nativeMetadata.NativeStructuralAdapter = {
      ...native,
      async makeCheckedDirectory(...args) {
        await mkdir(...args);
        return {};
      },
    };
    const mock = vi
      .spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter')
      .mockResolvedValue(unverified);
    const mutated = vi.fn<() => void>();
    try {
      const file = await prepareWrite({
        kind: 'write',
        path: 'new/report.md',
        content: 'ok',
        createDirs: true,
      });
      try {
        await expect(file.execute()).rejects.toMatchObject({
          runErrorCode: 'effect_needs_attention',
        });
        expect(existsSync(join(workspace, 'new'))).toBe(true);
        expect(existsSync(join(workspace, 'new/report.md'))).toBe(false);
        expect(undo.readOnlyIndex.entries.get(1)).toBeDefined();
        expect(undo.readOnlyIndex.entries.get(1)?.settled).toBeUndefined();
      } finally {
        await file.release();
      }
      const requested = await prepare({ kind: 'mkdir', path: 'exists-without-witness' });
      try {
        await expect(
          requested.execute(undefined, { onCheckedMutation: mutated }),
        ).rejects.toMatchObject({ runErrorCode: 'effect_needs_attention' });
        expect(existsSync(join(workspace, 'exists-without-witness'))).toBe(true);
        expect(
          mutated,
          'the host is told once that the project may have changed',
        ).toHaveBeenCalledOnce();
        expect(requested.didMutate?.()).toBe(true);
        expect(undo.readOnlyIndex.entries.get(2)).toBeDefined();
        expect(undo.readOnlyIndex.entries.get(2)?.settled).toBeUndefined();
      } finally {
        await requested.release();
      }
    } finally {
      mock.mockRestore();
      await undo.close();
    }
  });

  it('undoes a call that only created a directory by removing it, and reports the change once', async () => {
    const { session, undo, workspace, prepare, undoWorkspace } = await fixture();
    const release = session.bind(undoWorkspace);
    try {
      const create = await prepare({ kind: 'mkdir', path: 'empty' });
      await create.execute();
      await create.release();
      const plan = await session.preview(1);
      const target = join(workspace, 'empty');
      expect(existsSync(target)).toBe(true);
      const mutated = vi.fn<() => void>();
      expect(await session.revert(plan, mutated)).toMatchObject({ deleted: 1 });
      expect(existsSync(target)).toBe(false);
      expect(mutated).toHaveBeenCalledOnce();
      expect(undo.readOnlyIndex.reverts.size).toBe(1);
    } finally {
      await release();
    }
  });

  it('reports a revert of two changes as one change', async () => {
    const { session, workspace, prepare, undoWorkspace } = await fixture();
    const release = session.bind(undoWorkspace);
    try {
      for (const path of ['first', 'second']) {
        const create = await prepare({ kind: 'mkdir', path });
        await create.execute();
        await create.release();
      }
      const plan = await session.preview(1);
      const mutated = vi.fn<() => void>();
      expect(await session.revert(plan, mutated)).toMatchObject({ deleted: 2 });
      expect(existsSync(join(workspace, 'first'))).toBe(false);
      expect(existsSync(join(workspace, 'second'))).toBe(false);
      expect(mutated, 'two undone entries, one report').toHaveBeenCalledOnce();
    } finally {
      await release();
    }
  });

  it('keeps a file when the final Undo host preflight refuses, and reports no change', async () => {
    const { session, workspace, prepare, undoWorkspace } = await fixture();
    const release = session.bind(undoWorkspace);
    try {
      await writeFile(join(workspace, 'before'), 'original');
      const move = await prepare({ kind: 'move', from: 'before', to: 'after' });
      try {
        await move.execute();
      } finally {
        await move.release();
      }
      const plan = await session.preview(1);
      const load = vi
        .spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter')
        .mockRejectedValueOnce(new Error('Native host preflight unavailable.'));
      const mutate = vi.fn();
      try {
        expect(await session.revert(plan, mutate)).toMatchObject({
          restored: 0,
          skipped: 1,
          needsInspection: false,
          rows: [{ status: 'kept', why: 'unreadable now' }],
        });
        expect(mutate).not.toHaveBeenCalled();
        expect(await readFile(join(workspace, 'after'), 'utf8')).toBe('original');
      } finally {
        load.mockRestore();
      }
    } finally {
      await release();
    }
  });

  it('reports one mutation for nested directories created together, and none for a verified no-op', async () => {
    const { undo, prepare } = await fixture();
    const mutated = vi.fn<() => void>();
    const request = { kind: 'mkdir', path: 'outer/inner' } as const;
    try {
      const first = await prepare(request);
      await first.execute(undefined, { onCheckedMutation: mutated });
      await first.release();
      expect(mutated, 'two directories, one report').toHaveBeenCalledOnce();
      const second = await prepare(request);
      await second.execute(undefined, { onCheckedMutation: mutated });
      expect(second.didMutate?.()).toBe(false);
      await second.release();
      expect(mutated, 'the existing directory changed nothing').toHaveBeenCalledOnce();
    } finally {
      await undo.close();
    }
  });

  it.skipIf(process.env['RELAVIUM_UNDO_TIMINGS'] !== '1')(
    'measures checked apply while restoring 50 real files',
    async () => {
      const { workspace, undo, undoWorkspace, prepareWrite } = await fixture();
      const names = Array.from({ length: 50 }, (_, index) => `apply-${index}.txt`);
      try {
        for (const name of names) {
          await writeFile(join(workspace, name), 'the exact original\n');
          const prepared = await prepareWrite({ kind: 'write', path: name, content: 'edited\n' });
          try {
            await prepared.execute();
          } finally {
            await prepared.release();
          }
        }
        const plan = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
        const times: number[] = [];
        const result = await applyUndo(undo, plan, {
          observe: (path, signal) => undoWorkspace.observe(path, signal),
          apply: async (effect, image, beforePublish) => {
            const start = performance.now();
            const outcome = await undoWorkspace.apply(effect, image, beforePublish);
            times.push(performance.now() - start);
            return outcome;
          },
        });
        expect(result).toMatchObject({ restored: 50, deleted: 0, skipped: 0 });
        for (const name of names)
          expect(await readFile(join(workspace, name), 'utf8')).toBe('the exact original\n');
        expect(times).toHaveLength(50);
        const p95 = times.sort((a, b) => a - b)[47];
        if (p95 === undefined) throw new Error('Missing apply timing evidence.');
        process.stdout.write(`Undo checked apply, 50 files, per-file p95 ${p95.toFixed(3)} ms\n`);
      } finally {
        await undo.close();
      }
    },
  );

  it.skipIf(process.env['RELAVIUM_UNDO_TIMINGS'] !== '1')(
    'checks 200 files and 20 MiB inside the preview budget',
    async () => {
      const { workspace, undo, undoWorkspace } = await fixture();
      const bytes = Buffer.alloc(102400, 'a');
      const digest = undoDigest(bytes);
      const records: UndoRecord[] = [];
      for (let n = 1; n <= 200; n++) {
        const path = join(workspace, `file-${n}`);
        await writeFile(path, bytes);
        const stat = await lstat(path, { bigint: true });
        records.push(
          {
            t: 'entry',
            v: 1,
            n,
            u: 1,
            at: Date.now(),
            op: 'create',
            path,
            post: { bytes: bytes.length, sha256: digest },
          },
          {
            t: 'settlement',
            v: 1,
            n,
            identity: {
              dev: stat.dev.toString(),
              ino: stat.ino.toString(),
              birthNs: stat.birthtimeNs.toString(),
            },
            dirs: [],
          },
        );
      }
      const ledger = replayUndoIndex(records);
      const times: number[] = [];
      for (let i = 0; i < 22; i++) {
        const start = performance.now();
        const plan = await planUndo(ledger, 1, undoWorkspace);
        const elapsed = performance.now() - start;
        expect(
          plan.rows.every((row) => typeof row.main !== 'string' && row.main.kind === 'remove_file'),
        ).toBe(true);
        if (i >= 2) times.push(elapsed);
      }
      const p95 = times.sort((a, b) => a - b)[18];
      if (p95 === undefined) throw new Error('Missing timing evidence.');
      process.stdout.write(`Undo preview 200 files, 20 MiB p95 ${p95.toFixed(3)} ms\n`);
      expect(p95).toBeLessThanOrEqual(150);
      await undo.close();
    },
    60_000,
  );
  it('keeps a checked partial folder creation for later undo', async () => {
    const { undo, prepare, undoWorkspace, workspace } = await fixture();
    const operation = await prepare({ kind: 'mkdir', path: 'outer/inner' });
    const mutated = vi.fn<() => void>();
    await expect(
      operation.execute(
        {
          get aborted() {
            return existsSync(join(workspace, 'outer'));
          },
          addEventListener() {},
          removeEventListener() {},
        },
        { onCheckedMutation: mutated },
      ),
    ).rejects.toThrow();
    await operation.release();
    expect(mutated, 'a partly made folder still counts as a change').toHaveBeenCalledOnce();
    expect(await readdir(join(workspace, 'outer'))).toEqual([]);
    const plan = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
    expect(plan.rows[0]?.directories.map((dir) => dir.path)).toEqual([join(workspace, 'outer')]);
    expect(await applyUndo(undo, plan, undoWorkspace)).toMatchObject({
      restored: 0,
      deleted: 1,
      skipped: 0,
    });
    expect(await readdir(workspace)).toEqual([]);
    await undo.close();
  });

  it('reopens Undo history after removing a created file and keeping a directory with user content', async () => {
    const { session, undo, options, prepareWrite, undoWorkspace, workspace } = await fixture();
    const close = session.bind(undoWorkspace);
    const folder = join(workspace, 'folder');
    const ownFile = join(folder, 'user.txt');
    try {
      const create = await prepareWrite({
        kind: 'write',
        path: 'folder/agent.txt',
        content: 'created',
        createDirs: true,
      });
      try {
        await create.execute();
      } finally {
        await create.release();
      }
      await writeFile(ownFile, 'user-owned content');
      const plan = await session.preview(1);
      expect(await session.revert(plan)).toMatchObject({
        deleted: 1,
        needsInspection: false,
        rows: [{ status: 'deleted', why: 'not empty' }],
      });
      expect(existsSync(join(folder, 'agent.txt'))).toBe(false);
      expect(await readFile(ownFile, 'utf8')).toBe('user-owned content');
      expect(undo.unavailable).toBe(false);
    } finally {
      await close();
    }
    const resumed = new ChatUndo(options);
    try {
      await resumed.journal.openExisting();
      expect(resumed.journal.unavailable).toBe(false);
      expect(resumed.journal.readOnlyIndex.reverts.get(1)?.finished).toMatchObject({ deleted: 1 });
    } finally {
      await resumed.journal.close();
    }
  });

  it('reports a structural mutation before publishing its durable result and only once', async () => {
    const { undo, prepare, workspace } = await fixture();
    const operation = await prepare({ kind: 'mkdir', path: 'outer/inner' });
    const observed: boolean[] = [];
    await operation.execute(undefined, {
      onCheckedMutation: () => {
        observed.push(
          existsSync(join(workspace, 'outer')) &&
            undo.readOnlyIndex.entries.get(1)?.settled === undefined,
        );
      },
    });
    await operation.release();
    expect(observed).toEqual([true]);
    await undo.close();
  });

  it.skipIf(process.platform !== 'darwin')(
    'reverses consecutive checked case-only moves to the original spelling',
    async () => {
      const { undo, prepare, undoWorkspace, workspace } = await fixture();
      await writeFile(join(workspace, 'sample'), 'fixture');
      for (const [from, to] of [
        ['sample', 'Sample'],
        ['Sample', 'SAMPLE'],
      ] as const) {
        undo.nextTurn();
        const operation = await prepare({ kind: 'move', from, to });
        await operation.execute();
        await operation.release();
      }
      expect(await readdir(workspace)).toEqual(['SAMPLE']);
      const plan = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
      expect(await applyUndo(undo, plan, undoWorkspace)).toMatchObject({
        restored: 2,
        deleted: 0,
        skipped: 0,
      });
      expect(await readdir(workspace)).toEqual(['sample']);
      await undo.close();
    },
  );
  it('keeps a user-edited file that matches older bytes at a different identity', async () => {
    const { undo, prepareWrite, undoWorkspace, workspace } = await fixture();
    const path = join(workspace, 'report');
    for (const content of ['draft', 'final']) {
      undo.nextTurn();
      const operation = await prepareWrite({ kind: 'write', path: 'report', content });
      await operation.execute();
      await operation.release();
    }
    await writeFile(path, 'draft');
    const plan = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
    expect(plan.rows.map((row) => row.why)).toEqual(['changed since', 'later change kept']);
    expect(await applyUndo(undo, plan, undoWorkspace)).toMatchObject({
      restored: 0,
      deleted: 0,
      skipped: 2,
    });
    expect(await readFile(path, 'utf8')).toBe('draft');
    await undo.close();
  });
  it.skipIf(process.platform === 'win32')(
    'reverts two writes in reverse order and preserves the original bytes',
    async () => {
      const { undo, prepareWrite, undoWorkspace, workspace } = await fixture();
      const file = join(workspace, 'story');
      await writeFile(file, 'original');
      for (const content of ['first edit', 'second edit']) {
        undo.nextTurn();
        const prepared = await prepareWrite({ kind: 'write', path: 'story', content });
        await prepared.execute();
        await prepared.release();
      }
      const checked = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
      expect(checked.rows.map(({ main }) => (typeof main === 'string' ? main : main.kind))).toEqual(
        ['restore', 'restore'],
      );
      const result = await applyUndo(undo, checked, undoWorkspace);
      expect(result).toMatchObject({ restored: 2, deleted: 0, skipped: 0 });
      expect(await readFile(file, 'utf8')).toBe('original');
      await undo.close();
    },
  );

  it.skipIf(process.platform === 'win32')(
    'keeps a distinct equal-content replacement',
    async () => {
      const { undo, prepareWrite, undoWorkspace, workspace } = await fixture();
      const file = join(workspace, 'story');
      await writeFile(file, 'original');
      const prepared = await prepareWrite({ kind: 'write', path: 'story', content: 'edited' });
      await prepared.execute();
      await prepared.release();
      await rm(file);
      await writeFile(file, 'edited');

      const checked = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
      expect(checked.rows).toMatchObject([{ main: 'kept', why: 'changed since' }]);
      const result = await applyUndo(undo, checked, undoWorkspace);
      expect(result).toMatchObject({ restored: 0, deleted: 0, skipped: 1 });
      expect(await readFile(file, 'utf8')).toBe('edited');
      await undo.close();
    },
  );

  it.skipIf(process.platform === 'win32')(
    'restores a file edited, moved, and edited again across turns',
    async () => {
      const { undo, prepare, prepareWrite, undoWorkspace, workspace } = await fixture();
      await writeFile(join(workspace, 'first'), 'original');
      for (const action of [
        () => prepareWrite({ kind: 'write', path: 'first', content: 'one' }),
        () => prepare({ kind: 'move', from: 'first', to: 'second' }),
        () => prepareWrite({ kind: 'write', path: 'second', content: 'two' }),
        () => prepareWrite({ kind: 'write', path: 'second', content: 'two' }),
      ]) {
        undo.nextTurn();
        const operation = await action();
        await operation.execute();
        await operation.release();
      }
      const plan = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
      expect(plan.rows).toHaveLength(3);
      const result = await applyUndo(undo, plan, undoWorkspace);
      expect(result).toMatchObject({ restored: 3, deleted: 0, skipped: 0 });
      expect(await readFile(join(workspace, 'first'), 'utf8')).toBe('original');
      await expect(readFile(join(workspace, 'second'))).rejects.toHaveProperty('code', 'ENOENT');
      await undo.close();
    },
  );

  it.skipIf(process.platform === 'win32')(
    'cleans up only its own empty parents when a created file is already absent',
    async () => {
      const { undo, prepareWrite, undoWorkspace, workspace } = await fixture();
      const prepared = await prepareWrite({
        kind: 'write',
        path: 'a/b/story',
        content: 'edited',
        createDirs: true,
      });
      await prepared.execute();
      await prepared.release();
      await rm(join(workspace, 'a/b/story'));

      const checked = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
      expect(checked.rows[0]).toMatchObject({ main: 'already_restored' });
      expect(checked.rows[0]?.directories).toHaveLength(2);
      const result = await applyUndo(undo, checked, undoWorkspace);
      expect(result).toMatchObject({ restored: 0, deleted: 2, skipped: 0 });
      await expect(readFile(join(workspace, 'a'))).rejects.toHaveProperty('code', 'ENOENT');
      await undo.close();
    },
  );
  it('records only directories created by a successful call and makes an existing directory a no-op', async () => {
    const { prepare, undo } = await fixture();
    const planned = await prepare({ kind: 'mkdir', path: 'a/b' });
    expect(planned.coverage).toEqual({ state: 'covered' });
    await expect(planned.execute()).resolves.toEqual({ path: 'a/b', created: true });
    await planned.release();
    const entry = undo.readOnlyIndex.entries.get(1);
    if (entry?.settled === undefined || entry.settled === 'void')
      throw new Error('Directory creation did not settle.');
    expect(
      entry.settled.dirs.map((dir) => dir.path.endsWith('/a') || dir.path.endsWith('/a/b')),
    ).toEqual([true, true]);

    const noOp = await prepare({ kind: 'mkdir', path: 'a/b' });
    await expect(noOp.execute()).resolves.toEqual({ path: 'a/b', created: false });
    await noOp.release();
    expect(undo.readOnlyIndex.entries.size).toBe(1);
    await undo.close();
  });

  it.skipIf(process.platform === 'win32')(
    'moves one checked file without replacing an occupied name',
    async () => {
      const { prepare, undo, workspace } = await fixture();
      const source = join(workspace, 'before');
      const destination = join(workspace, 'after');
      await writeFile(source, 'source');
      const reviewed = await prepare({ kind: 'move', from: 'before', to: 'after' });
      await writeFile(destination, 'later entry');
      await expect(reviewed.execute()).rejects.toThrow();
      await reviewed.release();
      expect(await readFile(source, 'utf8')).toBe('source');
      expect(await readFile(destination, 'utf8')).toBe('later entry');
      await rm(destination);
      const moved = await prepare({ kind: 'move', from: 'before', to: 'after' });
      await expect(moved.execute()).resolves.toEqual({ from: 'before', to: 'after', bytes: 6 });
      await moved.release();
      expect(await readFile(destination, 'utf8')).toBe('source');
      await expect(readFile(source)).rejects.toHaveProperty('code', 'ENOENT');
      await undo.close();
    },
  );

  it.skipIf(process.platform === 'win32')(
    'covers a binary delete only when the default creation profile matches',
    async () => {
      const { prepare, undo, undoWorkspace, workspace } = await fixture();
      const path = join(workspace, 'binary');
      const before = Buffer.from([0, 0xff, 17]);
      await writeFile(path, before);
      const ordinary = await prepare({ kind: 'delete', path: 'binary' });
      if (ordinary.coverage.state === 'covered') {
        await ordinary.execute();
        await ordinary.release();
        await expect(readFile(path)).rejects.toHaveProperty('code', 'ENOENT');
        const intent = undo.readOnlyIndex.entries.get(1)?.intent;
        if (intent === undefined) throw new Error('Delete was not recorded.');
        expect(await undo.readImage(intent)).toEqual(before);
        const plan = await planUndo(undo.readOnlyIndex, 1, undoWorkspace);
        const result = await applyUndo(undo, plan, undoWorkspace);
        expect(result).toMatchObject({ restored: 1, deleted: 0, skipped: 0 });
        expect(await readFile(path)).toEqual(before);
      } else {
        // Some macOS hosts give the fixture OS-managed provenance at creation.
        expect(ordinary.coverage).toEqual({ state: 'uncovered', reason: 'metadata_unverified' });
        await ordinary.release();
        expect(await readFile(path)).toEqual(before);
      }
      await chmod(path, 0o700);
      const changed = await prepare({ kind: 'delete', path: 'binary' });
      expect(changed.coverage).toEqual({ state: 'uncovered', reason: 'metadata_unverified' });
      await changed.release();
      expect(await readFile(path)).toEqual(before);
      await undo.close();
    },
  );
});

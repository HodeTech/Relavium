import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { UndoJournal } from '../../undo/journal.js';
import { planUndo } from '../../undo/plan.js';
import { applyUndo } from '../../undo/revert.js';
import { createNodeFsEnvironment } from './fs.js';

const homes: string[] = [];

async function fixture() {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'relavium-structural-'));
  homes.push(home);
  const workspace = join(home, 'workspace');
  await mkdir(workspace, { mode: 0o700 });
  const undo = new UndoJournal({
    home,
    workspace,
    sessionId: randomUUID(),
    config: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
  });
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
    undo,
    prepare: fs.prepareStructural.bind(fs),
    prepareWrite: fs.prepareWrite.bind(fs),
    undoWorkspace,
  };
}

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { force: true, recursive: true });
});

describe('checked structural file tools', () => {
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

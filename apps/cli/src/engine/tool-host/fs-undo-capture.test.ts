import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { UndoJournal } from '../../undo/journal.js';
import { createNodeFsEnvironment } from './fs.js';

it('FS_CAUSAL_UNDO_CAPTURE: the durable capture precedes prepared publication', async () => {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'relavium-undo-publication-'));
  const workspace = join(home, 'workspace');
  const undo = new UndoJournal({
    home,
    workspace,
    sessionId: randomUUID(),
    config: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
  });
  try {
    await mkdir(workspace, { mode: 0o700 });
    const path = join(workspace, 'capture');
    await writeFile(path, 'before');
    const environment = createNodeFsEnvironment({
      workspaceDir: workspace,
      operatorHomeDir: home,
      tier: 'project',
      readOnly: false,
      undo,
    });
    const begin = undo.begin.bind(undo);
    const capture = vi.spyOn(undo, 'begin').mockImplementation(async (intent, bytes) => {
      expect(await readFile(path, 'utf8'), 'FS_CAUSAL_UNDO_CAPTURE').toBe('before');
      const result = await begin(intent, bytes);
      if ('state' in result) throw new Error(result.reason);
      expect(await undo.readImage(result.entry), 'FS_CAUSAL_UNDO_CAPTURE').toEqual(
        Buffer.from('before'),
      );
      expect(undo.readOnlyIndex.entries.get(result.entry.n)?.settled).toBeUndefined();
      return result;
    });
    const operation = await environment.capability.prepareWrite?.({
      kind: 'write',
      path: 'capture',
      content: 'after',
    });
    if (operation === undefined) throw new Error('Prepared write is unavailable.');
    await operation.execute();
    await operation.release();
    expect(capture, 'FS_CAUSAL_UNDO_CAPTURE').toHaveBeenCalledOnce();
    expect(await readFile(path, 'utf8')).toBe('after');
  } finally {
    await undo.close();
    await rm(home, { force: true, recursive: true });
  }
});

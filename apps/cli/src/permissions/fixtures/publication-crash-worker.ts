import { ToolPreparationError } from '@relavium/core';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { createNodeFsEnvironment } from '../../engine/tool-host/fs.js';
import { preparePermissionState } from '../../engine/tool-host/fs-native-metadata.js';
import { ChatUndo } from '../../undo/session.js';
import { commandGrantsPath, createCommandGrantStore } from '../command-grants.js';
import { COMMAND_WRITE_MARKS_FILE, withWriteMarkClaim } from '../write-marks.js';

const [homeDir, projectRoot, testKey, cut] = process.argv.slice(2);
if (
  homeDir === undefined ||
  projectRoot === undefined ||
  testKey === undefined ||
  cut === undefined
)
  throw new Error('Missing publication fixture input.');

await preparePermissionState();
const grants = createCommandGrantStore({
  homeDir,
  projectRoot,
  keychain: {
    get: () => testKey,
    set: () => {
      throw new Error('The fixture key is read-only.');
    },
    delete: () => false,
  },
});
if (cut === 'check-claim') {
  const marksPath = join(dirname(commandGrantsPath(homeDir)), COMMAND_WRITE_MARKS_FILE);
  try {
    withWriteMarkClaim(marksPath, () => process.stdout.write('OPEN\n'));
  } catch {
    process.stdout.write('BUSY\n');
  }
  process.exit(0);
}
if (cut === 'hold-record') {
  const finish = grants.beginFilePublication();
  if (finish === undefined) throw new Error('Missing pending record.');
  process.stdout.write('HELD\n');
  process.stdin.resume();
  await once(process.stdin, 'end');
  finish(false);
  process.exit(0);
}
const isUndo = cut.startsWith('undo-');
const workspace = await realpath(projectRoot);
const home = await realpath(homeDir);
const undo = isUndo
  ? new ChatUndo({
      home,
      workspace,
      sessionId: randomUUID(),
      config: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
    })
  : undefined;
const { capability: fs, undoWorkspace } = createNodeFsEnvironment({
  workspaceDir: workspace,
  operatorHomeDir: home,
  tier: 'project',
  readOnly: false,
  structuralOperations: true,
  ...(undo === undefined ? {} : { undo: undo.journal }),
});
const plan = await fs.prepareStructural?.({ kind: 'move', from: 'before.txt', to: 'after.txt' });
if (plan === undefined) throw new Error('The fixture has no prepared move.');

function stopHere(): void {
  process.kill(process.pid, 'SIGKILL');
  throw new Error('The fixture process did not stop.');
}

function acquire() {
  const finish = grants.beginFilePublication();
  if (finish === undefined) throw new ToolPreparationError('permission_state_unavailable');
  return finish;
}

if (undo !== undefined && undoWorkspace !== undefined) {
  if (plan.coverage.state !== 'covered') throw new Error('The initial move must be undoable.');
  const release = undo.bind(undoWorkspace);
  try {
    try {
      await plan.execute();
    } finally {
      await plan.release();
    }
    const confirmed = await undo.preview(1);
    if (cut === 'undo-before-record') stopHere();
    await undo.revert(
      confirmed,
      () => {
        if (cut === 'undo-after-native') stopHere();
      },
      () => {
        const finish = acquire();
        if (cut === 'undo-before-native') stopHere();
        return finish;
      },
    );
    if (cut === 'undo-after-mark') stopHere();
    throw new Error('The Undo fixture did not reach its cut.');
  } finally {
    await release();
  }
}

if (cut === 'before-record') stopHere();
try {
  await plan.execute(undefined, {
    beginCheckedMutation: () => {
      const finish = acquire();
      if (cut === 'before-native') stopHere();
      return finish;
    },
    onCheckedMutation: () => {
      if (cut === 'after-native') stopHere();
    },
  });
  if (cut === 'after-mark') stopHere();
} finally {
  await plan.release();
}

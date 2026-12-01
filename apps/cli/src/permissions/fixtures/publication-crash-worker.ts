import { ToolPreparationError } from '@relavium/core';
import { once } from 'node:events';
import { dirname, join } from 'node:path';

import { createNodeFsEnvironment } from '../../engine/tool-host/fs.js';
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
const fs = createNodeFsEnvironment({
  workspaceDir: projectRoot,
  operatorHomeDir: homeDir,
  tier: 'project',
  readOnly: false,
  structuralOperations: true,
}).capability;
const plan = await fs.prepareStructural?.({ kind: 'move', from: 'before.txt', to: 'after.txt' });
if (plan === undefined) throw new Error('The fixture has no prepared move.');

function stopHere(): void {
  process.kill(process.pid, 'SIGKILL');
  throw new Error('The fixture process did not stop.');
}

if (cut === 'before-record') stopHere();
try {
  await plan.execute(undefined, {
    beginCheckedMutation: () => {
      const finish = grants.beginFilePublication();
      if (finish === undefined) throw new ToolPreparationError('permission_state_unavailable');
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

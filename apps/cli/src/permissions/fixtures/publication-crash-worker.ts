import { ToolPreparationError } from '@relavium/core';

import { createNodeFsEnvironment } from '../../engine/tool-host/fs.js';
import { createCommandGrantStore } from '../command-grants.js';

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

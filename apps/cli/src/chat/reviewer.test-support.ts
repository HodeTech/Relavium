import { randomUUID } from 'node:crypto';
import { createSessionStore, createSessionUsageStore, type Db } from '@relavium/db';

import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import { createSessionPersister } from './persister.js';
import type { ReviewerControl } from './reviewer-control.js';
import type { BuiltChatSession } from './session-host.js';

export function reviewerPersistence(parent: BuiltChatSession, db: Db) {
  const store = createSessionStore(db);
  const persistence = createSessionPersister({
    store,
    usageStore: createSessionUsageStore(db),
    mode: 'fresh',
    sessionId: parent.sessionId,
    agent: parent.agent,
    context: parent.context,
    handle: parent.handle,
    governor: parent.governor,
    attachUsageWriter: parent.attachUsageWriter,
    attachDurabilityProbe: parent.attachDurabilityProbe,
    attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
    now: Date.now,
    uuid: randomUUID,
  });
  return { store, persistence };
}

export function consultReviewer(control: ReviewerControl, cwd: string) {
  const argv = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
  return control.port?.consult(
    {
      argv,
      preview: argv.join(' '),
      previewIsWhole: true,
      executableTrusted: true,
      cwd,
      project: TEST_COMMAND_PROJECT,
      facts: { stop: 'remote', protectedPath: false, instructionPath: false },
    },
    {
      chatMode: () => 'auto',
      acceptanceCurrent: () => true,
      argv: () => argv,
      facts: () => ({ stop: 'remote', protectedPath: false, instructionPath: false }),
    },
    undefined,
  );
}

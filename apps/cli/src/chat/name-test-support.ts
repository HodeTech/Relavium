import { createChatNameStore, type Db } from '@relavium/db';
import { editableChatName } from './session-title.js';

/** Explicitly reviewed name for a test owner. A raw old title alone supplies no display evidence. */
export function nameFixture(
  db: Db,
  id: string,
  workingDir: string,
  value: string,
  expectedRevision = 0,
) {
  const name = editableChatName(value);
  if (!name) throw new Error('Invalid name fixture.');
  createChatNameStore(db).rename({ id, workingDir, verify: () => true, expectedRevision, name });
}

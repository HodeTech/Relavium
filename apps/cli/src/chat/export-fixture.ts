import { realpathSync } from 'node:fs';
import type { DbClient, SessionStore } from '@relavium/db';
import type { AgentSessionRecord } from '@relavium/shared';

/** Project filesystem tests start with a trusted fixed seed in the actual test workspace.
 * The first-turn transition itself is driven through writeTurn in export-identity.test.ts. */
export function seedProjectExport(
  client: DbClient,
  store: SessionStore,
  cwd: string,
  record: AgentSessionRecord,
) {
  store.createSession({
    ...record,
    context: { ...record.context, workingDir: realpathSync.native(cwd) },
  });
  if (!record.title) throw new Error('Expected a fixed title fixture.');
  client.sqlite
    .prepare(
      "UPDATE session_names SET seed='fixed', source='local', value=?, comparison=?, revision=1 WHERE session_id=?",
    )
    .run(record.title, record.title.normalize('NFKC'), record.id);
}

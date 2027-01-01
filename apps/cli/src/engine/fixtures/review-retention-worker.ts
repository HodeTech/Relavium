/** Exercise the actual inspection writer. The test parent ends this
 * process at an exact boundary, without normal host cleanup. */
import { writeSync } from 'node:fs';
import { createClient, createSessionUsageStore, runMigrations } from '@relavium/db';
import type { ReviewRequirement } from '@relavium/core';
import { admitRecovery, recoveryHistory } from '../../chat/review-recovery.js';

const [, , path, cut] = process.argv;
if (!path || !cut) throw new Error('Missing control');
function barrier(stage: string) {
  if (cut !== stage) return;
  writeSync(1, 'READY\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  throw new Error('Parent left before the planned interruption');
}
const { db, sqlite } = createClient(path);
runMigrations(db, { dbPath: path });
const ledger = createSessionUsageStore(db);
ledger.createFreshSession({
  id: 's',
  agentSlug: 'chat',
  context: { workingDir: '/project', fsScopeTier: 'project' },
  createdAt: '2026-12-30T00:00:00.000Z',
});
const access = {
  sessionId: 's',
  project: 'a'.repeat(64),
  recipient: 'b'.repeat(64),
  current: () => true,
  now: () => 200,
  policyRevision: () => 0,
  permits: () => true,
};
const plan: ReviewRequirement[] = Array.from({ length: 200 }, (_, index) => ({
  position: index + 1,
  subject: 'row' + index,
  section: 'checks',
  role: 'fixed',
  after: [],
  originals: [{ member: 'entry' + index, version: 'v1', unit: 'count', value: index }],
}));
const writer = admitRecovery(db, access, plan, 50000, () => true);
barrier('admitted');
sqlite.function('pause_capture', () => {
  barrier('promoting');
  return 1;
});
sqlite.exec(
  `CREATE TEMP TRIGGER at_capture AFTER UPDATE ON session_artifacts WHEN NEW.position=186 AND NEW.state='captured' BEGIN SELECT pause_capture(); END;`,
);
for (const r of plan.slice(0, 186)) {
  const child = ledger.registerChild({
    sessionId: 's',
    workerId: 'reader' + r.position,
    childRunId: 'child' + r.position,
  });
  const identity = writer.begin(r.position, 0, 1, child);
  if (r.position === 186) barrier('pending');
  writer.capture(child, {
    ...identity,
    procedure: 'exact',
    reader: 2,
    target: r.position,
    depends: [],
    observations: r.originals,
    verdict: 'equal',
  });
}
barrier('committed');
const history = recoveryHistory(db, access);
const view = history.inspect(writer.key);
if (view.report.supported !== 186) throw new Error('Acknowledgement failed');
barrier('acknowledged');
history.remove(writer.key, view.revision, [12], () => true);
barrier('removed');
throw new Error('Unknown boundary');

// Exclusive temporary database. Never arm the interruption in the test runner.
import { writeSync } from 'node:fs';
import { register } from 'node:module';
import process from 'node:process';
import {
  createClient,
  createSessionUsageStore,
  createSessionStore,
  runMigrations,
} from '@relavium/db';
import '../../engine/fixtures/usage-coverage-crash-register.mjs';

if (process.features.typescript === false) register('./title-source-loader.mjs', import.meta.url);
const { admitRecovery, recoveryHistory } = await import('../review-recovery.ts');
const [, , path, boundary] = process.argv;
const cut = (stage) => {
  if (boundary !== stage) return;
  writeSync(1, stage);
  process.kill(process.pid, 'SIGKILL');
};
const client = createClient(path);
const { db, sqlite } = client;
runMigrations(db, { dbPath: path });
const sessionId = 'review';
const ledger = createSessionUsageStore(db);
ledger.createFreshSession({
  id: sessionId,
  agentSlug: 'chat',
  context: { workingDir: '/project', fsScopeTier: 'project' },
  createdAt: '2026-12-30T00:00:00.000Z',
});
const access = {
  sessionId,
  project: 'a'.repeat(64),
  recipient: 'b'.repeat(64),
  policyRevision: () => 0,
  permits: () => true,
  current: () => true,
  now: () => 100,
};
const plan = Array.from({ length: 200 }, (_, i) => ({
  position: i + 1,
  section: 'batch',
  subject: 'item' + i,
  role: 'fixed',
  after: [],
  originals: Array.from({ length: 5 }, (_, j) => ({
    member: 'item' + i + '-m' + j,
    version: 'v1',
    unit: 'ms',
    value: j,
  })),
}));
// Cut between the slot write and its companion metadata in the same transaction.
sqlite.function('interruptReview', (stage) => {
  cut(stage);
  return 0;
});
sqlite.exec(`
CREATE TEMP TRIGGER interruptCreation AFTER INSERT ON session_artifacts
WHEN NEW.position = 186
BEGIN SELECT interruptReview('creating'); END;
CREATE TEMP TRIGGER interruptAssignment AFTER INSERT ON session_review_links
WHEN NEW.position = 186
BEGIN SELECT interruptReview('assigning'); END;
CREATE TEMP TRIGGER interruptInvocation AFTER INSERT ON session_child_invocations
WHEN NEW.child_run_id = 'child186'
BEGIN SELECT interruptReview('invoking'); END;
CREATE TEMP TRIGGER interruptCharge AFTER UPDATE ON session_child_usage
WHEN NEW.child_run_id = 'child186' AND NEW.calls = 1
BEGIN SELECT interruptReview('charging'); END;
CREATE TEMP TRIGGER interruptPurge AFTER DELETE ON session_artifacts
WHEN OLD.position = 3
BEGIN SELECT interruptReview('purging'); END;
CREATE TEMP TRIGGER interruptCapture AFTER UPDATE ON session_artifacts
WHEN NEW.position = 186 AND NEW.state = 'captured'
BEGIN SELECT interruptReview('capturing'); END;
CREATE TEMP TRIGGER interruptRemoval AFTER UPDATE ON session_artifacts
WHEN NEW.position = 3 AND NEW.state = 'withdrawn'
BEGIN SELECT interruptReview('removing'); END;
`);
const owner = admitRecovery(db, access, plan, 50000, () => true);
cut('created');
for (const { position, originals } of plan.slice(0, 186)) {
  const child = ledger.registerChild({
    sessionId,
    childRunId: 'child' + position,
    workerId: 'worker' + position,
  });
  if (position === 186) cut('registered');
  const header = owner.begin(position, 0, 1, child);
  if (position === 186) cut('assigned');
  const receipt = ledger.beginInvocation({
    sessionId,
    model: 'example',
    producerId: 'p',
    dispatchId: 'd' + position,
    round: 1,
    chainAttempt: 1,
    child: { owner: child, assignment: 1 },
  });
  if (position === 186) cut('invoked');
  if (
    !createSessionStore(db).recordSessionCost({
      id: 'cost-' + position,
      sessionId,
      model: 'example',
      inputTokens: 7,
      outputTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicrocents: position,
      priced: true,
      ts: 1,
      usageReceipt: receipt,
    })
  )
    throw new Error('No durable cost');
  if (position === 186) cut('charged');
  owner.capture(child, {
    ...header,
    target: position,
    reader: 2,
    procedure: 'exact',
    depends: [],
    observations: originals,
    verdict: 'different',
  });
}
cut('captured');
const reader = recoveryHistory(db, access);
const view = reader.inspect(owner.key);
if (!reader.remove(owner.key, view.revision, [2, 3], () => true)) throw new Error('No deletion');
cut('removed');
const after = reader.inspect(owner.key);
if (!reader.remove(owner.key, after.revision, undefined, () => true)) throw new Error('No purge');
cut('purged');
throw new Error('Unreached interruption');

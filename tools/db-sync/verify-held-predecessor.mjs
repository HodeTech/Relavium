// Run only with a trusted immutable predecessor checkout and matching
// builds of its CLI, core, DB and shared package. All data is synthetic.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, chmodSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as current from '../../packages/db/dist/index.js';

const [directory, profile, installedEntry] = process.argv.slice(2);
assert.ok(
  directory && ['2', '3', 'entered', 'released', 'unentered-release'].includes(profile),
  'Supply the previous build directory and target contract version.',
);
const started = profile === 'entered' || profile === 'released';
const released = profile === 'released' || profile === 'unentered-release';
const privateTrial = started || released;
const version = privateTrial ? 2 : Number(profile);
const legacyPackage = profile === '2' && installedEntry !== undefined;
const oldRoot = realpathSync(resolve(directory));
// eslint-disable-next-line no-restricted-syntax -- Load the DB build from the trusted predecessor checkout under test.
const previous = await import(pathToFileURL(join(oldRoot, 'packages/db/dist/index.js')).href);
// eslint-disable-next-line no-restricted-syntax -- Use the matching earlier core build to verify reconciliation.
const engine = await import(pathToFileURL(join(oldRoot, 'packages/core/dist/index.js')).href);
// Optionally exercise a verified installed archive at both public CLI calls.
// The connection checks still use the supplied source build.
const beforeOutbox = legacyPackage && !previous.createRunLeasePort;
const exe = installedEntry
  ? realpathSync(resolve(installedEntry))
  : join(oldRoot, 'apps/cli/dist/index.js');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-held-reader-')));
const project = join(home, 'project'),
  state = join(home, '.relavium');
mkdirSync(project, { mode: 0o700 });
mkdirSync(state, { mode: 0o700 });
mkdirSync(join(project, '.relavium'), { mode: 0o700 });
const path = join(state, 'history.db');
const handles = [];
const digest = (s) => createHash('sha256').update(s).digest('hex');
const old = Date.now() - 120000;
const runId = randomUUID();
const base = { runId, timestamp: new Date(old).toISOString() };
const graph = {
  schema_version: '1.0',
  workflow: {
    id: 'protected',
    agents: [
      {
        id: 'review',
        provider: 'anthropic',
        model: 'claude-haiku-4-5',
        tools: [],
        system_prompt: 'Read the number.',
      },
    ],
    nodes: [
      { id: 'step', type: 'agent', agent_ref: 'review' },
      { id: 'out', type: 'output' },
    ],
    edges: [{ from: 'step', to: 'out' }],
  },
};
const definitionJson = JSON.stringify(graph);
const deps = {
  uuid: randomUUID,
  now: Date.now,
  projectRoot: project,
  workflow: { slug: 'protected', name: 'Protected', definitionJson },
};
function connect(module) {
  const handle = module.createClient(path);
  handles.push(handle.sqlite);
  module.runMigrations(handle.db, { dbPath: path });
  return handle;
}
function invoke(args) {
  const result = spawnSync(process.execPath, [exe, ...args], {
    cwd: project,
    timeout: 30000,
    encoding: 'utf8',
    env: {
      HOME: home,
      USERPROFILE: home,
      TMPDIR: home,
      PATH: process.env.PATH,
      CI: 'true',
      NO_COLOR: '1',
    },
  });
  assert.equal(result.signal, null);
  return result;
}
try {
  const existing = connect(previous);
  chmodSync(path, 0o600);
  const before = (handle) =>
    handle.sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='view' AND name='active_run_dispatch_holds'",
      )
      .get();
  assert.equal(
    !!before(existing),
    privateTrial || version === 3,
    'Use a predecessor before the selected guard.',
  );
  const openStore = previous.createRunHistoryStore(existing.db, deps);
  const upgraded = connect(current);
  const source = join(state, 'placeholder.yaml');
  const snapshotJson = JSON.stringify({ tree: graph });
  const planDigest = digest(snapshotJson);
  const binding = {
    version: 1,
    source: {
      path: source,
      dev: '1',
      ino: '2',
      kind: 'private',
      digest: digest(definitionJson),
      storeRoot: { path: state, dev: '1', ino: '3' },
    },
    definitionDigest: digest(definitionJson),
    workspace: { path: project, dev: '1', ino: '4' },
    fsScope: 'sandboxed',
    tools: [],
    roots: [],
    routes: [
      {
        provider: 'anthropic',
        model: 'claude-haiku-4-5',
        endpointKind: 'official',
        endpointIdentity: digest('fixture'),
      },
    ],
  };
  const composition = {
    runId,
    snapshotJson,
    planDigest,
    ancestors: [],
    invocationDigest: current.compositionInvocationDigest(planDigest, project, definitionJson, {}),
  };
  const writer = current.createRunHistoryStore(upgraded.db, {
    ...deps,
    now: () => old,
    ...(version === 3 ? { composition } : {}),
  });
  const workflowId = await writer.resolveWorkflowId('protected');
  const privateOwner = { runId, ownerSessionId: randomUUID(), artifactId: randomUUID() };
  if (privateTrial) {
    assert.equal(
      existing.sqlite
        .prepare(
          "SELECT count(*) AS n FROM pragma_table_info('run_admission_writes') WHERE name='private_delivery'",
        )
        .get().n,
      1,
    );
    upgraded.sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, agent_slug,working_dir,created_at,updated_at) VALUES (?,'fixture',?,?,?)",
      )
      .run(privateOwner.ownerSessionId, project, old, old);
    current.createPrivateRunCustody(upgraded.db).reserve(privateOwner, binding, definitionJson, {});
  }
  writer.armCatalogAdmission({
    ...(privateTrial ? { privateOwner } : {}),
    version,
    definitionJson,
    ...(version === 2 ? { privateAuthority: binding } : {}),
  });
  await writer.persistEvent({
    ...base,
    type: 'run:started',
    workflowId,
    inputs: {},
    executionMode: 'local',
    sequenceNumber: 0,
  });
  const lease = writer.leases.acquire(runId, 'interrupted', 1000);
  assert.ok(lease);
  const fence = { ownerId: lease.ownerId, generation: lease.generation };
  await writer.persistEvent(
    { ...base, type: 'run:admission_contract', version, sequenceNumber: 1 },
    { fence, expectedLastSequenceNumber: 0 },
  );
  if (started)
    await writer.persistEvent(
      { ...base, type: 'node:started', nodeId: 'step', nodeType: 'agent', sequenceNumber: 2 },
      { fence, expectedLastSequenceNumber: 1 },
    );
  const blocked = started ? 3 : 2;
  await writer.persistEvent(
    {
      ...base,
      type: 'run:dispatch_blocked',
      sequenceNumber: blocked,
      reason: 'catalog_unavailable',
      nodes: [
        {
          nodeId: 'step',
          nextAttemptNumber: 1,
          ...(started ? { startedSequenceNumber: 2 } : {}),
        },
      ],
    },
    { fence, expectedLastSequenceNumber: blocked - 1 },
  );
  if (released)
    await writer.persistEvent(
      {
        ...base,
        type: 'run:dispatch_released',
        disposition: 'continue',
        blockedSequenceNumber: blocked,
        sequenceNumber: blocked + 1,
      },
      { fence, expectedLastSequenceNumber: blocked },
    );
  const history = () => writer.loadRunEventLogForReplay(runId);
  const expected = history();
  assert.equal(expected.length, blocked + (released ? 2 : 1));
  const verify = () => {
    assert.equal(writer.loadRun(runId)?.status, released ? 'running' : 'paused');
    assert.deepEqual(history(), expected);
  };
  const fresh = connect(previous);
  const terminal = { ...base, type: 'run:cancelled', sequenceNumber: expected.length };
  for (const store of [openStore, previous.createRunHistoryStore(fresh.db, deps)]) {
    let calls = 0;
    const host = {
      ...engine.createInMemoryHost(),
      store,
      ...(!beforeOutbox ? { runLeases: previous.createRunLeasePort(store) } : {}),
    };
    const prior = new engine.WorkflowEngine({
      host,
      executor: {
        execute: () => {
          calls++;
          throw new Error('Unexpected execution');
        },
      },
    });
    if (beforeOutbox) assert.equal(host.terminalOutbox, undefined);
    else await host.terminalOutbox.put(terminal);
    // An older reader may leave a known paused row alone. An unknown
    // marker or entered hold must produce its specific refusal.
    if (started || version === 3) {
      await assert.rejects(prior.reconcile(), (error) => {
        if (started) {
          assert.equal(error.code, 'corrupt_run_event');
          assert.match(String(error), /damaged event row at seq 3 .*run:dispatch_blocked/u);
        } else {
          assert.equal(error.code, 'corrupt_run_event');
          assert.equal(error.cause?.code, 'dispatch_hold_conflict');
        }
        return true;
      });
      console.log('Earlier reader rejected an unfamiliar held contract.');
    } else {
      assert.deepEqual(await prior.reconcile(), []);
    }
    if (profile === 'unentered-release')
      await assert.rejects(
        store.persistEvent(terminal),
        /private delivery requires a compatible writer/u,
      );
    else await assert.rejects(store.persistEvent(terminal));
    assert.equal(calls, 0);
    verify();
  }
  const filename = join(project, 'control.relavium.yaml');
  writeFileSync(
    filename,
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'control',
        nodes: [
          { id: 'start', type: 'input' },
          { id: 'finish', type: 'output' },
        ],
        edges: [{ from: 'start', to: 'finish' }],
      },
    }),
    { mode: 0o600 },
  );
  const control = invoke(['run', filename, '--json']);
  assert.equal(control.status, 0, control.stderr.slice(-500));
  assert.match(control.stdout, /run:completed/u);
  verify();
  const gate = invoke(['gate', runId, '--approve', '--json']);
  assert.equal(
    gate.status,
    legacyPackage || profile === 'unentered-release' ? 2 : 1,
    gate.stderr.slice(-500),
  );
  const rejection = JSON.parse(gate.stderr.trim());
  assert.equal(rejection.type, 'error');
  if (legacyPackage) assert.equal(rejection.code, 'invalid_invocation');
  if (profile === 'unentered-release') {
    assert.equal(rejection.code, 'invalid_invocation');
    assert.equal(rejection.message, 'the run is not paused at a human gate');
  } else {
    assert.ok(rejection.message.includes(runId));
    assert.match(
      rejection.message,
      privateTrial
        ? /damaged event row at seq 3 .*run:dispatch_blocked/u
        : version === 3
          ? /damaged event row at seq 2 .*run:dispatch_blocked/u
          : legacyPackage
            ? /persisted event log for run .* could not be read/u
            : /newer version .*cannot be resumed/u,
    );
  }
  assert.doesNotMatch(gate.stdout, /run:completed|node:started/u);
  verify();
  console.log(
    'Profile ' +
      profile +
      ' preserved after expiry. Earlier open and fresh engines, ' +
      (beforeOutbox ? 'pre-outbox ' : 'outbox, ') +
      'CLI startup and gate verified.',
  );
} finally {
  for (const handle of handles.reverse()) handle.close();
  rmSync(home, { recursive: true, force: true });
}

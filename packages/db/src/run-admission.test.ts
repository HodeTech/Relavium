import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RunSuspensionReducer,
  type CatalogAdmissionVersion,
  type RunEvent,
} from '@relavium/shared';
import { createClient, runMigrations, type DbClient } from './client.js';
import { RunAdmissionContractError, type RunPrivateAuthorityBinding } from './run-admission.js';
import {
  createRunHistoryStore,
  loadRunSnapshot,
  type RunHistoryStore,
} from './run-history-store.js';
import { createPrivateRunCustody } from './private-run-custody.js';
import { unsettledRuns } from './run-settlement.js';
import { unsettledSessions } from './history-archive-store.js';
import { runs, runEvents, stepExecutions } from './schema.js';

const TS = '2026-12-05T00:00:00.000Z';
const WORKFLOW = { slug: 'demo', name: 'Demo', definitionJson: '{"workflow":{"id":"demo"}}' };
const projectRoot = '/workspace';
const runId = 'run-1';
const envelope = { runId, timestamp: TS };
const barrier: RunEvent = {
  ...envelope,
  type: 'run:admission_contract',
  sequenceNumber: 1,
  version: 1,
};
const progress: RunEvent = {
  ...envelope,
  type: 'node:started',
  sequenceNumber: 2,
  nodeId: 'step',
  nodeType: 'transform',
};

describe('durable run admission contract', () => {
  let client: DbClient;
  let store: RunHistoryStore;
  let started: Extract<RunEvent, { type: 'run:started' }>;
  let dir: string;
  let previous: DbClient;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'admit-owner-'));
    const file = join(dir, 'db.sqlite');
    previous = createClient(file);
    client = createClient(file);
    runMigrations(client.db);
    client.sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, agent_slug, working_dir, created_at, updated_at) VALUES (?, 'default', ?, 1, 1)",
      )
      .run('chat', projectRoot);
    let next = 0;
    store = createRunHistoryStore(client.db, {
      uuid: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
      now: () => Date.parse(TS),
      workflow: WORKFLOW,
      projectRoot,
    });
    const workflowId = await store.resolveWorkflowId(WORKFLOW.slug);
    started = {
      ...envelope,
      type: 'run:started',
      sequenceNumber: 0,
      workflowId,
      inputs: { text: 'fixture' },
      executionMode: 'local',
    };
  });
  afterEach(() => {
    previous.sqlite.close();
    client.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function arm(
    privateAuthority?: RunPrivateAuthorityBinding,
    version: CatalogAdmissionVersion = 1,
  ): void {
    store.armCatalogAdmission({
      version,
      definitionJson: WORKFLOW.definitionJson,
      ...(privateAuthority === undefined ? {} : { privateAuthority }),
    });
  }

  function binding(version: CatalogAdmissionVersion = 1): RunPrivateAuthorityBinding {
    return {
      version: 1,
      source: {
        path: '/private/store/fixture.yaml',
        dev: '10',
        ino: '20',
        kind: 'private',
        digest: 'a'.repeat(64),
        storeRoot: { path: '/private/store', dev: '10', ino: '21' },
      },
      definitionDigest: createHash('sha256').update(WORKFLOW.definitionJson).digest('hex'),
      workspace: { path: projectRoot, dev: '2', ino: '3' },
      project: { path: projectRoot, dev: '2', ino: '3' },
      fsScope: 'sandboxed',
      tools: version === 2 ? [] : ['read_file'],
      roots: version === 2 ? [] : [{ path: projectRoot, dev: '2', ino: '3' }],
      routes: [
        {
          provider: 'anthropic',
          model: 'fixture',
          endpointKind: 'official',
          endpointIdentity: 'b'.repeat(64),
        },
      ],
    };
  }

  function reserve() {
    const custody = createPrivateRunCustody(client.db, () => Date.parse(TS));
    const owner = {
      runId: '43210000-0000-4000-8000-000000000001',
      artifactId: '98760000-0000-4000-8000-000000000002',
      ownerSessionId: 'chat',
    };
    const authority = binding(2);
    const pending = custody.reserve(owner, authority, WORKFLOW.definitionJson, started.inputs);
    const admission = {
      privateOwner: owner,
      privateAuthority: authority,
      version: 2,
      definitionJson: WORKFLOW.definitionJson,
    } as const;
    return { owner, custody, pending, admission, event: { ...started, runId: owner.runId } };
  }

  it('reserves the last custody slot through interrupted retirement and frees it only at finish', async () => {
    const { pending, custody, owner } = reserve();
    const add = (n: number) =>
      custody.reserve(
        {
          ...owner,
          runId: owner.runId.slice(0, -4) + String(n).padStart(4, '0'),
          artifactId: owner.artifactId.slice(0, -4) + String(n).padStart(4, '0'),
        },
        binding(2),
        WORKFLOW.definitionJson,
        started.inputs,
      );
    for (let n = 3; n < 130; n++) add(n);
    const retiring = await custody.retire(pending, 'cancel-start', () => undefined);
    expect(custody.lookup('elsewhere', owner.runId)).toBeUndefined();
    expect(custody.lookup('chat', owner.runId)).toEqual(retiring);
    expect(() => add(130)).toThrow(RunAdmissionContractError);
    expect(custody.pending('chat')).toHaveLength(128);
    // Simulate an inherited over-capacity home with interrupted retirement.
    client.sqlite
      .prepare(
        'INSERT INTO private_run_custody(run_id,artifact_id,owner_session_id,source_digest,invocation_digest,retiring) SELECT ?,?,owner_session_id,source_digest,invocation_digest,1 FROM private_run_custody WHERE run_id=?',
      )
      .run(
        'ffffffff-0000-4000-8000-000000000001',
        'ffffffff-0000-4000-8000-000000000002',
        owner.runId,
      );
    expect(custody.page('chat').more).toBe(true);
    expect(() => custody.pending('chat')).toThrow();
    const last = custody.lookup('chat', 'ffffffff-0000-4000-8000-000000000001');
    if (!last) throw Error('Missing retirement');
    custody.finish(last);
    expect(custody.page('chat').more).toBe(false);
    custody.finish(retiring);
    expect(add(130)).toBeDefined();
  });

  it('serializes start against pre-entry cancellation and rejects a late start after retirement', async () => {
    const { owner, custody, pending, admission, event } = reserve();
    store.armCatalogAdmission(admission);
    expect(custody.pending('elsewhere')).toEqual([]);
    expect(() => reserve()).toThrow(RunAdmissionContractError);
    expect(() => custody.finish(pending)).toThrow(RunAdmissionContractError);
    await expect(custody.retire(pending, 'delivered', () => undefined)).rejects.toThrow(
      RunAdmissionContractError,
    );
    const retiring = await custody.retire(pending, 'cancel-start', () => undefined);
    expect(custody.pending('chat')).toEqual([retiring]);
    custody.finish(retiring);
    await expect(store.persistEvent(event)).rejects.toThrow(RunAdmissionContractError);
    expect(loadRunSnapshot(client.db, owner.runId)).toBeUndefined();
  });

  it.each(['inputs', 'owner', 'artifact', 'binding', 'missing'] as const)(
    'keeps the reservation for changed %s',
    async (field) => {
      const { owner, custody, pending, admission, event } = reserve();
      const changed = {
        ...owner,
        ...(field === 'owner' ? { ownerSessionId: 'other' } : {}),
        ...(field === 'artifact' ? { artifactId: owner.runId } : {}),
      };
      store.armCatalogAdmission({
        version: 2,
        definitionJson: WORKFLOW.definitionJson,
        ...(field === 'missing' ? {} : { privateOwner: changed }),
        privateAuthority:
          field === 'binding' ? { ...binding(2), routes: [] } : admission.privateAuthority,
      });
      await expect(
        store.persistEvent(field === 'inputs' ? { ...event, inputs: {} } : event),
      ).rejects.toThrow(RunAdmissionContractError);
      expect(custody.pending('chat')).toEqual([pending]);
      expect(loadRunSnapshot(client.db, owner.runId)).toBeUndefined();
    },
  );

  it('requires the same visible chat workspace at reservation', () => {
    const update = previous.sqlite.prepare(
      'UPDATE agent_sessions SET working_dir=?,deleted_at=? WHERE id=?',
    );
    update.run('/other', null, 'chat');
    expect(reserve).toThrow(RunAdmissionContractError);
    update.run(projectRoot, 1, 'chat');
    expect(reserve).toThrow(RunAdmissionContractError);
    previous.sqlite.exec("DELETE FROM agent_sessions WHERE id='chat'");
    expect(reserve).toThrow(RunAdmissionContractError);
  });

  it('retires a direct failure after the admission append consumed sequence one', async () => {
    const { owner, custody, pending, admission, event } = reserve();
    store.armCatalogAdmission(admission);
    await store.persistEvent(event);
    const lease = store.leases.acquire(owner.runId, 'owner', 1000);
    if (!lease) throw new Error('missing fixture lease');
    const fence = { ownerId: lease.ownerId, generation: lease.generation };
    await store.persistEvent(
      {
        runId: owner.runId,
        timestamp: TS,
        type: 'run:failed',
        sequenceNumber: 2,
        error: { code: 'internal', message: 'Interrupted', retryable: false },
        partialOutputs: {},
      },
      { fence },
    );
    await expect(
      custody.retire({ ...pending, state: 'entered' }, 'delivered', () => undefined),
    ).rejects.toThrow(RunAdmissionContractError);
    store.leases.release(owner.runId, lease.ownerId, lease.generation);
    const retiring = await custody.retire(
      { ...pending, state: 'entered' },
      'delivered',
      () => undefined,
    );
    custody.finish(retiring);
    expect(custody.pending('chat')).toEqual([]);
    expect(store.loadRun(owner.runId)?.status).toBe('failed');
  });

  it('holds both history owners through start, settlement and interrupted scratch removal', async () => {
    const { owner, custody, pending, admission, event } = reserve();
    const id = owner.runId;
    const retained = (expected: boolean) => {
      expect(unsettledSessions(client.db, ['chat']).has('chat')).toBe(expected);
      expect(unsettledRuns(client.db, [id]).has(id)).toBe(expected);
    };
    retained(true);
    store.armCatalogAdmission(admission);
    await store.persistEvent(event);
    expect(() =>
      previous.sqlite.prepare('INSERT INTO run_admission_writes(run_id) VALUES (?)').run(id),
    ).toThrow(/private delivery/);
    const entered = { ...pending, state: 'entered' } as const;
    expect(custody.pending('chat')).toEqual([entered]);
    await expect(custody.retire(pending, 'cancel-start', () => undefined)).rejects.toThrow(
      RunAdmissionContractError,
    );
    await expect(custody.retire(entered, 'delivered', () => undefined)).rejects.toThrow(
      RunAdmissionContractError,
    );
    const lease = store.leases.acquire(id, 'owner', 1000);
    if (!lease) throw new Error('missing lease');
    const fence = { ownerId: lease.ownerId, generation: lease.generation };
    await store.persistEvent(
      { ...barrier, runId: id, version: 2 },
      { fence, expectedLastSequenceNumber: 0 },
    );
    await store.persistEvent(
      { runId: id, timestamp: TS, sequenceNumber: 2, type: 'run:cancelled' },
      { fence, expectedLastSequenceNumber: 1 },
    );
    retained(true);
    for (const [table, key] of [
      ['runs', id],
      ['agent_sessions', 'chat'],
    ] as const) {
      for (const assignment of ['deleted_at=1', "history_archive_id='archive'"]) {
        expect(() =>
          previous.sqlite.prepare(`UPDATE ${table} SET ${assignment} WHERE id=?`).run(key),
        ).toThrow(/private run delivery/);
      }
    }
    await expect(custody.retire(entered, 'delivered', () => undefined)).rejects.toThrow(
      RunAdmissionContractError,
    );
    for (const value of [NaN, Infinity, -1]) {
      await expect(
        createPrivateRunCustody(client.db, () => value).retire(
          entered,
          'delivered',
          () => undefined,
        ),
      ).rejects.toThrow(RunAdmissionContractError);
    }
    store.leases.release(id, lease.ownerId, lease.generation);
    const change = previous.sqlite.prepare(
      'UPDATE runs SET workflow_definition_snapshot=? WHERE id=?',
    );
    change.run('changed', id);
    await expect(custody.retire(entered, 'delivered', () => undefined)).rejects.toThrow(
      RunAdmissionContractError,
    );
    change.run(WORKFLOW.definitionJson, id);
    let checks = 0;
    await expect(
      custody.retire(entered, 'delivered', () => {
        if (++checks === 2)
          previous.sqlite.prepare("UPDATE agent_sessions SET updated_at=2 WHERE id='chat'").run();
      }),
    ).rejects.toThrow(RunAdmissionContractError);
    expect(checks).toBeGreaterThanOrEqual(2);
    expect(custody.pending('chat')).toEqual([entered]);
    const retiring = await custody.retire(entered, 'delivered', () => undefined);
    retained(true);
    expect(() => custody.finish({ ...retiring, ownerSessionId: 'other' })).toThrow(
      RunAdmissionContractError,
    );
    const reopened = createPrivateRunCustody(client.db);
    expect(reopened.pending('chat')).toEqual([retiring]);
    reopened.finish(retiring);
    retained(false);
    expect(previous.sqlite.prepare('UPDATE runs SET deleted_at=1 WHERE id=?').run(id).changes).toBe(
      1,
    );
    previous.sqlite.prepare('UPDATE runs SET deleted_at=NULL WHERE id=?').run(id);
    expect(store.loadRun(id)?.status).toBe('cancelled');
  });

  function ownedFirstEvent() {
    const lease = store.leases.acquire(runId, 'owner', 1000);
    if (lease === undefined) throw new Error('Missing fixture lease');
    return {
      expectedLastSequenceNumber: 0,
      fence: { ownerId: lease.ownerId, generation: lease.generation },
    };
  }

  it('keeps historical starts unmarked; arming cannot retrofit an existing run', async () => {
    await store.persistEvent(started);
    expect(loadRunSnapshot(client.db, runId)).toMatchObject({
      catalogAdmissionVersion: null,
      privateAuthorityBindingJson: null,
    });
    expect(() => arm()).toThrow(RunAdmissionContractError);
    await expect(store.persistEvent(barrier, ownedFirstEvent())).rejects.toThrow(
      RunAdmissionContractError,
    );
    expect(store.loadRunEvents(runId)).toEqual([started]);
  });

  it.each([1, 2] as const)(
    'arms only the exact graph once, publishes version %s with the starter, and requires the matching contiguous owned barrier',
    async (version) => {
      const matchingBarrier = { ...barrier, version };
      const privateAuthority = version === 2 ? binding(version) : undefined;
      expect(() => store.armCatalogAdmission({ version, definitionJson: '{}' })).toThrow(
        RunAdmissionContractError,
      );
      arm(privateAuthority, version);
      expect(() => arm(privateAuthority, version)).toThrow(RunAdmissionContractError);
      await store.persistEvent(started, { expectedLastSequenceNumber: -1 });
      expect(loadRunSnapshot(client.db, runId)).toEqual({
        workflowDefinitionSnapshot: WORKFLOW.definitionJson,
        inputJson: JSON.stringify(started.inputs),
        projectRoot,
        catalogAdmissionVersion: version,
        privateAuthorityBindingJson:
          privateAuthority === undefined ? null : JSON.stringify(privateAuthority),
      });
      expect(store.loadRun(runId)).not.toHaveProperty('catalogAdmissionVersion');
      expect(store.loadRun(runId)).not.toHaveProperty('privateAuthorityBindingJson');
      await expect(store.persistEvent({ ...started, runId: 'another' })).rejects.toThrow(
        RunAdmissionContractError,
      );
      const ctx = ownedFirstEvent();
      await expect(store.persistEvent(progress, ctx)).rejects.toThrow(RunAdmissionContractError);
      await expect(store.persistEvent(matchingBarrier)).rejects.toThrow(RunAdmissionContractError);
      await expect(
        store.persistEvent({ ...barrier, version: version === 1 ? 2 : 1 }, ctx),
      ).rejects.toThrow(RunAdmissionContractError);
      await expect(
        store.persistEvent({ ...matchingBarrier, sequenceNumber: 2 }, ctx),
      ).rejects.toThrow(RunAdmissionContractError);
      const row = client.db.select().from(runs).where(eq(runs.id, runId)).get();
      await store.persistEvent(matchingBarrier, ctx);
      expect(client.db.select().from(runs).where(eq(runs.id, runId)).get()).toEqual(row);
      expect(store.loadRunEventLogForReplay(runId)).toEqual([started, matchingBarrier]);
      await expect(
        store.persistEvent(
          { ...matchingBarrier, sequenceNumber: 3 },
          { ...ctx, expectedLastSequenceNumber: 1 },
        ),
      ).rejects.toThrow(RunAdmissionContractError);
      await store.persistEvent(progress, { ...ctx, expectedLastSequenceNumber: 1 });
      expect(client.db.select().from(stepExecutions).all()).toHaveLength(1);
    },
  );

  it('refuses an unassigned arm version before creating a run', () => {
    expect(() =>
      store.armCatalogAdmission({
        // @ts-expect-error - exercise the runtime guard for an untyped host caller.
        version: 4,
        definitionJson: WORKFLOW.definitionJson,
      }),
    ).toThrow(RunAdmissionContractError);
    expect(client.db.select().from(runs).all()).toEqual([]);
  });

  it('requires an explicit no-tool official-route private binding to arm text/data version 2', () => {
    expect(() => arm(undefined, 2)).toThrow(RunAdmissionContractError);
    expect(() => arm(binding(), 2)).toThrow(RunAdmissionContractError);
    const reviewed = binding(2);
    const route = reviewed.routes[0];
    if (route === undefined) throw new Error('Missing fixture route');
    expect(() => arm({ ...reviewed, routes: [{ ...route, endpointKind: 'custom' }] }, 2)).toThrow(
      RunAdmissionContractError,
    );
    expect(client.db.select().from(runs).all()).toEqual([]);
  });

  it('refuses further append if the persisted row and committed barrier versions disagree', async () => {
    arm();
    await store.persistEvent(started);
    const ctx = ownedFirstEvent();
    const matchingBarrier = barrier;
    await store.persistEvent(matchingBarrier, ctx);
    client.db.update(runs).set({ catalogAdmissionVersion: 2 }).where(eq(runs.id, runId)).run();
    await expect(
      store.persistEvent(progress, { ...ctx, expectedLastSequenceNumber: 1 }),
    ).rejects.toThrow(RunAdmissionContractError);
    expect(store.loadRunEventLogForReplay(runId)).toEqual([started, matchingBarrier]);
    expect(client.db.select().from(stepExecutions).all()).toEqual([]);
  });

  it.each([1, 2] as const)(
    'persists a checked private ceiling for version %s only in run metadata and owns the original bytes at arm time',
    async (version) => {
      const matchingBarrier = { ...barrier, version };
      const reviewed = binding(version);
      const roots = [...reviewed.roots];
      const mutable = { ...reviewed, roots };
      arm(mutable, version);
      roots.push({ path: '/other', dev: '3', ino: '4' });
      await store.persistEvent(started);
      await store.persistEvent(matchingBarrier, ownedFirstEvent());
      const serialized = loadRunSnapshot(client.db, runId)?.privateAuthorityBindingJson;
      expect(JSON.parse(serialized ?? '{}')).toEqual(reviewed);
      expect(store.loadRunEvents(runId)).toEqual([started, matchingBarrier]);
      expect(JSON.stringify(store.loadRun(runId))).not.toContain('/private/store');
    },
  );

  it('rejects malformed binding data, non-hash route identities, and mismatched definition/workspace identity', () => {
    const original = binding();
    expect(() => arm({ ...original, definitionDigest: 'c'.repeat(64) })).toThrow(
      RunAdmissionContractError,
    );
    expect(() =>
      arm({ ...original, workspace: { ...original.workspace, path: '/elsewhere' } }),
    ).toThrow(RunAdmissionContractError);
    expect(() =>
      arm({ ...original, roots: Array.from({ length: 513 }, () => original.workspace) }),
    ).toThrow(RunAdmissionContractError);
    const route = original.routes[0];
    if (route === undefined) throw new Error('Missing fixture route');
    expect(() =>
      arm({ ...original, routes: [{ ...route, endpointIdentity: 'not-an-opaque-hash' }] }),
    ).toThrow(RunAdmissionContractError);
    const expanded = { ...route, endpointUrl: 'not-persisted' };
    expect(() => arm({ ...original, routes: [expanded] })).toThrow(RunAdmissionContractError);
    expect(client.db.select().from(runs).all()).toEqual([]);
  });

  it('rolls back the marker and snapshot if publishing the starter event fails', async () => {
    arm();
    client.sqlite.exec(
      "CREATE TRIGGER fail_run_start BEFORE INSERT ON run_events BEGIN SELECT RAISE(ABORT, 'fixture write fault'); END",
    );
    await expect(store.persistEvent(started)).rejects.toThrow(/fixture write fault/);
    expect(loadRunSnapshot(client.db, runId)).toBeUndefined();
    expect(client.db.select().from(runEvents).all()).toEqual([]);
    await expect(store.persistEvent(started)).rejects.toThrow(RunAdmissionContractError);
  });

  it('allows terminal reconciliation of a starter alone, but never a normal progress record before the barrier', async () => {
    arm();
    await store.persistEvent(started);
    const ctx = ownedFirstEvent();
    await expect(store.persistEvent(progress, ctx)).rejects.toThrow(RunAdmissionContractError);
    await expect(
      store.persistEvent(
        {
          ...envelope,
          type: 'run:completed',
          sequenceNumber: 1,
          outputs: {},
          totalTokensUsed: { input: 0, output: 0 },
          totalCostMicrocents: 0,
          durationMs: 0,
        },
        ctx,
      ),
    ).rejects.toThrow(RunAdmissionContractError);
    expect(await store.listInterruptedRuns()).toEqual([
      expect.objectContaining({ runId, resumable: false }),
    ]);
    await store.persistEvent(
      {
        ...envelope,
        type: 'run:failed',
        sequenceNumber: 1,
        error: { code: 'internal', message: 'Interrupted', retryable: false },
        partialOutputs: {},
      },
      { fence: ctx.fence },
    );
    expect(store.loadRun(runId)?.status).toBe('failed');
  });
  it('protects a v2 suspension until an exact fenced release and preserves its history', async () => {
    arm(binding(2), 2);
    await store.persistEvent(started);
    const ctx = ownedFirstEvent();
    await store.persistEvent({ ...barrier, version: 2 }, ctx);
    const blocked: RunEvent = {
      ...envelope,
      type: 'run:dispatch_blocked',
      sequenceNumber: 2,
      reason: 'catalog_unavailable',
      nodes: [{ nodeId: 'step', nextAttemptNumber: 1 }],
    };
    await expect(store.persistEvent(blocked)).rejects.toThrow(RunAdmissionContractError);
    await store.persistEvent(blocked, { ...ctx, expectedLastSequenceNumber: 1 });
    expect(store.loadRun(runId)?.status).toBe('paused');
    const before = store.loadRunEvents(runId);
    await expect(
      store.persistEvent(
        { ...progress, sequenceNumber: 3 },
        { ...ctx, expectedLastSequenceNumber: 2 },
      ),
    ).rejects.toThrow('dispatch admission is held');
    expect(() =>
      client.db.update(runs).set({ status: 'failed' }).where(eq(runs.id, runId)).run(),
    ).toThrow('active admission requires a compatible writer');
    expect(store.loadRun(runId)?.status).toBe('paused');
    expect(store.loadRunEvents(runId)).toEqual(before);
    const release: RunEvent = {
      ...envelope,
      type: 'run:dispatch_released',
      sequenceNumber: 3,
      blockedSequenceNumber: 2,
      disposition: 'continue',
    };
    await expect(
      store.persistEvent(
        { ...release, blockedSequenceNumber: 1 },
        { ...ctx, expectedLastSequenceNumber: 2 },
      ),
    ).rejects.toThrow(RunAdmissionContractError);
    await expect(store.persistEvent(release)).rejects.toThrow(RunAdmissionContractError);
    await store.persistEvent(release, { ...ctx, expectedLastSequenceNumber: 2 });
    expect(store.loadRun(runId)?.status).toBe('running');
    expect(store.loadRunEvents(runId)).toEqual([...before, release]);
    expect(() =>
      client.db.update(runs).set({ status: 'failed' }).where(eq(runs.id, runId)).run(),
    ).toThrow('active admission requires a compatible writer');
    expect(client.sqlite.prepare('SELECT count(*) AS n FROM run_admission_writes').get()).toEqual({
      n: 0,
    });
  });

  it('abandons a protected run only by atomic current-writer cancellation', async () => {
    arm(binding(2), 2);
    await store.persistEvent(started);
    const ctx = ownedFirstEvent();
    await store.persistEvent({ ...barrier, version: 2 }, ctx);
    await store.persistEvent(
      {
        ...envelope,
        type: 'run:dispatch_blocked',
        sequenceNumber: 2,
        reason: 'route_changed',
        nodes: [{ nodeId: 'step', nextAttemptNumber: 1 }],
      },
      { ...ctx, expectedLastSequenceNumber: 1 },
    );
    const release = {
      ...envelope,
      type: 'run:dispatch_released' as const,
      sequenceNumber: 3,
      blockedSequenceNumber: 2,
      disposition: 'abandon' as const,
    };
    const owned = { ...ctx, expectedLastSequenceNumber: 2 };
    const before = store.loadRunEvents(runId);
    await expect(store.persistEvent(release, owned)).rejects.toThrow(RunAdmissionContractError);
    // A failing terminal append rolls the release and row transition back together.
    client.sqlite.exec(
      "CREATE TRIGGER fixture_terminal_fault BEFORE INSERT ON run_events WHEN NEW.event_type = 'run:cancelled' BEGIN SELECT RAISE(ABORT, 'fixture terminal write fault'); END",
    );
    await expect(store.abandonDispatchHold(release, owned)).rejects.toThrow(
      'fixture terminal write fault',
    );
    expect(store.loadRunEvents(runId)).toEqual(before);
    expect(store.loadRun(runId)?.status).toBe('paused');
    client.sqlite.exec('DROP TRIGGER fixture_terminal_fault');
    await store.abandonDispatchHold(release, owned);
    expect(store.loadRun(runId)?.status).toBe('cancelled');
    expect(store.loadRunEvents(runId).map((event) => event.type)).toEqual([
      ...before.map((event) => event.type),
      'run:dispatch_released',
      'run:cancelled',
    ]);
  });

  it('preserves a genuine sibling gate and the paused row status when continuing a dispatch hold', async () => {
    arm(binding(2), 2);
    await store.persistEvent(started);
    const ctx = ownedFirstEvent();
    await store.persistEvent({ ...barrier, version: 2 }, ctx);
    await store.persistEvent(
      {
        ...envelope,
        type: 'node:started',
        sequenceNumber: 2,
        nodeId: 'review',
        nodeType: 'human_in_the_loop',
      },
      { ...ctx, expectedLastSequenceNumber: 1 },
    );
    const gate = {
      ...envelope,
      type: 'human_gate:paused',
      sequenceNumber: 3,
      nodeId: 'review',
      gateId: 'review-gate',
      gateType: 'approval',
      message: 'Review',
      timeoutMs: 500,
      timeoutAction: 'reject',
      expiresAt: '2026-12-05T00:00:00.500Z',
    } as const;
    await store.persistEvent(gate, { ...ctx, expectedLastSequenceNumber: 2 });
    await store.persistEvent(
      {
        ...envelope,
        type: 'run:dispatch_blocked',
        sequenceNumber: 4,
        reason: 'catalog_unavailable',
        nodes: [{ nodeId: 'summary', nextAttemptNumber: 1 }],
      },
      { ...ctx, expectedLastSequenceNumber: 3 },
    );
    await store.persistEvent(
      {
        ...envelope,
        type: 'run:dispatch_released',
        sequenceNumber: 5,
        blockedSequenceNumber: 4,
        disposition: 'continue',
      },
      { ...ctx, expectedLastSequenceNumber: 4 },
    );
    expect(store.loadRun(runId)?.status).toBe('paused');
    expect(await store.listInterruptedRuns()).toMatchObject([
      { runId, resumable: true, lastSequenceNumber: 5 },
    ]);
    const suspensions = new RunSuspensionReducer();
    for (const event of store.loadRunEventLogForReplay(runId)) suspensions.apply(event);
    expect(suspensions.pendingDispatchHold(runId)).toBeUndefined();
    expect(suspensions.pendingGates(runId)).toMatchObject([
      { nodeId: gate.nodeId, gateId: gate.gateId, expiresAt: gate.expiresAt },
    ]);
    expect(suspensions.releasedDispatchBasis(runId)).toMatchObject([
      { nodeId: 'summary', nextAttemptNumber: 1 },
    ]);
  });
});

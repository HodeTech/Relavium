import { createHash, randomUUID } from 'node:crypto';
import { createClient, createRunHistoryStore, runMigrations, type DbClient } from '@relavium/db';
import { RUN_LEASE_TTL_MS } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXIT_CODES } from '../process/exit-codes.js';
import { captureIo, parseNdjson, seedRun } from '../test-support.js';
import { gateListCommand } from './gate-list.js';
import { logsFollowCommand } from './logs.js';

describe('read-only discovery of a protected admission hold', () => {
  const timestamp = '2026-12-05T00:00:00.000Z';
  const runId = 'held-run';
  let client: DbClient;

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => client.sqlite.close());

  async function heldRun(siblingGate: boolean) {
    const definitionJson = '{"workflow":{"id":"demo"}}';
    const store = createRunHistoryStore(client.db, {
      uuid: randomUUID,
      now: () => Date.parse(timestamp),
      projectRoot: '/workspace',
      workflow: { slug: 'demo', name: 'Demo', definitionJson },
    });
    const workflowId = await store.resolveWorkflowId('demo');
    store.armCatalogAdmission({
      version: 2,
      definitionJson,
      privateAuthority: {
        version: 1,
        source: {
          kind: 'private',
          path: '/private/store/workflow.yaml',
          dev: '1',
          ino: '2',
          digest: 'a'.repeat(64),
          storeRoot: { path: '/private/store', dev: '1', ino: '3' },
        },
        definitionDigest: createHash('sha256').update(definitionJson).digest('hex'),
        workspace: { path: '/workspace', dev: '2', ino: '4' },
        fsScope: 'sandboxed',
        roots: [],
        tools: [],
        routes: [
          {
            provider: 'anthropic',
            model: 'fixture',
            endpointKind: 'official',
            endpointIdentity: 'b'.repeat(64),
          },
        ],
      },
    });
    const envelope = { runId, timestamp };
    await store.persistEvent({
      ...envelope,
      type: 'run:started',
      sequenceNumber: 0,
      workflowId,
      inputs: {},
      executionMode: 'local',
    });
    const lease = store.leases.acquire(runId, 'fixture-owner', RUN_LEASE_TTL_MS);
    if (lease === undefined) throw new Error('No fixture owner.');
    const fence = { ownerId: lease.ownerId, generation: lease.generation };
    await store.persistEvent(
      { ...envelope, type: 'run:admission_contract', sequenceNumber: 1, version: 2 },
      { fence, expectedLastSequenceNumber: 0 },
    );
    let last = 1;
    if (siblingGate) {
      await store.persistEvent(
        {
          ...envelope,
          type: 'node:started',
          sequenceNumber: 2,
          nodeId: 'review',
          nodeType: 'human_in_the_loop',
        },
        { fence, expectedLastSequenceNumber: last },
      );
      await store.persistEvent(
        {
          ...envelope,
          type: 'human_gate:paused',
          sequenceNumber: 3,
          nodeId: 'review',
          gateId: 'review-gate',
          gateType: 'approval',
          message: 'Review',
        },
        { fence, expectedLastSequenceNumber: 2 },
      );
      last = 3;
    }
    await store.persistEvent(
      {
        ...envelope,
        type: 'run:dispatch_blocked',
        sequenceNumber: last + 1,
        reason: 'catalog_unavailable',
        nodes: [{ nodeId: 'summary', nextAttemptNumber: 1 }],
      },
      { fence, expectedLastSequenceNumber: last },
    );
    store.leases.release(runId, lease.ownerId, lease.generation);
    return store;
  }

  function deps(io: ReturnType<typeof captureIo>['io'], json = false) {
    return {
      io,
      global: {
        json,
        color: false,
        cwd: process.cwd(),
        configPath: undefined,
        verbosity: 'normal' as const,
      },
      openDb: () => ({ db: client.db, close: () => undefined }),
    };
  }

  it.each([false, true])(
    'ends follow normally, with no gate commands (sibling gate: %s)',
    async (siblingGate) => {
      const store = await heldRun(siblingGate);
      const before = store.loadRunEventLogForReplay(runId);
      const sleep = vi.fn(() => Promise.resolve());
      const human = captureIo();
      await expect(logsFollowCommand({ runId }, { ...deps(human.io), sleep })).resolves.toBe(
        EXIT_CODES.success,
      );
      expect(human.out()).toContain('paused for model admission review');
      expect(human.out()).not.toContain('approve:');
      expect(human.err()).toBe('');
      expect(sleep).not.toHaveBeenCalled();
      const machine = captureIo();
      await expect(
        logsFollowCommand({ runId }, { ...deps(machine.io, true), sleep }),
      ).resolves.toBe(EXIT_CODES.success);
      expect(parseNdjson(machine.out())).toEqual(before);
      expect(machine.err()).toContain('paused for model admission review');
      expect(store.loadRunEventLogForReplay(runId)).toEqual(before);
    },
  );

  it('gate list marks held runs separately and keeps unrelated pending gates visible', async () => {
    const store = await heldRun(true);
    const before = store.loadRunEventLogForReplay(runId);
    await seedRun(client.db, {
      slug: 'ordinary',
      runId: 'ordinary-run',
      state: 'paused',
      gate: { gateId: 'ordinary-gate', gateType: 'approval' },
    });
    const human = captureIo();
    expect(gateListCommand({ runId }, deps(human.io))).toBe(EXIT_CODES.success);
    expect(human.out()).toContain('pending gates are not available to answer');
    expect(human.out()).not.toContain('review-gate');
    expect(human.out()).not.toContain('has no pending human gate');
    const machine = captureIo();
    expect(gateListCommand({}, deps(machine.io, true))).toBe(EXIT_CODES.success);
    expect(parseNdjson(machine.out())).toEqual([
      expect.objectContaining({ runId: 'ordinary-run', gateId: 'ordinary-gate' }),
      { runId, unavailable: 'dispatch_held' },
    ]);
    expect(store.loadRunEventLogForReplay(runId)).toEqual(before);
  });

  it('a completed closure is terminal, not a stale admission park', async () => {
    const store = await heldRun(false);
    const lease = store.leases.acquire(runId, 'closing-owner', RUN_LEASE_TTL_MS);
    if (lease === undefined) throw new Error('No fixture owner.');
    await store.abandonDispatchHold(
      {
        runId,
        timestamp,
        type: 'run:dispatch_released',
        blockedSequenceNumber: 2,
        sequenceNumber: 3,
        disposition: 'abandon',
      },
      {
        fence: { ownerId: lease.ownerId, generation: lease.generation },
        expectedLastSequenceNumber: 2,
      },
    );
    store.leases.release(runId, lease.ownerId, lease.generation);
    const human = captureIo();
    await expect(logsFollowCommand({ runId }, deps(human.io))).resolves.toBe(EXIT_CODES.success);
    expect(human.out()).toContain('run:cancelled — cancelled');
    expect(human.out()).not.toContain('paused for model admission review');
    const machine = captureIo();
    expect(gateListCommand({}, deps(machine.io, true))).toBe(EXIT_CODES.success);
    expect(parseNdjson(machine.out())).toEqual([]);
  });
});

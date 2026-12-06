import { createHash, randomUUID } from 'node:crypto';
import {
  createClient,
  createRunHistoryReader,
  createRunHistoryStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import { parseWorkflow } from '@relavium/core';
import { RUN_LEASE_TTL_MS, type RunEvent } from '@relavium/shared';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { reviewDispatchAbandon } from '../home/dispatch-abandon.js';
import { readRunGates } from '../home/run-gates.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';

import { abandonProtectedDispatch } from './abandon-dispatch.js';

const WORKFLOW = parseWorkflow(`schema_version: '1.0'
workflow:
  id: reviewed-data
  agents:
    - { id: writer, provider: anthropic, model: claude-sonnet-4-6, system_prompt: Summarize the supplied text., tools: [] }
  nodes:
    - { id: start, type: input }
    - { id: summarize, type: agent, agent_ref: writer }
    - { id: result, type: output }
  edges:
    - { from: start, to: summarize }
    - { from: summarize, to: result }`);
const definitionJson = JSON.stringify(WORKFLOW);
const projectRoot = '/workspace';
const timestamp = '2026-12-05T00:00:00.000Z';

describe('explicit protected hold abandonment', () => {
  let client: DbClient;
  let runId: string;
  let store: ReturnType<typeof createRunHistoryStore>;
  let blocked: RunEvent;

  beforeEach(async () => {
    client = createClient(':memory:');
    runMigrations(client.db);
    runId = randomUUID();
    store = createRunHistoryStore(client.db, {
      uuid: randomUUID,
      now: Date.now,
      projectRoot,
      workflow: { slug: WORKFLOW.workflow.id, name: 'Reviewed data', definitionJson },
    });
    const workflowId = await store.resolveWorkflowId(WORKFLOW.workflow.id);
    store.armCatalogAdmission({
      version: 2,
      definitionJson,
      privateAuthority: {
        version: 1,
        source: {
          path: '/unavailable/artifact.yaml',
          dev: '1',
          ino: '2',
          kind: 'private',
          digest: 'a'.repeat(64),
          storeRoot: { path: '/unavailable', dev: '1', ino: '3' },
        },
        definitionDigest: createHash('sha256').update(definitionJson).digest('hex'),
        workspace: { path: projectRoot, dev: '2', ino: '4' },
        fsScope: 'sandboxed',
        tools: [],
        roots: [],
        routes: [
          {
            provider: 'anthropic',
            model: 'claude-sonnet-4-6',
            endpointKind: 'official',
            endpointIdentity: 'b'.repeat(64),
          },
        ],
      },
    });
    await store.persistEvent({
      type: 'run:started',
      runId,
      workflowId,
      timestamp,
      sequenceNumber: 0,
      inputs: {},
      executionMode: 'local',
    });
    const lease = store.leases.acquire(runId, 'fixture-owner', RUN_LEASE_TTL_MS);
    if (lease === undefined) throw new Error('No fixture owner.');
    const fence = { ownerId: lease.ownerId, generation: lease.generation };
    await store.persistEvent(
      {
        type: 'run:admission_contract',
        runId,
        timestamp,
        sequenceNumber: 1,
        version: 2,
      },
      { fence, expectedLastSequenceNumber: 0 },
    );
    blocked = {
      type: 'run:dispatch_blocked',
      runId,
      timestamp,
      sequenceNumber: 2,
      reason: 'authority_changed',
      nodes: [{ nodeId: 'summarize', nextAttemptNumber: 1 }],
    };
    await store.persistEvent(blocked, { fence, expectedLastSequenceNumber: 1 });
    store.leases.release(runId, lease.ownerId, lease.generation);
  });

  afterEach(() => client.sqlite.close());

  it('closes the exact reviewed hold even when the source is gone, retaining its history', async () => {
    const previous = store.loadRunEventLogForReplay(runId);
    await abandonProtectedDispatch(
      client.db,
      { runId, reviewedBlockedSequence: 2 },
      new AbortController().signal,
    );
    expect(store.loadRun(runId)?.status).toBe('cancelled');
    const events = store.loadRunEventLogForReplay(runId);
    expect(events.slice(0, previous.length)).toEqual(previous);
    expect(events.slice(previous.length).map((event) => event.type)).toEqual([
      'run:dispatch_released',
      'run:cancelled',
    ]);
    expect(store.leases.read(runId)).toBeUndefined();
  });

  it('refuses a stale reviewed hold or canceled decision without changing history', async () => {
    const previous = store.loadRunEventLogForReplay(runId);
    await expect(
      abandonProtectedDispatch(
        client.db,
        { runId, reviewedBlockedSequence: 1 },
        new AbortController().signal,
      ),
    ).rejects.toThrow('changed');
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      abandonProtectedDispatch(client.db, { runId, reviewedBlockedSequence: 2 }, aborted.signal),
    ).rejects.toThrow();
    expect(store.loadRunEventLogForReplay(runId)).toEqual(previous);
    expect(store.leases.read(runId)).toBeUndefined();
  });

  it('never displaces a live owner', async () => {
    const lease = store.leases.acquire(runId, 'another-owner', RUN_LEASE_TTL_MS);
    await expect(
      abandonProtectedDispatch(
        client.db,
        { runId, reviewedBlockedSequence: 2 },
        new AbortController().signal,
      ),
    ).rejects.toThrow('owned');
    expect(store.loadRunEventLogForReplay(runId).at(-1)).toEqual(blocked);
    expect(store.leases.read(runId)?.ownerId).toBe(lease?.ownerId);
  });
  it('requires an explicit native confirmation and defaults to preserving the run', async () => {
    const before = store.loadRunEventLogForReplay(runId);
    const confirm = vi.fn<NativePromptFlow['confirm']>().mockResolvedValue(false);
    const request = { runId, reviewedBlockedSequence: 2 };
    const otherWorkspace = readRunGates(
      createRunHistoryReader(client.db),
      '/different-workspace',
      runId,
    );
    expect(otherWorkspace?.dispatchHold).toMatchObject({
      sequenceNumber: 2,
      reason: 'authority_changed',
    });
    expect(otherWorkspace?.gates).toEqual([]);
    const flow = {
      begin: () => new AbortController().signal,
      confirm,
      busy: () => undefined,
      end: () => Promise.resolve(),
    };
    const changed = vi.fn();
    expect(
      await reviewDispatchAbandon(client.db, flow, request, undefined, changed),
    ).toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0]?.[1]).toBe(false);
    expect(store.loadRunEventLogForReplay(runId)).toEqual(before);
    confirm.mockResolvedValueOnce(true);
    expect(await reviewDispatchAbandon(client.db, flow, request, undefined, changed)).toContain(
      'history has been retained',
    );
    expect(store.loadRun(runId)?.status).toBe('cancelled');
    expect(changed).toHaveBeenCalledOnce();
  });
});

import {
  createInMemoryHost,
  InMemoryRunStore,
  parseWorkflow,
  reconstructCheckpointState,
  WorkflowEngine,
} from '@relavium/core';
import { createGeminiAdapter } from '@relavium/llm/adapters';
import type { RunEvent } from '@relavium/shared';
import { expect, it, vi } from 'vitest';

// Host-side integration so core never imports an SDK-backed adapter. Only this
// synthetic host retains the original target, account and accepted submission.
it.each([401, 503, 'transport', 'expired', 'node timeout'] as const)(
  'retains Veo on a failed lookup and settles once on a confirmed outcome or deadline (%s)',
  async (status) => {
    const elapsed = status === 'expired' || status === 'node timeout';
    const unused = () => Promise.reject(new Error('unexpected provider operation'));
    const submit = vi.fn(() => Promise.resolve({ name: 'operations/original' }));
    const poll = vi
      .fn()
      .mockRejectedValueOnce(
        status === 'transport'
          ? new TypeError('fetch failed')
          : Object.assign(new Error('lookup failed'), { status }),
      )
      .mockResolvedValueOnce({ done: true, error: { message: 'operation failed' } });
    const adapter = createGeminiAdapter({
      transport: {
        generate: unused,
        stream: unused,
        listModels: unused,
        generateImages: unused,
        generateVideos: submit,
        pollVideo: poll,
      },
    });
    const model = 'veo-3.0-generate-001';
    const account = 'synthetic';
    const accepted = await adapter.generateMedia?.(
      { model, prompt: 'waves', modality: 'video', durationSeconds: 6 },
      account,
    );
    const jobId = accepted?.jobId;
    if (!jobId) throw new Error('no accepted operation');
    const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: mixed-video
  agents:
    - { id: maker, model: ${model}, provider: gemini, system_prompt: Create }
  nodes:
    - { id: movie, type: agent, agent_ref: maker, prompt_template: waves, output_modalities: [video], duration_seconds: 6, timeout_ms: ${status === 'node timeout' ? 10000 : 3600000} }
    - { id: interrupted, type: agent, agent_ref: maker, prompt_template: beach, output_modalities: [video] }
  edges: []
`);
    const store = new InMemoryRunStore(JSON.stringify(workflow));
    const runId = 'mixed';
    const start = '2026-01-01T00:00:00.000Z';
    const base = (sequenceNumber: number) => ({ runId, timestamp: start, sequenceNumber });
    const submission = {
      nodeId: 'movie',
      provider: adapter.id,
      model,
      jobId,
      modality: 'video',
      units: 6,
      startedAt: start,
      deadlineAt: '2026-01-01T00:30:00.000Z',
      acceptedCostMicrocents: 360,
    } as const;
    await store.persistEvent({
      ...base(0),
      type: 'run:started',
      workflowId: await store.resolveWorkflowId('mixed-video'),
      inputs: {},
      executionMode: 'local',
    });
    await store.persistEvent({
      ...base(1),
      type: 'node:started',
      nodeId: 'movie',
      nodeType: 'agent',
    });
    await store.persistEvent({ ...base(2), type: 'media_job:submitted', ...submission });
    await store.persistEvent({
      ...base(3),
      type: 'cost:usage_pending',
      nodeId: 'interrupted',
      model,
      invocation: {
        producerId: 'leg',
        ordinal: 1,
        dispatchId: 'attempt',
        round: 0,
        chainAttempt: 1,
      },
    });
    await store.persistEvent({
      ...base(4),
      type: 'run:paused',
      pendingGateCount: 0,
      gateIds: [],
      pendingMediaJobNodeIds: ['movie'],
    });
    const execute = vi.fn(unused);
    const resume = async () => {
      const host = createInMemoryHost({
        store,
        ...(status === 'expired' ? { baseEpochMs: Date.parse(submission.deadlineAt) + 1 } : {}),
        ...(status === 'node timeout' ? { baseEpochMs: Date.parse(start) + 10001 } : {}),
      });
      const engine = new WorkflowEngine({
        host,
        executor: {
          execute,
          bindMediaJobStatus(owner, job) {
            expect(owner).toBe(runId);
            expect(job).toEqual(submission);
            return (signal, options) =>
              adapter.pollMediaJob?.(jobId, account, signal, options) ?? unused();
          },
        },
      });
      const handle = await engine.resumeFromCheckpoint({ runId, workflow });
      const events: RunEvent[] = [];
      host.fireTimers();
      for await (const event of handle.events) events.push(event);
      expect(await handle.depart()).toMatchObject({ kind: 'detached' });
      expect(host.armedCount()).toBe(0);
      return events;
    };
    const state = () => reconstructCheckpointState(store.eventsFor(runId));
    if (!elapsed) {
      const held = await resume();
      expect(held.filter((e) => e.type === 'cost:updated' || e.type === 'node:failed')).toEqual([]);
      expect(state()?.pendingMediaJobs).toEqual([submission]);
    }
    const failed = await resume();
    expect(failed.filter((e) => e.type === 'cost:updated')).toMatchObject([
      { costMicrocents: 360 },
    ]);
    const failures = failed.filter((e) => e.type === 'node:failed');
    expect(failures).toMatchObject([{ nodeId: 'movie' }]);
    if (status === 'expired') expect(failures[0]?.error.message).toContain('deadline');
    else if (status === 'node timeout') expect(failures[0]?.error.code).toBe('run_timeout');
    else expect(failures[0]?.error.message).toBe('operation failed');
    expect(state()).toMatchObject({
      runStatus: 'paused',
      pendingMediaJobs: [],
      unresolvedDispatches: ['interrupted'],
    });
    await expect(resume()).rejects.toMatchObject({ code: 'run_not_paused' });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenCalledTimes(elapsed ? 0 : 2);
    if (!elapsed)
      expect(poll).toHaveBeenCalledWith('operations/original', account, expect.anything());
    expect(execute).not.toHaveBeenCalled();
  },
);

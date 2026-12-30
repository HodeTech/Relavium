import { mkdtempSync, realpathSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, runMigrations } from '@relavium/db';
import type { RunHandle } from '@relavium/core';
import type { GateDecision, HumanGatePausedEvent, RunEvent } from '@relavium/shared';
import { it, expect, afterEach, vi } from 'vitest';
import { readCompositionTree } from '../workflows/composition-files.js';
import type { ProviderResolver } from '../engine/providers.js';
import { KNOWN_PROVIDERS } from '../engine/providers.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { prepareCompositionRun, compositionRoute } from './composition-run.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

async function fixture(
  gated: boolean | 'pair',
  workers = 1,
  agent?: { mode: 'fail' | 'pause_for_approval' | 'warn'; both?: boolean },
) {
  const requests = vi.fn<(request: import('@relavium/llm').LlmRequest) => void>();
  const providers: ProviderResolver = {
    ...scriptedResolver([textTurn('summary'), textTurn('summary')], 'anthropic', requests),
    endpointKind: () => 'official',
    endpointBaseIdentity: () => KNOWN_PROVIDERS.anthropic.baseUrl,
    endpointContext: () => 'Official endpoint: https://api.anthropic.com',
  };
  const budget = { max_cost_microcents: 1, on_exceed: agent?.mode };
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'workflow-join-')));
  const cwd = join(dir, 'project'),
    homeDir = join(dir, 'home');
  mkdirSync(join(cwd, '.relavium'), { recursive: true });
  mkdirSync(homeDir);
  const source = join(cwd, 'root.relavium.yaml');
  const first = gated
    ? {
        id: 'start',
        type: 'human_gate',
        gate_type: 'approval',
        message_template: 'Accept this child?',
        timeout_ms: 300000,
        timeout_action: 'reject',
      }
    : { id: 'start', type: 'input' };
  const leaf = {
    id: 'leaf',
    ...(agent
      ? {
          agents: [
            {
              id: 'reader',
              provider: 'anthropic',
              model: 'claude-haiku-4-5',
              system_prompt: 'Read the supplied number.',
            },
          ],
        }
      : {}),
    ...(agent?.both ? { budget } : {}),
    inputs: [{ name: 'count', type: 'number', required: true }],
    nodes: [
      agent ? { id: 'start', type: 'agent', agent_ref: 'reader' } : first,
      ...(gated === 'pair' ? [{ ...first, id: 'parallel' }] : []),
      { id: 'result', type: 'output' },
    ],
    edges: [
      { from: 'start', to: 'result' },
      ...(gated === 'pair' ? [{ from: 'parallel', to: 'result' }] : []),
    ],
  };
  writeFileSync(
    join(cwd, 'leaf.relavium.yaml'),
    JSON.stringify({ schema_version: '1.0', workflow: leaf }),
  );
  const calls = Array.from({ length: workers }, (_, index) => ({
    id: 'child-' + String(index),
    type: 'subworkflow',
    workflow_id: { file: 'leaf.relavium.yaml' },
    input_mapping: [{ input: 'count', from: { input: 'number' } }],
    output_mapping: [{ output: 'result', as: 'summary' }],
  }));
  const text = JSON.stringify({
    schema_version: '1.1',
    workflow: {
      id: 'root',
      ...(agent ? { budget } : {}),
      inputs: [{ name: 'number', type: 'number', required: true }],
      max_parallel: workers,
      nodes: [...calls, { id: 'out', type: 'output' }],
      edges: calls.map((c) => ({ from: c.id, to: 'out' })),
    },
  });
  writeFileSync(source, text);
  const client = createClient(join(dir, 'history.db'));
  cleanup.push(() => {
    client.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });
  runMigrations(client.db);
  const reviewed = await readCompositionTree({
    source,
    text,
    cwd,
    homeDir,
    interactive: true,
    producer: 'run',
    route: (_from, _node, route) => compositionRoute(providers, route),
  });
  const questions: {
    request: HumanGatePausedEvent;
    signal: AbortSignal;
    answer: (decision: GateDecision | undefined) => void;
  }[] = [];
  const events: RunEvent[] = [];
  const options = {
    providers,
    db: client.db,
    inputs: { number: 4 },
    current: () => true,
    reviewed,
    homeDir,
    observe: (event: RunEvent) => {
      events.push(event);
    },
    gate: (request: HumanGatePausedEvent, signal: AbortSignal) =>
      new Promise<GateDecision | undefined>((answer) => {
        questions.push({ request, signal, answer });
        signal.addEventListener('abort', () => answer(undefined), { once: true });
      }),
  };
  const ready = await prepareCompositionRun(options);
  return { requests, ready, client, questions, events, options, dir, source };
}
async function finish(handle: RunHandle) {
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  const departure = await handle.depart();
  expect(departure.kind).toBe('closed');
  expect(handle.durability()).toBe('durable');
  return events;
}
it('uses the same checked project plan to start a v3 root and its v1.0 child in SQLite', async () => {
  const { ready, client, events } = await fixture(false);
  const handle = await ready.begin();
  const root = await finish(handle);
  expect(root.at(-1)).toMatchObject({
    type: 'run:completed',
    outputs: { out: { summary: { count: 4 } } },
  });
  expect(events.at(-1)).toMatchObject({ type: 'run:completed', parentRunId: handle.runId });
  expect(client.sqlite.prepare('SELECT count(*) n FROM composition_runs').get()).toEqual({ n: 2 });
  expect(
    client.sqlite
      .prepare("SELECT count(*) n FROM run_events WHERE event_type='run:admission_contract'")
      .get(),
  ).toEqual({ n: 2 });
  expect(client.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
  await expect(ready.begin()).rejects.toThrow();
});
it('targets independent sibling decisions in reverse order', async () => {
  const { ready, questions, events } = await fixture(true, 2);
  const handle = await ready.begin();
  const result = finish(handle);
  await vi.waitFor(() => expect(questions).toHaveLength(2), { timeout: 3000 });
  const [first, second] = questions;
  if (!first || !second) throw new Error('Missing gate');
  expect(first.request.runId).not.toBe(second.request.runId);
  expect(first.request.expiresAt).toBeTruthy();
  second.answer({ decision: 'approved', decidedBy: 'operator' });
  await vi.waitFor(() =>
    expect(
      events.find((e) => e.runId === second.request.runId && e.type === 'run:completed'),
    ).toBeTruthy(),
  );
  expect(first.signal.aborted).toBe(false);
  first.answer({ decision: 'approved', decidedBy: 'operator' });
  expect((await result).at(-1)).toMatchObject({ type: 'run:completed' });
  expect(events.filter((e) => e.type === 'human_gate:resumed')).toHaveLength(2);
});
it('cancels an unanswered descendant and retires both writers', async () => {
  const { ready, questions, client } = await fixture(true);
  const handle = await ready.begin();
  const result = finish(handle);
  await vi.waitFor(() => expect(questions).toHaveLength(1));
  handle.cancel();
  expect((await result).at(-1)?.type).toBe('run:cancelled');
  expect(questions[0]?.signal.aborted).toBe(true);
  expect(
    client.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='cancelled'").get(),
  ).toEqual({ n: 2 });
  expect(client.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
});
it.each([1, 2])(
  'reopens %i original child gates after a parent crash without restarting its steps',
  async (count) => {
    const { ready, client, questions, dir, options } = await fixture(count === 1 ? true : 'pair');
    const handle = await ready.begin();
    const result = finish(handle);
    await vi.waitFor(() => expect(questions).toHaveLength(count));
    const first = questions[0]?.request;
    if (!first) throw new Error('Missing gate');
    const saved = join(dir, 'stopped.db');
    writeFileSync(saved, client.sqlite.serialize());
    handle.cancel();
    await result;
    const reopened = createClient(saved);
    cleanup.unshift(() => reopened.sqlite.close());
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 70_000);
      const ports = { ...options, db: reopened.db };
      await expect(prepareCompositionRun(ports, first.runId)).rejects.toThrow();
      await expect(
        prepareCompositionRun({ ...ports, inputs: { number: 5 } }, ready.runId).then((p) =>
          p.begin(),
        ),
      ).rejects.toThrow();
      const resumed = await prepareCompositionRun(ports, ready.runId);
      const joined = finish(await resumed.begin());
      await vi.waitFor(() => expect(questions).toHaveLength(2 * count), { timeout: 2500 });
      expect(questions.slice(count).map((q) => q.request)).toEqual(
        questions.slice(0, count).map((q) => q.request),
      );
      for (const q of questions.slice(count).reverse())
        q.answer({ decision: 'approved', decidedBy: 'operator' });
      expect((await joined).at(-1)?.type).toBe('run:completed');
      expect(
        reopened.sqlite
          .prepare("SELECT count(*) n FROM run_events WHERE event_type='run:started'")
          .get(),
      ).toEqual({ n: 2 });
      expect(
        reopened.sqlite
          .prepare("SELECT count(*) n FROM run_events WHERE event_type='human_gate:resumed'")
          .get(),
      ).toEqual({ n: count });
      expect(reopened.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
    } finally {
      vi.useRealTimers();
    }
  },
);
it('refuses a source swap between review and start without opening history', async () => {
  const { ready, client, source } = await fixture(false);
  writeFileSync(source, 'changed');
  await expect(ready.begin()).rejects.toThrow();
  expect(client.sqlite.prepare('SELECT count(*) n FROM runs').get()).toEqual({ n: 0 });
});
it('enforces the parent cap before the child sends anything', async () => {
  const { requests, ready, events } = await fixture(false, 1, { mode: 'fail' });
  const result = await finish(await ready.begin());
  expect(result.at(-1)?.type).toBe('run:failed');
  expect(events.at(-1)).toMatchObject({ type: 'run:failed', error: { code: 'budget_exceeded' } });
  expect(requests).not.toHaveBeenCalled();
});
it('publishes a warning per owner and charges only the child for a real agent turn', async () => {
  const { requests, ready, events } = await fixture(false, 1, { mode: 'warn', both: true });
  const result = await finish(await ready.begin());
  expect(events.at(-1)).toMatchObject({ type: 'run:completed' });
  expect(result.at(-1)?.type).toBe('run:completed');
  expect(requests).toHaveBeenCalledTimes(1);
  expect(requests.mock.calls[0]?.[0].tools ?? []).toEqual([]);
  for (const log of [events, result])
    expect(log.filter((e) => e.type === 'budget:warning')).toHaveLength(1);
});
it.each([true, false])(
  'binds one approved quote to each limiting budget including an uncapped leaf (%s)',
  async (both) => {
    const { requests, ready, questions, events } = await fixture(false, 1, {
      mode: 'pause_for_approval',
      both,
    });
    const handle = await ready.begin();
    const output = finish(handle);
    try {
      await vi.waitFor(() => expect(questions).toHaveLength(1), { timeout: 2000 });
      const q = questions[0];
      const quote = q?.request.allowanceQuote;
      if (!q || quote?.kind !== 'quoted' || quote.quote.amount.kind !== 'representable')
        throw new Error('Missing budget quote');
      expect(quote.quote.limitingRunIds).toEqual(
        both ? [ready.runId, q.request.runId] : [ready.runId],
      );
      expect(requests).not.toHaveBeenCalled();
      q.answer({
        decision: 'approved',
        decidedBy: 'operator',
        approvedAmountMicrocents: quote.quote.amount.microcents,
      });
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('run:completed'), { timeout: 2000 });
      expect((await output).at(-1)?.type).toBe('run:completed');
      expect(requests).toHaveBeenCalledTimes(1);
    } finally {
      handle.cancel();
      await output;
    }
  },
);

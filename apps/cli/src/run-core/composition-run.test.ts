import type { Key } from 'ink';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { nativePopupGeometry } from '../popups/popup-slot.js';
import { homeComposition } from '../home/composition-card.js';
import { randomUUID } from 'node:crypto';
import { readFileSync, mkdtempSync, realpathSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkflowHistoryStore, createClient, runMigrations } from '@relavium/db';
import { ADMISSION_CEILINGS, type RunHandle } from '@relavium/core';
import { createRunHistoryReader, loadCompositionSnapshot } from '@relavium/db';
import type { GateDecision, HumanGatePausedEvent, RunEvent } from '@relavium/shared';
import { it, expect, afterEach, vi } from 'vitest';
import { readCompositionTree } from '../workflows/composition-files.js';
import type { ProviderResolver } from '../engine/providers.js';
import { KNOWN_PROVIDERS } from '../engine/providers.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { readHistoryCheckpoint } from '../engine/checkpointer.js';
import { reconcileInterruptedRuns } from '../history/reconcile.js';
import { createFileTerminalOutbox } from '../engine/terminal-outbox.js';
import { treeReview } from './composition-review.js';
import { reviewTreeClosure } from './composition-close.js';
import { prepareCompositionRun, compositionRoute } from './composition-run.js';
import type { ChildProgress } from './composition-usage.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

async function fixture(
  gated: boolean | 'pair' | 'parent' | 'serial' | 'before',
  workers = 1,
  agent?: {
    mode: 'fail' | 'pause_for_approval' | 'warn';
    both?: boolean;
    serial?: boolean;
    deadline?: number;
    alternate?: boolean;
    concurrent?: boolean;
    nodeTimeout?: number;
  },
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
              ...(agent.alternate
                ? {
                    max_tokens: 200,
                    retry: { max: 3, backoff: 'linear' },
                    fallback_chain: [
                      { provider: 'anthropic', model: 'claude-sonnet-4-5', max_attempts: 4 },
                    ],
                  }
                : {}),
            },
          ],
        }
      : {}),
    ...(agent?.both ? { budget } : {}),
    ...(agent?.concurrent ? { max_parallel: 2 } : {}),
    inputs: [{ name: 'count', type: 'number', required: true }],
    nodes: [
      agent
        ? {
            id: 'start',
            type: 'agent',
            agent_ref: 'reader',
            ...(agent.nodeTimeout ? { timeout_ms: agent.nodeTimeout } : {}),
            ...(agent.alternate ? { max_tokens: 100, timeout_ms: 45000 } : {}),
          }
        : first,
      ...(agent?.concurrent ? [{ id: 'parallel', type: 'agent', agent_ref: 'reader' }] : []),
      ...(gated === 'pair' ? [{ ...first, id: 'parallel' }] : []),
      { id: 'result', type: 'output' },
    ],
    edges: [
      { from: 'start', to: 'result' },
      ...(gated === 'pair' || agent?.concurrent ? [{ from: 'parallel', to: 'result' }] : []),
    ],
  };
  writeFileSync(
    join(cwd, 'leaf.relavium.yaml'),
    JSON.stringify({ schema_version: '1.0', workflow: leaf }),
  );
  if (agent?.alternate)
    writeFileSync(
      join(cwd, 'other.relavium.yaml'),
      JSON.stringify({
        schema_version: '1.0',
        workflow: {
          ...leaf,
          id: 'other',
          agents: [
            {
              id: 'reader',
              provider: 'anthropic',
              model: 'claude-sonnet-4-5',
              system_prompt: 'Summarize the number.',
            },
          ],
        },
      }),
    );
  const calls = Array.from({ length: workers }, (_, index) => ({
    id: 'child-' + String(index),
    type: 'subworkflow',
    workflow_id: {
      file: agent?.alternate && index === 1 ? 'other.relavium.yaml' : 'leaf.relavium.yaml',
    },
    input_mapping: [{ input: 'count', from: { input: 'number' } }],
    output_mapping: [{ output: 'result', as: 'summary' }],
  }));
  const text = JSON.stringify({
    schema_version: '1.1',
    workflow: {
      id: 'root',
      ...(agent?.deadline ? { timeout_ms: agent.deadline } : {}),
      ...(agent && !agent.concurrent ? { budget } : {}),
      inputs: [{ name: 'number', type: 'number', required: true }],
      max_parallel: gated === 'parent' ? 2 : gated === 'serial' || agent?.serial ? 1 : workers,
      nodes: [
        ...(gated === 'parent' || gated === 'before' ? [{ ...first, id: 'parallel' }] : []),
        ...calls,
        { id: 'out', type: 'output' },
      ],
      edges: [
        ...(gated === 'before' ? [{ from: 'parallel', to: 'child-0' }] : []),
        ...(gated === 'parent' ? [{ from: 'parallel', to: 'out' }] : []),
        ...calls.map((c) => ({ from: c.id, to: 'out' })),
      ],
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
  const reports: ChildProgress[] = [];
  const options = {
    providers,
    db: client.db,
    terminalOutboxPath: join(dir, 'terminal.ndjson'),
    inputs: { number: 4 },
    current: () => true,
    reviewed,
    homeDir,
    report: (progress: ChildProgress) => {
      reports.push(progress);
    },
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
  return { requests, ready, client, questions, events, options, dir, source, reports };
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
it('gives input a poll turn between child admission and the first provider request', async () => {
  const { options, requests } = await fixture(false, 1, { mode: 'warn' });
  let observed = false;
  const atSend: boolean[] = [];
  const tree = await prepareCompositionRun({
    ...options,
    observe: (event) => {
      if (event.type === 'run:started')
        setImmediate(() => {
          observed = true;
        });
    },
  });
  requests.mockImplementation(() => {
    atSend.push(observed);
  });
  expect((await finish(await tree.begin())).at(-1)?.type).toBe('run:completed');
  expect(atSend).toEqual([true]);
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
it('starts a previously unstarted child after reopening the original parent question', async () => {
  const { ready, dir, client, questions, options } = await fixture('before');
  const handle = await ready.begin();
  const snapshot = join(dir, 'before.db');
  for await (const event of handle.events) {
    if (event.type === 'run:paused') {
      expect(questions).toHaveLength(0);
      expect(client.sqlite.prepare('SELECT count(*) n FROM composition_runs').get()).toEqual({
        n: 1,
      });
      writeFileSync(snapshot, client.sqlite.serialize());
      handle.cancel();
    }
  }
  const saved = createClient(snapshot);
  cleanup.unshift(() => saved.sqlite.close());
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(Date.now() + 70000);
    const resumed = await prepareCompositionRun({ ...options, db: saved.db }, ready.runId);
    const root = await resumed.begin();
    const ended = finish(root);
    const first = resumed.pending[0];
    if (!first) throw new Error('Missing parent gate');
    await resumed.engine.resume(root.runId, first.gateId, {
      decision: 'approved',
      decidedBy: 'operator',
    });
    await vi.waitFor(() => expect(questions).toHaveLength(1), { timeout: 3000 });
    questions[0]?.answer({ decision: 'approved', decidedBy: 'operator' });
    expect((await ended).at(-1)?.type).toBe('run:completed');
    expect(saved.sqlite.prepare('SELECT count(*) n FROM composition_runs').get()).toEqual({ n: 2 });
    expect(saved.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
  } finally {
    vi.useRealTimers();
  }
}, 15000);
it('refuses a source swap between review and start without opening history', async () => {
  const { ready, client, source } = await fixture(false);
  writeFileSync(source, 'changed');
  await expect(ready.begin()).rejects.toThrow();
  expect(client.sqlite.prepare('SELECT count(*) n FROM runs').get()).toEqual({ n: 0 });
});
it('enforces the parent cap before the child sends anything', async () => {
  const { requests, ready, events } = await fixture(false, 1, { mode: 'fail' });
  const result = await finish(await ready.begin());
  expect(result.at(-1)).toMatchObject({ type: 'run:failed', error: { code: 'budget_exceeded' } });
  expect(events.at(-1)).toMatchObject({ type: 'run:failed', error: { code: 'budget_exceeded' } });
  expect(requests).not.toHaveBeenCalled();
});
it('publishes a warning per owner and charges only the child for a real agent turn', async () => {
  const { requests, ready, events, options } = await fixture(false, 1, {
    mode: 'warn',
    both: true,
  });
  const card = treeReview(
    options.reviewed,
    { number: 'private value' },
    new Map(),
    1600,
  ).details.join(' ');
  expect(card).toContain('Across all calls');
  expect(card).toContain('implicit dependencies');
  expect(card).toContain('1600 tokens');
  expect(card).toContain('Root input · number · number · bound');
  expect(card).toContain('Prices per million tokens');
  expect(card).not.toContain('private value');
  expect(card).not.toContain('Read the supplied number.');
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
it('parks the linked call separately from human review until its exact route is back', async () => {
  const { options, events, client, requests } = await fixture(false, 1, { mode: 'warn' });
  let available = true;
  const ports = {
    ...options,
    current: () => available,
    observe: (event: RunEvent) => {
      events.push(event);
      if (event.type === 'run:admission_contract') available = false;
    },
  };
  const prepared = await prepareCompositionRun(ports);
  const root = await prepared.begin();
  const log: RunEvent[] = [];
  for await (const e of root.events) {
    log.push(e);
    if (e.type === 'run:paused') expect((await root.depart()).kind).toBe('detached');
  }
  const hold = events.find((e) => e.type === 'run:dispatch_blocked');
  expect(
    hold,
    JSON.stringify([...events, ...log].map((e) => [e.type, 'error' in e ? e.error : null])),
  ).toBeDefined();
  expect(log.at(-1), JSON.stringify(log.at(-1))).toMatchObject({
    type: 'run:paused',
    pendingGateCount: 0,
    pendingChildRunIds: [hold?.runId],
  });
  expect(requests).not.toHaveBeenCalled();
  expect(client.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
  await expect(prepareCompositionRun(ports, root.runId)).rejects.toThrow();
  const close = await reviewTreeClosure(
    client.db,
    options.reviewed.workspace,
    root.runId,
    options.terminalOutboxPath,
  );
  client.sqlite.exec(
    "CREATE TRIGGER fail_close BEFORE INSERT ON run_events WHEN NEW.event_type='run:cancelled' AND NEW.run_id='" +
      root.runId +
      "' BEGIN SELECT RAISE(ABORT,'refused closure'); END",
  );
  await expect(close.close(new AbortController().signal)).rejects.toThrow(/refused closure/u);
  expect(client.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='paused'").get()).toEqual({
    n: 2,
  });
  client.sqlite.exec('DROP TRIGGER fail_close');
  const stale = await reviewTreeClosure(
    client.db,
    options.reviewed.workspace,
    root.runId,
    options.terminalOutboxPath,
  );
  available = true;
  const resumed = await prepareCompositionRun(ports, root.runId);
  const result = await finish(await resumed.begin());
  expect(result.at(-1)).toMatchObject({ type: 'run:completed' });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(events.filter((e) => e.type === 'run:started')).toHaveLength(1);
  expect(events.filter((e) => e.type === 'run:dispatch_released')).toHaveLength(1);
  await expect(stale.close(new AbortController().signal)).rejects.toThrow();
}, 8000);
it('keeps completed root and child history reversible through the ordinary history owner', async () => {
  const { ready, client, options } = await fixture(false);
  await finish(await ready.begin());
  const store = createWorkflowHistoryStore(client.db, options.reviewed.workspace, {
    uuid: randomUUID,
    now: Date.now,
    heldRuns: () => new Set(),
  });
  for (const action of ['move', 'restore'] as const) {
    const review = await store.prepare(action, store.list(action).rows);
    expect(review.publish().count).toBe(2);
    expect(client.sqlite.prepare('SELECT count(*) n FROM composition_writes').get()).toEqual({
      n: 0,
    });
  }
  expect(store.list('move').rows).toHaveLength(2);
});

it.each(['finish', 'cancel'])(
  'can %s a live child while a separate parent gate is pending',
  async (action) => {
    const { ready, questions, events, client } = await fixture('parent');
    const root = await ready.begin();
    let parent: HumanGatePausedEvent | undefined;
    const result = (async () => {
      const log: RunEvent[] = [];
      for await (const e of root.events) {
        log.push(e);
        if (e.type === 'human_gate:paused') parent = e;
      }
      return log;
    })();
    try {
      await vi.waitFor(
        () => {
          expect(parent).toBeDefined();
          expect(questions).toHaveLength(1);
        },
        { timeout: 3000 },
      );
      if (!parent) throw new Error('Missing parent question.');
      if (action === 'cancel') root.cancel();
      else {
        questions[0]?.answer({ decision: 'approved', decidedBy: 'operator' });
        await vi.waitFor(() => expect(events.at(-1)?.type).toBe('run:completed'));
        await ready.engine.resume(root.runId, parent.gateId, {
          decision: 'approved',
          decidedBy: 'operator',
        });
      }
      const expected = action === 'cancel' ? 'run:cancelled' : 'run:completed';
      expect((await result).at(-1)?.type).toBe(expected);
      expect(events.at(-1)?.type).toBe(expected);
      expect(root.durability()).toBe('durable');
      expect((await root.depart()).kind).toBe('closed');
      expect(client.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
    } finally {
      root.cancel();
      await result;
    }
  },
);

it('keeps a parent allowance observation out of a second child ledger', async () => {
  const { ready, questions, events } = await fixture(false, 2, {
    mode: 'pause_for_approval',
    serial: true,
  });
  const root = await ready.begin();
  const joined = finish(root);
  try {
    for (const index of [0, 1]) {
      await vi.waitFor(() => expect(questions).toHaveLength(index + 1), { timeout: 3000 });
      const q = questions[index];
      const frozen = q?.request.allowanceQuote;
      if (!q || frozen?.kind !== 'quoted' || frozen.quote.amount.kind !== 'representable')
        throw new Error('Missing quote');
      if (index === 1) {
        const pause = events.find((e) => e.type === 'budget:paused' && e.runId === q.request.runId);
        if (pause?.type !== 'budget:paused') throw new Error('Missing pause');
        expect(pause.spentMicrocents).toBeGreaterThan(0);
        expect(readHistoryCheckpoint(ready.store, q.request.runId)?.cumulativeCostMicrocents).toBe(
          0,
        );
      }
      q.answer({
        decision: 'approved',
        decidedBy: 'operator',
        approvedAmountMicrocents: frozen.quote.amount.microcents,
      });
    }
    expect((await joined).at(-1)?.type).toBe('run:completed');
  } finally {
    root.cancel();
    await joined;
  }
});
it('blocks the whole tree before issuing more requests after an unresolved dispatch', async () => {
  const { client, ready, requests, options, dir } = await fixture(false, 2, {
    mode: 'warn',
    serial: true,
  });
  const saved = join(dir, 'pending.db');
  requests.mockImplementationOnce(() => writeFileSync(saved, client.sqlite.serialize()));
  await finish(await ready.begin());
  const reopened = createClient(saved);
  cleanup.unshift(() => reopened.sqlite.close());
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(Date.now() + 70000);
    requests.mockClear();
    const resumed = await prepareCompositionRun({ ...options, db: reopened.db }, ready.runId);
    await expect(resumed.begin()).rejects.toThrow();
    expect(requests).not.toHaveBeenCalled();
    expect(
      reopened.sqlite
        .prepare("SELECT count(*) n FROM run_events WHERE event_type='run:started'")
        .get(),
    ).toEqual({ n: 2 });
  } finally {
    vi.useRealTimers();
  }
});

it.each(['root', 'child'])(
  'preserves a held %s terminal across ordinary startup and commits it only under the original tree',
  async (target) => {
    const { options, client, ready, requests } = await fixture(false, 1, { mode: 'warn' });
    const sql = client.sqlite;
    sql.exec(
      "CREATE TRIGGER fail_terminal BEFORE INSERT ON run_events WHEN NEW.event_type='run:completed' AND EXISTS(SELECT 1 FROM composition_runs WHERE run_id=NEW.run_id AND depth=" +
        (target === 'root' ? '0' : '1') +
        ") BEGIN SELECT RAISE(ABORT,'temporary refusal'); END",
    );
    const first = await ready.begin();
    const records: RunEvent[] = [];
    for await (const event of first.events) {
      records.push(event);
      if (event.type === 'run:paused') await first.depart();
    }
    await first.depart();
    expect(requests).toHaveBeenCalledTimes(1);
    sql.exec('DROP TRIGGER fail_terminal');
    await reconcileInterruptedRuns(client.db, options.terminalOutboxPath);
    const outbox = createFileTerminalOutbox(options.terminalOutboxPath + '.composition');
    expect(await outbox.list()).toHaveLength(1);
    if (target === 'root') expect(first.durability()).toBe('uncertain');
    else expect(records.at(-1)).toMatchObject({ type: 'run:paused' });
    const second = await prepareCompositionRun(options, first.runId);
    const result = await finish(await second.begin());
    expect(result.at(-1)).toMatchObject({ type: 'run:completed' });
    expect(requests).toHaveBeenCalledTimes(1);
    expect(await outbox.list()).toHaveLength(0);
    expect(
      sql.prepare("SELECT count(*) n FROM run_events WHERE event_type='run:completed'").get(),
    ).toEqual({ n: 2 });
    expect(sql.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
  },
  10000,
);

it('reconciles a cancelled child after the root already stopped and clears an exact duplicate after a crash', async () => {
  const { ready, client, options, questions } = await fixture(true);
  const sql = client.sqlite;
  const handle = await ready.begin();
  const result = finish(handle);
  try {
    await vi.waitFor(() => expect(questions).toHaveLength(1), { timeout: 3000 });
    await expect(
      reviewTreeClosure(
        client.db,
        options.reviewed.workspace,
        handle.runId,
        options.terminalOutboxPath,
      ),
    ).rejects.toThrow();
    sql.exec(
      "CREATE TRIGGER fail_cancel BEFORE INSERT ON run_events WHEN NEW.event_type='run:cancelled' AND NEW.run_id!='" +
        handle.runId +
        "' BEGIN SELECT RAISE(ABORT,'temporary refusal'); END",
    );
    handle.cancel();
    expect((await result).at(-1)?.type).toBe('run:cancelled');
    sql.exec('DROP TRIGGER fail_cancel');
    const outbox = createFileTerminalOutbox(options.terminalOutboxPath + '.composition');
    const [held] = await outbox.list();
    if (held?.type !== 'run:cancelled') throw new Error('Missing held cancellation');
    const close = await reviewTreeClosure(
      client.db,
      options.reviewed.workspace,
      handle.runId,
      options.terminalOutboxPath,
    );
    expect((await close.close(new AbortController().signal)).type).toBe('run:cancelled');
    expect(sql.prepare("SELECT count(*) n FROM runs WHERE status='cancelled'").get()).toEqual({
      n: 2,
    });
    expect(sql.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
    expect(await outbox.list()).toEqual([]);
    await outbox.put(held);
    await reconcileInterruptedRuns(client.db, options.terminalOutboxPath);
    expect(await outbox.list()).toEqual([]);
    await outbox.put({ ...held, sequenceNumber: held.sequenceNumber + 1 });
    await reconcileInterruptedRuns(client.db, options.terminalOutboxPath);
    expect(await outbox.list()).toHaveLength(1);
  } finally {
    handle.cancel();
    await result;
  }
}, 8000);

it('restores and retires a child that committed before its lease could be released', async () => {
  const { options, client, dir } = await fixture(false);
  const saved = join(dir, 'snapshot.db');
  const ready = await prepareCompositionRun({
    ...options,
    observe: (event) => {
      if (event.type === 'run:completed') writeFileSync(saved, client.sqlite.serialize());
    },
  });
  await finish(await ready.begin());
  const copy = createClient(saved);
  cleanup.unshift(() => copy.sqlite.close());
  expect(copy.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 2 });
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(Date.now() + 70000);
    const next = await prepareCompositionRun({ ...options, db: copy.db }, ready.runId);
    expect((await finish(await next.begin())).at(-1)?.type).toBe('run:completed');
    const store = createWorkflowHistoryStore(copy.db, options.reviewed.workspace, {
      uuid: randomUUID,
      now: Date.now,
      heldRuns: () => new Set(),
    });
    for (const action of ['move', 'restore'] as const) {
      const review = await store.prepare(action, store.list(action).rows);
      expect(review.publish().count).toBe(2);
    }
    expect(copy.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
  } finally {
    vi.useRealTimers();
  }
});

it.each(['root', 'child'])(
  'closes an aged %s starter without backfilling the missing barrier',
  async (target) => {
    const { client, dir, options } = await fixture(false);
    const saved = join(dir, 'starter.db');
    const save = () => writeFileSync(saved, client.sqlite.serialize());
    const prepared = await prepareCompositionRun({
      ...options,
      observe: (e) => {
        if (e.type === 'run:started' && target === 'child') save();
      },
    });
    const handle = await prepared.begin();
    for await (const event of handle.events)
      if (event.type === 'run:started' && target === 'root') save();
    await handle.depart();
    const copy = createClient(saved);
    cleanup.unshift(() => copy.sqlite.close());
    const count = () =>
      copy.sqlite
        .prepare("SELECT count(*) n FROM run_events WHERE event_type='run:admission_contract'")
        .get();
    const barriers = target === 'child' ? 1 : 0;
    expect(count()).toEqual({ n: barriers });
    const review = () =>
      reviewTreeClosure(
        copy.db,
        options.reviewed.workspace,
        handle.runId,
        options.terminalOutboxPath,
      );
    await expect(review()).rejects.toThrow();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 70000);
      const closure = await review();
      expect((await closure.close(new AbortController().signal)).type).toBe('run:cancelled');
      expect(count()).toEqual({ n: barriers });
      expect(
        copy.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='cancelled'").get(),
      ).toEqual({ n: barriers + 1 });
    } finally {
      vi.useRealTimers();
    }
  },
);

it('parks both restored questions after the prompt owner retires, then rejoins them unchanged', async () => {
  const { client, dir, options, ready, questions } = await fixture('pair');
  const first = await ready.begin();
  const stopped = finish(first);
  const saved = join(dir, 'restored-pause.db');
  try {
    await vi.waitFor(() => expect(questions).toHaveLength(2), { timeout: 2500 });
    writeFileSync(saved, client.sqlite.serialize());
  } finally {
    first.cancel();
    await stopped;
  }
  const copy = createClient(saved);
  cleanup.unshift(() => copy.sqlite.close());
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(Date.now() + 70000);
    const ports = { ...options, db: copy.db };
    const next = await prepareCompositionRun(
      { ...ports, gate: async () => await Promise.resolve('park' as const) },
      ready.runId,
    );
    const root = await next.begin();
    const log: RunEvent[] = [];
    for await (const event of root.events) {
      log.push(event);
      if (event.type === 'run:paused') await root.depart();
    }
    expect(log.at(-1)).toMatchObject({
      type: 'run:paused',
      pendingChildRunIds: [questions[0]?.request.runId],
    });
    expect(copy.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
    const joined = await prepareCompositionRun(ports, ready.runId);
    const last = await joined.begin();
    const result = finish(last);
    try {
      await vi.waitFor(() => expect(questions).toHaveLength(4));
      expect(questions.slice(2).map((s) => s.request)).toEqual(
        questions.slice(0, 2).map((s) => s.request),
      );
      for (const q of questions.slice(2)) q.answer({ decision: 'approved', decidedBy: 'operator' });
      expect((await result).at(-1)?.type).toBe('run:completed');
    } finally {
      last.cancel();
      await result;
    }
  } finally {
    vi.useRealTimers();
  }
}, 8000);

it.each([1, 2])(
  'keeps a child approval open if the reviewed source changes with %i serial calls',
  async (workers) => {
    const { ready, options, events, client, questions, source } = await fixture('serial', workers);
    const original = readFileSync(source);
    const first = await ready.begin();
    const answers = async () => {
      await vi.waitFor(() => expect(questions).toHaveLength(1), { timeout: 2000 });
      writeFileSync(source, 'changed');
      questions[0]?.answer({ decision: 'approved', decidedBy: 'operator' });
    };
    const asked = answers();
    const log: RunEvent[] = [];
    try {
      for await (const event of first.events) {
        log.push(event);
        if (event.type === 'run:paused') await first.depart();
      }
      await asked;
    } finally {
      writeFileSync(source, original);
      first.cancel();
    }
    expect(events.some((e) => e.type === 'human_gate:resumed')).toBe(false);
    expect(
      log.filter((entry) => entry.type === 'node:started').map((entry) => entry.nodeId),
    ).toEqual(['child-0']);
    expect(log.at(-1)).toMatchObject({
      type: 'run:paused',
      pendingChildRunIds: [questions[0]?.request.runId],
    });
    expect(
      client.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='paused'").get(),
    ).toEqual({
      n: 2,
    });
    const reviewed = await readCompositionTree({
      source,
      text: original.toString(),
      cwd: join(options.homeDir, '..', 'project'),
      homeDir: options.homeDir,
      interactive: true,
      producer: 'run',
      route: (_from, _node, route) => compositionRoute(options.providers, route),
    });
    const next = await prepareCompositionRun({ ...options, reviewed }, ready.runId);
    const handle = await next.begin();
    const outcome = finish(handle);
    try {
      await vi.waitFor(() => expect(questions).toHaveLength(2));
      expect(questions[1]?.request).toEqual(questions[0]?.request);
      questions[1]?.answer({ decision: 'approved', decidedBy: 'operator' });
      if (workers === 2) {
        await vi.waitFor(() => expect(questions).toHaveLength(3), { timeout: 2000 });
        expect(questions[2]?.request.runId).not.toEqual(questions[0]?.request.runId);
        questions[2]?.answer({ decision: 'approved', decidedBy: 'operator' });
      }
      expect((await outcome).at(-1)?.type).toEqual('run:completed');
      expect(events.filter((e) => e.type === 'human_gate:resumed')).toHaveLength(workers);
    } finally {
      handle.cancel();
      await outcome;
    }
  },
  8000,
);

it.each(['approved', 'rejected'] as const)(
  'reopens a durable child budget pause without its display events and accepts one %s answer',
  async (decision) => {
    const { options, requests, dir, client, questions } = await fixture(false, 1, {
      mode: 'pause_for_approval',
    });
    const file = join(dir, 'pre-display.db');
    const tree = await prepareCompositionRun({
      ...options,
      observe: (event) => {
        if (event.type === 'budget:authorization' && event.authorization.state === 'paused')
          writeFileSync(file, client.sqlite.serialize());
      },
    });
    const first = await tree.begin();
    const out = finish(first);
    try {
      await vi.waitFor(() => expect(questions).toHaveLength(1), { timeout: 2000 });
    } finally {
      first.cancel();
      await out;
    }
    const copy = createClient(file);
    cleanup.unshift(() => copy.sqlite.close());
    expect(
      copy.sqlite
        .prepare("SELECT count(*) n FROM run_events WHERE event_type='human_gate:paused'")
        .get(),
    ).toEqual({ n: 0 });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 70000);
      const again = await prepareCompositionRun({ ...options, db: copy.db }, tree.runId);
      const handle = await again.begin();
      const outcome = finish(handle);
      try {
        await vi.waitFor(() => expect(questions).toHaveLength(2), { timeout: 1200 });
        const ask = questions[1];
        const basis = questions[0]?.request;
        if (!ask || !basis) throw Error('Missing request');
        expect(ask.request).toMatchObject({
          gateId: basis.gateId,
          nodeId: basis.nodeId,
          runId: basis.runId,
          gateType: basis.gateType,
          allowanceQuote: basis.allowanceQuote,
        });
        const quote = ask.request.allowanceQuote;
        if (quote?.kind !== 'quoted' || quote.quote.amount.kind !== 'representable')
          throw Error('Missing frozen quote');
        expect(requests).not.toHaveBeenCalled();
        ask.answer(
          decision === 'approved'
            ? {
                decision,
                decidedBy: 'operator',
                approvedAmountMicrocents: quote.quote.amount.microcents,
              }
            : { decision, decidedBy: 'operator' },
        );
        expect((await outcome).at(-1)?.type).toBe(
          decision === 'approved' ? 'run:completed' : 'run:failed',
        );
        expect(requests).toHaveBeenCalledTimes(decision === 'approved' ? 1 : 0);
      } finally {
        handle.cancel();
        await outcome;
      }
    } finally {
      vi.useRealTimers();
    }
  },
  8000,
);

it('reviews effective text limits and keeps repeated local node names independent', async () => {
  const { options, requests } = await fixture(false, 2, {
    mode: 'warn',
    serial: true,
    alternate: true,
  });
  const card = treeReview(options.reviewed, options.inputs, new Map()).details.join(' ');
  expect(card).toContain('100 output tokens max · 45000 ms node timeout · node attempts up to 3');
  expect(card).toContain('Fallback 1 · anthropic / claude-sonnet-4-5 · up to 4 attempts');
  const providers: ProviderResolver = {
    ...options.providers,
    resolveModelEntry: ({ entry }) =>
      options.providers.resolveProvider(entry.provider, entry.model),
  };
  const tree = await prepareCompositionRun({ ...options, providers });
  expect((await finish(await tree.begin())).at(-1)?.type).toBe('run:completed');
  expect(requests.mock.calls.map(([request]) => request.model)).toEqual([
    'claude-haiku-4-5',
    'claude-sonnet-4-5',
  ]);
});

it('checks the root deadline again after the child prepares its request', async () => {
  const { options, requests } = await fixture(false, 1, { mode: 'warn', deadline: 5000 });
  const providers: ProviderResolver = {
    ...options.providers,
    keyFor: (...args) => {
      vi.setSystemTime(Date.now() + 6000);
      return options.providers.keyFor(...args);
    },
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const tree = await prepareCompositionRun({ ...options, providers });
    expect((await finish(await tree.begin())).at(-1)).toMatchObject({
      type: 'run:failed',
      error: { code: 'run_timeout' },
    });
    expect(requests).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
}, 8000);

it.each(['admission', 'prepared'])(
  'rejoins a confirmed unsent %s hold even if interrupted immediately after release',
  async (when) => {
    const { options, requests, events, client, dir } = await fixture(false, 1, { mode: 'warn' });
    let available = true;
    const providers: ProviderResolver = {
      ...options.providers,
      keyFor: (...args) => {
        if (when === 'prepared') available = false;
        return options.providers.keyFor(...args);
      },
    };
    const tree = await prepareCompositionRun({
      ...options,
      providers,
      current: () => available,
      observe: (event) => {
        events.push(event);
        if (event.type === 'run:admission_contract' && when === 'admission') available = false;
      },
    });
    const first = await tree.begin();
    const log: RunEvent[] = [];
    for await (const event of first.events) {
      log.push(event);
      if (event.type === 'run:paused') await first.depart();
    }
    expect(requests).not.toHaveBeenCalled();
    expect(log.at(-1)?.type).toBe('run:paused');
    const hold = events.find((e) => e.type === 'run:dispatch_blocked');
    expect(hold?.nodes[0]?.startedSequenceNumber !== undefined).toBe(when === 'prepared');
    const file = join(dir, 'release.db');
    const next = await prepareCompositionRun(
      {
        ...options,
        observe: (event) => {
          if (event.type === 'run:dispatch_released')
            writeFileSync(file, client.sqlite.serialize());
        },
      },
      first.runId,
    );
    expect((await finish(await next.begin())).at(-1)?.type).toBe('run:completed');
    const copy = createClient(file);
    cleanup.unshift(() => copy.sqlite.close());
    const saved = copy.sqlite.prepare(
      "SELECT count(*) n from run_events where event_type='node:started' AND run_id=?",
    );
    expect(saved.get(hold?.runId)).toEqual({ n: when === 'prepared' ? 1 : 0 });
    const fresh = await fixture(false, 1, { mode: 'warn' });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 70000);
      const restored = await prepareCompositionRun(
        { ...options, db: copy.db, providers: fresh.options.providers },
        tree.runId,
      );
      const result = await finish(await restored.begin());
      expect(result.at(-1)?.type).toBe('run:completed');
      expect(fresh.requests).toHaveBeenCalledTimes(1);
      expect(saved.get(hold?.runId)).toEqual({ n: 2 });
    } finally {
      vi.useRealTimers();
    }
  },
  10000,
);

it('parks the unsent reader when authority changes while waiting for the parent slot', async () => {
  const { options, requests, events } = await fixture(false, 1, { mode: 'warn', concurrent: true });
  let live = true;
  const original = options.providers.resolveProvider('anthropic');
  if (!original) throw Error('Missing provider');
  const providers: ProviderResolver = {
    ...options.providers,
    resolveProvider: () => ({
      ...original,
      async *stream(...args) {
        await vi.waitFor(
          () => expect(events.filter((e) => e.type === 'node:started')).toHaveLength(2),
          { timeout: 2000 },
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        live = false;
        yield* original.stream(...args);
      },
    }),
  };
  const tree = await prepareCompositionRun({ ...options, providers, current: () => live });
  const first = await tree.begin();
  const log: RunEvent[] = [];
  for await (const event of first.events) {
    log.push(event);
    if (event.type === 'run:paused') await first.depart();
  }
  expect(requests).toHaveBeenCalledTimes(1);
  const hold = events.find((e) => e.type === 'run:dispatch_blocked');
  expect(hold?.reason).toBe('authority_changed');
  expect(hold?.nodes).toHaveLength(1);
  expect(hold?.nodes[0]?.startedSequenceNumber).toBeTypeOf('number');
  expect(log.at(-1)).toMatchObject({ type: 'run:paused', pendingChildRunIds: [hold?.runId] });
  const next = await prepareCompositionRun(options, first.runId);
  expect((await finish(await next.begin())).at(-1)?.type).toBe('run:completed');
  expect(requests).toHaveBeenCalledTimes(2);
  expect(events.filter((e) => e.type === 'cost:updated' && e.runId === hold?.runId)).toHaveLength(
    2,
  );
  expect(events.filter((e) => e.type === 'node:started' && e.nodeId !== 'result')).toHaveLength(2);
}, 8000);

it.each(['approved', 'rejected'] as const)(
  'keeps an ordinary root gate open for a stale %s answer',
  async (decision) => {
    const { options, events } = await fixture('parent');
    let live = true;
    const ready = await prepareCompositionRun({
      ...options,
      current: () => live,
      gate: () => Promise.resolve<GateDecision>({ decision: 'approved', decidedBy: 'operator' }),
    });
    const root = await ready.begin();
    const log: RunEvent[] = [];
    const result = (async () => {
      for await (const e of root.events) log.push(e);
    })();
    try {
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('run:completed'), { timeout: 2500 });
      await vi.waitFor(() => expect(log.at(-1)?.type).toBe('run:paused'));
      const parent = log.find((e) => e.type === 'human_gate:paused');
      if (!parent) throw Error('Missing root gate');
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(Date.now() - 60_000);
        await expect(
          ready.engine.resume(root.runId, parent.gateId, { decision, decidedBy: 'operator' }),
        ).rejects.toMatchObject({ code: 'invalid_decision' });
      } finally {
        vi.useRealTimers();
      }
      live = false;
      await expect(
        ready.engine.resume(root.runId, parent.gateId, { decision, decidedBy: 'operator' }),
      ).rejects.toMatchObject({ code: 'invalid_decision' });
      expect(log.filter((e) => e.type === 'human_gate:resumed')).toHaveLength(0);
      live = true;
      await ready.engine.resume(root.runId, parent.gateId, {
        decision: 'approved',
        decidedBy: 'operator',
      });
      await result;
      expect(log.at(-1)?.type).toBe('run:completed');
      expect(log.filter((e) => e.type === 'human_gate:paused')).toEqual([parent]);
      expect((await root.depart()).kind).toBe('closed');
    } finally {
      root.cancel();
      await result;
    }
  },
  8000,
);

it('checks the agent deadline before recording a tree allowance', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const { ready, questions, requests, events } = await fixture(false, 1, {
      mode: 'pause_for_approval',
      nodeTimeout: 5000,
    });
    const handle = await ready.begin();
    const result = finish(handle);
    try {
      await vi.waitFor(() => expect(questions).toHaveLength(1), { timeout: 2500 });
      const ask = questions[0];
      const quote = ask?.request.allowanceQuote;
      if (!ask || quote?.kind !== 'quoted' || quote.quote.amount.kind !== 'representable')
        throw Error('Missing budget quote');
      vi.setSystemTime(Date.now() + 6000);
      ask.answer({
        decision: 'approved',
        decidedBy: 'operator',
        approvedAmountMicrocents: quote.quote.amount.microcents,
      });
      expect((await result).at(-1)?.type).toBe('run:failed');
      expect(
        events.filter((e) => e.type === 'budget:authorization').map((e) => e.authorization.state),
      ).toEqual(['paused']);
      expect(events.filter((e) => e.type === 'human_gate:resumed')).toHaveLength(0);
      expect(events.filter((e) => e.type === 'node:started')).toHaveLength(1);
      expect(requests).not.toHaveBeenCalled();
    } finally {
      handle.cancel();
      await result;
    }
  } finally {
    vi.useRealTimers();
  }
}, 8000);

const none: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};

it.each([2, 3])(
  'shows all %i serial calls in Home at 80 × 24 before the launch chord',
  async (workers) => {
    const { options, requests } = await fixture(false, workers, { mode: 'warn', serial: true });
    const card = treeReview(options.reviewed, options.inputs, new Map());
    let now = 10000;
    const { flow, ui } = createNativePromptChannel({ now: () => now });
    ui.bindVisibility((s) => s === ui.getSnapshot());
    const allow = homeComposition(flow, ui).review(card, flow.begin());
    const rows: string[] = [];
    try {
      for (let page = 0; page < 12; page++) {
        const s = ui.getSnapshot();
        expect(nativePopupGeometry(s, 'overlay', { cols: 80, rows: 24 }, false).layout?.fits).toBe(
          true,
        );
        rows.push(...s.details);
        ui.shown(s);
        now += 2500;
        if (s.kind === 'chord') {
          expect(page).toBeGreaterThan(0);
          expect(rows.join('')).toBe(card.details.join('').replaceAll(' · ', ' - '));
          ui.input('y', { ...none, ctrl: true });
          expect(await allow).toBe(true);
          expect(requests).not.toHaveBeenCalled();
          return;
        }
        expect(s.kind).toBe('select');
        ui.input('', { ...none, return: true });
        await vi.waitFor(() => expect(ui.getSnapshot().details).not.toEqual(s.details), {
          interval: 5,
        });
      }
      throw Error('Unreachable launch chord');
    } finally {
      flow.cancel();
      await allow;
      await flow.end();
      ui.dispose();
    }
  },
  8000,
);

function projectTree(test: Awaited<ReturnType<typeof fixture>>, producer: 'home' | 'run') {
  const { source, options } = test;
  return readCompositionTree({
    source,
    text: readFileSync(source, 'utf8'),
    cwd: options.reviewed.workspace,
    homeDir: options.homeDir,
    interactive: true,
    producer,
    route: (_from, _node, route) => compositionRoute(options.providers, route),
  });
}

it.each(['home', 'run'] as const)(
  'pins mapped occurrences through independent edits from %s',
  async (producer) => {
    const test = await fixture(false, 2);
    const { options, client, requests, source } = test;
    const leaf = join(options.reviewed.workspace, 'leaf.relavium.yaml');
    const inputs = { number: 4, alternate: 9 };
    const def = options.reviewed.plan.definition;
    const root = (second: string) =>
      JSON.stringify({
        ...def,
        workflow: {
          ...def.workflow,
          inputs: [
            ...(def.workflow.inputs ?? []),
            { name: 'alternate', type: 'number', required: true },
          ],
          nodes: def.workflow.nodes.map((n) =>
            n.type === 'subworkflow'
              ? {
                  ...n,
                  input_mapping: [
                    { input: 'count', from: { input: n.id === 'child-1' ? second : 'number' } },
                  ],
                  output_mapping: [
                    { output: 'result', as: n.id === 'child-1' ? 'second' : 'first' },
                  ],
                }
              : n,
          ),
        },
      });
    writeFileSync(source, root('number'));
    const history = createRunHistoryReader(client.db);
    const admitted = new Set<string>();
    const prior: (() => void)[] = [];
    const count = () => client.sqlite.prepare('SELECT count(*) FROM runs').pluck().get();
    for (const version of ['initial', 'mapping', 'definition']) {
      const reviewed = await projectTree(test, producer);
      expect(admitted.has(reviewed.planDigest)).toBe(false);
      admitted.add(reviewed.planDigest);
      const second = version === 'initial' ? 'number' : 'alternate';
      const card = treeReview(reviewed, inputs, new Map());
      expect(card.details.filter((line) => line.includes(' → count'))).toEqual([
        '  Input number → count',
        '  Input ' + second + ' → count',
      ]);
      expect(card.details).toContain('Review digest · ' + reviewed.planDigest);
      const ports = { ...options, inputs, reviewed };
      const launch = await prepareCompositionRun(ports);
      const rootLog = await finish(await launch.begin());
      const { runId } = launch;
      const values = second === 'number' ? [4, 4] : [4, 9];
      const outputs = values.map((count) => ({
        count: version === 'definition' ? count + 1 : count,
      }));
      expect(rootLog.at(-1)).toMatchObject({
        type: 'run:completed',
        totalCostMicrocents: 0,
        outputs: { out: { 'child-0': { first: outputs[0] }, 'child-1': { second: outputs[1] } } },
      });
      const children = new Set<string>();
      const logs = [history.loadRunEvents(runId)];
      for (const [i, value] of values.entries()) {
        const nodeId = 'child-' + String(i);
        const child: unknown = client.sqlite
          .prepare(
            'SELECT run_id FROM composition_runs WHERE root_run_id=? AND parent_run_id=? AND parent_node_id=? AND parent_attempt=1 AND depth=1 AND plan_digest=?',
          )
          .pluck()
          .get(runId, runId, nodeId, reviewed.planDigest);
        if (typeof child !== 'string') throw Error('Missing linked child');
        children.add(child);
        const events = history.loadRunEvents(child);
        logs.push(events);
        expect(events[0]).toMatchObject({
          type: 'run:started',
          runId: child,
          parentRunId: runId,
          inputs: { count: value },
        });
        expect(events.at(-1)).toMatchObject({
          type: 'run:completed',
          parentRunId: runId,
          totalCostMicrocents: 0,
          outputs: { result: outputs[i] },
        });
        const completed = rootLog.filter((e) => e.type === 'node:completed' && e.nodeId === nodeId);
        expect(completed).toMatchObject([
          { output: { [i === 0 ? 'first' : 'second']: outputs[i] } },
        ]);
      }
      expect(children.size).toBe(2);
      expect(count()).toBe(3 * admitted.size);
      prior.push(() => {
        expect(loadCompositionSnapshot(client.db, runId)).toEqual({
          planDigest: reviewed.planDigest,
          snapshotJson: reviewed.snapshotJson,
        });
        expect([runId, ...children].map((id) => history.loadRunEvents(id))).toEqual(logs);
      });
      if (version === 'definition') break;
      const stale = await prepareCompositionRun(ports);
      if (version === 'initial') writeFileSync(source, root('alternate'));
      else {
        const original = reviewed.plan.calls[0]?.child.definition;
        if (!original) throw Error('Missing leaf');
        writeFileSync(
          leaf,
          JSON.stringify({
            ...original,
            workflow: {
              ...original.workflow,
              nodes: [
                { id: 'start', type: 'transform', transform: '({count: inputs.count + 1})' },
                { id: 'result', type: 'output' },
              ],
            },
          }),
        );
      }
      await expect(stale.begin()).rejects.toMatchObject({ code: 'invalid_invocation' });
      expect(count()).toBe(3 * admitted.size);
    }
    for (const check of prior) check();
    expect(requests).not.toHaveBeenCalled();
  },
);

it.each(['home', 'run'] as const)(
  'counts repeated occurrences against the expanded graph bound from %s',
  async (producer) => {
    const test = await fixture(false, 2);
    const { options, source } = test;
    const root = options.reviewed.plan.definition;
    const leaf = options.reviewed.plan.calls[0]?.child.definition;
    if (!leaf) throw Error('Missing leaf');
    const path = join(options.reviewed.workspace, 'leaf.relavium.yaml');
    const extra =
      Math.floor((ADMISSION_CEILINGS.nodes - root.workflow.nodes.length) / 2) -
      leaf.workflow.nodes.length;
    const expand = (n: number) =>
      writeFileSync(
        path,
        JSON.stringify({
          ...leaf,
          workflow: {
            ...leaf.workflow,
            nodes: [
              ...leaf.workflow.nodes,
              ...Array.from({ length: n }, (_, i) => ({ id: 'extra-' + String(i), type: 'input' })),
            ],
          },
        }),
      );
    expand(extra);
    const fits = await projectTree(test, producer);
    expect(fits.plan.calls).toHaveLength(2);
    expand(extra + 1);
    await expect(projectTree(test, producer)).rejects.toMatchObject({ code: 'invalid_invocation' });
    expect(readFileSync(source, 'utf8')).toBe(options.reviewed.plan.source.text);
  },
);

it('charges each occurrence once and leaves the calling root uncharged', async () => {
  const { ready, client, requests, events, reports } = await fixture(false, 2, { mode: 'warn' });
  const root = await finish(await ready.begin());
  expect(requests).toHaveBeenCalledTimes(2);
  expect(root.at(-1)).toMatchObject({ type: 'run:completed', totalCostMicrocents: 0 });
  const children = events.filter((e) => e.type === 'run:completed');
  expect(new Set(children.map((e) => e.runId)).size).toBe(2);
  expect(children).toHaveLength(2);
  for (const child of children) {
    const reportsForChild = reports.filter((progress) => progress.runId === child.runId);
    expect(reportsForChild.some((row) => row.coverage?.pendingInvocations === 1)).toBe(true);
    expect(reportsForChild.at(-1)).toMatchObject({
      status: 'completed',
      paid: child.totalCostMicrocents,
      coverage: child.usageCoverage,
      unpricedCalls: 0,
    });
  }
  // Each scripted Haiku completion consumes ten input and five
  // output tokens at $1 and $5 per million respectively.
  for (const child of children)
    expect(child).toMatchObject({
      parentRunId: ready.runId,
      totalCostMicrocents: 3500,
      totalTokensUsed: { input: 10, output: 5 },
      cumulativeUnpricedCalls: 0,
      usageCoverage: { pendingInvocations: 0, unknownCalls: 0, unverified: false },
    });
  const stored = client.sqlite.prepare('SELECT total_cost_microcents FROM runs WHERE id=?').pluck();
  for (const child of children) expect(stored.get(child.runId)).toBe(child.totalCostMicrocents);
  expect(stored.get(ready.runId)).toBe(0);
  const totals = () =>
    client.sqlite
      .prepare(
        'SELECT c.depth, count(*) AS owners, sum(r.total_cost_microcents) AS cost FROM composition_runs c JOIN runs r ON r.id=c.run_id WHERE c.root_run_id=? GROUP BY c.depth ORDER BY c.depth',
      )
      .all(ready.runId);
  expect(totals()).toEqual([
    { depth: 0, owners: 1, cost: 0 },
    { depth: 1, owners: 2, cost: 7000 },
  ]);
});

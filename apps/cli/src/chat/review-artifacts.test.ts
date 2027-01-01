import {
  createNativePromptChannel,
  type NativeChordPort,
} from '../render/tui/native-prompt-channel.js';
import { continueReviewedRead, nextReadDigest } from './review-continuation.js';
import { randomUUID } from 'node:crypto';
import {
  buildChatSession,
  buildResumedChatSession,
  type BuiltChatSession,
} from './session-host.js';
import { createSessionPersister } from './persister.js';
import { resolveConfig } from '../config/resolve.js';
import { noInstructions } from '../instructions/options.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { scriptedResolver, textTurn } from './test-support.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  createClient,
  runMigrations,
  createSessionStore,
  createSessionUsageStore,
  type DbClient,
  type SessionChildOwner,
} from '@relavium/db';
import type { ChildArtifact } from '@relavium/core';
import { admitReviewArtifacts, openReviewArtifacts } from './review-artifacts.js';

let history: DbClient;
let path: string;
let root: string;
let time: number;
let consent: boolean;
const shared = 'c'.repeat(64);
const recipient = 'b'.repeat(64);
const policy = {
  sessionId: 'root',
  scope: 'f'.repeat(64),
  recipient,
  deadline: 1000,
  now: () => time,
  current: () => true,
  consent: () => consent,
  permits: () => true,
};
function make(position: number): ChildArtifact {
  const omitted = position >= 97 && position <= 99;
  const source = position === 42 || position === 97 ? shared : 'd'.repeat(64);
  const first = {
    id: 'first',
    version: 'v1',
    member: 'input',
    source,
    unit: 'ms',
    value: position,
  };
  return {
    format: 1,
    purpose: 'local-inspection',
    position,
    revision: 1,
    generation: 1,
    assignment: 1,
    attempt: position,
    author: 'a'.repeat(64),
    recipient,
    outcome: position === 100 ? 'disputed' : omitted ? 'partial' : 'supported',
    observations: omitted
      ? [first]
      : [
          first,
          {
            ...first,
            id: 'second',
            member: 'other',
            source: 'e'.repeat(64),
            value: position === 100 ? 1 : position,
          },
        ],
    depends: [],
  };
}
function bind(i: number) {
  return createSessionUsageStore(history.db).registerChild({
    sessionId: policy.sessionId,
    childRunId: 'child-' + String(i),
    workerId: 'work-' + String(i),
  });
}
beforeEach(() => {
  time = 10;
  consent = true;
  root = mkdtempSync(join(tmpdir(), 'relavium-child-recovery-'));
  path = join(root, 'history.db');
  history = createClient(path);
  runMigrations(history.db, { dbPath: path });
  createSessionUsageStore(history.db).createFreshSession({
    id: 'root',
    agentSlug: 'chat',
    agentSnapshot: {
      id: 'chat',
      provider: 'anthropic',
      model: 'claude-haiku-4-5',
      system_prompt: 'Answer.',
      tools: [],
    },
    context: { workingDir: root, fsScopeTier: 'project' },
    createdAt: '2026-12-30T00:00:00.000Z',
  });
});
afterEach(() => {
  history.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

it('reopens a local result index before and after 97 changes, withholding precisely two results on source withdrawal', () => {
  const writer = admitReviewArtifacts(history.db, { ...policy, positions: 100 });
  const owners = new Map<number, SessionChildOwner>();
  for (let position = 1; position <= 100; position++) {
    const owner = bind(position);
    owners.set(position, owner);
    expect(writer.begin(position, 0, owner)).toBe(1);
    const record = make(position);
    expect(writer.write(record, owner)).toBe('captured');
    expect(writer.write(record, owner)).toBe('duplicate');
  }
  function reopen(block = false) {
    const read = createClient(path);
    try {
      runMigrations(read.db, { dbPath: path });
      const viewer = openReviewArtifacts(read.db, writer.key, {
        ...policy,
        permits: (record) => !block || record.observations.every((o) => o.source !== shared),
      });
      expect(Object.keys(viewer).sort()).toEqual(['cleanup', 'inspect', 'withdraw']);
      const items = viewer.inspect()?.items;
      if (!items) throw new Error('No eligible review');
      const selected = (outcome: ChildArtifact['outcome']) =>
        items
          .filter((entry) => entry.state === 'captured' && entry.record.outcome === outcome)
          .map((e) => e.position);
      return {
        supported: selected('supported').length,
        partial: selected('partial'),
        disputed: selected('disputed'),
        withheld: items.filter((e) => e.state === 'withheld').map((e) => e.position),
      };
    } finally {
      read.sqlite.close();
    }
  }
  expect(reopen()).toEqual({ supported: 96, partial: [97, 98, 99], disputed: [100], withheld: [] });
  const owner = owners.get(97);
  if (!owner) throw new Error('Missing owner');
  const record = make(97);
  const first = record.observations[0];
  if (!first) throw new Error('Missing evidence');
  const revision = writer.begin(97, 1, owner);
  writer.write(
    {
      ...record,
      revision,
      outcome: 'supported',
      observations: [first, { ...first, id: 'second', member: 'other' }],
    },
    owner,
  );
  writer.close();
  expect(reopen()).toEqual({ supported: 97, partial: [98, 99], disputed: [100], withheld: [] });
  expect(reopen(true)).toEqual({
    supported: 95,
    partial: [98, 99],
    disputed: [100],
    withheld: [42, 97],
  });
  expect(writer.available()).toBe(false);
});
it('requires current storage consent, fences a lost acknowledgement and never offers a historical send', () => {
  consent = false;
  expect(() => admitReviewArtifacts(history.db, { ...policy, positions: 2 })).toThrow();
  consent = true;
  const owner = bind(1);
  const writer = admitReviewArtifacts(history.db, { ...policy, positions: 2 });
  const reader = openReviewArtifacts(history.db, writer.key, policy);
  writer.begin(1, 0, owner);
  history.sqlite.exec(
    "CREATE TRIGGER refuse BEFORE UPDATE ON session_artifacts BEGIN SELECT RAISE(ABORT,'offline'); END",
  );
  expect(() => writer.write(make(1), owner)).toThrow('Private review unavailable');
  history.sqlite.exec('DROP TRIGGER refuse');
  expect(writer.available()).toBe(false);
  expect(() => writer.begin(2, 0, bind(2))).toThrow();
  expect(reader.inspect()?.items.map((row) => row.state)).toEqual(['pending', 'unstarted']);
  expect(
    openReviewArtifacts(history.db, writer.key, { ...policy, scope: '0'.repeat(64) }).inspect(),
  ).toBeUndefined();
  time = 1000;
  expect(reader.inspect()).toBeUndefined();
});
it('rechecks a concurrent removal before exposing a snapshot and denies every derivative even on a cached handle', () => {
  const writer = admitReviewArtifacts(history.db, { ...policy, positions: 2 });
  for (const i of [1, 2]) {
    const owner = bind(i);
    writer.begin(i, 0, owner);
    writer.write({ ...make(i), depends: i === 1 ? [] : [{ position: 1, revision: 1 }] }, owner);
  }
  const ordinary = openReviewArtifacts(history.db, writer.key, policy);
  expect(ordinary.inspect()?.items.map((e) => e.state)).toEqual(['captured', 'captured']);
  const racing = openReviewArtifacts(history.db, writer.key, {
    ...policy,
    permits: (record) => {
      if (record.position === 2) ordinary.withdraw(1, 1);
      return true;
    },
  });
  expect(racing.inspect()).toBeUndefined();
  expect(ordinary.inspect()?.items).toEqual([
    { position: 1, state: 'withdrawn', revision: 1 },
    { position: 2, state: 'withheld' },
  ]);
});
it.each(['wrong-recipient', 'unsupported', 'expired', 'withdraw', 'owner'] as const)(
  'refuses %s before committing a payload',
  (problem) => {
    const writer = admitReviewArtifacts(history.db, { ...policy, positions: 1 });
    const owner = bind(1);
    writer.begin(1, 0, owner);
    const value = make(1);
    if (problem === 'wrong-recipient') value.recipient = '0'.repeat(64);
    if (problem === 'unsupported') Object.assign(value, { grant: true });
    if (problem === 'expired') time = 1000;
    if (problem === 'withdraw') consent = false;
    expect(() => writer.write(value, problem === 'owner' ? { ...owner } : owner)).toThrow();
    expect(history.sqlite.prepare('SELECT payload FROM session_artifacts').get()).toEqual({
      payload: null,
    });
  },
);
it.each(['removal', 'consent', 'session'])(
  'fences new work after observing a loss of %s',
  (problem) => {
    const writer = admitReviewArtifacts(history.db, { ...policy, positions: 1 });
    expect(writer.available()).toBe(true);
    if (problem === 'consent') consent = false;
    if (problem === 'removal') openReviewArtifacts(history.db, writer.key, policy).cleanup();
    if (problem === 'session') history.sqlite.exec('UPDATE agent_sessions SET deleted_at=42');
    expect(writer.available()).toBe(false);
    consent = true;
    history.sqlite.exec('UPDATE agent_sessions SET deleted_at=NULL');
    expect(writer.available()).toBe(false);
    expect(() => writer.begin(1, 0, bind(1))).toThrow();
  },
);

const task = 'Read the second supplied observation';
const nextRead = {
  agent: 'reader',
  objective: '1'.repeat(64),
  definition: '2'.repeat(64),
  author: 'a'.repeat(64),
  destination: 'Reviewed local model',
  task,
  tools: false,
  attempts: 1,
  quotedMicrocents: 8,
  remainingRootMicrocents: 8,
  tokenBound: 10,
} as const;
function charge(db: DbClient, owner: SessionChildOwner, id: string, amount: number) {
  const receipt = createSessionUsageStore(db.db).beginInvocation({
    sessionId: 'root',
    model: 'local',
    producerId: id,
    dispatchId: 'd',
    round: 1,
    chainAttempt: 1,
    child: { owner, assignment: 1 },
  });
  createSessionStore(db.db).recordSessionCost({
    id,
    sessionId: 'root',
    model: 'local',
    inputTokens: 3,
    outputTokens: 2,
    costMicrocents: amount,
    priced: true,
    ts: 1,
    usageReceipt: receipt,
  });
}
function interruptedRead(costLimit = 15, tokenLimit = 15) {
  const writer = admitReviewArtifacts(history.db, { ...policy, positions: 1 });
  const first = bind(1);
  writer.begin(1, 0, first);
  charge(history, first, 'one', 7);
  writer.write(
    {
      ...make(1),
      outcome: 'partial',
      observations: make(1).observations.slice(0, 1),
      boundary: {
        profile: 'two-read',
        objective: nextRead.objective,
        definition: nextRead.definition,
        pendingInput: nextReadDigest(task),
        costLimit,
        tokenLimit,
        deadline: 900,
      },
    },
    first,
  );
  writer.close();
  history.sqlite.close();
  history = createClient(path);
  runMigrations(history.db, { dbPath: path });
  return writer.key;
}
function review(chord: NativeChordPort['chord']) {
  return { ...createNativePromptChannel().flow, chord };
}
it('reopens a verified boundary and admits only one linked assignment under concurrent independent approvals', async () => {
  const key = interruptedRead();
  const other = createClient(path);
  try {
    const submitted: string[] = [];
    const reviews: string[] = [];
    let count = 0;
    const attempt = (active: DbClient) =>
      continueReviewedRead(active.db, key, {
        access: policy,
        signal: new AbortController().signal,
        resolve: () => nextRead,
        flow: review(async (question) => {
          reviews.push(question.details?.join(' ') ?? '');
          await Promise.resolve();
          return 'allow';
        }),
        abandon: () => Promise.resolve(), // Durable identity only.
        allocate: () => {
          const n = String(++count);
          return createSessionUsageStore(active.db).registerChild({
            sessionId: 'root',
            workerId: 'work-next-' + n,
            childRunId: 'next-' + n,
          });
        },
        send: (job, owner, deadline) => {
          expect(deadline).toBe(900);
          expect(job).toEqual(nextRead);
          expect(
            active.sqlite
              .prepare('SELECT next_child_run_id FROM session_child_continuations')
              .get(),
          ).toEqual({ next_child_run_id: owner.childRunId });
          submitted.push(job.task);
          return Promise.resolve();
        },
      });
    const replies = await Promise.all([attempt(history), attempt(other)]);
    expect(reviews).toHaveLength(2);
    expect(reviews[0]).toContain(task);
    expect(replies.filter((x) => x.includes('submitted'))).toHaveLength(1);
    expect(submitted).toEqual([task]);
    expect(await attempt(other)).toContain('No new request');
    expect(reviews).toHaveLength(2);
    expect(submitted).toEqual([task]);
    openReviewArtifacts(history.db, key, policy).cleanup();
    expect(history.sqlite.prepare('SELECT * FROM session_child_continuations').all()).toHaveLength(
      1,
    );
    expect(
      createSessionStore(history.db).loadSessionCostBreakdown('root').totalCostMicrocents,
    ).toBe(7);
  } finally {
    other.sqlite.close();
  }
});
it.each([
  'decline',
  'change',
  'budget',
  'tokens',
  'deadline',
  'withdraw',
  'pending',
  'unknown',
  'wrong-task',
  'late-cost',
  'after-allocation',
] as const)('honors the old caps and never replays a linked assignment (%s)', async (problem) => {
  const key = interruptedRead();
  let ready = true;
  let sends = 0;
  let abandoned = 0;
  let allocated = 0;
  const approve = () =>
    continueReviewedRead(history.db, key, {
      access: policy,
      signal: new AbortController().signal,
      resolve: () => ({
        ...nextRead,
        quotedMicrocents: problem === 'budget' ? 9 : 8,
        tokenBound: problem === 'tokens' ? 11 : 10,
        task: problem === 'wrong-task' ? 'Another task' : task,
        destination: ready ? nextRead.destination : 'changed',
      }),
      flow: review(() => {
        if (problem === 'change') ready = false;
        if (problem === 'deadline') time = 900;
        if (problem === 'withdraw') openReviewArtifacts(history.db, key, policy).withdraw(1, 1);
        if (problem === 'late-cost') charge(history, bind(3), 'late', 1);
        if (problem === 'pending')
          createSessionUsageStore(history.db).beginInvocation({
            sessionId: 'root',
            producerId: 'pending',
            dispatchId: 'd',
            round: 1,
            chainAttempt: 1,
            model: 'local',
          });
        return Promise.resolve(problem === 'decline' ? 'deny' : 'allow');
      }),
      allocate: () => {
        allocated++;
        if (problem === 'after-allocation') ready = false;
        return bind(2);
      },
      abandon: () => {
        abandoned++;
        return Promise.resolve();
      },
      send: (_input, owner) => {
        sends++;
        charge(history, owner, 'two', 8);
        return Promise.reject(new Error('interrupted after dispatch'));
      },
    });
  const reply = await approve();
  if (problem === 'unknown') {
    expect(reply).toContain('outcome unknown');
    expect(await approve()).toContain('No new request');
    expect(
      createSessionStore(history.db).loadSessionCostBreakdown('root').totalCostMicrocents,
    ).toBe(15);
    expect(sends).toBe(1);
  } else {
    expect(sends).toBe(0);
    expect(allocated).toBe(problem === 'after-allocation' ? 1 : 0);
    expect(abandoned).toBe(allocated);
    expect(reply).toMatch(/cancelled|No new request/);
  }
});

it('adopts the root after reopening and sends just the second input on a fresh delegated session', async () => {
  const key = interruptedRead(1_000_007, 20_005);
  const store = createSessionStore(history.db);
  const record = store.loadSession('root');
  if (!record) throw new Error('Missing chat');
  const chat = resolveConfig({}).chat;
  const now = Date.now;
  const requests: string[] = [];
  const children = scriptedResolver([textTurn('second result')], 'anthropic', (request) =>
    requests.push(JSON.stringify(request.messages)),
  );
  const parent = await buildResumedChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat,
    record,
    messages: store.loadMessages('root'),
    now,
    providers: scriptedResolver([]),
    onListenerError: () => {},
    consentGate: () => Promise.resolve(new Map()),
    operatorHomeDir: root,
  });
  const persister = createSessionPersister({
    sessionId: 'root',
    mode: 'adopt',
    agent: parent.agent,
    context: parent.context,
    handle: parent.handle,
    governor: parent.governor,
    usageStore: createSessionUsageStore(history.db),
    store,
    now,
    uuid: randomUUID,
    attachUsageWriter: parent.attachUsageWriter,
    attachDurabilityProbe: parent.attachDurabilityProbe,
    attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
    initialSequenceNumber: parent.nextSequenceNumber,
  });
  const factory = createDelegationSessionFactory({
    buildSession: buildChatSession,
    cwd: root,
    homeDir: root,
    projectConfigDir: undefined,
    chat,
    now,
    uuid: randomUUID,
    providers: children,
    parentUsage: parent.delegatedUsage,
  });
  let built: BuiltChatSession | undefined;
  try {
    persister.start();
    const reply = await continueReviewedRead(history.db, key, {
      access: policy,
      signal: new AbortController().signal,
      resolve: () => ({
        ...nextRead,
        remainingRootMicrocents: 1_000_000,
        quotedMicrocents: 1_000_000,
        tokenBound: 20_000,
      }),
      flow: review(() => Promise.resolve('allow')),
      allocate: async () => {
        const next = await factory(
          {
            id: 'reader',
            model: 'claude-haiku-4-5',
            provider: 'anthropic',
            system_prompt: 'Inspect.',
            tools: [],
            max_tokens: 128,
          },
          { maxCostMicrocents: 1_000_000, onListenerError: () => {} },
        );
        built = next;
        const owner = next.bindWorkerUsage('work-next', () => 1);
        if (!owner) throw new Error('Missing owner');
        return owner;
      },
      abandon: async () => {
        const worker = built;
        if (!worker) return;
        worker.session.cancel();
        await worker.whenHostSafeToClose();
        await worker.closeOutputStore?.();
        await worker.closeMcp?.();
        built = undefined;
      },
      send: async (input, owner) => {
        if (!built || built.sessionId !== owner.childRunId) throw new Error('Changed worker');
        built.session.start();
        await built.session.sendMessage(input.task);
      },
    });
    expect(reply).toContain('submitted');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain(task);
    expect(requests[0]).not.toContain('local-inspection');
    const saved = store.loadSessionCostBreakdown('root', { includeWorkers: true });
    expect(saved.workers?.rows.map((row) => row.calls)).toEqual([1, 1]);
    expect(saved.totalCostMicrocents).toBe(
      saved.workers?.rows.reduce((sum, row) => sum + row.costMicrocents, 0),
    );
    expect(saved.coverage).toMatchObject({ unknownCalls: 0, pendingInvocations: 0 });
  } finally {
    for (const host of [built, parent]) {
      if (!host) continue;
      host.session.cancel();
      await host.whenHostSafeToClose();
      await host.closeOutputStore?.();
      await host.closeMcp?.();
    }
    persister.close();
  }
});

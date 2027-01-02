import type { ReviewCapture } from '@relavium/core';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
} from '@relavium/db';
import { makeLlmError, priceModel, type LlmProvider, type LlmRequest } from '@relavium/llm';
import { compareCodeUnits, type ReleaseObservation } from '@relavium/shared';
import { afterEach, expect } from 'vitest';
import { z } from 'zod';
import { createSessionPersister } from './persister.js';
import { buildChatSession } from './session-host.js';
import { offlineResolution, scriptedProvider, textTurn, stop } from './test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { noInstructions } from '../instructions/options.js';
import { DelegationTree } from '../delegation/host.js';
import { releaseInput } from './release-input.js';
import { reviewRelease, type ReleaseContext, type ReleaseRun } from './release-run.js';

export const cleanups: (() => void | Promise<unknown>)[] = [];
let epoch = 0;
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  epoch += 310000;
});
export function originals(
  sections: number,
  different = (s: number, n: number) => n === 1 + (s % 8),
) {
  const members: ReleaseObservation[] = [];
  const plan = {
    operation: 'release',
    inventory: 'v1',
    recipient: 'operator',
    sections: Array.from({ length: sections }, (_, s) => {
      const id = 's' + s;
      function row(n: number) {
        const name = id + '-c' + n;
        return {
          id: name,
          originals: Array.from({ length: 5 }, (_, k) => {
            const item = {
              member: name + '-m' + k,
              version: 'v1',
              unit: 'ms',
              value: n > 0 && different(s, n) && k === 1 ? 12 : 21,
            };
            members.push(item);
            return item;
          }),
        };
      }
      return { id, source: row(0), comparisons: Array.from({ length: 8 }, (_, i) => row(i + 1)) };
    }),
  };
  const items = members.map((item) => ({
    id: item.member,
    path: item.member + '.json',
    version: item.version,
    text: JSON.stringify(item),
  }));
  return { plan, pages: [{ offset: 0, total: items.length, final: true, items }] };
}

function controls() {
  return {
    enabled: true,
    cap: 5000000000,
    connection: true,
    time: 0,
    workerTokens: 0,
    onSend: () => {},
    transport: false,
    missingUsage: false,
    toolOnly: false,
    waitForRequest: undefined as ((n: number) => Promise<boolean>) | undefined,
    failRecheck: false,
    reader: true,
    reverseReads: false,
    firstReported: '',
    ordered: false,
    wrongVerdict: false,
    refusedPath: false,
    duplicateBatch: false,
    shiftGap: false,
    denyOnFifth: 0,
    denyInside: 0,
    denyGrant: '',
    checkGrant: '',
    throwOnDenial: false,
  };
}

type ReleaseRig = ReturnType<typeof originals> & {
  preview: NonNullable<ReturnType<typeof reviewRelease>>;
  context: ReleaseContext;
  policy: ReturnType<typeof controls>;
  input: NonNullable<ReturnType<typeof releaseInput>>;
  owner: import('./review-source.js').ReviewSourceOwner;
  requests: LlmRequest[];
  receipts: string[];
  sessions: Set<string>;
  tree: DelegationTree;
  store: ReturnType<typeof createSessionStore>;
  root: Awaited<ReturnType<typeof buildChatSession>>;
  client: ReturnType<typeof createClient>;
};

// A matching price alone cannot exclude an unresolved or unpriced
// call. The comparison adds one 30/20 compaction to its 10/5 streams.
export function checkTrialUsage(
  ledger: ReturnType<ReleaseRig['store']['loadSessionCostBreakdown']>,
  model: string,
  calls: number,
  cost: number,
  compaction = false,
  conservativeMicrocents = 0,
) {
  const coverage = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };
  expect(ledger.coverage).toEqual(coverage);
  expect(ledger.models).toEqual([{ model, coverage }]);
  expect(ledger.totalCostMicrocents).toBe(cost);
  expect(ledger.rows).toMatchObject([
    {
      model,
      isLegacy: false,
      callCount: calls,
      unpricedCalls: 0,
      inputTokens: calls * 10 + (compaction ? 20 : 0),
      outputTokens: calls * 5 + (compaction ? 15 : 0),
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicrocents: cost,
      conservativeMicrocents,
    },
  ]);
}

// Predict targets and multiplicities from the frozen workload, without
// consulting the captured plan, the assignment order or the saved totals.
export function trialInventory(sections: number, repair: boolean) {
  const ids = Array.from({ length: sections }, (_, s) => 's' + s + '-c' + (1 + (s % 8)));
  const expected = Array.from(
    { length: sections * 45 },
    (_, n) => 's' + Math.floor(n / 45) + '-c' + (Math.floor(n / 5) % 9) + '-m' + (n % 5),
  );
  for (const id of ids) for (let i = 0; i < 5; i++) expected.push(id + '-m' + i);
  if (repair) for (let i = 0; i < 4; i++) expected.push('s0-c1-m' + i);
  const primary = sections * 9;
  const differences = ids.map((_, s) => s * 9 + 2 + (s % 8));
  const subject = (position: number) =>
    's' + Math.floor((position - 1) / 9) + '-c' + ((position - 1) % 9);
  const revision = (p: number) => (repair && p === 2 ? 2 : 1);
  const readings = (target: number) =>
    Array.from({ length: 5 }, (_, i) => ({
      member: subject(target) + '-m' + i,
      version: 'v1',
      value: i === 1 && differences.includes(target) ? 12 : 21,
      unit: 'ms',
    }));

  type History = ReturnType<ReleaseRun['inspect']>['history'];
  let prefix: History | undefined;
  let completed: History | undefined;
  const identity = (role: 'source' | 'comparison' | 'recheck', target: number) => {
    const live = completed?.find(
      (row) => row.current && row.role === role && row.subject === subject(target),
    );
    if (!live) throw new Error('Missing live attempt');
    return { attempt: live.attempt, assignment: live.generation };
  };
  return {
    // Match a multiset. A different order of service is valid, a
    // replacement for another comparison with the same totals is not.
    dispositions(status: ReturnType<ReleaseRun['inspect']>, beforeRepair = false) {
      const planned = new Map<string, object>();
      function add(position: number, recheck: boolean, gap: boolean) {
        const name = subject(position);
        const role = recheck ? 'recheck' : (position - 1) % 9 ? 'comparison' : 'source';
        const state = gap ? 'missing' : differences.includes(position) ? 'different' : 'equal';
        const generation = repair && !gap && position === 2 ? 2 : 1;
        planned.set([role, name, generation].join('/'), {
          subject: name,
          section: 's' + Math.floor((position - 1) / 9),
          occurrence: recheck ? 2 : 1,
          firstMissingRead: gap ? 5 : undefined,
          current: !gap || beforeRepair,
          state,
          settlement: { requests: 2, missing: gap ? ['s0-c1-m4'] : [] },
        });
      }
      for (let p = 1; p <= primary; p++) {
        if (p === 2 && repair) add(p, false, true);
        if (p !== 2 || !beforeRepair) add(p, false, false);
      }
      for (const target of differences) if (!beforeRepair || target !== 2) add(target, true, false);
      expect(status.history).toHaveLength(planned.size);
      const missing: number[] = [];
      for (const [i, row] of status.history.entries()) {
        const key = [row.role, row.subject, row.generation].join('/');
        expect(row.attempt).toBe(i + 1);
        const match = planned.get(key);
        if (!match) throw new Error('Unexpected release attempt ' + key);
        expect(row).toMatchObject(match);
        planned.delete(key);
        if (row.state === 'missing' && row.current) missing.push(row.attempt);
      }
      expect(planned.size).toBe(0);
      expect(status.missing).toEqual(missing);
      expect(status.waiting).toEqual(beforeRepair ? ['s0'] : []);
      expect(status.checked).toEqual(beforeRepair ? ids.slice(1) : ids);
      if (beforeRepair) {
        prefix = structuredClone(status.history);
        return;
      }
      if (repair) {
        if (!prefix) throw new Error('Missing pre-repair history');
        expect(status.history.slice(0, prefix.length)).toEqual(
          prefix.map((row) => (row.state === 'missing' ? { ...row, current: false } : row)),
        );
        expect(status.history.slice(prefix.length).map((row) => row.role)).toEqual([
          'comparison',
          'recheck',
        ]);
      }
      completed = structuredClone(status.history);
    },
    live(
      status: {
        required: number;
        differences: readonly string[];
        checked: readonly string[];
        selected: readonly string[];
      },
      receipts: readonly string[],
    ) {
      expect(status.required).toBe(sections * 10);
      expect(status.differences).toEqual(ids);
      expect(status.selected).toEqual(ids);
      expect(status.checked).toEqual(ids);
      expect(receipts.toSorted(compareCodeUnits)).toEqual(expected.toSorted(compareCodeUnits));
    },
    recovered(evidence: (n: number) => ReviewCapture | undefined, scope: 'all' | 'selected') {
      // Each public detail read revalidates the whole operation. Keep
      // the mounted latency sample on its original lookup count.
      for (let position = 1; position <= primary; position++) {
        if (scope === 'selected' && position !== 2) continue;
        const source = position - ((position - 1) % 9);
        const self = position === source;
        expect(evidence(position)).toMatchObject({
          ...identity(self ? 'source' : 'comparison', position),
          position,
          revision: revision(position),
          target: position,
          depends: self ? [] : [{ position: source, revision: 1 }],
          verdict: differences.includes(position) ? 'different' : 'equal',
          observations: readings(position),
        });
      }
      const targets = ids.map((_, s) => {
        const position = primary + s + 1;
        const row = evidence(position);
        if (!row) throw new Error('Missing recovered difference');
        expect(row).toMatchObject({
          ...identity('recheck', row.target),
          position,
          revision: 1,
          depends: [{ position: row.target, revision: revision(row.target) }],
          verdict: 'different',
          observations: readings(row.target),
        });
        return row.target;
      });
      expect(targets).toEqual(differences);
    },
  };
}

export async function rig(
  sections: number,
  fail: boolean | string | Set<string> = false,
  different?: (s: number, n: number) => boolean,
  late = false,
  sectionNames?: readonly string[],
  parentProviders?: import('../engine/providers.js').ProviderResolver,
): Promise<ReleaseRig> {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'release-readers-')));
  cleanups.push(() => rmSync(cwd, { recursive: true, force: true }));
  const client = createClient(join(cwd, 'release.db'));
  cleanups.push(() => {
    client.sqlite.close();
  });
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  const provider = 'anthropic';
  const model = 'claude-haiku-4-5';
  const { policy, allowed, requests, receipts, providers } = readerFixture(provider, late);
  const common = {
    cwd,
    homeDir: cwd,
    now: () => Date.now() + epoch + policy.time,
    uuid: randomUUID,
    projectConfigDir: undefined,
    chat: {
      ...resolveConfig({}).chat,
      defaultProvider: provider,
      defaultModel: model,
      maxCostMicrocents: policy.cap,
      onExceed: 'fail' as const,
    },
    providers,
  };
  const root = await buildChatSession({
    ...common,
    ...(parentProviders ? { providers: parentProviders } : {}),
    agentRef: undefined,
    operatorHomeDir: cwd,
    requestContext: 'none',
    instructions: noInstructions,
    resolvePrice: new Map([[model, priceModel(model)]]),
  });
  if (!root.delegatedUsage) throw new Error('Missing root usage');
  const persister = createSessionPersister({
    usageStore: createSessionUsageStore(client.db),
    governor: root.governor,
    mode: 'fresh',
    attachUsageWriter: root.attachUsageWriter,
    store,
    handle: root.handle,
    attachEffectTurnAllocator: root.attachEffectTurnAllocator,
    attachDurabilityProbe: root.attachDurabilityProbe,
    sessionId: root.sessionId,
    agent: root.agent,
    context: root.context,
    now: Date.now,
    uuid: randomUUID,
  });
  cleanups.push(async () => {
    root.session.cancel();
    await root.whenHostSafeToClose();
    await root.closeOutputStore?.();
    await root.closeMcp?.();
    persister.close();
  });
  persister.start();
  root.session.start();
  const tree = new DelegationTree(4);
  const sessions = new Set<string>();
  const context: ReleaseContext = {
    host: {
      ...common,
      parentUsage: root.delegatedUsage,
      buildSession: async (options) => {
        const fs = options.toolHost?.fs;
        if (!fs) throw new Error('No reading authority');
        const child = await buildChatSession({
          ...options,
          toolHost: {
            fs: {
              ...fs,
              readFile: (path, options, signal) => {
                if (
                  policy.failRecheck &&
                  path === 's0-c1-m4.json' &&
                  receipts.includes('s0-c1-m4')
                ) {
                  policy.failRecheck = false;
                  return Promise.reject(new Error('Temporary recheck failure'));
                }
                if (
                  fail instanceof Set
                    ? fail.delete(path)
                    : fail && path === (fail === true ? 's0-c1-m4.json' : fail)
                ) {
                  if (!(fail instanceof Set)) fail = false;
                  return Promise.reject(new Error('Temporary read failure'));
                }
                if (path === 's0-c0-m4.json') policy.checkGrant = policy.denyGrant;
                if (policy.denyInside && path === 's0-c0-m4.json')
                  policy.denyOnFifth = policy.denyInside;
                return fs.readFile(path, options, signal);
              },
            },
          },
        });
        sessions.add(child.sessionId);
        return child;
      },
    },
    delegation: {
      releasePolicy: () =>
        allowed('policy')
          ? {
              provider,
              model,
              tree,
              sessionId: root.sessionId,
              rootCap: policy.cap,
              workers: 4,
              workerCost: 0,
              workerTokens: policy.workerTokens,
              effort: undefined,
              capture: () => () => allowed('binding'),
            }
          : undefined,
    },
    enabled: () => policy.enabled && allowed('enabled') && allowed('exception'),
    publish: () => {},
  };
  const { plan, pages } = originals(sections, different);
  for (const [n, section] of plan.sections.entries()) section.id = sectionNames?.[n] ?? section.id;
  const owner = {
    project: cwd,
    selector: 'release',
    excluded: [],
    current: () => policy.enabled,
    canRead: (path: string, _version: string, actor: object) => {
      if (!('assignment' in actor)) return true;
      if (path === 's0-c0-m4.json' && policy.denyOnFifth > 0 && --policy.denyOnFifth === 0) {
        if (policy.throwOnDenial) throw new Error('Missing reader');
        return false;
      }
      return policy.reader;
    },
  };
  const input = releaseInput(plan, owner, {}, pages);
  if (!input) throw new Error('No inventory');
  const preview = reviewRelease(context, input);
  if (!preview) throw new Error('No review');
  return {
    preview,
    context,
    policy,
    input,
    owner,
    plan,
    pages,
    requests,
    receipts,
    sessions,
    tree,
    store,
    root,
    client,
  };
}

export function readerFixture(
  provider: string,
  late = false,
  greet = false,
): {
  policy: ReturnType<typeof controls>;
  allowed: (name: string) => boolean;
  requests: LlmRequest[];
  receipts: string[];
  providers: import('../engine/providers.js').ProviderResolver;
  greeted: () => boolean;
} {
  let greeted = false;
  const policy = controls();
  const allowed = (name: string) => {
    if (policy.checkGrant !== name) return true;
    policy.checkGrant = '';
    if (name === 'exception') throw new Error('Release owner unavailable');
    return false;
  };
  const requests: LlmRequest[] = [];
  const receipts: string[] = [];
  const adapter: LlmProvider = {
    ...scriptedProvider([]),
    stream: async function* (request) {
      await Promise.resolve();
      if (greet && !requests.length && !greeted) {
        greeted = true;
        yield* textTurn('hello');
        return;
      }
      requests.push(request);
      policy.onSend();
      if (
        policy.missingUsage ||
        (policy.waitForRequest && (await policy.waitForRequest(requests.length)))
      ) {
        yield {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'missing', reason: 'missing_fields' },
        };
        return;
      }
      if (policy.transport && requests.length === 1) {
        yield {
          type: 'error',
          error: {
            ...makeLlmError({ provider, kind: 'transport', status: 500, message: 'Unavailable' }),
            usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
          },
        };
        return;
      }
      const results = request.messages.flatMap((message) =>
        message.role === 'tool'
          ? message.content.filter((part) => part.type === 'tool_result')
          : [],
      );
      if (!results.length) {
        if (!policy.toolOnly)
          yield { type: 'text_delta', text: 'I will read the five supplied values.' };
        const part = request.messages.find((message) => message.role === 'user')?.content[0];
        if (part?.type !== 'text') throw new Error('No reader task');
        for (const id of policy.duplicateBatch ? ['read-set', 'again'] : ['read-set']) {
          yield { type: 'tool_call_start', id, name: 'read_file' };
          yield {
            type: 'tool_call_delta',
            id,
            argsJsonDelta: JSON.stringify({
              path: policy.refusedPath ? 'other.json' : '@originals.json',
            }),
          };
          yield { type: 'tool_call_end', id };
        }
        yield stop('tool_use');
        return;
      }
      const observations = results.flatMap((part) => {
        if (part.isError) return [];
        const payload = z.object({ content: z.string() }).parse(part.result);
        const slots = z
          .array(
            z
              .object({
                member: z.string(),
                version: z.string(),
                value: z.number(),
                unit: z.string(),
              })
              .nullable(),
          )
          .length(5)
          .parse(JSON.parse(payload.content));
        return slots.flatMap((item) => {
          if (!item) return [];
          receipts.push(item.member);
          return [item];
        });
      });
      const readVerdict = () => {
        if (observations.length !== 5) return 'incomplete';
        if (observations[0]?.value === observations[1]?.value) return 'equal';
        return 'different';
      };
      const verdict = readVerdict();
      if (policy.reverseReads) observations.reverse();
      if (late && observations[0]?.member === 's0-c0-m0')
        await new Promise((resolve) => setTimeout(resolve, 100));
      if (policy.ordered) {
        const first = observations[0];
        yield* textTurn(
          JSON.stringify({
            unit: first?.unit,
            version: first?.version,
            values: Array.from(
              { length: 5 },
              (_, i) =>
                observations.find((item) =>
                  item.member.endsWith(
                    '-m' + (policy.shiftGap && verdict === 'incomplete' ? (i + 1) % 5 : i),
                  ),
                )?.value ?? null,
            ),
            verdict: policy.wrongVerdict ? 'different' : verdict,
          }),
        );
        return;
      }
      policy.firstReported ||= observations[0]?.member ?? '';
      yield* textTurn(JSON.stringify({ observations, verdict }));
    },
  };
  const providers = {
    ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
    ...offlineResolution((id) => (id === provider ? adapter : undefined)),
    captureConnection: () => () => policy.connection && allowed('connection'),
    keyFor: () => 'test-key',
  };

  return { policy, allowed, requests, receipts, providers, greeted: () => greeted };
}

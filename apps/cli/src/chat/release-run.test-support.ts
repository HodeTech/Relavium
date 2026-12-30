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
import type { ReleaseObservation } from '@relavium/shared';
import { afterEach } from 'vitest';
import { z } from 'zod';
import { createSessionPersister } from './persister.js';
import { buildChatSession } from './session-host.js';
import { offlineResolution, scriptedProvider, textTurn, stop } from './test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { noInstructions } from '../instructions/options.js';
import { DelegationTree } from '../delegation/host.js';
import { releaseInput } from './release-input.js';
import { reviewRelease, type ReleaseContext } from './release-run.js';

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
    failRecheck: false,
    reader: true,
    reverseReads: false,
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

export async function rig(
  sections: number,
  fail = false,
  different?: (s: number, n: number) => boolean,
  late = false,
  sectionNames?: readonly string[],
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
    agentRef: undefined,
    operatorHomeDir: cwd,
    requestContext: 'none',
    instructions: noInstructions,
    resolvePrice: new Map([[model, priceModel(model)]]),
  });
  if (!root.delegatedUsage) throw Error('Missing root usage');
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
        if (!fs) throw Error('No reading authority');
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
                  return Promise.reject(Error('Temporary recheck failure'));
                }
                if (fail && path === 's0-c1-m4.json') {
                  fail = false;
                  return Promise.reject(Error('Temporary read failure'));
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
        if (policy.throwOnDenial) throw Error('Missing reader');
        return false;
      }
      return policy.reader;
    },
  };
  const input = releaseInput(plan, owner, {}, pages);
  if (!input) throw Error('No inventory');
  const preview = reviewRelease(context, input);
  if (!preview) throw Error('No review');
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
    if (name === 'exception') throw Error('Release owner unavailable');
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
        yield { type: 'text_delta', text: 'I will read the five supplied values.' };
        const part = request.messages.find((message) => message.role === 'user')?.content[0];
        if (part?.type !== 'text') throw Error('No reader task');
        const paths = z
          .object({ paths: z.array(z.string()).length(5) })
          .parse(JSON.parse(part.text)).paths;
        if (policy.reverseReads) paths.reverse();
        for (const [n, path] of paths.entries()) {
          const id = 'read-' + n;
          yield { type: 'tool_call_start', id, name: 'read_file' };
          yield { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path }) };
          yield { type: 'tool_call_end', id };
        }
        yield stop('tool_use');
        return;
      }
      const observations = results.flatMap((part) => {
        if (part.isError) return [];
        const payload = z.object({ content: z.string() }).parse(part.result);
        const item = z
          .object({ member: z.string(), version: z.string(), value: z.number(), unit: z.string() })
          .parse(JSON.parse(payload.content));
        receipts.push(item.member);
        return [item];
      });
      if (policy.reverseReads) observations.reverse();
      const verdict =
        observations.length !== 5
          ? 'incomplete'
          : observations[0]?.value === observations[1]?.value
            ? 'equal'
            : 'different';
      if (late && observations[0]?.member === 's0-c0-m0')
        await new Promise((resolve) => setTimeout(resolve, 100));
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

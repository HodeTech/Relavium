import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createInMemoryHost, parseWorkflow } from '@relavium/core';
import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { modelPlanEntries } from '@relavium/shared';
import { ProviderDefinitionV1Schema } from '@relavium/shared/provider-definition';
import { expect, it, vi } from 'vitest';

import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { bindSessionDestinations, unavailableSessionEntry } from '../chat/session-model-plan.js';
import { resolveConfig } from '../config/resolve.js';
import { openSessionStore } from '../history/session-open.js';
import { noInstructions } from '../instructions/options.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { buildEngine } from './build-engine.js';
import { retainModelPlans } from './model-plan.js';
import {
  createProviderResolver,
  retainConnection,
  retainUnavailableProviders,
  unavailableWorkflowProviderConnections,
} from './providers.js';
import { preparePermissionState } from './tool-host/fs-native-metadata.js';

const pair = { provider: 'openai', model: 'fixture-v2' } as const;
const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: ordered-consumer
  agents:
    - id: worker
      provider: openai
      model: fixture-v1
      system_prompt: inspect
      fallback_chain: [{provider: openai, model: fixture-v2, max_attempts: 3}]
  nodes:
    - { id: start, type: input }
    - { id: work, type: agent, agent_ref: worker, model: fixture-v2, prompt_template: go }
    - { id: out, type: output }
  edges:
    - { from: start, to: work }
    - { from: work, to: out }
`);

function transport() {
  const requests: { url: string; body: unknown }[] = [];
  let row = {
    id: 'fixture',
    name: 'openai',
    displayName: 'fixture',
    baseUrl: 'https://one.example.test/v1',
    defaultHeaders: {},
    isActive: true,
    nativeBindingRevision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const resolver = createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'synthetic' }, undefined, {
    providerStore: { list: () => [row], get: () => row },
    validatedFetch: (input, init) => {
      if (typeof init?.body !== 'string') throw new Error('No fixture body');
      const url = input instanceof Request ? input.url : String(input);
      requests.push({ url, body: JSON.parse(init.body) });
      const frames = [
        { choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] },
        {
          choices: [],
          usage: {
            prompt_tokens: 8,
            prompt_tokens_details: { cached_tokens: 0 },
            completion_tokens: 1,
            completion_tokens_details: { reasoning_tokens: 0 },
            total_tokens: 9,
          },
        },
      ];
      return Promise.resolve(
        new Response(
          frames
            .map(
              (frame) =>
                'data: ' +
                JSON.stringify({ id: 'fixture-stream', model: pair.model, ...frame }) +
                '\n\n',
            )
            .join('') + 'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      );
    },
  });
  if (!resolver.resolveModelEntry) throw new Error('Missing production resolver');
  const ordered = vi.fn(resolver.resolveModelEntry);
  const keyFor = vi.fn(resolver.keyFor);
  return {
    providers: { ...resolver, resolveModelEntry: ordered, keyFor },
    requests,
    ordered,
    keyFor,
    rotate: () => {
      row = { ...row, nativeBindingRevision: 2 };
    },
  };
}

it.each([false, true])(
  'resolves the effective workflow before key lookup and again at dispatch (rotate=%s)',
  async (rotate) => {
    const fixture = transport();
    const providers = retainModelPlans(fixture.providers);
    expect(unavailableWorkflowProviderConnections(workflow, providers).size).toBe(0);
    expect(fixture.keyFor).not.toHaveBeenCalled();
    if (rotate) fixture.rotate();
    const engine = await buildEngine({ host: createInMemoryHost(), providers });
    const handle = engine.start({ workflow });
    const events: string[] = [];
    for await (const event of handle.events) events.push(event.type);
    expect(events).toContain(rotate ? 'run:failed' : 'run:completed');
    const plan = [
      { ...pair, index: 0, maxAttempts: 2 },
      { ...pair, index: 1, maxAttempts: 3 },
    ];
    expect(fixture.ordered.mock.calls.map(([request]) => request.entry)).toEqual(
      rotate ? [...plan, plan[0]] : [...plan, ...plan],
    );
    expect(fixture.ordered.mock.calls.every(([request]) => request.owner === 'work')).toBe(true);
    expect(fixture.requests).toMatchObject(
      rotate
        ? []
        : [{ url: 'https://one.example.test/v1/chat/completions', body: { model: pair.model } }],
    );
    if (rotate) expect(fixture.keyFor).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  'holds the chat preflight binding until the first turn (rotate=%s)',
  async (rotate) => {
    const fixture = transport();
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      agent: { id: 'owner', ...pair, system_prompt: 'inspect' },
      agentRef: undefined,
      chat: resolveConfig({}).chat,
      cwd: '/tmp',
      projectConfigDir: undefined,
      now: Date.now,
      uuid: () => 'fixture-session',
      providers: fixture.providers,
      toolHost: {},
    });
    const client = createClient(':memory:');
    runMigrations(client.db);
    const store = createSessionStore(client.db);
    let id = 0;
    const persister = createSessionPersister({
      mode: 'fresh',
      store,
      usageStore: createSessionUsageStore(client.db),
      attachUsageWriter: built.attachUsageWriter,
      governor: built.governor,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      handle: built.handle,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now: Date.now,
      uuid: () => 'message-' + String(++id),
    });
    try {
      if (rotate) fixture.rotate();
      persister.start();
      built.session.start();
      persister.beginUserTurn('go');
      await built.session.sendMessage('go');
      expect(persister.durabilityFailure).toBeUndefined();
      expect(store.loadSession(built.sessionId)).toMatchObject({
        totalInputTokens: rotate ? 0 : 8,
        totalOutputTokens: rotate ? 0 : 1,
      });
      expect(fixture.ordered.mock.calls.length).toBeGreaterThan(1);
      expect(
        fixture.ordered.mock.calls.every(([request]) => request.owner === built.sessionId),
      ).toBe(true);
      expect(fixture.requests).toMatchObject(
        rotate
          ? []
          : [{ url: 'https://one.example.test/v1/chat/completions', body: { model: pair.model } }],
      );
      if (rotate) expect(fixture.keyFor).not.toHaveBeenCalled();
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
      client.sqlite.close();
    }
  },
);

it('rejects a selected built-in route or a detached occurrence without changing the legacy protocol', () => {
  const { providers } = transport();
  const entries = modelPlanEntries(pair, 2);
  const intent = { owner: 'chat', entry: entries[0], entries };
  const selected = { ...pair, route: 'responses', routeKey: 'b'.repeat(64) };
  expect(providers.resolveModelEntry({ ...intent, selected })).toBeUndefined();
  expect(providers.resolveProvider(pair.provider, pair.model, selected)).toBeUndefined();
  expect(providers.resolveModelEntry({ ...intent, entry: { ...entries[0] } })).toBeUndefined();
  expect(providers.resolveModelEntry(intent)).toBe(
    providers.resolveProvider(pair.provider, pair.model),
  );
});

it.skipIf(process.platform === 'win32')(
  'keeps distinct approved routes for one repeated pair through session wrappers',
  async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-model-plan-'));
    const opened = openSessionStore(home);
    try {
      const requested = { provider: 'local-fixture', model: 'Local/Exact' };
      const definition = ProviderDefinitionV1Schema.parse({
        schema_version: 1,
        id: requested.provider,
        name: 'Local',
        protocol: 'openai-chat',
        base_url: 'http://127.0.0.1:11434/v1',
        auth: { mode: 'none' },
        routes: [
          {
            id: 'backup',
            protocol: 'openai-chat',
            base_url: 'http://127.0.0.1:11435/v1',
            auth: { mode: 'none' },
          },
        ],
        models: ['default', 'backup'].map((route) => ({
          id: requested.model,
          route,
          kind: 'chat',
          local_execution: true,
          capabilities: { streaming: true },
          limits: { context_tokens: 4096, max_output_tokens: 256 },
        })),
      });
      const drafts = createProviderDraftStore(opened.db);
      const staged = drafts.stage(definition);
      if (staged.kind !== 'created') throw new Error('Missing fixture draft');
      const approve = async (route: string) => {
        const review = prepareProviderRouteReview(definition, route);
        if (!review) throw new Error('Missing fixture review');
        const { routeKey } = review;
        expect(
          await drafts.approveRoute({
            provider: definition.id,
            route,
            routeKey,
            definitionSha256: staged.draft.definitionSha256,
            draftRevision: staged.draft.revision,
            expectedApprovalRevision: null,
            authority: { kind: 'interactive', credentialSource: 'none' },
          }),
        ).toMatchObject({ kind: 'approved' });
        return { ...requested, route, routeKey };
      };
      const primary = await approve('default');
      const backup = await approve('backup');
      const resolver = createProviderResolver({}, undefined, {
        reviewedRoutes: { home, cwd: home },
      });
      const agent = {
        ...requested,
        id: 'fixture',
        system_prompt: 'test',
        fallback_chain: [{ ...requested, max_attempts: 3 }],
      };
      const owner = 'session';
      const bind = (routeKey: string) =>
        bindSessionDestinations(
          retainUnavailableProviders(
            retainConnection(resolver, requested.provider, () => true),
            [pair],
          ),
          agent,
          [{ kind: 'reviewed', deployment: { ...backup, routeKey } }],
          primary,
          owner,
        );
      const bound = bind(backup.routeKey);
      expect(resolver.resolveProvider(requested.provider, requested.model)).toBeUndefined();
      expect(unavailableSessionEntry(agent, bound, owner)).toBeUndefined();
      const entries = modelPlanEntries(agent, 2);
      const routes = entries.map((entry) => bound.resolveModelEntry?.({ owner, entry, entries }));
      const selected = resolver.resolveProvider(requested.provider, requested.model, primary);
      expect(selected).toBeDefined();
      expect(routes[0]).toBe(selected);
      expect(routes[1]).toBe(resolver.resolveProvider(requested.provider, requested.model, backup));
      expect(routes[0]?.attemptBinding).not.toEqual(routes[1]?.attemptBinding);
      const single = modelPlanEntries(requested, 1);
      expect(
        bound.resolveModelEntry?.({
          owner,
          entry: single[0],
          entries: single,
          operation: 'auxiliary',
        }),
      ).toBe(selected);
      expect(unavailableSessionEntry(agent, bind(primary.routeKey), owner)).toMatchObject({
        fallbackIndex: 0,
      });
      // Another terminal can reapprove a more capable definition at the
      // very same endpoint. The existing session still owns its old plan.
      const revised = await drafts.replace(
        {
          ...definition,
          models: definition.models?.map((item) => ({
            ...item,
            capabilities: { streaming: true, tools: true },
            limits: { context_tokens: 8192, max_output_tokens: 256 },
          })),
        },
        staged.draft,
        { verifyRegistry: () => true },
      );
      if (revised.kind !== 'updated')
        throw new Error('Expected the reviewed definition to advance');
      const prior = drafts.inspectForConnection(definition.id, 'default', 'fixture')?.approval;
      expect(
        await drafts.approveRoute({
          provider: definition.id,
          route: 'default',
          routeKey: primary.routeKey,
          definitionSha256: revised.draft.definitionSha256,
          draftRevision: revised.draft.revision,
          expectedApprovalRevision: prior?.revision ?? null,
          authority: { kind: 'interactive', credentialSource: 'none' },
        }),
      ).toMatchObject({ kind: 'approved' });
      const fresh = resolver.resolveProvider(requested.provider, requested.model, primary);
      expect(fresh).toBeDefined();
      expect(fresh).not.toBe(selected);
      expect(bound.resolveModelEntry?.({ owner, entry: entries[0], entries })).toBeUndefined();
      expect(
        bound.resolveModelEntry?.({
          owner,
          entry: single[0],
          entries: single,
          operation: 'auxiliary',
        }),
      ).toBeUndefined();
      expect(fresh?.attemptBinding).not.toEqual(selected?.attemptBinding);
    } finally {
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

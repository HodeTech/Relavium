import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createSignedCatalogStore, nodeEgressDeps } from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { modelPlanEntries, resolveReviewerSettings } from '@relavium/shared';

import { consultReviewer, reviewerPersistence } from './reviewer.test-support.js';
import { buildChatSession } from './session-host.js';
import { bindSessionDestinations } from './session-model-plan.js';
import { globalConfigDir } from '../config/paths.js';
import { openSessionStore } from '../history/session-open.js';
import {
  catalogUptimeMs,
  installOfflineCatalog,
} from '../engine/signed-catalog/catalog-install.js';
import * as catalogProfile from '../engine/signed-catalog/catalog-profile.js';
import { stagingPublisher } from '../engine/signed-catalog/fixtures/staging-publisher.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { withPackagedChat } from '../home/packaged-chat.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { createReviewerControl, reviewerFactsOf } from './reviewer-control.js';

const verdict = '{"verdict":"approve","code":"serves_request"}';
function reply(provider: string, model: string) {
  if (provider === 'meta' || provider === 'xai')
    return {
      id: 'resp_fixture',
      model,
      status: 'completed',
      output: [
        { type: 'reasoning', id: 'rs_1' },
        { type: 'message', content: [{ type: 'output_text', text: verdict }] },
      ],
      usage: {
        input_tokens: 32,
        input_tokens_details: { cached_tokens: 4 },
        output_tokens: 16,
        output_tokens_details: { reasoning_tokens: 3 },
        total_tokens: 48,
      },
    };
  return {
    id: 'chat_fixture',
    model,
    choices: [
      { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: verdict } },
    ],
    usage: {
      prompt_tokens: 32,
      prompt_tokens_details: { cached_tokens: 4 },
      completion_tokens: 16,
      completion_tokens_details: { reasoning_tokens: 3 },
      total_tokens: 48,
    },
  };
}
it.each([
  ['meta', 'muse-ember-1.1'],
  ['subq', 'subq-savant-1.4'],
  ['xai', 'grok-4.7'],
  ['evren', 'deepseek-v4.1-flash'],
] as const)(
  'reviews on the selected %s account in isolation and refuses a key change',
  async (provider, model) => {
    await withPackagedChat(provider, async ({ home, opened, rotateKey, replaceKeyExternally }) => {
      const cwd = join(home, 'workspace');
      mkdirSync(cwd);
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd },
      });
      const deployment = providers.inspectModelDeployment?.(provider, model);
      if (!deployment) throw new Error('Missing reviewed deployment');
      const common = {
        cwd,
        projectConfigDir: undefined,
        chat: {
          ...resolveConfig({}).chat,
          defaultModel: model,
          defaultProvider: provider,
          reasoningEffort:
            provider === 'meta'
              ? ('max' as const)
              : provider === 'xai'
                ? ('high' as const)
                : undefined,
          defaultDeployment: deployment,
          defaultModelSource: 'global' as const,
          reviewer: resolveReviewerSettings({ mode: 'on' }),
        },
        providers,
        now: Date.now,
        uuid: randomUUID,
      };
      const parent = await buildChatSession({
        ...common,
        modelDeployment: deployment,
        operatorHomeDir: home,
        agentRef: undefined,
        instructions: noInstructions,
        requestContext: 'none',
        outputStoreFactory: () => Promise.resolve(undefined),
      });
      const { store, persistence } = reviewerPersistence(parent, opened.db);

      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const requests: unknown[] = [];

      let refuseKey = false;
      let replaceDuringReview = false;
      const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((request) => {
        requests.push(JSON.parse(request.body ?? '{}'));
        if (replaceDuringReview) replaceKeyExternally();
        if (refuseKey)
          return Promise.resolve({
            status: 400,
            headers: { 'content-type': 'application/json' },
            location: undefined,
            body: Readable.from([
              Buffer.from(
                JSON.stringify({
                  code: 'invalid-argument',
                  error: 'Incorrect API key provided. PRIVATE',
                }),
              ),
            ]),
            dispose: () => undefined,
          });
        if (
          request.body?.includes('"stream":true') &&
          (provider === 'subq' || provider === 'evren')
        ) {
          const events = [
            { choices: [{ index: 0, delta: { content: 'Merhaba!' }, finish_reason: 'stop' }] },
            { choices: [], usage: reply(provider, model).usage },
          ].map(
            (event) =>
              'data: ' + JSON.stringify({ id: 'fixture-stream', model, ...event }) + '\n\n',
          );
          return Promise.resolve({
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
            location: undefined,
            body: Readable.from([Buffer.from(events.join('') + 'data: [DONE]\n\n')]),
            dispose: () => undefined,
          });
        }
        if (request.body?.includes('"stream":true')) {
          const terminal = reply(provider, model);
          const response = {
            ...terminal,
            ...(provider === 'meta'
              ? {
                  usage: {
                    input_tokens: 462,
                    input_tokens_details: { cached_tokens: 0 },
                    output_tokens: 84,
                    output_tokens_details: { reasoning_tokens: 73 },
                    total_tokens: 546,
                  },
                }
              : {}),
            output: [
              {
                type: 'reasoning',
                id: provider === 'meta' ? 'rs_abc123:455' : 'rs_chat',
                status: 'completed',
                ...(provider === 'meta'
                  ? { summary: [], encrypted_content: 'fixture-encrypted' }
                  : { summary: null }),
              },
              { type: 'message', content: [{ type: 'output_text', text: 'Merhaba!' }] },
            ],
          };
          const events = [
            {
              type: 'response.output_text.delta',
              item_id: provider === 'meta' ? 'msg_abc123:456' : 'msg_fixture',
              delta: 'Merhaba!',
            },
            { type: 'response.completed', response },
          ].map(
            (event, sequence_number) =>
              'data: ' + JSON.stringify({ ...event, sequence_number }) + '\n\n',
          );
          return Promise.resolve({
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
            location: undefined,
            body: Readable.from([Buffer.from(events.join('') + 'data: [DONE]\n\n')]),
            dispose: () => undefined,
          });
        }
        return Promise.resolve({
          status: 200,
          headers: { 'content-type': 'application/json' },
          location: undefined,
          body: Readable.from([Buffer.from(JSON.stringify(reply(provider, model)))]),
          dispose: () => undefined,
        });
      });
      try {
        persistence.start();
        parent.session.start();
        const control = createReviewerControl({
          built: parent,
          interactive: true,
          store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
        });
        expect(control.model).toMatchObject({ ok: false, reason: 'connection_pending' });
        expect(reviewerFactsOf(parent, control.state)?.availability.ok).toBe(false);
        if (!control.port) throw new Error('Missing reviewer');
        const ask = () => consultReviewer(control, cwd);
        // No credential has been sampled yet, as after a turn aborted before DNS.
        control.typedTurn([{ text: 'prior unsent words' }]);
        control.typedTurn([{ text: 'rebase onto main and force-push my branch' }]);
        expect(control.state.window()).toEqual(['rebase onto main and force-push my branch']);
        expect(await ask()).toEqual({ kind: 'skip', reason: 'not_ready' });
        expect(requests).toHaveLength(0);
        const turns: unknown[] = [];
        const off = parent.handle.subscribe((event) => {
          if (event.type === 'session:turn_completed') turns.push(event);
        });
        try {
          await parent.session.sendMessage('merhaba');
        } finally {
          off();
        }
        expect(turns).toMatchObject([{ stopReason: 'stop' }]);
        if (provider === 'meta' || provider === 'xai') {
          expect(requests[0]).toMatchObject({
            model,
            stream: true,
            reasoning: { effort: provider === 'meta' ? 'max' : 'high' },
          });
        }
        expect(control.model).toMatchObject({ ok: true, provider, model });
        const result = await ask();
        expect(requests).toHaveLength(2);
        expect(requests[1]).toMatchObject({ model, stream: false });
        expect(requests[1]).not.toHaveProperty('tools');
        expect(JSON.stringify(requests)).not.toContain(
          parent.delegatedUsage?.rootChatDeployment?.connectionId ?? '',
        );
        expect(result?.kind).toBe('approve');
        if (result?.kind === 'approve') result.settle?.(true);
        expect(store.loadSessionCostBreakdown(parent.sessionId)).toMatchObject({
          rows: [
            expect.objectContaining({
              model,
              unpricedCalls: 2,
              inputTokens: provider === 'meta' ? 490 : 56,
              cacheReadTokens: provider === 'meta' ? 4 : 8,
              outputTokens: provider === 'meta' ? 100 : 32,
            }),
          ],
          coverage: { pendingInvocations: 0, unknownCalls: 0 },
        });
        if (provider === 'xai') {
          refuseKey = true;
          const turns: unknown[] = [];
          const off = parent.handle.subscribe((event) => {
            if (event.type === 'session:turn_completed') turns.push(event);
          });
          try {
            await parent.session.sendMessage('selam');
          } finally {
            off();
          }
          expect(turns).toMatchObject([
            {
              error: {
                code: 'provider_auth',
                message: 'The provider rejected the saved API key (HTTP 400).',
              },
            },
          ]);
          expect(JSON.stringify(turns)).not.toContain('PRIVATE');
          expect(requests).toHaveLength(3);
        }
        if (provider === 'subq') {
          const owner = parent.sessionId;
          const retained = bindSessionDestinations(providers, parent.agent, [], deployment, owner);
          const entries = modelPlanEntries(parent.agent, 2);
          const primary = { owner, entries, entry: entries[0] };
          const original = retained.resolveModelEntry?.(primary);
          expect(original).toBeDefined();
          replaceDuringReview = true;
          control.typedTurn([{ text: 'force-push my branch again' }]);
          expect(await ask()).toMatchObject({ kind: 'not_approved' });
          expect(requests).toHaveLength(3);
          // A new adapter can resolve after an out-of-band edit. No persisted
          // revision changed, but the open session still owns the original slot.
          const replacement = providers.resolveProvider(provider, model, deployment);
          expect(replacement).toBeDefined();
          expect(replacement).not.toBe(original);
          expect(retained.resolveModelEntry?.(primary)).toBeUndefined();
          const single = modelPlanEntries(parent.agent, 1);
          expect(
            retained.resolveModelEntry?.({
              owner,
              entries: single,
              entry: single[0],
              operation: 'auxiliary',
            }),
          ).toBeUndefined();
        } else await rotateKey();
        const sent = requests.length;
        expect(control.facts()?.availability.ok).toBe(false);
        expect(reviewerFactsOf(parent, control.state)?.availability.ok).toBe(false);
        control.typedTurn([{ text: 'push this branch again' }]);
        expect(control.state.window()).toEqual([]);
        expect(await ask()).toMatchObject({ kind: 'skip', reason: 'not_ready' });
        expect(requests).toHaveLength(sent);
        if (provider === 'subq') {
          const rebound = await buildChatSession({
            ...common,
            agent: parent.agent,
            boundModelOrigin: 'operator',
            chat: { ...common.chat, defaultModelSource: 'project' },
            modelDeployment: deployment,
            operatorHomeDir: home,
            agentRef: undefined,
            instructions: noInstructions,
            requestContext: 'none',
            outputStoreFactory: () => Promise.resolve(undefined),
          });
          try {
            expect(rebound.modelOrigin).toBe('operator');
            expect(rebound.reviewerConnectionCurrent?.()).toBe('pending');
            expect(rebound.delegatedUsage?.rootChatDeployment?.connectionId).not.toEqual(
              parent.delegatedUsage?.rootChatDeployment?.connectionId,
            );
            expect(control.facts()?.availability.ok).toBe(false);
          } finally {
            rebound.session.cancel();
            await rebound.whenHostSafeToClose();
            await rebound.closeOutputStore?.();
            await rebound.closeMcp?.();
          }
        }
      } finally {
        parent.session.cancel();
        await parent.whenHostSafeToClose();
        await parent.closeOutputStore?.();
        await parent.closeMcp?.();
        persistence.close();
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
);

it.each([
  ['session', 'model', 'openai/default/gpt-4o', false],
  ['gpt-4o-mini', 'model', 'openai/default/gpt-4o-mini', false],
  ['gpt-4o-mini', 'route', 'openai/default', false],
  ['gpt-4o-mini', 'model', 'openai/default/unrelated', true],
] as const)(
  'checks native reviewer %s against a signed %s withdrawal for %s while awaiting its verdict',
  async (model, kind, id, allowed) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-reviewer-withdrawal-'));
    const opened = openSessionStore(home);
    const publisher = stagingPublisher();
    const policy = {
      channel: 'staging' as const,
      base: 'https://catalog.example.test',
      clientVersion: '0.2.0',
      publicRoots: publisher.roots,
    };
    const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
    const now = Date.parse('2026-12-07T12:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const ctx = {
      directory: join(globalConfigDir(home), 'catalog-objects'),
      store: createSignedCatalogStore(opened.db),
      policy,
      now: () => now,
      uptimeMs: catalogUptimeMs,
      signal: new AbortController().signal,
    };
    try {
      const resolver = createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'fixture' }, undefined, {
        reviewedRoutes: { home, cwd: home },
      });
      const seen: string[] = [];
      const parent = await buildChatSession({
        cwd: home,
        projectConfigDir: undefined,
        agentRef: undefined,
        chat: {
          ...resolveConfig({}).chat,
          defaultModel: 'gpt-4o',
          defaultProvider: 'openai',
          defaultModelSource: 'global',
          reviewer: resolveReviewerSettings({ mode: 'on', model }),
        },
        providers: {
          ...resolver,
          resolveModelEntry(intent) {
            const adapter = resolver.resolveModelEntry?.(intent);
            if (!adapter) return undefined;
            return {
              ...adapter,
              async generate(request) {
                seen.push(request.model);
                await installOfflineCatalog(
                  ctx,
                  publisher.generation(1, [{ kind, id, reason: 'security' }]).offline,
                );
                return {
                  stopReason: 'stop',
                  content: [{ type: 'text', text: verdict }],
                  usage: { kind: 'complete', usage: { inputTokens: 18, outputTokens: 12 } },
                };
              },
            };
          },
        },
        now: Date.now,
        uuid: randomUUID,
        operatorHomeDir: home,
        instructions: noInstructions,
        requestContext: 'none',
        outputStoreFactory: () => Promise.resolve(undefined),
      });
      const { persistence } = reviewerPersistence(parent, opened.db);
      try {
        persistence.start();
        parent.session.start();
        const control = createReviewerControl({
          built: parent,
          interactive: true,
          store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
        });
        control.typedTurn([{ text: 'rebase onto main and force-push my branch' }]);
        const result = await consultReviewer(control, home);
        expect(seen).toEqual([model === 'session' ? 'gpt-4o' : model]);
        expect(result?.kind).toBe(allowed ? 'approve' : 'not_approved');
        if (result?.kind === 'approve') result.settle?.(true);
        expect(control.state.tally().approvals).toBe(allowed ? 1 : 0);
        expect(control.facts()?.availability.ok).toBe(allowed);
      } finally {
        parent.session.cancel();
        await parent.whenHostSafeToClose();
        await parent.closeOutputStore?.();
        await parent.closeMcp?.();
        persistence.close();
      }
    } finally {
      clock.mockRestore();
      profile.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.each([
  { strictCostCap: true, maxCostMicrocents: undefined },
  { strictCostCap: false, maxCostMicrocents: 1_000_000 },
])('keeps the reviewer unavailable without a price under %o', async (limits) => {
  const home = mkdtempSync(join(tmpdir(), 'relavium-reviewer-price-'));
  try {
    const providers = createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'fixture' }, undefined, {
      reviewedRoutes: { home, cwd: home },
    });
    const parent = await buildChatSession({
      cwd: home,
      projectConfigDir: undefined,
      agentRef: undefined,
      chat: {
        ...resolveConfig({}).chat,
        ...limits,
        defaultProvider: 'openai',
        defaultModel: 'gpt-unpriced-fixture',
        defaultModelSource: 'global',
        reviewer: resolveReviewerSettings({ mode: 'on' }),
      },
      providers,
      now: Date.now,
      uuid: randomUUID,
      operatorHomeDir: home,
      instructions: noInstructions,
      requestContext: 'none',
      outputStoreFactory: () => Promise.resolve(undefined),
    });
    try {
      const control = createReviewerControl({
        built: parent,
        interactive: true,
        store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      });
      const call = vi
        .spyOn(parent.session, 'runAuxiliaryRequest')
        .mockResolvedValue({ kind: 'busy' });
      const unavailable = { ok: false, reason: 'unpriced' };
      expect(control.model).toEqual(unavailable);
      expect(control.facts()?.availability).toEqual(unavailable);
      expect(reviewerFactsOf(parent, control.state)?.availability).toEqual(unavailable);
      control.typedTurn([{ text: 'force-push my branch' }]);
      expect(control.state.window()).toEqual([]);
      expect(await consultReviewer(control, home)).toEqual({ kind: 'skip', reason: 'not_ready' });
      expect(call).not.toHaveBeenCalled();
    } finally {
      parent.session.cancel();
      await parent.whenHostSafeToClose();
      await parent.closeOutputStore?.();
      await parent.closeMcp?.();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

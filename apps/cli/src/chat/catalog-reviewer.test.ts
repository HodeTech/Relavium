import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createSessionStore, createSessionUsageStore, nodeEgressDeps } from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { resolveReviewerSettings } from '@relavium/shared';

import { createSessionPersister } from './persister.js';
import { buildChatSession } from './session-host.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { withPackagedChat } from '../home/packaged-chat.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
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
it.skipIf(process.platform === 'win32').each([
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
      const store = createSessionStore(opened.db);
      const persistence = createSessionPersister({
        store,
        usageStore: createSessionUsageStore(opened.db),
        mode: 'fresh',
        sessionId: parent.sessionId,
        agent: parent.agent,
        context: parent.context,
        handle: parent.handle,
        governor: parent.governor,
        attachUsageWriter: parent.attachUsageWriter,
        attachDurabilityProbe: parent.attachDurabilityProbe,
        attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
        now: Date.now,
        uuid: randomUUID,
      });

      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const requests: unknown[] = [];
      let stream = false;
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
        if (stream) {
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
        expect(control.model).toMatchObject({ ok: true, provider, model });
        if (!control.port) throw new Error('Missing reviewer');
        const argv = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
        const ask = () =>
          control.port?.consult(
            {
              argv,
              preview: argv.join(' '),
              previewIsWhole: true,
              executableTrusted: true,
              cwd,
              project: TEST_COMMAND_PROJECT,
              facts: { stop: 'remote', protectedPath: false, instructionPath: false },
            },
            {
              chatMode: () => 'auto',
              acceptanceCurrent: () => true,
              argv: () => argv,
              facts: () => ({ stop: 'remote', protectedPath: false, instructionPath: false }),
            },
            undefined,
          );
        // No credential has been sampled yet, as after a turn aborted before DNS.
        control.typedTurn([{ text: 'prior unsent words' }]);
        control.typedTurn([{ text: 'rebase onto main and force-push my branch' }]);
        expect(control.state.window()).toEqual(['rebase onto main and force-push my branch']);
        const result = await ask();
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({ model, stream: false });
        expect(requests[0]).not.toHaveProperty('tools');
        expect(JSON.stringify(requests)).not.toContain(
          parent.delegatedUsage?.rootChatDeployment?.connectionId ?? '',
        );
        expect(result?.kind).toBe('approve');
        if (result?.kind === 'approve') result.settle?.(true);
        expect(store.loadSessionCostBreakdown(parent.sessionId)).toMatchObject({
          rows: [
            expect.objectContaining({
              model,
              unpricedCalls: 1,
              inputTokens: 28,
              cacheReadTokens: 4,
              outputTokens: 16,
            }),
          ],
          coverage: { pendingInvocations: 0, unknownCalls: 0 },
        });
        if (provider === 'meta' || provider === 'xai') {
          stream = true;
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
          expect(requests).toHaveLength(2);
          expect(requests[1]).toMatchObject({
            model,
            stream: true,
            reasoning: { effort: provider === 'meta' ? 'max' : 'high' },
          });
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
        }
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
          replaceDuringReview = true;
          control.typedTurn([{ text: 'force-push my branch again' }]);
          expect(await ask()).toMatchObject({ kind: 'not_approved' });
          expect(requests).toHaveLength(2);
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

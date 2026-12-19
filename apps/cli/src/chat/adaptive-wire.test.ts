import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createSessionStore, createSessionUsageStore, nodeEgressDeps } from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createChatLineHandler } from '../commands/chat.js';
import { loadChatConfig } from '../config/load.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
import { createModelCatalogPort } from '../engine/model-catalog-port.js';
import { createProviderResolver } from '../engine/providers.js';
import { withPackagedChat } from '../home/packaged-chat.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import {
  FULLSCREEN_TRANSCRIPT_BOUND,
  INLINE_TRANSCRIPT_BOUND,
} from '../render/tui/session-view-model.js';
import { captureIo } from '../test-support.js';
import * as planning from './adaptive-intent.js';
import { createSessionPersister } from './persister.js';
import { buildChatSession } from './session-host.js';
import { createStartingModeRuntime } from './starting-mode.js';

const model = 'subq-savant-1.4';

const wire = z.object({
  model: z.string(),
  tools: z.array(z.unknown()).optional(),
  reasoning_effort: z.string().optional(),
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })).optional(),
});
type Wire = z.infer<typeof wire>;
const usage = {
  prompt_tokens: 32,
  prompt_tokens_details: { cached_tokens: 0 },
  completion_tokens: 12,
  completion_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 44,
};
function stream(frames: readonly object[]) {
  return {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    location: undefined,
    dispose: () => undefined,
    body: Readable.from([
      Buffer.from(
        frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join('') + 'data: [DONE]\n\n',
      ),
    ]),
  };
}
const items = ['alpha', 'beta', 'gamma', 'delta'];
function synthesisReply(id: string, final: string) {
  const text = JSON.stringify({
    observations: items.map((source) => ({ source, detail: 'Checked.' })),
    hypotheses: [],
    disagreements: [],
    uncertainty: [],
    omissions: [],
  });
  if (final === 'glm-5.3') return savant(id, text, final);
  return stream([
    { type: 'response.output_text.delta', item_id: 'msg_fixture', delta: text, sequence_number: 0 },
    {
      type: 'response.completed',
      sequence_number: 1,
      response: {
        id: 'response_fixture',
        model: final,
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        usage: {
          input_tokens: 35,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 16,
          output_tokens_details: { reasoning_tokens: 3 },
          total_tokens: 51,
        },
      },
    },
  ]);
}
function savant(id: string, content: string | object, recipient = model) {
  const choice =
    typeof content === 'string'
      ? { delta: { role: 'assistant', content }, finish_reason: 'stop' }
      : {
          delta: {
            role: 'assistant',
            tool_calls: [{ index: 0, id, type: 'function', function: content }],
          },
          finish_reason: 'tool_calls',
        };
  return stream([
    { id, model: recipient, choices: [{ index: 0, ...choice }] },
    { id, model: recipient, choices: [], usage },
  ]);
}
function tool(name: string, params: object) {
  return { name, arguments: JSON.stringify(params) };
}
const low = { key: 'inherit', effort: 'low' };
const high = { key: 'inherit', effort: 'high' };
function decision(request: Wire, ordinal: number, final: string) {
  const messages = request.messages ?? [];
  const text = messages
    .flatMap((m) => (typeof m.content === 'string' ? [m.content] : [JSON.stringify(m.content)]))
    .join('\n');
  const last = messages.at(-1);
  const action = (fields: object) =>
    tool('run_workflow', { adaptive: { operation: 'step' + String(ordinal), ...fields } });
  if (!ordinal)
    return tool('delegation_status', {
      view: 'models',
      inquiry: {
        query: final === 'grok-4.7' ? 'grok-4.' : final,
        purpose: 'synthesis',
        review: true,
        tools: false,
      },
    });
  const run = /adaptive-[0-9a-f]{32}/u.exec(text)?.[0];
  const key = /choice-[0-9a-f]{32}/u.exec(text)?.[0];
  if (ordinal === 1 && key)
    return action({
      action: 'start',
      plan: {
        goal: 'Inspect the project.',
        required: [{ id: 'source', deliverable: 'Review the source.' }],
        scout: {
          instruction: 'List the workspace.',
          reason: 'Find the source.',
          choice: low,
          inputs: [{ id: 'dir', path: '.', kind: 'directory' }],
          tools: ['list_directory'],
        },
        reviewers: [high],
        synthesis: { key },
      },
    });
  if (!run || !last) return 'Check approval.';
  const tail = typeof last.content === 'string' ? last.content : JSON.stringify(last.content);
  const base = Number(/"revision":\s*(\d+)/u.exec(tail)?.[1] ?? 1);
  const after = Number(/"sequence":\s*(\d+)/u.exec(tail)?.[1] ?? 0);
  if (tail.includes('"active"')) {
    if (tail.includes('"running"') || tail.includes('"queued"'))
      return action({ action: 'observe', base, run, after, waitMs: 3000 });
    if (base === 2 && tail.includes('"failed"'))
      return action({
        action: 'repair',
        base,
        run,
        id: 'beta',
        attempt: 1,
        reason: 'Incomplete evidence.',
        instruction: 'Report every file examined.',
      });
    if (!tail.includes('"usable"') || tail.includes('"failed"')) return 'Check the review.';
    if (base === 1)
      return action({
        action: 'revise',
        run,
        base,
        reason: 'Four files found.',
        tasks: items.map((id) => ({
          id,
          role: 'review',
          instruction: 'Inspect the file.',
          reason: 'One independent source.',
          choice: high,
          inputs: [{ id: 'item', path: id + '.txt', kind: 'file' }],
          tools: ['read_file'],
          dependsOn: ['scout'],
          covers: ['source'],
        })),
      });
    return action({ action: 'join', run, base, omissions: [] });
  }
  return 'Done.';
}

it.each(
  [true, false].flatMap((inline) => [
    { inline, provider: 'xai', final: 'grok-4.7', name: 'Grok', input: 35, output: 16 },
    { inline, provider: 'xai', final: 'grok-4.7', name: 'Grok in Turkish', input: 35, output: 16 },
    {
      inline,
      provider: 'evren',
      final: 'glm-5.3',
      name: 'Turkish mismatch',
      input: 32,
      output: 12,
    },
    { inline, provider: 'evren', final: 'glm-5.3', name: 'EVREN', input: 32, output: 12 },
  ]),
)(
  'binds Savant workers and tool-free $name on the real packaged transports (standalone $inline)',
  async ({ inline, provider, final, name, input, output }) => {
    await withPackagedChat(
      'subq',
      async ({ home, opened, addAccount }) => {
        await addAccount(provider);
        const cwd = join(home, 'workspace');
        mkdirSync(cwd);
        for (const item of items) writeFileSync(join(cwd, item + '.txt'), 'WORKSPACE_FINGERPRINT');
        const providers = createProviderResolver({}, undefined, {
          credentialSurface: 'home',
          reviewedRoutes: { home, cwd },
        });
        const deployment = providers.inspectModelDeployment?.('subq', model);
        if (!deployment) throw new Error('Missing fixture account');
        const delegation = createDelegationPort();
        const built = await buildChatSession({
          cwd,
          projectConfigDir: undefined,
          agentRef: undefined,
          providers,
          now: Date.now,
          uuid: randomUUID,
          agent: {
            id: 'parent',
            provider: 'subq',
            model,
            tools: ['run_workflow', 'delegation_status', 'list_directory', 'read_file'],
            system_prompt: 'Inspect this project.',
          },
          startingMode: createStartingModeRuntime(loadChatConfig({ home, cwd }), true).forBuild(cwd)
            .startingMode,
          delegation: delegation.delegates,
          chat: resolveConfig({}).chat,
          operatorHomeDir: home,
          modelDeployment: deployment,
          instructions: noInstructions,
          requestContext: 'chat',
          outputStoreFactory: () => Promise.resolve(undefined),
        });
        const gate = vi.spyOn(planning, 'adaptiveEnabled').mockReturnValue(true);
        const store = createSessionStore(opened.db);
        const persister = createSessionPersister({
          store,
          usageStore: createSessionUsageStore(opened.db),
          mode: 'fresh',
          sessionId: built.sessionId,
          agent: built.agent,
          context: built.context,
          handle: built.handle,
          governor: built.governor,
          attachUsageWriter: built.attachUsageWriter,
          attachDurabilityProbe: built.attachDurabilityProbe,
          attachEffectTurnAllocator: built.attachEffectTurnAllocator,
          now: Date.now,
          uuid: randomUUID,
        });
        const { io } = captureIo();
        const chat = createChatStore(
          false,
          undefined,
          inline ? INLINE_TRANSCRIPT_BOUND : FULLSCREEN_TRANSCRIPT_BOUND,
        );
        const modelCatalog = {
          ...createModelCatalogPort({ db: opened.db, providers, now: Date.now, uuid: randomUUID }),
          boundModel: model,
        };
        const handler = createChatLineHandler(
          {
            built,
            modelCatalog,
            opened: { store, db: opened.db, close: () => undefined },
            store: chat,
            persister,
            doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
            delegation: {
              port: delegation,
              buildSession: () => Promise.reject(new Error('Unexpected delegation')),
              projectConfigDir: undefined,
              homeDir: home,
              providers,
              parentMaxCostMicrocents: undefined,
            },
          },
          {
            io: { ...io, stdoutIsTty: true, stdinIsTty: true },
            global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
            notesFlow: createNativePromptChannel().flow,
            surface: inline ? 'standalone-chat' : 'home-chat',
          },
        );
        const seen: string[] = [];
        const approvals = vi
          .spyOn(chat, 'requestInstructionConsent')
          .mockImplementation(async (request) => {
            const review = request.modelReview;
            if (review) {
              const index = review.options.findIndex((entry) => entry.title === final);
              const selected =
                provider === 'xai'
                  ? [index, review.options.findIndex((entry) => entry.title === 'grok-4.6')]
                  : [index];
              if (selected.includes(-1) || !(await review.prepare?.(selected))) return 'skip';
              review.decision(selected, inline ? 'task' : 'chat');
            }
            return 'approve';
          });
        const unsubscribe = built.handle.subscribe((event) => chat.apply(event));
        // A pause can land inside connection preparation, after the
        // budget and binding have been admitted but before a send.
        const hold = name === 'Grok in Turkish' ? (inline ? 'planner' : 'reviewer') : undefined;
        let paused = false;
        let resumed = false;
        let sentDuringPause = false;
        let resume: ReturnType<typeof setTimeout> | undefined;
        const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockImplementation(() => {
          const project = built.inlineWorkflows?.list().at(-1)?.project;
          if (hold && !paused && project) {
            const { jobs } = project.view.observation;
            const target =
              hold === 'planner'
                ? jobs.length === 1 && jobs[0]?.state === 'usable'
                : jobs.some((job) => job.role === 'review' && job.state === 'running');
            if (target) {
              paused = project.pause(true);
              resume = setTimeout(() => {
                resumed = project.pause(false);
              }, 100);
            }
          }
          return Promise.resolve(['8.8.4.4']);
        });
        const log: Wire[] = [];
        const roots: Wire[] = [];
        const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((request) => {
          if (paused && !resumed) sentDuringPause = true;
          const w = wire.parse(JSON.parse(request.body ?? '{}'));
          const id = 'call' + String(log.length);
          log.push(w);
          if (w.model === final) {
            seen.push('synthesis');
            return Promise.resolve(synthesisReply(id, final));
          }
          const worker = w.tools?.length === 1;
          if (worker) {
            const scout = JSON.stringify(w.tools).includes('list_directory');
            const first = w.messages?.at(-1)?.role !== 'tool';
            const item =
              items.find(
                (name) =>
                  JSON.stringify(w.messages).includes(name + '.txt') &&
                  JSON.stringify(w.messages).includes('jobId\\":\\"' + name + '\\"'),
              ) ?? 'unknown';
            if (first) seen.push(scout ? 'scout' : item);
            const answer = scout
              ? {
                  examined: ['dir'],
                  areas: items.map((name) => ({ input: 'dir', detail: name + '.txt' })),
                  uncertainty: [],
                }
              : {
                  scope: item,
                  examined: ['item'],
                  conclusion: { kind: 'no-findings', basis: 'REPORT_FINGERPRINT' },
                  uncertainty: [],
                  omissions: [],
                };
            return Promise.resolve(
              savant(
                id,
                first
                  ? tool(scout ? 'list_directory' : 'read_file', {
                      path: scout ? '.' : item + '.txt',
                    })
                  : item === 'beta' && seen.filter((id) => id === 'beta').length === 1
                    ? '{}'
                    : JSON.stringify(answer),
              ),
            );
          }
          const planned = decision(w, roots.length, final);
          roots.push(w);
          return Promise.resolve(savant(id, planned));
        });
        try {
          persister.start();
          built.session.start();
          await handler.processLine(
            name.includes('Turkish')
              ? 'SubQ Savant ile projeyi keşfet. Keşiften çıkan işleri paralel inceleme ajanlarına dağıt. Her ajan için işin zorluğuna göre uygun reasoning düzeyini seç. Bulguları bir Grok ajanıyla birleştir ve akışı şimdi çalıştır.'
              : 'Use Savant to inspect this project and divide the review into independent jobs. Run those reviews in parallel. Choose effort by complexity. Ask ' +
                  name +
                  ' to reconcile the evidence. Run it now.',
          );
          const summary = built.inlineWorkflows?.list().at(-1);
          const proof = JSON.stringify([
            built.wiredTools,
            built.liveEvidence?.recipientState(),
            chat.getSnapshot().state.transcript.slice(-2),
            summary,
            log.map((w) => [
              w.model,
              w.tools?.length,
              w.reasoning_effort,
              w.messages?.at(-1)?.role,
            ]),
            roots.map((w) => w.messages?.at(-1)?.content),
            approvals.mock.calls.length,
          ]).slice(0, 3600);
          if (name === 'Turkish mismatch') {
            expect(JSON.stringify(roots.at(-1)?.messages?.at(-1)?.content)).toContain(
              'Required model unavailable for this role',
            );
            expect(seen).toEqual([]);
            expect(log.some((request) => request.model === final)).toBe(false);
            expect(approvals.mock.calls.some(([request]) => request.projectReview)).toBe(false);
            return;
          }
          expect([seen[0], ...seen.slice(1, 5).sort(), ...seen.slice(5)], proof).toEqual([
            'scout',
            ...[...items].sort(),
            'beta',
            'synthesis',
          ]);
          expect(summary, proof).toMatchObject({ status: 'completed' });
          if (hold)
            expect({ paused, resumed, sentDuringPause }, hold).toEqual({
              paused: true,
              resumed: true,
              sentDuringPause: false,
            });
          if (provider === 'xai') {
            const comparisons = approvals.mock.calls.flatMap(
              ([request]) =>
                request.projectReview?.lines.filter((line) => line.startsWith('Comparison only')) ??
                [],
            );
            expect(comparisons[0]).toContain('grok-4.6');
            expect(log.some((w) => w.model === 'grok-4.6')).toBe(false);
          }
          expect(log.filter((w) => w.tools?.length === 1).map((w) => w.reasoning_effort)).toEqual([
            'low',
            'low',
            ...Array.from({ length: 10 }, () => 'high'),
          ]);
          const synthesis = connect.mock.calls.find((_, i) => log[i]?.model === final)?.[0];
          expect(synthesis?.body).toContain('REPORT_FINGERPRINT');
          expect(synthesis?.body).not.toContain('WORKSPACE_FINGERPRINT');
          expect(wire.parse(JSON.parse(synthesis?.body ?? '{}')).tools ?? []).toHaveLength(0);

          const ledger = store.loadSessionCostBreakdown(built.sessionId);
          expect(ledger.coverage.pendingInvocations).toBe(0);
          expect(ledger.rows.reduce((sum, row) => sum + row.inputTokens, 0)).toBe(
            (log.length - 1) * 32 + input,
          );
          expect(ledger.rows.reduce((sum, row) => sum + row.outputTokens, 0)).toBe(
            (log.length - 1) * 12 + output,
          );
          expect(summary?.reason).toContain(String(log.length) + ' requests including planning');
          expect(summary?.tokens).toEqual({ input: 32 * 12 + input, output: 12 * 12 + output });
        } finally {
          clearTimeout(resume);
          connect.mockRestore();
          resolve.mockRestore();
          gate.mockRestore();
          unsubscribe();
          await handler.closeDelegations();
          persister.close();
          built.session.cancel();
          await built.whenHostSafeToClose();
          await built.closeOutputStore?.();
          await built.closeMcp?.();
        }
      },
      true,
    );
  },
  60000,
);

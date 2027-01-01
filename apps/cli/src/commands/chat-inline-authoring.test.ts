import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { nodeEgressDeps } from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { assertGenerationRequest } from '../authoring/private-drafts.js';
import { createProviderResolver } from '../engine/providers.js';
import { withPackagedChat } from '../home/packaged-chat.test-support.js';
import { CliError } from '../process/cli-error.js';
import { captureIo } from '../test-support.js';
import { inertTerminal } from './chat-terminal.test-support.js';
import { chatCommand } from './chat.js';

const request =
  "SubQ Savant kullanarak iki agent içeren bir workflow oluştur. Agentlar proje dosyalarını inceleyip sonuçlarını birleştirsin. Workflow'u şimdi çalıştır.";
const model = 'subq-savant-1.4';
const yaml = `schema_version: '1.0'
workflow:
  id: check-project
  agents:
    - { id: first, provider: subq, model: subq-savant-1.4, system_prompt: Read first.txt, tools: [read_file] }
    - { id: second, provider: subq, model: subq-savant-1.4, system_prompt: Read second.txt, tools: [read_file] }
  nodes:
    - { id: start, type: input }
    - { id: split, type: parallel, parallel_of: [left, right] }
    - { id: left, type: agent, agent_ref: first }
    - { id: right, type: agent, agent_ref: second }
    - { id: combine, type: merge, merge_strategy: concat }
    - { id: result, type: output }
  edges:
    - { from: start, to: split }
    - { from: left, to: combine }
    - { from: right, to: combine }
    - { from: combine, to: result }
`;

const wire = z.object({
  model: z.literal(model),
  stream: z.literal(true),
  max_tokens: z.number().int().positive(),
  tools: z.array(z.object({ function: z.object({ name: z.string() }) })),
  messages: z.array(
    z.object({
      role: z.string(),
      content: z.unknown().optional(),
      tool_call_id: z.string().optional(),
    }),
  ),
});

function reply(answer: string | { id: string; name: string; args: Record<string, string> }) {
  const choice =
    typeof answer === 'string'
      ? { delta: { role: 'assistant', content: answer }, finish_reason: 'stop' }
      : {
          delta: {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: answer.id,
                type: 'function',
                function: { name: answer.name, arguments: JSON.stringify(answer.args) },
              },
            ],
          },
          finish_reason: 'tool_calls',
        };
  const frames = [
    { choices: [{ index: 0, ...choice }] },
    {
      choices: [],
      usage: {
        prompt_tokens: 30,
        completion_tokens: 12,
        total_tokens: 42,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens_details: { reasoning_tokens: 0 },
      },
    },
  ].map((frame) => 'data: ' + JSON.stringify({ id: 'fixture', model, ...frame }) + '\n\n');
  return {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    location: undefined,
    body: Readable.from([Buffer.from(frames.join('') + 'data: [DONE]\n\n')]),
    dispose: () => undefined,
  };
}

it('explains why a draft-only request on Savant stops before generation', async () => {
  await withPackagedChat('subq', ({ home }) => {
    const providers = createProviderResolver({}, undefined, {
      credentialSurface: 'standalone-chat',
      reviewedRoutes: { home, cwd: home },
    });
    const deployment = providers.inspectModelDeployment?.('subq', model);
    if (deployment === undefined) throw new Error('Missing Savant deployment');
    try {
      assertGenerationRequest(
        'Bir workflow oluştur.',
        { provider: 'subq', model, deployment },
        { home, providers },
      );
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      expect(error.code).toBe('invalid_invocation');
      expect(error.message).toContain(
        'This model lacks verified streaming or numeric token limits for isolated drafts',
      );
      return;
    }
    throw new Error('Expected a refusal before draft generation');
  });
});

it('keeps a literal create-and-run request in chat through two Savant reads and a merge', async () => {
  await withPackagedChat('subq', async ({ home }) => {
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'first.txt'), 'alpha-marker');
    writeFileSync(join(cwd, 'second.txt'), 'beta-marker');
    const providers = createProviderResolver({}, undefined, {
      credentialSurface: 'standalone-chat',
      reviewedRoutes: { home, cwd },
    });
    const { io } = captureIo();
    const seen: z.infer<typeof wire>[] = [];
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((input) => {
      const call = wire.parse(JSON.parse(input.body ?? '{}'));
      seen.push(call);
      const previous = call.messages.findLast((m) => m.role === 'tool');
      if (previous !== undefined) {
        if (previous.tool_call_id === 'inline') return Promise.resolve(reply('Done.'));
        return Promise.resolve(
          reply(previous.tool_call_id === 'first' ? 'First report.' : 'Second report.'),
        );
      }
      if (call.tools.some((t) => t.function.name === 'run_workflow'))
        return Promise.resolve(reply({ id: 'inline', name: 'run_workflow', args: { yaml } }));
      const id = JSON.stringify(call.messages).includes('Read first.txt') ? 'first' : 'second';
      return Promise.resolve(reply({ id, name: 'read_file', args: { path: id + '.txt' } }));
    });
    try {
      await chatCommand(
        { agent: undefined, provider: 'subq', model },
        {
          ...inertTerminal,
          providers,
          io: { ...io, stdinIsTty: true, stdoutIsTty: true },
          global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
          drive: async (ctx) => {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            await ctx.processLine(request, request, { text: request });
            expect(ctx.reports?.author?.current()).toBeUndefined();
            expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain(
              'Could not prepare the draft',
            );
            return { kind: 'exit' };
          },
        },
      );
      expect(seen).toHaveLength(6);
      expect(JSON.stringify(seen[0]?.messages)).toContain(request);
      const results = seen.flatMap((call) => call.messages.filter((m) => m.role === 'tool'));
      const result = (id: string) =>
        z.string().parse(results.find((m) => m.tool_call_id === id)?.content);
      expect(result('first')).toContain('alpha-marker');
      expect(result('second')).toContain('beta-marker');
      expect(JSON.parse(result('inline'))).toMatchObject({
        status: 'completed',
        workflowId: 'check-project',
        outputs: { result: ['First report.', 'Second report.'] },
        tokens: { input: 120, output: 48 },
        usageComplete: true,
        costComplete: false,
      });
      expect(existsSync(join(cwd, '.relavium', 'workflows'))).toBe(false);
    } finally {
      connect.mockRestore();
      resolve.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

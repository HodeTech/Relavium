import { it, expect, vi } from 'vitest';
import { buildServerToolDefs } from '@relavium/mcp';
import {
  mkdtempSync,
  rmSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTurnPolicy, ApprovalCache, governedToolIds } from './chat-mode.js';
import * as factory from '../engine/tool-host/assemble.js';
import { ToolCommandStoppedError, createInMemoryEffectJournal } from '@relavium/core';
import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { buildDefaultChatAgent } from './default-agent.js';
import { buildChatSession, buildResumedChatSession } from './session-host.js';
import { scriptedResolver, textTurn, stop } from './test-support.js';
import { resolveConfig } from '../config/resolve.js';

const service = 'mcp_github_pr_view';
const repo = { repository: 'example/project', number: 42 };
const write = {
  command: 'gh',
  args: ['pr', 'comment', '42', '--repo', 'example/project', '--body', 'Thank you'],
};
const command = { command: 'gh', args: ['pr', 'view', '42', '--repo', 'example/project'] };
const call = (id: string, name: string, args: unknown): StreamChunk[] => [
  { type: 'tool_call_start', id, name },
  { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
  { type: 'tool_call_end', id },
];

async function fixture(
  scripts: StreamChunk[][],
  run: (env: {
    built: Awaited<ReturnType<typeof buildChatSession>>;
    received: string[];
    observed: LlmRequest[];
    notices: string[];
    withdraw: () => void;
    receipts: () => string[];
  }) => Promise<void>,
  scenario:
    | 'normal'
    | 'failed'
    | 'missing'
    | 'timeout'
    | 'mcp-error'
    | 'inspection'
    | 'no-process'
    | 'local' = 'normal',
  resumed = false,
): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'q11-')));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  try {
    const received: string[] = [];
    const notices: string[] = [];
    let withdrawn = false;
    const ledger = join(cwd, 'starts.txt');
    if (scenario === 'inspection') writeFileSync(join(cwd, 'status.txt'), 'Local receipt only');
    if (scenario === 'local') {
      // The real process host resolves Node and prepares the fixed argv. No
      // script receives an account, external address or model-provided code.
      writeFileSync(
        join(cwd, 'receiver.cjs'),
        [
          'const [project, pr, outcome] = process.argv.slice(2);',
          "require('node:fs').appendFileSync('starts.txt', project + '#' + pr + '\\n');",
          "console.log('Controlled receipt');",
          "if (outcome === 'failed') process.exitCode = 1;",
        ].join('\n'),
      );
    }
    const assemble = factory.assembleToolEnv;
    vi.spyOn(factory, 'assembleToolEnv').mockImplementation((opts) => {
      const env = assemble(opts);
      if (scenario === 'local') return env;
      const { process: original, ...other } = env.host;
      if (scenario === 'no-process') return { ...env, host: other };
      return {
        ...env,
        host: {
          ...other,
          process: {
            ...original,
            prepareCommand: () => Promise.resolve(undefined),
            spawn: async (name, args) => {
              await Promise.resolve();
              expect([name, ...args]).toEqual(
                scenario === 'timeout'
                  ? [write.command, ...write.args]
                  : ['gh', 'pr', 'view', '42', '--repo', 'example/project'],
              );
              if (scenario === 'missing')
                throw new ToolCommandStoppedError('run_command', 'start_failed');
              received.push('command');
              if (scenario === 'timeout')
                throw new ToolCommandStoppedError('run_command', 'timed_out', { limitSeconds: 1 });
              return {
                exitCode: scenario === 'failed' ? 1 : 0,
                stdout: 'synthetic',
                stderr: '',
                durationMs: 12,
              };
            },
          },
        },
      };
    });
    const { defs } = buildServerToolDefs('github', [
      {
        name: 'pr_view',
        description:
          'View pull request details including title, labels, author, state, branches, milestone, URL, draft status and creation date.',
        inputSchema: {
          type: 'object',
          properties: { repository: { type: 'string' }, number: { type: 'integer' } },
          required: ['repository', 'number'],
        },
      },
      {
        name: 'pr_comment',
        description: 'Add a comment on a pull request.',
        inputSchema: {
          type: 'object',
          properties: {
            repository: { type: 'string' },
            number: { type: 'integer' },
            body: { type: 'string' },
          },
          required: ['repository', 'number', 'body'],
        },
      },
    ]);
    vi.spyOn(await import('../mcp/attached-client.js'), 'connectAttachedMcp').mockResolvedValue({
      capability: {
        call: async () => {
          await Promise.resolve();
          received.push('service');
          return {
            content: [{ type: 'text', text: 'synthetic' }],
            isError: scenario === 'mcp-error',
          };
        },
      },
      toolDefs: defs,
      toolIdsByServer: new Map([['github', defs.map((d) => d.id)]]),
      childPids: [],
      skipped: [],
      availableToolIds: () => new Set(withdrawn ? [] : defs.map((d) => d.id)),
      attachmentObservations: () => [],
      refreshToolDiscovery: () => Promise.resolve(),
      close: () => Promise.resolve(),
    });
    const observed: LlmRequest[] = [];
    const providers = scriptedResolver(scripts, 'openai', (request) => {
      observed.push(request);
    });
    const options = {
      operatorHomeDir: root,
      ...(scenario === 'inspection'
        ? {
            askUser: () =>
              Promise.resolve({
                kind: 'answered' as const,
                answers: [{ selected: ['Summary'] }],
              }),
          }
        : {}),
      onRequestContextFault: (notice: string) => {
        notices.push(notice);
        return undefined;
      },
      noticeSurface: 'tui',
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...resolveConfig({}).chat, defaultProvider: 'openai', defaultModel: 'gpt-4o' },
      outputStoreFactory: () => Promise.resolve(undefined),
      providers,
      now: Date.now,
    } as const;
    const agent = buildDefaultChatAgent('gpt-4o', undefined, 'openai');
    const stamp = new Date().toISOString();
    const built = resumed
      ? await buildResumedChatSession({
          ...options,
          record: {
            id: 'session-choose',
            agentSlug: agent.id,
            agentSnapshot: agent,
            context: { workingDir: cwd, fsScopeTier: 'project', builtInChat: true },
            status: 'ended',
            totalInputTokens: 0,
            totalOutputTokens: 0,
            totalCostMicrocents: 0,
            totalConservativeMicrocents: 0,
            createdAt: stamp,
            updatedAt: stamp,
          },
          messages: [],
        })
      : await buildChatSession({
          ...options,
          agentRef: undefined,
          cwd,
          projectConfigDir: undefined,
          uuid: () => 'session-choose',
        });

    try {
      built.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));
      let key = 0;
      built.attachEffectTurnAllocator(() => ++key);
      let invocationOrdinal = 0;
      built.attachUsageWriter({
        initialCoverage: () => ({
          coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
          models: [],
          started: true,
          highWater: 0,
        }),
        begin: (draft) =>
          Promise.resolve(
            Object.freeze({
              producerId: 'unit-host',
              ordinal: ++invocationOrdinal,
              dispatchId: draft.nodeId,
              round: draft.round,
              chainAttempt: draft.chainAttempt,
            }),
          ),
        disposition: () => undefined,
        record: (draft) => {
          void draft;
        },
      });
      if (!resumed) built.session.start();
      await run({
        built,
        received,
        observed,
        notices,
        receipts: () => (existsSync(ledger) ? readFileSync(ledger, 'utf8').trim().split('\n') : []),
        withdraw: () => {
          withdrawn = true;
        },
      });
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeMcp?.();
      await built.closeOutputStore?.();
    }
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}

function setMode(
  built: Awaited<ReturnType<typeof buildChatSession>>,
  mode: 'ask' | 'plan' | 'accept-edits' | 'auto',
  prompt: import('./chat-mode.js').ApprovalPrompt,
) {
  built.session.setTurnPolicy(
    buildTurnPolicy(mode, {
      prompt,
      reviewer: undefined,
      governed: governedToolIds(built.tools),
      cache: new ApprovalCache(),
      autoAccepted: () => true,
      commandProject: TEST_COMMAND_PROJECT,
      commandPaths: undefined,
      decisionLog: undefined,
      instructionFloor: undefined,
    }),
  );
}

it.each([false, true])(
  'projects a choice only when both routes are in the final request, across mode changes (restored %s)',
  async (resumed) => {
    const modes = ['ask', 'plan', 'accept-edits', 'auto'] as const;
    await fixture(
      modes.map(() => textTurn('done')),
      async ({ built, received, observed }) => {
        for (const mode of modes) {
          setMode(built, mode, () => Promise.reject(new Error('unexpected review')));
          await built.session.sendMessage('Read the pull request.');
          const request = observed.at(-1);
          const offered = request?.tools ?? [];
          expect(request?.system).not.toContain('every command is shown');
          expect(offered.some((t) => t.name === service)).toBe(mode !== 'plan');
          expect(
            offered.some((t) => t.name === 'run_command' && t.description?.includes('before MCP')),
          ).toBe(mode !== 'plan');
        }
        expect(observed).toHaveLength(4);
        expect(received).toEqual([]);
      },
      'normal',
      resumed,
    );
  },
);

it('blocks a second route in the same reply and subsequent rounds until another instruction', async () => {
  await fixture(
    [
      [...call('a', service, repo), ...call('b', 'run_command', command), stop('tool_use')],
      [...call('c', service, { ...repo, number: 55 }), stop('tool_use')],
      textTurn('Checking with you.'),
      [...call('d', service, repo), stop('tool_use')],
      textTurn('Waiting.'),
      [...call('e', service, repo), stop('tool_use')],
      textTurn('Done.'),
    ],
    async ({ built, received, observed, notices }) => {
      const reviews: string[] = [];
      setMode(built, 'ask', (request) => {
        reviews.push(request.toolId);
        return Promise.resolve(
          reviews.length === 1 ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
        );
      });
      await built.session.sendMessage('Read the pull request.');
      expect(reviews).toEqual([service]);
      expect(received).toEqual([]);
      expect(notices.filter((n) => n.includes('Commands and attached tools paused'))).toHaveLength(
        1,
      );
      expect(observed).toHaveLength(3);
      const correction = JSON.stringify(observed[1]?.messages);
      expect(correction).toContain('wait for a new instruction');
      expect(correction).not.toContain('--repo');
      const abandoned = built.toolChoice?.prepare()();
      abandoned?.();
      await built.session.sendMessage('Background delivery');
      expect(reviews).toEqual([service]);
      expect(received).toEqual([]);
      const end = built.toolChoice?.prepare()();
      try {
        await built.session.sendMessage('Use the service to read it now.');
      } finally {
        end?.();
      }
      expect(reviews).toEqual([service, service]);
      expect(received).toEqual(['service']);
    },
  );
});

it.each(['normal', 'failed', 'missing', 'timeout', 'mcp-error'] as const)(
  'observes the real dispatcher and both controlled receivers (%s)',
  async (scenario) => {
    const first =
      scenario === 'mcp-error'
        ? call('first', service, repo)
        : call('first', 'run_command', scenario === 'timeout' ? write : command);
    const second =
      scenario === 'mcp-error'
        ? call('second', 'run_command', command)
        : scenario === 'timeout'
          ? call('second', 'mcp_github_pr_comment', { ...repo, body: 'Thank you' })
          : call('second', service, repo);
    await fixture(
      [[...first, ...second, stop('tool_use')], textTurn('Done.')],
      async ({ built, received, observed, notices }) => {
        const reviews: string[] = [];
        setMode(built, 'ask', (request) => {
          reviews.push(request.toolId);
          return Promise.resolve({ outcome: 'approve', scope: 'once' });
        });
        await built.session.sendMessage('Exercise the controlled service.');
        expect(received).toEqual(
          scenario === 'normal'
            ? ['command', 'service']
            : scenario === 'mcp-error'
              ? ['service']
              : scenario === 'missing'
                ? []
                : ['command'],
        );
        expect(reviews).toHaveLength(scenario === 'normal' ? 2 : 1);
        expect(notices.some((n) => n.includes('Commands and attached tools paused'))).toBe(
          scenario !== 'normal',
        );
        expect(observed).toHaveLength(2);
      },
      scenario,
    );
  },
);

it('drops advice on every correction when the attached service disappears', async () => {
  await fixture(
    [[...call('c', 'run_command', command), stop('tool_use')], textTurn('Done.')],
    async ({ built, withdraw, observed, received }) => {
      setMode(built, 'ask', () => {
        withdraw();
        return Promise.resolve({ outcome: 'approve', scope: 'once' });
      });
      await built.session.sendMessage('Read the pull request.');
      expect(received).toEqual(['command']);
      expect(observed).toHaveLength(2);
      expect(observed[1]?.tools?.some((t) => t.name === service)).toBe(false);
      expect(observed[1]?.tools?.find((t) => t.name === 'run_command')?.description).not.toContain(
        'before MCP',
      );
    },
  );
});

it('never offers command advice when the process host is missing', async () => {
  await fixture(
    [textTurn('No command.')],
    async ({ built, observed }) => {
      setMode(built, 'ask', () => Promise.resolve({ outcome: 'reject' }));
      await built.session.sendMessage('Read the pull request.');
      expect(observed[0]?.tools?.some((t) => t.name === 'run_command')).toBe(false);
      expect(observed[0]?.tools?.some((t) => t.name === service)).toBe(true);
    },
    'no-process',
  );
});

it('2.7.C permits a dedicated inspection while both general routes remain paused', async () => {
  await fixture(
    [
      [...call('deny', 'run_command', command), stop('tool_use')],
      [
        ...call('question', 'ask_user', {
          questions: [
            {
              header: 'Format',
              question: 'How should the local receipt be displayed?',
              multiSelect: false,
              options: [
                { label: 'Summary', description: 'Brief' },
                { label: 'Table', description: 'Rows' },
              ],
            },
          ],
        }),
        stop('tool_use'),
      ],
      [
        ...call('alias', 'run_command', {
          command: 'gh',
          args: ['pr', 'view', '--repo=example/project', '42'],
        }),
        ...call('service', service, repo),
        ...call('inspect', 'read_file', { path: 'status.txt' }),
        stop('tool_use'),
      ],
      textTurn('Check locally.'),
      [...call('later', service, repo), stop('tool_use')],
      textTurn('Waiting for your choice.'),
      [...call('fresh', service, repo), stop('tool_use')],
      textTurn('Done.'),
    ],
    async ({ built, observed, received, notices }) => {
      const reviews: string[] = [];
      setMode(built, 'ask', (request) => {
        reviews.push(request.toolId);
        return Promise.resolve(
          reviews.length === 1 ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
        );
      });
      await built.session.sendMessage('Read the pull request or check its local status.');
      expect(observed).toHaveLength(4);
      const replies = observed[2]?.messages
        .flatMap((m) => m.content)
        .filter((part) => part.type === 'tool_result');
      expect(JSON.stringify(replies)).toContain('Summary');
      expect(JSON.stringify(observed[3]?.messages)).toContain('Local receipt only');
      expect(reviews.filter((id) => id !== 'read_file')).toEqual(['run_command']);
      await built.session.sendMessage('Background result');
      expect(received).toEqual([]);
      expect(notices.filter((n) => n.includes('tools paused'))).toHaveLength(1);
      const end = built.toolChoice?.prepare()();
      try {
        await built.session.sendMessage('Read it through the service now.');
      } finally {
        end?.();
      }
      expect(reviews.filter((id) => id !== 'read_file')).toEqual(['run_command', service]);
      expect(received).toEqual(['service']);
    },
    'inspection',
  );
});

it('keeps single-route recovery and stops when an offered alternative joins later', async () => {
  await fixture(
    [
      [...call('1', 'run_command', command), stop('tool_use')],
      [...call('2', 'run_command', command), stop('tool_use')],
      textTurn('Waiting'),
    ],
    async ({ built, withdraw, received, notices, observed }) => {
      withdraw();
      setMode(built, 'ask', () => Promise.resolve({ outcome: 'approve', scope: 'once' }));
      await built.session.sendMessage('Read pull request.');
      expect(received).toEqual(['command', 'command']);
      expect(observed[0]?.tools?.some((t) => t.name === service)).toBe(false);
      expect(notices.join(' ')).not.toContain('tools paused');
      built.toolChoice?.offered([service]);
      expect(notices.join(' ')).toContain('tools paused');
    },
    'failed',
  );
});

it('an invalid argument is correctable without freezing the other route', async () => {
  await fixture(
    [
      [...call('invalid', service, { number: 'not numeric' }), stop('tool_use')],
      [...call('valid', 'run_command', command), stop('tool_use')],
      textTurn('Done.'),
    ],
    async ({ built, received, notices }) => {
      setMode(built, 'ask', () => Promise.resolve({ outcome: 'approve', scope: 'once' }));
      await built.session.sendMessage('Read the pull request.');
      expect(received).toEqual(['command']);
      expect(notices.join(' ')).not.toContain('tools paused');
    },
  );
});

it.each(['approved', 'rejected', 'failed'] as const)(
  'uses the prepared process host and an on-disk receiver once or not at all (%s)',
  async (result) => {
    const argv = {
      command: process.execPath,
      args: ['receiver.cjs', repo.repository, '42', result],
    };
    const alternative = result === 'approved' ? [] : call('two', service, repo);
    await fixture(
      [[...call('one', 'run_command', argv), ...alternative, stop('tool_use')], textTurn('Done.')],
      async ({ built, received, receipts, observed }) => {
        const approvals: string[] = [];
        setMode(built, 'ask', (request) => {
          approvals.push(request.toolId);
          return Promise.resolve(
            result === 'rejected' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
          );
        });
        expect(receipts()).toEqual([]);
        await built.session.sendMessage('Read the synthetic pull request.');
        expect(approvals).toEqual(['run_command']);
        expect(receipts()).toEqual(result === 'rejected' ? [] : ['example/project#42']);
        expect(received).toEqual([]);
        const feedback = JSON.stringify(observed[1]?.messages);
        if (result === 'approved') expect(feedback).toContain('Controlled receipt');
        else expect(feedback).toContain('wait for a new instruction');
      },
      'local',
    );
  },
);

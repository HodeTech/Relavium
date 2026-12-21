import { mkdir, rename, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUILTIN_TOOLS,
  createInMemoryEffectJournal,
  createToolRegistry,
  type ToolLiveEvent,
} from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalCache, buildTurnPolicy } from '../../../chat/chat-mode.js';
import { createNodeProcessCapability } from '../process.js';

describe('command access at the live registry boundary', () => {
  let root: string;
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-isolation-')));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it.each(['auto', 'ask', 'accept-edits', 'plan'] as const)(
    'separates %s from the environment',
    async (mode) => {
      for (const commandIsolation of ['standard', 'protected', 'isolated'] as const) {
        const registry = createToolRegistry({
          tools: BUILTIN_TOOLS,
          host: { process: createNodeProcessCapability({ workspaceDir: root, commandIsolation }) },
        });
        for (const allow of [true, false]) {
          const events: ToolLiveEvent[] = [];
          const approval = buildTurnPolicy(mode, {
            governed: new Set(['run_command']),
            autoAccepted: () => true,
            cache: new ApprovalCache(),
            commandProject: { workRoot: root, authorisedRoots: [root], tempDir: undefined },
            commandPaths: undefined,
            decisionLog: undefined,
            reviewer: undefined,
            instructionFloor: undefined,
            prompt: (_request, _canCache, _signal, _live, _facts, presentation) => {
              if (mode !== 'plan') expect(_facts?.access).toBe('local');
              presentation?.onShown();
              return Promise.resolve(
                allow ? { outcome: 'approve', scope: 'once' } : { outcome: 'reject' },
              );
            },
          });
          const effects = createInMemoryEffectJournal({
            kind: 'run',
            runId: 'r',
            nodeId: 'n1',
            attempt: 1,
          });
          const result = registry.dispatch(
            {
              type: 'tool_call',
              id: 'c',
              name: 'run_command',
              args: { command: 'node', args: ['--version'] },
            },
            {
              nodeId: 'n1',
              grantedToolIds: new Set(['run_command']),
              config: {},
              toolPolicy: { allowedCommands: [] },
              fsScope: 'sandboxed',
              gateApproved: false,
              effects,
              effectSlot: 0,
              approval,
              onToolLiveEvent: (e) => events.push(e),
            },
          );
          const start =
            mode !== 'plan' &&
            commandIsolation !== 'isolated' &&
            ((mode === 'auto' && commandIsolation === 'standard') || allow);
          if (start) await expect(result).resolves.toMatchObject({ output: { exitCode: 0 } });
          else await expect(result).rejects.toMatchObject({ code: 'tool_denied' });
          const last = events.at(-1);
          if (start)
            expect(last).toMatchObject({
              phase: 'completed',
              commandExecution: { route: 'local', exitCode: 0 },
            });
          else if (mode !== 'plan' && commandIsolation === 'isolated')
            expect(last).toMatchObject({
              phase: 'completed',
              commandExecution: { route: 'blocked' },
            });
          else expect(last).not.toHaveProperty('commandExecution');
        }
      }
    },
    30000,
  );

  it.each(['protected', 'isolated'] as const)(
    'leaves a refused %s workflow slot free on resume',
    async (commandIsolation) => {
      const registry = createToolRegistry({
        tools: BUILTIN_TOOLS,
        host: { process: createNodeProcessCapability({ workspaceDir: root, commandIsolation }) },
      });
      const effects = createInMemoryEffectJournal({
        kind: 'run',
        runId: 'r',
        nodeId: 'n1',
        attempt: 1,
      });
      for (const id of ['first', 'resumed']) {
        await expect(
          registry.dispatch(
            {
              type: 'tool_call',
              id,
              name: 'run_command',
              args: { command: 'node', args: ['--version'] },
            },
            {
              nodeId: 'n1',
              grantedToolIds: new Set(['run_command']),
              config: {},
              toolPolicy: { allowedCommands: ['node --version'] },
              fsScope: 'sandboxed',
              gateApproved: false,
              effects,
              effectSlot: 0,
            },
          ),
        ).rejects.toMatchObject({ code: 'tool_denied', refusedBeforeLaunch: true });
      }
    },
  );

  it('does not leave a stale working directory refusal in the effect journal', async () => {
    const workspace = join(root, 'project');
    await mkdir(workspace);
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: {
        process: createNodeProcessCapability({
          workspaceDir: workspace,
          commandIsolation: 'protected',
        }),
      },
    });
    const effects = createInMemoryEffectJournal({
      kind: 'run',
      runId: 'r',
      nodeId: 'n1',
      attempt: 1,
    });
    for (const id of ['first', 'resumed']) {
      const events: ToolLiveEvent[] = [];
      await expect(
        registry.dispatch(
          {
            type: 'tool_call',
            id,
            name: 'run_command',
            args: { command: 'node', args: ['--version'] },
          },
          {
            nodeId: 'n1',
            grantedToolIds: new Set(['run_command']),
            config: {},
            toolPolicy: { allowedCommands: ['node --version'] },
            fsScope: 'sandboxed',
            gateApproved: false,
            effects,
            effectSlot: 0,
            onToolLiveEvent: (e) => events.push(e),
            approval: {
              confirm: async (request) => {
                const binding = request.preparedCommand?.isolation?.binding;
                if (!binding) throw new Error('missing local review');
                await rename(workspace, join(root, id));
                await mkdir(workspace);
                return {
                  outcome: 'approve',
                  commandDisposition: { kind: 'release', localReview: binding },
                };
              },
            },
          },
        ),
      ).rejects.toMatchObject({ code: 'tool_denied', refusedBeforeLaunch: true });
      expect(events.at(-1)).toMatchObject({ commandExecution: { route: 'blocked' } });
    }
  });
});

import { createCliInvocation } from '../process/invocation.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createInMemoryHost,
  parseWorkflow,
  type McpCapability,
  type RunHandle,
} from '@relavium/core';
import { createProfiledProvider, estimateResolvedNextCost, type LlmRequest } from '@relavium/llm';
import type { RunEvent } from '@relavium/shared';
import {
  ProviderDefinitionV1Schema,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';
import {
  createClient,
  createRunHistoryStore,
  createRunLeasePort,
  runMigrations,
} from '@relavium/db';
import { buildServerToolDefs } from '@relavium/mcp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildEngine } from './build-engine.js';
import { createCliHost } from './host.js';
import { createHistoryCheckpointer } from './checkpointer.js';
import { scriptedResolver, textTurn, toolUseTurn, stop } from '../chat/test-support.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';

describe('buildEngine configured output fallback (ADR-0101)', () => {
  it.each([undefined, 17])(
    'binds the fallback into real workflow admission without inventing a wire cap (%s)',
    async (maxTokensEstimate) => {
      const model = 'gpt-5.4-mini';
      const low = estimateResolvedNextCost(model, 100, 17);
      const high = estimateResolvedNextCost(model, 100, 4096);
      const cap = Math.round((low + high) / 2);
      const requests: LlmRequest[] = [];
      const resolver = scriptedResolver([textTurn('done')], 'openai');
      const p = resolver.resolveProvider('openai');
      if (p === undefined) throw new Error('missing provider');
      const engine = await buildEngine({
        host: createInMemoryHost(),
        ...(maxTokensEstimate === undefined ? {} : { maxTokensEstimate }),
        providers: {
          ...resolver,
          resolveProvider: (id) =>
            id === 'openai'
              ? {
                  ...p,
                  stream: (request, key) => {
                    requests.push(request);
                    return p.stream(request, key);
                  },
                }
              : undefined,
        },
      });
      const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: configured-admission
  budget: { max_cost_microcents: ${cap}, on_exceed: fail }
  agents:
    - { id: worker, model: ${model}, provider: openai, system_prompt: inspect }
  nodes:
    - { id: start, type: input }
    - { id: work, type: agent, agent_ref: worker, prompt_template: go }
    - { id: out, type: output }
  edges:
    - { from: start, to: work }
    - { from: work, to: out }
`);
      const handle = engine.start({ workflow });
      const events: RunEvent[] = [];
      for await (const event of handle.events) events.push(event);
      expect(requests).toHaveLength(maxTokensEstimate === undefined ? 0 : 1);
      expect(events.some((event) => event.type === 'run:completed')).toBe(
        maxTokensEstimate !== undefined,
      );
      expect(events.some((event) => event.type === 'run:failed')).toBe(
        maxTokensEstimate === undefined,
      );
      if (maxTokensEstimate !== undefined) expect(requests[0]?.maxTokens).toBeUndefined();
    },
  );
});

describe('buildEngine reviewed workflow effort', () => {
  it.each([true, false])(
    'uses the bound portable model tier when independently admitted (%s)',
    async (qualified) => {
      const model = 'fixture/qualified-model';
      const definition = ProviderDefinitionV1Schema.parse({
        schema_version: 1,
        id: 'workflow-fixture',
        name: 'Workflow fixture',
        protocol: 'openai-chat',
        base_url: 'https://workflow.example.test/api',
        auth: { mode: 'bearer' },
        compat: { reasoning_control: 'openai-effort' },
      });
      const profile = resolveProviderProfile(definition, 'default', model);
      if (profile === undefined) throw new Error('Missing fixture profile.');
      const deployment = {
        provider: definition.id,
        model,
        route: 'default',
        routeKey: 'a'.repeat(64),
      };
      const frames = [
        {
          id: 'fixture-stream',
          model,
          choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }],
        },
        {
          id: 'fixture-stream',
          model,
          choices: [],
          usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 },
        },
      ];
      const sent: string[] = [];
      const provider = createProfiledProvider({
        id: definition.id,
        model,
        baseUrl: definition.base_url,
        profile,
        credentialMode: 'none',
        support: { ...CHAT_TEXT_CAPABILITY_FLAGS, reasoning: true },
        effortValues: { high: 'high' },
        outputLimit: 128,
        fetch: (_url, init) => {
          if (typeof init?.body !== 'string') throw new Error('Missing fixture request.');
          sent.push(init.body);
          return Promise.resolve(
            new Response(
              frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') +
                'data: [DONE]\n\n',
              { headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        },
      });
      if (provider === undefined) throw new Error('Missing fixture route.');
      const inspectModelDeployment = vi.fn(() => deployment);
      const inspectModelEffort = vi.fn(() => (qualified ? (['high'] as const) : []));
      const notice = vi.fn();
      const engine = await buildEngine({
        host: createInMemoryHost(),
        noticeSurface: 'shell',
        onEffortWithheld: notice,
        providers: {
          resolveProvider: (id, requested) =>
            id === definition.id && requested === model ? provider : undefined,
          keyFor: () => '',
          inspectModelDeployment,
          inspectModelEffort,
        },
      });
      const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: effort-qualification
  agents:
    - { id: worker, model: base, provider: ${definition.id}, system_prompt: inspect, reasoning_effort: high }
  nodes:
    - { id: work, type: agent, agent_ref: worker, model: ${model}, prompt_template: go }
    - { id: out, type: output }
  edges:
    - { from: work, to: out }
`);
      const handle = engine.start({ workflow });
      const events: RunEvent[] = [];
      for await (const event of handle.events) events.push(event);
      expect(inspectModelDeployment).toHaveBeenCalledExactlyOnceWith(definition.id, model);
      expect(inspectModelEffort).toHaveBeenCalledExactlyOnceWith(deployment);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.includes('"reasoning_effort":"high"')).toBe(qualified);
      expect(notice).toHaveBeenCalledTimes(qualified ? 0 : 1);
      expect(events.filter(({ type }) => type === 'node:failed')).toEqual([]);
      expect(events.at(-1)?.type).toBe('run:completed');
    },
  );
});

/**
 * Wiring-level coverage for the 2.S media deps `buildEngine` threads into `AgentRunnerDeps`
 * (`resolveMediaSurface` / `resolveForEgress` / `mediaCostEstimate`). The DEEP generative routing
 * behavior — a `'generative'` surface routing an agent node to `generateMedia`, the de-inline to a
 * handle, and the per-modality cost addend — is exercised at the engine level in
 * `packages/core/src/engine/agent-runner.test.ts`; the full `relavium run` end-to-end is the 2.S
 * acceptance fixture (the run-path caller wiring). Here we assert the assembler accepts + binds the deps.
 */
describe('buildEngine media wiring (2.S)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const c of cleanups.splice(0)) c();
  });

  it('binds the media deps when a media host + routing/cost options are given (resolveForEgress ← host CAS)', async () => {
    const casRoot = mkdtempSync(join(tmpdir(), 'relavium-cas-'));
    const client = createClient(':memory:');
    cleanups.push(
      () => client.sqlite.close(),
      () => rmSync(casRoot, { recursive: true, force: true }),
    );
    runMigrations(client.db);
    const host = createCliHost(undefined, { media: { casRoot, referenceDb: client.db } });
    // The media deps thread through without error; `resolveForEgress` binds to the single `host.mediaStore`
    // CAS (one store backs both the de-inline and the failover re-materialization, ADR-0042).
    const engine = await buildEngine({
      host,
      resolveMediaSurface: () => 'generative',
      mediaCostEstimate: { image: 1 },
    });
    expect(engine).toBeDefined();
  });

  it('builds a text-only engine when no media options/host are given (the deps stay absent, no throw)', async () => {
    const engine = await buildEngine();
    expect(engine).toBeDefined();
  });
});

/**
 * Wiring-level coverage for the 2.R `options.mcp` arm (composes the discovered ToolDefs into the registry +
 * `AgentRunnerDeps.tools` and the `McpCapability` onto `ToolHost.mcp`). Note the registry `tools` and
 * `AgentRunnerDeps.tools` are assembled from the SAME `tools` const, so they cannot structurally diverge. The
 * deep behavior — a granted MCP tool surfacing to the LLM and routing a `tools/call` — is the `relavium run`
 * acceptance e2e (`commands/run.test.ts`); here we assert the assembler accepts + binds the option without throw.
 */
describe('buildEngine MCP wiring (2.R)', () => {
  it('accepts the mcp option (discovered ToolDefs + capability) and binds without throwing', async () => {
    const { defs } = buildServerToolDefs('fs', [{ name: 'read', inputSchema: { type: 'object' } }]);
    const capability: McpCapability = {
      call: () => Promise.resolve({ content: [], isError: false }),
    };
    const engine = await buildEngine({ mcp: { toolDefs: defs, capability } });
    expect(engine).toBeDefined();
  });

  it('actually COMPOSES the discovered ToolDefs into the registry — a duplicate id is rejected (proves the option is not ignored)', async () => {
    // WorkflowEngine is opaque (private fields), so observe the wiring indirectly: createToolRegistry throws on a
    // duplicate tool id, and the mcp toolDefs reach it ONLY if `options.mcp` is honored. Passing the SAME def
    // twice therefore MUST reject — if the option were silently dropped, this would build cleanly.
    const { defs } = buildServerToolDefs('fs', [{ name: 'read', inputSchema: { type: 'object' } }]);
    const capability: McpCapability = {
      call: () => Promise.resolve({ content: [], isError: false }),
    };
    await expect(
      buildEngine({ mcp: { toolDefs: [...defs, ...defs], capability } }),
    ).rejects.toThrow(/duplicate tool id/);
  });

  it('keeps the mcp toolDefs in the registry when toolEnv is ALSO set (the mcp option is not dropped, ADR-0055)', async () => {
    // The prior bug REPLACED the host with `{ mcp }`, dropping a sibling fs/process arm. The duplicate-id
    // rejection firing here proves the mcp toolDefs reach the SAME registry when `toolEnv` is also present (the
    // mcp option is not silently dropped). It does NOT prove the fs/process ARMS survive at dispatch time —
    // WorkflowEngine is opaque to its host. That end-to-end host-merge proof lives in session-host.test.ts
    // ("MERGE-not-replace: a session with MCP keeps the fs arm too"), which dispatches read_file via host.fs AND
    // an MCP tool via host.mcp in one session and asserts both succeed.
    const { defs } = buildServerToolDefs('fs', [{ name: 'read', inputSchema: { type: 'object' } }]);
    const capability: McpCapability = {
      call: () => Promise.resolve({ content: [], isError: false }),
    };
    const toolEnv = { workspaceDir: tmpdir(), fsScopeTier: 'sandboxed' as const };
    await expect(
      buildEngine({ toolEnv, mcp: { toolDefs: defs, capability } }),
    ).resolves.toBeDefined();
    await expect(
      buildEngine({ toolEnv, mcp: { toolDefs: [...defs, ...defs], capability } }),
    ).rejects.toThrow(/duplicate tool id/);
  });
});

describe('native SQLite parallel gate handoff', () => {
  it.each([false, true])(
    'a fresh owner can immediately reject a parked parallel budget gate (ordinary=%s)',
    async (ordinary) => {
      const client = createClient(':memory:');
      runMigrations(client.db);
      const model = 'gpt-5.4-mini';
      const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: parallel-pause-ownership
  budget: {max_cost_microcents: 1, on_exceed: pause_for_approval, strict_cost_cap: true}
  agents:
    - {id: worker, model: ${model}, provider: openai, system_prompt: inspect}
  nodes:
    - {id: first, type: agent, agent_ref: worker, prompt_template: hello, max_tokens: 64}
    - {id: second, type: agent, agent_ref: worker, prompt_template: hello, max_tokens: 64}
${ordinary ? '    - {id: ordinary, type: human_gate, gate_type: approval}\n' : ''}    - {id: out, type: output}
  edges:
    - {from: first, to: out}
    - {from: second, to: out}
${ordinary ? '    - {from: ordinary, to: out}\n' : ''}`);
      const store = createRunHistoryStore(client.db, {
        uuid: randomUUID,
        now: Date.now,
        workflow: {
          slug: workflow.workflow.id,
          name: workflow.workflow.id,
          definitionJson: JSON.stringify(workflow),
        },
      });
      const leases = createRunLeasePort(store);
      let keys = 0;
      let calls = 0;
      const resolver = scriptedResolver([textTurn('unused')], 'openai');
      const provider = resolver.resolveProvider('openai');
      if (provider === undefined) throw new Error('missing provider');
      const providers = {
        ...resolver,
        keyFor: () => {
          keys++;
          return 'offline-key';
        },
        resolveProvider: () => ({
          ...provider,
          stream: (...args: Parameters<typeof provider.stream>) => {
            calls++;
            return provider.stream(...args);
          },
        }),
      };
      const original = await buildEngine({
        host: createCliHost(store, { runLeases: leases }),
        providers,
      });
      const handle = original.start({ workflow });
      let resumed: RunHandle | undefined;
      let gateId: string | undefined;
      let companions = 0;
      let reachedPause = () => {};
      const paused = new Promise<void>((resolve) => {
        reachedPause = resolve;
      });
      const drained = (async () => {
        for await (const event of handle.events) {
          if (
            event.type === 'budget:authorization' &&
            event.authorization.state === 'paused' &&
            gateId === undefined
          )
            gateId = event.gateId;
          if (event.type === 'human_gate:paused') companions++;
          if (event.type === 'run:paused') reachedPause();
        }
      })();
      try {
        await paused;
        expect(companions).toBe(ordinary ? 3 : 2);
        if (gateId === undefined) throw new Error('missing actual frozen gate');
        expect(await handle.depart()).toEqual({
          kind: 'detached',
          moneyDurability: 'durable',
          effectNeedsAttention: false,
        });
        await drained;
        expect(await leases.read(handle.runId)).toBeUndefined();
        const fresh = await buildEngine({
          host: createCliHost(store, {
            runLeases: leases,
            checkpointer: createHistoryCheckpointer(store),
          }),
          providers,
        });
        resumed = await fresh.resumeFromCheckpoint({
          runId: handle.runId,
          workflow,
          gateId,
          decision: { decision: 'rejected', decidedBy: 'offline' },
        });
        const events: RunEvent[] = [];
        for await (const event of resumed.events) events.push(event);
        expect((await resumed.depart()).kind).toBe('closed');
        expect(events.at(-1)).toMatchObject({
          type: 'run:failed',
          error: { code: 'budget_exceeded' },
        });
        expect(resumed.durability()).toBe('durable');
        expect(keys).toBe(0);
        expect(calls).toBe(0);
        expect(await leases.read(handle.runId)).toBeUndefined();
      } finally {
        handle.cancel();
        await drained;
        await handle.depart();
        if (resumed !== undefined) {
          resumed.cancel();
          await resumed.depart();
        }
        client.sqlite.close();
      }
    },
  );
});

describe('buildEngine native factory forwarding', () => {
  it('registers an actual workflow tool process in the original invocation', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'relavium-engine-native-'));
    const invocation = createCliInvocation();
    const nativeProcesses = nativeProcessesForInvocation(invocation);
    const register = vi.spyOn(invocation.registry, 'register');
    try {
      execFileSync('git', ['init', '-q'], { cwd });
      const engine = await buildEngine({
        host: createInMemoryHost(),
        providers: scriptedResolver([toolUseTurn('c1', 'git_status'), textTurn('clean')]),
        toolEnv: {
          workspaceDir: cwd,
          fsScopeTier: 'project',
          ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
        },
      });
      expect(invocation.registry.activeOwners).toBe(0);
      const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: native-tool
  agents:
    - {id: worker, model: claude-sonnet-4-6, provider: anthropic, system_prompt: inspect, tools: [git_status]}
  nodes:
    - {id: work, type: agent, agent_ref: worker, prompt_template: inspect}
    - {id: out, type: output}
  edges:
    - {from: work, to: out}
`);
      const events: RunEvent[] = [];
      for await (const event of engine.start({ workflow }).events) events.push(event);
      const toolResult = events.find((event) => event.type === 'agent:tool_result');
      expect(toolResult).toMatchObject({ toolId: 'git_status', success: true });
      expect(
        toolResult?.type === 'agent:tool_result' ? toolResult.outputSummary : undefined,
      ).toContain('"exitCode":0');
      expect(events.at(-1)?.type).toBe('run:completed');
      expect(register, 'NATIVE_WORKFLOW_FACTORY_FORWARDING').toHaveBeenCalledWith(
        expect.objectContaining({
          kind: process.platform === 'win32' ? 'windows-live-root' : 'native-group',
        }),
      );
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(0));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('buildEngine private filesystem home forwarding', () => {
  it.each([false, true])(
    'actual read-only file call requires and receives explicit home (%s)',
    async (present) => {
      const workspace = mkdtempSync(join(tmpdir(), 'relavium-engine-fs-home-'));
      const home = mkdtempSync(join(tmpdir(), 'relavium-engine-operator-home-'));
      try {
        writeFileSync(join(workspace, 'source.txt'), 'operator-home-forwarding-canary');
        const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: private-home-read
  agents:
    - {id: worker, model: claude-sonnet-4-6, provider: anthropic, system_prompt: read, tools: [read_file]}
  nodes:
    - {id: work, type: agent, agent_ref: worker, prompt_template: read}
  edges: []
`);
        const providers = scriptedResolver([
          [
            { type: 'tool_call_start', id: 'source', name: 'read_file' },
            { type: 'tool_call_delta', id: 'source', argsJsonDelta: '{"path":"source.txt"}' },
            { type: 'tool_call_end', id: 'source' },
            stop('tool_use'),
          ],
          textTurn('done'),
        ]);
        const engine = await buildEngine({
          host: createInMemoryHost(),
          providers,
          toolEnv: {
            workspaceDir: workspace,
            fsScopeTier: 'sandboxed',
            ...(present ? { operatorHomeDir: home } : {}),
          },
        });
        const handle = engine.start({ workflow });
        const events: RunEvent[] = [];
        for await (const event of handle.events) events.push(event);
        await handle.depart();
        expect(events.at(-1)?.type).toBe(present ? 'run:completed' : 'run:failed');
        const results = events.filter((event) => event.type === 'agent:tool_result');
        if (present) {
          const readResult = results.find((event) => event.toolId === 'read_file');
          expect(readResult?.success).toBe(true);
          expect(readResult?.outputSummary).toContain('operator-home-forwarding-canary');
        } else expect(JSON.stringify(results)).not.toContain('operator-home-forwarding-canary');
        expect(JSON.stringify(events)).not.toContain(home);
      } finally {
        rmSync(workspace, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
});

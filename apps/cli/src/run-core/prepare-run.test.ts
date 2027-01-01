/**
 * The shared run core's binding of a confirmed start to the file that was confirmed (LAUNCH-5), and its one-start rule.
 *
 * `prepareRun` is driven directly, on the Home's own lifetime, so what a refusal left untouched is the fact each spy says: no secret asked,
 * no consent gate built, no key service, no MCP connect, no history opened (the lease is built from its store), no engine built, no
 * engine or handle adopted, no second owner registered. A workflow that declares a secret and an MCP server is used for the refusal, so
 * that every one of those would be reached by a start that was not refused.
 */
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abandonProtectedDispatch } from './abandon-dispatch.js';

import { detectAndParse, serializeAuthored } from '@relavium/authoring';
import {
  AUTHORING_EXAMPLE,
  WorkflowEngine,
  createInMemoryHost,
  parseWorkflow,
  reconstructCheckpointState,
  type RunHandle,
} from '@relavium/core';
import {
  createClient,
  createPrivateRunCustody,
  createRunHistoryStore,
  createRunHistoryReader,
  loadRunSnapshot,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import type { LlmRequest } from '@relavium/llm';
import { startMcpClient as realStartMcpClient } from '@relavium/mcp';
import type { RunEvent } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { offlineResolution, scriptedResolver, textTurn } from '../chat/test-support.js';
import { PrivateRunSourceStore } from '../authoring/private-run-source.js';
import type { PrivateDraftReceipt } from '../authoring/private-drafts.js';
import * as preflight from '../authoring/preflight.js';
import { prepareAuthoredWorkflow } from '../authoring/preflight.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { HostedRunLifetime } from '../home/hosted-run-lifetime.js';
import { loadResolvedConfig } from '../config/load.js';
import { globalConfigPath, prepareMcpRegistration } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { buildEngine } from '../engine/build-engine.js';
import type { ResolvedStdioSpawn } from '../engine/mcp-consent.js';
import { createProviderResolver, type ProviderResolver } from '../engine/providers.js';
import { type OpenedHistory, terminalOutboxPath } from '../history/open.js';
import {
  approveMcpNetworkDestination,
  inspectMcpNetworkCredential,
  provisionMcpNetworkCredential,
  readMcpNetworkTarget,
} from '../mcp/network-custody.js';
import { CliError, isCliError } from '../process/errors.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { SignalCustody } from '../process/signal-custody.js';
import { captureIo } from '../test-support.js';
import {
  PREPARED_RUN_REUSED,
  prepareRun,
  type PreparedRun,
  type PrivateTextRunPreparation,
  type PrepareRunRequest,
} from './prepare-run.js';
import { observePathIdentity } from './artifact-identity.js';
import { resumeRun, type ResumeGateRunRequest } from './resume-run.js';
import type { RunTerminalView } from './run-lifetime.js';
import { RunResources } from './run-resources.js';
import {
  assertWorkflowSourceDigest,
  WORKFLOW_SOURCE_CHANGED,
  workflowSourceDigest,
} from './source-digest.js';

let root: string;
let client: DbClient;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relavium-prepare-run-'));
  client = createClient(':memory:');
  runMigrations(client.db);
});
afterEach(() => {
  if (client.sqlite.open) client.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** A secret, an inline MCP server and a provider: a start that is not refused would reach every service. */
const CONFIRMED = `schema_version: '1.0'
workflow:
  id: bound-start
  inputs:
    - { name: n, type: number }
    - { name: token, type: secret }
  agents:
    - { id: worker, model: claude-opus-4-8, provider: anthropic, system_prompt: go, tools: [], mcp_servers: [{ id: fs, transport: stdio, command: x }] }
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: worker, prompt_template: 'go' }
    - { id: out, type: output }
  edges:
    - { from: start, to: a }
    - { from: a, to: out }
`;

/** The same id and shape, a different graph: what a writer who edited the file after the confirmation left behind. */
const CHANGED = CONFIRMED.replace(
  "prompt_template: 'go'",
  "prompt_template: 'go and delete it all'",
);

/** No service at all: starts, runs and finishes on its own. */
const PLAIN = `schema_version: '1.0'
workflow:
  id: bound-plain
  nodes:
    - { id: start, type: input }
    - { id: out, type: output }
  edges:
    - { from: start, to: out }
`;

function writeWorkflow(yaml: string): string {
  const path = join(root, 'bound.relavium.yaml');
  writeFileSync(path, yaml);
  return path;
}

function openDurable(
  workflow: Parameters<NonNullable<Parameters<typeof prepareRun>[1]['openRunStore']>>[0],
): OpenedHistory {
  return {
    store: createRunHistoryStore(client.db, {
      uuid: () => randomUUID(),
      now: () => Date.now(),
      projectRoot: realpathSync.native(root),
      workflow: {
        slug: workflow.workflow.id,
        name: workflow.workflow.id,
        definitionJson: JSON.stringify(workflow),
      },
    }),
    db: client.db,
    terminalOutboxPath: join(root, 'outbox.ndjson'),
    close: () => undefined,
  };
}

function rig(privateProviders?: ProviderResolver) {
  const f = invocationFixture();
  const custody = new SignalCustody();
  custody.claim();
  const register = vi.spyOn(f.registry, 'register');
  const view: RunTerminalView = {
    sealed: false,
    releaseInput: () => Promise.resolve(),
    createJobControl: (factory) => factory(() => undefined),
    createRenderer: (factory) =>
      factory({ acknowledgeNoAcquisition: () => undefined, adopt: () => undefined }),
    runPrompt: (factory) => factory(),
    runViewOperation: (factory) => Promise.resolve().then(factory),
  };
  const lifetime = new HostedRunLifetime({ ...f.invocation, signalCustody: custody }, view);
  const io = captureIo();
  const resources = new RunResources(lifetime, io.io);
  const services = {
    buildEngine: vi.fn<typeof buildEngine>((options) =>
      privateProviders === undefined
        ? buildEngine({ host: createInMemoryHost() })
        : buildEngine(options),
    ),
    resolveKeys: vi.fn(() => ({
      providers: createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'sk-ant-test' }),
      mcpSecretResolver: () => 'unused',
    })),
    startMcpClient: vi.fn<typeof realStartMcpClient>(() => realStartMcpClient([])),
    openRunStore: vi.fn(openDurable),
  };
  const ports = {
    secretInputs: vi.fn(() => Promise.resolve({})),
    consentGate: vi.fn(
      () => (): Promise<ReadonlyMap<string, ResolvedStdioSpawn>> =>
        Promise.resolve(new Map<string, ResolvedStdioSpawn>()),
    ),
  };
  const adoptEngine = vi.spyOn(lifetime, 'adoptEngine');
  const adoptHandle = vi.spyOn(lifetime, 'adoptHandle');
  const prepare = (
    request: PrepareRunRequest,
    privateText?: PrivateTextRunPreparation,
    configPath?: string,
  ): Promise<PreparedRun> =>
    prepareRun(
      request,
      {
        io: io.io,
        noticeSurface: 'shell',
        global: { cwd: root, configPath },
        home: root,
        ...services,
        ...(privateProviders === undefined ? {} : { providers: privateProviders }),
      },
      ports,
      lifetime,
      resources,
      privateText,
    );
  const resume = (
    request: ResumeGateRunRequest | { kind: 'private-dispatch'; runId: string },
    configPath?: string,
    privateReview?: NonNullable<Parameters<typeof resumeRun>[3]['privateReview']>,
  ) =>
    resumeRun(
      request,
      {
        io: io.io,
        noticeSurface: 'shell',
        global: { cwd: root, configPath },
        ...services,
        ...(privateProviders === undefined ? {} : { providers: privateProviders }),
      },
      loadResolvedConfig({ cwd: root, home: root, configPath }),
      {
        ...ports,
        ...(privateReview ? { privateReview } : {}),
        openDb: () => ({ db: client.db, close: () => undefined }),
      },
      lifetime,
      resources,
    );
  return {
    prepare,
    resume,
    services,
    ports,
    adoptEngine,
    adoptHandle,
    register,
    err: io.err,
    out: io.out,
    lifetime,
    cleanup: async (): Promise<void> => {
      await resources.releaseMcp();
      await lifetime.finish();
    },
  };
}

/** Let a started run finish, so nothing of it is left running when the test ends. */
async function drain(handle: RunHandle): Promise<void> {
  for await (const event of handle.events) void event;
}

async function refusalOf(call: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call();
  } catch (cause) {
    if (isCliError(cause)) return { code: cause.code, message: cause.message };
    throw cause;
  }
  throw new Error('the call was expected to refuse');
}

it('preserves the lifetime stop during history acquisition', async () => {
  const launch = rig();
  launch.services.openRunStore.mockImplementationOnce(() => {
    launch.lifetime.stop();
    launch.lifetime.checkpoint();
    throw new Error('Expected a stop marker.');
  });
  try {
    const result = await launch.prepare({ workflow: writeWorkflow(PLAIN), rawInputs: {} }).then(
      () => false,
      (cause: unknown) => launch.lifetime.isStoppedFailure(cause),
    );
    expect(result).toBe(true);
    expect(launch.services.buildEngine).not.toHaveBeenCalled();
  } finally {
    await launch.cleanup();
  }
});

for (const fault of ['rejected repair', 'unreadable outbox']) {
  recordingCase(
    `reports each ${fault} once and continues both the start and the resume`,
    async () => {
      const providers = scriptedResolver([textTurn('done')]);
      const request = {
        workflow: writeWorkflow(`schema_version: '1.0'
workflow:
  id: test-reconcile
  nodes:
    - { id: ask, type: human_gate, gate_type: approval }
    - { id: done, type: output }
  edges:
    - { from: ask, to: done }
`),
        rawInputs: {},
      };
      if (fault === 'rejected repair') {
        vi.spyOn(WorkflowEngine.prototype, 'reconcile').mockImplementation(() =>
          Promise.reject(new Error('PRIVATE_fault detail')),
        );
      } else {
        // The test's injected launch store and the resume store have separate outbox paths.
        mkdirSync(join(root, 'outbox.ndjson'));
        mkdirSync(terminalOutboxPath(root), { recursive: true });
      }
      const expectWarning = (host: ReturnType<typeof rig>) => {
        expect(host.out()).toBe('');
        expect(host.err().match(/previous runs/gu)).toHaveLength(1);
        expect(host.err()).not.toContain('PRIVATE_fault detail');
      };
      await verifyRecording(['recovery_failed', 'recovery_failed'], async () => {
        const launch = rig(providers);
        let runId: string | undefined;
        try {
          const handle = (await launch.prepare(request)).start();
          for await (const event of handle.events)
            if (event.type === 'run:paused') {
              runId = handle.runId;
              break;
            }
          expectWarning(launch);
        } finally {
          await launch.cleanup();
        }
        if (!runId) throw new Error('Expected parked run.');
        const resume = rig(providers);
        try {
          const leg = await resume.resume({
            runId,
            kind: 'human',
            decision: { decision: 'approved', decidedBy: 'fixture' },
          });
          expect(leg.kind).toBe('resumed');
          if (leg.kind === 'resumed') await drain(leg.handle);
          expectWarning(resume);
        } finally {
          await resume.cleanup();
        }
      });
    },
  );
}

it('rechecks operator isolation at workflow start and before reconnecting a paused run', async () => {
  const configPath = join(root, 'isolated.toml');
  writeFileSync(configPath, '[preferences]\ncommand_isolation = "isolated"\n', { mode: 0o600 });
  const request = {
    workflow: writeWorkflow(`schema_version: '1.0'
workflow:
  id: isolated-mcp
  agents:
    - { id: worker, model: claude-sonnet-4-6, provider: anthropic, system_prompt: fixture, mcp_servers: [{ id: fs, transport: stdio, command: fixture }] }
  nodes:
    - { id: gate, type: human_gate, gate_type: approval }
    - { id: work, type: agent, agent_ref: worker, prompt_template: fixture }
  edges:
    - { from: gate, to: work }
`),
    rawInputs: {},
  };
  const providers = scriptedResolver([textTurn('unused')]);
  const refused = rig(providers);
  try {
    await expect(refused.prepare(request, undefined, configPath)).rejects.toThrow(
      'local MCP server',
    );
    expect(refused.services.startMcpClient).not.toHaveBeenCalled();
  } finally {
    await refused.cleanup();
  }
  const initial = rig(providers);
  let runId: string | undefined;
  try {
    const handle = (await initial.prepare(request)).start();
    for await (const event of handle.events)
      if (event.type === 'run:paused') {
        runId = handle.runId;
        break;
      }
    expect(initial.services.startMcpClient).toHaveBeenCalledOnce();
  } finally {
    await initial.cleanup();
  }
  if (!runId) throw new Error('Expected paused run');
  const resume = rig(providers);
  try {
    await expect(
      resume.resume(
        { runId, kind: 'human', decision: { decision: 'approved', decidedBy: 'fixture' } },
        configPath,
      ),
    ).rejects.toThrow('local MCP server');
    expect(resume.services.startMcpClient).not.toHaveBeenCalled();
  } finally {
    await resume.cleanup();
  }
});

describe.skipIf(process.platform === 'win32')('authenticated authored workflow binding', () => {
  it('freezes a canonical launch and resumes only the same binding through canonical config', async () => {
    await preparePermissionState();
    const context = { cwd: root, home: root };
    const name = 'fixture';
    prepareMcpRegistration(context, {
      action: 'add',
      registration: {
        name,
        transport: 'http',
        url: 'https://offline.example/mcp',
        auth: { mode: 'bearer', secret: 'fixture' },
      },
    }).publish();
    const target = readMcpNetworkTarget(context, name);
    if (target === undefined) throw new Error('Missing network target.');
    const custody = new Map<string, string>();
    const keychain = () => ({
      get: (account: string) => custody.get(account) ?? null,
      set: (account: string, value: string) => void custody.set(account, value),
      delete: (account: string) => custody.delete(account),
    });
    const current = () => inspectMcpNetworkCredential(root, target).mutationVersion;
    approveMcpNetworkDestination(context, target, current());
    const token = 'synthetic-workflow-binding-opaque';
    const provision = (value: string) =>
      provisionMcpNetworkCredential(context, target, value, current(), () => undefined, keychain);
    const { bindingVersion } = provision(token);

    const path = writeWorkflow(`schema_version: '1.0'
workflow:
  id: frozen-mcp
  agents:
    - id: worker
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: fixture
      mcp_servers: [{ ref: fixture }]
  nodes:
    - { id: gate, type: human_gate, gate_type: approval }
    - { id: work, type: agent, agent_ref: worker, prompt_template: fixture }
  edges:
    - { from: gate, to: work }
`);
    const outOfScope = join(root, 'out-of-scope.relavium.yaml');
    writeFileSync(
      outOfScope,
      readFileSync(path, 'utf8').replace(
        '  nodes:',
        `    - id: unrelated
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: fixture
      tools: [mcp_fixture_read]
  nodes:`,
      ),
    );
    const foreign = rig(scriptedResolver([textTurn('unused')]));
    foreign.services.startMcpClient.mockImplementation((servers, signal, work, lifecycle) =>
      realStartMcpClient(
        servers.map((server) => ({
          ...server,
          open: () =>
            Promise.resolve({
              listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
              callTool: () => Promise.reject(new Error('Fixture tool should not dispatch.')),
              discoveryIdentity: () => ({
                protocolVersion: '2025-11-25',
                peerVersion: 'fixture',
                toolListRevision: 0,
              }),
              installNetworkToolAdmission: () => true,
              close: () => Promise.resolve(),
            }),
        })),
        signal,
        work,
        lifecycle,
      ),
    );
    try {
      await expect(foreign.prepare({ workflow: outOfScope, rawInputs: {} })).rejects.toThrow(
        'authenticated MCP tool is outside its selected registrations',
      );
      expect(foreign.services.buildEngine).not.toHaveBeenCalled();
    } finally {
      await foreign.cleanup();
    }

    const alternate = join(root, 'alternate.toml');
    writeFileSync(alternate, readFileSync(globalConfigPath(root)), { mode: 0o600 });
    const providers = scriptedResolver([textTurn('completed')]);
    const prepare = { workflow: path, rawInputs: {} };
    const denied = rig(providers);
    try {
      await expect(denied.prepare(prepare, undefined, alternate)).rejects.toThrow(
        'requires a reviewed destination and credential binding',
      );
      expect(denied.services.startMcpClient).not.toHaveBeenCalled();
    } finally {
      await denied.cleanup();
    }

    async function park() {
      const launch = rig(providers);
      try {
        const prepared = await launch.prepare(prepare);
        expect(launch.services.startMcpClient.mock.calls[0]?.[0]).toMatchObject([
          { id: name, authenticated: true },
        ]);
        const handle = prepared.start();
        for await (const event of handle.events) {
          if (event.type === 'run:paused') return handle.runId;
        }
        throw new Error('Fixture run did not pause.');
      } finally {
        await launch.cleanup();
      }
    }

    const runId = await park();
    const frozen = loadRunSnapshot(client.db, runId)?.triggerMetadata;
    expect(frozen).toBe(JSON.stringify({ mcpNetworkBindingsV1: [[name, bindingVersion]] }));
    expect(frozen).not.toContain(token);
    const request = {
      runId,
      kind: 'human',
      decision: { decision: 'approved', decidedBy: 'fixture-operator' },
    } as const;
    const alternateResume = rig(providers);
    try {
      await expect(alternateResume.resume(request, alternate)).rejects.toThrow(
        'MCP route or credential is unavailable',
      );
      expect(alternateResume.services.startMcpClient).not.toHaveBeenCalled();
    } finally {
      await alternateResume.cleanup();
    }

    const resumed = rig(providers);
    try {
      const leg = await resumed.resume(request);
      expect(leg.kind).toBe('resumed');
      expect(resumed.services.startMcpClient.mock.calls[0]?.[0]).toMatchObject([
        { id: name, authenticated: true },
      ]);
      if (leg.kind === 'resumed') await drain(leg.handle);
    } finally {
      await resumed.cleanup();
    }

    const staleId = await park();
    provision('synthetic-workflow-binding-replaced');
    const stale = rig(providers);
    try {
      await expect(stale.resume({ ...request, runId: staleId })).rejects.toThrow(
        'MCP route or credential is unavailable',
      );
      expect(stale.services.startMcpClient).not.toHaveBeenCalled();
    } finally {
      await stale.cleanup();
    }
  });
});

describe('a confirmed start runs the file that was confirmed (LAUNCH-5)', () => {
  it.each([true, false])(
    'refuses a changed referenced agent before asking for any run inputs (source bound: %s)',
    async (bindSource) => {
      const project = join(root, 'project');
      mkdirSync(project);
      mkdirSync(join(project, '.git'));
      const path = join(project, 'example.relavium.yaml');
      const referenced = join(project, 'summary.agent.yaml');
      const yaml = `schema_version: '1.0'
workflow:
  id: summary-flow
  agents:
    - $ref: summary.agent.yaml
  nodes:
    - { id: summary, type: agent, agent_ref: summary }
  edges: []
`;
      const agent =
        'id: summary\nmodel: fixture-model\nprovider: anthropic\nsystem_prompt: Summarize.\n';
      writeFileSync(path, yaml);
      writeFileSync(referenced, agent);
      const picked = prepareAuthoredWorkflow(parseWorkflow(yaml), path, root);
      writeFileSync(referenced, agent.replace('Summarize.', 'Describe.'));
      const r = rig();
      try {
        const refusal = await refusalOf(() =>
          r.prepare({
            workflow: path,
            rawInputs: {},
            ...(bindSource ? { expectedSourceDigest: workflowSourceDigest(yaml) } : {}),
            expectedReferenceDigest: picked.referenceDigest,
          }),
        );
        expect(refusal.message).toBe(
          'A referenced agent changed after you confirmed. Open the list again.',
        );
        expect(r.ports.secretInputs).not.toHaveBeenCalled();
        expect(r.services.resolveKeys).not.toHaveBeenCalled();
        expect(r.services.openRunStore).not.toHaveBeenCalled();
        expect(r.services.buildEngine).not.toHaveBeenCalled();
      } finally {
        await r.cleanup();
      }
    },
  );

  it.each(['both', 'reference', 'none', 'source'] as const)(
    'admits the declared reference binding for a local workflow (%s)',
    async (binding) => {
      const project = join(root, 'project');
      mkdirSync(project);
      mkdirSync(join(project, '.git'));
      const path = join(project, 'plain.relavium.yaml');
      const yaml = PLAIN.replace('  nodes:', '  agents:\n    - $ref: summary.agent.yaml\n  nodes:');
      writeFileSync(path, yaml);
      writeFileSync(
        join(project, 'summary.agent.yaml'),
        'id: summary\nmodel: claude-opus-4-8\nprovider: anthropic\nsystem_prompt: Summarize.\n',
      );
      const picked = prepareAuthoredWorkflow(parseWorkflow(yaml), path, root);
      expect(picked.referenceDigest).toBeDefined();
      const request = {
        workflow: path,
        rawInputs: {},
        ...(binding === 'both' || binding === 'source'
          ? { expectedSourceDigest: workflowSourceDigest(yaml) }
          : {}),
        ...(binding === 'both' || binding === 'reference'
          ? { expectedReferenceDigest: picked.referenceDigest }
          : {}),
      };
      const r = rig();
      try {
        if (binding === 'source') {
          const refusal = await refusalOf(() => r.prepare(request));
          expect(refusal.code).toBe('invalid_invocation');
          expect(r.ports.secretInputs).not.toHaveBeenCalled();
          return;
        }
        const prepared = await r.prepare(request);
        expect(r.services.buildEngine).toHaveBeenCalledTimes(1);
        await drain(prepared.start());
      } finally {
        await r.cleanup();
      }
    },
  );

  it('defers a referenced agent key to dispatch instead of blocking preparation', async () => {
    const project = join(root, 'project');
    mkdirSync(project);
    mkdirSync(join(project, '.git'));
    const path = join(project, 'report.relavium.yaml');
    const yaml = PLAIN.replace('  nodes:', '  agents:\n    - $ref: summary.agent.yaml\n  nodes:')
      .replace(
        '    - { id: out, type: output }',
        '    - { id: a, type: agent, agent_ref: summary, prompt_template: summarize }\n    - { id: out, type: output }',
      )
      .replace(
        '    - { from: start, to: out }',
        '    - { from: start, to: a }\n    - { from: a, to: out }',
      );
    writeFileSync(path, yaml);
    writeFileSync(
      join(project, 'summary.agent.yaml'),
      'id: summary\nmodel: fixture-model\nprovider: openai\nsystem_prompt: Summarize.\n',
    );
    const r = rig();
    try {
      await r.prepare({ workflow: path, rawInputs: {} });
      expect(r.services.buildEngine).toHaveBeenCalledOnce();
    } finally {
      await r.cleanup();
    }
  });

  it('refuses a required inactive authored provider before credential checks or tool connections', async () => {
    const workflow = CONFIRMED.replace('provider: anthropic', 'provider: example-relay').replace(
      '    - { name: token, type: secret }\n',
      '',
    );
    const db = createClient(join(root, '.relavium', 'history.db'));
    try {
      runMigrations(db.db);
      expect(
        createProviderDraftStore(db.db).stage({
          schema_version: 1,
          id: 'example-relay',
          name: 'Fixture relay',
          protocol: 'openai-chat',
          base_url: 'https://example.com/v1',
          auth: { mode: 'bearer' },
          models: [{ id: 'claude-opus-4-8' }],
        }).kind,
      ).toBe('created');
    } finally {
      db.sqlite.close();
    }
    const keyFor = vi.fn(() => 'local-fixture');
    const r = rig({ resolveProvider: () => undefined, keyFor });
    try {
      const error = await refusalOf(() =>
        r.prepare({ workflow: writeWorkflow(workflow), rawInputs: { n: '1' } }),
      );
      expect(error.code).toBe('invalid_invocation');
      expect(error.message).toContain("Node 'a' cannot run.");
      expect(error.message).toContain('inactive provider draft');
      expect(error.message).toContain('provider explain example-relay');
      expect(keyFor).not.toHaveBeenCalled();
      expect(r.ports.consentGate).not.toHaveBeenCalled();
      expect(r.services.startMcpClient).not.toHaveBeenCalled();
      expect(r.services.openRunStore).not.toHaveBeenCalled();
    } finally {
      await r.cleanup();
    }
  });

  it.each(['rejoins', 'both blocked', 'no default', 'available arm', 'blocked arm'] as const)(
    'admits conditional workflow connections before tools (%s)',
    async (scenario) => {
      const bothBlocked = scenario === 'both blocked';
      const withoutDefault = scenario === 'no default';
      const branchTaken = scenario === 'blocked arm' || withoutDefault;
      const viableNode = { type: 'transform', transform: '1' };
      const blockedNode = { type: 'agent', agent_ref: 'worker', tools: ['mcp_fs_read'] };
      const left = JSON.stringify({ id: 'left', ...(bothBlocked ? blockedNode : viableNode) });
      const right = JSON.stringify({ id: 'right', ...(bothBlocked ? blockedNode : viableNode) });
      const def = `schema_version: '1.0'
workflow:
  id: conditional-connection
  agents:
    - { id: worker, model: Team/Exact-Model, provider: example-relay, system_prompt: go, mcp_servers: [{ id: fs, transport: stdio, command: fixture }] }
  nodes:
    - { id: start, type: input }
    - { id: choose, type: condition, expression: '${String(branchTaken)}', branches: [{ when: true, target_node: left }]${withoutDefault ? '' : ', default: right'} }
    - ${left}
    - ${right}
    - { id: join, type: agent, agent_ref: worker, tools: [mcp_fs_read] }
    - { id: out, type: output }
  edges:
    - { from: start, to: choose }
    - { from: left, to: join }
    - { from: right, to: ${scenario === 'rejoins' ? 'join' : 'out'} }
    - { from: join, to: out }
`;
      const keyFor = vi.fn(() => 'local-fixture');
      const adapter = scriptedResolver([textTurn('unexpected')]).resolveProvider('anthropic');
      if (adapter === undefined) throw new Error('Missing fixture adapter.');
      const restored = { ...adapter, id: 'example-relay' };
      let connectionChanged = false;
      const r = rig({
        resolveProvider: () => (connectionChanged ? restored : undefined),
        keyFor,
      });
      try {
        const launch = () => r.prepare({ workflow: writeWorkflow(def), rawInputs: {} });
        if (scenario === 'rejoins' || bothBlocked || withoutDefault) {
          const error = await refusalOf(launch);
          expect(error.message).toContain(
            bothBlocked
              ? 'Every possible branch requires an unavailable provider'
              : "Node 'join' cannot run.",
          );
          expect(r.services.openRunStore).not.toHaveBeenCalled();
        } else {
          const prepared = await launch();
          expect(r.services.buildEngine).toHaveBeenCalledOnce();
          connectionChanged = true; // a new adapter cannot inherit this host's pending tool grant
          const events: RunEvent[] = [];
          for await (const event of prepared.start().events) events.push(event);
          if (branchTaken) {
            const failure = events.find(
              (event) => event.type === 'node:failed' && event.nodeId === 'join',
            );
            expect(failure?.type === 'node:failed' ? failure.error.code : undefined).toBe(
              'validation',
            );
          } else {
            expect(events.some((event) => event.type === 'run:completed')).toBe(true);
          }
        }
        expect(keyFor).not.toHaveBeenCalled();
        expect(r.ports.consentGate).not.toHaveBeenCalled();
        expect(r.services.startMcpClient).not.toHaveBeenCalled();
      } finally {
        await r.cleanup();
      }
    },
  );

  it('refuses a file that changed after the confirmation, with every service untouched', async () => {
    const path = writeWorkflow(CONFIRMED);
    const digest = workflowSourceDigest(CONFIRMED);
    writeFileSync(path, CHANGED); // the writer, between the confirmation and the start
    const r = rig();
    const baseline = r.register.mock.calls.length;

    const refusal = await refusalOf(() =>
      r.prepare({ workflow: path, rawInputs: { n: '1' }, expectedSourceDigest: digest }),
    );
    expect(refusal.code).toBe('invalid_invocation');
    expect(refusal.message).toBe(
      'The workflow file changed after you confirmed. Open the list again.',
    );
    expect(refusal.message).toBe(WORKFLOW_SOURCE_CHANGED);
    expect(r.ports.secretInputs, 'no secret asked').not.toHaveBeenCalled();
    expect(r.ports.consentGate, 'no consent gate built').not.toHaveBeenCalled();
    expect(r.services.resolveKeys, 'no key service').not.toHaveBeenCalled();
    expect(r.services.startMcpClient, 'no MCP connect').not.toHaveBeenCalled();
    expect(r.services.openRunStore, 'no history opened, so no lease').not.toHaveBeenCalled();
    expect(r.services.buildEngine, 'no engine built').not.toHaveBeenCalled();
    expect(r.adoptEngine, 'no engine adopted by the owner').not.toHaveBeenCalled();
    expect(r.adoptHandle, 'no handle adopted by the owner').not.toHaveBeenCalled();
    expect(r.register.mock.calls.length, 'no owner registered by the preparation').toBe(baseline);
    expect(r.err(), 'nothing was warned about the file it refused').toBe('');
    expect(
      client.sqlite.prepare('SELECT COUNT(*) AS n FROM runs').get(),
      'and no run was recorded',
    ).toEqual({ n: 0 });
    await r.cleanup();
  });

  it('refuses a change that does not touch the id, and one that only adds a space', async () => {
    const r = rig();
    for (const changed of [CHANGED, `${CONFIRMED} `, CONFIRMED.replace('\n', '\r\n')]) {
      const path = writeWorkflow(changed);
      const refusal = await refusalOf(() =>
        r.prepare({
          workflow: path,
          rawInputs: { n: '1' },
          expectedSourceDigest: workflowSourceDigest(CONFIRMED),
        }),
      );
      expect(refusal.message).toBe(WORKFLOW_SOURCE_CHANGED);
    }
    expect(r.ports.secretInputs).not.toHaveBeenCalled();
    expect(r.services.buildEngine).not.toHaveBeenCalled();
    await r.cleanup();
  });

  it('refuses a digest that is empty, short, a prefix of the right one, or the right one with a byte changed', async () => {
    const path = writeWorkflow(CONFIRMED);
    const right = workflowSourceDigest(CONFIRMED);
    const flipped = `${right.slice(0, -1)}${right.endsWith('0') ? '1' : '0'}`;
    const r = rig();
    for (const given of ['', 'abc', right.slice(0, 32), flipped, `${right}0`]) {
      const refusal = await refusalOf(() =>
        r.prepare({ workflow: path, rawInputs: { n: '1' }, expectedSourceDigest: given }),
      );
      expect(refusal.message, JSON.stringify(given)).toBe(WORKFLOW_SOURCE_CHANGED);
    }
    expect(r.ports.secretInputs).not.toHaveBeenCalled();
    expect(r.services.buildEngine).not.toHaveBeenCalled();
    await r.cleanup();
  });

  it('starts a file that did not change exactly as it starts with no digest', async () => {
    const path = writeWorkflow(PLAIN);
    const bound = rig();
    const prepared = await bound.prepare({
      workflow: path,
      rawInputs: {},
      expectedSourceDigest: workflowSourceDigest(PLAIN),
    });
    expect(bound.ports.secretInputs).toHaveBeenCalledTimes(1);
    expect(bound.services.buildEngine).toHaveBeenCalledTimes(1);
    expect(
      bound.services.openRunStore,
      'the history, and so the lease, was opened',
    ).toHaveBeenCalledTimes(1);
    await drain(prepared.start());
    await bound.cleanup();

    // The shell paths pass no digest: the same file, a different request, the same outcome.
    const shell = rig();
    const plain = await shell.prepare({ workflow: path, rawInputs: {} });
    expect(shell.ports.secretInputs).toHaveBeenCalledTimes(1);
    expect(shell.services.buildEngine).toHaveBeenCalledTimes(1);
    expect(plain.workflow).toEqual(prepared.workflow);
    await drain(plain.start());
    await shell.cleanup();
  });

  it('with no digest binds nothing: a file that changed since anyone looked still starts (the shell path)', async () => {
    const path = writeWorkflow(PLAIN);
    const r = rig();
    const prepared = await r.prepare({ workflow: path, rawInputs: {} });
    expect(r.services.buildEngine).toHaveBeenCalledTimes(1);
    await drain(prepared.start());
    await r.cleanup();
  });

  it('digests the text it parses: the digest covers the decoded text, not a trimmed or converted view of it', async () => {
    const BOM = String.fromCharCode(0xfeff);
    const ACUTE = String.fromCharCode(0x0301); // a decomposed é: NFC would change the text
    const text = `${BOM}${PLAIN.replaceAll('\n', '\r\n')}# cafe${ACUTE}  \r\n\r\n\t `;
    const path = writeWorkflow(text);
    const r = rig();
    const prepared = await r.prepare({
      workflow: path,
      rawInputs: {},
      expectedSourceDigest: workflowSourceDigest(text),
    });
    await drain(prepared.start());
    await r.cleanup();
    for (const view of [text.trim(), text.normalize('NFC'), text.replaceAll('\r\n', '\n')]) {
      expect(() => {
        assertWorkflowSourceDigest(workflowSourceDigest(view), text);
      }, 'a different view of the same text is a different text').toThrow(CliError);
    }
  });
});

describe('a prepared run starts one run', () => {
  it('throws a typed internal error on a second start() and starts nothing more', async () => {
    const path = writeWorkflow(PLAIN);
    const r = rig();
    const prepared = await r.prepare({ workflow: path, rawInputs: {} });
    const engineStart = vi.spyOn(prepared.engine, 'start');
    const handle = prepared.start();
    expect(engineStart).toHaveBeenCalledTimes(1);

    let second: unknown;
    try {
      prepared.start();
    } catch (cause) {
      second = cause;
    }
    expect(second).toBeInstanceOf(CliError);
    expect(second).toMatchObject({ code: 'internal', message: PREPARED_RUN_REUSED });
    expect(PREPARED_RUN_REUSED).toBe(
      'a PreparedRun was reused: its start ran twice; prepare one run for each start',
    );
    expect(engineStart, 'no second leg off one preparation').toHaveBeenCalledTimes(1);
    expect(r.adoptHandle, 'and one handle adopted').toHaveBeenCalledTimes(1);
    await drain(handle);
    await r.cleanup();
  });

  it('consumes a preparation when the reviewed artifact is no longer present', async () => {
    const path = writeWorkflow(PLAIN);
    const workspace = observePathIdentity(root, 'directory');
    const r = rig();
    const prepared = await r.prepare({
      workflow: path,
      rawInputs: {},
      expectedArtifactIdentity: {
        artifact: observePathIdentity(path, 'file'),
        project: workspace,
        workspace,
      },
    });
    const engineStart = vi.spyOn(prepared.engine, 'start');
    const moved = path + '.moved';
    renameSync(path, moved);
    expect(() => prepared.start()).toThrow(/identity changed/);
    renameSync(moved, path);
    expect(() => prepared.start()).toThrow(PREPARED_RUN_REUSED);
    expect(engineStart).not.toHaveBeenCalled();
    await r.cleanup();
  });

  it('is single-use even when the first start threw: it is not retried into a second leg', async () => {
    const path = writeWorkflow(PLAIN);
    const r = rig();
    const prepared = await r.prepare({ workflow: path, rawInputs: {} });
    const engineStart = vi.spyOn(prepared.engine, 'start').mockImplementationOnce(() => {
      throw new Error('plan refusal');
    });
    expect(() => prepared.start()).toThrow('plan refusal');
    expect(() => prepared.start()).toThrow(PREPARED_RUN_REUSED);
    expect(engineStart).toHaveBeenCalledTimes(1);
    expect(r.adoptHandle).not.toHaveBeenCalled();
    await r.cleanup();
  });
});

describe('host-issued private text source admission', () => {
  function setup(gate = false, budget = false) {
    client.sqlite.close();
    client = createClient(join(root, 'private-history.db'));
    runMigrations(client.db);
    client.sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, agent_slug, working_dir, created_at, updated_at) VALUES (?, 'default', ?, 1, 1)",
      )
      .run('owner-private', realpathSync.native(root));
    vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
      action({
        unwired: [],
        catalog: () => ({
          tools: true,
          streaming: true,
          parallelToolCalls: true,
          vision: false,
          reasoning: false,
          promptCache: false,
          media: {
            surface: 'chat',
            input: { image: false, audio: false, video: false, document: false },
            outputCombinations: [],
          },
        }),
      }),
    );
    const content = serializeAuthored(
      detectAndParse(
        gate
          ? AUTHORING_EXAMPLE.replace(
              '    - { id: summarize,',
              '    - { id: review, type: human_gate, gate_type: approval }\n    - { id: summarize,',
            ).replace(
              'from: start, to: summarize',
              'from: start, to: review }\n    - { from: review, to: summarize',
            )
          : budget
            ? AUTHORING_EXAMPLE.replace(
                '  inputs:',
                '  budget: {max_cost_microcents: 1, on_exceed: pause_for_approval, strict_cost_cap: true}\n  inputs:',
              )
            : AUTHORING_EXAMPLE,
        'draft',
        'draft.relavium.yaml',
      ),
    );
    const receipt: PrivateDraftReceipt = {
      id: randomUUID(),
      digest: workflowSourceDigest(content),
      draft: {
        content,
        kind: 'workflow',
        slug: 'short-summary',
        privateOrigin: 'pasted',
        generated: true,
        reviewOnly: true,
        tools: [],
        routes: [],
        notices: [],
      },
    };
    const requests: LlmRequest[] = [];
    const scripted = scriptedResolver(
      [textTurn('Improve the documentation.')],
      'anthropic',
      (request) => requests.push(request),
    );
    const providers = {
      ...createProviderResolver({}),
      ...scripted,
      ...offlineResolution(scripted.resolveProvider),
    };
    const launchPolicy = { allowed: true, workspace: root };
    const store = new PrivateRunSourceStore({
      home: root,
      ownerSessionId: 'owner-private',
      workspaceDir: () => launchPolicy.workspace,
      currentDraft: () => receipt,
      canPrepare: () => launchPolicy.allowed,
      assertAdmitting: () => undefined,
      providers: () => providers,
    });
    const confirmed = store.confirm({ kind: 'run-temporarily', review: store.review(receipt) });
    const runId = randomUUID();
    const source = store.reserve(client.db, confirmed, runId, request.rawInputs);
    return {
      providers,
      privateText: { source, runId, store },
      requests,
      r: rig(providers),
      confirmed,
      launchPolicy,
    };
  }
  const request: PrepareRunRequest = {
    workflow: 'not-a-project-source',
    rawInputs: { text: 'PR description: clarify the documentation.' },
  };

  it('runs the exact associated graph with the durable marked binding and no tool host', async () => {
    const { privateText, requests, r } = setup();
    try {
      const prepared = await r.prepare(request, privateText);
      expect(r.ports.secretInputs).not.toHaveBeenCalled();
      expect(r.ports.consentGate).not.toHaveBeenCalled();
      expect(r.services.resolveKeys).not.toHaveBeenCalled();
      expect(r.services.startMcpClient).not.toHaveBeenCalled();
      expect(r.services.buildEngine.mock.calls[0]?.[0]?.toolEnv).toBeUndefined();
      const handle = prepared.start();
      const events: RunEvent[] = [];
      for await (const event of handle.events) events.push(event);
      expect(events.some((event) => event.type === 'run:completed')).toBe(true);
      expect(events[1]).toMatchObject({ type: 'run:admission_contract', version: 2 });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.tools ?? []).toEqual([]);
      expect(
        client.sqlite
          .prepare(
            'SELECT id, catalog_admission_version, workflow_definition_snapshot, private_authority_binding_json FROM runs',
          )
          .all(),
      ).toEqual([
        {
          id: privateText.runId,
          catalog_admission_version: 2,
          workflow_definition_snapshot: privateText.source.definitionJson,
          private_authority_binding_json: JSON.stringify(privateText.source.binding),
        },
      ]);
    } finally {
      await r.cleanup();
    }
    const custody = createPrivateRunCustody(client.db);
    const [entry] = custody.pending('owner-private');
    if (!entry) throw new Error('missing delivery receipt');
    expect(entry.state).toBe('entered');
    await vi.waitFor(() =>
      expect(
        client.sqlite.prepare('SELECT run_id FROM run_leases WHERE run_id=?').get(entry.runId),
      ).toBeUndefined(),
    );
    await privateText.store.settle(client.db, entry, 'delivered');
    expect(custody.pending('owner-private')).toEqual([]);
    expect(() =>
      privateText.store.reopen(privateText.source.artifactId, privateText.source.digest),
    ).toThrow();
    expect(client.sqlite.prepare('SELECT status FROM runs').get()).toEqual({
      status: 'completed',
    });
  });

  it('holds the original start across a lost route during key resolution, then sends exactly once', async () => {
    const { privateText, requests, r, providers, launchPolicy } = setup();
    const { runId, store } = privateText;
    let sequence = -1;
    let acquiring = false;
    const key = vi.spyOn(providers, 'keyFor').mockImplementation(() => {
      if (acquiring) launchPolicy.allowed = false;
      return 'fixture';
    });
    try {
      const prepared = await r.prepare(request, privateText);
      acquiring = true;
      const handle = prepared.start();
      for await (const event of handle.events) {
        if (event.type === 'run:dispatch_blocked') {
          sequence = event.sequenceNumber;
          expect(event.nodes[0]?.startedSequenceNumber).toBeGreaterThan(1);
          await handle.depart();
          break;
        }
      }
    } finally {
      key.mockRestore();
      await r.cleanup();
    }
    const read = () => createRunHistoryReader(client.db).loadRunEventLogForReplay(runId);
    expect(requests).toHaveLength(0);
    expect(read().map((e) => e.type)).toContain('run:dispatch_blocked');
    expect(read().filter((e) => e.type === 'cost:usage_disposition')).toMatchObject([
      { disposition: { kind: 'not_invoked' } },
    ]);
    const [receipt] = createPrivateRunCustody(client.db).pending('owner-private');
    if (!receipt) throw new Error('No pending delivery');
    launchPolicy.allowed = true;
    const next = rig(providers);
    try {
      const resumed = await next.resume({ kind: 'private-dispatch', runId }, undefined, {
        store,
        receipt,
        lastSequenceNumber: sequence,
      });
      if (resumed.kind !== 'resumed') throw new Error('Missing leg');
      await drain(resumed.handle);
      const events = read();
      expect(requests).toHaveLength(1);
      expect(
        events.filter((e) => e.type === 'node:started' && e.nodeId === 'summarize'),
      ).toHaveLength(1);
      expect(reconstructCheckpointState(events)?.runStatus).toBe('completed');
    } finally {
      await next.cleanup();
    }
  });

  it.each(['approval', 'hold', 'released', 'cancel released'] as const)(
    'reopens an exact private %s with one remaining send',
    async (kind) => {
      const { privateText, requests, r, providers, launchPolicy } = setup(kind === 'approval');
      const { runId, store } = privateText;
      let sequence = -1;
      let gate: string | undefined;
      try {
        const handle = (await r.prepare(request, privateText)).start();
        if (kind !== 'approval') launchPolicy.allowed = false;
        for await (const event of handle.events) {
          if (event.type === 'human_gate:paused') gate = event.gateId;
          if (event.type === 'run:paused' || event.type === 'run:dispatch_blocked') {
            expect(event.type).toBe(kind !== 'approval' ? 'run:dispatch_blocked' : 'run:paused');
            sequence = event.sequenceNumber;
            expect(await handle.depart()).toMatchObject({ kind: 'detached' });
            break;
          }
        }
      } finally {
        await r.cleanup();
      }
      expect(sequence).toBeGreaterThan(1);
      expect(requests).toHaveLength(0);
      client.sqlite.close();
      client = createClient(join(root, 'private-history.db'));
      runMigrations(client.db);
      const [receipt] = createPrivateRunCustody(client.db).pending('owner-private');
      if (!receipt) throw new Error('missing receipt');
      if (kind === 'released' || kind === 'cancel released') {
        const history = createRunHistoryStore(client.db, {
          workflow: {
            slug: 'short-summary',
            name: 'short-summary',
            definitionJson: privateText.source.definitionJson,
          },
          uuid: randomUUID,
          now: Date.now,
        });
        const lease = history.leases.acquire(runId, 'exiting', 1000);
        if (!lease) throw new Error('missing exit lease');
        const fence = { ownerId: lease.ownerId, generation: lease.generation };
        await history.persistEvent(
          {
            type: 'run:dispatch_released',
            runId,
            timestamp: new Date().toISOString(),
            sequenceNumber: sequence + 1,
            blockedSequenceNumber: sequence,
            disposition: 'continue',
          },
          { fence, expectedLastSequenceNumber: sequence },
        );
        history.leases.release(runId, fence.ownerId, fence.generation);
        sequence++;
      }
      const restore = {
        receipt,
        store: new PrivateRunSourceStore(store.options),
        lastSequenceNumber: sequence,
      };
      if (kind === 'cancel released') {
        launchPolicy.allowed = false;
        const cancel = (lastSequenceNumber: number) =>
          abandonProtectedDispatch(
            client.db,
            { runId, released: { ...restore, lastSequenceNumber } },
            new AbortController().signal,
          );
        await expect(cancel(sequence - 1)).rejects.toThrow();
        await cancel(sequence);
        await expect(cancel(sequence)).rejects.toThrow();
        const events = createRunHistoryReader(client.db).loadRunEventLogForReplay(runId);
        expect(events.at(-1)?.type).toBe('run:cancelled');
        expect(events.filter((event) => event.type === 'run:dispatch_released')).toHaveLength(1);
        expect(requests).toHaveLength(0);
        return;
      }
      const decision =
        kind !== 'approval'
          ? ({ kind: 'private-dispatch', runId } as const)
          : ({
              kind: 'human',
              runId,
              gate,
              decision: { decision: 'approved', decidedBy: 'operator' },
            } as const);
      for (const variation of ['unbound', 'outdated', 'authority', 'current']) {
        launchPolicy.allowed = variation !== 'authority';
        const next = rig(providers);
        try {
          const attempt = next.resume(
            decision,
            undefined,
            variation === 'unbound'
              ? undefined
              : {
                  ...restore,
                  lastSequenceNumber: variation === 'outdated' ? sequence - 1 : sequence,
                },
          );
          if (variation === 'current') {
            const leg = await attempt;
            if (leg.kind !== 'resumed') throw new Error('missing continuation');
            const events: RunEvent[] = [];
            for await (const event of leg.handle.events) events.push(event);
            expect(events.at(-1)).toMatchObject({ type: 'run:completed', runId });
            expect(requests).toHaveLength(1);
            if (kind === 'released')
              expect(
                createRunHistoryReader(client.db)
                  .loadRunEventLogForReplay(runId)
                  .filter((e) => e.type === 'run:dispatch_released'),
              ).toHaveLength(1);
            expect(next.services.buildEngine.mock.calls[0]?.[0]?.toolEnv).toBeUndefined();
          } else {
            await expect(attempt).rejects.toThrow();
            expect(requests).toHaveLength(0);
            expect(next.services.buildEngine).not.toHaveBeenCalled();
          }
          expect(next.services.resolveKeys).not.toHaveBeenCalled();
          expect(next.services.startMcpClient).not.toHaveBeenCalled();
          expect(next.ports.secretInputs).not.toHaveBeenCalled();
        } finally {
          await next.cleanup();
        }
      }
    },
  );

  it.each(['approve', 'reject offline'] as const)(
    'replays the exact private budget decision through terminal status: %s',
    async (kind) => {
      const { privateText, requests, r, providers } = setup(false, true);
      const { runId, store } = privateText;
      let gate: string | undefined;
      let amount: number | undefined;
      let lastSequenceNumber = -1;
      try {
        const handle = (await r.prepare(request, privateText)).start();
        for await (const event of handle.events) {
          if (event.type === 'budget:paused') {
            gate = event.gateId;
            const quote = event.allowanceQuote;
            if (quote?.kind === 'quoted' && quote.quote.amount.kind === 'representable')
              amount = quote.quote.amount.microcents;
          }
          if (event.type === 'run:paused') {
            lastSequenceNumber = event.sequenceNumber;
            await handle.depart();
            break;
          }
        }
      } finally {
        await r.cleanup();
      }
      const [receipt] = createPrivateRunCustody(client.db).pending('owner-private');
      if (!receipt || !gate || !amount) throw new Error('missing budget request');
      expect(requests).toHaveLength(0);
      const route = vi.fn(() => {
        if (kind === 'reject offline') throw new Error('Route removed');
        return providers;
      });
      const restore = {
        store: new PrivateRunSourceStore({ ...store.options, providers: route }),
        receipt,
        lastSequenceNumber,
      };
      const approval = {
        kind: 'budget',
        runId,
        gate,
        decision: { decision: 'approved', decidedBy: 'operator', approvedAmountMicrocents: amount },
      } as const;
      if (kind === 'reject offline') {
        const refused = rig(providers);
        try {
          await expect(refused.resume(approval, undefined, restore)).rejects.toThrow();
          expect(refused.services.buildEngine).not.toHaveBeenCalled();
          expect(route).toHaveBeenCalled();
          route.mockClear();
        } finally {
          await refused.cleanup();
        }
      }
      const next = rig(providers);
      try {
        const leg = await next.resume(
          kind === 'approve'
            ? approval
            : {
                kind: 'budget',
                runId,
                gate,
                decision: { decision: 'rejected', decidedBy: 'operator' },
              },
          undefined,
          restore,
        );
        if (leg.kind !== 'resumed') throw new Error('missing leg');
        const events: RunEvent[] = [];
        for await (const event of leg.handle.events) events.push(event);
        const expected = kind === 'approve' ? 'completed' : 'failed';
        expect(events.at(-1)?.type).toBe('run:' + expected);
        expect(requests).toHaveLength(kind === 'approve' ? 1 : 0);
        expect(next.services.buildEngine.mock.calls[0]?.[0]?.toolEnv).toBeUndefined();
        if (kind === 'reject offline') expect(route).not.toHaveBeenCalled();
        expect(next.services.resolveKeys).not.toHaveBeenCalled();
        expect(next.ports.secretInputs).not.toHaveBeenCalled();
        expect(next.services.startMcpClient).not.toHaveBeenCalled();
        expect(
          reconstructCheckpointState(
            createRunHistoryReader(client.db).loadRunEventLogForReplay(runId),
          )?.runStatus,
        ).toBe(expected);
      } finally {
        await next.cleanup();
      }
    },
  );

  it.each(['mode', 'workspace'] as const)(
    'rechecks fresh %s authorization before preparation and start',
    async (kind) => {
      const { privateText, requests, r, launchPolicy } = setup();
      const changed = join(root, 'another-workspace');
      mkdirSync(changed);
      const invalidate = () => {
        if (kind === 'mode') launchPolicy.allowed = false;
        else launchPolicy.workspace = changed;
      };
      try {
        invalidate();
        expect(await refusalOf(() => r.prepare(request, privateText))).toMatchObject({
          code: 'invalid_invocation',
        });
        expect(r.services.openRunStore).not.toHaveBeenCalled();
        launchPolicy.allowed = true;
        launchPolicy.workspace = root;
        const prepared = await r.prepare(request, privateText);
        invalidate();
        expect(() => prepared.start()).toThrow(CliError);
        expect(r.adoptHandle).not.toHaveBeenCalled();
        expect(requests).toEqual([]);
        expect(client.sqlite.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 0 });
      } finally {
        await r.cleanup();
      }
    },
  );

  it('refuses a forged, unassociated or changed source before services', async () => {
    const { privateText, requests, r, confirmed } = setup();
    try {
      for (const source of [{ ...privateText.source }, confirmed]) {
        expect(await refusalOf(() => r.prepare(request, { ...privateText, source }))).toMatchObject(
          {
            code: 'invalid_invocation',
            message: 'The private source has not been reviewed and associated.',
          },
        );
      }
      writeFileSync(privateText.source.binding.source.path, privateText.source.content + '\n');
      expect(await refusalOf(() => r.prepare(request, privateText))).toMatchObject({
        code: 'invalid_invocation',
      });
      expect(r.ports.secretInputs).not.toHaveBeenCalled();
      expect(r.services.openRunStore).not.toHaveBeenCalled();
      expect(r.services.buildEngine).not.toHaveBeenCalled();
      expect(requests).toEqual([]);
      expect(client.sqlite.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 0 });
    } finally {
      await r.cleanup();
    }
  });
});

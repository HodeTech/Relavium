/**
 * The shared run core's binding of a confirmed start to the file that was confirmed (LAUNCH-5), and its one-start rule.
 *
 * `prepareRun` is driven directly, on the Home's own lifetime, so what a refusal left untouched is the fact each spy says: no secret asked,
 * no consent gate built, no key service, no MCP connect, no history opened (the lease is built from its store), no engine built, no
 * engine or handle adopted, no second owner registered. A workflow that declares a secret and an MCP server is used for the refusal, so
 * that every one of those would be reached by a start that was not refused.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { detectAndParse, serializeAuthored } from '@relavium/authoring';
import {
  AUTHORING_EXAMPLE,
  createInMemoryHost,
  parseWorkflow,
  type RunHandle,
} from '@relavium/core';
import { createClient, createRunHistoryStore, runMigrations, type DbClient } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import type { LlmRequest } from '@relavium/llm';
import { startMcpClient as realStartMcpClient } from '@relavium/mcp';
import type { RunEvent } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { PrivateRunSourceStore } from '../authoring/private-run-source.js';
import type { PrivateDraftReceipt } from '../authoring/private-drafts.js';
import * as preflight from '../authoring/preflight.js';
import { prepareAuthoredWorkflow } from '../authoring/preflight.js';
import { HostedRunLifetime } from '../home/hosted-run-lifetime.js';
import { buildEngine } from '../engine/build-engine.js';
import type { ResolvedStdioSpawn } from '../engine/mcp-consent.js';
import { createProviderResolver, type ProviderResolver } from '../engine/providers.js';
import type { OpenedHistory } from '../history/open.js';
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
    startMcpClient: vi.fn(() => realStartMcpClient([])),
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
  ): Promise<PreparedRun> =>
    prepareRun(
      request,
      {
        io: io.io,
        noticeSurface: 'shell',
        global: { cwd: root, configPath: undefined },
        home: root,
        ...services,
        ...(privateProviders === undefined ? {} : { providers: privateProviders }),
      },
      ports,
      lifetime,
      resources,
      privateText,
    );
  return {
    prepare,
    services,
    ports,
    adoptEngine,
    adoptHandle,
    register,
    err: io.err,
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
  function setup() {
    client.sqlite.close();
    client = createClient(join(root, 'private-history.db'));
    runMigrations(client.db);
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
      detectAndParse(AUTHORING_EXAMPLE, 'draft', 'draft.relavium.yaml'),
    );
    const receipt: PrivateDraftReceipt = {
      id: randomUUID(),
      digest: workflowSourceDigest(content),
      draft: {
        content,
        kind: 'workflow',
        slug: 'short-summary',
        generated: true,
        reviewOnly: true,
        tools: [],
        routes: [],
        notices: [],
      },
    };
    const requests: LlmRequest[] = [];
    const providers = {
      ...createProviderResolver({}),
      ...scriptedResolver([textTurn('Improve the documentation.')], 'anthropic', (request) =>
        requests.push(request),
      ),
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
    const source = store.associate(confirmed.artifactId, confirmed.digest, runId);
    return {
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
  });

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

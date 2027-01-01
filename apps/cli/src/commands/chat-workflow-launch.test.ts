import { mkdirSync, renameSync, writeFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { publishPortableComparison } from '../authoring/portable-procedure.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import type { LlmRequest } from '@relavium/llm';
import { scrubPopupText } from '../popups/popup-text.js';
import type { WorkflowRunRequest } from '../authoring/workflow-tool.js';
import { loadChatConfig } from '../config/load.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { scriptedResolver, textTurn, stop } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { captureIo } from '../test-support.js';
import { createChatLineHandler } from './chat.js';

let cwd: string;
let home: string;
let client: DbClient;
let store: SessionStore;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-workflow-launch-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-workflow-home-')));
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(join(home, '.relavium', 'history.db'));
  runMigrations(client.db);
  store = createSessionStore(client.db);
});

afterEach(() => {
  client.sqlite.close();
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe('a model-requested workflow run', () => {
  it.each([
    'literal',
    'shared',
    'unavailable',
    'guess',
    'changed',
    'unreadable',
    'withdrawn',
    'recipient',
    'saved',
    'declined',
  ] as const)(
    'limits launch to a reviewed or supplied name, after a completed turn (%s)',
    async (scenario) => {
      const delegation = createDelegationPort();
      const projectConfigDir = join(cwd, '.relavium');
      const dir = join(projectConfigDir, 'workflows');
      mkdirSync(dir, { recursive: true });
      const savedDraft =
        scenario === 'saved'
          ? await publishPortableComparison({ cwd, home }, 'review-pr')
          : undefined;
      if (!savedDraft)
        writeFileSync(
          join(dir, 'document.yaml'),
          `schema_version: '1.0'
workflow:
  id: review-pr
  name: Private title
  nodes:
    - { id: one, type: input }
    - { id: two, type: output }
  edges:
    - { from: one, to: two }
`,
        );
      const { startingMode } = createStartingModeRuntime(
        loadChatConfig({ cwd, home }),
        true,
      ).forBuild(cwd);
      const requests: LlmRequest[] = [];
      const listing =
        scenario === 'shared' ||
        scenario === 'recipient' ||
        scenario === 'declined' ||
        scenario === 'withdrawn' ||
        scenario === 'changed' ||
        scenario === 'unreadable';
      const providers = scriptedResolver(
        [
          ...(listing
            ? [
                [
                  { type: 'tool_call_start' as const, id: 'list', name: 'list_workflows' },
                  { type: 'tool_call_delta' as const, id: 'list', argsJsonDelta: '{}' },
                  { type: 'tool_call_end' as const, id: 'list' },
                  stop('tool_use'),
                ],
              ]
            : []),
          [
            { type: 'tool_call_start', id: 'call', name: 'run_workflow' },
            {
              type: 'tool_call_delta',
              id: 'call',
              argsJsonDelta: JSON.stringify({ workflow: 'review-pr' }),
            },
            { type: 'tool_call_end', id: 'call' },
            stop('tool_use'),
          ],
          textTurn('Done.'),
        ],
        'anthropic',
        (request) => {
          requests.push(request);
          if (scenario === 'changed' && requests.length === 3)
            writeFileSync(join(dir, 'document.yaml'), 'changed');
          if (scenario === 'unreadable' && requests.length === 3) {
            renameSync(dir, dir + '-hidden');
            writeFileSync(dir, 'No complete directory scan');
          }
        },
      );
      const built = await buildChatSession({
        requestContext: 'chat',
        startingMode,
        instructions: noInstructions,
        chat: resolveConfig({}).chat,
        outputStoreFactory: () => Promise.resolve(undefined),
        agentRef: undefined,
        cwd,
        projectConfigDir,
        providers,
        now: Date.now,
        uuid: () => 'sess-workflow-launch',
        delegation: delegation.delegates,
      });
      const chat = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      let row = 0;
      const persister = createSessionPersister({
        usageStore: createSessionUsageStore(client.db),
        mode: 'fresh',
        attachUsageWriter: built.attachUsageWriter,
        governor: built.governor,
        attachDurabilityProbe: built.attachDurabilityProbe,
        attachEffectTurnAllocator: built.attachEffectTurnAllocator,
        store,
        handle: built.handle,
        sessionId: built.sessionId,
        agent: built.agent,
        context: built.context,
        now: Date.now,
        uuid: () => `row-workflow-${String((row += 1))}`,
      });
      const launchWorkflow = vi.fn<(request: WorkflowRunRequest) => Promise<string>>(() =>
        Promise.resolve(
          scenario === 'declined' ? 'Workflow launch declined.' : 'Workflow started.',
        ),
      );
      const { io } = captureIo();
      const handler = createChatLineHandler(
        {
          built,
          opened: { store, db: client.db, close: () => undefined },
          store: chat,
          persister,
          doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
          delegation: {
            port: delegation,
            buildSession: () => Promise.reject(new Error('this test starts no worker')),
            projectConfigDir: undefined,
            homeDir: home,
            providers,
            parentMaxCostMicrocents: undefined,
          },
        },
        {
          io: { ...io, stdoutIsTty: true, stdinIsTty: true },
          global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
          surface: 'home-chat',
          ...(scenario === 'unavailable' ? {} : { launchWorkflow }),
        },
      );
      const unsubscribe = built.handle.subscribe((event) => chat.apply(event));
      try {
        persister.start();
        built.session.start();
        // The model's tool call only enqueues; the queue lives on the built session.
        expect(built.workflows?.queue).toBeDefined();
        const refusal = await built.workflows?.queue.request({ workflow: 'review-pr' });
        expect(refusal).toMatchObject({ status: 'refused' });
        await expect(
          built.workflows?.queue.request({ workflow: 'missing-workflow' }),
        ).resolves.toEqual(refusal);
        expect(launchWorkflow).not.toHaveBeenCalled();
        expect(built.wiredTools).not.toContain('list_workflows');
        const names = handler.reports?.workflows?.sharing;
        if (!names) throw new Error('Missing workflow sharing port.');
        if (savedDraft) built.workflows?.sharing.saved(savedDraft.saved);
        if (scenario === 'guess') {
          const catalog = await names.review();
          expect(catalog?.names).toEqual(['review-pr']);
          expect(catalog?.selected).toEqual([]);
        }
        if (listing) {
          const page = await names.review();
          if (!page) throw new Error('Missing selection.');
          expect(scrubPopupText(page.destination)).toBe(page.destination);
          expect(page.names).toEqual(['review-pr']);
          expect(await names.apply(page, ['review-pr'], new AbortController().signal)).toBe(true);
          expect(built.wiredTools).toContain('list_workflows');
          if (scenario === 'recipient') {
            const current = vi.spyOn(built.session, 'canContinueRecipient').mockReturnValue(false);
            expect(await names.review()).toBeUndefined();
            current.mockRestore();
            expect(built.wiredTools).not.toContain('list_workflows');
          }
          if (scenario === 'withdrawn') {
            const withdrawal = await names.review();
            if (!withdrawal) throw new Error('Missing withdrawal.');
            expect(await names.apply(withdrawal, [], new AbortController().signal)).toBe(true);
          }
        }
        await handler.sendLiteral(
          scenario === 'literal' || scenario === 'unavailable'
            ? 'please run review-pr'
            : 'choose a workflow',
        );
        const visible = listing && scenario !== 'withdrawn' && scenario !== 'recipient';
        if (scenario === 'recipient' || scenario === 'withdrawn' || scenario === 'guess')
          expect(JSON.stringify(requests[0])).not.toContain('review-pr');
        expect(requests[0]?.tools?.some(({ name }) => name === 'list_workflows')).toBe(visible);
        if (scenario === 'recipient' || scenario === 'withdrawn') {
          // The second request follows list_workflows and precedes the model's own guess.
          expect(JSON.stringify(requests.slice(0, 2))).not.toMatch(
            /review-pr|Private title|document\.yaml/u,
          );
        }
        if (visible) {
          expect(JSON.stringify(requests[0])).not.toContain('review-pr');
          expect(JSON.stringify(requests[1])).toContain('review-pr');
          expect(JSON.stringify(requests[1])).not.toMatch(/Private title|document\.yaml/u);
        }
        if (scenario === 'changed' || scenario === 'unreadable') {
          expect(JSON.stringify(requests[2]?.messages)).toContain('queued');
          const notices = chat
            .getSnapshot()
            .state.transcript.flatMap((entry) =>
              entry.role === 'notice' &&
              /Workflow review-pr changed|queued workflow could not be verified/u.test(entry.text)
                ? [entry.text]
                : [],
            );
          expect(notices).toEqual([
            scenario === 'changed'
              ? 'Workflow review-pr changed. Review it again in /workflows.'
              : 'The queued workflow could not be verified. Review it in /workflows and try again.',
          ]);
        }
        expect(client.sqlite.prepare('SELECT count(*) AS n FROM runs').get()).toEqual({ n: 0 });
        if (scenario === 'declined') {
          expect(launchWorkflow).toHaveBeenCalledOnce();
          expect(JSON.stringify(requests[2]?.messages)).toContain('queued');
          expect(JSON.stringify(chat.getSnapshot().state.transcript)).toContain(
            'Workflow launch declined.',
          );
          expect(JSON.stringify(chat.getSnapshot().state.transcript)).not.toContain(
            'Workflow started.',
          );
          return;
        }
        if (scenario !== 'shared' && scenario !== 'literal' && scenario !== 'saved') {
          expect(launchWorkflow).not.toHaveBeenCalled();
          return;
        }
        expect(launchWorkflow).toHaveBeenCalledTimes(1);
        const launched = launchWorkflow.mock.calls[0]?.[0];
        expect(launched?.workflow).toBe('review-pr');
        expect(launched?.review.expectedSourceDigest).toMatch(/^[a-f0-9]{64}$/u);
        expect(launched?.review.expectedArtifactIdentity.artifact.path).toBe(
          savedDraft?.workflow ?? join(dir, 'document.yaml'),
        );
        expect(launched?.review.reviewedReferences).toBeNull();
        expect(
          chat
            .getSnapshot()
            .state.transcript.some(
              (entry) => entry.role === 'notice' && entry.text.includes('Workflow started.'),
            ),
        ).toBe(true);
      } finally {
        unsubscribe();
        built.session.cancel();
        await built.whenHostSafeToClose();
      }
    },
  );
});

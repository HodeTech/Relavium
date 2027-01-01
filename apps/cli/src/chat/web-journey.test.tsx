import * as installed from '../web/installed-profiles.js';
import * as settings from '../popups/operator-settings-port.js';
import { reviewedRecipients } from '../web/recipient-plan.js';
import { readGuidedSetup } from '../web/guided-setup.js';
import {
  renameSync,
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify, stripVTControlCharacters } from 'node:util';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import { render, cleanup } from 'ink-testing-library';
import { useStdout } from 'ink';
import type { ReactElement } from 'react';
import { onTestFinished, vi, it, expect, describe } from 'vitest';
import { scriptedResolver, textTurn, stop } from './test-support.js';
import { composeNetworkProfiles } from '../web/installed-profiles.js';
import { chatWebRecipients } from './http-review.js';
import { LiveEvidence } from './live-evidence.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { loadInitialChatConfig } from './chat-http.js';
import { offlineMcpEndpoint } from '../mcp/network-fixture.test-support.js';
import { offlineWebEgress } from '../web/offline-egress.test-support.js';
import { approveMcpAttachment, mcpLiveToolProofs } from '../mcp/attachment-authority.js';
import {
  prepareNetworkAttachmentTarget,
  GUIDED_SEARCH_ENDPOINT,
} from '../mcp/attachment-target.js';
import { readMcpRegistrations } from '../mcp/registrations.js';
import { prepareNetworkAuto } from '../mcp/network-permission.js';
import { prepareSearchChoice, projectSearch } from '../web/project-search.js';
import { keyedBinding, searchAccount } from '../web/keyed-account.js';
import { pageSettings } from '../web/page-permissions.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  prepareAutoRisksAccepted,
  prepareOperatorSetting,
  prepareMcpRegistration,
  globalConfigPath,
} from '../config/write.js';
import { driveHome } from '../home/drive-home.js';
import * as stores from '../render/tui/chat-store.js';
import { lastAssistantAnswer, toolCallText } from '../render/tui/chat-projection.js';
import * as reviewers from './reviewer-port.js';
import { ChatNotes } from '../notes/port.js';
import { chatResumeCommand, chatCommand, transcriptBoundFor } from '../commands/chat.js';
import { captureIo } from '../test-support.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import { ChatApp } from '../render/tui/chat-ink.js';
import type { ChatStoreController } from '../render/tui/chat-store.js';

const current = () => true;
const accept = () => {};
const model = 'claude-sonnet-4-6';
const query = 'Atlas süre sınırı';
const searchLimit =
  'Search limit reached for this turn. This search was not sent. Answer from available results, state any gaps and do not retry.';
const answer =
  'Atlas allows 30 seconds. The older guide gives 15 seconds. Team policy follows the current guide.';
const domains = ['docs.example', 'archive.example'];
const first = 'https://docs.example/atlas';
const second = 'https://archive.example/atlas';
const team = 'mcp_team_lookup';
const guidedId = 'mcp_search_web_search_exa';
const listing = {
  identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
  tools: [
    {
      name: 'lookup',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: 'web_search_exa',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          objective: { type: 'string' },
          numResults: { type: 'integer' },
        },
        required: ['query', 'objective', 'numResults'],
        additionalProperties: false,
      },
    },
    { name: 'publish', inputSchema: { type: 'object' } },
  ],
};
function call(id: string, name: string, args: unknown): StreamChunk[] {
  return [
    { type: 'tool_call_start', id, name },
    { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
    { type: 'tool_call_end', id },
    stop('tool_use'),
  ];
}

type Access =
  | 'fresh'
  | 'limited'
  | 'disconnected'
  | 'paid-unknown'
  | 'selected-key'
  | 'changed'
  | 'lookup'
  | 'service-error'
  | 'write'
  | 'no-pages'
  | 'no-team-auto'
  | 'empty'
  | 'unusable'
  | 'third-unusable'
  | 'second-error'
  | 'withdraw-at-limit'
  | 'offline';

async function setup(
  home: string,
  cwd: string,
  guided: boolean,
  alt: boolean,
  scripts: StreamChunk[][] | undefined,
  access: Access,
) {
  const fresh =
    access === 'fresh' ||
    access === 'second-error' ||
    access === 'changed' ||
    access === 'disconnected' ||
    access === 'limited';
  const sends: string[] = [];
  const argumentsSent: unknown[] = [];
  let release: () => void = accept;
  const held =
    access === 'write'
      ? new Promise<void>((resolve) => {
          release = resolve;
        })
      : Promise.resolve();
  const mcp = offlineMcpEndpoint(
    listing,
    (tool, args) => {
      argumentsSent.push(args);
      sends.push(tool);
      if (access === 'disconnected') throw new Error('Offline disconnect after admission.');
      if (access === 'service-error' || (access === 'second-error' && sends.length === 2))
        return { isError: true, content: [{ type: 'text', text: 'PRIVATE_SERVICE_DIAGNOSTIC' }] };
      return {
        content: [
          {
            type: 'text',
            text:
              tool === 'lookup'
                ? 'Team policy follows the current guide.'
                : first + ' and ' + second + ' · Search excerpt ' + String(sends.length),
          },
        ],
      };
    },
    access === 'limited' ? 429 : 200,
  );
  const egress = offlineWebEgress();
  egress.resolveHost.mockResolvedValue(access === 'offline' ? [] : ['93.184.216.34']);
  egress.openConnection.mockImplementation((hop) => {
    const search = hop.method === 'POST';
    if (search) argumentsSent.push(JSON.parse(hop.body ?? 'null'));
    sends.push(search ? 'web_search' : hop.url);
    if (access === 'paid-unknown')
      return Promise.reject(new Error('Offline disconnect after admission.'));
    const body = search
      ? JSON.stringify({
          results:
            access === 'empty'
              ? []
              : access === 'unusable' || (access === 'third-unusable' && sends.length === 3)
                ? [{ url: 'invalid' }]
                : [
                    { url: first, title: 'Current guide', highlights: ['Atlas guide'] },
                    { url: second, title: 'Old guide', highlights: ['Atlas guide'] },
                  ],
        })
      : '<main><p>Atlas allows ' +
        (hop.url === first ? '30' : '15') +
        ' seconds.</p>' +
        (hop.url === second ? '<p>Appendix</p>'.repeat(425) : '') +
        '</main>';
    return Promise.resolve({
      status: 200,
      location: undefined,
      headers: { 'content-type': search ? 'application/json' : 'text/html' },
      dispose: vi.fn(),
      body: {
        async *[Symbol.asyncIterator]() {
          await held;
          yield Buffer.from(body);
        },
      },
    });
  });
  const keys = new Map<string, string>();
  const qualified = composeNetworkProfiles(
    {
      ...(fresh || access === 'selected-key' || access === 'paid-unknown'
        ? { publicWeb: true }
        : {}),
      pages: true,
      keyed: 'unattended',
      connections: [{ transport: 'http', local: false, bearer: false }],
      guidedSchema:
        access === 'changed'
          ? '0'.repeat(64)
          : (mcpLiveToolProofs('search', listing).find((row) => row.id === guidedId)?.schema ?? ''),
    },
    egress,
    current,
  );
  if (!qualified?.keyed) throw new Error('Missing test profile');
  const keyed = {
    ...qualified.keyed,
    keychain: () => ({
      get: (id: string) => keys.get(id) ?? null,
      set: (id: string, value: string) => {
        keys.set(id, value);
      },
      delete: (id: string) => keys.delete(id),
    }),
  };
  const profiles = { ...qualified, keyed };
  const requests: LlmRequest[] = [];
  const searchTool = guided ? guidedId : 'web_search';
  const providers = {
    ...scriptedResolver(
      scripts ?? [
        call('search', searchTool, { query }),
        call('first', 'http_request', { url: first + '#part' }),
        call('second', 'http_request', { url: second }),
        call('team', team, { query }),
        textTurn(answer),
      ],
      'anthropic',
      (request) => {
        requests.push(request);
        if (access === 'withdraw-at-limit' && requests.length === 4) {
          const selected = projectSearch(context);
          prepareSearchChoice(context, selected.version, null).publish(accept);
        }
      },
    ),
    endpointKind: () => 'official' as const,
    endpointBaseIdentity: () => 'https://api.anthropic.com',
    endpointCurrent: current,
    captureConnection: () => current,
  };
  await preparePermissionState();
  const context = { home, cwd };
  mkdirSync(join(home, '.relavium'), { mode: 0o700 });
  writeFileSync(
    globalConfigPath(home),
    '[preferences]\nfirst_run_setup_skipped = true\ndefault_model = "' +
      model +
      '"\ndefault_provider = "anthropic"\nalt_screen = ' +
      String(alt) +
      '\n[reviewer]\nmode = "on"\n' +
      (fresh ? '' : '[chat_http]\nallowed_domains = ' + JSON.stringify(domains) + '\n'),
    { mode: 0o600 },
  );
  const recipients = chatWebRecipients({ provider: 'anthropic', model }, providers, 'offline');
  if (!recipients) throw new Error('Missing model binding');
  const networkReview = { profiles, tty: { isTTY: true }, recipients: () => recipients };
  const register = (name: string, url: string) =>
    prepareMcpRegistration(context, {
      action: 'add',
      registration: { name, url, transport: 'http' },
    }).publish();
  if (access === 'limited' || access === 'disconnected')
    searchAccount(home, keyed).change('save', accept, 'example-search-key-synthetic');
  if (!fresh) {
    register('team', 'https://team.example/mcp');
    if (guided) register('search', GUIDED_SEARCH_ENDPOINT);
    const attach = (name: string, tool: string, purpose: 'tools' | 'guided-search') => {
      const row = readMcpRegistrations(context).find((item) => item.registration.name === name);
      const target =
        row && prepareNetworkAttachmentTarget(context, row, 'project', profiles, purpose);
      if (!target) throw new Error('Missing network registration');
      const attachment = approveMcpAttachment(target, listing, [tool], undefined, accept);
      if (access !== 'no-team-auto' || name !== 'team')
        prepareNetworkAuto(target, attachment, recipients, { isTTY: true })
          .review([tool])
          .publish(accept);
      return { attachment, target };
    };
    attach('team', access === 'write' ? 'mcp_team_publish' : team, 'tools');
    if (!guided) searchAccount(home, keyed).change('save', accept, 'example-search-key-synthetic');
    const source = guided
      ? { route: 'exa-mcp' as const, ...attach('search', guidedId, 'guided-search') }
      : keyedBinding(home, keyed);
    if (!source) throw new Error('Missing route');
    prepareSearchChoice(context, projectSearch(context).version, { source, recipients }).publish(
      accept,
    );
    const { loaded, pages } = await loadInitialChatConfig(context, true);
    const runtime = createStartingModeRuntime(loaded, true, undefined, pages);
    const { http } = runtime.refreshHttp(cwd);
    if (access !== 'no-pages')
      for (const name of domains)
        pageSettings(context, http, domains, networkReview, accept).prepare(name, 443, false)();
  }
  prepareAutoRisksAccepted(6, home, undefined, undefined, undefined, 'auto').publish();
  return {
    mcp,
    egress,
    networkReview,
    providers,
    requests,
    sends,
    searchTool,
    argumentsSent,
    release,
  };
}

// Ink's test capture is writable but omits the capability bit checked by
// both production renderers. Never bind to the operator's terminal.
function Capture({ children }: { readonly children: ReactElement }) {
  const { stdout } = useStdout();
  Object.defineProperty(stdout, 'writable', { value: true });
  return children;
}
const inert = () => accept;
const terminal = {
  writeControl: accept,
  lifecycle: {
    onProcessExit: inert,
    onTerminationSignal: inert,
    onInterrupt: inert,
    setRawMode: accept,
    exit: accept,
  },
  jobControlLifecycle: {
    supported: false,
    onSuspend: inert,
    onContinue: inert,
    suspendSelf: accept,
  },
};
const wait = { timeout: 7500 };
const frameText = (screen: ReturnType<typeof render>) =>
  stripVTControlCharacters(screen.lastFrame() ?? '').replace(/\s+/gu, ' ');
const prompt = 'Compare the Atlas guides and check the team policy.';
const runs = ['Home', 'Chat'].flatMap((host) =>
  [true, false].flatMap((alt) => [true, false].map((guided) => ({ host, alt, guided }))),
);

async function fixture(
  guided: boolean,
  alt: boolean,
  scripts?: StreamChunk[][],
  access: Access = 'lookup',
  card?: import('./chat-mode.js').ApprovalPrompt,
) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-web-home-')));
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-web-project-')));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  const client = createClient(':memory:');
  let pending: Promise<void> | undefined;
  const withdrawOnce = (operation: Withdrawal) => (pending ??= withdraw(home, cwd, operation));
  onTestFinished(async () => {
    try {
      await pending;
    } finally {
      cleanup();
      client.sqlite.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      rmSync(cwd, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  });
  runMigrations(client.db);
  const sessions = createSessionStore(client.db);
  const f = await setup(home, cwd, guided, alt, scripts, access);
  const deps = {
    ...terminal,
    io: { ...captureIo().io, stdoutIsTty: true, stdinIsTty: true, env: {} },
    global: {
      cwd,
      configPath: undefined,
      json: false,
      color: false,
      verbosity: 'normal' as const,
    },
    providers: f.providers,
    openSessionStore: () => ({ store: sessions, db: client.db, close: accept }),
  };
  const prompts = vi.fn();
  const createReviewer = reviewers.createReviewerPort;
  const reviewer = vi.spyOn(reviewers, 'createReviewerPort').mockImplementation((...args) => {
    const port = createReviewer(...args);
    return {
      ...port,
      consult: (...input) => {
        prompts();
        return port.consult(...input);
      },
      shadow: (...input) => {
        prompts();
        return port.shadow(...input);
      },
    };
  });
  const exposure = vi.fn();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The observer passes the active ChatNotes receiver to call below.
  const begin = ChatNotes.prototype.beginTurn;
  vi.spyOn(ChatNotes.prototype, 'beginTurn').mockImplementation(function (this: ChatNotes) {
    const turn = begin.call(this);
    const notify = turn.noteExposure;
    if (!notify) return turn;
    return {
      ...turn,
      noteExposure: () => {
        exposure();
        notify();
      },
    };
  });
  const sheets = new Set<unknown>();
  const searchTargets = new Set<string>();
  const create = stores.createChatStore;
  vi.spyOn(stores, 'createChatStore').mockImplementation((...args) => {
    const store = create(...args);
    for (const key of [
      'requestApproval',
      'requestCheckpoint',
      'requestQuestion',
      'requestInstructionConsent',
    ] as const)
      vi.spyOn(store, key).mockImplementation(() => {
        prompts();
        throw new Error('Unexpected intervention');
      });
    if (card) vi.spyOn(store, 'requestApproval').mockImplementation(card);
    store.subscribe(() => {
      const snapshot = store.getSnapshot();
      for (const display of snapshot.toolDisplays.values())
        if (display.outcome === 'running' && display.toolId === 'web_search' && display.target)
          searchTargets.add(display.target);
      const sheet =
        snapshot.approval ??
        snapshot.checkpoint ??
        snapshot.question ??
        snapshot.instructionConsent ??
        snapshot.review;
      if (sheet) sheets.add(sheet);
    });
    return store;
  });
  return {
    home,
    cwd,
    client,
    f,
    deps,
    searchTargets,
    prompts,
    sheets,
    exposure,
    reviewer,
    withdrawOnce,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
const paid = (phrase: string) => ({
  query: phrase,
  type: 'auto',
  numResults: 5,
  contents: { highlights: true },
});
const nextPrompt = 'Repeat for the second set.';
const queuedDetail = 'Use the same search budget for that set.';
async function mounted(
  host: string,
  alt: boolean,
  deps: Fixture['deps'],
  f: Fixture['f'],
  inspect: (
    store: ChatStoreController,
    screen: ReturnType<typeof render>,
    sessionId: string,
  ) => Promise<void>,
  exercise: 'ordinary' | 'queue' | 'withdrawal' = 'ordinary',
) {
  const queued = exercise === 'queue';
  const initial = queued ? 'Research the first set and publish.' : prompt;
  const finish = async (
    store: ChatStoreController,
    screen: ReturnType<typeof render>,
    sessionId: string,
    type: (line: string) => void,
    settled = current,
  ) => {
    if (queued) {
      try {
        await vi.waitFor(() => expect(f.sends).toEqual(['web_search']), wait);
        await vi.waitFor(() => expect(screen.lastFrame()).toContain('May use credits'), wait);
        for (const [index, line] of [nextPrompt, queuedDetail].entries()) {
          type(line);
          await vi.waitFor(
            () => expect(store.getSnapshot().queue.items[index]?.text).toBe(line),
            wait,
          );
        }
      } finally {
        f.release();
      }
    }
    await vi.waitFor(
      () => {
        const { state, queue } = store.getSnapshot();
        expect(state.turnCount).toBe(queued ? 2 : 1);
        expect(state.status).toBe('idle');
        expect(queue.items).toHaveLength(0);
        expect(queue.release).toBeUndefined();
        expect(queue.opening).toBeUndefined();
        expect(settled()).toBe(true);
      },
      exercise === 'withdrawal' ? { timeout: wait.timeout + withdrawalTimeout } : wait,
    );
    await inspect(store, screen, sessionId);
  };
  if (host === 'Chat') {
    await chatCommand(
      { agent: undefined },
      {
        ...deps,
        networkProfiles: f.networkReview.profiles,
        drive: async (ctx) => {
          const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
          ctx.startSession();
          if (!ctx.onModeChange) throw new Error('Expected interactive chat mode controls');
          const screen = render(
            <Capture>
              <ChatApp
                store={ctx.store}
                alternateScreen={alt}
                onExit={accept}
                onError={(err) => {
                  throw err;
                }}
                onModeChange={ctx.onModeChange}
                shouldStop={ctx.shouldStop}
                onSubmit={ctx.processLine}
              />
            </Capture>,
          );
          try {
            await ctx.onActivated?.(() => !ctx.shouldStop());
            if (queued) {
              ctx.onModeChange('ask');
              expect(ctx.store.getSnapshot().mode).toBe('ask');
              ctx.onModeChange('auto');
              expect(ctx.store.getSnapshot().mode).toBe('auto');
            }
            const type = (line: string) => {
              screen.stdin.write(line);
              screen.stdin.write('\r');
            };
            await vi.waitFor(() => expect(screen.lastFrame()).toBeTruthy(), wait);
            type(initial);
            await finish(ctx.store, screen, ctx.handle.sessionId, type);
          } finally {
            off();
            screen.unmount();
          }
          return { kind: 'exit' };
        },
      },
    );
  } else {
    let root: RootAppProps | undefined;
    const overlay = vi.fn();
    let screen: ReturnType<typeof render> | undefined;
    vi.spyOn(installed, 'installedNetworkProfiles').mockReturnValue({
      networkProfiles: f.networkReview.profiles,
    });
    const settingsPort = vi.spyOn(settings, 'createOperatorSettingsPort');
    const done = driveHome({
      ...deps,
      getSize: () => ({ cols: 80, rows: 24 }),
      subscribeResize: inert,
      subscribeSignals: inert,
      subscribeProcessExit: inert,
      exit: accept,
      render: (props) => {
        root = props;
        const view = render(
          <Capture>
            <RootApp {...props} />
          </Capture>,
        );
        screen = view;
        return {
          unmount: () => view.unmount(),
          waitUntilRenderFlush: () => Promise.resolve(),
          waitUntilExit: () => new Promise(() => {}),
        };
      },
    });
    try {
      await vi.waitFor(() => expect(root).toBeDefined(), wait);
      if (!root || !screen) throw new Error('Missing Home');
      const access = settingsPort.mock.calls[0]?.[5]?.network;
      const projection = access && reviewedRecipients(access.recipients);
      expect(projection?.proof).toBe(f.networkReview.recipients()?.proof);
      expect(projection?.current()).toBe(true);
      const live = vi.spyOn(f.providers, 'endpointCurrent').mockReturnValue(false);
      expect(projection?.current()).toBe(false);
      live.mockRestore();
      const { controller, nativePrompt, popups } = root;
      const view = screen;
      const observe = () => {
        if (nativePrompt?.getSnapshot().active || popups?.getSnapshot().open) overlay();
      };
      const detachNative = nativePrompt?.subscribe(observe);
      const detachPopup = popups?.subscribe(observe);
      onTestFinished(() => {
        detachNative?.();
        detachPopup?.();
      });
      observe();
      await vi.waitFor(() => expect(view.lastFrame()).toBeTruthy(), wait);
      const type = (line: string) => {
        view.stdin.write(line);
        view.stdin.write('\r');
      };
      type(initial);
      await vi.waitFor(() => {
        expect(controller.getSnapshot().session).toBeDefined();
      }, wait);
      const session = controller.getSnapshot().session;
      if (!session) throw new Error('Missing chat');
      await finish(
        session.store,
        screen,
        session.sessionId,
        type,
        () => !controller.getSnapshot().submitBusy,
      );
      expect(overlay).not.toHaveBeenCalled();
    } finally {
      if (root) {
        const { controller } = root;
        const leave = () => {
          controller.handleKey('c', { ctrl: true });
          controller.handleKey('c', { ctrl: true });
        };
        if (controller.getSnapshot().mode !== 'home') {
          leave();
          await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'), wait);
        }
        leave();
      }
      await done;
    }
  }
}

async function research(
  deps: Fixture['deps'],
  f: Fixture['f'],
  mode?: import('@relavium/shared').ChatMode,
) {
  const completed: unknown[] = [];
  const last: unknown[] = [];
  const toolRows: string[] = [];
  let copied: string | undefined;
  await chatCommand(
    { agent: undefined },
    {
      ...deps,
      networkProfiles: f.networkReview.profiles,
      drive: async (ctx) => {
        const off = ctx.handle.subscribe((event) => {
          ctx.store.apply(event);
          if (event.type === 'session:turn_completed') completed.push(event);
        });
        try {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          if (mode && mode !== 'auto') ctx.onModeChange?.(mode);
          await ctx.processLine(prompt);
          ctx.store.flush();
          const snapshot = ctx.store.getSnapshot();
          last.push(snapshot.state.transcript.at(-1));
          copied = lastAssistantAnswer(snapshot.state.transcript);
          for (const entry of snapshot.state.transcript)
            if (entry.role === 'tools')
              for (const row of entry.calls)
                toolRows.push(toolCallText(row, snapshot.toolDisplays.get(row.id)));
        } finally {
          off();
        }
        return { kind: 'exit' };
      },
    },
  );
  expect(completed).toHaveLength(1);
  return { completion: completed[0], last: last[0], toolRows, copied };
}

type Withdrawal = 'team' | 'page' | 'search';
const withdrawalTimeout = 10_000;
async function withdraw(home: string, cwd: string, operation: Withdrawal) {
  const result = await promisify(execFile)(
    process.execPath,
    [
      '--no-warnings',
      '--experimental-transform-types',
      '--import',
      new URL('../engine/fixtures/usage-coverage-crash-register.mjs', import.meta.url).href,
      fileURLToPath(new URL('../web/fixtures/withdraw.ts', import.meta.url)),
      home,
      cwd,
      operation,
    ],
    {
      cwd,
      env: { HOME: home, USERPROFILE: home, TMPDIR: realpathSync(tmpdir()) },
      timeout: withdrawalTimeout,
      maxBuffer: 8192,
    },
  );

  if (result.stdout !== 'withdrawn') throw new Error('Withdrawal did not complete');
}

describe.skipIf(process.platform === 'win32')('selected personal search in Plan', () => {
  it.each(['approve', 'reject'] as const)(
    'discloses the cost before a one-time %s decision',
    async (outcome) => {
      const cards: unknown[] = [];
      const { deps, f } = await fixture(
        false,
        true,
        [call('billable', 'web_search', { query, maxResults: 3 }), textTurn(answer)],
        'selected-key',
        (request, cacheable, _signal, live, _facts, presentation) => {
          cards.push({
            id: request.toolId,
            cacheable,
            why: presentation?.why,
            warnsAboutCredits: live?.privateReview?.target?.includes('May use credits'),
            sends: [...f.sends],
          });
          return outcome === 'approve'
            ? Promise.resolve({ outcome, scope: 'once' } as const)
            : Promise.resolve({ outcome });
        },
      );
      await research(deps, f, 'plan');
      expect(cards).toEqual([
        {
          id: 'web_search',
          cacheable: false,
          why: 'plan_web',
          warnsAboutCredits: true,
          sends: [],
        },
      ]);
      const offer = f.requests[0]?.tools?.find((t) => t.name === 'web_search');
      expect(offer?.description).toContain('account credits');
      expect(offer?.parameters).toMatchObject({
        properties: { maxResults: { minimum: 1, maximum: 10 } },
      });
      expect(f.sends).toEqual(outcome === 'approve' ? ['web_search'] : []);
      expect(f.argumentsSent).toEqual(
        outcome === 'approve' ? [{ ...paid(query), numResults: 3 }] : [],
      );
      expect(f.mcp.methods).not.toContain('tools/call');
    },
  );
});

describe.skipIf(process.platform === 'win32')('public research in a fresh project', () => {
  it.each([true, false])(
    'rechecks a new account at approval after recovery (restored %s)',
    async (restore) => {
      const { home, cwd, deps, f } = await fixture(
        false,
        true,
        [call('recovered', 'web_search', { query }), textTurn(answer)],
        'fresh',
        () => {
          if (restore) renameSync(file + '.original', file);
          return Promise.resolve({ outcome: 'approve', scope: 'once' } as const);
        },
      );
      const context = { home, cwd };
      const profile = f.networkReview.profiles.keyed;
      if (!profile) throw new Error('Missing account');
      prepareSearchChoice(context, projectSearch(context).version, 'disabled').publish(accept);
      const file = join(home, '.relavium', 'mcp-authority.db');
      renameSync(file, file + '.original');
      copyFileSync(file + '.original', file);
      const read = () => readGuidedSetup(context, { assertAdmitting: accept }, f.networkReview);
      read().publicSearch?.enable?.();
      searchAccount(home, profile).change('save', accept, 'separate-offline-key');
      expect(read().publicSearch?.active).toBe(true);
      const use = read().keyed?.actions.find((action) => action.id === 'use');
      if (!use) throw new Error('Missing account action');
      await use.run('home', new AbortController().signal);
      expect(projectSearch(context).value?.route).toBe('exa-api');
      expect(f.sends).toEqual([]);
      await research(deps, f, restore ? 'ask' : 'auto');
      expect(f.requests[0]?.tools?.find((t) => t.name === 'web_search')?.description).toContain(
        'credits',
      );
      expect(f.requests[0]?.tools?.map((t) => t.name)).not.toContain('http_request');
      expect(f.mcp.methods).toEqual([]);
      expect(f.sends).toEqual(restore ? [] : ['web_search']);
      expect(JSON.stringify(f.requests)).not.toContain('separate-offline-key');
    },
  );
  it.each([true, false])(
    'rechecks the recovered route at dispatch (original store restored during approval %s)',
    async (restore) => {
      let restored = false;
      const { home, cwd, deps, f, prompts } = await fixture(
        false,
        true,
        [call('recovered', 'web_search', { query }), textTurn(answer)],
        'fresh',
        () => {
          if (restore) {
            renameSync(file + '.original', file);
            restored = true;
          }
          return Promise.resolve({ outcome: 'approve', scope: 'once' } as const);
        },
      );
      const context = { home, cwd };
      prepareSearchChoice(context, projectSearch(context).version, 'disabled').publish(accept);
      const file = join(home, '.relavium', 'mcp-authority.db');
      renameSync(file, file + '.original');
      copyFileSync(file + '.original', file);
      const setup = readGuidedSetup(context, { assertAdmitting: accept }, f.networkReview);
      expect(setup.publicSearch?.active).toBe(false);
      setup.publicSearch?.enable?.();
      expect(f.sends).toEqual([]);
      await research(deps, f, restore ? 'ask' : 'auto');
      expect(f.requests[0]?.tools?.find((t) => t.name === 'web_search')?.description).toContain(
        'account-free',
      );
      expect(f.requests[0]?.tools?.some((t) => t.name === 'http_request')).toBe(false);
      if (restore) {
        expect(restored).toBe(true);
        expect(f.mcp.methods).toEqual([]);
        expect(f.sends).toEqual([]);
        return;
      }
      expect(f.sends).toEqual(['web_search_exa']);
      expect(f.argumentsSent).toEqual([{ query, objective: query, numResults: 5 }]);
      expect(prompts).not.toHaveBeenCalled();
    },
  );
  it.each(['auto', 'ask', 'accept-edits', 'plan'] as const)(
    'discovers only after admission and reads new sites in %s',
    async (mode) => {
      const url = 'https://react.dev/';
      const cards: string[] = [];
      const { deps, f, prompts, searchTargets } = await fixture(
        false,
        true,
        [
          call('new-site', 'http_request', { url }),
          call('first-search', 'web_search', { query }),
          textTurn(answer),
        ],
        'fresh',
        (request, cacheable, _signal, live, _facts, card) => {
          expect(card?.why).toBe(
            mode === 'plan'
              ? 'plan_web'
              : mode === 'accept-edits'
                ? 'mode_accept_edits'
                : 'mode_ask',
          );
          expect(cacheable).toBe(false);
          expect(live?.privateReview).toBeDefined();
          expect(f.mcp.methods).toEqual([]);
          cards.push(request.toolId);
          return Promise.resolve({ outcome: 'approve', scope: 'once' } as const);
        },
      );
      await research(deps, f, mode);
      expect(f.requests[0]?.tools?.map((t) => t.name)).toEqual(
        expect.arrayContaining(['http_request', 'web_search']),
      );
      const offer = f.requests[0]?.tools?.find((t) => t.name === 'web_search');
      expect(offer?.description).toContain('account-free');
      expect([...searchTargets]).toEqual(['Exa MCP']);
      expect(offer?.parameters).toMatchObject({ required: ['query'], additionalProperties: false });
      expect(JSON.stringify(offer?.parameters)).not.toContain('maxResults');
      expect(cards).toEqual(mode === 'auto' ? [] : ['http_request', 'web_search']);
      expect(f.sends).toEqual([url, 'web_search_exa']);
      expect(f.argumentsSent).toEqual([{ query, objective: query, numResults: 5 }]);
      expect(JSON.stringify(f.requests.at(-1)?.messages)).toContain(first);
      expect(prompts).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['http_request', { url: 'https://react.dev/?q=release' }],
    ['http_request', { url: 'https://react.dev/cancel/reservation/abc123' }],
    ['http_request', { url: 'https://react.dev/sign-out' }],
    ['http_request', { url: 'https://react.dev/sign/out' }],
    ['http_request', { url: 'https://react.dev/webHook' }],
    ['http_request', { url: 'https://react.dev/auth/Sign%5FOut' }],
    ['http_request', { url: 'https://react.dev/order/cancelReservation' }],
    ['http_request', { url: 'https://react.dev/orders/a8de1079-0f23-4682-8ccc-65c502890db7' }],
    ['web_search', { query: 'contact info@example.org' }],
  ] as const)('shows a private Auto card before %s and honors refusal', async (tool, args) => {
    const cards: unknown[] = [];
    const { deps, f } = await fixture(
      false,
      true,
      [call('private', tool, args), textTurn(answer)],
      'fresh',
      (_request, cacheable, _signal, live, _facts, card) => {
        expect(card?.why).toBe('auto_web');
        expect(cacheable).toBe(false);
        cards.push(live?.privateReview);
        return Promise.resolve({ outcome: 'reject' } as const);
      },
    );
    await research(deps, f);
    expect(cards).toHaveLength(1);
    expect(JSON.stringify(cards)).toContain('Review');
    expect(f.sends).toEqual([]);
    expect(f.mcp.methods).toEqual([]);
  });
  it.each(['page', 'search'])('honors independent %s opt-out on launch', async (target) => {
    const { home, cwd, deps, f } = await fixture(false, true, [textTurn(answer)], 'fresh');
    const context = { home, cwd };
    if (target === 'page') {
      const { loaded, pages } = await loadInitialChatConfig(context, true);
      const { http } = createStartingModeRuntime(loaded, true, undefined, pages).refreshHttp(cwd);
      const toggle = pageSettings(context, http, [], f.networkReview, accept).publicPages;
      if (!toggle) throw new Error('Missing page control');
      toggle.change(false)();
    } else prepareSearchChoice(context, projectSearch(context).version, 'disabled').publish(accept);
    await research(deps, f);
    const names = f.requests[0]?.tools?.map((t) => t.name);
    expect(names).toContain(target === 'page' ? 'web_search' : 'http_request');
    expect(names).not.toContain(target === 'page' ? 'http_request' : 'web_search');
    expect(f.sends).toEqual([]);
    expect(f.mcp.methods).toEqual([]);
  });
  it('keeps a returned service error with its reviewed recipient even when the service marks it failed', async () => {
    const { deps, f } = await fixture(
      false,
      true,
      [
        call('lookup', team, { query }),
        call('worker', 'delegate_task', {
          name: 'Review',
          task: 'Investigate PRIVATE_SERVICE_DIAGNOSTIC',
          tools: [],
        }),
        textTurn(answer),
      ],
      'service-error',
    );
    const result = await research(deps, f);
    expect(f.sends).toEqual(['lookup']);
    expect(f.requests[1]?.tools?.some((t) => t.name === 'delegate_task')).toBe(true);
    expect(JSON.stringify(f.requests[1]?.messages)).toContain('PRIVATE_SERVICE_DIAGNOSTIC');
    expect(f.requests).toHaveLength(3);
    expect(JSON.stringify(f.requests.at(-1)?.messages)).not.toContain('Worker started');
    expect(result.toolRows.join(' ')).toContain('failed');
    const refusal = JSON.stringify(f.requests.at(-1)?.messages.at(-1));
    expect(refusal).toContain('No current transfer approval covers this evidence and destination.');
    expect(refusal).toContain('Nothing was sent or changed by this action.');
    expect(refusal).toContain('Do not retry or suggest switching modes.');
    expect(refusal).not.toContain('PRIVATE_SERVICE_DIAGNOSTIC');
    expect(f.requests.at(-1)?.messages.at(-1)).toMatchObject({
      role: 'tool',
      content: [
        {
          type: 'tool_result',
          toolCallId: 'worker',
          isError: true,
        },
      ],
    });
  });
  it('rechecks a withdrawal while a card is visible before discovery', async () => {
    const { home, cwd, deps, f } = await fixture(
      false,
      true,
      [call('late', 'web_search', { query }), textTurn(answer)],
      'fresh',
      () => {
        const context = { home, cwd };
        prepareSearchChoice(context, projectSearch(context).version, 'disabled').publish(accept);
        return Promise.resolve({ outcome: 'approve', scope: 'once' } as const);
      },
    );
    await research(deps, f, 'ask');
    expect(projectSearch({ home, cwd }).value?.route).toBe('disabled');
    expect(f.mcp.methods).toEqual([]);
    expect(f.sends).toEqual([]);
  });
  it.each(['selected-key', 'fresh'] as const)(
    'lets the model correct an invalid count on %s before any send',
    async (route) => {
      const { deps, f } = await fixture(
        false,
        true,
        [
          call('bad-count', 'web_search', { query, maxResults: route === 'fresh' ? 2 : 11 }),
          textTurn(answer),
        ],
        route,
      );
      const { completion } = await research(deps, f);
      expect(completion).toMatchObject({ stopReason: 'stop' });
      expect(f.requests).toHaveLength(2);
      const feedback = JSON.stringify(f.requests.at(-1)?.messages);
      expect(feedback).toContain('Omit maxResults');
      expect(feedback).not.toContain(query);
      expect(f.sends).toEqual([]);
      const { store } = deps.openSessionStore();
      const [session] = store.listSessions();
      const full = session && store.loadFull(session.id);
      if (!full) throw new Error('Missing persisted Web session');
      const resumed = new LiveEvidence(
        { provider: 'test', model: 'main' },
        () => true,
        () => undefined,
      );
      resumed.restoreNetwork(full.messages);
      expect(resumed.networkResult()).toBe(false);
      // Older errors also cover server failures, even when the receipt has zero bytes.
      resumed.restoreNetwork(
        full.messages.map((row) => ({
          ...row,
          content: row.content.map((part) =>
            part.type === 'tool_result' ? { ...part, outcome: 'error' as const } : part,
          ),
        })),
      );
      expect(resumed.networkResult()).toBe(true);
    },
  );
  it('stops before sending a phrase if discovery changed', async () => {
    const { deps, f } = await fixture(
      false,
      true,
      [call('public', 'web_search', { query }), textTurn(answer)],
      'changed',
    );
    await research(deps, f);
    expect(f.mcp.methods).toContain('tools/list');
    expect(f.sends).toEqual([]);
  });
});
describe.skipIf(process.platform === 'win32')('combined research in Auto', () => {
  it.each(
    ['Home', 'Chat'].flatMap((host) =>
      (['search', 'page', 'guided', 'team'] as const).map((operation) => ({ host, operation })),
    ),
  )(
    '$host observes a second process withdrawing $operation during resolution',
    async ({ host, operation }) => {
      const action =
        operation === 'search'
          ? 'web_search'
          : operation === 'page'
            ? 'http_request'
            : operation === 'guided'
              ? guidedId
              : team;
      const args = operation === 'page' ? { url: first } : { query };
      const { f, deps, prompts, sheets, withdrawOnce } = await fixture(
        operation === 'guided',
        true,
        [call('request', action, args), textTurn(answer)],
      );
      const resolver =
        operation === 'team' || operation === 'guided' ? f.mcp.resolve : f.egress.resolveHost;
      let complete = false;
      let failure: unknown;
      let attempted = false;
      resolver.mockImplementation(async () => {
        // The SDK initializes and lists before receiving a tool call.
        if (!attempted && f.requests.length > 0) {
          attempted = true;
          try {
            await withdrawOnce(operation === 'guided' ? 'search' : operation);
            complete = true;
          } catch (error) {
            failure = error;
            throw error;
          }
        }
        return ['93.184.216.34'];
      });
      await mounted(
        host,
        true,
        deps,
        f,
        async (store) => {
          await vi.waitFor(
            () =>
              expect(store.getSnapshot().state.transcript.at(-1)).toMatchObject({
                summary: { errorCode: 'tool_unavailable' },
              }),
            wait,
          );
        },
        'withdrawal',
      );
      expect(f.requests[0]?.tools?.some((t) => t.name === action)).toBe(true);
      expect(failure).toBeUndefined();
      expect(complete).toBe(true);
      expect(f.sends).toEqual([]);
      expect(f.egress.openConnection).not.toHaveBeenCalled();
      expect(f.mcp.methods).not.toContain('tools/call');
      expect(prompts).not.toHaveBeenCalled();
      expect(sheets.size).toBe(0);
      expect(f.requests).toHaveLength(1);
    },
    20000 + withdrawalTimeout,
  );

  it.each(['Home', 'Chat'])(
    '%s keeps the admitted outcome when a second process withdraws Auto before the reply',
    async (host) => {
      const { f, deps, client, prompts, sheets, withdrawOnce } = await fixture(false, true, [
        call('admitted', team, { query }),
        call('again', team, { query }),
        textTurn(answer),
      ]);
      const start = f.mcp.start.getMockImplementation();
      if (!start) throw new Error('Missing offline transport');
      let withdrawn = false;
      f.mcp.start.mockImplementation(async (...args) => {
        const reply = await start(...args);
        if (!withdrawn && args[0].body?.includes('"tools/call"')) {
          await withdrawOnce('team');
          withdrawn = true;
        }
        return reply;
      });
      await mounted(
        host,
        true,
        deps,
        f,
        async (store) => {
          expect(withdrawn).toBe(true);
          expect(f.sends).toEqual(['lookup']);
          expect(f.mcp.methods.filter((method) => method === 'tools/call')).toHaveLength(1);
          expect(f.requests[0]?.tools?.map((t) => t.name)).toContain(team);
          expect(f.requests[1]?.tools?.map((t) => t.name)).not.toContain(team);
          expect(JSON.stringify(f.requests[1]?.messages)).toContain('Team policy follows');
          expect(
            client.sqlite.prepare('select tool_id,state from run_effects order by rowid').all(),
          ).toEqual([{ tool_id: team, state: 'committed' }]);
          expect(prompts).not.toHaveBeenCalled();
          expect(sheets.size).toBe(0);
          await vi.waitFor(() => expect(store.getSnapshot().state.status).toBe('idle'), wait);
        },
        'withdrawal',
      );
    },
    20000 + withdrawalTimeout,
  );

  it.each(runs)(
    '$host with alternate screen $alt and guided search $guided',
    async ({ host, alt, guided }) => {
      const { client, f, deps, prompts, sheets, exposure, reviewer } = await fixture(guided, alt);
      let inspected = false;
      const inspect = async (store: ChatStoreController, screen: ReturnType<typeof render>) => {
        store.flush();
        const state = store.getSnapshot();
        expect(state.mode).toBe('auto');
        expect(state.state.status).toBe('idle');
        expect(state.state.transcriptBound).toEqual(transcriptBoundFor(alt));
        expect(f.sends).toEqual([
          guided ? 'web_search_exa' : 'web_search',
          first,
          second,
          'lookup',
        ]);
        expect(f.requests).toHaveLength(5);
        expect(f.argumentsSent).toEqual([
          guided ? { query, objective: query, numResults: 5 } : paid(query),
          { query },
        ]);
        const hits = JSON.stringify(f.requests[1]?.messages);
        expect(hits).toContain(first);
        expect(hits).toContain(second);
        expect(exposure).toHaveBeenCalledTimes(4);
        expect(reviewer).toHaveBeenCalled();
        const rows = client.sqlite.prepare('select * from run_effects order by rowid').all();
        expect(rows).toMatchObject(
          [f.searchTool, team].map((tool_id) => ({
            tool_id,
            state: 'committed',
            result_json: null,
          })),
        );
        const receipts = JSON.stringify(rows);
        for (const marker of [
          query,
          first,
          second,
          'example-search-key-synthetic',
          'Team policy follows',
        ])
          expect(receipts).not.toContain(marker);
        const setupCalls = ['initialize', 'notifications/initialized', 'tools/list'];
        expect(f.mcp.methods).toEqual(
          guided
            ? [...setupCalls, ...setupCalls, 'tools/call', 'tools/call']
            : [...setupCalls, 'tools/call'],
        );
        expect(f.egress.openConnection.mock.calls.map(([hop]) => [hop.method, hop.url])).toEqual([
          ...(guided ? [] : [['POST', 'https://api.exa.ai/search']]),
          ['GET', first],
          ['GET', second],
        ]);
        const tools = f.requests[0]?.tools?.map((tool) => tool.name);
        expect(tools).toEqual(expect.arrayContaining([f.searchTool, 'http_request', team]));
        expect(tools).not.toContain(guided ? 'web_search' : guidedId);
        expect(tools).not.toContain('mcp_team_publish');
        expect(tools).not.toContain('mcp_search_lookup');
        const evidence = JSON.stringify(f.requests.at(-1)?.messages);
        expect(evidence).toContain('30 seconds');
        expect(evidence).toContain('15 seconds');
        expect(evidence).toContain('Team policy follows');
        expect(evidence).not.toContain('example-search-key-synthetic');
        const displays = [...state.toolDisplays.values()];
        expect(displays.map((row) => [row.toolId, row.outcome])).toEqual(
          [f.searchTool, 'http_request', 'http_request', team].map((name) => [name, 'success']),
        );
        expect(
          f.mcp.start.mock.calls
            .filter(([hop]) => hop.body?.includes('"tools/call"'))
            .map(([hop]) => hop.url),
        ).toEqual([...(guided ? [GUIDED_SEARCH_ENDPOINT] : []), 'https://team.example/mcp']);
        expect(prompts).not.toHaveBeenCalled();
        expect(sheets.size).toBe(0);
        await vi.waitFor(() => {
          expect(frameText(screen)).toContain(answer);
        }, wait);
        expect(displays[2]?.target).toContain('Page excerpt');
        expect(frameText(screen)).toContain('Page excerpt');
        if (guided) expect(frameText(screen)).not.toMatch(/Server text|Response not verified/u);
        if (!guided) {
          expect(frameText(screen)).toContain('Results returned');
          expect(frameText(screen)).toContain('May use credits');
        }
        expect(screen.lastFrame()).not.toContain(query);
        const read = displays[1];
        if (!read) throw new Error('Missing read');
        store.openDetails(read.callId);
        const fields = JSON.stringify(store.getSnapshot().review?.document?.preview.fields);
        expect(fields).toContain('30 seconds');
        expect(fields).toContain(first);
        await vi.waitFor(() => expect(screen.lastFrame()).toContain('Sources for this turn'), wait);
        expect(fields.includes('Same destination')).toBe(!guided);
        store.closeDetails();
        inspected = true;
      };
      await mounted(host, alt, deps, f, inspect);
      const decisions = client.sqlite
        .prepare(
          'select action_class,mode,scope,answer,reviewer,latency_ms from approval_decisions order by id',
        )
        .all();
      expect(decisions).toEqual(
        Array.from({ length: 4 }, () => ({
          action_class: 'egress',
          mode: 'auto',
          scope: 'auto_pass',
          answer: 'approve',
          reviewer: null,
          latency_ms: null,
        })),
      );
      expect(inspected).toBe(true);
    },
    20000,
  );

  it.each(runs.filter((row) => !row.guided))(
    '$host with alternate screen $alt renews turn budgets through the queue and resume without replaying writes',
    async ({ host, alt }) => {
      const searches = (start: number, count: number) =>
        Array.from({ length: count }, (_, i) => {
          const id = String(start + i);
          return call('search-' + id, 'web_search', { query: query + ' ' + id });
        });
      const publish = (id: string) => call(id, 'mcp_team_publish', {});
      const scripts = [
        ...searches(1, 3),
        publish('first'),
        textTurn('First set.'),
        ...searches(4, 3),
        publish('second'),
        textTurn('Second set.'),
        [...searches(7, 2).flatMap((script) => script.slice(0, -1)), stop('tool_use')],
        textTurn('Resumed.'),
      ];
      const { deps, f, prompts, sheets, client, home, cwd } = await fixture(
        false,
        alt,
        scripts,
        'write',
      );
      prepareOperatorSetting('preferences.web_searches_per_turn', 3, { home, cwd }).publish();
      const networkProfiles = f.networkReview.profiles;
      const batch = ['web_search', 'web_search', 'web_search', 'publish'];
      let sessionId = '';
      await mounted(
        host,
        alt,
        deps,
        f,
        async (_store, screen, id) => {
          sessionId = id;
          expect(f.sends).toEqual([...batch, ...batch]);
          expect(JSON.stringify(f.requests[5]?.messages)).toContain(nextPrompt);
          expect(JSON.stringify(f.requests[5]?.messages)).toContain(queuedDetail);
          expect(f.requests[8]?.tools?.map((tool) => tool.name)).not.toContain('web_search');
          await vi.waitFor(() => expect(screen.lastFrame()).toContain('Second set.'), wait);
          expect(frameText(screen)).toContain('Search limit reached for this turn');
          // The viewport holds the latest turn, while inline retains both.
          expect(frameText(screen).match(/May use credits/gu)).toHaveLength(alt ? 3 : 6);
        },
        'queue',
      );
      expect(sessionId).not.toBe('');
      const committed = () =>
        client.sqlite
          .prepare("select tool_id from run_effects where state = 'committed' order by rowid")
          .all();
      expect(committed()).toEqual(
        [...batch, ...batch].map((name) => ({
          tool_id: name === 'publish' ? 'mcp_team_publish' : name,
        })),
      );
      prepareOperatorSetting('preferences.web_searches_per_turn', 1, { home, cwd }).publish();
      await chatResumeCommand(
        { sessionId },
        {
          ...deps,
          networkProfiles,
          drive: async (ctx) => {
            const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
            try {
              ctx.startSession();
              await ctx.onActivated?.(() => !ctx.shouldStop());
              expect(ctx.handle.sessionId).toBe(sessionId);
              expect(ctx.store.getSnapshot().mode).toBe('auto');
              expect(f.sends).toEqual([...batch, ...batch]);
              await ctx.processLine('Search once more.');
            } finally {
              off();
            }
            return { kind: 'exit' };
          },
        },
      );
      expect(f.sends).toEqual([...batch, ...batch, 'web_search']);
      expect(f.requests).toHaveLength(12);
      expect(f.requests[10]?.tools?.find((t) => t.name === 'web_search')?.description).toContain(
        '1 search per turn',
      );
      expect(JSON.stringify(f.requests[11]?.messages)).toContain(searchLimit);
      expect(JSON.stringify(f.requests[11]?.messages)).not.toContain(query + ' 8');
      const phrase = (n: number) => paid(query + ' ' + String(n));
      expect(f.argumentsSent).toEqual([
        phrase(1),
        phrase(2),
        phrase(3),
        {},
        phrase(4),
        phrase(5),
        phrase(6),
        {},
        phrase(7),
      ]);
      for (const request of f.requests)
        expect(request.tools?.map((t) => t.name)).not.toContain(team);
      // Resume sweeps the disclosed committed rows. Only the seventh search remains.
      expect(committed()).toEqual([{ tool_id: 'web_search' }]);
      expect(prompts).not.toHaveBeenCalled();
      expect(sheets.size).toBe(0);
    },
    20000,
  );

  it.each(
    runs
      .filter((r) => !r.guided)
      .flatMap(({ host, alt }) =>
        (['limited', 'disconnected', 'paid-unknown'] as const).map((access) => ({
          host,
          alt,
          access,
        })),
      ),
  )(
    '$host with alternate screen $alt stops after one search on $access',
    async ({ host, alt, access }) => {
      const { deps, f, prompts } = await fixture(
        false,
        alt,
        [call('one-search', 'web_search', { query }), textTurn('Continue locally.')],
        access,
      );
      await mounted(host, alt, deps, f, async (store, screen) => {
        const paid = access === 'paid-unknown';
        const label =
          access === 'limited'
            ? 'Rate limited'
            : paid
              ? 'May use credits'
              : 'Query may have been sent';
        await vi.waitFor(() => {
          const text = frameText(screen);
          expect(text).not.toMatch(/Exa (MCP|API)/u);
          expect(text).toContain(label);
          expect(text).not.toContain(query);
        }, wait);
        screen.stdin.write('Draft after a search');
        await vi.waitFor(() => expect(frameText(screen)).toContain('Draft after a search'), wait);
        const [call] = store.getSnapshot().toolDisplays.values();
        if (!call) throw new Error('Missing search receipt.');
        store.openDetails(call.callId);
        const fields = JSON.stringify(store.getSnapshot().review?.document);
        if (access === 'limited') {
          expect(fields).toContain('No other search service contacted');
          expect(fields).toContain('Continue locally');
        } else if (paid) expect(fields).toContain('Check credits');
        store.closeDetails();
        await vi.waitFor(() => expect(frameText(screen)).toContain('Draft after a search'), wait);
        screen.stdin.write('\u0015');
        await vi.waitFor(
          () => expect(frameText(screen)).not.toContain('Draft after a search'),
          wait,
        );
      });
      const paid = access === 'paid-unknown';
      expect(f.sends).toEqual([paid ? 'web_search' : 'web_search_exa']);
      expect(f.egress.openConnection).toHaveBeenCalledTimes(paid ? 1 : 0);
      expect(f.mcp.methods.filter((method) => method === 'tools/call')).toHaveLength(paid ? 0 : 1);
      expect(prompts).not.toHaveBeenCalled();
    },
    20000,
  );
  const attempted = [
    ['offline', 'Search not sent'],
    ['empty', 'No matches'],
    ['unusable', 'No readable sources'],
  ] as const;
  it.each(
    runs
      .filter((row) => !row.guided)
      .flatMap(({ host, alt }) =>
        attempted.map(([access, label]) => ({ host, alt, access, label })),
      ),
  )(
    '$host with alternate screen $alt shows the search outcome for $access evidence',
    async ({ host, alt, access, label }) => {
      const { deps, f, prompts, sheets } = await fixture(
        false,
        alt,
        [
          call('search', 'web_search', { query }),
          textTurn('I could not verify the current limit.'),
        ],
        access,
      );
      let inspected = false;
      await mounted(host, alt, deps, f, async (store, screen) => {
        await vi.waitFor(() => {
          const frame = frameText(screen);
          expect(frame).toContain(label);
          if (access === 'offline') {
            expect(frame).toContain('Check your connection');
            expect(frame).toContain('/details');
            expect(frame).not.toMatch(/wire the capability|fresh session/iu);
          }
          expect(frame?.includes('May use credits')).toBe(access !== 'offline');
          expect(frame).not.toContain(query);
          expect(frame).not.toContain('example-search-key-synthetic');
        }, wait);
        expect(sheets.size).toBe(0);
        if (access === 'offline') {
          const [search] = store.getSnapshot().toolDisplays.values();
          if (!search) throw new Error('Missing search');
          store.openDetails(search.callId);
          await vi.waitFor(
            () => expect(frameText(screen)).toContain('Sources for this turn'),
            wait,
          );
          expect(frameText(screen)).toContain('Search not sent');
          const details = store.getSnapshot().review?.document?.preview;
          expect(details?.target).toBe('Exa API');
          expect(JSON.stringify(details)).not.toContain('May use credits');
          expect(screen.lastFrame()).not.toContain('May use credits');
          store.closeDetails();
        }
        inspected = true;
      });
      expect(inspected).toBe(true);
      expect(f.sends).toEqual(access === 'offline' ? [] : ['web_search']);
      expect(f.argumentsSent).toEqual(access === 'offline' ? [] : [paid(query)]);
      expect(prompts).not.toHaveBeenCalled();
    },
    20000,
  );

  it.each(['no-pages', 'no-team-auto'] as const)(
    'keeps partial evidence with %s',
    async (access) => {
      const pages = access === 'no-team-auto';
      const partial = pages
        ? 'The guide says 30 seconds. Team policy remains unverified.'
        : 'Team policy follows the current guide. The time limit remains unverified.';
      const { deps, f, prompts, sheets, exposure } = await fixture(
        false,
        false,
        [
          call('search', 'web_search', { query }),
          pages
            ? call('page', 'http_request', { url: 'https://docs.example:443/atlas' })
            : call('team', team, { query }),
          textTurn(partial),
        ],
        access,
      );
      const { completion, last } = await research(deps, f);
      expect(completion).toMatchObject({ stopReason: 'stop' });
      expect(last).toMatchObject({ role: 'assistant', text: partial });
      expect(f.sends).toEqual(['web_search', pages ? first : 'lookup']);
      expect(f.requests).toHaveLength(3);
      for (const req of f.requests) {
        const tools = req.tools?.map((tool) => tool.name);
        expect(tools).toContain(pages ? 'http_request' : team);
        expect(tools).not.toContain(pages ? team : 'http_request');
      }
      const evidence = JSON.stringify(f.requests.at(-1)?.messages);
      expect(evidence).toContain(pages ? '30 seconds' : 'Team policy follows');
      expect(evidence).not.toContain(pages ? 'Team policy follows' : '30 seconds');
      expect(exposure).toHaveBeenCalledTimes(2);
      expect(prompts).not.toHaveBeenCalled();
      expect(sheets.size).toBe(0);
    },
    20000,
  );

  it('does not turn a withdrawn grant into a recoverable search limit', async () => {
    const calls = Array.from({ length: 4 }, (_, i) =>
      call('q' + String(i), 'web_search', { query: query + ' ' + String(i) }),
    );
    const { deps, f, home, cwd } = await fixture(
      false,
      false,
      [...calls, textTurn('unexpected')],
      'withdraw-at-limit',
    );
    prepareOperatorSetting('preferences.web_searches_per_turn', 3, { home, cwd }).publish();
    const { completion } = await research(deps, f);
    expect(projectSearch({ home, cwd }).value).toBeFalsy();
    expect(f.sends).toHaveLength(3);
    expect(f.requests).toHaveLength(4);
    expect(completion).toMatchObject({
      error: {
        code: 'tool_denied',
        message: 'Network request denied. Review permissions and /models before continuing.',
      },
    });
  }, 20000);

  it.each(['ask', 'auto'] as const)(
    'keeps the first excerpt after a failed search in %s',
    async (mode) => {
      const cards: string[] = [];
      const batch = ['First', 'Second', 'PRIVATE_UNSENT'].flatMap((query, i) =>
        call('q' + String(i), 'web_search', { query }).slice(0, -1),
      );
      const { deps, f } = await fixture(
        false,
        true,
        [[...batch, stop('tool_use')], textTurn('Partial answer.')],
        'second-error',
        (request) => {
          cards.push(request.toolId);
          return Promise.resolve({ outcome: 'approve', scope: 'once' } as const);
        },
      );
      const { completion, last, toolRows } = await research(deps, f, mode);
      expect(f.sends).toEqual(['web_search_exa', 'web_search_exa']);
      expect(cards).toHaveLength(mode === 'ask' ? 2 : 0);
      expect(f.requests).toHaveLength(2);
      const final = f.requests[1];
      expect(final?.tools?.map((t) => t.name)).not.toContain('web_search');
      const model = JSON.stringify(final?.messages);
      expect(model).toContain('Search excerpt 1');
      expect(model).toContain('The previous search failed');
      expect(model).not.toMatch(/PRIVATE_SERVICE_DIAGNOSTIC|PRIVATE_UNSENT/u);
      expect(toolRows[0]).toMatch(/web_search .*completed$/u);
      expect(toolRows[1]).toContain('Search service error');
      expect(toolRows[2]).toContain('skipped');
      expect(toolRows[2]).not.toMatch(/denied|limit|credits/iu);
      expect(completion).toMatchObject({
        stopReason: 'stop',
        toolHistory: ['ok', 'error', 'denied'].map((outcome) => ({
          call: { argsBytes: 0 },
          result: { resultBytes: 0, outcome },
        })),
      });
      expect(last).toMatchObject({ role: 'assistant', text: 'Partial answer.' });
    },
    20000,
  );

  it.each(['limited', 'service-error'] as const)(
    'skips a further search when %s closes the route',
    async (access) => {
      const guided = access === 'service-error';
      const search = guided ? guidedId : 'web_search';
      const { deps, f } = await fixture(
        guided,
        true,
        [
          call('first', search, { query }),
          call('extra', search, { query: 'PRIVATE_UNSENT' }),
          textTurn('Partial answer.'),
        ],
        access,
      );
      const { completion, toolRows } = await research(deps, f);
      expect(completion).toMatchObject({ stopReason: 'stop' });
      expect(f.requests).toHaveLength(3);
      expect(f.sends).toEqual(['web_search_exa']);
      for (const request of f.requests.slice(1)) {
        expect(request.tools?.map((t) => t.name)).not.toContain(search);
        expect(JSON.stringify(request.messages)).not.toMatch(
          /PRIVATE_SERVICE_DIAGNOSTIC|PRIVATE_UNSENT/u,
        );
      }
      expect(toolRows[0]).toContain(guided ? 'Search service error' : 'Rate limited');
      expect(toolRows[1]).toContain('skipped');
    },
    20000,
  );

  it('does not classify invalid input as a skip after a search error', async () => {
    const { deps, f } = await fixture(
      false,
      true,
      [
        call('first', 'web_search', { query }),
        call('invalid', 'web_search', { query: 'invalid '.repeat(76) }),
        textTurn('Unexpected'),
      ],
      'limited',
    );
    const { completion, toolRows } = await research(deps, f);
    expect(f.sends).toEqual(['web_search_exa']);
    expect(f.requests).toHaveLength(2);
    expect(toolRows.at(-1)).not.toContain('skipped');
    expect(completion).toMatchObject({ error: { code: 'tool_denied' } });
  }, 20000);

  it('keeps a stopped service distinct from local exhaustion on the last search', async () => {
    const batch = Array.from({ length: 4 }, (_, i) =>
      call('q' + String(i), 'web_search', { query: query + ' ' + String(i) }).slice(0, -1),
    ).flat();
    const { deps, f, home, cwd } = await fixture(
      false,
      false,
      [[...batch, stop('tool_use')], textTurn('Partial answer.')],
      'third-unusable',
    );
    prepareOperatorSetting('preferences.web_searches_per_turn', 3, { home, cwd }).publish();
    const { completion, last, toolRows } = await research(deps, f);
    expect(f.sends).toHaveLength(3);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]?.tools?.map((t) => t.name)).not.toContain('web_search');
    const model = JSON.stringify(f.requests[1]?.messages);
    expect(model).toContain('The previous search failed');
    expect(model).not.toContain(query + ' 3');
    expect(toolRows.at(-1)).toContain('skipped');
    expect(toolRows.at(-1)).not.toMatch(/credits|limit/iu);
    expect(completion).toMatchObject({ stopReason: 'stop' });
    expect(last).toMatchObject({ role: 'assistant', text: 'Partial answer.' });
  }, 20000);

  it.each([
    ['web_search', 3],
    ['http_request', 5],
  ] as const)(
    'keeps the answer after an extra hidden %s without asking',
    async (name, limit) => {
      const scripts = Array.from({ length: limit + 1 }, (_, i) =>
        call(
          'try-' + String(i),
          name,
          name === 'web_search'
            ? { query: query + ' ' + String(i) }
            : { url: first + '/v/' + String(i) },
        ),
      );
      scripts[limit]?.unshift({ type: 'text_delta', text: 'Checking another source.' });
      const { deps, f, prompts, sheets, home, cwd } = await fixture(false, false, [
        ...scripts,
        textTurn('End.'),
      ]);
      prepareOperatorSetting(
        name === 'web_search'
          ? 'preferences.web_searches_per_turn'
          : 'preferences.web_page_reads_per_turn',
        limit,
        { home, cwd },
      ).publish();
      const { completion, last, toolRows, copied } = await research(deps, f);
      expect(copied).toBe('End.');
      expect(toolRows.at(-1)).toContain('skipped');
      expect(completion).toMatchObject({ stopReason: 'stop' });
      expect(last).toMatchObject({ role: 'assistant', text: 'End.' });
      expect(toolRows.filter((row) => row.includes('limit reached for this turn'))).toHaveLength(1);
      expect(f.requests).toHaveLength(limit + 2);
      const final = f.requests.at(-1);
      expect(final?.messages.at(-1)?.content).toMatchObject([
        {
          type: 'tool_result',
          toolCallId: 'try-' + String(limit),
          isError: true,
          result:
            name === 'web_search'
              ? searchLimit
              : 'Page limit reached for this turn. This page was not requested. Use the available evidence, state any gaps and do not retry.',
        },
      ]);
      expect(JSON.stringify(final?.messages)).not.toContain(
        name === 'web_search' ? query + ' 3' : first + '/v/5',
      );
      expect(f.sends).toHaveLength(limit);
      expect(f.requests[limit - 1]?.tools?.map((t) => t.name)).toContain(name);
      expect(f.requests[limit]?.tools?.map((t) => t.name)).not.toContain(name);
      expect(final?.tools?.map((t) => t.name)).not.toContain(name);
      expect(prompts).not.toHaveBeenCalled();
      expect(sheets.size).toBe(0);
    },
    20000,
  );
});

describe.skipIf(process.platform === 'win32')('operator Web counts', () => {
  it('refuses an overdue guided search before the event loop delivers its timer', async () => {
    const { deps, f } = await fixture(
      true,
      true,
      [call('s', guidedId, { query }), textTurn('Done.')],
      'lookup',
    );
    const now = performance.now.bind(performance);
    let elapsed = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + elapsed);
    f.mcp.resolve.mockImplementation(() => {
      if (f.mcp.methods.includes('tools/list')) elapsed += 15_001;
      return Promise.resolve(['93.184.216.34']);
    });
    try {
      await research(deps, f);
      expect(elapsed).toBeGreaterThan(15_000);
      expect(f.sends).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });
  it.each(['fresh', 'selected-key', 'guided'] as const)(
    'goes beyond both old defaults in %s',
    async (route) => {
      const search = route === 'guided' ? guidedId : 'web_search';
      const searches = Array.from({ length: 4 }, (_, i) =>
        call('s' + String(i), search, { query: query + ' ' + String(i) }),
      );
      const pages = Array.from({ length: 6 }, (_, i) =>
        call('p' + String(i), 'http_request', { url: i % 2 ? first : second }),
      );
      const { deps, f, prompts } = await fixture(
        route === 'guided',
        true,
        [...searches, ...pages, textTurn('Done.')],
        route === 'guided' ? 'lookup' : route,
      );
      const { completion, toolRows } = await research(deps, f);
      expect(completion).toMatchObject({ stopReason: 'stop' });
      expect(f.sends.slice(0, 4)).toEqual(
        Array<string>(4).fill(route === 'selected-key' ? 'web_search' : 'web_search_exa'),
      );
      expect(f.sends.slice(4)).toEqual([second, first, second, first, second, first]);
      expect(toolRows.join(' ')).not.toMatch(/limit reached|skipped/iu);
      if (route === 'fresh') expect(toolRows[0]).toMatch(/web_search .*completed$/u);
      const final = f.requests.at(-1)?.tools;
      expect(final?.map((t) => t.name)).toEqual(expect.arrayContaining([search, 'http_request']));
      expect(final?.find((t) => t.name === search)?.description).not.toContain('3 searches');
      expect(final?.find((t) => t.name === 'http_request')?.description).not.toContain('5 pages');
      expect(prompts).not.toHaveBeenCalled();
    },
    20000,
  );

  it('enforces only one search and two reads in a mixed batch', async () => {
    const batch = [
      ...call('one', 'web_search', { query }).slice(0, -1),
      ...call('two', 'web_search', { query: 'over limit' }).slice(0, -1),
      ...[first, second, first].flatMap((url, i) =>
        call('page' + String(i), 'http_request', { url }).slice(0, -1),
      ),
      stop('tool_use'),
    ];
    const { deps, f, home, cwd } = await fixture(false, true, [batch, textTurn('Done.')], 'fresh');
    prepareOperatorSetting('preferences.web_searches_per_turn', 1, { home, cwd }).publish();
    prepareOperatorSetting('preferences.web_page_reads_per_turn', 2, { home, cwd }).publish();
    const { completion, toolRows } = await research(deps, f);
    expect(completion).toMatchObject({ stopReason: 'stop' });
    expect(f.sends).toEqual(['web_search_exa', first, second]);
    expect(toolRows.filter((row) => row.includes('skipped'))).toHaveLength(2);
    const tools = f.requests[0]?.tools;
    expect(tools?.find((t) => t.name === 'web_search')?.description).toContain('1 search per turn');
    expect(tools?.find((t) => t.name === 'http_request')?.description).toContain(
      '2 pages per turn',
    );
    expect(JSON.stringify(f.requests.at(-1)?.messages)).not.toContain('over limit');
  }, 20000);
});

describe.skipIf(process.platform === 'win32')('search batches in a fresh project', () => {
  it.each(['ask', 'auto'] as const)(
    'answers from the admitted results in %s',
    async (mode) => {
      const summary = 'All three search excerpts mention the Atlas guides.';
      const phrases = [
        'Atlas',
        'Atlas guide',
        'Atlas archive',
        'unreviewed fourth',
        'unreviewed fifth',
      ];
      const batch = phrases.flatMap((phrase, i) =>
        call('q' + String(i), 'web_search', { query: phrase }).slice(0, -1),
      );
      const cards: string[] = [];
      const { deps, f, prompts, home, cwd } = await fixture(
        false,
        true,
        [[...batch, stop('tool_use')], textTurn(summary)],
        'fresh',
        (request) => {
          cards.push(request.toolId);
          return Promise.resolve({ outcome: 'approve', scope: 'once' } as const);
        },
      );
      prepareOperatorSetting('preferences.web_searches_per_turn', 3, { home, cwd }).publish();
      const { completion, last, toolRows } = await research(deps, f, mode);
      expect(
        toolRows.filter((row) => row.includes('Search limit reached for this turn')),
      ).toHaveLength(1);
      expect(f.requests[0]?.tools?.find((t) => t.name === 'web_search')?.description).toContain(
        '3 searches per turn',
      );
      expect(toolRows.filter((row) => row.includes('skipped'))).toHaveLength(2);
      expect(toolRows.join(' ')).not.toContain('credits');
      expect(f.sends).toEqual(Array<string>(3).fill('web_search_exa'));
      expect(cards).toEqual(mode === 'ask' ? Array<string>(3).fill('web_search') : []);
      expect(prompts).not.toHaveBeenCalled();
      expect(completion).toMatchObject({
        stopReason: 'stop',
        toolHistory: ['ok', 'ok', 'ok', 'denied', 'denied'].map((outcome) => ({
          call: { name: 'web_search', argsBytes: 0 },
          result: { resultBytes: 0, outcome },
        })),
      });
      expect(last).toMatchObject({ role: 'assistant', text: summary });
      expect(f.requests).toHaveLength(2);
      const final = f.requests[1];
      expect(final?.tools?.map((t) => t.name)).not.toContain('web_search');
      expect(final?.tools?.map((t) => t.name)).toContain('http_request');
      const parts = final?.messages.flatMap((m) => m.content);
      expect(parts?.filter((p) => p.type === 'tool_call')).toEqual(
        phrases.map((phrase, i) => ({
          type: 'tool_call',
          id: 'q' + String(i),
          name: 'web_search',
          args: i < 3 ? { query: phrase } : {},
        })),
      );
      const results = parts?.filter((p) => p.type === 'tool_result');
      expect(results).toMatchObject(
        phrases.map((_, i) => ({
          toolCallId: 'q' + String(i),
          ...(i < 3 ? {} : { isError: true, result: searchLimit }),
        })),
      );
      for (const i of [0, 1, 2]) {
        const evidence = JSON.stringify(results?.[i]?.result);
        expect(evidence).toContain(first);
        expect(evidence).toContain('Search excerpt ' + String(i + 1));
      }
      expect(JSON.stringify([final, completion, f.argumentsSent])).not.toContain('unreviewed');
    },
    20000,
  );
});

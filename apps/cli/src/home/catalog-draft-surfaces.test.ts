import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { nodeEgressDeps } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { CATALOG_SNAPSHOT } from '@relavium/llm';
import { expect, it, vi } from 'vitest';

import { createAuthoringPort, runAuthoringFlow, type AuthoringPort } from '../authoring/flow.js';
import { chatCommand } from '../commands/chat.js';
import { globalConfigDir } from '../config/paths.js';
import { writeGlobalPreferences } from '../config/write.js';
import { createProviderResolver } from '../engine/providers.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { openSessionStore } from '../history/session-open.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import type { RootAppProps } from '../render/tui/home-app.js';
import {
  createNativePromptChannel,
  type NativePromptFlow,
  type NativePromptUi,
} from '../render/tui/native-prompt-channel.js';
import * as keychainPort from '../secrets/os-keychain.js';
import { captureIo } from '../test-support.js';
import { driveHome } from './drive-home.js';
import { changePortableProviderKey } from './portable-provider-key.js';

const model = 'deepseek-v4.1-flash';
const provider = 'evren';
const request = 'Create an agent to summarize supplied text.';
const projectRequest = 'Create a project workflow to summarize supplied text.';
const syntheticKey = 'synthetic-catalog-surface-fixture';
const candidate = `id: short-summary
provider: ${provider}
model: ${model}
system_prompt: Summarize the text supplied by the user.
tools: []
`;
const projectCandidate = `schema_version: '1.0'
workflow:
  id: short-summary
  agents:
    - id: summarizer
      provider: ${provider}
      model: ${model}
      system_prompt: Summarize the text supplied by the user.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: summarize, type: agent, agent_ref: summarizer }
    - { id: out, type: output }
  edges:
    - { from: start, to: summarize }
    - { from: summarize, to: out }
`;
const noKey = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};

const noSubscribe = () => () => undefined;
const jobControlLifecycle = {
  supported: false,
  onSuspend: noSubscribe,
  onContinue: noSubscribe,
  suspendSelf: () => undefined,
} as const;

function wireBody(content: string): AsyncIterable<Uint8Array> {
  const id = 'fixture-chat';
  const frames = [
    {
      id,
      model,
      choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }],
    },
    {
      id,
      model,
      choices: [],
      usage: {
        prompt_tokens: 112,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 32,
        total_tokens: 144,
      },
    },
  ];
  return Readable.from([
    Buffer.from(
      frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n',
    ),
  ]);
}

async function assertPrivateReview(
  port: AuthoringPort | undefined,
  prompt: NativePromptUi | undefined,
  open: () => Promise<void>,
): Promise<void> {
  if (port === undefined || prompt === undefined) throw new Error('Missing draft review ports.');
  const reviewing = open();
  try {
    await vi.waitFor(() => expect(prompt.getSnapshot().message).toContain('validated YAML'));
    const review = prompt.getSnapshot();
    const labels = review.options.map(({ label }) => label);
    expect(labels).toContain('Inspect YAML');
    expect(labels).toContain('Keep in memory and close');
    expect(labels).not.toContain('Keep privately');
    expect(labels).not.toContain('Keep a copy in library');
    expect(labels).not.toContain('Test reviewed agent on text');
    expect(labels).not.toContain('Save to project');
    expect(review.details.join(' ')).toContain('Text test and durable Keep are unavailable');
  } finally {
    port.flow.cancel();
    await reviewing;
  }
}

async function assertStaleProjectSave(
  source: AuthoringPort | undefined,
  disableProvider: () => void,
): Promise<void> {
  const draft = source?.current();
  if (source === undefined || draft === undefined) throw new Error('Missing project draft.');
  let now = 0;
  const channel = createNativePromptChannel({ now: () => now });
  channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
  const launch = vi.fn(() => Promise.resolve('Unexpected launch.'));
  const port = createAuthoringPort({ ...source.options, launch }, channel.flow);
  port.setCurrent(draft);
  const target = join(port.options.cwd, '.relavium', 'workflows', 'short-summary.relavium.yaml');
  const acknowledge = () => {
    now += 1_000;
    channel.ui.shown(channel.ui.getSnapshot());
    now += 1_500;
  };
  const reviewing = runAuthoringFlow(port, 'chat', true, 'resume');
  try {
    await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
    const snapshot = channel.ui.getSnapshot();
    const save = snapshot.options.findIndex(({ value }) => value === 'save');
    expect(save).toBeGreaterThan(snapshot.selected);
    for (let i = snapshot.selected; i < save; i += 1) {
      acknowledge();
      channel.ui.input('', { ...noKey, downArrow: true });
    }
    acknowledge();
    channel.ui.input('', { ...noKey, return: true });
    await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
    expect(channel.ui.getSnapshot().message).toContain('Save this exact reviewed YAML');
    expect(existsSync(target)).toBe(false);
    disableProvider();
    acknowledge();
    channel.ui.input('y', { ...noKey, ctrl: true });
    await vi.waitFor(() =>
      expect(channel.ui.getSnapshot().details.join(' ')).toContain('Enable this provider'),
    );
    expect(existsSync(target)).toBe(false);
    expect(port.current()).toBe(draft);
    expect(launch).not.toHaveBeenCalled();
  } finally {
    channel.flow.cancel();
    await reviewing;
    channel.ui.dispose();
  }
}

it.skipIf(process.platform === 'win32').each([
  { scenario: 'Home private draft', homeSurface: true, project: false },
  { scenario: 'standalone private draft', homeSurface: false, project: false },
  { scenario: 'standalone project save with a stale binding', homeSurface: false, project: true },
])('checks $scenario with the governed catalog route', async ({ homeSurface, project }) => {
  const description = project ? projectRequest : request;
  await preparePermissionState();
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-draft-surface-cwd-')));
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-draft-surface-home-')));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  const directory = globalConfigDir(home);
  const setup = openSessionStore(home);
  const keychain = new Map<string, string>();
  vi.spyOn(keychainPort, 'createOsKeychainStore').mockReturnValue({
    get: (account) => keychain.get(account) ?? null,
    set: (account, key) => void keychain.set(account, key),
    delete: (account) => keychain.delete(account),
  });
  // Replace the two native I/O functions only. The enrolled Keychain binding, route,
  // caller admission, pinned egress policy, scoped spend, and profiled SSE decoder are real.
  const resolveHost = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
  const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(() =>
    Promise.resolve({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      location: undefined,
      body: wireBody(project ? projectCandidate : candidate),
      dispose: () => undefined,
    }),
  );

  try {
    const definition = bundledProviderSetup(provider);
    if (definition === undefined) throw new Error('Missing bundled provider fixture.');
    const drafts = createProviderDraftStore(setup.db);
    const staged = drafts.stage(definition, { catalogManaged: true });
    if (staged.kind !== 'created') throw new Error('Expected a fresh provider definition.');
    const route = prepareProviderRouteReview(staged.draft.definition, 'default');
    if (route === undefined) throw new Error('Missing reviewed route fixture.');
    expect(
      await drafts.approveRoute({
        provider,
        route: 'default',
        routeKey: route.routeKey,
        definitionSha256: staged.draft.definitionSha256,
        draftRevision: staged.draft.revision,
        expectedApprovalRevision: null,
        authority: { kind: 'interactive', credentialSource: 'keychain' },
      }),
    ).toMatchObject({ kind: 'approved' });
    const signal = new AbortController().signal;
    const unexpected = () => Promise.reject(new Error('Unexpected provider setup prompt.'));
    const flow: NativePromptFlow = {
      begin: () => signal,
      end: () => Promise.resolve(),
      cancel: () => undefined,
      note: () => undefined,
      busy: () => undefined,
      confirm: unexpected,
      text: unexpected,
      pick: unexpected,
      select: unexpected,
      password: () => Promise.resolve(syntheticKey),
    };
    expect(
      await changePortableProviderKey(directory, provider, 'default', 'key', {
        flow,
        prompt: flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
      }),
    ).toEqual({ kind: 'saved', revision: 1 });
    const providers = createProviderResolver({}, undefined, {
      reviewedRoutes: { home, cwd },
    });
    const deployment = providers.inspectModelDeployment?.(provider, model);
    if (deployment === undefined) throw new Error('Expected a catalog-only model selection.');
    expect(Object.hasOwn(CATALOG_SNAPSHOT, model)).toBe(false);
    const configPath = join(cwd, 'operator.toml');
    writeGlobalPreferences(
      { defaultProvider: provider, defaultModel: model, defaultDeployment: deployment },
      home,
      configPath,
    );
    const { invocation } = invocationFixture();
    const common = {
      invocation,
      providers,
      io: { ...captureIo().io, stdinIsTty: true, stdoutIsTty: true },
      global: { cwd, configPath, json: false, color: false, verbosity: 'normal' as const },
      jobControlLifecycle,
      writeControl: () => undefined,
    };
    const assertPrepared = (draft: unknown, transcript: unknown) => {
      expect(draft).toMatchObject({
        kind: project ? 'workflow' : 'agent',
        slug: 'short-summary',
        generated: true,
        ...(project ? {} : { reviewOnly: true }),
        routes: [`${provider} / ${model}`],
        tools: [],
        catalogBindings: [{ deployment, accountListing: 'unchecked' }],
      });
      expect(JSON.stringify(transcript)).toContain(
        project ? 'Workflow draft ready' : 'Agent draft ready',
      );
      expect(JSON.stringify(transcript)).not.toContain('Summarize the text supplied by the user');
      expect(JSON.stringify(transcript)).not.toContain(syntheticKey);
    };
    const disableProvider = () => {
      const saved = drafts.inspect(provider, 'default');
      if (saved === undefined) throw new Error('Missing draft fixture.');
      expect(
        drafts.changeLifecycle(
          {
            provider,
            expectedVersion: saved.draft,
            expectedLifecycle: saved.lifecycle,
            state: 'disabled',
          },
          () => true,
        ),
      ).toMatchObject({ kind: 'saved' });
    };
    const assertRefusedAfterDisable = async (
      author: AuthoringPort | undefined,
      processLine: (text: string) => Promise<void>,
      transcript: () => unknown,
    ) => {
      const previous = author?.current();
      if (previous === undefined) throw new Error('Missing draft fixture.');
      resolveHost.mockImplementationOnce(() => {
        disableProvider();
        return Promise.resolve(['8.8.4.4']);
      });
      const replacement = `Replace draft: ${request}`;
      await processLine(replacement);
      expect(author?.current()).toBe(previous);
      expect(connect).toHaveBeenCalledOnce();
      // A subsequent request starts with a disabled connection. Its dedicated remedy
      // must come from catalog admission, before the Home's generic key notice.
      await processLine(replacement);
      expect(author?.current()).toBe(previous);
      expect(connect).toHaveBeenCalledOnce();
      const notices = JSON.stringify(transcript());
      expect(notices).toContain('Enable this provider');
      expect(notices).not.toContain('has no usable key');
    };

    if (homeSurface) {
      let props: RootAppProps | undefined;
      let exitRender = () => {};
      const exit = new Promise<void>((resolve) => {
        exitRender = resolve;
      });
      const running = driveHome({
        ...common,
        homeDir: home,
        firstRunSetup: 'off',
        pageSlide: false,
        subscribeResize: noSubscribe,
        subscribeSignals: noSubscribe,
        subscribeProcessExit: noSubscribe,
        getSize: () => ({ cols: 120, rows: 40 }),
        render: (state) => {
          props = state;
          state.nativePrompt?.bindVisibility(() => true);
          state.onRendererReady?.(async (publish) => {
            await publish?.();
          });
          return {
            unmount: exitRender,
            waitUntilExit: () => exit,
            waitUntilRenderFlush: () => Promise.resolve(),
          };
        },
      });
      try {
        await vi.waitFor(() => expect(props).toBeDefined());
        if (props === undefined) throw new Error('Expected the Home renderer.');
        const { controller } = props;
        for (const character of request) controller.handleKey(character, {});
        controller.handleKey('', { return: true });
        await vi.waitFor(() => {
          const snapshot = controller.getSnapshot();
          expect(snapshot.mode).toBe('chat');
          expect(snapshot.submitBusy).toBe(false);
          assertPrepared(
            snapshot.session?.reports?.author?.current(),
            snapshot.session?.store.getSnapshot().state.transcript,
          );
        });
        const session = controller.getSnapshot().session;
        if (session === undefined) throw new Error('Expected the started Home chat.');
        await assertPrivateReview(session.reports?.author, props.nativePrompt, () =>
          session.processLine('review draft', 'review draft'),
        );
        expect(setup.store.loadSessionCosts(session.sessionId)).toMatchObject([
          { model, callCount: 1, inputTokens: 112, outputTokens: 32 },
        ]);
        await assertRefusedAfterDisable(
          session.reports?.author,
          session.processLine,
          () => session.store.getSnapshot().state.transcript,
        );
      } finally {
        exitRender();
        await running;
      }
    } else {
      await chatCommand(
        { agent: undefined },
        {
          ...common,
          lifecycle: {
            onProcessExit: noSubscribe,
            onTerminationSignal: noSubscribe,
            onInterrupt: noSubscribe,
            setRawMode: () => undefined,
            exit: () => undefined,
          },
          drive: async (chat) => {
            chat.modePrompt?.ui.bindVisibility(() => true);
            chat.startSession();
            await chat.onActivated?.(() => !chat.shouldStop());
            await chat.processLine(description, description, { text: description });
            assertPrepared(
              chat.reports?.author?.current(),
              chat.store.getSnapshot().state.transcript,
            );
            expect(setup.store.loadSessionCosts(chat.handle.sessionId)).toMatchObject([
              { model, callCount: 1, inputTokens: 112, outputTokens: 32 },
            ]);
            if (project) {
              await assertStaleProjectSave(chat.reports?.author, disableProvider);
            } else {
              await assertPrivateReview(chat.reports?.author, chat.modePrompt?.ui, () =>
                chat.processLine('review draft', 'review draft'),
              );
              await assertRefusedAfterDisable(
                chat.reports?.author,
                chat.processLine,
                () => chat.store.getSnapshot().state.transcript,
              );
            }
            return { kind: 'exit' };
          },
        },
      );
    }
    expect(resolveHost.mock.calls).toEqual(
      Array.from({ length: project ? 1 : 2 }, () => [new URL(route.target).hostname]),
    );
    expect(connect).toHaveBeenCalledOnce();
    const hop = connect.mock.calls[0]?.[0];
    expect(hop).toMatchObject({
      method: 'POST',
      headers: { authorization: `Bearer ${syntheticKey}` },
    });
    expect(hop?.url).toBe(`${route.target}/chat/completions`);
    const body: unknown = JSON.parse(hop?.body ?? '');
    expect(body).toMatchObject({
      model,
      stream: true,
      messages: [{ role: 'system' }, { role: 'user' }],
    });
    expect(JSON.stringify(body)).toContain(description);
    expect(body).not.toHaveProperty('tools');
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    setup.close();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

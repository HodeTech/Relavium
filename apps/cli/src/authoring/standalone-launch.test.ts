import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, runMigrations } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Key } from 'ink';
import { captureIo, CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { createProviderResolver } from '../engine/providers.js';
import { createCliInvocation } from '../process/invocation.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { draftDestination, makeStarterDraft, saveDraft, type DraftHostOptions } from './draft.js';
import {
  launchStandaloneDraft,
  waitAndShowHostedResult,
  waitForLeg,
  workflowProgress,
} from './standalone-launch.js';
import type { RunHostSnapshot } from '../home/run-host.js';
import * as dbModule from '@relavium/db';
import { REPORT, REPORT_REQUEST, REPORT_WORKFLOW } from './report-fixture.test-support.js';
import type { LlmProvider } from '@relavium/llm';
import { createAuthoringPort, prepareForegroundDraft, runAuthoringFlow } from './flow.js';
import * as preflight from './preflight.js';
import { RunNotices } from '../home/run-notices.js';

const key: Key = {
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
describe('standalone authoring uses the normal run launch', () => {
  let root: string, cwd: string, home: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-standalone-author-'));
    cwd = join(root, 'project');
    home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it.each([
    { name: 'short output', input: 'hello' },
    { name: 'paged output', input: `hello ${'word '.repeat(150)}goodbye` },
  ])(
    'runs the reviewed no-provider starter only after independent launch confirmation ($name)',
    async ({ input }) => {
      const draft = makeStarterDraft({ cwd, home });
      const saved = await saveDraft(
        draft,
        draftDestination(draft, { cwd, home }),
        { cwd, home },
        new AbortController().signal,
      );
      const client = createClient(':memory:');
      runMigrations(client.db);
      let now = 0;
      const channel = createNativePromptChannel({ now: () => now });
      channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
      const shown = () => {
        now += 2000;
        channel.ui.shown(channel.ui.getSnapshot());
        now += 2000;
      };
      const { io } = captureIo();
      const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
      const cleanupUncertain = vi.fn();
      const notice = vi.fn();
      const notices = vi
        .spyOn(RunNotices.prototype, 'snapshot')
        .mockReturnValue(['A workflow advisory.']);
      const run = launchStandaloneDraft(saved, {
        invocation,
        db: client.db,
        io,
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
        home,
        providers: createProviderResolver({}),
        mcpSecretResolver: () => {
          throw new Error('not used');
        },
        flow: channel.flow,
        assertAdmitting: () => undefined,
        cleanupUncertain,
        notice,
      });
      try {
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('text'));
        shown();
        channel.ui.paste(input);
        channel.ui.input('', { ...key, return: true });
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
        expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 0 });
        shown();
        channel.ui.input('y', { ...key, ctrl: true });
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'), {
          timeout: 3000,
        });
        expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 1 });
        expect(channel.ui.getSnapshot().details.join('\n')).toContain('hello');
        expect(notice).not.toHaveBeenCalled();
        const shownDetails: string[] = [...channel.ui.getSnapshot().details];
        let pages = 0;
        while (channel.ui.getSnapshot().options.some((option) => option.label === 'Next page')) {
          const before = channel.ui.getSnapshot().message;
          shown();
          channel.ui.input('', { ...key, return: true });
          await vi.waitFor(() => {
            expect(channel.ui.getSnapshot().kind).toBe('select');
            expect(channel.ui.getSnapshot().message).not.toBe(before);
          });
          shownDetails.push(...channel.ui.getSnapshot().details);
          pages += 1;
          expect(pages).toBeLessThan(20);
        }
        if (input.length > 100) {
          expect(pages).toBeGreaterThan(0);
          expect(shownDetails.join('\n')).toContain('goodbye');
        }
        shown();
        channel.ui.input('', { ...key, return: true });
        await run;
        expect(cleanupUncertain).not.toHaveBeenCalled();
        expect(notice).toHaveBeenCalledExactlyOnceWith('A workflow advisory.');
      } finally {
        notices.mockRestore();
        channel.ui.dispose();
        client.sqlite.close();
      }
    },
  );
  it('runs a directly authored, independently reviewed and saved project workflow to its actual report', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const shown = () => {
      now += 2000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 2000;
    };
    const choose = async (label: string) => {
      await vi.waitFor(() => {
        expect(channel.ui.getSnapshot().kind).toBe('select');
        expect(
          channel.ui.getSnapshot().options.map((option) => option.label),
          `${channel.ui.getSnapshot().message} ${channel.ui.getSnapshot().details.join(' ')}`,
        ).toContain(label);
      });
      const snapshot = channel.ui.getSnapshot();
      const index = snapshot.options.findIndex((option) => option.label === label);
      for (let step = snapshot.selected; step < index; step++) {
        shown();
        channel.ui.input('', { ...key, downArrow: true });
      }
      for (let step = snapshot.selected; step > index; step--) {
        shown();
        channel.ui.input('', { ...key, upArrow: true });
      }
      shown();
      channel.ui.input('', { ...key, return: true });
    };
    const confirm = async () => {
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      shown();
      channel.ui.input('y', { ...key, ctrl: true });
    };
    const client = createClient(':memory:');
    runMigrations(client.db);
    const model = 'claude-sonnet-4-6';
    const facts = vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
      action({
        unwired: [],
        verifiedTextChatRoute: () => true,
        catalog: (candidate, provider) =>
          candidate === model && provider === 'anthropic' ? CHAT_TEXT_CAPABILITY_FLAGS : undefined,
      }),
    );
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockResolvedValue({
      kind: 'completed',
      stopReason: 'stop',
      text: REPORT_WORKFLOW,
      content: [],
      usage: { input: 1, output: 1 },
    });
    const streamObserved = vi.fn<(request: Parameters<LlmProvider['stream']>[0]) => void>();
    const provider: LlmProvider = {
      id: 'anthropic',
      supports: CHAT_TEXT_CAPABILITY_FLAGS,
      generate: () => Promise.reject(new Error('Unexpected nonstream request')),
      stream: async function* (request) {
        streamObserved(request);
        await Promise.resolve();
        const system = request.system ?? '';
        const text = system.includes('Amaç ve kullanıcı')
          ? 'Yeni filtre.'
          : system.includes('Belirsizlikleri bul')
            ? 'Ölçüm yapıldı mı?'
            : REPORT;
        yield { type: 'text_delta', text };
        yield {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
        };
      },
    };
    const { io } = captureIo();
    const notice = vi.fn();
    const launch = vi.fn<NonNullable<DraftHostOptions['launch']>>((saved) =>
      launchStandaloneDraft(saved, {
        invocation: createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() }),
        db: client.db,
        io,
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
        home,
        providers: {
          resolveProvider: (id) => (id === 'anthropic' ? provider : undefined),
          keyFor: () => 'offline-fixture-key',
        },
        mcpSecretResolver: () => {
          throw new Error('Unexpected MCP request');
        },
        flow: channel.flow,
        assertAdmitting: () => undefined,
        notice,
        cleanupUncertain: (cause) => {
          throw new Error('Unexpected incomplete cleanup', { cause });
        },
      }),
    );
    const port = createAuthoringPort(
      {
        cwd,
        home,
        generate,
        launch,
        route: () => ({ provider: 'anthropic', model }),
      },
      channel.flow,
    );
    const description = `Projeye bir workflow oluştur. ${REPORT_REQUEST}`;
    try {
      const prepared = await prepareForegroundDraft(
        port,
        { kind: 'workflow', description },
        new AbortController().signal,
      );
      expect(prepared.kind).toBe('prepared');
      expect(generate).toHaveBeenCalledOnce();
      expect(channel.ui.getSnapshot().kind).toBe('idle');
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      expect(launch).not.toHaveBeenCalled();
      expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 0 });
      expect(streamObserved).not.toHaveBeenCalled();
      const operation = runAuthoringFlow(port, 'chat', true, 'resume');
      await vi.waitFor(() => expect(channel.ui.getSnapshot().message).toContain('validated YAML'));
      if (!channel.ui.getSnapshot().options.some((option) => option.value === 'save')) {
        await choose('Review destination to save');
        await vi.waitFor(() =>
          expect(channel.ui.getSnapshot().message).toContain('Destination and models'),
        );
        while (channel.ui.getSnapshot().options.some((option) => option.value === 'next')) {
          const previous = channel.ui.getSnapshot().message;
          await choose('Next page');
          await vi.waitFor(() => expect(channel.ui.getSnapshot().message).not.toBe(previous));
        }
        await choose('Back to review');
      }
      await choose('Save to project');
      expect(generate).toHaveBeenCalledOnce();
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      expect(launch).not.toHaveBeenCalled();
      await confirm();
      await choose('Run workflow');
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('text'));
      shown();
      channel.ui.paste('Yeni filtre eklendi.');
      channel.ui.input('', { ...key, return: true });
      expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 0 });
      expect(streamObserved).not.toHaveBeenCalled();
      await confirm();
      await vi.waitFor(
        () => {
          expect(channel.ui.getSnapshot().kind).toBe('select');
          expect(channel.ui.getSnapshot().details.join('\n')).toContain('Değişiklik özeti');
        },
        { timeout: 5000 },
      );
      expect(streamObserved).toHaveBeenCalledTimes(3);
      for (const [request] of streamObserved.mock.calls) expect(request.tools ?? []).toEqual([]);
      expect(JSON.stringify(streamObserved.mock.calls.slice(0, 2))).toContain(
        'Yeni filtre eklendi.',
      );
      expect(JSON.stringify(streamObserved.mock.calls[2])).toContain('Yeni filtre.');
      expect(JSON.stringify(streamObserved.mock.calls[2])).toContain('Ölçüm yapıldı mı?');
      expect(client.sqlite.prepare('select count(*) as n from runs').get()).toEqual({ n: 1 });
      const pages: string[] = [];
      while (true) {
        const page = channel.ui.getSnapshot();
        pages.push(...page.details);
        if (!page.options.some((option) => option.value === 'next')) break;
        await choose('Next page');
        await vi.waitFor(() => expect(channel.ui.getSnapshot().message).not.toBe(page.message));
      }
      expect(pages.join('\n')).toContain('Açık noktalar');
      expect(pages.join('\n')).toContain('Doğrulama soruları');
      await choose('Close');
      expect(await operation).toMatchObject({
        kind: 'saved',
        draft: { slug: 'pr-aciklama-inceleme' },
      });
      expect(notice.mock.calls.flat().join('\n')).not.toContain('Değişiklik özeti');
    } finally {
      facts.mockRestore();
      channel.ui.dispose();
      client.sqlite.close();
    }
  });
});

it('requests cancellation immediately and releases the modal wait timer', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const snapshot = vi.fn(() => ({
      active: { leg: 'start' as const, runId: 'fixture-run', cancelling: false },
      launching: false,
      last: undefined,
    }));
    const waiting = waitForLeg({ snapshot, cancel }, controller.signal);
    controller.abort();
    await waiting;
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('settles a finished leg without cancellation or retaining a timer', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const snapshot = vi.fn(() => ({ active: undefined, launching: false, last: undefined }));
    await waitForLeg({ snapshot, cancel }, controller.signal);
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('settles an active leg on observation of its normal completion', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    let active = true;
    const snapshot = () => ({
      active: active
        ? { leg: 'start' as const, runId: 'fixture-run', cancelling: false }
        : undefined,
      launching: false,
      last: undefined,
    });
    const waiting = waitForLeg({ snapshot, cancel }, controller.signal);
    active = false;
    await vi.advanceTimersByTimeAsync(80);
    await waiting;
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('joins the observation failure without retaining its timer or listener', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const failure = new Error('fixture observation failure');
    await expect(
      waitForLeg(
        {
          snapshot: () => {
            throw failure;
          },
          cancel,
        },
        controller.signal,
      ),
    ).rejects.toBe(failure);
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('joins only the selected cancelled Home leg and never cancels its successor', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    let current = 'selected';
    const host = {
      snapshot: (): RunHostSnapshot => ({
        active: { runId: current, leg: 'start', cancelling: false },
        last: undefined,
        launching: false,
      }),
      cancel,
    };
    const pending = vi.fn();
    const waiting = waitForLeg(
      host,
      controller.signal,
      { runId: current, leg: 'start' },
      true,
    ).then(pending);
    controller.abort();
    expect(cancel).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(160);
    expect(pending).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    current = 'successor';
    await vi.advanceTimersByTimeAsync(80);
    await waiting;
    expect(pending).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('does not forward a stale cancellation after the shared Home changes active legs', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    let current = 'selected';
    const host = {
      snapshot: (): RunHostSnapshot => ({
        active: { runId: current, leg: 'start', cancelling: false },
        last: undefined,
        launching: false,
      }),
      cancel,
    };
    const waiting = waitForLeg(host, controller.signal, { runId: current, leg: 'start' }, true);
    current = 'successor';
    controller.abort();
    expect(await waiting).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('does not read a stale result identity while another Home leg is active', async () => {
  const client = createClient(':memory:');
  const reader = vi.spyOn(dbModule, 'createRunHistoryReader');
  const channel = createNativePromptChannel();
  const cancel = vi.fn();
  const active = { runId: 'different', leg: 'start' as const, cancelling: false };
  const last: RunHostSnapshot['last'] = {
    runId: 'selected',
    leg: 'start',
    terminal: {
      disposition: 'completed',
      headline: 'Completed.',
      safety: undefined,
      remedy: undefined,
    },
    handedOff: false,
    retirement: 'retired',
    fault: undefined,
  };
  let snapshot: RunHostSnapshot = { active: undefined, launching: true, last };
  const host = { snapshot: () => snapshot, cancel, notices: new RunNotices() };
  try {
    expect(
      await waitAndShowHostedResult(host, 'selected', client.db, channel.flow, true),
    ).toContain('no longer available');
    snapshot = { active, launching: false, last };
    expect(
      await waitAndShowHostedResult(host, 'selected', client.db, channel.flow, true),
    ).toContain('no longer available');
    expect(reader).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  } finally {
    reader.mockRestore();
    channel.ui.dispose();
    client.sqlite.close();
  }
});

it('reports the current parallel node attempts rather than counting failed retries twice', () => {
  expect(
    workflowProgress([
      { nodeId: 'summary', attemptNumber: 1, status: 'failed' },
      { nodeId: 'summary', attemptNumber: 2, status: 'running' },
      { nodeId: 'input', attemptNumber: 1, status: 'completed' },
      { nodeId: 'questions', attemptNumber: 1, status: 'running' },
    ]),
  ).toEqual({ headline: 'Workflow · 1 done · 2 active', note: 'Active: summary, questions' });
});

it('publishes progress only while the selected leg remains active', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const progress = vi.fn();
    const cancel = vi.fn();
    let runId = 'selected';
    const host = {
      snapshot: (): RunHostSnapshot => ({
        active: { runId, leg: 'start', cancelling: false },
        launching: false,
        last: undefined,
      }),
      cancel,
    };
    const waiting = waitForLeg(host, controller.signal, { runId, leg: 'start' }, true, progress);
    expect(progress).toHaveBeenCalledOnce();
    runId = 'successor';
    await vi.advanceTimersByTimeAsync(80);
    expect(await waiting).toBe(false);
    expect(progress).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('closing a read-only activity view does not stop its workflow', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const cancel = vi.fn();
    const snapshot = () => ({
      active: { leg: 'start' as const, runId: 'fixture-run', cancelling: false },
      launching: false,
      last: undefined,
    });
    const waiting = waitForLeg(
      { snapshot, cancel },
      controller.signal,
      { runId: 'fixture-run', leg: 'start' },
      false,
      undefined,
      false,
    );
    controller.abort();
    expect(await waiting).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

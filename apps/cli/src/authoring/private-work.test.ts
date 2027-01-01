import * as config from '../config/load.js';
import { captureIo } from '../test-support.js';
import { gateCommand } from '../commands/gate.js';
import { reviewPrivateClosure } from '../run-core/private-close.js';
import { scriptedProvider } from '../chat/test-support.js';
import { createPrivateRunCustody } from '@relavium/db';
import { RunHost, type HostedLaunch, type HostedLegEnd } from '../home/run-host.js';
import { reportRig, settleWork } from '../popups/report.test-support.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { requiredPrivateBudget } from '../run-core/private-resume.js';
import { privateDelivery, privateOutcome, PrivateExitReport } from './private-delivery.js';
import { createFileTerminalOutbox } from '../engine/terminal-outbox.js';
import { terminalOutboxPath } from '../history/open.js';
import type { Key } from 'ink';
import { nativePopupGeometry, nativePopupFrameLines } from '../popups/popup-slot.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { displayWidth } from '../render/tui/viewport.js';
import { createAuthoringPort, runAuthoringFlow } from './flow.js';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AUTHORING_EXAMPLE } from '@relavium/core';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  createRunHistoryReader,
  createRunHistoryStore,
  runMigrations,
  loadRunSnapshot,
} from '@relavium/db';
import type { LlmRequest } from '@relavium/llm';
import { expect, it, afterEach, vi } from 'vitest';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { createProviderResolver, KNOWN_PROVIDERS } from '../engine/providers.js';
import { buildChatSession } from '../chat/session-host.js';
import { offlineResolution, scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { approvalDecision } from '../gate/decision.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { PrivateDraftStore } from './private-drafts-store.js';
import { preparePrivateDraft } from './private-drafts.js';
import { PrivateWork } from './private-work.js';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanups.splice(0).reverse()) await dispose();
});

const GATED = AUTHORING_EXAMPLE.replace(
  '    - { id: summarize,',
  '    - { id: review, type: human_gate, gate_type: approval }\n    - { id: summarize,',
).replace(
  'from: start, to: summarize',
  'from: start, to: review }\n    - { from: review, to: summarize',
);

function fixture(
  content = GATED,
  scripts: Parameters<typeof scriptedResolver>[0] = [textTurn('Private response.')],
) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'private-work-')));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, 'workspace');
  mkdirSync(cwd);
  mkdirSync(join(home, '.relavium'), { mode: 0o700 });
  const dbPath = join(home, '.relavium', 'history.db');
  const init = createClient(dbPath);
  try {
    runMigrations(init.db);
    init.sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, agent_slug, working_dir, created_at, updated_at) VALUES (?, 'default', ?, 1, 1)",
      )
      .run('owner', cwd);
    const deps = { uuid: randomUUID, now: Date.now };
    const { id } = createProviderStore(init.db, deps).upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
    });
    if (content.includes('fallback_chain') || content.includes('gpt-4.1')) {
      const second = createProviderStore(init.db, deps).upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: KNOWN_PROVIDERS.openai.baseUrl,
      });
      createModelCatalogStore(init.db, deps).upsert({
        providerId: second.id,
        modelId: 'gpt-4.1',
        displayName: 'GPT 4.1',
        capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
        mediaSurface: 'chat',
      });
    }
    createModelCatalogStore(init.db, deps).upsert({
      providerId: id,
      modelId: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
      mediaSurface: 'chat',
    });
  } finally {
    init.sqlite.close();
  }
  const requests: LlmRequest[] = [];
  const scripted = scriptedResolver(scripts, 'anthropic', (req) => requests.push(req));
  const backup = scriptedProvider([textTurn('Backup response.')], 'openai', (req) =>
    requests.push(req),
  );
  const live = createProviderResolver({
    RELAVIUM_ANTHROPIC_API_KEY: 'test-key',
    RELAVIUM_OPENAI_API_KEY: 'test-backup',
  });
  const availability = { allow: true };
  const providers = {
    ...live,
    ...scripted,
    ...offlineResolution((id, model, selected) =>
      id === 'openai' ? backup : scripted.resolveProvider(id, model, selected),
    ),
    endpointKind: (provider: string) =>
      provider === 'openai' && !availability.allow
        ? ('custom' as const)
        : (live.endpointKind?.(provider) ?? ('custom' as const)),
    keyFor: () => 'test-key',
  };
  const policy = { enabled: true, dispatch: true, busy: false, maximum: Number.MAX_SAFE_INTEGER };
  const canRun = () => policy.enabled;
  const assertAdmitting = () => undefined;
  const draft = {
    id: randomUUID(),
    ...preparePrivateDraft(content.startsWith('id:') ? 'agent' : 'workflow', content, {
      privateOrigin: 'pasted',
      home,
      providers,
      assertAdmitting,
      parentGrants: () => new Set(),
    }),
  };
  const notices: string[] = [];
  function open(sessionId = 'owner') {
    const client = createClient(dbPath);
    runMigrations(client.db);
    cleanups.push(() => {
      client.sqlite.close();
    });
    const work = new PrivateWork({
      host: {
        providers,
        buildSession: buildChatSession,
        cwd,
        homeDir: home,
        projectConfigDir: undefined,
        now: Date.now,
        uuid: randomUUID,
        chat: resolveConfig({}).chat,
        parentUsage: {
          sessionId,
          get usdMaximum() {
            return policy.maximum;
          },
          bindChild: () => {
            throw new Error('No child spend in review');
          },
          begin: () => {
            throw new Error('unexpected chat spend');
          },
          record: () => undefined,
          disposition: () => undefined,
          persistCommitment: () => Promise.resolve(),
        },
      },
      kept: new PrivateDraftStore({
        home,
        ownerSessionId: sessionId,
        canKeep: canRun,
        assertAdmitting,
      }),
      run: {
        io: { env: {} },
        global: { cwd, configPath: undefined, verbosity: 'normal', json: false, color: false },
        db: client.db,
        invocation: invocationFixture().invocation,
      },
      currentDraft: () => draft,
      route: () => ({ model: 'claude-sonnet-4-6', provider: 'anthropic' }),
      canRun,
      canDispatch: () => policy.dispatch,
      hostedBusy: () => policy.busy,
      assertAdmitting,
      announce: (m) => notices.push(m),
    });
    cleanups.push(() => work.close());
    return work;
  }
  return { open, cwd, requests, policy, notices, home, draft, availability };
}

const settled = async (work: PrivateWork) =>
  vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
it('starts once under the originating chat, restores an exact gate and retires after delivery', async () => {
  const { open, cwd, requests, notices, policy } = fixture();
  const first = open();
  const review = first.reviewWorkflow([['text', 'Başlık\nİkinci satır']], 50000000);
  first.launch(review);
  expect(first.active?.kind).toBe('workflow');
  expect(() => first.launch(review)).toThrow();
  expect(() => first.reviewWorkflow([['text', 'other']], 50000000)).toThrow();
  await settled(first);
  expect(requests).toHaveLength(0);
  const [row] = first.pending();
  if (!row) throw new Error('missing receipt');
  expect(row.state).toBe('entered');
  expect(first.inspect(row).detail?.status).toBe('paused');
  await expect(first.finish(row, 'discard-result')).rejects.toThrow();
  await first.close();
  const other = open('other');
  expect(other.pending()).toHaveLength(0);
  expect(() => other.inspect(row)).toThrow();
  const next = open();
  const { parked, lastSequenceNumber } = next.inspect(row);
  const gate = parked?.gates[0];
  if (!gate || !lastSequenceNumber) throw new Error('missing gate');
  const answer = {
    kind: 'human' as const,
    reviewedGate: gate,
    gate: gate.gateId,
    decision: approvalDecision(),
  };
  next.resume(row, lastSequenceNumber - 1, answer);
  await settled(next);
  expect(requests).toHaveLength(0);
  expect(next.inspect(row).detail?.status).toBe('paused');
  policy.maximum = 49_999_999;
  next.resume(row, lastSequenceNumber, answer);
  await settled(next);
  expect(next.inspect(row).lastSequenceNumber).toBe(lastSequenceNumber);
  expect(requests).toHaveLength(0);
  policy.maximum = 50_000_000;
  policy.dispatch = false;
  next.resume(row, lastSequenceNumber, answer);
  await settled(next);
  expect(next.inspect(row).lastSequenceNumber).toBe(lastSequenceNumber);
  expect(next.inspect(row).parked?.gates[0]?.gateId).toBe(gate.gateId);
  expect(requests).toHaveLength(0);
  policy.dispatch = true;
  next.resume(row, lastSequenceNumber, answer);
  await settled(next);
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests[0]?.messages)).toContain('İkinci satır');
  expect(requests[0]?.tools ?? []).toHaveLength(0);
  const { detail } = next.inspect(row);
  expect(detail?.status).toBe('completed');
  expect(detail?.totalCostMicrocents).toBeGreaterThan(0);
  expect(detail?.outputJson).toContain('Private response.');
  expect(notices.join(' ')).not.toMatch(/Private response|Başlık/);
  await next.finish(row, 'delivered');
  expect(next.pending()).toHaveLength(0);
  expect(next.unlaunched().items).toHaveLength(0);
  expect(existsSync(join(cwd, '.relavium'))).toBe(false);
});

it('revalidates inputs and policy before provisioning anything', () => {
  const { open, policy, requests } = fixture();
  const work = open();
  expect(() => work.reviewWorkflow([], 50000000)).toThrow();
  expect(() =>
    work.reviewWorkflow(
      [
        ['text', 'a'],
        ['text', 'b'],
      ],
      50000000,
    ),
  ).toThrow();
  expect(() =>
    work.reviewWorkflow(
      [
        ['text', 'a'],
        ['token', 'not allowed'],
      ],
      50000000,
    ),
  ).toThrow();
  const choice = work.reviewWorkflow([['text', 'Hello']], 50000000);
  policy.enabled = false;
  expect(() => work.launch(choice)).toThrow();
  policy.enabled = true;
  expect(() => work.launch(choice)).toThrow();
  expect(work.pending()).toEqual([]);
  expect(work.unlaunched()).toEqual({ items: [], incomplete: false });
  expect(requests).toHaveLength(0);
});
const none: Key = {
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
const enter = { ...none, return: true };
const down = { ...none, downArrow: true };
const ctrl = { ...none, ctrl: true };

function popup(origin: 'chat' | 'home') {
  let now = 0;
  const channel = createNativePromptChannel({ now: () => now });
  const { ui } = channel;
  const frames: string[] = [];
  ui.bindVisibility((snapshot) => snapshot === ui.getSnapshot());
  cleanups.push(() => ui.dispose());
  const show = () => {
    const snapshot = ui.getSnapshot();
    const { geometry, layout } = nativePopupGeometry(
      snapshot,
      origin === 'chat' ? 'replace' : 'overlay',
      { cols: 80, rows: 24 },
      false,
    );
    if (!geometry.fits || !layout?.fits) throw new Error('Frame overflow ' + snapshot.message);
    const rows = nativePopupFrameLines(snapshot, geometry, layout, false);
    expect(rows.length).toBeLessThanOrEqual(24);
    for (const line of rows) expect(displayWidth(line.text)).toBeLessThanOrEqual(80);
    frames.push(rows.map((r) => r.text).join('\n'));
    now += 1000;
    ui.shown(snapshot);
    now += 3500;
    return snapshot;
  };
  const wait = async (kind: string) => {
    await vi.waitFor(() => expect(ui.getSnapshot().kind, ui.getSnapshot().message).toBe(kind), {
      interval: 5,
    });
    return show();
  };
  const select = async (value: string) => {
    const snapshot = await wait('select');
    const target = snapshot.options.findIndex((o) => o.value === value);
    expect(
      target,
      snapshot.message + ' ' + snapshot.options.map((o) => o.value).join(' '),
    ).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < Math.abs(target - snapshot.selected); i++) {
      ui.input('', target > snapshot.selected ? down : { ...none, upArrow: true });
      show();
    }
    expect(ui.getSnapshot().options[ui.getSnapshot().selected]?.value).toBe(value);
    ui.input('', enter);
    await Promise.resolve();
  };
  const text = async (value: string) => {
    await wait('text');
    ui.paste(value);
    show();
    ui.input('', enter);
    await Promise.resolve();
  };
  const yes = async () => {
    await wait('chord');
    ui.input('y', ctrl);
    await Promise.resolve();
  };
  const done = async () => {
    await wait('select');
    ui.input('', enter);
  };
  return { select, text, yes, wait, done, frames, channel };
}

it.each(['chat', 'home'] as const)(
  'keeps the complete %s private launch, decision and delivery reachable at 80 by 24 without color',
  async (origin) => {
    const { open, cwd, home, draft, requests, policy } = fixture();
    const work = open();
    const { select, text, yes, wait, done, channel, frames } = popup(origin);
    const port = {
      ...createAuthoringPort({ cwd, home, ownerSessionId: 'owner' }, channel.flow),
      work,
    };
    port.setCurrent(draft.draft);
    const launch = runAuthoringFlow(port, origin, true, 'resume');
    await select('temporary');
    await text('Başlık\nİkinci satır');
    await text('0.5');
    const read = async (section: string) => {
      await select(section);
      while ((await wait('select')).options.some((o) => o.value === 'next')) await select('next');
      await select('finish');
    };
    await read('scope');
    expect(frames.join(' ')).toContain('claude-sonnet-4-6');
    expect(frames.join(' ')).toContain('effort');
    expect(frames.join(' ')).toContain('Private text v2');
    expect(frames.join(' ')).toContain('Legacy runs unchanged');
    expect(frames.join(' ')).toContain('Or abandon');
    await read('inputs');
    expect((await wait('select')).options.some((o) => o.value === 'confirm')).toBe(false);
    await read('yaml');
    await select('confirm');
    await wait('chord');
    channel.ui.input('', enter);
    expect(work.pending()).toEqual([]);
    await yes();
    await done();
    await launch;
    await settled(work);
    expect(requests).toHaveLength(0);
    const [row] = work.pending();
    if (!row) throw new Error('No private receipt');
    policy.enabled = false;
    const inspect = runAuthoringFlow(port, origin, true, 'private-work');
    expect((await wait('select')).options.some((o) => o.value === 'loose')).toBe(false);
    await select('workflows');
    await select(row.runId);
    expect((await wait('select')).options.some((o) => o.value === 'abandon')).toBe(false);
    await select('gate-0');
    expect((await wait('select')).options.map((o) => o.value)).toEqual(['inspect', 'back']);
    await select('back');
    await inspect;
    policy.enabled = true;
    const gate = runAuthoringFlow(port, origin, true, 'private-work');
    await select('workflows');
    await select(row.runId);
    await select('gate-0');
    await select('inspect');
    await select('back');
    await select('approve');
    await select('back');
    expect(requests).toHaveLength(0);
    await select('inspect');
    while ((await wait('select')).options.some((o) => o.value === 'next')) await select('next');
    await select('finish');
    await select('approve');
    await yes();
    await done();
    await gate;
    await settled(work);
    expect(requests).toHaveLength(1);
    const delivery = runAuthoringFlow(port, origin, true, 'private-work');
    await select('workflows');
    await select(row.runId);
    await select('output');
    await select('back');
    expect(frames.join(' ')).toContain('Private response.');
    await select('release');
    await yes();
    await done();
    await delivery;
    expect(work.pending()).toEqual([]);
    expect(port.current()).toEqual(draft.draft);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  },
  20000,
);

it.each(['truncated', 'unconfirmed', 'visible'] as const)(
  'keeps %s delivery distinct on reopen with actual accounting',
  async (mode) => {
    const { open } = fixture(AUTHORING_EXAMPLE, [
      [
        { type: 'text_delta', text: 'Short.' },
        {
          type: 'stop',
          stopReason: mode === 'truncated' ? 'length' : 'stop',
          ...(mode === 'unconfirmed' ? { unconfirmedStop: true as const } : {}),
          usage: { kind: 'complete', usage: { inputTokens: 5, outputTokens: 2 } },
        },
      ],
    ]);
    const first = open();
    first.launch(first.reviewWorkflow([['text', 'Title']], 50000000));
    await settled(first);
    const [row] = first.pending();
    if (!row) throw new Error('missing receipt');
    await first.close();
    const next = open();
    expect(next.inspect(row).detail?.status).toBe('completed');
    const summary = privateDelivery(createRunHistoryReader(next.db), row.runId);
    if (mode === 'visible') expect(summary.warning).toBeUndefined();
    else expect(summary.warning).toContain(mode);
    expect(summary.lines.join(' ')).toContain('claude-sonnet-4-6');
    if (mode === 'truncated') expect(summary.lines.join(' ')).toContain('length');
  },
);

it('does not allocate or launch when another reviewed workflow has acquired the slot', () => {
  const { open, policy } = fixture();
  const work = open();
  const review = work.reviewWorkflow([['text', 'First']], 50000000);
  policy.busy = true;
  expect(work.canStart).toBe(false);
  expect(work.canResume).toBe(false);
  expect(() => work.launch(review)).toThrow(/active workflow/u);
  expect(work.pending()).toEqual([]);
  policy.busy = false;
  policy.dispatch = false;
  expect(work.canResume).toBe(true);
  expect(work.canStart).toBe(false);
  policy.dispatch = true;
  expect(() => work.launch(review)).toThrow(/exact invocation/u);
});

it('stops the exact private operation through Activity while the parent is busy', async () => {
  const { open, cwd, home } = fixture();
  const work = open();
  const start = vi
    .spyOn(RunHost.prototype, 'startPrivate')
    .mockImplementation(() => new Promise<HostedLaunch>(() => undefined));
  try {
    work.launch(work.reviewWorkflow([['text', 'Title']], 50000000));
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    const rig = reportRig({ turn: true });
    const author = {
      ...createAuthoringPort({ cwd, home, ownerSessionId: 'owner' }, popup('chat').channel.flow),
      work,
    };
    const paint = async () => {
      rig.show();
      await settleWork();
      rig.clock.advance(600);
    };
    rig.open({ activity: createDelegationsActivityPort(undefined), author }, { kind: 'activity' });
    await paint();
    expect(rig.words()).toContain('Private workflow');
    rig.press('', { return: true });
    await paint();
    expect(rig.words()).toContain('Stop this private workflow');
    rig.press('', { return: true });
    await paint();
    expect(work.active?.stopping).toBe(false);
    rig.press('s');
    await paint();
    rig.press('', { downArrow: true });
    await paint();
    rig.press('', { return: true });
    await paint();
    await settled(work);
    expect(rig.words()).not.toContain('Private workflow');
    rig.press('', { escape: true });
  } finally {
    start.mockRestore();
  }
});

it.each(['acquiring', 'executing'])(
  'initiates bounded shutdown while %s is waiting on a leg',
  async (phase) => {
    const { open } = fixture();
    const work = open();
    const start = vi.spyOn(RunHost.prototype, 'startPrivate').mockImplementation(({ runId }) =>
      phase === 'acquiring'
        ? new Promise<HostedLaunch>(() => undefined)
        : Promise.resolve({
            kind: 'started',
            runId,
            leg: 'start',
            ended: new Promise<HostedLegEnd>(() => undefined),
          }),
    );
    const close = vi.spyOn(RunHost.prototype, 'close');
    try {
      work.launch(work.reviewWorkflow([['text', 'Title']], 50000000));
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      await work.close();
      expect(close).toHaveBeenCalled();
      expect(work.active).toBeUndefined();
    } finally {
      start.mockRestore();
      close.mockRestore();
    }
  },
);

it('does not let an expired rejection authorize a temporary launch', () => {
  const { open } = fixture(
    GATED.replace(
      'gate_type: approval',
      'gate_type: approval, timeout_ms: 500, timeout_action: approve',
    ),
  );
  const work = open();
  expect(() => work.reviewWorkflow([['text', 'Example']], 50000000)).toThrow(/timeout/);
  expect(work.pending()).toEqual([]);
});

it('preserves a terminal in the real outbox and checks read failures under the cancellation lease', async () => {
  const { open, home, requests } = fixture();
  const work = open();
  work.launch(work.reviewWorkflow([['text', 'Title']], 50000000));
  await settled(work);
  const [row] = work.pending();
  if (!row) throw new Error('missing fixture');
  const { lastSequenceNumber, cancellable } = work.inspect(row);
  if (!lastSequenceNumber) throw new Error('missing gate');
  expect(cancellable).toBe(true);
  const cancel = () => work.abandon(row, lastSequenceNumber, new AbortController().signal, true);
  const path = terminalOutboxPath(home);
  mkdirSync(path);
  await expect(cancel()).rejects.toThrow(/could not be read/);
  rmSync(path, { recursive: true });
  const outbox = createFileTerminalOutbox(path);
  await outbox.put({
    runId: row.runId,
    timestamp: new Date().toISOString(),
    sequenceNumber: lastSequenceNumber + 1,
    type: 'run:failed',
    error: { code: 'internal', message: 'fixture', retryable: false },
    partialOutputs: {},
  });
  await expect(cancel()).rejects.toThrow(/waiting for recovery/);
  expect(work.inspect(row).lastSequenceNumber).toBe(lastSequenceNumber);
  expect(await outbox.list()).toHaveLength(1);
  await outbox.remove(row.runId);
  await cancel();
  expect(work.inspect(row).detail?.status).toBe('cancelled');
  expect(requests).toHaveLength(0);
});

it('preserves the strongest exit fact and surfaces retained cleanup without raw fault text', () => {
  const report = new PrivateExitReport();
  const strong = { kind: 'safety', runId: 'run', line: 'Verify billing.' } as const;
  report.observe([strong], 8);
  report.observe([{ kind: 'safety', runId: 'next', line: 'Check status.' }], 5);
  expect(report.facts()).toEqual([strong]);
  report.observe([{ kind: 'abandoned', runId: 'second', line: 'Check status.' }], undefined);
  expect(report.abandoned).toBe(true);
  const message = privateOutcome({
    runId: 'run',
    leg: 'start',
    handedOff: false,
    retirement: 'retained',
    fault: 'sensitive details',
    terminal: {
      disposition: 'uncertain',
      safety: 8,
      headline: 'Check billing.',
      remedy: 'Open /workflows.',
    },
  });
  expect(message).toContain('Check billing.');
  expect(message).toContain('/author');
  expect(message).toContain('Cleanup is unconfirmed');
  expect(message).not.toContain('sensitive details');
});

it.each(['question', 'released', 'started', 'refused', 'missing-workspace'] as const)(
  'recovers the exact SQLite prefix after an interrupted %s',
  async (cut) => {
    const gated = GATED.replace(
      '    - { id: review,',
      '    - { id: other, type: human_gate, gate_type: approval }\n    - { id: review,',
    ).replace(
      '  edges:',
      '  edges:\n    - { from: start, to: other }\n    - { from: other, to: result }',
    );
    const { open, requests, cwd, home } = fixture(gated);
    const producer = open();
    producer.launch(producer.reviewWorkflow([['text', 'Title']], 50000000));
    await settled(producer);
    const [receipt] = producer.pending();
    if (!receipt) throw new Error('Missing receipt');
    const { runId } = receipt;
    const { lastSequenceNumber, parked } = producer.inspect(receipt);
    const selected = parked?.gates.find((g) => g.nodeId === 'review');
    const other = parked?.gates.find((g) => g.nodeId === 'other');
    const snapshot = loadRunSnapshot(producer.db, runId);
    if (!selected || !other || !lastSequenceNumber || !snapshot) throw new Error('Missing gates');
    const store = createRunHistoryStore(producer.db, {
      uuid: randomUUID,
      now: Date.now,
      projectRoot: cwd,
      workflow: {
        slug: 'short-summary',
        name: 'short-summary',
        definitionJson: snapshot.workflowDefinitionSnapshot,
      },
    });
    const lease = store.leases.acquire(runId, 'interrupted', 30000);
    if (!lease) throw new Error('Missing lease');
    const fence = { ownerId: lease.ownerId, generation: lease.generation };
    const stamp = () => ({ runId, timestamp: new Date().toISOString(), sequenceNumber: ++seq });
    let seq = lastSequenceNumber;
    const guard = () => ({ fence, expectedLastSequenceNumber: seq - 1 });
    await store.persistEvent(
      {
        ...stamp(),
        type: 'human_gate:resumed',
        nodeId: selected.nodeId,
        gateId: selected.gateId,
        decision: 'approved',
        decidedBy: 'cli',
      },
      guard(),
    );
    const nodeId = 'summarize';
    if (cut !== 'question') {
      await store.persistEvent(
        {
          ...stamp(),
          type: 'run:dispatch_blocked',
          reason: 'authority_changed',
          nodes: [{ nodeId, nextAttemptNumber: 1 }],
        },
        guard(),
      );
      await store.persistEvent(
        {
          ...stamp(),
          type: 'run:dispatch_released',
          disposition: 'continue',
          blockedSequenceNumber: seq - 1,
        },
        guard(),
      );
      if (cut === 'released')
        await store.persistEvent(
          {
            ...stamp(),
            type: 'human_gate:resumed',
            nodeId: other.nodeId,
            gateId: other.gateId,
            decision: 'approved',
            decidedBy: 'cli',
          },
          guard(),
        );
      else {
        await store.persistEvent(
          { ...stamp(), type: 'node:started', nodeId, nodeType: 'agent' },
          guard(),
        );
        if (cut === 'refused') {
          const fields = {
            nodeId,
            model: 'claude-sonnet-4-6',
            invocation: {
              producerId: 'first',
              ordinal: 1,
              dispatchId: 'step',
              round: 0,
              chainAttempt: 1,
            },
          };
          await store.persistEvent({ ...stamp(), ...fields, type: 'cost:usage_pending' }, guard());
          await store.persistEvent(
            {
              ...stamp(),
              ...fields,
              type: 'cost:usage_disposition',
              disposition: { kind: 'official_refusal', reason: 'pre_content_refusal' },
            },
            guard(),
          );
        }
      }
    }
    expect(producer.inspect(receipt).parked).toBeUndefined();
    store.leases.release(runId, fence.ownerId, fence.generation);
    await producer.close();
    const restored = open();
    const state = restored.inspect(receipt);
    const answer = {
      kind: 'human' as const,
      gate: other.gateId,
      reviewedGate: other,
      decision: approvalDecision(),
    };
    if (cut === 'missing-workspace') {
      await restored.close();
      rmSync(cwd, { recursive: true });
      const client = createClient(join(home, '.relavium', 'history.db'));
      try {
        const load = config.loadResolvedConfig;
        const mock = vi
          .spyOn(config, 'loadResolvedConfig')
          .mockImplementation((options) => load({ ...options, home }));
        cleanups.push(() => {
          mock.mockRestore();
        });
        const { io, out } = captureIo();
        const reviewClosure = vi.fn(() => Promise.resolve(true));
        const resolveKeys = vi.fn(() => {
          throw new Error('Unexpected provider access');
        });
        const deps = {
          global: {
            cwd: home,
            json: false,
            color: false,
            configPath: undefined,
            verbosity: 'normal' as const,
          },
          io: { ...io, stdoutIsTty: true, stdinIsTty: true, env: { TERM: 'xterm' } },
          openDb: () => ({ db: client.db, close: () => {} }),
          resolveKeys,
          reviewClosure,
        };
        const request = { runId, closePrivate: 'owner' };
        expect(await gateCommand({ ...request, runId: '', closePrivate: 'other' }, deps)).toBe(0);
        expect(out()).not.toContain(runId);
        expect(await gateCommand({ ...request, runId: '' }, deps)).toBe(0);
        expect(out()).toContain(runId);
        expect(out()).not.toMatch(/Title|system_prompt/);
        await expect(gateCommand({ ...request, closePrivate: 'other' }, deps)).rejects.toThrow();
        await expect(gateCommand({ ...request, approve: true }, deps)).rejects.toThrow();
        await expect(gateCommand({ ...request, closeTree: true }, deps)).rejects.toThrow();
        await expect(
          gateCommand(request, { ...deps, global: { ...deps.global, json: true } }),
        ).rejects.toThrow();
        expect(reviewClosure).not.toHaveBeenCalled();
        const stale = reviewPrivateClosure(client.db, home, runId, 'owner', () => {});
        reviewClosure.mockResolvedValueOnce(false);
        await expect(gateCommand(request, deps)).rejects.toThrow(/retained/);
        expect(await gateCommand(request, deps)).toBe(0);
        await expect(stale.close(new AbortController().signal)).rejects.toThrow();
        expect(createRunHistoryReader(client.db).loadRunDetail(runId)?.status).toBe('cancelled');
        expect(createPrivateRunCustody(client.db).pending('owner')).toHaveLength(1);
        expect(await gateCommand(request, deps)).toBe(0);
        expect(createPrivateRunCustody(client.db).pending('owner')).toEqual([]);
        expect(createRunHistoryReader(client.db).loadRunDetail(runId)?.status).toBe('cancelled');
        expect(existsSync(cwd)).toBe(false);
        expect(resolveKeys).not.toHaveBeenCalled();
        expect(requests).toHaveLength(0);
        expect(JSON.stringify(reviewClosure.mock.calls)).not.toMatch(/Title|system_prompt/);
      } finally {
        client.sqlite.close();
      }
    } else if (cut === 'started' || cut === 'refused') {
      expect(state.unsafe).toBe(true);
      restored.resume(receipt, seq, answer);
      await settled(restored);
      expect(restored.inspect(receipt).lastSequenceNumber).toBe(seq);
      expect(state.cancellable).toBe(true);
      await restored.abandon(receipt, seq, new AbortController().signal, true);
      expect(restored.inspect(receipt).detail?.status).toBe('cancelled');
      expect(requests).toHaveLength(0);
    } else {
      if (cut === 'question') expect(state.parked?.gates).toMatchObject([{ gateId: other.gateId }]);
      else expect(state.released).toBe(true);
      restored.resume(receipt, seq, cut === 'released' ? { kind: 'private-dispatch' } : answer);
      await settled(restored);
      expect(restored.inspect(receipt).detail?.status).toBe('completed');
      expect(requests).toHaveLength(1);
    }
    expect(
      createRunHistoryReader(restored.db)
        .loadRunEventLogForReplay(runId)
        .filter((e) => e.type === 'node:started' && e.nodeId === nodeId),
    ).toHaveLength(1);
  },
);

it('counts settled and outstanding exposure once each before approving a private allowance', () => {
  const history = { cumulativeCostMicrocents: 20, conservativeCostMicrocents: 40 };
  expect(requiredPrivateBudget(85, history, 50)).toBe(110);
  expect(requiredPrivateBudget(85, history, 0)).toBe(85);
  expect(() => requiredPrivateBudget(85, history, Number.MAX_SAFE_INTEGER)).toThrow();
});

const FALLBACK = GATED.replace(
  '      tools: []',
  '      tools: []\n      fallback_chain:\n        - { provider: openai, model: gpt-4.1, max_attempts: 1 }',
);
it('requires the fallback before accepting a restored gate and keeps the ordered primary attempts', async () => {
  const { open, availability, requests, notices } = fixture(FALLBACK, [
    [
      {
        type: 'error',
        error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
      },
    ],
    [
      {
        type: 'error',
        error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
      },
    ],
  ]);
  const first = open();
  const review = first.reviewWorkflow([['text', 'Title']], 50000000);
  first.launch(review);
  await settled(first);
  const [row] = first.pending();
  if (!row) throw new Error('missing private run');
  await first.close();
  const second = open();
  const { parked, lastSequenceNumber } = second.inspect(row);
  const gate = parked?.gates[0];
  if (!gate || !lastSequenceNumber) throw new Error('missing gate');
  const answer = {
    kind: 'human' as const,
    reviewedGate: gate,
    gate: gate.gateId,
    decision: approvalDecision(),
  };
  availability.allow = false;
  second.resume(row, lastSequenceNumber, answer);
  await settled(second);
  expect(second.inspect(row).lastSequenceNumber).toBe(lastSequenceNumber);
  expect(requests).toHaveLength(0);
  availability.allow = true;
  second.resume(row, lastSequenceNumber, answer);
  await settled(second);
  const observed = second.inspect(row);
  expect(
    requests.map((r) => r.model),
    notices.join(' '),
  ).toEqual(['claude-sonnet-4-6', 'claude-sonnet-4-6', 'gpt-4.1']);
  expect(observed.detail?.status).toBe('completed');
  expect(observed.detail?.outputJson).toContain('Backup response.');
  const events = createRunHistoryReader(second.db).loadRunEventLogForReplay(row.runId);
  expect(events.filter((e) => e.type === 'human_gate:resumed')).toHaveLength(1);
});
it('refuses an unavailable fallback effort during review before provisioning', () => {
  const { open, requests } = fixture(
    FALLBACK.replace('      tools: []', '      tools: []\n      reasoning_effort: high'),
  );
  const work = open();
  expect(() => work.reviewWorkflow([['text', 'Title']], 50000000)).toThrow(/effort/);
  expect(work.pending()).toHaveLength(0);
  expect(requests).toHaveLength(0);
});

it('shows the plaintext limits for a schema-bearing one-shot agent before confirmation', async () => {
  const { open, cwd, home, draft, requests } = fixture(`id: reviewer
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Give a short answer.
tools: []
input_schema: { type: object }
output_schema: { type: object }
`);
  const work = open();
  const { channel, select, text, wait, frames } = popup('chat');
  const port = {
    ...createAuthoringPort({ cwd, home, ownerSessionId: 'owner' }, channel.flow),
    work,
  };
  port.setCurrent(draft.draft);
  const launch = runAuthoringFlow(port, 'chat', true, 'resume');
  await select('temporary');
  await text('Review my message.');
  await select('done');
  await text('0.5');
  await select('scope');
  while ((await wait('select')).options.some((o) => o.value === 'next')) await select('next');
  await select('finish');
  expect(frames.join(' ')).toContain('Output is free text.');
  expect(frames.join(' ')).toContain('schemas are not enforced.');
  await select('cancel');
  await wait('select');
  channel.ui.input('', { ...none, escape: true });
  await launch;
  expect(requests).toHaveLength(0);
});

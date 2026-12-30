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
  runMigrations,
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

function fixture(content = GATED) {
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
  const scripted = scriptedResolver([textTurn('Private response.')], 'anthropic', (req) =>
    requests.push(req),
  );
  const providers = {
    ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
    ...scripted,
    ...offlineResolution(scripted.resolveProvider),
  };
  const policy = { enabled: true };
  const canRun = () => policy.enabled;
  const assertAdmitting = () => undefined;
  const draft = {
    id: randomUUID(),
    ...preparePrivateDraft('workflow', content, {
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
      assertAdmitting,
      announce: (m) => notices.push(m),
    });
    cleanups.push(() => work.close());
    return work;
  }
  return { open, cwd, requests, policy, notices, home, draft };
}

const settled = async (work: PrivateWork) =>
  vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
it('starts once under the originating chat, restores an exact gate and retires after delivery', async () => {
  const { open, cwd, requests, notices } = fixture();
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
    const { open, cwd, home, draft, requests } = fixture();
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
    await select('scope');
    while ((await wait('select')).options.some((o) => o.value === 'next')) await select('next');
    await select('back');
    expect(frames.join(' ')).toContain('claude-sonnet-4-6');
    expect(frames.join(' ')).toContain('effort');
    await select('inputs');
    await select('back');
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

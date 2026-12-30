import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createActivityHistoryStore,
  createWorkflowHistoryStore,
  workflows,
  runs,
  runEvents,
  createChatHistoryStore,
  createChatNameStore,
  createClient,
  createHistoryArchiveStore,
  createSessionStore,
  HistoryArchiveError,
  SessionNameSearchLimitError,
  runMigrations,
  type ChatHistoryReview,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  recordInlineActivity,
  recordWorkerActivity,
  activityHistoryLabel,
  consistentHistoryWorkers,
} from '../chat/session-activity.js';
import {
  claimSessionWriter,
  claimTitleWriter,
  sessionWriterHeld,
} from '../history/session-writer.js';
import { activityReference, chatHistoryTitlePolicy, chatReference } from '../chat/session-title.js';
import { createSessionPickerSource, sameSelectedChat } from '../home/session-picker.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import { displayWidth } from '../render/tui/viewport.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { currentStep, type PopupKey } from './popup-reducer.js';
import { routePopupLine } from './popup-route.js';
import { macrotask } from './popup-work.js';
import { openSettings, type SettingsPort } from './settings-port.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';

let home: string;
let cwd: string;
let client: ReturnType<typeof createClient>;
const time = '2026-12-03T08:00:00.000Z';

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'relavium-history-'));
  cwd = join(home, 'project');
  mkdirSync(cwd);
  client = createClient(join(home, 'history.db'));
  runMigrations(client.db);
});
afterEach(() => {
  client.sqlite.close();
  rmSync(home, { recursive: true, force: true });
});

function seed(id: string, title?: string, workingDir = cwd, conservative = 0) {
  createSessionStore(client.db).createSession({
    id,
    agentSlug: 'fixture',
    status: 'ended',
    context: { workingDir, fsScopeTier: 'sandboxed' },
    createdAt: time,
    updatedAt: time,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostMicrocents: 0,
    totalConservativeMicrocents: conservative,
  });
  if (title)
    createChatNameStore(client.db).rename({
      id,
      workingDir,
      verify: () => true,
      expectedRevision: 0,
      name: { value: title, comparison: title.normalize('NFKC') },
    });
}

function rig(renderer: 'alt' | 'inline' = 'alt', surface: SettingsPort['surface'] = 'home') {
  const state = settingsRig(renderer === 'alt' ? 'overlay' : 'replace');
  const { host } = state;
  host.bindPageRows(() => 10);
  const held = new Set<string>();
  const deps = { uuid: randomUUID, now: () => Date.parse(time), heldSessions: () => held };
  const store = createChatHistoryStore(client.db, cwd, {
    ...deps,
    ...chatHistoryTitlePolicy,
    writerHeld: () => false,
  });
  const chats = { list: vi.fn(store.list.bind(store)), prepare: vi.fn(store.prepare.bind(store)) };
  const history = {
    workflows: createWorkflowHistoryStore(client.db, cwd, { ...deps, heldRuns: () => held }),
    activity: createActivityHistoryStore(client.db, cwd, {
      ...deps,
      writerHeld: () => false,
      inspect: activityHistoryLabel,
      consistentWorkers: consistentHistoryWorkers,
    }),
    workflowsChanged: vi.fn(),
    ...createHistoryArchiveStore(client.db, cwd, { ...deps, heldRuns: () => new Set() }),
    chats,
    projectRoot: cwd,
    database: client.path,
    changed: vi.fn(),
    chatsChanged: vi.fn(),
  };
  const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
  const admit = vi.fn();
  const port: SettingsPort = {
    surface,
    announce: vi.fn(),
    operator: {
      ...createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => {}),
      history,
      assertMaintenanceAdmitting: admit,
    },
  };
  const route = (line: string) => routePopupLine(line, { doctor: false, settings: port });
  async function settings(line = '/settings maintenance') {
    const found = route(line);
    if (found?.kind !== 'operator-settings') throw new Error('Expected Settings');
    await openSettings({
      host,
      port,
      command: 'operator',
      section: found.section,
      origin: surface === 'home' ? 'home' : 'chat',
    });
  }
  const step = () => {
    const frame = host.getSnapshot().frame;
    if (!frame) throw new Error('No frame');
    return currentStep(frame);
  };
  const key = (input: string, event: PopupKey = {}) => {
    state.settle();
    state.press(input, event);
  };
  const enter = () => key('', ENTER);
  const esc = () => key('', ESC);
  const choose = (id: string) => {
    for (let i = 0; i < 10 && state.rows().highlighted !== id; i++) key('', DOWN);
    expect(state.rows().highlighted).toBe(id);
    enter();
  };
  const draw = (locked = false) => {
    const box = popupBoxOf(
      host.getSnapshot().frame,
      { renderer, color: false, size: { cols: 80, rows: 24 } },
      undefined,
      locked,
    );
    expect(box.rows.length).toBeLessThanOrEqual(21);
    for (const line of box.rows) expect(displayWidth(line)).toBe(68);
    return box.rows.join('\n');
  };
  const open = async () => {
    await settings();
    choose('chat-history');
    await macrotask();
  };
  const ready = async () => {
    for (let i = 0; i < 8 && step().state.content.kind === 'loading'; i++) await macrotask();
    expect(step().state.content.kind).not.toBe('loading');
  };
  const arm = async () => {
    await ready();
    const { content } = step().state;
    if (content.kind !== 'report') throw new Error('No review');
    for (let i = 0; i < content.lines.length; i += 8) key('', { pageDown: true });
    enter();
    expect(step().state.chordArmed).toBe(true);
  };
  const yes = async () => {
    key('y', { ctrl: true });
    await ready();
  };
  const actions = (id: string) => {
    key('a');
    choose(id);
  };
  return {
    ...state,
    admit,
    store,
    history,
    chats,
    held,
    route,
    settings,
    step,
    key,
    enter,
    esc,
    choose,
    draw,
    open,
    ready,
    arm,
    yes,
    actions,
  };
}

describe.each(['alt', 'inline'] as const)('Q15 · %s · 80×24', (renderer) => {
  it('ranks history actions above install metadata and retains the database alias', async () => {
    const ui = rig(renderer);
    await ui.settings('/settings');
    ui.key('/');
    ui.key('history');
    expect(ui.rows().highlighted).toBe('chat-history');
    ui.key('', { escape: true });
    ui.key('database');
    expect(ui.rows().highlighted).toBe('install');
  });

  it('uses the Settings search and returns to the selected row without mutating anything', async () => {
    const ui = rig(renderer);
    await ui.settings('/settings');
    ui.key('/');
    ui.key('chat history');
    expect(ui.rows().highlighted).toBe('chat-history');
    ui.enter();
    expect(ui.rows().highlighted).toBe('chat-history');
    expect(ui.rows().all.join(' ')).toContain('Archive local history');
    expect(ui.rows().all.join(' ')).toContain('Restore archived history');
    ui.enter();
    await ui.ready();
    expect(ui.draw()).toContain('No saved chats here');
    ui.actions('switch');
    await ui.ready();
    expect(ui.draw()).toContain('No deleted chats here');
    ui.esc();
    expect(ui.rows().highlighted).toBe('chat-history');
    ui.esc();
    expect(ui.step().spec.name).toBe('Settings');
    expect(ui.history.changed).not.toHaveBeenCalled();
  });

  it('reviews the exact off-page selection, restores only one, then removes it again', async () => {
    const ui = rig(renderer);
    for (let n = 1; n <= 13; n++) seed('chat-' + String(n).padStart(2, '0'), 'İstanbul 東京 👩🏽‍💻');
    seed('other', 'Other project', join(home, 'other'));
    await ui.open();
    expect(ui.draw()).toContain('0 selected');
    expect(ui.draw()).toContain('n older');
    expect(ui.draw()).toContain('Space');
    expect(ui.draw()).toContain('review move');
    ui.key(' ');
    ui.key('n');
    ui.enter();
    expect(ui.chats.prepare).not.toHaveBeenCalled();
    await ui.ready();
    expect(ui.draw()).toContain('Page 2');
    ui.key('n');
    await ui.ready();
    expect(ui.draw()).toContain('Page 3');
    expect(ui.draw()).not.toContain('n older');
    ui.key(' ');
    ui.key('b');
    await ui.ready();
    expect(ui.draw()).toContain('2 selected');
    ui.enter();
    await ui.ready();
    const review = ui.draw();
    expect(review).toContain('Move to Deleted chats');
    expect(review).toContain('0 runs affected');
    expect(review).toContain('No disk space is freed');
    for (const id of ['chat-01', 'chat-13']) expect(review).toContain(chatReference(id));
    expect(review).not.toContain(chatReference('chat-07'));
    ui.esc();
    expect(ui.draw()).toContain('2 selected');
    ui.enter();
    await ui.arm();
    const line = ui.draw(true);
    expect(line).toContain('Move 2 chats to Deleted chats?');
    expect(line).toContain('Ctrl+Y');
    expect(line).toContain('Ctrl+N');
    expect(line).toContain('Keep');
    await ui.yes();
    expect(ui.draw()).toContain('Moved 2 chats');
    expect(ui.draw()).toContain('Open Deleted chats');
    expect(ui.history.chatsChanged).toHaveBeenCalledWith('move', ['chat-13', 'chat-01']);
    expect(ui.store.list('restore').rows.map((r) => r.id)).toEqual(['chat-13', 'chat-01']);
    ui.key('d');
    await ui.ready();
    expect(ui.draw()).toContain('Deleted chats');
    ui.key('', DOWN);
    ui.enter();
    await ui.arm();
    expect(ui.draw(true)).toContain('Restore 1 chat?');
    expect(ui.draw(true)).toContain('Ctrl+N');
    await ui.yes();
    expect(ui.draw()).toContain('Restored 1 chat.');
    expect(ui.history.chatsChanged).toHaveBeenLastCalledWith('restore', ['chat-01']);
    expect(ui.store.list('restore').rows.map((r) => r.id)).toEqual(['chat-13']);
    ui.key('d');
    await ui.ready();
    ui.actions('switch');
    await ui.ready();
    ui.key('n');
    await ui.ready();
    ui.key('', { end: true });
    expect(ui.draw()).toContain(chatReference('chat-01'));
    ui.enter();
    await ui.arm();
    await ui.yes();
    expect(ui.store.list('restore').rows.map((r) => r.id)).toEqual(['chat-13', 'chat-01']);
    expect(ui.history.changed).toHaveBeenCalledTimes(3);
    ui.key('r');
    await ui.ready();
    expect(ui.draw()).toContain('Page 1');
    expect(ui.draw()).not.toContain('History changed');
  });
});

it('restricts page and all selections to eligible chats, enforces complete measured review and preserves selections through cancellation', async () => {
  const ui = rig();
  for (let i = 0; i < 14; i++) seed(String(i).padStart(2, '0'));
  seed('unsettled', undefined, cwd, 1);
  seed('held');
  ui.held.add('held');
  await ui.open();
  expect(ui.draw()).toContain('In use');
  expect(ui.draw()).toContain('Unsettled');
  ui.key(' ');
  expect(ui.draw()).toContain('0 selected');
  ui.actions('page');
  expect(ui.draw()).toContain('4 selected');
  ui.enter();
  await ui.arm();
  ui.key('n', { ctrl: true });
  expect(ui.draw()).toContain('4 selected');
  ui.actions('clear');
  expect(ui.draw()).toContain('0 selected');
  ui.actions('all');
  await ui.ready();
  expect(ui.draw()).toContain('All eligible');
  expect(ui.draw()).toContain('14 chats');
  expect(ui.draw()).toContain('1 in use');
  expect(ui.draw()).toContain('1 unsettled');
  ui.key('', { end: true });
  ui.enter();
  expect(ui.step().state.chordArmed).not.toBe(true);
  ui.key('', { home: true });
  await ui.arm();
  ui.esc();
  expect(ui.draw()).toContain('14 selected');
  expect(ui.history.changed).not.toHaveBeenCalled();
  ui.actions('all');
  await ui.arm();
  await ui.yes();
  expect(ui.draw()).toContain('Moved 14 chats');
  expect(ui.store.list('move').rows.map((r) => r.id)).toEqual(['unsettled', 'held']);
});

it('uses literal search and asks before changing the filter or the view', async () => {
  const ui = rig();
  seed('wild', 'Build %_\\');
  seed('other', 'Build abc');
  await ui.open();
  ui.key(' ');
  ui.key('/');
  ui.key('%_\\');
  ui.enter();
  expect(ui.rows().highlighted).toBe('keep');
  ui.enter();
  expect(ui.draw()).toContain('1 selected');
  ui.actions('switch');
  ui.esc();
  expect(ui.draw()).toContain('1 selected');
  ui.key('/');
  ui.key('%_\\');
  ui.enter();
  ui.choose('clear');
  await ui.ready();
  expect(ui.rows().all).toHaveLength(1);
  expect(ui.draw()).toContain('0 selected');
  expect(ui.draw()).toContain('Build %_\\');
  ui.key('a');
  expect(ui.draw()).not.toContain('Select all eligible');
  ui.choose('reset');
  await ui.ready();
  expect(ui.rows().all).toHaveLength(2);
  ui.key('/');
  ui.key('no match');
  ui.enter();
  await ui.ready();
  expect(ui.draw()).toContain('No matching titles');
});

it.each(['home-chat', 'standalone-chat'] as const)(
  'in %s only explains the Home route and safe return',
  async (surface) => {
    const ui = rig('alt', surface);
    expect(ui.route('/settings maintenance')).toBeUndefined();
    await ui.settings('/settings');
    ui.key('/');
    ui.key('chat history');
    expect(ui.draw()).toContain('Chat history');
    ui.enter();
    const help = ui.draw();
    expect(help).toContain('/settings maintenance');
    expect(help).toContain('Workflow runs');
    expect(help).toContain('Agent & inline runs');
    expect(help.replace(/\s+/gu, ' ')).toContain(
      surface === 'home-chat' ? '/resume' : 'In Home, use /resume',
    );
    expect(help).toContain(surface === 'home-chat' ? '/exit' : 'without arguments');
    ui.esc();
    expect(ui.step().spec.name).toBe('Search');
    expect(ui.chats.list).not.toHaveBeenCalled();
    expect(ui.admit).not.toHaveBeenCalled();
  },
);

it.each([
  'early',
  'paste',
  'resize',
  'unseen',
  'repeat',
  'release',
  'expiry',
  'enter',
  'deny',
  'escape',
  'cut',
])('disarms on %s and rejects stale Y without losing selection', async (reason) => {
  const ui = rig();
  seed('a', 'Private title');
  await ui.open();
  ui.key(' ');
  ui.enter();
  await ui.arm();
  if (reason === 'early') ui.press('y', { ctrl: true });
  else {
    ui.settle();
    switch (reason) {
      case 'unseen':
        ui.host.bindVisibility(() => false);
        ui.press('y', { ctrl: true });
        ui.host.bindVisibility(() => true);
        break;
      case 'paste':
        ui.host.paste('y');
        break;
      case 'resize':
        ui.host.resized(90, 28);
        break;
      case 'repeat':
      case 'release':
        ui.press('y', { ctrl: true, eventType: reason });
        break;
      case 'expiry':
        ui.clock.advance(10001);
        break;
      case 'enter':
        ui.enter();
        break;
      case 'deny':
        ui.key('n', { ctrl: true });
        break;
      case 'escape':
        ui.esc();
        break;
      case 'cut':
        ui.host.bindInnerWidth(() => 30);
        ui.host.shown(ui.host.getSnapshot());
        break;
    }
  }
  expect(ui.step().spec.name).toBe('Chats');
  expect(ui.draw()).toContain('1 selected');
  await ui.yes();
  expect(ui.chats.prepare).toHaveBeenCalledTimes(1);
  expect(ui.history.changed).not.toHaveBeenCalled();
  expect(ui.store.list('restore').rows).toHaveLength(0);
});

it('cancels a pending review even if the result arrives after opening a different one', async () => {
  const ui = rig();
  seed('a');
  seed('b');
  await ui.open();
  const previous = await ui.store.prepare('move', 'all');
  let late: ((review: ChatHistoryReview) => void) | undefined;
  ui.chats.prepare.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        late = resolve;
      }),
  );
  ui.enter();
  await macrotask();
  const signal = ui.chats.prepare.mock.calls[0]?.[2];
  expect(signal?.aborted).toBe(false);
  ui.esc();
  expect(signal?.aborted).toBe(true);
  ui.key('', DOWN);
  ui.enter();
  await ui.ready();
  late?.(previous);
  await macrotask();
  await ui.arm();
  await ui.yes();
  expect(ui.store.list('restore').rows.map((r) => r.id)).toEqual(['a']);
});

it('closes an uncommitted publication without replay', async () => {
  const ui = rig();
  seed('a');
  await ui.open();
  ui.enter();
  await ui.arm();
  ui.key('y', { ctrl: true });
  ui.esc();
  await macrotask();
  expect(ui.step().spec.name).toBe('Maintenance · maintenance');
  expect(ui.store.list('move').rows).toHaveLength(1);
  expect(ui.history.changed).not.toHaveBeenCalled();
});

it('refuses changed off-page membership and requires a new review after reread', async () => {
  const ui = rig();
  for (let i = 1; i <= 8; i++) seed(String(i));
  await ui.open();
  ui.actions('all');
  await ui.arm();
  seed('0');
  await ui.yes();
  expect(ui.draw()).toContain('History changed');
  expect(ui.store.list('move').rows).toHaveLength(9);
  ui.key('r');
  await ui.ready();
  expect(ui.draw()).toContain('0 selected');
  await ui.yes();
  expect(ui.history.changed).not.toHaveBeenCalled();
  ui.actions('all');
  await ui.arm();
  await ui.yes();
  expect(ui.draw()).toContain('Moved 9 chats');
});

it('rejects a stale restore even when the new removal has the same timestamp', async () => {
  const ui = rig();
  seed('a');
  (await ui.store.prepare('move', 'all')).publish();
  await ui.open();
  ui.actions('switch');
  await ui.ready();
  ui.enter();
  await ui.arm();
  (await ui.store.prepare('restore', 'all')).publish();
  (await ui.store.prepare('move', 'all')).publish();
  await ui.yes();
  expect(ui.draw()).toContain('History changed');
  expect(ui.store.list('restore').rows).toHaveLength(1);
  expect(ui.history.changed).not.toHaveBeenCalled();
});

it.each(['alt', 'inline'] as const)(
  'allows an idle Home and requires fresh consent for the exact selection after contention (%s)',
  async (renderer) => {
    const ui = rig(renderer);
    for (let i = 0; i < 9; i++) seed(String(i));
    const peer = createClient(client.path);
    try {
      await ui.open();
      ui.actions('all');
      await ui.arm();
      peer.sqlite.exec('BEGIN IMMEDIATE');
      await ui.yes();
      expect(ui.draw()).toContain('9 selected');
      expect(ui.draw()).toContain('Review again');
      expect(ui.draw()).not.toContain('Close other');
      expect(ui.history.changed).not.toHaveBeenCalled();
      peer.sqlite.exec('ROLLBACK');
      seed('new');
      await ui.yes();
      expect(ui.chats.prepare).toHaveBeenCalledTimes(1);
      ui.key('v');
      await ui.ready();
      expect(ui.draw()).toContain('Selected · 9 chats');
      expect(ui.step().state.chordArmed).not.toBe(true);
      await ui.yes();
      expect(ui.store.list('move').rows).toHaveLength(10);
      await ui.arm();
      await ui.yes();
      expect(ui.draw()).toContain('Moved 9 chats');
      expect(ui.store.list('move').rows.map((row) => row.id)).toEqual(['new']);
      ui.key('d');
      await ui.ready();
      ui.enter();
      await ui.arm();
      peer.sqlite.exec('BEGIN IMMEDIATE');
      await ui.yes();
      expect(ui.draw()).toContain('1 selected');
      peer.sqlite.exec('ROLLBACK');
      ui.key('v');
      await ui.ready();
      expect(ui.draw()).toContain('Restore chats');
      ui.esc();
      expect(ui.draw()).toContain('1 selected');
      ui.enter();
      await ui.arm();
      await ui.yes();
      expect(ui.draw()).toContain('Restored 1 chat');
    } finally {
      peer.sqlite.close();
    }
  },
);

it('returns from a fresh review to an up-to-date list with the same selection', async () => {
  const ui = rig();
  seed('a', 'First');
  seed('b', 'Second');
  seed('c', 'Third');
  await ui.open();
  ui.enter();
  await ui.arm();
  const other = ui.store.list('move').rows.filter((row) => row.id === 'a');
  (await ui.store.prepare('move', other)).publish();
  await ui.yes();
  expect(ui.draw()).toContain('History changed');
  ui.key('v');
  await ui.ready();
  expect(ui.draw()).toContain('Selected · 1 chat');
  ui.esc();
  expect(ui.draw()).toContain('1 selected');
  expect(ui.draw()).not.toContain('First');
  expect(ui.draw()).toContain('Second');
  expect(ui.history.changed).not.toHaveBeenCalled();
});

it('refuses a fresh review if a selected chat changed during contention', async () => {
  const ui = rig();
  seed('a');
  await ui.open();
  ui.enter();
  await ui.arm();
  const peer = createClient(client.path);
  try {
    peer.sqlite.exec('BEGIN IMMEDIATE');
    await ui.yes();
  } finally {
    peer.sqlite.close();
  }
  createChatNameStore(client.db).rename({
    id: 'a',
    workingDir: cwd,
    verify: () => true,
    expectedRevision: 0,
    name: { value: 'New title', comparison: 'New title' },
  });
  ui.key('v');
  await ui.ready();
  expect(ui.draw()).toContain('History changed');
  expect(ui.draw()).not.toContain('Review again');
  expect(ui.history.changed).not.toHaveBeenCalled();
  ui.key('r');
  await ui.ready();
  expect(ui.draw()).toContain('0 selected');
});

it.each(['competing writer', 'transaction', 'admission', 'held'])(
  'refuses on %s with no partial change',
  async (reason) => {
    const ui = rig();
    seed('a');
    seed('b');
    await ui.open();
    ui.actions('page');
    ui.enter();
    await ui.arm();
    const peer = reason === 'competing writer' ? createClient(client.path) : undefined;
    try {
      peer?.sqlite.exec('BEGIN IMMEDIATE');
      if (reason === 'transaction') client.sqlite.pragma('query_only = ON');
      if (reason === 'admission')
        ui.admit.mockImplementationOnce(() => {
          throw new Error('private fixture');
        });
      if (reason === 'held') ui.held.add('b');
      await ui.yes();
      const output = ui.draw();
      expect(output).toContain(peer || reason === 'held' ? 'Start over' : 'Reread history');
      expect(output).not.toContain('private fixture');
      if (peer) expect(output).toContain('History is busy');
      if (reason === 'transaction') expect(output).toContain('smaller group');
    } finally {
      peer?.sqlite.close();
      client.sqlite.pragma('query_only = OFF');
    }
    expect(ui.store.list('move').rows).toHaveLength(2);
    expect(ui.history.changed).not.toHaveBeenCalled();
  },
);

it.each(['verification', 'refresh'])(
  'separates successful publication from failed %s and offers reread without replay',
  async (reason) => {
    seed('chat');
    const ui = rig();
    if (reason === 'verification') {
      ui.chats.prepare.mockImplementationOnce(async (...args) => {
        const real = await ui.store.prepare(...args);
        return { ...real, publish: () => ({ ...real.publish(), connectionVerified: false }) };
      });
    } else
      ui.history.chatsChanged.mockImplementationOnce(() => {
        throw new Error('private refresh failure');
      });
    await ui.open();
    ui.enter();
    await ui.arm();
    await ui.yes();
    expect(ui.draw()).toContain('Moved 1 chat');
    expect(ui.draw()).toContain('could not be rechecked');
    expect(ui.draw()).not.toContain('private refresh failure');
    expect(ui.draw()).toContain('Reread history');
    expect(ui.history.changed).toHaveBeenCalledOnce();
    expect(ui.history.chatsChanged).toHaveBeenCalledOnce();
    ui.key('r');
    await ui.ready();
    expect(ui.draw()).toContain('No saved chats');
    expect(ui.chats.prepare).toHaveBeenCalledOnce();
    ui.esc();
    client.sqlite.close();
    client = createClient(join(home, 'history.db'));
    const restart = rig();
    await restart.open();
    restart.actions('switch');
    await restart.ready();
    expect(restart.draw()).toContain(chatReference('chat'));
  },
);

it('treats unreadable records as a failure, then refuses an over-limit selection', async () => {
  seed('a');
  const ui = rig();
  ui.chats.list.mockImplementationOnce(() => {
    throw new Error('private history path');
  });
  await ui.open();
  expect(ui.draw()).toContain('could not be verified');
  expect(ui.draw()).not.toContain('private history path');
  ui.key('r');
  await ui.ready();
  ui.chats.prepare.mockRejectedValueOnce(new HistoryArchiveError('limit'));
  ui.actions('all');
  await ui.ready();
  expect(ui.draw()).toContain('smaller group');
  await ui.yes();
  expect(ui.history.changed).not.toHaveBeenCalled();
});

it('does not accept an old selected revision after a title edit', async () => {
  seed('a', 'A');
  const ui = rig();
  await ui.open();
  ui.key(' ');
  createChatNameStore(client.db).rename({
    id: 'a',
    workingDir: cwd,
    verify: () => true,
    expectedRevision: 1,
    name: { value: 'B', comparison: 'B' },
  });
  ui.enter();
  await ui.ready();
  expect(ui.draw()).toContain('History changed');
  expect(ui.history.changed).not.toHaveBeenCalled();
  ui.key('r');
  await ui.ready();
  expect(ui.draw()).toContain('0 selected');
});

it('keeps the search editable after hitting the candidate limit in either picker', async () => {
  seed('a', 'Fix CI');
  const ui = rig();
  await ui.open();
  const refuse = (): never => {
    throw new SessionNameSearchLimitError();
  };
  ui.chats.list.mockImplementationOnce(refuse);
  ui.key('/');
  ui.key('Fix');
  ui.enter();
  await ui.ready();
  expect(ui.draw()).toContain('Too many matching chat names');
  expect(ui.draw()).not.toContain('Reread history');
  ui.key('/');
  ui.key(' CI');
  ui.enter();
  await ui.ready();
  expect(ui.draw()).toContain('Fix CI');
  const load = createSessionPickerSource({
    store: { ...createSessionStore(client.db), listSessionPage: refuse },
    cwd,
    now: Date.now,
    assertAdmitting: () => {},
    runRead: (operation) => operation(),
  });
  const limited = await load('Fix', false, new AbortController().signal);
  if ('unavailable' in limited) throw new Error('Expected an editable search.');
  expect(limited.options).toEqual([]);
  expect(limited.notice).toContain('more specific');
});

it('omits older private matches before the picker or maintenance counts its page', async () => {
  seed('a', 'Fix CI');
  for (let i = 0; i < 12; i++)
    seed('hidden-' + String(i), 'Fix CI password=synthetic-fixture-' + String(i));
  seed('z', 'Fix CI again');
  const store = createSessionStore(client.db);
  const load = createSessionPickerSource({
    store,
    cwd,
    now: Date.now,
    assertAdmitting: () => {},
    runRead: (operation) => operation(),
  });
  const signal = new AbortController().signal;
  for (const all of [true, false]) {
    for (const query of ['synthetic-fixture', 'absent']) {
      const empty = await load(query, all, signal);
      if ('unavailable' in empty) throw new Error('Unexpected refusal');
      expect(empty.options).toHaveLength(0);
      expect(empty.next).toBeUndefined();
    }
    const visible = await load('Fix CI', all, signal);
    if ('unavailable' in visible) throw new Error('Missing visible titles');
    expect(visible.options).toHaveLength(2);
    expect(visible.next).toBeUndefined();
    expect(JSON.stringify(visible.options)).not.toMatch(/synthetic|password|hidden/iu);
  }
  const ui = rig();
  for (const action of ['move', 'restore'] as const) {
    const first = ui.store.list(action, { query: 'Fix CI', limit: 1 });
    if (!first.next) throw new Error('Expected a visible continuation');
    const last = ui.store.list(action, { query: 'Fix CI', limit: 1, cursor: first.next });
    expect([...first.rows, ...last.rows].map((row) => row.id)).toEqual(['z', 'a']);
    expect(last.next).toBeUndefined();
    expect(ui.store.list(action, { query: 'synthetic-fixture' })).toEqual({ rows: [] });
    (await ui.store.prepare(action, 'all')).publish();
  }
});

it.each(['alt', 'inline'] as const)(
  'restores older private titles by reference without revealing them (%s)',
  async (renderer) => {
    seed('a', 'Review password=synthetic-fixture');
    seed('b', 'Check queue');
    const ui = rig(renderer);
    (await ui.store.prepare('move', 'all')).publish();
    await ui.open();
    ui.actions('switch');
    await ui.ready();
    const shown = ui.draw();
    expect(shown).toContain('Untitled');
    expect(shown).toContain(chatReference('a'));
    expect(shown).toContain('Check queue');
    expect(shown).not.toMatch(/password|synthetic/iu);
    ui.actions('all');
    await ui.arm();
    expect(ui.draw()).toContain('Restore 2 chats?');
    expect(ui.draw()).not.toMatch(/password|synthetic/iu);
    await ui.yes();
    expect(ui.history.chatsChanged).toHaveBeenCalledWith('restore', ['b', 'a']);
    expect(ui.store.list('move').rows).toHaveLength(2);
    expect(ui.store.list('restore').rows).toHaveLength(0);
    const store = createSessionStore(client.db);
    const row = store
      .listSessionPage({ workingDir: cwd, acceptTitle: chatHistoryTitlePolicy.acceptTitle })
      .sessions.find((item) => item.id === 'a');
    const restored = store.loadFull('a')?.session;
    if (!row || !restored) throw new Error('Missing restored chat');
    expect(row.title).toBeUndefined();
    const selected = {
      confirmed: true as const,
      current: { page: 1, query: '', allDirectories: false, row, index: 1 },
    };
    expect(sameSelectedChat(selected, restored, client.db)).toBe(true);
    createChatNameStore(client.db).rename({
      id: 'a',
      workingDir: cwd,
      verify: () => true,
      expectedRevision: row.nameRevision ?? -1,
      name: { value: 'Queue', comparison: 'Queue' },
    });
    expect(sameSelectedChat(selected, restored, client.db)).toBe(false);
  },
);

it('restores a reviewed group from Deleted chats without acquiring an archive member', async () => {
  seed('a');
  seed('b');
  seed('c');
  const ui = rig();
  const [first, second] = ui.store.list('move').rows;
  if (!first || !second) throw new Error('Expected two chats');
  (await ui.store.prepare('move', [first, second])).publish();
  const { archive } = (await ui.history.prepare()).publish();
  await ui.open();
  ui.actions('switch');
  await ui.ready();
  expect(ui.rows().all).toHaveLength(2);
  ui.actions('all');
  await ui.arm();
  expect(ui.draw()).toContain('Restore 2 chats?');
  await ui.yes();
  expect(ui.history.chatsChanged).toHaveBeenCalledWith('restore', ['c', 'b']);
  expect(ui.store.list('move').rows.map((row) => row.id)).toEqual(['c', 'b']);
  expect(ui.history.list()).toEqual([archive]);
  ui.key('r');
  await ui.ready();
  expect(ui.draw()).toContain('Saved chats');
  expect(ui.rows().all).toHaveLength(2);
});

it('keeps a long duplicate name bounded and visible by reference at the confirmation floor', async () => {
  const ui = rig('inline');
  const title = '文字'.repeat(40);
  seed('a', title);
  seed('b', title);
  seed('c', title);
  await ui.open();
  const list = ui.draw();
  for (const id of ['a', 'b', 'c']) expect(list).toContain(chatReference(id));
  ui.actions('page');
  ui.enter();
  await ui.arm();
  const line = ui.draw(true);
  expect(line).toContain('Plus 1 chat');
  expect(line).toContain('Ctrl+Y');
  expect(line).toContain('Ctrl+N');
  expect(line).toContain('Esc');
  ui.key('n', { ctrl: true });
  expect(ui.history.changed).not.toHaveBeenCalled();
});

it('ignores a page read after its popup was closed and does not re-read on navigation within a page', async () => {
  const ui = rig();
  for (let i = 0; i < 9; i++) seed(String(i));
  await ui.open();
  ui.key('', DOWN);
  ui.key(' ');
  ui.key(' ', { eventType: 'repeat' });
  expect(ui.draw()).toContain('1 selected');
  ui.key('n');
  ui.esc();
  await macrotask();
  expect(ui.rows().highlighted).toBe('chat-history');
  expect(ui.chats.list).toHaveBeenCalledOnce();
  expect(ui.chats.prepare).not.toHaveBeenCalled();
});

recordingCase('records contention once when a fresh review succeeds', async () => {
  const ui = rig();
  seed('a');
  await ui.open();
  ui.enter();
  await ui.arm();
  await verifyRecording(['storage_failed'], async () => {
    const peer = createClient(client.path);
    try {
      peer.sqlite.exec('BEGIN IMMEDIATE');
      await ui.yes();
      expect(ui.draw()).toContain('History is busy');
    } finally {
      peer.sqlite.close();
    }
    ui.key('v');
    await ui.ready();
    await ui.arm();
    await ui.yes();
    expect(ui.draw()).toContain('Moved 1 chat');
  });
});

it('offers only close after a rollback with an unverified history lock', async () => {
  seed('chat');
  const ui = rig();
  ui.chats.prepare.mockImplementationOnce(async (...args) => {
    const real = await ui.store.prepare(...args);
    return {
      ...real,
      publish() {
        throw new HistoryArchiveError('release_unverified');
      },
    };
  });
  await ui.open();
  ui.enter();
  await ui.arm();
  await ui.yes();
  expect(ui.draw()).toContain('History unchanged');
  expect(ui.draw()).toContain('A history lock may still be held');
  expect(ui.draw()).toContain('restart Relavium');
  expect(ui.draw()).not.toMatch(/Review again|Reread history|Start over/u);
  ui.key('v');
  ui.key('r');
  await ui.ready();
  expect(ui.draw()).toContain('restart Relavium');
  expect(ui.chats.prepare).toHaveBeenCalledOnce();
});

it('reports a committed move with an uncertain history lock without offering another action', async () => {
  seed('chat');
  const ui = rig();
  ui.chats.prepare.mockImplementationOnce(async (...args) => {
    const real = await ui.store.prepare(...args);
    return {
      ...real,
      publish: () => ({
        ...real.publish(),
        connectionVerified: false,
        claimReleaseUnverified: true,
      }),
    };
  });
  await ui.open();
  ui.enter();
  await ui.arm();
  await ui.yes();
  expect(ui.draw()).toContain('Moved 1 chat');
  expect(ui.draw()).toContain('a history lock may still be held');
  expect(ui.draw()).not.toMatch(/Reread history|Open Deleted/u);
  ui.key('d');
  ui.key('r');
  await ui.ready();
  expect(ui.draw()).toContain('Do not repeat the change');
  expect(ui.chats.prepare).toHaveBeenCalledOnce();
});

recordingCase(
  'counts a failed history read and an unverified committed move without replay',
  async () => {
    seed('chat');
    const ui = rig();
    ui.chats.list.mockImplementationOnce(() => {
      throw new HistoryArchiveError('storage');
    });
    ui.chats.prepare.mockImplementationOnce(async (...args) => {
      const real = await ui.store.prepare(...args);
      return { ...real, publish: () => ({ ...real.publish(), connectionVerified: false }) };
    });
    await verifyRecording(['storage_failed', 'history_refresh_failed'], async () => {
      await ui.open();
      expect(ui.draw()).toContain('could not be verified');
      ui.key('r');
      await ui.ready();
      ui.enter();
      await ui.arm();
      await ui.yes();
      expect(ui.draw()).toContain('Moved 1 chat');
      ui.key('r');
      await ui.ready();
      expect(ui.chats.prepare).toHaveBeenCalledOnce();
    });
  },
);

function seedFinishedRuns(replace: ReadonlyMap<number, string> = new Map()) {
  client.db
    .insert(workflows)
    .values({
      id: 'workflow',
      name: 'Review',
      slug: 'review',
      definition: '{}',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  for (let i = 1; i <= 8; i++) {
    const id = replace.get(i) ?? 'run-' + i;
    client.db
      .insert(runs)
      .values({
        id,
        workflowId: 'workflow',
        workflowDefinitionSnapshot: '{}',
        status: 'completed',
        projectRoot: cwd,
        createdAt: i,
        updatedAt: i,
        completedAt: i,
        totalCostMicrocents: 0,
      })
      .run();
    const event = {
      runId: id,
      sequenceNumber: 1,
      timestamp: time,
      type: 'run:completed',
      outputs: { review: 'PRIVATE_OUTPUT' },
      totalTokensUsed: { input: 0, output: 0 },
      totalCostMicrocents: 0,
      durationMs: 1,
    };
    client.db
      .insert(runEvents)
      .values({
        id: 'end-' + id,
        runId: id,
        seq: 1,
        eventType: event.type,
        payloadJson: JSON.stringify(event),
        ts: i,
      })
      .run();
  }
}

describe.each(['alt', 'inline'] as const)('Settings maintenance at 80×24 · %s', (renderer) => {
  it('puts history before resets, rechecks a released chat and reviews the focused item from Actions', async () => {
    const ui = rig(renderer);
    seed('one', 'One chat');
    ui.held.add('one');
    await ui.settings('/settings');
    expect(ui.rows().all.slice(0, 2)).toEqual([
      'Models & mode',
      'Maintenance Chats, workflow runs, agents & archives',
    ]);
    ui.choose('maintenance');
    expect(ui.rows().all.slice(0, 3)).toEqual([
      'Chat history This folder',
      'Workflow runs This folder',
      'Agent & inline runs This folder',
    ]);
    ui.enter();
    await ui.ready();
    expect(ui.draw()).toContain('In use');
    expect(ui.draw()).toContain('refresh');
    ui.held.clear();
    ui.key('r');
    await ui.ready();
    expect(ui.draw()).toContain('review move');
    ui.actions('review');
    await ui.arm();
    expect(ui.draw()).toContain('Move 1 chat');
    await ui.yes();
    expect(ui.history.chatsChanged).toHaveBeenCalledWith('move', ['one']);
    expect(ui.history.workflowsChanged).not.toHaveBeenCalled();
  });

  it('reviews a cross-page selection and restores a single workflow with no outputs in the picker', async () => {
    const ui = rig(renderer);
    seedFinishedRuns();
    ui.held.add('run-7');
    await ui.settings();
    ui.choose('workflow-history');
    await ui.ready();
    expect(ui.draw()).toContain('#run-8');
    expect(ui.draw()).toContain('#run-7');
    expect(ui.draw()).toContain('UTC');

    expect(ui.draw()).toContain('In use');
    expect(ui.draw()).toContain('n older');
    ui.key(' ');
    ui.key('n');
    await ui.ready();
    ui.key(' ');
    expect(ui.draw()).toContain('2 selected');
    ui.actions('review');
    await ui.ready();
    expect(ui.draw()).toContain('2 workflow runs');
    expect(ui.draw()).toContain('#run-8');
    expect(ui.draw()).toContain('#run-2');
    expect(ui.draw()).not.toContain('PRIVATE_OUTPUT');
    ui.enter();
    expect(ui.step().state.chordArmed).not.toBe(true);
    await ui.arm();
    expect(ui.draw()).toContain('Move 2 workflow runs');
    ui.esc();
    expect(ui.draw()).toContain('2 selected');
    ui.enter();
    await ui.arm();
    await ui.yes();
    expect(ui.history.workflowsChanged).toHaveBeenCalledWith('move', ['run-8', 'run-2']);
    expect(ui.draw()).toContain('Moved 2 workflow runs');
    ui.key('d');
    await ui.ready();
    expect(ui.draw()).toContain('Deleted workflow runs');
    ui.enter();
    await ui.arm();
    await ui.yes();
    expect(ui.history.workflowsChanged).toHaveBeenLastCalledWith('restore', ['run-8']);
    expect(ui.history.workflows.list('restore').rows.map((row) => row.id)).toEqual(['run-2']);
    expect(ui.history.chatsChanged).not.toHaveBeenCalled();
  });

  it('shows only summary identities, discloses expiry and recovers both kinds without touching their chat', async () => {
    const ui = rig(renderer);
    seed('parent', 'Chat name');
    const summary = {
      status: 'completed',
      startedAt: 2,
      endedAt: 3,
      elapsedMs: 1,
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
    } as const;
    recordWorkerActivity(client.db, 'parent', {
      worker: {
        ...summary,
        id: 'agent-one',
        name: 'Review',
        agentId: 'reviewer',
        source: 'ephemeral',
        task: 'PRIVATE_TASK',
        pendingMessages: 0,
        resultAvailable: true,
      },
      result: 'PRIVATE_REPORT',
    });
    recordInlineActivity(client.db, 'parent', {
      ...summary,
      id: 'wf-one',
      workflowId: 'inline-review',
      summary: [{ nodeId: 'review', status: 'completed' }],
      outputs: { review: 'PRIVATE_OUTPUT' },
    });
    await ui.settings();
    ui.choose('activity-history');
    await ui.ready();
    expect(ui.draw()).toContain('reviewer');
    expect(ui.draw()).toContain('inline-review');
    expect(ui.draw()).toContain('#' + activityReference('worker', 'agent-one'));
    expect(ui.draw()).toContain('#' + activityReference('inline_workflow', 'wf-one'));
    expect(ui.draw()).not.toContain('PRIVATE_');
    ui.actions('all');
    await ui.ready();
    expect(ui.draw()).toContain('32 summaries');
    expect(JSON.stringify(ui.step().state.content)).not.toContain('PRIVATE_');
    await ui.arm();
    expect(ui.draw()).toContain('32 summaries');
    await ui.yes();
    expect(ui.draw()).toContain('Moved 2 summaries');
    ui.key('d');
    await ui.ready();
    ui.actions('page');
    ui.enter();
    await ui.arm();
    await ui.yes();
    expect(ui.draw()).toContain('Restored 2 summaries');
    expect(ui.history.activity.list('move').rows).toHaveLength(2);
    expect(ui.store.list('move').rows[0]?.title).toBe('Chat name');
    expect(ui.history.chatsChanged).not.toHaveBeenCalled();
    expect(ui.history.workflowsChanged).not.toHaveBeenCalled();
  });
});

describe.each(['alt', 'inline'] as const)('history tasks · %s', (renderer) => {
  it.each([
    ['delete chats', 'chat-history'],
    ['remove chat', 'chat-history'],
    ['agent runs', 'activity-history'],
    ['agent history', 'activity-history'],
    ['workflow history', 'workflow-history'],
    ['workflow runs', 'workflow-history'],
  ] as const)('finds %s and focuses its owner', async (query, target) => {
    const ui = rig(renderer);
    await ui.settings('/settings');
    ui.key('/');
    ui.key(query);
    expect(ui.rows().highlighted).toBe(target);
    ui.enter();
    expect(ui.rows().highlighted).toBe(target);
    ui.esc();
  });
  it('identifies members with incomplete accounting and keeps the rest selected for a fresh review', async () => {
    seedFinishedRuns();
    const ui = rig(renderer);
    vi.spyOn(ui.history.workflows, 'prepare').mockRejectedValueOnce(
      new HistoryArchiveError('unsettled', undefined, [1]),
    );
    await ui.settings();
    ui.choose('workflow-history');
    await ui.ready();
    ui.key(' ');
    ui.key('', DOWN);
    ui.key(' ');
    ui.enter();
    await ui.ready();
    expect(ui.draw()).toContain('#run-7');
    expect(ui.draw()).toContain('1 still selected');
    expect(ui.history.changed).not.toHaveBeenCalled();
    ui.key('r');
    await ui.ready();
    expect(ui.draw()).toContain('1 selected');
    ui.enter();
    await ui.arm();
    await ui.yes();
    expect(ui.history.workflowsChanged).toHaveBeenCalledWith('move', ['run-8']);
  });
});

describe.each(['alt', 'inline'] as const)(
  'maintenance identity and availability · %s',
  (renderer) => {
    it('distinguishes shared UUID prefixes on one page and across pages in both directions', async () => {
      const ids = [
        '10234567-abcd-4321-9456-012345678910',
        '10234567-ff00-4111-8222-bbbbbbbbbbbb',
        '10234567-ffee-4111-8222-abcdef678910',
      ] as const;
      seedFinishedRuns(
        new Map([
          [8, ids[0]],
          [7, ids[1]],
          [2, ids[2]],
        ]),
      );
      const ui = rig(renderer);
      await ui.settings();
      ui.choose('workflow-history');
      await ui.ready();
      expect(ui.draw()).toContain(ids[0]);
      ui.key(' ');
      ui.key('', DOWN);
      expect(ui.draw()).toContain(ids[1]);
      ui.key(' ');
      ui.key('n');
      await ui.ready();
      expect(ui.draw()).toContain(ids[2]);
      ui.key(' ');
      ui.enter();
      await ui.ready();
      const review = JSON.stringify(ui.step().state.content);
      for (const id of ids) expect(review).toContain(id);
      await ui.arm();
      await ui.yes();
      expect(
        ui.history.workflows
          .list('restore')
          .rows.map((row) => row.id)
          .sort(),
      ).toEqual([...ids].sort());
      ui.key('d');
      await ui.ready();
      ui.actions('all');
      await ui.arm();
      await ui.yes();
      expect(ui.history.workflows.list('restore').rows).toHaveLength(0);
    });
    it('explains an unverified Activity record with its parent, start time and refresh key', async () => {
      seed('parent');
      client.sqlite
        .prepare(
          "INSERT INTO session_activity(id,session_id,kind,ref_id,status,payload_json,created_at,updated_at) VALUES(?,?,'worker','job','completed','{}',1,2)",
        )
        .run('bad', 'parent');
      const ui = rig(renderer);
      await ui.settings();
      ui.choose('activity-history');
      await ui.ready();
      for (const expected of [
        'Unverified',
        'Saved summary could not be verified',
        'Chat #' + chatReference('parent'),
        'UTC',
        'refresh',
      ])
        expect(ui.draw()).toContain(expected);
      ui.key(' ');
      expect(ui.draw()).toContain('0 selected');
      ui.key('r');
      await ui.ready();
      expect(ui.draw()).toContain('Unverified');
    });
  },
);

it.each(['primary', 'title'])(
  'prevents archive and restore across changes to a %s writer',
  async (kind) => {
    const root = join(home, '.relavium');
    mkdirSync(root, { mode: 0o700 });
    seed('claimed');
    seed('free');
    const archive = createHistoryArchiveStore(client.db, cwd, {
      uuid: randomUUID,
      now: () => Date.parse(time),
      heldRuns: () => new Set(),
      writerHeld: (id) => sessionWriterHeld(root, id),
    });
    const claim = () => {
      const release = claimSessionWriter(root, 'claimed');
      if (kind === 'primary') return release;
      try {
        return claimTitleWriter(root, 'claimed');
      } finally {
        release();
      }
    };
    const all = await archive.prepare();
    const release = claim();
    const partial = await (async () => {
      try {
        expect(() => all.publish()).toThrow('maintenance was refused');
        const fewer = await archive.prepare();
        expect(fewer).toMatchObject({ sessionCount: 1, excluded: 1 });
        return fewer;
      } finally {
        release();
      }
    })();
    expect(() => partial.publish()).toThrow('maintenance was refused');
    const saved = (await archive.prepare()).publish().archive;
    const finish = claim();
    try {
      expect(() => archive.restore(saved)).toThrow('maintenance was refused');
    } finally {
      finish();
    }
    expect(archive.restore(saved).archive).toEqual(saved);
  },
);

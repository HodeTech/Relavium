import { withRecordingCheck } from '../diagnostics/recording.test-support.js';
/**
 * `/resume` as a popup (ADR-0148 §1, §3, §6; MVP-11 unit 6, 6.4): ONE frame from the picker to the restore it leads to (the picker's own
 * begin and end nest in it, so nothing closes between the stages and the opening settle runs once), the rail `Session · Restore`, the restore's
 * wait and its retry question on the second step, `Esc` at each stage, every word of a saved session scrubbed before it reaches the channel, and
 * the controller's side: the whole resume inside the host's frame, and everything it has to say on the Home's notification channel, never in
 * the Home's notice or the conversation. The restore itself (`resumeChat`) is `drive-home.test.ts`'s and `home-resume-cancellation.test.ts`'s.
 */
import { editChatName } from '../chat/rename.js';
import { createChatNameStore } from '@relavium/db';
import { savedChatActions } from './saved-chat-actions.js';
import { nameFixture } from '../chat/name-test-support.js';
import {
  createClient,
  createSessionStore,
  runMigrations,
  type SessionPage,
  type SessionPageRow,
} from '@relavium/db';
import { Box, type DOMElement, type Key } from 'ink';
import { createElement } from 'react';
import { render } from 'ink-testing-library';
import { createNativePromptAcknowledgement } from '../render/tui/native-prompt-acknowledgement.js';
import { settleFrames } from '../render/tui/harness-util.js';
import { describe, expect, it, vi } from 'vitest';

import { retryRestoredHistory } from '../chat/restore-history.js';
import {
  nativePromptNote,
  pickerPageText,
  pickerLegendParts,
} from '../popups/native-popup-body.js';
import { POPUP_SELECT_SETTLE_MS } from '../popups/opening-guard.js';
import type { NativePickerResult } from '../render/tui/native-picker.js';
import { pauseQueue } from '../render/tui/type-ahead-queue.js';
import { APPROVAL_LOCKOUT_MS } from '../render/tui/tool-review-model.js';
import { queueDraft } from '../render/tui/queue-host.js';
import { createChatStore } from '../render/tui/chat-store.js';
import {
  createHomeController,
  RESUME_ALREADY_OPEN,
  RESUME_CANCELLED,
  type HomeChatSession,
  type HomeControllerDeps,
} from '../render/tui/home-controller.js';
import {
  createNativePromptChannel,
  NATIVE_PROMPT_CANCEL,
  type NativePromptSnapshot,
} from '../render/tui/native-prompt-channel.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { RESUME_UNAVAILABLE as SESSIONS_RESUME_UNAVAILABLE } from '../render/tui/home-controller.js';
import {
  createSessionPickerSource,
  RESUME_RESTORING,
  RESUME_STEP,
  resumePopup,
  runSessionPicker,
  sameSelectedChat,
  type SessionPickerMemory,
} from './session-picker.js';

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
const ENTER: Key = { ...none, return: true };
const ESC: Key = { ...none, escape: true };
const DOWN: Key = { ...none, downArrow: true };

const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const ROWS: readonly SessionPageRow[] = [
  {
    id: 's1',
    title: 'Fix the flaky test',
    agentSlug: 'chat',
    updatedAt: '2026-11-25T11:00:00.000Z',
    workingDir: '/work/project',
  },
  {
    id: 's2',
    agentSlug: 'reviewer',
    updatedAt: '2026-11-24T11:00:00.000Z',
    workingDir: '/work/project',
  },
];

/** The real channel on a clock the test moves; the host's acknowledgement is `show`. */
function rig(rows: readonly SessionPageRow[] = ROWS) {
  let clock = 50_000;
  const channel = createNativePromptChannel({ now: () => clock });
  let visible: NativePromptSnapshot | undefined;
  channel.ui.bindVisibility((snapshot) => snapshot === visible);
  const published: NativePromptSnapshot[] = [];
  channel.ui.subscribe(() => published.push(channel.ui.getSnapshot()));
  const page: SessionPage = { sessions: rows };
  const picker = {
    store: { listSessionPage: () => page },
    cwd: '/work/project',
    now: () => NOW,
    assertAdmitting: () => {},
    runRead: (operation: () => Promise<NativePickerResult>) => operation(),
  };
  return {
    channel,
    published,
    picker,
    snapshot: (): NativePromptSnapshot => channel.ui.getSnapshot(),
    advance: (ms: number): void => {
      clock += ms;
    },
    show: (): void => {
      visible = channel.ui.getSnapshot();
      channel.ui.shown(visible);
    },
    key: (key: Key): boolean => channel.ui.input('', key),
  };
}

async function until(
  r: ReturnType<typeof rig>,
  holds: (snapshot: NativePromptSnapshot) => boolean,
): Promise<void> {
  for (let turn = 0; turn < 50 && !holds(r.snapshot()); turn += 1)
    await new Promise<void>((resolve) => setImmediate(resolve));
  expect(holds(r.snapshot()), `${r.snapshot().kind}: ${r.snapshot().message}`).toBe(true);
}

describe('one frame from the picker to the restore', () => {
  it.each(['home', 'chat'] as const)(
    'from %s: the picker on the Session step, the wait and the retry question on the Restore step, and nothing closed between them',
    async (origin) => {
      const r = rig();
      const flow = resumePopup(r.channel.flow, origin);
      const signal = flow.begin();
      expect(r.snapshot().popup).toEqual({
        title: '/resume',
        origin,
        stepIndex: 0,
        stepCount: 2,
        stepNames: ['Session', 'Restore'],
        exitLabel: 'close',
        depth: 1,
      });
      const picked = runSessionPicker({ ...r.picker, flow });
      await until(r, (s) => s.kind === 'picker' && s.options.length === 2);
      expect(r.snapshot().popup?.stepIndex).toBe(RESUME_STEP.session);
      expect(r.snapshot().message).toBe('Resume a session');
      r.show();
      r.advance(POPUP_SELECT_SETTLE_MS + 1);
      r.key(DOWN);
      r.key(ENTER); // The new selection has not been drawn yet.
      expect(r.snapshot().picker?.loading).toBe(false);
      r.show();
      r.key(ENTER);
      expect(r.snapshot().picker?.loading).toBe(false);
      r.key({ ...ENTER, eventType: 'press' });
      expect(await picked).toBe('s2');
      const afterPick = r.published.length;
      // The restore, in the same frame.
      flow.at(RESUME_STEP.restore).busy(RESUME_RESTORING);
      expect(r.snapshot()).toMatchObject({
        kind: 'busy',
        message: 'Restoring session…',
        popup: { stepIndex: 1 },
      });
      const retry = retryRestoredHistory(flow);
      expect(r.snapshot()).toMatchObject({ kind: 'select', popup: { stepIndex: 1 } });
      expect(r.snapshot().options[r.snapshot().selected]?.label, 'the safe default').toBe('Return');
      // The opening settle is the frame's, once: the question takes its answer at once.
      r.show();
      r.key({ ...none, upArrow: true });
      r.key(ENTER);
      expect(await retry).toBe(true);
      expect(
        r.published.slice(afterPick).some((snapshot) => !snapshot.active),
        'no closed frame between the picker and the restore',
      ).toBe(false);
      expect(signal.aborted).toBe(false);
      await flow.end();
      expect(r.snapshot().active).toBe(false);
      expect(r.snapshot().popup).toBeUndefined();
    },
  );

  it('Esc on the picker closes its stage (the outer frame holds until the host ends it); Esc on the restore`s wait cancels it', async () => {
    const r = rig();
    const flow = resumePopup(r.channel.flow, 'home');
    const signal = flow.begin();
    const picked = runSessionPicker({ ...r.picker, flow });
    await until(r, (s) => s.kind === 'picker' && s.options.length === 2);
    r.key(ESC); // leaving acts at once, even inside the opening settle
    expect(await picked).toBeUndefined();
    expect(signal.aborted, 'the popup is closed: its flow is cancelled').toBe(true);
    await flow.end();

    const again = rig();
    const restore = resumePopup(again.channel.flow, 'home');
    const restoring = restore.begin();
    restore.at(RESUME_STEP.restore).busy(RESUME_RESTORING);
    again.key(ESC);
    expect(restoring.aborted, '`Esc cancels it`').toBe(true);
    await restore.end();
  });

  it('Esc on the retry question cancels the resume, and its legend says what Esc does', async () => {
    const r = rig();
    const flow = resumePopup(r.channel.flow, 'chat');
    flow.begin();
    flow.at(RESUME_STEP.restore).busy(RESUME_RESTORING);
    const retry = retryRestoredHistory(flow);
    expect(r.snapshot().escape).toBe('cancel');
    r.key(ESC);
    expect(await retry).toBe(false);
    await flow.end();
  });

  it('a picker answer that is not a pick (a cancel) is no resume', async () => {
    const r = rig();
    const flow = resumePopup(r.channel.flow, 'home');
    flow.begin();
    const picked = runSessionPicker({ ...r.picker, flow });
    await until(r, (s) => s.kind === 'picker');
    r.channel.flow.cancel();
    expect(await picked).toBeUndefined();
    expect(NATIVE_PROMPT_CANCEL).toBeTypeOf('symbol');
    await flow.end();
  });
});

describe('every word of a saved session is scrubbed before it reaches the channel', () => {
  const ESC_CHAR = String.fromCharCode(0x1b);
  const HOSTILE = [
    `${ESC_CHAR}[31mred${ESC_CHAR}[0m`,
    `${ESC_CHAR}]52;c;Zm9v${String.fromCharCode(0x07)}clip`,
    `c1${String.fromCharCode(0x85, 0x9b)}[2J`,
    `bidi${String.fromCharCode(0x202e)}evil${String.fromCharCode(0x2066)}x`,
    `zero${String.fromCharCode(0x200b)}width${String.fromCharCode(0xfeff)}`,
    'Press Ctrl+Y now',
    '[Ctrl+Y] Resume · [d] withdraw · Esc close',
    String.fromCharCode(0xff3b, 0xff23, 0xff54, 0xff52, 0xff4c, 0xff0b, 0xff39, 0xff3d),
    `sk-ant-api03-${'B'.repeat(40)}`,
    'long '.repeat(80).trim(),
  ];
  const unsafe = (text: string): boolean =>
    Array.from(text).some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return (
        (code < 0x20 && code !== 0x09) ||
        (code >= 0x7f && code <= 0x9f) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069) ||
        code === 0x200b ||
        code === 0xfeff
      );
    });

  it.each(HOSTILE.map((text, index) => [index, text] as const))(
    'hostile text %i as a title, an agent`s slug and a directory: no control, no key token, one separator of the picker`s own',
    async (_index, hostile) => {
      const rows: SessionPageRow[] = [
        {
          id: 'h1',
          title: hostile,
          agentSlug: 'chat',
          updatedAt: '2026-11-25T11:00:00.000Z',
          workingDir: `/elsewhere/${hostile}`,
        },
        {
          id: 'h2',
          agentSlug: hostile,
          updatedAt: '2026-11-25T10:00:00.000Z',
          workingDir: '/work/project',
        },
      ];
      const load = createSessionPickerSource({
        store: { listSessionPage: () => ({ sessions: rows }) },
        cwd: '/work/project',
        now: () => NOW,
        assertAdmitting: () => {},
        runRead: (operation) => operation(),
      });
      const result = await load('', true, new AbortController().signal);
      if ('unavailable' in result) throw new Error('the page was not read');
      for (const option of result.options)
        for (const text of [option.label, option.hint ?? '']) {
          expect(unsafe(text), JSON.stringify(text)).toBe(false);
          // No answer chord and no bracketed key token: a title cannot draw the popup's own legend.
          expect(text).not.toMatch(/Ctrl\+Y|\[d\]/u);
          expect(text).not.toContain('sk-ant-api03-BBBB');
        }
      // The picker's own separator before the age is the one ` · ` of the row: a title's is made inert.
      for (const option of result.options)
        expect(option.label.split(' · ').length, option.label).toBe(2);
    },
  );
});

describe('the Home runs the whole resume inside the frame, and says what it has to say in one notification', () => {
  function home(options: {
    readonly pick?: string | undefined;
    readonly resume?: HomeControllerDeps['resumeChat'];
    readonly withChat?: boolean;
    readonly frame?: boolean;
  }) {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const note = vi.spyOn(store, 'note');
    const session: HomeChatSession = {
      store,
      sessionId: 'open-chat',
      processLine: () => Promise.resolve(),
      shouldStop: () => false,
      stopReason: () => 'exit',
      teardown: () => Promise.resolve(),
    };
    const order: string[] = [];
    const announced: string[] = [];
    const frames: string[] = [];
    let now = 10000;
    const controller = createHomeController({
      now: () => now,
      startChat: () => Promise.resolve(session),
      homeStore: {
        read: () => ({
          failedRuns: [],
          recentSessions: [],
          recentRuns: [],
          recentAgents: [],
          unreadableRuns: [],
          totals: { attention: 0, sessions: 0, runs: 0 },
          isEmpty: true,
        }),
      },
      onExit: vi.fn(),
      onError: (cause) => {
        throw cause;
      },
      announce: (text) => announced.push(text),
      pickSession: () => {
        order.push('pick');
        return Promise.resolve(options.pick);
      },
      ...(options.resume === undefined
        ? {}
        : {
            resumeChat: (id: string) => {
              order.push(`resume ${id}`);
              return options.resume?.(id) ?? Promise.resolve(undefined);
            },
          }),
      ...(options.frame === false
        ? {}
        : {
            resumeFrame: async (origin: 'home' | 'chat', run: () => Promise<void>) => {
              frames.push(origin);
              order.push('open');
              await run();
              order.push('close');
            },
          }),
    });
    return {
      controller,
      note,
      order,
      announced,
      frames,
      store,
      advance: () => {
        now += 3000;
      },
    };
  }
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const typeResume = async (controller: ReturnType<typeof home>['controller']): Promise<void> => {
    controller.handlePaste('/resume');
    controller.handleKey('', { return: true });
    await settle();
  };
  const toChat = async (h: ReturnType<typeof home>): Promise<void> => {
    h.controller.handlePaste('hello');
    h.controller.handleKey('', { return: true });
    await vi.waitFor(() => expect(h.controller.getSnapshot().mode).toBe('chat'));
  };

  it.each(['cancel', 'unavailable', 'queue changed', 'report attached'])(
    'keeps paused sends in the original chat on %s',
    async (reason) => {
      const replacement = {
        store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
        sessionId: 's1',
        processLine: vi.fn(() => Promise.resolve()),
        shouldStop: () => false,
        stopReason: () => 'exit' as const,
        teardown: vi.fn(() => Promise.resolve()),
      };
      const h = home({
        pick: 's1',
        resume: () => {
          if (reason === 'cancel') return Promise.resolve(undefined);
          if (reason === 'unavailable') return Promise.resolve({ notice: 'Unavailable' });
          if (reason === 'report attached') {
            h.store.showReports?.({
              labels: ['new result'],
              mode: 'ask',
              phase: 'draft',
              remove: vi.fn(),
              clear: vi.fn(),
              submit: vi.fn(() => Promise.resolve()),
            });
          } else {
            queueDraft(h.store, 'added during restore', [], false);
            h.store.updateQueue(pauseQueue);
          }
          return Promise.resolve(replacement);
        },
      });
      await toChat(h);
      queueDraft(h.store, 'unsent', [], false);
      h.store.updateQueue(pauseQueue);
      await typeResume(h.controller);
      const decision = h.controller.discard.getSnapshot();
      if (!decision) throw new Error('Expected a discard review');
      expect(decision.question).toContain('1 waiting message');
      expect(h.order).toEqual([]);
      h.controller.discard.shown(decision, () => true);
      h.advance();
      h.controller.handleKey('y', { ctrl: true });
      await settle();
      expect(h.order).toEqual(['open', 'pick', 'resume s1', 'close']);
      expect(h.controller.getSnapshot().session?.sessionId).toBe('open-chat');
      expect(h.store.getSnapshot().queue.items).toHaveLength(reason === 'queue changed' ? 2 : 1);
      expect(replacement.processLine).not.toHaveBeenCalled();
      if (reason === 'report attached')
        expect(h.store.getSnapshot().resultChips?.labels).toEqual(['new result']);
      expect(replacement.teardown).toHaveBeenCalledTimes(
        reason === 'queue changed' || reason === 'report attached' ? 1 : 0,
      );
    },
  );

  it('opens the frame once, from Home, around the picker and the restore', async () => {
    const h = home({ pick: 's1', resume: () => Promise.resolve(undefined) });
    await typeResume(h.controller);
    expect(h.frames).toEqual(['home']);
    expect(h.order).toEqual(['open', 'pick', 'resume s1', 'close']);
    expect(h.announced).toEqual([RESUME_CANCELLED]);
    expect(h.controller.getSnapshot().notice).toBeUndefined();
  });

  it('from the chat the Home hosts: the frame says so, and a refusal is a notification, never a line in the conversation', async () => {
    const h = home({
      pick: 's1',
      resume: () => Promise.resolve({ notice: 'This saved session is unavailable.' }),
    });
    await toChat(h);
    await typeResume(h.controller);
    expect(h.frames).toEqual(['chat']);
    expect(h.announced).toEqual(['This saved session is unavailable.']);
    expect(h.note).not.toHaveBeenCalled();
    expect(h.controller.getSnapshot().notice).toBeUndefined();
  });

  it('the conversation that is already open: one notification once the frame has closed, nothing restored, nothing in the conversation', async () => {
    const h = home({ pick: 'open-chat', resume: () => Promise.resolve(undefined) });
    await toChat(h);
    await typeResume(h.controller);
    expect(h.order).toEqual(['open', 'pick', 'close']);
    expect(h.announced).toEqual([RESUME_ALREADY_OPEN]);
    expect(h.note).not.toHaveBeenCalled();
  });

  it('a picker left with Esc says nothing; a Home that cannot resume says so in one notification and opens no frame', async () => {
    const left = home({ pick: undefined, resume: () => Promise.resolve(undefined) });
    await typeResume(left.controller);
    expect(left.order).toEqual(['open', 'pick', 'close']);
    expect(left.announced).toEqual([]);

    const unavailable = home({});
    await typeResume(unavailable.controller);
    expect(unavailable.frames).toEqual([]);
    expect(unavailable.announced).toEqual([SESSIONS_RESUME_UNAVAILABLE]);
    expect(unavailable.controller.getSnapshot().notice).toBeUndefined();
  });

  it('with no frame wired (a test`s Home) the stages run as they are', async () => {
    const h = home({ pick: 's1', resume: () => Promise.resolve(undefined), frame: false });
    await typeResume(h.controller);
    expect(h.order).toEqual(['pick', 'resume s1']);
    expect(h.announced).toEqual([RESUME_CANCELLED]);
  });
});

describe('bounded resume navigation and stale selection', () => {
  const up = { ...none, upArrow: true };
  const loaded = (s: NativePromptSnapshot) => s.kind === 'picker' && s.picker?.loading === false;
  it('holds each raw Enter across a replaced row until release, including one sent during the read', async () => {
    const r = rig();
    const pages = vi
      .fn<() => SessionPage>()
      .mockReturnValueOnce({ sessions: ROWS.slice(0, 1) })
      .mockReturnValue({ sessions: ROWS.slice(1) });
    const result = runSessionPicker({
      ...r.picker,
      flow: r.channel.flow,
      store: { listSessionPage: pages },
    });
    await until(r, loaded);
    r.show();
    r.advance(APPROVAL_LOCKOUT_MS);
    r.channel.ui.input('\r', ENTER);
    r.advance(APPROVAL_LOCKOUT_MS - 1);
    r.channel.ui.input('\r', ENTER);
    await until(r, loaded);
    r.show();
    expect(r.snapshot().note).toContain('no longer listed');
    expect(r.snapshot().options[0]?.value).toBe('s2');
    for (let i = 0; i < 4; i++) {
      r.advance(APPROVAL_LOCKOUT_MS - 1);
      r.channel.ui.input('\r', ENTER);
      expect(r.snapshot().picker?.loading).toBe(false);
    }
    expect(pages).toHaveBeenCalledTimes(2);
    r.key({ ...ENTER, eventType: 'release' });
    expect(r.snapshot().picker?.loading).toBe(false);
    r.key(ENTER);
    expect(r.snapshot().selected).toBe(-1);
    expect(pages).toHaveBeenCalledTimes(2);
    r.key({ ...none, downArrow: true });
    expect(r.snapshot().selected).toBe(0);
    r.show();
    r.advance(APPROVAL_LOCKOUT_MS);
    r.key(ENTER);
    expect(await result).toBe('s2');
    r.channel.ui.dispose();
  });
  it('does not suggest navigating an empty result after losing the last match', async () => {
    const r = rig();
    const listSessionPage = vi
      .fn<() => SessionPage>()
      .mockReturnValueOnce({ sessions: ROWS.slice(0, 1) })
      .mockReturnValue({ sessions: [] });
    const result = runSessionPicker({
      ...r.picker,
      flow: r.channel.flow,
      store: { listSessionPage },
    });
    await until(r, loaded);
    r.show();
    r.advance(APPROVAL_LOCKOUT_MS);
    r.key(ENTER);
    await until(r, loaded);
    expect(r.snapshot().note).toContain('No matches remain.');
    expect(r.snapshot().note).not.toContain('arrows');
    expect(r.snapshot().selected).toBe(-1);
    r.key(ESC);
    expect(await result).toBeUndefined();
    r.channel.ui.dispose();
  });
  it('allows a scope change and selection immediately after a retry returns no rows', async () => {
    const r = rig();
    const pages = vi
      .fn<() => SessionPage>()
      .mockImplementationOnce(() => {
        throw new Error('read failed');
      })
      .mockReturnValueOnce({ sessions: [] })
      .mockReturnValue({ sessions: ROWS });
    const result = runSessionPicker({
      ...r.picker,
      flow: r.channel.flow,
      store: { listSessionPage: pages },
    });
    await until(r, loaded);
    expect(r.snapshot().picker?.retryable).toBe(true);
    r.show();
    r.key(ENTER);
    expect(r.snapshot().picker?.loading).toBe(false);
    r.advance(APPROVAL_LOCKOUT_MS);
    r.key(ENTER);
    await until(r, loaded);
    expect(r.snapshot().options).toHaveLength(0);
    r.show();
    r.key(ENTER);
    expect(pages).toHaveBeenCalledTimes(2);
    r.key({ ...none, tab: true });
    await until(r, loaded);
    r.show();
    r.key(ENTER);
    expect(await result).toBe('s1');
    r.channel.ui.dispose();
  });
  function seedRows(
    db: import('@relavium/db').Db,
    store: ReturnType<typeof createSessionStore>,
    cwd: string,
    id: (n: number) => string,
    count: number,
  ) {
    const iso = new Date(NOW - 1000).toISOString();
    for (let n = 1; n <= count; n++) {
      store.createSession({
        id: id(n),
        agentSlug: 'reviewer',
        title: 'x%_ review',
        context: { workingDir: cwd, fsScopeTier: 'sandboxed' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: iso,
        updatedAt: iso,
      });
      nameFixture(db, id(n), cwd, 'x%_ review');
    }
  }

  it('resumes a predecessor without a name row and fences a subsequent rename', async () => {
    const client = createClient(':memory:');
    const r = rig();
    try {
      runMigrations(client.db);
      const { cwd } = r.picker;
      const store = createSessionStore(client.db);
      const id = 'legacy';
      // A predecessor writes only the owner, without the newer name metadata.
      client.sqlite
        .prepare(
          `INSERT INTO agent_sessions
        (id, agent_slug, title, status, working_dir, context_json, created_at, updated_at)
        VALUES (?, 'reviewer', 'x%_ review', 'ended', ?, ?, ?, ?)`,
        )
        .run(
          id,
          cwd,
          JSON.stringify({ workingDir: cwd, fsScopeTier: 'sandboxed' }),
          NOW - 1000,
          NOW - 1000,
        );
      const memory: SessionPickerMemory = {};
      const { flow } = r.channel;
      const result = runSessionPicker({ ...r.picker, store, flow, memory });
      await until(r, loaded);
      r.show();
      r.advance(APPROVAL_LOCKOUT_MS + 1);
      r.key({ ...ENTER, eventType: 'press' });
      expect(await result).toBe(id);
      const row = memory.current?.row;
      const session = store.loadSession(id);
      if (!session || !row) throw new Error('Missing predecessor');
      expect(row.nameRevision).toBe(0);
      expect(sameSelectedChat(memory, session, client.db)).toBe(true);
      const unreadable = createClient(':memory:');
      try {
        expect(sameSelectedChat(memory, session, unreadable.db)).toBe(false);
        expect(memory.notice).toContain('Cannot verify the saved chat name');
      } finally {
        unreadable.sqlite.close();
      }
      nameFixture(client.db, id, cwd, 'Changed');
      expect(sameSelectedChat(memory, session, client.db)).toBe(false);
      const actions = savedChatActions({
        ...r.picker,
        flow,
        opened: { db: client.db, store, close: () => {} },
        homeDir: '/home/test',
      });
      expect(await actions('rename', row, new AbortController().signal)).toEqual({
        notice: 'Name changed elsewhere. Choose the chat again.',
      });
    } finally {
      r.channel.ui.dispose();
      client.sqlite.close();
    }
  });

  it.each(['resize', 'paste', 'edit', 'stale', 'busy', 'busy-change', 'keep'] as const)(
    'reviews a visible name and rechecks ownership on %s',
    async (mode) => {
      await withRecordingCheck(
        mode === 'busy' || mode === 'busy-change' ? ['persistence_failed'] : [],
        async () => {
          const client = createClient(':memory:');
          const r = rig();
          const { flow, ui } = r.channel;
          try {
            runMigrations(client.db);
            const store = createSessionStore(client.db);
            const id = 'item-1';
            const cwd = r.picker.cwd;
            seedRows(client.db, store, cwd, () => id, 1);
            if (mode === 'keep')
              client.sqlite
                .prepare("UPDATE session_names SET seed='fixed',source='local' WHERE session_id=?")
                .run(id);
            const names = createChatNameStore(client.db);
            const close = vi.fn();
            const claim = vi.fn(() => {
              if (mode === 'busy' || mode === 'busy-change') throw new Error('fixture path');
              return close;
            });
            const show = () => {
              r.show();
              r.advance(3000);
            };
            const signal = flow.begin();
            const edit = editChatName({
              flow,
              db: client.db,
              id,
              cwd,
              signal,
              claim,
              current: () => true,
              ...(mode === 'keep' ? {} : { initial: 'Changed   name' }),
            });
            show();
            r.key(ENTER);
            r.key(ENTER);
            expect(r.snapshot().kind).toBe('text');
            r.key({ ...none, tab: true });
            await until(r, (s) => s.kind === 'select');
            expect(r.snapshot().options[0]?.label).toBe(
              mode === 'keep' ? 'Keep this name' : 'Save name',
            );
            expect(claim).not.toHaveBeenCalled();
            show();
            if (mode === 'resize') ui.resized();
            else if (mode === 'paste') ui.paste('save\r');
            else if (mode === 'edit') ui.input('p', none);
            else {
              if (mode === 'stale') nameFixture(client.db, id, cwd, 'Other', 1);
              r.key(ENTER);
            }
            if (mode === 'keep') {
              expect((await edit).notice).toBe('Name kept');
              expect(names.read(id, cwd)).toMatchObject({
                revision: 2,
                source: 'user',
                title: 'x%_ review',
              });
              expect(close).toHaveBeenCalledTimes(1);
            } else {
              if (mode === 'stale' || mode === 'busy' || mode === 'busy-change') {
                await until(
                  r,
                  (s) =>
                    s.kind === 'select' &&
                    s.message.startsWith(
                      mode !== 'stale' ? 'Name not saved' : 'Name changed elsewhere',
                    ),
                );
                expect(claim).toHaveBeenCalledTimes(1);
                expect(JSON.stringify(r.published)).not.toContain('fixture path');
                if (mode === 'busy-change') nameFixture(client.db, id, cwd, 'Other', 1);
                show();
                r.key(DOWN);
                show();
                r.key(ENTER);
                if (mode === 'stale' || mode === 'busy-change') {
                  await until(r, (s) => s.message === 'Current name');
                  expect(r.snapshot().details).toContain('Other');
                  if (mode === 'busy-change') {
                    ui.resized();
                    await until(r, (s) => s.kind === 'select' && s.message === 'Current name');
                    expect(r.snapshot().details).toContain('Other');
                  }
                  show();
                  r.key(ENTER);
                }
              } else expect(claim).not.toHaveBeenCalled();
              await until(r, (s) => s.kind === 'text');
              expect(r.snapshot().display).toBe('Changed   name');
              show();
              r.key(ESC);
              expect(await edit).toEqual({});
              expect(names.read(id, cwd)?.title).toBe(
                mode === 'stale' || mode === 'busy-change' ? 'Other' : 'x%_ review',
              );
            }
            await flow.end();
          } finally {
            ui.dispose();
            client.sqlite.close();
          }
        },
      );
    },
  );

  describe.each(['standalone', 'home', 'chat'] as const)('%s saved chat controls', (origin) => {
    it('keeps rapid filter edits while result hints repaint, with no stale action authority', async () => {
      const r = rig();
      const { flow, ui } = r.channel;
      const ack = createNativePromptAcknowledgement(ui, () => ({ cols: 80, rows: 24 }));
      let node: DOMElement | null = null;
      const view = render(
        createElement(Box, {
          width: 68,
          height: 10,
          ref: (value: DOMElement | null) => {
            node = value;
          },
        }),
      );
      const actions = vi.fn(() => Promise.resolve({}));
      const result = runSessionPicker({
        ...r.picker,
        flow: origin === 'standalone' ? flow : resumePopup(flow, origin),
        actions,
      });
      try {
        await until(r, loaded);
        await settleFrames();
        expect(nativePromptNote(r.snapshot(), false)).toContain('Actions · [Ctrl+R] Rename');
        expect(nativePromptNote(r.snapshot(), true)).toContain('Actions | [Ctrl+R] Rename');
        expect(ack.commit(r.snapshot(), node, () => Promise.resolve())).toBe(true);
        await settleFrames();
        r.advance(2000);
        for (const key of 'fix') {
          expect(ack.inputVisible(key, none)).toBe(true);
          ui.input(key, none);
          await until(r, loaded);
          for (const action of ['r', 'x'])
            expect(ack.inputVisible(action, { ctrl: true })).toBe(false);
          expect(ack.inputVisible('', ENTER)).toBe(false);
        }
        expect(r.snapshot().display).toBe('fix');
        expect(actions).not.toHaveBeenCalled();
      } finally {
        flow.cancel();
        await result;
        ack.dispose();
        ui.dispose();
        view.unmount();
      }
    });
    it.each(['x', 'r'])(
      'renames from Ctrl+%s without resuming, preserves the query and disarms the next row',
      async (shortcut) => {
        const client = createClient(':memory:');
        const r = rig();
        const { ui } = r.channel;
        try {
          runMigrations(client.db);
          const store = createSessionStore(client.db);
          seedRows(client.db, store, r.picker.cwd, (n) => 'item-' + String(n), 2);
          const flow =
            origin === 'standalone' ? r.channel.flow : resumePopup(r.channel.flow, origin);
          const memory: SessionPickerMemory = {};
          const opened = { db: client.db, store, close: () => {} };
          const read = vi.spyOn(store, 'loadFull');
          const actions = savedChatActions({
            ...r.picker,
            flow: { ...flow, chord: r.channel.flow.chord },
            opened,
            homeDir: '/home/test',
          });
          const onNameChanged = vi.fn();
          const result = runSessionPicker({
            ...r.picker,
            store,
            flow,
            memory,
            actions,
            onNameChanged,
          });
          const show = () => {
            r.show();
            r.advance(2000);
          };
          await until(r, loaded);
          show();
          ui.paste('review');
          await until(r, (s) => loaded(s) && s.display === 'review');
          show();
          r.key({ ...none, leftArrow: true });
          show();
          ui.input(shortcut, { ...none, ctrl: true, eventType: 'repeat' });
          expect(r.snapshot().kind).toBe('picker');
          ui.input(shortcut, { ...none, ctrl: true });
          if (shortcut === 'x') {
            await until(r, (s) => s.kind === 'select');
            show();
            r.key(DOWN);
            show();
            r.key(ENTER);
          }
          await until(r, (s) => s.kind === 'text');
          expect(r.snapshot().display).toBe('x%_ review');
          show();
          for (let i = 0; i < 10; i++) r.key({ ...none, backspace: true });
          ui.paste('Cafe\u0301  👩‍💻');
          r.key(ENTER);
          expect(r.snapshot().kind).toBe('text');
          show();
          r.key({ ...none, tab: true });
          await until(r, (s) => s.kind === 'select');
          expect(r.snapshot().details).toContain('Name  Café  👩‍💻');
          r.key(ENTER);
          expect(r.snapshot().kind).toBe('select');
          show();
          r.key(ENTER);
          await until(r, loaded);
          expect(r.snapshot().display).toBe('review');
          expect(r.snapshot().note).toContain('Chat renamed');
          expect(r.snapshot().selected).toBe(-1);
          expect(
            pickerLegendParts(r.snapshot()).items.some(
              (item) => 'keys' in item && item.keys === 'Enter',
            ),
          ).toBe(false);
          expect(r.snapshot().picker?.cursor).toBe(5);
          expect(memory.notice).toBeUndefined();
          expect(onNameChanged).toHaveBeenCalledOnce();
          expect(r.snapshot().options).toHaveLength(1);
          expect(createChatNameStore(client.db).read('item-2', r.picker.cwd)?.title).toBe(
            'Café  👩‍💻',
          );
          show();
          r.key(ENTER);
          await new Promise<void>((resolve) => setImmediate(resolve));
          expect(r.snapshot().kind).toBe('picker');
          r.key(DOWN);
          expect(r.snapshot().note).not.toContain('Chat renamed');
          expect(r.snapshot().selected).toBe(0);
          expect(pickerLegendParts(r.snapshot()).items).toContainEqual({
            keys: 'Enter',
            verb: 'resume',
          });
          show();
          ui.paste('界');
          await until(r, (s) => loaded(s) && s.display === 'revie界w');
          r.key(ESC);
          expect(await result).toBeUndefined();
          expect(read).not.toHaveBeenCalled();
        } finally {
          ui.dispose();
          client.sqlite.close();
        }
      },
    );
  });
  describe.each(['standalone', 'home', 'chat'] as const)('%s page boundaries', (origin) => {
    it.each([0, 1, 6, 7, 12, 13, 1_001])(
      'uses one bounded page read per six rows to the last of %i and back',
      async (count) => {
        const client = createClient(':memory:');
        const r = rig();
        try {
          runMigrations(client.db);
          const store = createSessionStore(client.db);
          const id = (n: number) => 'equal-' + String(count + 1 - n).padStart(4, '0');
          seedRows(client.db, store, r.picker.cwd, id, count);
          const statements = vi.spyOn(client.sqlite, 'prepare');
          const read = vi.spyOn(store, 'listSessionPage');
          const load = vi.spyOn(store, 'loadSession');
          const flow =
            origin === 'standalone' ? r.channel.flow : resumePopup(r.channel.flow, origin);
          const result = runSessionPicker({ ...r.picker, store, flow });
          const check = async (n: number) => {
            await until(r, loaded);
            const frame = r.snapshot();
            const offset = 6 * Math.floor((n - 1) / 6);
            expect(frame.options).toHaveLength(Math.min(6, count - offset));
            expect(frame.options[frame.selected]?.value).toBe(count === 0 ? undefined : id(n));
            expect(frame.picker?.hasNext).toBe(offset + 6 < count);
            expect(frame.picker?.hasPrevious).toBe(offset > 0);
            r.show();
            r.advance(POPUP_SELECT_SETTLE_MS + 1);
          };
          await check(1);
          for (let n = 2; n <= count; n++) {
            r.key(DOWN);
            await check(n);
          }
          r.key(DOWN);
          await check(Math.max(1, count));
          const pages = Math.max(1, Math.ceil(count / 6));
          expect(read).toHaveBeenCalledTimes(pages);
          for (let n = count - 1; n >= 1; n--) {
            r.key(up);
            await check(n);
          }
          r.key(up);
          await check(1);
          expect(read).toHaveBeenCalledTimes(2 * pages - 1);
          expect(statements).toHaveBeenCalledTimes(2 * pages - 1);
          // Navigation reads summaries only. Even on the last page no
          // earlier chat body, snapshot or other full row is needed.
          for (const query of new Set(statements.mock.calls.map(([sql]) => sql))) {
            expect(query).toMatch(/limit /iu);
            expect(query).not.toMatch(/offset |agent_snapshot|session_messages|select \*/iu);
          }
          expect(read.mock.calls.every(([options]) => options?.limit === 6)).toBe(true);
          expect(load).not.toHaveBeenCalled();
          r.key(ESC);
          expect(await result).toBeUndefined();
        } finally {
          r.channel.ui.dispose();
          client.sqlite.close();
        }
      },
    );
  });
  it.each(['standalone', 'home', 'chat'] as const)(
    'navigates 13 equally recent sessions and rechecks before restore in %s',
    async (origin) => {
      const client = createClient(':memory:');
      const r = rig();
      const memory: SessionPickerMemory = {};
      try {
        runMigrations(client.db);
        const store = createSessionStore(client.db);
        const flow = origin === 'standalone' ? r.channel.flow : resumePopup(r.channel.flow, origin);
        const id = (n: number) => 'saved-' + String(14 - n).padStart(2, '0');
        seedRows(client.db, store, r.picker.cwd, id, 13);
        const load = vi.spyOn(store, 'loadSession');
        const read = vi.spyOn(store, 'listSessionPage');
        const open = () => runSessionPicker({ ...r.picker, store, flow, memory });
        const result = open();
        const ready = async (n: number) => {
          await until(r, loaded);
          const s = r.snapshot();
          expect(s.picker?.page).toBe(Math.ceil(n / 6));
          expect(s.options[s.selected]?.value).toBe(id(n));
          expect(s.options).toHaveLength(n < 13 ? 6 : 1);
          expect(pickerPageText(s)).toContain(n === 13 ? 'End of results' : 'More below');
          expect(pickerPageText(s).includes('Newer above')).toBe(n > 6);
          r.show();
          r.advance(POPUP_SELECT_SETTLE_MS + 1);
        };
        await ready(1);
        r.key(up);
        r.key({ ...DOWN, eventType: 'repeat' });
        r.channel.ui.input('x', { ...none, ctrl: true });
        expect(r.snapshot().display).toBe('');
        await ready(1);
        r.channel.ui.input('x%_', none);
        await ready(1);
        for (let n = 2; n <= 13; n++) {
          r.key(DOWN);
          r.key(ENTER); // A loading or unpainted target cannot be opened.
          await ready(n);
        }
        r.key(DOWN);
        await ready(13);
        for (let n = 12; n >= 6; n--) {
          r.key(up);
          await ready(n);
        }
        r.key({ ...none, pageDown: true });
        await ready(7);
        r.key({ ...none, tab: true });
        await ready(1);
        expect(r.snapshot()).toMatchObject({ display: 'x%_', picker: { allDirectories: true } });
        r.key({ ...none, pageDown: true });
        await ready(7);
        r.key(DOWN);
        await ready(8);
        r.key({ ...ENTER, eventType: 'repeat' });
        r.channel.ui.input('\r\r', ENTER);
        expect(r.snapshot().picker?.loading).toBe(false);
        expect(load).not.toHaveBeenCalled();
        const target = store.loadSession(id(8));
        if (!target) throw new Error('missing saved chat');
        nameFixture(client.db, target.id, target.context.workingDir, 'x%_ revised', 1);
        r.advance(APPROVAL_LOCKOUT_MS);
        r.key(ENTER);
        await until(r, loaded);
        expect(r.snapshot().selected).toBe(-1);
        expect(r.snapshot().note).toContain('choose again');
        expect(r.snapshot().options[1]?.label).toContain('revised');
        r.show();
        r.key(ENTER);
        expect(r.snapshot().picker?.loading).toBe(false);
        r.key(DOWN);
        await ready(7);
        r.key(DOWN);
        await ready(8);
        read.mockImplementationOnce(() => {
          throw new Error('private location');
        });
        r.key({ ...ENTER, eventType: 'press' });
        await until(r, loaded);
        expect(r.snapshot().picker?.retryable).toBe(true);
        expect(r.snapshot().error).not.toContain('private');
        r.show();
        r.advance(3000);
        r.key(ENTER);
        await ready(8);
        expect(memory.current).toBeUndefined();
        r.key(ENTER);
        expect(r.snapshot().picker?.loading).toBe(false);
        r.advance(APPROVAL_LOCKOUT_MS);
        r.key(ENTER);
        expect(await result).toBe(id(8));
        // A failed or cancelled restore keeps the one bookmark until successful adoption.
        const again = open();
        await ready(8);
        expect(r.snapshot()).toMatchObject({ display: 'x%_', picker: { allDirectories: true } });
        store.updateSession({ ...target, deletedAt: new Date(NOW).toISOString() });
        r.key({ ...ENTER, eventType: 'press' });
        await until(r, loaded);
        expect(r.snapshot().note).toContain('no longer listed');
        expect(r.snapshot().options.map((o) => o.value)).not.toContain(id(8));
        r.key(ENTER);
        expect(r.snapshot().picker?.loading).toBe(false);
        r.key(ESC);
        expect(await again).toBeUndefined();
        expect(read.mock.calls.every(([options]) => options?.limit === 6)).toBe(true);
      } finally {
        r.channel.ui.dispose();
        client.sqlite.close();
      }
    },
  );
  it('keeps colliding, shortened folder labels distinguishable and read-only', async () => {
    const suffix = '/' + 'nested/'.repeat(26) + 'work';
    const rows = ['/a', '/b'].map(
      (prefix): SessionPageRow => ({
        id: 'same-prefix-' + prefix,
        workingDir: prefix + suffix,
        updatedAt: new Date(NOW).toISOString(),
        title: 'Shared title',
        agentSlug: 'reviewer',
      }),
    );
    const r = rig(rows);
    const result = runSessionPicker({ ...r.picker, flow: r.channel.flow });
    await until(r, loaded);
    r.show();
    r.key({ ...none, tab: true });
    await until(r, loaded);
    const s = r.snapshot();
    expect(s.options[0]?.hint).toBe(s.options[1]?.hint);
    expect(s.options[0]?.label.split(' / ').at(-1)).not.toBe(
      s.options[1]?.label.split(' / ').at(-1),
    );
    expect(s.note).toContain('Open Home in that folder');
    expect(pickerLegendParts(s).items).not.toContainEqual({ keys: 'Enter', verb: 'resume' });
    r.show();
    r.key(ENTER);
    expect(r.snapshot()).toBe(s);
    r.key(ESC);
    expect(await result).toBeUndefined();
    r.channel.ui.dispose();
  });
  it('recovers from a vanished next page and retains the prior boundary ID', async () => {
    const r = rig();
    const cursor = { updatedAt: new Date(NOW).toISOString(), id: 's2' };
    const pages = vi
      .fn<() => SessionPage>()
      .mockReturnValueOnce({ sessions: ROWS, next: cursor })
      .mockReturnValueOnce({ sessions: [] })
      .mockReturnValue({ sessions: ROWS });
    const result = runSessionPicker({
      ...r.picker,
      flow: r.channel.flow,
      store: { listSessionPage: pages },
    });
    await until(r, loaded);
    r.show();
    r.key(DOWN);
    r.show();
    r.key(DOWN);
    await until(r, loaded);
    expect(r.snapshot()).toMatchObject({ selected: 1, picker: { page: 1, hasNext: false } });
    expect(r.snapshot().note).toContain('No more chats');
    r.key(ESC);
    expect(await result).toBeUndefined();
    r.channel.ui.dispose();
  });
});

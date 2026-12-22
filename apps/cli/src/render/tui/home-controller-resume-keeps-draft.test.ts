/**
 * A draft survives a conversation resumed from the work page (MVP-11 unit 7, round 1: SE74, `keepLandingDraft`): it was not sent, so the chat
 * starts with an empty composer and the Home's prompt has the draft again when the chat ends. Only an empty draft and a draft that looks like a
 * provider key are not kept, so a one-character draft is kept as much as a longer one.
 */
import { describe, expect, it, vi } from 'vitest';

import { createChatStore } from './chat-store.js';
import { createHomeController, type HomeChatSession } from './home-controller.js';
import { DOWN, ENTER, sessionRow, snapshotOf, until } from './home-controller.test-support.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const SESSIONS = snapshotOf({
  recentSessions: [sessionRow('s1')],
  totals: { attention: 0, sessions: 1, runs: 0 },
});

describe('a draft is kept across a conversation resumed from the work page', () => {
  it.each(['away', 'back'])('returns a selected file that finishes while %s', async (when) => {
    let finish = (): void => {};
    let stopped = false;
    let now = 10000;
    const controller = createHomeController({
      startChat: () => new Promise(() => {}),
      now: () => now,
      mentionReader: {
        list: () => Promise.resolve([{ type: 'file', name: 'notes', path: 'notes' }]),
        read: () =>
          new Promise((resolve) => {
            finish = () => resolve({ content: 'x', sizeBytes: 1 });
          }),
      },
      homeStore: { read: () => SESSIONS },
      resumeChat: () =>
        Promise.resolve({
          store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
          sessionId: 's1',
          processLine: (line) => {
            stopped = line === '/exit';
            return Promise.resolve();
          },
          shouldStop: () => stopped,
          stopReason: () => 'exit',
          teardown: () => Promise.resolve(),
        }),
      onExit: () => {},
      onError: (cause) => {
        throw cause;
      },
    });
    controller.handlePaste('private ');
    controller.handleKey('@', {});
    await until(() => controller.getSnapshot().mention?.loading === false);
    controller.handleKey('', { tab: true });
    now += 3000;
    controller.handleKey('', DOWN);
    controller.handleKey('', ENTER);
    await until(() => controller.getSnapshot().mode === 'chat');
    if (when === 'away') finish();
    await Promise.resolve();
    expect(controller.getSnapshot().input.text).toBe('');
    expect(controller.getSnapshot().attachments).toEqual([]);
    await until(() => !controller.getSnapshot().submitBusy);
    controller.handlePaste('/exit');
    controller.handleKey('', ENTER);
    await until(() => controller.getSnapshot().mode === 'home');
    expect(controller.getSnapshot().mode).toBe('home');
    if (when === 'back') finish();
    await Promise.resolve();
    expect(controller.getSnapshot().input.text).toBe('private @notes ');
    expect(controller.getSnapshot().attachments).toHaveLength(1);
  });
  it.each(['x', 'ab', '/resume', '  /resume  ', '@notes '])(
    'the draft %j is back on the Home prompt when the conversation ends',
    async (draft) => {
      let stopped = false;
      const session: HomeChatSession = {
        store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
        sessionId: 's1',
        processLine: () => {
          stopped = true;
          return Promise.resolve();
        },
        shouldStop: () => stopped,
        stopReason: () => 'exit',
        teardown: () => Promise.resolve(),
      };
      const startChat = vi.fn(() => new Promise<HomeChatSession>(() => {}));
      let now = 10000;
      const controller = createHomeController({
        startChat,
        now: () => now,
        mentionReader: {
          list: () => Promise.resolve([{ type: 'file', name: 'notes', path: 'notes' }]),
          read: () => Promise.resolve({ content: 'x', sizeBytes: 1 }),
        },
        homeStore: { read: () => SESSIONS },
        resumeChat: () => Promise.resolve(session),
        onExit: () => {},
        onError: (cause) => {
          throw cause;
        },
      });
      if (draft === '@notes ') {
        controller.handleKey('@', {});
        await until(() => controller.getSnapshot().mention !== undefined);
        await new Promise((resolve) => setTimeout(resolve, 0));
        controller.handleKey('', ENTER);
        await until(() => controller.getSnapshot().attachments.length === 1);
        now += 3000;
      } else controller.handlePaste(draft);
      controller.handleKey('', DOWN);
      controller.handleKey('', ENTER);
      await until(() => controller.getSnapshot().mode === 'chat');
      controller.handlePaste('/exit');
      controller.handleKey('', ENTER);
      await until(() => controller.getSnapshot().mode === 'home');
      expect(controller.getSnapshot().input.text).toBe(draft);
      for (const key of [{ ...ENTER, eventType: 'repeat' as const }, ENTER]) {
        controller.handleKey('', key);
        expect(startChat).not.toHaveBeenCalled();
        expect(controller.getSnapshot().input.text).toBe(draft);
        if (draft === '@notes ') expect(controller.getSnapshot().attachments).toHaveLength(1);
      }
      now += 3000;
      if (draft.trim() !== '/resume') {
        controller.handleKey('', ENTER);
        expect(startChat).toHaveBeenCalledOnce();
      }
    },
  );
});

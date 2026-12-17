/**
 * A draft survives a conversation resumed from the work page (MVP-11 unit 7, round 1: SE74; `draftToKeep`): it was not sent, so the chat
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

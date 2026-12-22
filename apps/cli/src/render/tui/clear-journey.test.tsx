import './force-color.js';
import { describe, expect, it, vi } from 'vitest';
import { queueDraft } from './queue-host.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from './surface-matrix/chat-host.js';
import { pauseQueue } from './type-ahead-queue.js';

async function highlightCommand(chat: ChatMount, name: 'clear' | 'exit' | 'cancel') {
  chat.key('/');
  await chat.settle();
  chat.key(name);
  await chat.settle();
  expect(chat.text()).toContain('/' + name);
}

async function confirm(chat: ChatMount) {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 3000);
  try {
    chat.key('\x19');
    await chat.settle();
  } finally {
    clock.mockRestore();
  }
}

describe.each([
  ['hosted', 'alt'],
  ['hosted', 'inline'],
  ['standalone', 'alt'],
  ['standalone', 'inline'],
] as const)('%s chat departure in %s', (host, renderer) => {
  const mount = async () => {
    const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
    const chat = host === 'hosted' ? await mountHostedChat(variant) : mountStandaloneChat(variant);
    await chat.settle();
    return chat;
  };

  it('asks once before starting fresh from the palette even without a draft', async () => {
    const chat = await mount();
    try {
      await highlightCommand(chat, 'clear');
      expect(chat.text()).toContain('Starts fresh');
      chat.key('\r');
      await chat.settle();
      expect(chat.text()).toContain('Start a new chat?');
      expect(chat.text()).toContain('The current chat will end. Saved messages remain in history.');
      expect(chat.text()).not.toContain('Discard');
      expect(chat.popupFrame()).toBeUndefined();
      chat.key('\r');
      await chat.settle();
      expect(chat.submitted).toEqual([]);
      expect(chat.text()).toContain('Start a new chat?');
      await confirm(chat);
      expect(chat.submitted).toEqual(['/clear']);
      expect(chat.text()).not.toContain('Start a new chat?');
    } finally {
      chat.unmount();
    }
  });

  it.each([
    ['same chunk', ['\x1b[F\r']],
    ['before paint', ['\x1b[F', '\r']],
    ['numbered sequence', ['\x1b[4~\r']],
  ] as const)('requires the navigated exit to be on screen (%s)', async (_label, bytes) => {
    const chat = await mount();
    try {
      chat.key('/');
      await chat.settle();
      expect(chat.text()).not.toContain('/exit');
      for (const chunk of bytes) chat.key(chunk);
      await chat.settle();
      expect(chat.submitted).toEqual([]);
      expect(chat.text()).toContain('/exit');
      chat.key('\r');
      await chat.settle();
      expect(chat.submitted).toEqual([]);
      chat.key('\x1b[13;1:1u');
      await chat.settle();
      expect(chat.submitted).toEqual(['/exit']);
    } finally {
      chat.unmount();
    }
  });

  it('ignores a reported Enter repeat on the exit row', async () => {
    const chat = await mount();
    try {
      await highlightCommand(chat, 'exit');
      expect(chat.text()).toContain(host === 'hosted' ? 'back to the Home' : 'return to the shell');
      chat.key('\x1b[13;1:2u');
      await chat.settle();
      expect(chat.submitted).toEqual([]);
      chat.key('\x1b[13;1:1u');
      await chat.settle();
      expect(chat.submitted).toEqual(['/exit']);
    } finally {
      chat.unmount();
    }
  });

  it.each(['clear', 'exit', 'cancel'] as const)(
    'keeps paused work when dismissing /%s from the palette',
    async (name) => {
      const chat = await mount();
      try {
        queueDraft(
          chat.store,
          'private @notes',
          [
            {
              kind: 'file',
              path: 'notes',
              canonicalTouch: 'notes',
              content: 'private',
              sizeBytes: 7,
            },
          ],
          false,
        );
        chat.store.updateQueue(pauseQueue);
        const before = chat.store.getSnapshot().queue;
        await chat.settle();
        await highlightCommand(chat, name);
        chat.key('\r');
        await chat.settle();
        const destination =
          name === 'clear'
            ? 'Start a new chat'
            : name === 'cancel'
              ? 'End this chat'
              : host === 'hosted'
                ? 'Return Home'
                : 'Exit Relavium';
        expect(chat.text()).toContain(
          destination + ' and discard 1 waiting message and 1 queued attachment?',
        );
        expect(chat.text()).not.toContain('private');
        expect(chat.popupFrame()).toBeUndefined();
        chat.key(name === 'clear' ? '\x03' : '\x1b[27;1:1u');
        await chat.settle();
        chat.key('\x1b[13;1:2u');
        await chat.settle();
        expect(chat.text()).not.toContain('Discard and continue');
        expect(chat.store.getSnapshot().queue).toBe(before);
        expect(chat.submitted).toEqual([]);
      } finally {
        chat.unmount();
      }
    },
  );

  it('invalidates the typed /clear review if a waiting message arrives', async () => {
    const chat = await mount();
    try {
      await chat.typeLine('/clear');
      expect(chat.text()).toContain('Start a new chat?');
      queueDraft(chat.store, 'arrived during review', [], false);
      chat.store.updateQueue(pauseQueue);
      await chat.settle();
      await confirm(chat);
      expect(chat.submitted).toEqual([]);
      expect(chat.text()).toContain('/clear');
      expect(chat.store.getSnapshot().queue.items[0]?.text).toBe('arrived during review');
      chat.key('\x1b[13;1:1u');
      await chat.settle();
      expect(chat.text()).toContain('Start a new chat and discard 1 waiting message?');
    } finally {
      chat.unmount();
    }
  });
});

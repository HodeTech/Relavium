import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_KEYBOARD_OPTIONS } from './composer-keyboard.js';
import { bracketed } from './harness-util.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from './surface-matrix/chat-host.js';
import type { Variant } from './surface-matrix/variants.js';

const variant: Variant = { renderer: 'alt', color: false, size: { cols: 100, rows: 30 } };
describe('modern composer bindings on both chat surfaces', () => {
  let mounted: ChatMount | undefined;
  afterEach(() => {
    mounted?.unmount();
    mounted = undefined;
    vi.restoreAllMocks();
  });
  it.each(['hosted', 'standalone'] as const)(
    '%s: Shift+Enter inserts a line; two quick spaces insert a period',
    async (host) => {
      mounted = await (host === 'hosted' ? mountHostedChat : mountStandaloneChat)(variant);
      const before = mounted.submitted.length;
      mounted.key('Merhaba dünya');
      await mounted.settle();
      const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now());
      mounted.key(' ');
      await mounted.settle();
      mounted.key(' ');
      await mounted.settle();
      clock.mockRestore();
      mounted.key('İkinci cümle');
      await mounted.settle();
      mounted.key('\x1b[13;2u'); // Kitty/CSI-u Shift+Enter, not bare CR
      await mounted.settle();
      expect(mounted.submitted).toHaveLength(before);
      mounted.key('Yeni satır');
      await mounted.settle();
      mounted.key('\r');
      await vi.waitFor(() =>
        expect(mounted?.submitted.at(-1)).toBe('Merhaba dünya. İkinci cümle\nYeni satır'),
      );
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: a period on a later line preserves a picker-selected file',
    async (host) => {
      const content = 'FILE-ATTACHMENT-4242';
      const mentionReader = {
        list: () =>
          Promise.resolve([{ name: 'notes.md', type: 'file' as const, path: 'notes.md' }]),
        read: () => Promise.resolve({ content, sizeBytes: content.length }),
      };
      mounted = await (host === 'hosted' ? mountHostedChat : mountStandaloneChat)(variant, {
        standalone: { mentionReader },
        hosted: { session: { mentionReader } },
      });
      mounted.key('@');
      await vi.waitFor(() => expect(mounted?.text()).toContain('notes.md'));
      mounted.key('\r');
      await vi.waitFor(() => expect(mounted?.text()).toContain('Attached: @notes.md'));
      mounted.key('\n');
      await mounted.settle();
      mounted.key('A complete sentence');
      await mounted.settle();
      const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now());
      mounted.key(' ');
      await mounted.settle();
      mounted.key(' ');
      await mounted.settle();
      clock.mockRestore();
      expect(mounted.text()).toContain('Attached: @notes.md');
      mounted.key('Next sentence');
      await mounted.settle();
      mounted.key('\r');
      await vi.waitFor(() => expect(mounted?.submitted.at(-1)).toContain(content));
      expect(mounted.submitted.at(-1)).toContain('A complete sentence. Next sentence');
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: a paste remains literal and Ctrl+J still adds a line',
    async (host) => {
      mounted = await (host === 'hosted' ? mountHostedChat : mountStandaloneChat)(variant);
      mounted.key(bracketed('Keep  spaces'));
      await mounted.settle();
      mounted.key('\n');
      await mounted.settle();
      mounted.key('Line two');
      await mounted.settle();
      mounted.key('\r');
      await vi.waitFor(() => expect(mounted?.submitted.at(-1)).toBe('Keep  spaces\nLine two'));
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: a held edge drag extends across more than one screen, then copies once',
    async (host) => {
      const copied: string[] = [];
      const clipboard = (text: string) => {
        copied.push(text);
        return { kind: 'written' as const, characters: text.length };
      };
      mounted = await (host === 'hosted' ? mountHostedChat : mountStandaloneChat)(variant, {
        standalone: { clipboard },
        hosted: { home: { props: { clipboard } } },
      });
      for (let i = 0; i < 80; i += 1) mounted.store.notice(`row-${String(i).padStart(2, '0')}`);
      mounted.key('\x1b[1;5H');
      await vi.waitFor(() => expect(mounted?.text()).toContain('row-00'));
      const rows = mounted.frame();
      const start = rows.findIndex((line) => line.includes('row-00')) + 1;
      const end = rows.findLastIndex((line) => /row-\d\d/u.test(line)) + 1;
      const last = /row-(\d\d)/u.exec(rows[end - 1] ?? '')?.[1];
      if (last === undefined) throw new Error('No transcript row');
      const later = `row-${String(Number(last) + 3).padStart(2, '0')}`;
      mounted.key(`\x1b[<0;1;${start}M`);
      await mounted.settle();
      mounted.key(`\x1b[<32;99;${end}M`);
      await vi.waitFor(() => expect(mounted?.text()).toContain(later), { timeout: 2000 });
      mounted.key(`\x1b[<0;99;${end}m`);
      await vi.waitFor(() => expect(copied).toHaveLength(1));
      expect(copied[0]).toContain('row-00');
      expect(copied[0]).toContain(later);
      const text = mounted.text();
      await new Promise<void>((resolve) => setTimeout(resolve, 160));
      await mounted.settle();
      expect(copied).toHaveLength(1);
      expect(mounted.text()).toBe(text);
    },
  );
  it.each(['hosted', 'standalone'] as const)(
    '%s: an append below an in-progress selection copies the rows the person selected',
    async (host) => {
      const clipboard = vi.fn((text: string) => ({
        kind: 'written' as const,
        characters: text.length,
      }));
      mounted = await (host === 'hosted' ? mountHostedChat : mountStandaloneChat)(variant, {
        standalone: { clipboard },
        hosted: { home: { props: { clipboard } } },
      });
      mounted.store.notice('Selection begins here');
      mounted.store.notice('Selection ends here');
      await mounted.settle();
      const first = mounted.frame().findIndex((row) => row.includes('Selection begins')) + 1;
      const last = mounted.frame().findIndex((row) => row.includes('Selection ends')) + 1;
      expect(first).toBeGreaterThan(0);
      expect(last).toBeGreaterThan(first);
      mounted.key(`\x1b[<0;1;${first}M`);
      await mounted.settle();
      mounted.key(`\x1b[<32;99;${last}M`);
      await mounted.settle();
      mounted.store.notice('Transcript changed during selection');
      await mounted.settle();
      mounted.key(`\x1b[<0;99;${last}m`);
      await mounted.settle();
      expect(clipboard).toHaveBeenCalledOnce();
      expect(clipboard.mock.calls[0]?.[0]).toContain('Selection begins here');
      expect(clipboard.mock.calls[0]?.[0]).toContain('Selection ends here');
      expect(clipboard.mock.calls[0]?.[0]).not.toContain('Transcript changed during selection');
    },
  );
  it('requests enhanced input without a query that could become draft text', async () => {
    mounted = mountStandaloneChat(variant, {}, { kittyKeyboard: CHAT_KEYBOARD_OPTIONS });
    expect(mounted.raw()).not.toContain('\x1b[?u');
    expect(mounted.raw()).toContain('\x1b[>1u');
    mounted.key('first');
    await mounted.settle();
    mounted.key('\x1b[13;2u');
    await mounted.settle();
    expect(mounted.submitted).toEqual([]);
    mounted.key('second');
    await mounted.settle();
    mounted.key('\r');
    await vi.waitFor(() => expect(mounted?.submitted).toEqual(['first\nsecond']));
    mounted.unmount();
    expect(mounted.raw()).toContain('\x1b[<u');
    mounted = undefined;
  });
});

import '../render/tui/force-color.js';

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import type { Variant } from '../render/tui/surface-matrix/variants.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { createAuthoringPort, type AuthoringPort } from './flow.js';
import { makeStarterDraft, renameDraft } from './draft.js';

const variant: Variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } };

it.each(['home-chat', 'standalone'] as const)(
  '%s opens the native authoring review and restores prompt focus in Plan mode',
  async (host) => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-authoring-host-'));
    const cwd = join(root, 'project');
    const home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
    const fallback = createNativePromptChannel();
    let mount: ChatMount | undefined;
    const options = { cwd, home, canSave: () => false };
    const port = createAuthoringPort(options, fallback.flow);
    // Host owns the channel; the report port resolves it when the command opens.
    const bound: AuthoringPort = {
      ...port,
      get flow() {
        return mount?.channel?.flow ?? fallback.flow;
      },
    };
    port.setCurrent(
      renameDraft(
        makeStarterDraft(options),
        'A long artifact name for a readable review even on a compact terminal',
        options,
      ),
    );
    try {
      const surface = host === 'home-chat' ? ('home-chat' as const) : ('standalone-chat' as const);
      const setup = { nativePrompt: true, reports: { surface, create: bound, author: bound } };
      mount =
        host === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const m = mount;
      await m.settle();
      await m.typeLine('/create');
      await vi.waitFor(() => expect(m.text()).toContain('Resume unsaved draft'), { timeout: 5000 });
      await m.settle();
      // Let the native prompt acknowledge the displayed choices before accepting.
      await new Promise((resolve) => setTimeout(resolve, 800));
      m.key(KEYS.enter);
      await vi.waitFor(() => expect(m.text()).toContain('Plan mode: draft and inspect only.'), {
        timeout: 5000,
      });
      expect(m.text()).toContain('Inspect details');
      expect(m.text()).not.toContain('Save new file');
      expect(m.submitted).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 800));
      m.key(KEYS.escape);
      await vi.waitFor(() => expect(m.channel?.ui.getSnapshot().active).toBe(false), {
        timeout: 5000,
      });
      expect(port.current()).toBeDefined();
      await m.typeLine('ordinary follow-up');
      expect(m.submitted).toEqual(['ordinary follow-up']);
    } finally {
      mount?.unmount();
      fallback.ui.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20_000,
);

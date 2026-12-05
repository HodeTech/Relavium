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
import { createAuthoringPort, runAuthoringFlow, type AuthoringPort } from './flow.js';
import { directAuthoringRequest } from './direct-request.js';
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
      expect(m.text()).not.toContain('Save to project');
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

/** Render the production direct-offer flow in both real Ink hosts. The matrix's
 * fake session forwards submissions to this callback; chat-direct-authoring.test.ts
 * separately exercises the real shared line handler and its provider boundary. */
it.each(['home-chat', 'standalone'] as const)(
  '%s displays a literal direct authoring offer at 80×24 and restores the composer on cancellation',
  async (host) => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-direct-authoring-host-'));
    const cwd = join(root, 'project');
    const home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
    const fallback = createNativePromptChannel();
    let mount: ChatMount | undefined;
    const generate = vi.fn(() => {
      throw new Error('Generation is not consented to in this test');
    });
    const options = { cwd, home, generate, canSave: () => false };
    const port = createAuthoringPort(options, fallback.flow);
    const bound: AuthoringPort = {
      ...port,
      get flow() {
        return mount?.channel?.flow ?? fallback.flow;
      },
    };
    const original = 'PR inceleyen bir workflow oluştur.';
    const ordinary: string[] = [];
    const afterSubmit = async (message: string): Promise<void> => {
      const offer = directAuthoringRequest(message);
      if (offer === undefined) {
        ordinary.push(message);
        return;
      }
      const outcome = await runAuthoringFlow(bound, 'chat', true, undefined, offer);
      if (outcome.kind === 'send-chat') ordinary.push(message);
    };
    try {
      const surface = host === 'home-chat' ? ('home-chat' as const) : ('standalone-chat' as const);
      const setup = {
        nativePrompt: true,
        reports: { surface, create: bound, author: bound },
        afterSubmit,
      };
      mount =
        host === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const m = mount;
      await m.settle();
      ordinary.length = 0; // the Home fixture sends its own initial message to enter chat
      await m.typeLine(original);
      await vi.waitFor(
        () => {
          expect(m.text()).toContain(original);
          expect(m.text()).toContain('Create a workflow from your message?');
        },
        { timeout: 5000 },
      );
      expect(m.text()).toContain('Prepare private workflow');
      expect(m.channel?.ui.getSnapshot().active).toBe(true);
      expect(generate).not.toHaveBeenCalled();
      expect(ordinary).toEqual([]);
      m.key(KEYS.escape);
      await vi.waitFor(() => expect(m.channel?.ui.getSnapshot().active).toBe(false), {
        timeout: 5000,
      });
      expect(port.current()).toBeUndefined();
      expect(generate).not.toHaveBeenCalled();
      await m.typeLine('ordinary follow-up');
      expect(ordinary).toEqual(['ordinary follow-up']);
      expect(m.submitted).toEqual([original, 'ordinary follow-up']);
    } finally {
      mount?.unmount();
      fallback.ui.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20_000,
);

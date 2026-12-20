import '../render/tui/force-color.js';
import { POPUP_SELECT_SETTLE_MS } from '../popups/opening-guard.js';
import { waitForAuthoringPrompt } from './prompt.test-support.js';

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AUTHORING_EXAMPLE } from '@relavium/core';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import * as preflight from './preflight.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import type { Variant } from '../render/tui/surface-matrix/variants.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import {
  createAuthoringPort,
  prepareForegroundDraft,
  runAuthoringFlow,
  type AuthoringPort,
} from './flow.js';
import { directAuthoringRequest, reviewCurrentDraftRequest } from './direct-request.js';
import { makeStarterDraft, renameDraft, type DraftHostOptions } from './draft.js';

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
      expect(m.popupFrame()?.spec.id).toBe('create');
      m.skip(POPUP_SELECT_SETTLE_MS + 1);
      m.key(KEYS.enter);
      await vi.waitFor(() => expect(m.text()).toContain('Plan mode: draft and inspect only.'), {
        timeout: 5000,
      });
      expect(m.text()).toContain('Inspect details');
      expect(m.text()).not.toContain('Save to project');
      expect(m.submitted).toEqual([]);
      await waitForAuthoringPrompt(m, true);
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

/** Render the production foreground preparation flow in both real Ink hosts. The matrix's
 * fake session forwards submissions to this callback; chat-direct-authoring.test.ts
 * separately exercises the real shared line handler and its provider boundary. */
it.each(['home-chat', 'standalone'] as const)(
  '%s shows foreground preparation, readiness and Escape stop at 80×24 before explicit review',
  async (host) => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-direct-authoring-host-'));
    const cwd = join(root, 'project');
    const home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
    const fallback = createNativePromptChannel();
    let mount: ChatMount | undefined;
    const facts = vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
      action({
        unwired: [],
        maxOutputTokens: () => 4096,
        verifiedTextChatRoute: () => true,
        catalog: () => CHAT_TEXT_CAPABILITY_FLAGS,
      }),
    );
    let finishGeneration: (() => void) | undefined;
    let generationSignal: Parameters<NonNullable<DraftHostOptions['generate']>>[0]['signal'];
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>((input) => {
      generationSignal = input.signal;
      return new Promise((resolve) => {
        finishGeneration = () =>
          resolve({
            kind: 'completed',
            stopReason: 'stop',
            text: AUTHORING_EXAMPLE,
            content: [],
            usage: { input: 1, output: 1 },
          });
      });
    });
    const options = {
      cwd,
      home,
      generate,
      canSave: () => false,
      route: () => ({ provider: 'anthropic' as const, model: 'claude-sonnet-4-6' }),
    };
    const port = createAuthoringPort(options, fallback.flow);
    const bound: AuthoringPort = {
      ...port,
      get flow() {
        return mount?.channel?.flow ?? fallback.flow;
      },
    };
    const original = 'PR inceleyen bir workflow oluştur.';
    const ordinary: string[] = [];
    let preparing: AbortController | undefined;
    const onAbort = (): void => preparing?.abort();
    const afterSubmit = async (message: string): Promise<void> => {
      if (reviewCurrentDraftRequest(message)) {
        await runAuthoringFlow(bound, 'chat', true, 'resume');
        return;
      }
      const offer = directAuthoringRequest(message);
      if (offer === undefined) {
        ordinary.push(message);
        return;
      }
      // The actual line-handler's notices and abort routing are tested in
      // chat-direct-authoring.test.ts. Mirror the same display-only store
      // notice port and stop signal here, under both mounted composers.
      mount?.store.appendUser(offer.description);
      const controller = new AbortController();
      preparing = controller;
      try {
        const result = await prepareForegroundDraft(bound, offer, controller.signal, () =>
          mount?.store.notice(`Preparing ${offer.kind} draft… · Esc stop`),
        );
        if (result.kind === 'prepared')
          mount?.store.notice(
            [
              `Workflow draft ready · ${result.draft.slug}`,
              'Tools: none · no file written · not executed',
              'Say “review draft” to inspect or keep it privately. Temporary execution is not available.',
            ].join('\n'),
          );
        else if (result.kind === 'cancelled')
          mount?.store.notice('Draft preparation stopped. The previous draft was kept.');
      } catch (cause) {
        if (controller.signal.aborted && cause === controller.signal.reason)
          mount?.store.notice('Draft preparation stopped. The previous draft was kept.');
        else throw cause;
      } finally {
        preparing = undefined;
      }
    };
    try {
      const surface = host === 'home-chat' ? ('home-chat' as const) : ('standalone-chat' as const);
      const setup = {
        nativePrompt: true,
        reports: { surface, create: bound, author: bound },
        afterSubmit,
        standalone: { onAbort },
        hosted: { session: { onAbort } },
      };
      mount =
        host === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const m = mount;
      await m.settle();
      ordinary.length = 0; // the Home fixture sends its own initial message to enter chat
      await m.typeLine(original);
      await vi.waitFor(() => expect(m.text()).toContain('Preparing workflow draft'), {
        timeout: 5000,
      });
      expect(m.text()).toContain('Esc stop');
      expect(m.text()).toContain(original);
      expect(m.channel?.ui.getSnapshot().active).toBe(false);
      expect(port.current()).toBeUndefined();
      expect(generate).toHaveBeenCalledOnce();
      finishGeneration?.();
      await vi.waitFor(
        () => {
          expect(m.text()).toContain('Workflow draft ready');
          expect(port.current()).toMatchObject({ kind: 'workflow', reviewOnly: true });
        },
        { timeout: 5000 },
      );
      expect(m.text()).toContain('not executed');
      const prior = port.current();
      const replacement = 'Replace draft: Create a workflow for notes.';
      await m.typeLine(replacement);
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(2), { timeout: 5000 });
      expect(m.channel?.ui.getSnapshot().active).toBe(false);
      m.key(KEYS.escape);
      await vi.waitFor(() => expect(generationSignal?.aborted).toBe(true), { timeout: 5000 });
      finishGeneration?.();
      await vi.waitFor(() => expect(m.text()).toContain('Draft preparation stopped'), {
        timeout: 5000,
      });
      expect(port.current()).toBe(prior);
      expect(ordinary).toEqual([]);
      await m.typeLine('review draft');
      await vi.waitFor(() => expect(m.text()).toContain('Inspect YAML'), { timeout: 5000 });
      expect(m.channel?.ui.getSnapshot().active).toBe(true);
      expect(m.text()).not.toContain('Save to project');
      await waitForAuthoringPrompt(m, true);
      m.key(KEYS.escape);
      await vi.waitFor(() => expect(m.channel?.ui.getSnapshot().active).toBe(false), {
        timeout: 5000,
      });
      expect(port.current()).toBeDefined();
      expect(generate).toHaveBeenCalledTimes(2);
      await m.typeLine('ordinary follow-up');
      expect(ordinary).toEqual(['ordinary follow-up']);
      expect(m.submitted).toEqual([original, replacement, 'review draft', 'ordinary follow-up']);
    } finally {
      onAbort();
      finishGeneration?.();
      mount?.unmount();
      fallback.ui.dispose();
      facts.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20_000,
);

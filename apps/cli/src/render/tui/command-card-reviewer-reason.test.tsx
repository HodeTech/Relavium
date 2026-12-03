/**
 * The docked card says why it asked, and when a second model looked first and was not sure it says that in fixed words after the stop's own
 * ([ADR-0158](../../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 10): the real
 * card, mounted in the chat host, for an abstention (the stop's words, then the reviewer's) and for a plain stop (the stop's words alone).
 */
import { render } from 'ink';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolApprovalRequest, ToolPreview } from '@relavium/core';

import type { CommandCardFacts } from '../../chat/command-facts.js';
import { OwnedTtyInput, OwnedTtyOutput, PlainTtyOutput } from '../../test-support.js';
import { createChatStore } from './chat-store.js';
import { ChatApp } from './chat-ink.js';
import { FULLSCREEN_TRANSCRIPT_BOUND } from './session-view-model.js';
import type { ApprovalGuard } from './tool-review-model.js';

vi.setConfig({ testTimeout: 20_000 });

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});

const FAST: ApprovalGuard = { settleMs: 50, quietMs: 30, typeaheadMs: 150, lockoutMs: 200 };
const ARGV = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
const request: ToolApprovalRequest = {
  toolId: 'run_command',
  action: 'process',
  preview: { command: ARGV.join(' ') },
  unredactedPreview: { command: ARGV.join(' ') },
  argv: ARGV,
  commandAdmitted: false,
};
const preview: ToolPreview = {
  kind: 'operation',
  target: ARGV.join(' '),
  fields: ARGV.map((value) => ({ name: '', value })),
};
const facts: CommandCardFacts = {
  standing: 'not-pre-approved',
  runsCode: false,
  protectedPath: false,
  cwd: '/work/project',
  offers: { session: false },
  stop: 'remote',
};

function mount() {
  const input = new OwnedTtyInput();
  const stderr = new OwnedTtyOutput();
  const output = new PlainTtyOutput();
  output.columns = 100;
  output.rows = 30;
  const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND, {
    approvalGuard: FAST,
  });
  const instance = render(
    createElement(ChatApp, {
      store,
      onSubmit: () => Promise.resolve(),
      shouldStop: () => false,
      onExit: () => {},
      onError: () => {},
      onModeChange: () => {},
      onAbort: () => {},
      alternateScreen: true,
    }),
    {
      stdin: input,
      stdout: output,
      stderr,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
      alternateScreen: true,
    },
  );
  cleanups.push(() => {
    store.sealToolPreviews();
    instance.unmount();
    input.destroy();
    output.destroy();
    stderr.destroy();
  });
  return { store, text: () => output.frames.join('') };
}

describe('the card’s “Asked because” row, in the real card', () => {
  it('says the stop’s own words, then that the reviewer was not sure', async () => {
    const chat = mount();
    void chat.store
      .requestApproval(request, false, undefined, { callId: 'call', preview }, facts, {
        why: 'reviewer_abstained',
        onShown: () => undefined,
      })
      .catch(() => undefined);
    await vi.waitFor(() => {
      expect(chat.text()).toContain(
        'Asked because: changes something outside this machine · the reviewer was not sure',
      );
    });
  });

  it('control: a plain stop says the stop’s words alone', async () => {
    const chat = mount();
    void chat.store
      .requestApproval(request, false, undefined, { callId: 'call', preview }, facts, {
        why: 'stop_remote',
        onShown: () => undefined,
      })
      .catch(() => undefined);
    await vi.waitFor(() => {
      expect(chat.text()).toContain('Asked because: changes something outside this machine');
    });
    expect(chat.text()).not.toContain('the reviewer was not sure');
  });
});

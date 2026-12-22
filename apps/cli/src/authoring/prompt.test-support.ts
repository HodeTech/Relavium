import { expect, vi } from 'vitest';
import { POPUP_SELECT_SETTLE_MS } from '../popups/opening-guard.js';
import { APPROVAL_CONFIRM_MIN_MS } from '../render/tui/tool-review-model.js';
import type { ChatMount } from '../render/tui/surface-matrix/chat-host.js';

/** Wait from the painted frame. Never retry a key that could publish a draft. */
export async function waitForAuthoringPrompt(mount: ChatMount, leaving = false): Promise<void> {
  const prompt = mount.channel?.ui;
  if (!prompt) throw new Error('Missing native authoring channel');
  // Escape remains available even when only the compact review can be shown.
  if (leaving) {
    await mount.settle();
    expect(prompt.getSnapshot().active).toBe(true);
    return;
  }
  const frame = await vi.waitFor(
    () => {
      const current = prompt.getSnapshot();
      prompt.assertVisible(current);
      return current;
    },
    { timeout: 5000 },
  );
  const shown = performance.now();
  const dwell =
    frame.kind === 'chord' || frame.options.some((option) => option.guarded)
      ? APPROVAL_CONFIRM_MIN_MS
      : POPUP_SELECT_SETTLE_MS;
  await vi.waitFor(
    () => {
      prompt.assertVisible(frame);
      expect(prompt.lock.read()).toBe(false);
      expect(performance.now() - shown).toBeGreaterThan(dwell);
    },
    { timeout: 5000 },
  );
}

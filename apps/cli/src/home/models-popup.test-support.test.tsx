// Chalk's level is read once, when it is first imported: the matrix's own first import (see `force-color.ts`).
import '../render/tui/force-color.js';

/**
 * The helper that opens the Home's `/models` popup for the tests that drive it (`models-popup.test-support.ts`). A person who sees nothing open
 * types the line again, and so does the helper: an open the host refuses (a card or popup before it still on its way out) and an `Enter` the Home
 * dropped are not things a longer wait cures, and they were the one failure of a slow CI run that no waiting would have mended. What it pins:
 * the plain try opens it; a dropped `Enter` is pressed again; a refused open is typed again; and a popup that never opens says how many tries
 * it made and what the Home answered, not only that a value was undefined.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { CATALOG, GRADED } from '../popups/models.test-support.js';
import type { HomeController, HomeModelsPort } from '../render/tui/home-controller.js';
import { mountHome, type HomeMount } from '../render/tui/surface-matrix/home-host.js';
import type { Variant } from '../render/tui/surface-matrix/variants.js';
import { openModelsPopup } from './models-popup.test-support.js';

const variant: Variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } };
const port: HomeModelsPort = {
  load: () => ({ entries: CATALOG, refreshedAt: undefined }),
  refreshIfStale: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve({ providers: [] }),
  currentDefault: () => GRADED,
  currentEffort: () => 'medium',
  writeDefault: () => Promise.resolve({ durability: 'confirmed' }),
};
/** A short try, so a repeat happens within the test, and a short wait for the one that must give up. */
const FAST = { tryMs: 300, waitMs: 4_000 } as const;

let mounted: HomeMount | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});
async function mount(): Promise<HomeMount> {
  const m = mountHome(variant, { deps: { models: port } });
  mounted = m;
  await m.settle();
  return m;
}
const opened = (m: HomeMount): string | undefined => m.popups.getSnapshot().frame?.spec.id;

describe('openModelsPopup', () => {
  it('opens it on the first try when nothing goes wrong', async () => {
    const m = await mount();
    await openModelsPopup(m, FAST);
    expect(opened(m)).toBe('models');
  });

  it('presses `Enter` again when the Home dropped the first one', async () => {
    const m = await mount();
    let dropped = 0;
    const controller: HomeController = {
      ...m.controller,
      handleKey: (input, key) => {
        if (key.return === true && dropped === 0) {
          dropped += 1;
          return;
        }
        m.controller.handleKey(input, key);
      },
    };
    await openModelsPopup({ controller, popups: m.popups }, FAST);
    expect(dropped).toBe(1);
    expect(opened(m)).toBe('models');
  });

  it('types the line again when the host refused the open, as it does for a moment while a card is on its way out', async () => {
    const m = await mount();
    let shut = true;
    m.popups.bindOpenGate(() => (shut ? 'card-open' : undefined));
    setTimeout(() => {
      shut = false;
    }, 700);
    await openModelsPopup(m, { ...FAST, waitMs: 6_000, live: true });
    expect(opened(m)).toBe('models');
  });

  it('says how many tries it made and what the Home answered when it never opens', async () => {
    const m = await mount();
    m.popups.bindOpenGate(() => 'card-open');
    await expect(openModelsPopup(m, { tryMs: 200, waitMs: 1_200 })).rejects.toThrow(
      /did not open in \d+ tries; the Home says: /,
    );
  });
});

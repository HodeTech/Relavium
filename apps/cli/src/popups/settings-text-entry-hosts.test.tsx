// Chalk's level is read before the test mounts the surface matrix.
import '../render/tui/force-color.js';

import { describe, expect, it, vi } from 'vitest';

import type { HomeModelsPort } from '../render/tui/home-controller.js';
import { KEYS, mountHome, type HomeMount } from '../render/tui/surface-matrix/home-host.js';
import { operatorSettingsPortFor } from '../render/tui/surface-matrix/settings-fixture.js';
import type { Variant } from '../render/tui/surface-matrix/variants.js';
import { GRADED, model } from './models.test-support.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import { currentStep, highlightedRow } from './popup-reducer.js';

const variants: readonly Variant[] = [
  { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } },
  { renderer: 'inline', color: false, size: { cols: 120, rows: 30 } },
];
const bracketed = (value: string): string => `\u001b[200~${value}\u001b[201~`;

async function typeCommand(home: HomeMount, command: string): Promise<void> {
  await home.settle();
  home.key(bracketed(command));
  await vi.waitFor(() => expect(home.controller.getSnapshot().input.text).toBe(command));
  home.key(KEYS.enter);
  await home.settle();
}

function step(home: HomeMount) {
  const frame = home.popupFrame();
  if (frame === undefined) throw new Error('Expected a popup.');
  return currentStep(frame);
}

async function press(home: HomeMount, bytes: string): Promise<void> {
  await home.settle();
  home.skip(2_500);
  home.key(bytes);
  await home.settle();
}

describe.each(variants)('Home text entry ($renderer)', (variant) => {
  it('renders the saved model alias, accepts typing and paste, and discards a canceled edit', async () => {
    const change = vi.fn<NonNullable<HomeModelsPort['changePreference']>>(() => 'saved');
    const existingAlias = 'Existing local alias for the default model';
    const entry = { ...model(GRADED, 'anthropic'), alias: existingAlias };
    const models: HomeModelsPort = {
      load: () => ({
        entries: [entry],
        refreshedAt: undefined,
      }),
      refreshIfStale: () => Promise.resolve(undefined),
      refresh: () => Promise.resolve({ providers: [] }),
      currentDefault: () => GRADED,
      currentEffort: () => 'medium',
      changePreference: change,
      writeDefault: () => Promise.resolve({ durability: 'confirmed' }),
    };
    const home = mountHome(variant, { deps: { models } });
    try {
      await typeCommand(home, '/models');
      await vi.waitFor(() => expect(home.text()).toContain('Existing local alias'));
      await press(home, KEYS.enter);
      await vi.waitFor(() => expect(step(home).spec.name).toBe('Effort & scope'));
      await press(home, 'a');
      await vi.waitFor(() => expect(home.text()).toContain(`Alias: ${existingAlias}`));

      await press(home, 'N');
      await press(home, bracketed('ew name'));
      await vi.waitFor(() => expect(home.text()).toContain('Alias: New name'));
      await press(home, KEYS.escape);
      await vi.waitFor(() => expect(step(home).spec.name).toBe('Effort & scope'));
      expect(change).not.toHaveBeenCalled();

      await press(home, 'a');
      await vi.waitFor(() => expect(home.text()).toContain(`Alias: ${existingAlias}`));
      await press(home, bracketed('New model alias'));
      await vi.waitFor(() => expect(home.text()).toContain('Alias: New model alias'));
      expect(change).not.toHaveBeenCalled();
      await press(home, KEYS.enter);
      await vi.waitFor(() =>
        expect(change).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ modelId: GRADED }),
          {
            alias: 'New model alias',
          },
        ),
      );
    } finally {
      home.unmount();
    }
  });

  it('renders the signed Catalog input and reviews the full pasted path before calling the port', async () => {
    const run = vi.fn<NonNullable<OperatorSettingsPort['catalog']>>((action) =>
      Promise.resolve({
        record: {},
        message: action === 'status' ? 'Generation 4' : 'Imported',
        exit: 0,
      }),
    );
    const operatorSettings: OperatorSettingsPort = { ...operatorSettingsPortFor(), catalog: run };
    const home = mountHome(variant, { deps: { operatorSettings } });
    try {
      await typeCommand(home, '/settings catalog');
      await vi.waitFor(() => expect(home.text()).toContain('Signed catalog'));
      await press(home, KEYS.enter);
      await vi.waitFor(() => expect(home.text()).toContain('Generation 4'));
      for (const id of ['diff', 'verify', 'update', 'import']) {
        await press(home, KEYS.down);
        const frame = home.popupFrame();
        expect(frame === undefined ? undefined : highlightedRow(frame)?.id).toBe(id);
      }
      await press(home, KEYS.enter);
      await vi.waitFor(() => expect(home.text()).toContain('Path or digest:'));
      const path = './fixtures/signed bundle.json';
      await press(home, bracketed(path));
      await vi.waitFor(() => expect(home.text()).toContain(path));
      expect(run.mock.calls.map(([action]) => action)).toEqual(['status']);

      await press(home, KEYS.enter);
      await vi.waitFor(() => expect(step(home).spec.name).toBe('Review'));
      await vi.waitFor(() => expect(home.text()).toContain('./fixtures/signed<U+0020>bundle.json'));
      await press(home, KEYS.enter);
      await vi.waitFor(() => expect(step(home).state.chordArmed).toBe(true));
      expect(run.mock.calls.map(([action]) => action)).toEqual(['status']);
      await press(home, KEYS.ctrlY);
      await vi.waitFor(() => expect(home.text()).toContain('Imported'));
      expect(run).toHaveBeenCalledWith('import', path, expect.any(AbortSignal));

      await press(home, KEYS.escape);
      await vi.waitFor(() => expect(home.text()).toContain('Generation 4'));
      await press(home, KEYS.enter);
      await vi.waitFor(() => expect(step(home).spec.name).toBe('Input'));
      expect(step(home).state.filter).toBe('');
    } finally {
      home.unmount();
    }
  });
});

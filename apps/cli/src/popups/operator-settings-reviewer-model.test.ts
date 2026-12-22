import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { catalogPricing, type ModelCatalogEntry } from '@relavium/llm';
import { GlobalConfigSchema } from '@relavium/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadConfigFile, loadResolvedConfig } from '../config/load.js';
import {
  OPERATOR_SETTINGS,
  OTHER_OPERATOR_SETTINGS,
  settingValueFits,
} from '../config/operator-settings.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { currentStep } from './popup-reducer.js';
import { REVIEWER_SESSION_ROW } from './reviewer-model-picker.js';
import { DOWN, ENTER, ESC, UP, settingsRig } from './settings.test-support.js';
import type { ModelsSettingsPort, SettingsPort } from './settings-port.js';

/**
 * The reviewer's model in `/settings` ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 9): the row opens the models of the provider in play, a choice is written to the operator's own file through the same writer as every
 * other row, and `Session model` removes the key. Real catalog ids, a real writer on a temporary home.
 */
const FLASH_LITE = 'gemini-2.5-flash-lite';
const FLASH = 'gemini-2.5-flash';
const PRO = 'gemini-2.5-pro'; // its reasoning cannot be turned off: it cannot be the reviewer
const HAIKU = 'claude-haiku-5-5';

function entry(modelId: string): ModelCatalogEntry {
  const pricing = catalogPricing(modelId);
  if (pricing === undefined) throw new Error(`Not in the catalog: ${modelId}`);
  return {
    modelId,
    provider: pricing.provider,
    displayName: pricing.displayName,
    pricing,
    pricingSource: 'catalog',
    priceKnown: true,
    available: true,
    deprecated: false,
  };
}

const MODELS = (over: Partial<ModelsSettingsPort> = {}): ModelsSettingsPort => ({
  scope: 'home',
  load: () => ({
    entries: [entry(PRO), entry(FLASH), entry(HAIKU), entry(FLASH_LITE)],
    refreshedAt: undefined,
  }),
  refreshIfStale: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve({ providers: [] }),
  current: () => FLASH,
  currentProvider: () => 'gemini',
  endpointKind: () => 'official',
  currentEffort: () => undefined,
  providerName: (id) => (id === 'gemini' ? 'Gemini' : id),
  ...over,
});

describe('the reviewer’s model in operator Settings', () => {
  let home: string;
  let cwd: string;
  beforeAll(preparePermissionState);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-settings-reviewer-model-'));
    cwd = join(home, 'project');
    mkdirSync(cwd);
  });
  afterEach(() => rmSync(home, { force: true, recursive: true }));

  const rig = (members: Partial<SettingsPort> = { models: MODELS() }) => {
    const state = settingsRig();
    const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
    const port = createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => {});
    const opened = openOperatorSettings(
      {
        host: state.host,
        port: { surface: 'home', operator: port, announce: () => {}, ...members },
        command: 'operator',
        section: 'safeguards',
        origin: 'home',
      },
      port,
    );
    expect(opened.opened).toBe(true);
    const step = () => {
      const frame = state.host.getSnapshot().frame;
      if (frame === undefined) throw new Error('No Settings frame.');
      return currentStep(frame);
    };
    const key = (input: string, event: Parameters<typeof state.press>[1] = {}) => {
      state.settle();
      state.press(input, event);
    };
    const goTo = (id: string): void => {
      for (let guard = 0; guard < 10 && state.rows().highlighted !== id; guard += 1) key('', DOWN);
      expect(state.rows().highlighted).toBe(id);
    };
    const openPicker = (): void => {
      goTo('reviewer.model');
      key('', ENTER);
    };
    return {
      ...state,
      key,
      goTo,
      step,
      openPicker,
      stored: () => loadConfigFile(port.target, GlobalConfigSchema),
      bytes: () => {
        try {
          return readFileSync(port.target, 'utf8');
        } catch {
          return '';
        }
      },
    };
  };

  it('opens the models of the provider in play, the session row first and the cheapest after it', () => {
    const test = rig();
    test.openPicker();
    expect(test.step().spec.name).toBe('Reviewer model');
    const rows = test.rows().all;
    expect(rows[0]).toContain('Session model');
    expect(rows[1]).toContain(FLASH_LITE);
    expect(rows[2]).toContain(FLASH);
    expect(rows.join('\n')).not.toContain(HAIKU);
    expect(test.rows().highlighted).toBe(REVIEWER_SESSION_ROW);
  });

  it('writes the chosen model to the operator’s file, and nothing else', () => {
    const test = rig();
    test.openPicker();
    test.key('', DOWN);
    expect(test.rows().highlighted).toBe(FLASH_LITE);
    test.key('', ENTER);
    expect(test.stored()?.reviewer).toEqual({ model: FLASH_LITE });
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');
    expect(test.rows().all).toContain(`Reviewer model ${FLASH_LITE} · saved`);
  });

  it('is not a guarded save: choosing a model of the same provider sends the words nowhere new', () => {
    const test = rig();
    test.openPicker();
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeUndefined();
  });

  it('opens on the saved model, so a bare Enter writes nothing', () => {
    const test = rig();
    test.openPicker();
    test.key('', DOWN);
    test.key('', ENTER);
    const before = test.bytes();
    test.openPicker();
    expect(test.rows().highlighted).toBe(FLASH_LITE);
    test.key('', ENTER);
    expect(test.bytes()).toBe(before);
  });

  it('removes the key when Session model is chosen again: the default is the absence of a value', () => {
    const test = rig();
    test.openPicker();
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.stored()?.reviewer?.model).toBe(FLASH_LITE);
    test.openPicker();
    test.key('', UP);
    expect(test.rows().highlighted).toBe(REVIEWER_SESSION_ROW);
    test.key('', ENTER);
    expect(test.stored()?.reviewer?.model).toBeUndefined();
    expect(test.bytes()).not.toContain('model');
  });

  it('resets from the row itself with d', () => {
    const test = rig();
    test.openPicker();
    test.key('', DOWN);
    test.key('', ENTER);
    test.goTo('reviewer.model');
    test.key('d');
    expect(test.stored()?.reviewer?.model).toBeUndefined();
  });

  it('never lets a model that cannot be the reviewer be highlighted or chosen', () => {
    const test = rig();
    test.openPicker();
    const seen = new Set<string | undefined>();
    for (let index = 0; index < 8; index += 1) {
      seen.add(test.rows().highlighted);
      test.key('', DOWN);
    }
    expect(seen.has(PRO)).toBe(false);
    expect(test.rows().all.join('\n')).toContain(PRO);
    expect(test.bytes()).toBe('');
  });

  it('withholds reviewer models when the connected provider has a custom recipient', () => {
    const test = rig({ models: MODELS({ endpointKind: () => 'custom' }) });
    test.openPicker();
    test.key('', DOWN);
    expect(test.rows().highlighted).toBe(REVIEWER_SESSION_ROW);
    expect(test.rows().all.join('\n')).toContain('reviewer requests are unverified');
    expect(test.bytes()).toBe('');
  });

  it('backs out with Esc and writes nothing', () => {
    const test = rig();
    test.openPicker();
    test.key('', DOWN);
    test.key('', ESC);
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');
    expect(test.bytes()).toBe('');
  });

  it('offers no list where the provider in play is not known, and says what to do first', () => {
    const test = rig({
      models: MODELS({ current: () => undefined, currentProvider: () => undefined }),
    });
    test.openPicker();
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');
    expect(test.bytes()).toBe('');
  });

  it('offers no list where there is no model list at all', () => {
    const test = rig({});
    test.openPicker();
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');
  });

  it('offers no list when the catalog cannot be read, rather than failing the popup', () => {
    const test = rig({
      models: MODELS({
        load: () => {
          throw new Error('catalog');
        },
      }),
    });
    test.openPicker();
    expect(test.step().spec.name).toBe('Auto & safeguards · safeguards');
    expect(test.host.getSnapshot().notice).toContain('Model list unavailable');
  });
});

describe('the row in the registry', () => {
  const row = OPERATOR_SETTINGS.find(
    (candidate) => candidate.name === 'model' && candidate.table === 'reviewer',
  );

  it('is a model row that defaults to the session’s own, under Models, applying to new chats', () => {
    expect(row).toMatchObject({
      kind: 'model',
      default: 'session',
      section: 'safeguards',
      timing: 'chat',
    });
  });

  it('is no longer a file-only key: the registry and the file-only list never both name it', () => {
    expect(Object.keys(OTHER_OPERATOR_SETTINGS)).not.toContain('reviewer.model');
  });

  it('takes a catalog id of 1 to 200 characters, and nothing else', () => {
    if (row === undefined) throw new Error('The row is missing.');
    expect(settingValueFits(row, FLASH_LITE)).toBe(true);
    expect(settingValueFits(row, 'session')).toBe(true);
    expect(settingValueFits(row, '')).toBe(false);
    expect(settingValueFits(row, 'x'.repeat(200))).toBe(true);
    expect(settingValueFits(row, 'x'.repeat(201))).toBe(false);
    expect(settingValueFits(row, 7)).toBe(false);
    expect(settingValueFits(row, true)).toBe(false);
  });
});

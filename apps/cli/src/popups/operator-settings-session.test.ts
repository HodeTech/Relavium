import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GlobalConfigSchema } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadConfigFile, loadResolvedConfig } from '../config/load.js';
import {
  OPERATOR_SETTINGS,
  OTHER_OPERATOR_SETTINGS,
  settingId,
} from '../config/operator-settings.js';
import { globalConfigPath } from '../config/write.js';
import { createOperatorSettingsPort, type SettingsSection } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { routePopupLine } from './popup-route.js';
import { currentStep } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';
import type { SettingsPort } from './settings-port.js';

describe('operator Settings', () => {
  let home: string;
  let cwd: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-operator-settings-'));
    cwd = join(home, 'project');
    mkdirSync(cwd);
  });
  afterEach(() => rmSync(home, { force: true, recursive: true }));

  const rig = (
    section?: SettingsSection,
    options: { configPath?: string; surface?: SettingsPort['surface'] } = {},
  ) => {
    const state = settingsRig();
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd, home, configPath: options.configPath }),
      true,
    );
    const port = createOperatorSettingsPort(
      runtime,
      cwd,
      { configPath: options.configPath },
      () => {},
    );
    const opened = openOperatorSettings(
      {
        host: state.host,
        port: { surface: options.surface ?? 'home', operator: port, announce: () => {} },
        command: 'operator',
        section,
        origin: options.surface === undefined ? 'home' : 'chat',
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
    return {
      ...state,
      key,
      step,
      port,
      answer: () => key('y', { ctrl: true }),
      stored: () => loadConfigFile(port.target, GlobalConfigSchema),
      bytes: () => readFileSync(port.target, 'utf8'),
    };
  };

  it('covers every supported operator config field with an editor or an explicit disposition', () => {
    const { shape } = GlobalConfigSchema;
    const tables = ['preferences', 'instructions', 'notes', 'skills', 'undo', 'catalog'] as const;
    const tableNames: ReadonlySet<string> = new Set(tables);
    const paths = [
      ...Object.keys(shape).filter((key) => !tableNames.has(key)),
      ...tables.flatMap((table) => {
        const schema = shape[table].unwrap();
        const object = schema instanceof z.ZodEffects ? schema.innerType() : schema;
        return Object.keys(object.shape).map((key) => `${table}.${key}`);
      }),
    ];
    expect(
      [...OPERATOR_SETTINGS.map(settingId), ...Object.keys(OTHER_OPERATOR_SETTINGS)].sort(),
    ).toEqual(paths.sort());
  });

  it('opens and discards a number without a write, then saves and removes the operator limit', () => {
    const test = rig('limits');
    expect(test.rows().all[0]).toBe('Session turns Off');
    test.key('', ENTER);
    expect(test.step().state.filter).toBe('50');
    test.key('4');
    test.key('2');
    test.key('', ESC);
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ENTER);
    test.settle();
    test.host.paste(' 40 ');
    test.key('', ENTER);
    expect(test.stored()?.preferences?.max_turns).toBe(40);
    const saved = test.step().state.content;
    expect(saved.kind === 'list' ? saved.lead : undefined).toContain('Saved Session turns');
    test.key('d');
    expect(test.stored()?.preferences?.max_turns).toBeUndefined();
  });

  it('rejects fractions and pasted control sequences without saving', () => {
    const test = rig('limits');
    test.key('', ENTER);
    test.settle();
    test.host.paste('3.5' + String.fromCharCode(10) + '12');
    test.key('', ENTER);
    const invalid = test.step().state.content;
    expect(invalid.kind === 'report' ? invalid.lines : undefined).toContain(
      'Enter a whole number in the displayed range.',
    );
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ESC);
    expect(test.rows().all[0]).toBe('Session turns Off');
  });

  it('preserves comments on a no-op and rejects a stale guarded write to the explicit operator path', () => {
    const file = join(cwd, 'operator.toml');
    const original = '# keep this comment\n[preferences]\nmax_turns = 40\n';
    writeFileSync(file, original);
    const test = rig('limits', { configPath: file });
    test.key('', ENTER);
    test.key('', ENTER);
    expect(test.bytes()).toBe(original);
    const unchanged = test.step().state.content;
    expect(unchanged.kind === 'list' ? unchanged.lead : undefined).toContain('Already set');
    test.key('', ENTER);
    test.key('5');
    test.key('5');
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    expect(test.bytes()).toBe(original);
    const concurrent = original + 'attention_bell = false\n';
    writeFileSync(file, concurrent);
    test.answer();
    expect(test.bytes()).toBe(concurrent);
    const stale = test.step().state.content;
    expect(stale.kind === 'report' ? stale.lines : undefined).toContain(
      'File changed. Review the current value and retry.',
    );
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('does not confirm catalog egress with Enter, a paste, or a sheet displacing the popup', () => {
    const test = rig('requests');
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    test.settle();
    test.host.paste(String.fromCharCode(25));
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ENTER);
    test.host.sheetArrived();
    test.answer();
    expect(test.host.getSnapshot().open).toBe(false);
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });

  it('guards shortening Undo retention and retains the unrelated operator values', () => {
    const test = rig('context');
    for (let i = 0; i < 5; i++) test.key('', DOWN);
    test.key('', ENTER);
    test.key('2');
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.answer();
    expect(test.stored()?.undo?.retention_days).toBe(2);
  });

  it('routes a safe section argument on each host and reserves install details for the Home', () => {
    const { port } = rig();
    for (const surface of ['home', 'home-chat', 'standalone-chat'] as const) {
      const settings: SettingsPort = { surface, operator: port, announce: () => {} };
      expect(routePopupLine('/settings limits', { doctor: false, settings })).toEqual({
        kind: 'operator-settings',
        section: 'limits',
      });
      expect(routePopupLine('/settings limits 4', { doctor: false, settings })).toBeUndefined();
      expect(routePopupLine('/settings install', { doctor: false, settings }) !== undefined).toBe(
        surface === 'home',
      );
    }
  });
});

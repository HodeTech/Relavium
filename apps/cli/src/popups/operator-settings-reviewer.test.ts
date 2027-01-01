import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GlobalConfigSchema } from '@relavium/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadConfigFile, loadResolvedConfig } from '../config/load.js';
import { OPERATOR_SETTINGS, settingEffect, settingId } from '../config/operator-settings.js';
import { globalConfigPath } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { currentStep } from './popup-reducer.js';
import { DOWN, ENTER, ESC, UP, settingsRig } from './settings.test-support.js';

/**
 * The reviewer in `/settings` ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 9): its mode, time limit and call cap are the operator's own rows under Auto & safeguards, written to the operator's file only; turning it
 * on or into shadow is a guarded save that says what leaves the machine. Its model is a list picked from the catalog (operator-settings-reviewer-model.test.ts).
 */
describe('the reviewer in operator Settings', () => {
  let home: string;
  let cwd: string;
  beforeAll(preparePermissionState);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-settings-reviewer-'));
    cwd = join(home, 'project');
    mkdirSync(cwd);
  });
  afterEach(() => rmSync(home, { force: true, recursive: true }));

  const rig = () => {
    const state = settingsRig();
    const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
    const port = createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => {});
    const opened = openOperatorSettings(
      {
        host: state.host,
        port: { surface: 'home', operator: port, announce: () => {} },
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
      for (let guard = 0; guard < 8 && state.rows().highlighted !== id; guard += 1) key('', DOWN);
      expect(state.rows().highlighted).toBe(id);
    };
    return {
      ...state,
      key,
      goTo,
      step,
      answer: () => key('y', { ctrl: true }),
      stored: () => loadConfigFile(port.target, GlobalConfigSchema),
      bytes: () => readFileSync(port.target, 'utf8'),
    };
  };

  it('lists the mode, the model, the time limit and the call cap under Auto & safeguards, each at its default', () => {
    // The acceptance of auto's risks is the section's own first row (it cannot be written from here); the reviewer's four follow it.
    expect(rig().rows().all.slice(-4)).toEqual([
      'Reviewer mode Off',
      'Reviewer model Session model',
      'Reviewer time limit 8000',
      'Reviewer calls per chat 50',
    ]);
  });

  it('keeps the rows in the registry, writing only the reviewer table of the operator’s file', () => {
    const reviewerRows = OPERATOR_SETTINGS.filter((row) => row.table === 'reviewer');
    expect(reviewerRows.map(settingId)).toEqual([
      'reviewer.mode',
      'reviewer.model',
      'reviewer.timeout_ms',
      'reviewer.max_calls_per_session',
    ]);
    expect(reviewerRows.every((row) => row.section === 'safeguards')).toBe(true);
  });

  it('turning it on is a guarded save that says what is sent, and writes nothing until it is answered', () => {
    const test = rig();
    test.goTo('reviewer.mode');
    test.key('', ENTER);
    test.key('', DOWN);
    test.key('', DOWN);
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeDefined();
    const disclosure = test.step().state.content;
    const text = disclosure.kind === 'report' ? disclosure.lines.join(' ') : '';
    expect(text).toContain('provider');
    expect(text).toContain('can be wrong');
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.key('', ESC);
    expect(existsSync(globalConfigPath(home))).toBe(false);
    test.goTo('reviewer.mode');
    test.key('', ENTER);
    test.key('', DOWN);
    test.key('', DOWN);
    test.key('', ENTER);
    test.answer();
    expect(test.stored()?.reviewer).toEqual({ mode: 'on' });
  });

  it('turning it off again is not guarded: it only removes what was granted', () => {
    const test = rig();
    test.goTo('reviewer.mode');
    test.key('', ENTER);
    test.key('', DOWN);
    test.key('', DOWN);
    test.key('', ENTER);
    test.answer();
    expect(test.stored()?.reviewer?.mode).toBe('on');
    test.goTo('reviewer.mode');
    test.key('', ENTER);
    test.key('', UP);
    test.key('', UP);
    test.key('', ENTER);
    expect(test.step().spec.chord).toBeUndefined();
    expect(test.stored()?.reviewer?.mode).not.toBe('on');
  });

  it('takes a time limit inside its bounds', () => {
    const test = rig();
    test.goTo('reviewer.timeout_ms');
    test.key('', ENTER);
    test.settle();
    test.host.paste('12000');
    test.key('', ENTER);
    expect(test.stored()?.reviewer?.timeout_ms).toBe(12000);
  });

  it('refuses a time limit outside them, and writes nothing', () => {
    const test = rig();
    test.goTo('reviewer.timeout_ms');
    test.key('', ENTER);
    test.settle();
    test.host.paste('1000');
    test.key('', ENTER);
    const body = test.step().state.content;
    expect(body.kind === 'report' ? body.lines.join(' ') : '').toContain('displayed range');
    expect(existsSync(globalConfigPath(home))).toBe(false);
  });
});

describe('what saving the reviewer’s mode says', () => {
  it('on and shadow say what is sent; off says nothing', () => {
    const on = settingEffect('reviewer.mode', 'off', 'on');
    const shadow = settingEffect('reviewer.mode', 'off', 'shadow');
    for (const effect of [on, shadow]) {
      expect(effect).toContain('your eligible recent typed messages and the command as shown');
      expect(effect).toContain('the session’s model provider');
    }
    expect(on).toContain('can be wrong');
    expect(shadow).toContain('leaves approval to you');
    expect(settingEffect('reviewer.mode', 'on', 'off')).toBeUndefined();
    expect(settingEffect('reviewer.mode', 'on', 'on')).toBeUndefined();
  });

  it.each([true, false])('warns about a stored usage preference even when %s', (value) => {
    expect(settingEffect('preferences.stop_on_unknown_usage', undefined, value)).toContain(
      'older CLI',
    );
    expect(settingEffect('preferences.stop_on_unknown_usage', value, undefined)).toBeUndefined();
  });
  it('is nothing for the two numbers', () => {
    expect(settingEffect('reviewer.timeout_ms', 8000, 12000)).toBeUndefined();
    expect(settingEffect('reviewer.max_calls_per_session', 50, 5)).toBeUndefined();
  });
});

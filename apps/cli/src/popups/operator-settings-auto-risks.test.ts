/**
 * The `/settings` row for the acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): it reads the live value, offers the text read-only and a withdrawal only while the current text is accepted, and it can NEVER write the
 * acceptance: the one write the row has removes the key and nothing else.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUTO_RISKS_REFUSAL,
  AUTO_RISKS_WITHDRAWN_NOTICE,
  WITHDRAW_EFFECT,
} from '../chat/auto-risks-text.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { AUTO_RISKS_ROW_ID } from './auto-risks-settings.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { currentStep } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig } from './settings.test-support.js';

describe('the `/settings` row for auto’s risks', () => {
  let home: string;
  let cwd: string;
  beforeAll(preparePermissionState);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-settings-'));
    cwd = join(home, 'project');
    mkdirSync(cwd);
    mkdirSync(join(home, '.relavium'));
  });
  afterEach(() => rmSync(home, { force: true, recursive: true }));

  const configPath = (): string => join(home, '.relavium', 'config.toml');

  const rig = (config: string) => {
    writeFileSync(configPath(), config);
    const state = settingsRig();
    const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
    const afterWithdrawn = vi.fn();
    const port = createOperatorSettingsPort(
      runtime,
      cwd,
      { configPath: undefined },
      () => {},
      afterWithdrawn,
    );
    const opened = openOperatorSettings(
      {
        host: state.host,
        port: { surface: 'home', operator: port, announce: (text) => state.announced.push(text) },
        command: 'operator',
        section: 'safeguards',
        origin: 'home',
      },
      port,
    );
    expect(opened.opened).toBe(true);
    const key = (input: string, event: Parameters<typeof state.press>[1] = {}) => {
      state.settle();
      state.press(input, event);
    };
    const toRow = (): void => {
      for (let i = 0; i < 30 && state.rows().highlighted !== AUTO_RISKS_ROW_ID; i += 1)
        key('', DOWN);
      expect(state.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    };
    const lines = (): readonly string[] => {
      const { content } = currentStep(state.host.getSnapshot().frame!).state;
      return content.kind === 'report' ? content.lines : [];
    };
    /** The letters and the `Enter` the highlighted row offers now, as the frame's legend is built from them. */
    const offered = (): {
      readonly controls: readonly string[];
      readonly enter: string | undefined;
    } => {
      const { spec } = currentStep(state.host.getSnapshot().frame!);
      return { controls: (spec.controls ?? []).map((control) => control.key), enter: spec.enter };
    };
    return {
      ...state,
      key,
      toRow,
      lines,
      offered,
      runtime,
      afterWithdrawn,
      row: () => state.rows().all.find((line) => line.startsWith('Auto mode risks')),
    };
  };

  it('says `not accepted` with nothing stored, and `accepted (version N)` with the current text accepted', () => {
    expect(rig('').row()).toBe('Auto mode risks not accepted');
    expect(rig(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`).row()).toBe(
      'Auto mode risks accepted (version 6)',
    );
  });

  it('`Enter` opens the text read-only, and `Esc` returns: neither writes the file', () => {
    const t = rig('[preferences]\ntheme = "kept"\n');
    t.toRow();
    const before = readFileSync(configPath(), 'utf8');
    t.key('', ENTER);
    expect(t.lines()[0]).toBe('Not accepted. Use /mode to accept.');
    expect(t.lines().join('\n')).toContain('Before you use auto');
    t.key('', ESC);
    expect(t.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    expect(readFileSync(configPath(), 'utf8')).toBe(before);
    expect(t.runtime.authority.acceptance.accepted()).toBe(false);
  });

  it('the withdrawal is offered only while accepted: `d` on a row that is not accepted opens nothing and writes nothing', () => {
    const t = rig('[preferences]\ntheme = "kept"\n');
    t.toRow();
    const before = readFileSync(configPath(), 'utf8');
    const depth = t.host.getSnapshot().depth;
    t.key('d');
    expect(t.host.getSnapshot().depth).toBe(depth);
    expect(readFileSync(configPath(), 'utf8')).toBe(before);
    expect(t.afterWithdrawn).not.toHaveBeenCalled();
  });

  it('a list that was drawn while accepted does not open the withdrawal once the live value has narrowed elsewhere (the handler reads the live value, not the drawn row)', () => {
    const t = rig(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    t.toRow();
    // Another chat of this process, another process, or the person in another popup withdrew the acceptance after this list was drawn.
    writeFileSync(configPath(), '[preferences]\ntheme = "withdrawn elsewhere"\n');
    const depth = t.host.getSnapshot().depth;
    t.key('d');
    expect(t.host.getSnapshot().depth).toBe(depth);
    expect(t.afterWithdrawn).not.toHaveBeenCalled();
  });

  it('`d` then `Ctrl+Y` removes the key and only the key, narrows the live value, moves the chat in front, and says what follows', () => {
    const t = rig(
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ntheme = "kept"\n`,
    );
    t.toRow();
    t.key('d');
    expect(t.lines().join(' ').replace(/\s+/gu, ' ')).toContain(WITHDRAW_EFFECT);
    expect(readFileSync(configPath(), 'utf8')).toContain('auto_risks_accepted');
    t.key('y', { ctrl: true });
    const written = readFileSync(configPath(), 'utf8');
    expect(written).not.toContain('auto_risks_accepted');
    expect(written).toContain('theme = "kept"');
    expect(t.runtime.authority.acceptance.accepted()).toBe(false);
    expect(t.afterWithdrawn).toHaveBeenCalledTimes(1);
    expect(t.announced).toContain(AUTO_RISKS_WITHDRAWN_NOTICE);
  });

  it('a write that is refused changes nothing, names the closed reason (never the path), and leaves the acceptance standing', () => {
    const t = rig(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    const real = join(home, 'real.toml');
    writeFileSync(real, `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    rmSync(configPath());
    symlinkSync(real, configPath());
    t.toRow();
    t.key('d');
    t.key('y', { ctrl: true });
    const screen = t.lines().join('\n');
    const { content } = currentStep(t.host.getSnapshot().frame!).state;
    const said = content.kind === 'error' ? `${content.what} ${content.next}` : screen;
    expect(said).toContain(AUTO_RISKS_REFUSAL.symlink);
    expect(said).not.toContain(home);
    expect(readFileSync(real, 'utf8')).toContain('auto_risks_accepted');
    expect(t.runtime.authority.acceptance.accepted()).toBe(true);
    expect(t.afterWithdrawn).not.toHaveBeenCalled();
    expect(t.announced).not.toContain(AUTO_RISKS_WITHDRAWN_NOTICE);
  });

  it('`Esc` on the withdrawal’s line writes nothing', () => {
    const t = rig(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    t.toRow();
    t.key('d');
    t.key('', ESC);
    expect(readFileSync(configPath(), 'utf8')).toContain('auto_risks_accepted');
    expect(t.runtime.authority.acceptance.accepted()).toBe(true);
  });

  it('in the search results the row is opened, never withdrawn: `[d]` is not offered there and `Enter` still goes to the setting', () => {
    const t = rig(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    t.toRow();
    // The control of the case below: the section's own list does offer the withdrawal while the acceptance stands.
    expect(t.offered().controls).toContain('d');
    t.key('/');
    t.settle();
    t.host.paste('Auto mode risks');
    expect(t.rows().all).toEqual(['Auto & safeguards / Auto mode risks accepted (version 6)']);
    expect(t.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    expect(t.offered().controls).not.toContain('d');
    expect(t.offered().enter).toBe('go to setting');
    // `Enter` goes to the row in its own section, where the withdrawal is offered: nothing opened over the results.
    const depth = t.host.getSnapshot().depth;
    t.key('', ENTER);
    expect(t.host.getSnapshot().depth).toBe(depth);
    expect(t.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    expect(t.offered().controls).toContain('d');
  });

  it('a `d` on a row drawn as accepted, after the record went elsewhere, draws the list again: the row reads `not accepted`, has no `[d]`, and nothing opens', () => {
    const t = rig(
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ntheme = "kept"\n`,
    );
    t.toRow();
    expect(t.row()).toBe('Auto mode risks accepted (version 6)');
    expect(t.offered().controls).toContain('d');
    // Another process, or another popup, withdrew the acceptance after this list was drawn.
    writeFileSync(configPath(), '[preferences]\ntheme = "kept"\n');
    const depth = t.host.getSnapshot().depth;
    t.key('d');
    expect(t.host.getSnapshot().depth).toBe(depth); // no withdrawal line opened
    expect(t.row()).toBe('Auto mode risks not accepted');
    expect(t.offered().controls).not.toContain('d');
    expect(t.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    expect(readFileSync(configPath(), 'utf8')).toBe('[preferences]\ntheme = "kept"\n');
    expect(t.afterWithdrawn).not.toHaveBeenCalled();
    expect(t.announced).toEqual([]);
  });
});

/**
 * A popup that opens shows the FILE's truth about the acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3), not what this process last saw: another process (a second terminal, the person's editor) may have accepted or withdrawn since. Over a real
 * starting-mode runtime and a real global config the test rewrites between two openings: the `/settings` row and its `[d]`, and the `/mode`
 * popup's `Enter` on `auto` (it applies at once when the file says accepted, and opens the text when it does not).
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { autoRisksMemberOf } from '../chat/auto-risks-store.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { AUTO_RISKS_ROW_ID, AUTO_RISKS_WITHDRAW_KEY } from './auto-risks-settings.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import { currentStep } from './popup-reducer.js';
import { depth, END, openMember, spec } from './risks-rig.test-support.js';
import { DOWN, ENTER, fakeModeMember, settingsRig } from './settings.test-support.js';

const ACCEPTED = `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ntheme = "kept"\n`;
const NOT_ACCEPTED = '[preferences]\ntheme = "kept"\n';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A starting-mode runtime over a real home whose global config holds `config` (read once, as an invocation reads it at its start). */
function fixture(config: string) {
  const root = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-reread-'));
  roots.push(root);
  const home = join(root, 'home');
  const cwd = join(root, 'workspace');
  mkdirSync(join(home, '.relavium'), { recursive: true });
  mkdirSync(cwd);
  const configPath = join(home, '.relavium', 'config.toml');
  writeFileSync(configPath, config);
  const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
  return {
    runtime,
    cwd,
    /** Another process rewrote the person's file. */
    rewrite: (text: string): void => {
      writeFileSync(configPath, text);
    },
  };
}

/** The `/settings` popup opened on its own rig; closed and opened again for the second look. */
function settingsAt(f: ReturnType<typeof fixture>) {
  const port = createOperatorSettingsPort(f.runtime, f.cwd, { configPath: undefined }, () => {});
  const state = settingsRig();
  const open = (): void => {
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
    state.settle();
  };
  /** The acceptance row as the list on screen draws it: what it says and the letters it answers to. */
  const row = () => {
    const frame = state.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('no popup is open');
    const { content } = currentStep(frame).state;
    if (content.kind !== 'list') throw new Error(`a list, not ${content.kind}`);
    const found = content.rows.find((candidate) => candidate.id === AUTO_RISKS_ROW_ID);
    if (found === undefined) throw new Error('the acceptance row is not listed');
    return {
      detail: found.detail,
      withdrawOffered: found.controls?.some((c) => c.key === AUTO_RISKS_WITHDRAW_KEY) === true,
    };
  };
  /** `Enter` on the acceptance row of the list on screen: the first line of the text it opens says whether the record stands. */
  const readerLine = (): string | undefined => {
    for (let i = 0; i < 30 && state.rows().highlighted !== AUTO_RISKS_ROW_ID; i += 1) {
      state.settle();
      state.press('', DOWN);
    }
    expect(state.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    state.settle();
    state.press('', ENTER);
    const frame = state.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('no popup is open');
    const { content } = currentStep(frame).state;
    return content.kind === 'report' ? content.lines[0] : undefined;
  };
  return { open, row, readerLine, close: () => state.host.closeAll('command') };
}

describe('the text `Enter` opens from a `/settings` list drawn before another process changed the record', () => {
  it('drawn accepted, withdrawn in the file since: the text says it is not accepted', () => {
    const f = fixture(ACCEPTED);
    const s = settingsAt(f);
    s.open();
    f.rewrite(NOT_ACCEPTED);
    expect(s.readerLine()).toBe('Not accepted. Use /mode to accept.');
  });

  it('drawn not accepted, accepted in the file since: the text says which version', () => {
    const f = fixture(NOT_ACCEPTED);
    const s = settingsAt(f);
    s.open();
    f.rewrite(ACCEPTED);
    expect(s.readerLine()).toBe('Accepted: version 6');
  });
});

describe('the `/settings` row for auto’s risks after another process changed the record', () => {
  it('accepted when this process last looked, withdrawn in the file since: the next opening says `not accepted` and offers no `[d]`', () => {
    const f = fixture(ACCEPTED);
    const s = settingsAt(f);
    s.open();
    expect(s.row()).toEqual({ detail: 'accepted (version 6)', withdrawOffered: true });
    s.close();
    f.rewrite(NOT_ACCEPTED);
    s.open();
    expect(s.row()).toEqual({ detail: 'not accepted', withdrawOffered: false });
  });

  it('not accepted when this process last looked, accepted in the file since: the next opening says `accepted (version 6)` and offers `[d]`', () => {
    const f = fixture(NOT_ACCEPTED);
    const s = settingsAt(f);
    s.open();
    expect(s.row()).toEqual({ detail: 'not accepted', withdrawOffered: false });
    s.close();
    f.rewrite(ACCEPTED);
    s.open();
    expect(s.row()).toEqual({ detail: 'accepted (version 6)', withdrawOffered: true });
  });
});

describe('`Enter` on `auto` in the `/mode` popup after another process changed the record', () => {
  /** A chat in `ask` whose `/mode` popup reads the acceptance through the product's own member over the runtime. */
  function modeAt(f: ReturnType<typeof fixture>) {
    const fake = fakeModeMember({ current: 'ask', startup: 'ask' });
    const autoRisks = autoRisksMemberOf(
      f.runtime,
      () => f.cwd,
      () => '~/.relavium/config.toml',
    );
    return { fake, autoRisks };
  }

  it('accepted in the file since this process started: `Enter` applies auto at once, with no text first', () => {
    const f = fixture(NOT_ACCEPTED);
    const { fake, autoRisks } = modeAt(f);
    f.rewrite(ACCEPTED);
    const r = openMember({ ...fake.member, autoRisks });
    r.press('', END);
    r.press('', ENTER);
    expect(depth(r)).toBe(0);
    expect(fake.applied).toEqual(['auto']);
  });

  it('withdrawn in the file since this process started: `Enter` opens the text and applies nothing', () => {
    const f = fixture(ACCEPTED);
    const { fake, autoRisks } = modeAt(f);
    f.rewrite(NOT_ACCEPTED);
    const r = openMember({ ...fake.member, autoRisks });
    r.press('', END);
    r.press('', ENTER);
    expect(depth(r)).toBe(2);
    expect(spec(r)?.id).toBe('risks');
    expect(fake.applied).toEqual([]);
  });
});

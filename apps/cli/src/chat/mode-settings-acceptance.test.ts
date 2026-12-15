/**
 * The startup default that carries the acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the person read the text in `Risks`, and the ONE confirmation that follows asks the acceptance and the default together, writes
 * `auto_risks_accepted` and `default_mode` in ONE publication, and moves the live value only after it. A new file: the count of
 * `mode-settings.test.ts` is pinned by the secrets and causal controls.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AUTO_RISKS_VERSION, type ChatMode } from '@relavium/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadResolvedConfig } from '../config/load.js';
import {
  NATIVE_PROMPT_CANCEL,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { acceptAndSaveWriterQuestion } from './auto-risks-text.js';
import { MODE_EFFECT } from './mode-effects.js';
import {
  runModeSettings,
  runStartupDefaultSave,
  type ModeSettingsOptions,
  type StartupDefaultSaveOptions,
} from './mode-settings.js';
import { createStartingModeRuntime } from './starting-mode.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A startup-default save over a real config file and runtime, on a flow of fakes whose confirmations the test answers. */
function fixture(initial: ChatMode = 'ask', accepted = false, interactive = true) {
  const root = mkdtempSync(join(tmpdir(), 'relavium-mode-startup-'));
  roots.push(root);
  const home = join(root, 'home');
  const cwd = join(root, 'workspace');
  mkdirSync(join(home, '.relavium'), { recursive: true });
  mkdirSync(cwd);
  const configPath = join(home, '.relavium', 'config.toml');
  const original = `[preferences]\n${accepted ? `auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n` : ''}default_mode = "${initial}"\ntheme = "kept"\n`;
  writeFileSync(configPath, original);
  const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), interactive);
  const confirmations: Array<boolean | symbol> = [];
  const select = vi.fn<NativePromptFlow['select']>(() => Promise.resolve(NATIVE_PROMPT_CANCEL));
  const confirm = vi.fn<NativePromptFlow['confirm']>(async () => {
    await Promise.resolve();
    return confirmations.shift() ?? NATIVE_PROMPT_CANCEL;
  });
  const flow = {
    begin: vi.fn(() => new AbortController().signal),
    end: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(),
    note: vi.fn(),
    busy: vi.fn(),
    select,
    confirm,
    pick: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
    text: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
    password: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
  } satisfies NativePromptFlow;
  const notice = vi.fn<(text: string) => void>();
  const publish = vi.fn<ModeSettingsOptions['publish']>((prepared, assertAdmitting) =>
    prepared.publish(assertAdmitting),
  );
  const options: StartupDefaultSaveOptions = {
    runtime,
    cwd,
    interactive,
    flow,
    publish,
    assertAdmitting: () => {},
    notice,
  };
  return { options, runtime, flow, confirmations, publish, notice, configPath, original, cwd };
}

describe('saving `auto` as the startup default with the acceptance', () => {
  it('asks the ONE acceptance-and-default question (no risk sentence: the text was read), defaulting to No', async () => {
    const f = fixture('ask');
    f.confirmations.push(false);
    await runStartupDefaultSave({ ...f.options, acceptRisks: true }, 'auto');
    expect(f.flow.confirm).toHaveBeenCalledExactlyOnceWith(acceptAndSaveWriterQuestion(), false);
    expect(f.publish).not.toHaveBeenCalled();
    expect(readFileSync(f.configPath, 'utf8')).toBe(f.original);
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
  });

  it('confirmed, it writes BOTH keys in one publication, keeps the other preferences, and only then moves the live value', async () => {
    const f = fixture('ask');
    f.confirmations.push(true);
    let acceptedAtPublish: boolean | undefined;
    f.publish.mockImplementationOnce((prepared, assertAdmitting) => {
      acceptedAtPublish = f.runtime.authority.acceptance.accepted();
      return Promise.resolve(prepared.publish(assertAdmitting));
    });
    await runStartupDefaultSave({ ...f.options, acceptRisks: true }, 'auto');
    expect(f.publish).toHaveBeenCalledOnce();
    const saved = readFileSync(f.configPath, 'utf8');
    expect(saved).toContain(`auto_risks_accepted = ${AUTO_RISKS_VERSION}`);
    expect(saved).toContain('default_mode = "auto"');
    expect(saved).toContain('theme = "kept"');
    expect(acceptedAtPublish, 'the live value follows the write, not the question').toBe(false);
    expect(f.runtime.authority.acceptance.accepted()).toBe(true);
  });

  it('a cancelled card writes neither key and accepts nothing', async () => {
    const f = fixture('ask');
    f.confirmations.push(NATIVE_PROMPT_CANCEL);
    await runStartupDefaultSave({ ...f.options, acceptRisks: true }, 'auto');
    expect(readFileSync(f.configPath, 'utf8')).toBe(f.original);
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
  });

  it('a mode other than `auto` never carries the acceptance, even when the flag is set', async () => {
    const f = fixture('ask');
    f.confirmations.push(true);
    await runStartupDefaultSave({ ...f.options, acceptRisks: true }, 'plan');
    const saved = readFileSync(f.configPath, 'utf8');
    expect(saved).toContain('default_mode = "plan"');
    expect(saved).not.toContain('auto_risks_accepted');
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
  });

  it('without the flag `auto` is saved as before, with its risk sentence, and the acceptance is NOT written (the row cannot accept)', async () => {
    const f = fixture('ask');
    f.confirmations.push(true);
    await runStartupDefaultSave(f.options, 'auto');
    expect(f.flow.confirm).toHaveBeenCalledExactlyOnceWith(
      `${MODE_EFFECT.auto.full} Save auto as the global startup default?`,
      false,
    );
    expect(readFileSync(f.configPath, 'utf8')).not.toContain('auto_risks_accepted');
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
  });

  it('a stored newer version is not lowered by the acceptance', async () => {
    const f = fixture('ask');
    writeFileSync(f.configPath, '[preferences]\nauto_risks_accepted = 7\ndefault_mode = "ask"\n');
    f.confirmations.push(true);
    await runStartupDefaultSave({ ...f.options, acceptRisks: true }, 'auto');
    expect(readFileSync(f.configPath, 'utf8')).toContain('auto_risks_accepted = 7');
  });
});

describe('the picker of the current mode in a chat', () => {
  it('never offers `auto` (it needs the text and the acceptance, and is chosen in `/mode`), and a chat already in `auto` opens on the startup-default row', async () => {
    const f = fixture('ask');
    const onCurrentMode = vi.fn<(mode: ChatMode) => void>();

    await runModeSettings({ ...f.options, currentMode: () => 'auto', onCurrentMode });

    const question = f.flow.select.mock.calls[0]?.[0];
    const offered = question?.options.map((option) => option.value) ?? [];
    expect(offered).not.toContain('auto');
    expect(offered).toContain('save-startup');
    expect(question?.initialValue, 'a row that is offered, not the `auto` that is not').toBe(
      'save-startup',
    );
    expect(onCurrentMode).not.toHaveBeenCalled();
  });

  it.each(['ask', 'plan', 'accept-edits'] as const)(
    'a chat in `%s` opens on its own mode',
    async (current) => {
      const f = fixture('ask');
      await runModeSettings({ ...f.options, currentMode: () => current, onCurrentMode: vi.fn() });
      expect(f.flow.select.mock.calls[0]?.[0].initialValue).toBe(current);
    },
  );
});

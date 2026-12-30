import { mkdtempSync, mkdirSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { procedureOptions } from './procedure-options.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { authoringChoices, createAuthoringPort } from './flow.js';
import { createStartingModeRuntime, startingModePreference } from '../chat/starting-mode.js';
import { loadChatConfig } from '../config/load.js';

it('uses pinned startup observations and refuses repository preferences', () => {
  const home = mkdtempSync(join(tmpdir(), 'review-prefs-'));
  try {
    const cwd = join(home, 'project');
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    const all =
      '[preferences]\nworkflow_examples=true\nworkflow_comparison=true\nworkflow_rehearsal=true\n';
    const project = join(cwd, '.relavium', 'project.toml');
    const off = { examples: false, rehearsal: false, comparison: false };
    const config = join(cwd, 'operator.toml');
    const save = (text: string) => writeFileSync(config, text, { mode: 0o600 });
    save(all + 'default_mode="auto"\n');
    const initial = loadChatConfig({ cwd, home, configPath: config });
    const runtime = createStartingModeRuntime(initial, true);
    const pref = startingModePreference(initial);
    expect(runtime.authority.canStartAuto(pref)).toBe(true);
    const options = { cwd, home, readOperator: () => runtime.read(cwd).globalConfig };
    const port = createAuthoringPort(options, createNativePromptChannel().flow);
    const choices = () => authoringChoices(port).map((v) => v.value);
    expect(procedureOptions(options)).toEqual({
      examples: true,
      rehearsal: true,
      comparison: true,
    });
    expect(choices()).toContain('ci-diagnosis');
    expect(choices()).toContain('review-differences');
    expect(procedureOptions({ cwd, home })).toEqual(off);
    writeFileSync(project, all);
    expect(procedureOptions(options)).toEqual({ ...off, unavailable: true });
    expect(runtime.authority.canStartAuto(pref)).toBe(false);
    expect(choices()).not.toContain('procedure');
    expect(choices()).not.toContain('ci-diagnosis');
    expect(choices()).not.toContain('review-differences');
    expect(choices()).toContain('starter');
    unlinkSync(project);
    save('[preferences]\nworkflow_rehearsal=true\nworkflow_comparison=true\n');
    expect(procedureOptions(options)).toEqual({ ...off, comparison: true });
    expect(choices()).toContain('procedure');
    expect(choices()).not.toContain('ci-diagnosis');
    save('[preferences]\nworkflow_examples=true\n');
    expect(procedureOptions(options)).toEqual({ ...off, examples: true });
    save(all + 'workflow_exampels=true\n');
    expect(procedureOptions(options)).toEqual({ ...off, unavailable: true });
    save(all + 'default_mode="auto"\n');
    expect(choices()).toContain('ci-diagnosis');
    expect(runtime.authority.canStartAuto(pref)).toBe(false);
    const second = createStartingModeRuntime(initial, true);
    save(all);
    expect(
      procedureOptions({ ...options, readOperator: () => second.read(cwd).globalConfig }).examples,
    ).toBe(true);
    expect(second.authority.canStartAuto(pref)).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

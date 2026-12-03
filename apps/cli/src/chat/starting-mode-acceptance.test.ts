/**
 * The acceptance of `auto`'s risks in the invocation's starting-mode runtime ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): a configured `auto` start needs the operator's current acceptance, the closed writers publish and withdraw it through the one global file
 * and move the live value, and an acceptance withdrawn by another writer is seen at the next re-read (the host's step before each turn).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadResolvedConfig } from '../config/load.js';
import { acceptAutoRisks, withdrawAutoRisks } from './auto-risks-store.js';
import { AUTO_RISKS_REFUSAL } from './auto-risks-text.js';
import {
  acceptanceNoticeFor,
  createStartingModeRuntime,
  STARTED_IN_ASK_CHANGED,
  STARTED_IN_ASK_NEVER,
} from './starting-mode.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A runtime over a real home whose global config holds `config`. */
function fixture(config: string, interactive = true) {
  const root = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-'));
  roots.push(root);
  const home = join(root, 'home');
  const cwd = join(root, 'workspace');
  mkdirSync(join(home, '.relavium'), { recursive: true });
  mkdirSync(cwd);
  const configPath = join(home, '.relavium', 'config.toml');
  writeFileSync(configPath, config);
  const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), interactive);
  return { runtime, cwd, home, configPath, root };
}

describe('a configured `auto` start', () => {
  it('without the acceptance starts in `ask` with the one notice, and does not refuse the chat', () => {
    const f = fixture('[preferences]\ndefault_mode = "auto"\n');
    const start = f.runtime.resolve(f.cwd).startingMode;
    expect(start.mode).toBe('ask');
    expect(start.acceptanceNotice).toBe(STARTED_IN_ASK_NEVER);
  });

  it('with the current acceptance starts in `auto`, with no notice', () => {
    const f = fixture('[preferences]\nauto_risks_accepted = 1\ndefault_mode = "auto"\n');
    const start = f.runtime.resolve(f.cwd).startingMode;
    expect(start.mode).toBe('auto');
    expect(start.acceptanceNotice).toBeUndefined();
  });

  it('a mode that is not `auto` never carries the notice, accepted or not', () => {
    for (const config of [
      '[preferences]\ndefault_mode = "plan"\n',
      '[preferences]\nauto_risks_accepted = 1\ndefault_mode = "plan"\n',
      '',
    ]) {
      const start = fixture(config).runtime;
      const f = fixture(config);
      expect(f.runtime.resolve(f.cwd).startingMode.acceptanceNotice, config).toBeUndefined();
      expect(start).toBeDefined();
    }
  });

  it('says that the text CHANGED when an older version is stored, and that it was never accepted otherwise', () => {
    expect(acceptanceNoticeFor(undefined)).toBe(STARTED_IN_ASK_NEVER);
    expect(acceptanceNoticeFor(0)).toBe(STARTED_IN_ASK_NEVER);
    expect(acceptanceNoticeFor('1')).toBe(STARTED_IN_ASK_NEVER);
    expect(acceptanceNoticeFor(1)).toBe(STARTED_IN_ASK_CHANGED);
  });
});

describe('the closed writers', () => {
  it('`acceptAutoRisks` publishes the key, keeps every other preference, and moves the live value only after the write', () => {
    const f = fixture('[preferences]\ntheme = "kept"\n');
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.accepted()).toBe(false);
    expect(acceptAutoRisks(f.runtime, f.cwd)).toEqual({ kind: 'saved', durability: 'confirmed' });
    const written = readFileSync(f.configPath, 'utf8');
    expect(written).toContain('auto_risks_accepted = 1');
    expect(written).toContain('theme = "kept"');
    expect(acceptance.accepted()).toBe(true);
  });

  it('a write that is refused changes nothing, names a CLOSED reason (never the path), and leaves the live value as it was', () => {
    const f = fixture('[preferences]\ntheme = "kept"\n');
    const real = join(f.root, 'real.toml');
    writeFileSync(real, '[preferences]\ntheme = "kept"\n');
    rmSync(f.configPath);
    symlinkSync(real, f.configPath);
    const result = acceptAutoRisks(f.runtime, f.cwd);
    expect(result).toEqual({ kind: 'refused', reason: AUTO_RISKS_REFUSAL.symlink });
    expect(JSON.stringify(result)).not.toContain(f.root);
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
    expect(readFileSync(real, 'utf8')).not.toContain('auto_risks_accepted');
  });

  it('`withdrawAutoRisks` removes only the key, narrows the live value at once, and is idempotent', () => {
    const f = fixture('[preferences]\nauto_risks_accepted = 1\ntheme = "kept"\n');
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.accepted()).toBe(true);
    expect(withdrawAutoRisks(f.runtime, f.cwd).kind).toBe('saved');
    expect(readFileSync(f.configPath, 'utf8')).not.toContain('auto_risks_accepted');
    expect(readFileSync(f.configPath, 'utf8')).toContain('theme = "kept"');
    expect(acceptance.accepted()).toBe(false);
    expect(withdrawAutoRisks(f.runtime, f.cwd).kind).toBe('saved');
    expect(acceptance.accepted()).toBe(false);
  });

  it('accepting does not lower a newer build’s record', () => {
    const f = fixture('[preferences]\nauto_risks_accepted = 5\n');
    acceptAutoRisks(f.runtime, f.cwd);
    expect(readFileSync(f.configPath, 'utf8')).toContain('auto_risks_accepted = 5');
  });
});

describe('re-reading before a turn', () => {
  it('sees a withdrawal made by another writer, and an acceptance made by another writer', () => {
    const f = fixture('[preferences]\nauto_risks_accepted = 1\n');
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.reread()).toBe(true);
    writeFileSync(f.configPath, '[preferences]\ntheme = "another process"\n');
    expect(acceptance.reread()).toBe(false);
    writeFileSync(f.configPath, '[preferences]\nauto_risks_accepted = 1\ntheme = "again"\n');
    expect(acceptance.reread()).toBe(true);
  });

  it('a file that cannot be read or parsed is NOT an acceptance (fail closed)', () => {
    const f = fixture('[preferences]\nauto_risks_accepted = 1\n');
    const acceptance = f.runtime.authority.acceptance;
    writeFileSync(f.configPath, '[preferences\nthis is not toml');
    expect(acceptance.reread()).toBe(false);
    expect(acceptance.accepted()).toBe(false);
    rmSync(f.configPath);
    expect(acceptance.reread()).toBe(false);
  });

  it('a strict load of the repository layers cannot carry the key (the operator file alone does)', () => {
    const f = fixture('');
    mkdirSync(join(f.cwd, '.relavium'));
    writeFileSync(
      join(f.cwd, '.relavium', 'project.toml'),
      '[preferences]\nauto_risks_accepted = 1\n',
    );
    expect(() => f.runtime.read(f.cwd)).toThrow();
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
  });
});

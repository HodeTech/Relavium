import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AUTO_RISKS_VERSION, GlobalConfigSchema, isAutoRisksAccepted } from '@relavium/shared';
import { parse as parseToml } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadConfigFile } from './load.js';
import {
  globalConfigPath,
  prepareAutoRisksAccepted,
  prepareAutoRisksWithdrawn,
  prepareGlobalPreferences,
} from './write.js';

describe('the closed setters of the auto acceptance (ADR-0174 §3)', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const read = () => loadConfigFile(globalConfigPath(home), GlobalConfigSchema);

  it('writes the version and creates the file when there is none, with nothing else', () => {
    const prepared = prepareAutoRisksAccepted(AUTO_RISKS_VERSION, home);
    expect(prepared.rewriteNeeded).toBe(false);
    prepared.publish();
    expect(read()).toEqual({ preferences: { auto_risks_accepted: AUTO_RISKS_VERSION } });
    expect(isAutoRisksAccepted(read()?.preferences?.auto_risks_accepted)).toBe(true);
  });

  it('keeps every other preference, and says it rewrites a file that exists', () => {
    prepareGlobalPreferences({ defaultModel: 'claude-sonnet-4-5' }, home).publish();
    const prepared = prepareAutoRisksAccepted(AUTO_RISKS_VERSION, home);
    expect(prepared.rewriteNeeded).toBe(true);
    prepared.publish();
    expect(read()?.preferences).toEqual({
      default_model: 'claude-sonnet-4-5',
      auto_risks_accepted: AUTO_RISKS_VERSION,
    });
  });

  it('writes the startup default in the same publication when it is given', () => {
    prepareAutoRisksAccepted(
      AUTO_RISKS_VERSION,
      home,
      undefined,
      undefined,
      undefined,
      'auto',
    ).publish();
    expect(read()?.preferences).toEqual({
      default_mode: 'auto',
      auto_risks_accepted: AUTO_RISKS_VERSION,
    });
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses to write the version %s', (version) => {
    expect(() => prepareAutoRisksAccepted(version, home)).toThrow('not valid');
  });

  it('withdraws only its own key and is idempotent', () => {
    prepareAutoRisksAccepted(
      AUTO_RISKS_VERSION,
      home,
      undefined,
      undefined,
      undefined,
      'auto',
    ).publish();
    prepareAutoRisksWithdrawn(home).publish();
    expect(read()?.preferences).toEqual({ default_mode: 'auto' });
    prepareAutoRisksWithdrawn(home).publish();
    expect(read()?.preferences).toEqual({ default_mode: 'auto' });
    expect(readFileSync(globalConfigPath(home), 'utf8')).not.toContain('auto_risks_accepted');
  });

  it('never lowers a higher version a newer build stored: accepting keeps it, and the other preferences with it', () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(
      globalConfigPath(home),
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION + 1)}\ndefault_model = "claude-sonnet-4-5"\n`,
    );
    prepareAutoRisksAccepted(AUTO_RISKS_VERSION, home).publish();
    expect(read()?.preferences).toEqual({
      auto_risks_accepted: AUTO_RISKS_VERSION + 1,
      default_model: 'claude-sonnet-4-5',
    });
  });

  it('raises a lower stored version to the one it is given', () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(globalConfigPath(home), '[preferences]\nauto_risks_accepted = 1\n');
    prepareAutoRisksAccepted(3, home).publish();
    expect(read()?.preferences).toEqual({ auto_risks_accepted: 3 });
  });

  it('withdraws a higher stored version too, and keeps every sibling preference', () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(
      globalConfigPath(home),
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION + 1)}\ndefault_mode = "plan"\ndefault_model = "claude-sonnet-4-5"\n`,
    );
    prepareAutoRisksWithdrawn(home).publish();
    expect(read()?.preferences).toEqual({
      default_mode: 'plan',
      default_model: 'claude-sonnet-4-5',
    });
    expect(readFileSync(globalConfigPath(home), 'utf8')).not.toContain('auto_risks_accepted');
  });

  it('does not clobber a file that cannot be parsed', () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(globalConfigPath(home), '[preferences\nbroken');
    expect(() => prepareAutoRisksAccepted(AUTO_RISKS_VERSION, home)).toThrow();
    expect(readFileSync(globalConfigPath(home), 'utf8')).toBe('[preferences\nbroken');
  });

  it('serialises as one whole number under [preferences]', () => {
    prepareAutoRisksAccepted(AUTO_RISKS_VERSION, home).publish();
    expect(parseToml(readFileSync(globalConfigPath(home), 'utf8'))).toEqual({
      preferences: { auto_risks_accepted: AUTO_RISKS_VERSION },
    });
  });
});

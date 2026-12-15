/**
 * The acceptance of `auto`'s risks in the invocation's starting-mode runtime ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): a configured `auto` start needs the operator's current acceptance, the closed writers publish and withdraw it through the one global file
 * and move the live value, and an acceptance withdrawn by another writer is seen at the next re-read (the host's step before each turn).
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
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
  it('keeps a withheld configured Auto notice when tools refresh', () => {
    const f = fixture('[preferences]\ndefault_mode = "auto"\nauto_risks_accepted = 1\n');
    expect(f.runtime.forBuild(f.cwd, undefined, 'configured-auto').startingMode).toMatchObject({
      mode: 'ask',
      origin: 'configured',
      acceptanceNotice: STARTED_IN_ASK_CHANGED,
    });
  });

  it('without the acceptance starts in `ask` with the one notice, and does not refuse the chat', () => {
    const f = fixture('[preferences]\ndefault_mode = "auto"\n');
    const start = f.runtime.resolve(f.cwd).startingMode;
    expect(start.mode).toBe('ask');
    expect(start.acceptanceNotice).toBe(STARTED_IN_ASK_NEVER);
  });

  it('does not carry a version 5 acceptance into uncapped Auto research', () => {
    const f = fixture('[preferences]\nauto_risks_accepted = 5\ndefault_mode = "auto"\n');
    const start = f.runtime.resolve(f.cwd).startingMode;
    expect(start.mode).toBe('ask');
    expect(start.acceptanceNotice).toBe(STARTED_IN_ASK_CHANGED);
  });

  it('with the current acceptance starts in `auto`, with no notice', () => {
    const f = fixture(
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
    );
    const start = f.runtime.resolve(f.cwd).startingMode;
    expect(start.mode).toBe('auto');
    expect(start.acceptanceNotice).toBeUndefined();
  });

  it('a mode that is not `auto` never carries the notice, accepted or not', () => {
    for (const config of [
      '[preferences]\ndefault_mode = "plan"\n',
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "plan"\n`,
      '',
    ]) {
      const f = fixture(config);
      expect(f.runtime.resolve(f.cwd).startingMode.acceptanceNotice, config).toBeUndefined();
    }
  });

  it('without the acceptance is held back without revoking the startup preference, however often the chat starts', () => {
    const f = fixture('[preferences]\ndefault_mode = "auto"\n');
    const authority = f.runtime.authority;
    const before = authority.revocationRevision;
    for (let start = 0; start < 3; start += 1) {
      const selection = f.runtime.resolve(f.cwd).startingMode;
      expect(selection.mode).toBe('ask');
      expect(selection.acceptanceNotice).toBe(STARTED_IN_ASK_NEVER);
    }
    // A revoked authority could never bring the next start back to `auto`: it must still be the one the operator configured.
    expect(authority.revocationRevision).toBe(before);
  });

  it('starts in `auto` after the person accepts in this chat, and in `ask` with the notice again after they withdraw', () => {
    const f = fixture('[preferences]\ndefault_mode = "auto"\n');
    const before = f.runtime.authority.revocationRevision;
    expect(f.runtime.resolve(f.cwd).startingMode.mode).toBe('ask');

    expect(acceptAutoRisks(f.runtime, f.cwd).kind).toBe('saved');
    const accepted = f.runtime.resolve(f.cwd).startingMode;
    expect(accepted.mode).toBe('auto');
    expect(accepted.acceptanceNotice).toBeUndefined();

    expect(withdrawAutoRisks(f.runtime, f.cwd).kind).toBe('saved');
    const withdrawn = f.runtime.resolve(f.cwd).startingMode;
    expect(withdrawn.mode).toBe('ask');
    expect(withdrawn.acceptanceNotice).toBe(STARTED_IN_ASK_NEVER);
    expect(f.runtime.authority.revocationRevision).toBe(before);

    // Accepting once more still gets `auto`: the withdrawal did not spend the startup preference either.
    expect(acceptAutoRisks(f.runtime, f.cwd).kind).toBe('saved');
    expect(f.runtime.resolve(f.cwd).startingMode.mode).toBe('auto');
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
    expect(written).toContain(`auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}`);
    expect(written).toContain('theme = "kept"');
    expect(acceptance.accepted()).toBe(true);
  });

  it.skipIf(process.platform === 'win32')(
    'a write that is refused changes nothing, names a CLOSED reason (never the path), and leaves the live value as it was',
    () => {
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
    },
  );

  it('`withdrawAutoRisks` removes only the key, narrows the live value at once, and is idempotent', () => {
    const f = fixture(
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ntheme = "kept"\n`,
    );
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
    const f = fixture(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    acceptAutoRisks(f.runtime, f.cwd);
    expect(readFileSync(f.configPath, 'utf8')).toContain(
      `auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}`,
    );
  });
});

describe('a strict load of the operator file', () => {
  it('moves the live acceptance to what the file holds, with no re-read, when another process accepted or withdrew', () => {
    const f = fixture('[preferences]\ntheme = "kept"\n');
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.accepted()).toBe(false);

    // Another process accepted by hand: only the strict load below can tell this one.
    writeFileSync(
      f.configPath,
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ntheme = "other process"\n`,
    );
    f.runtime.read(f.cwd);
    expect(acceptance.accepted()).toBe(true);
    expect(acceptance.stored()).toBe(6);

    writeFileSync(f.configPath, '[preferences]\ntheme = "withdrawn elsewhere"\n');
    f.runtime.read(f.cwd);
    expect(acceptance.accepted()).toBe(false);
    expect(acceptance.stored()).toBeUndefined();
  });
});

describe('re-reading before a turn', () => {
  it('sees a withdrawal made by another writer, and an acceptance made by another writer', () => {
    const f = fixture(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.reread()).toBe(true);
    writeFileSync(f.configPath, '[preferences]\ntheme = "another process"\n');
    expect(acceptance.reread()).toBe(false);
    writeFileSync(
      f.configPath,
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ntheme = "again"\n`,
    );
    expect(acceptance.reread()).toBe(true);
  });

  it('a file that cannot be read or parsed is NOT an acceptance (fail closed)', () => {
    const f = fixture(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    const acceptance = f.runtime.authority.acceptance;
    writeFileSync(f.configPath, '[preferences\nthis is not toml');
    expect(acceptance.reread()).toBe(false);
    expect(acceptance.accepted()).toBe(false);
    rmSync(f.configPath);
    expect(acceptance.reread()).toBe(false);
  });

  it('a file that stays unreadable is not an acceptance on any look at it, however often the host looks: a failed read is never remembered as a good one', () => {
    const f = fixture(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.reread(), 'the control: the file is read and accepted once').toBe(true);
    writeFileSync(f.configPath, '[preferences\nnot toml');
    for (let look = 1; look <= 3; look += 1)
      expect(acceptance.reread(), `look ${String(look)} at the unreadable file`).toBe(false);
  });

  it('a file rewritten in place to a record of the same size is read again: what tells it apart is more than its length', () => {
    const f = fixture(`[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`);
    const acceptance = f.runtime.authority.acceptance;
    expect(acceptance.reread()).toBe(true);
    const before = readFileSync(f.configPath);
    // `1` becomes `0`, which is not a version: same bytes in number, a different record. The clock of a file system can be coarse, so the
    // modification time is moved explicitly: the host must not depend on two writes landing in different ticks.
    writeFileSync(f.configPath, '[preferences]\nauto_risks_accepted = 0\n');
    expect(statSync(f.configPath).size).toBe(before.length);
    const later = new Date(Date.now() + 5000);
    utimesSync(f.configPath, later, later);
    expect(acceptance.reread()).toBe(false);
  });

  it('a strict load of the repository layers cannot carry the key (the operator file alone does)', () => {
    const f = fixture('');
    mkdirSync(join(f.cwd, '.relavium'));
    writeFileSync(
      join(f.cwd, '.relavium', 'project.toml'),
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`,
    );
    expect(() => f.runtime.read(f.cwd)).toThrow();
    expect(f.runtime.authority.acceptance.accepted()).toBe(false);
  });
});

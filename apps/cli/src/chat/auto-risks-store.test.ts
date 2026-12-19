import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
/**
 * The closed setters of the acceptance of `auto`'s risks over real files in a temporary home ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the live value moves only after the write is published, a file that changed under the writer is refused with its own words, a `--config`
 * file is written where it is, a repository layer is never a target, and the `/mode` popup's member shows the file's truth.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadResolvedConfig, MAX_CONFIG_BYTES } from '../config/load.js';
import { globalConfigPath } from '../config/write.js';
import {
  createAutoAcceptance,
  type AutoAcceptance,
  type AutoAcceptanceOptions,
} from './auto-acceptance.js';
import {
  acceptAutoRisks,
  autoRisksMemberOf,
  withdrawAutoRisks,
  type AutoRisksRuntime,
} from './auto-risks-store.js';
import { AUTO_RISKS_REFUSAL } from './auto-risks-text.js';
import { createStartingModeRuntime, StartingModeAuthority } from './starting-mode.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const KEY = `auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}`;

/** A real home and workspace whose global config holds `config`. */
function layout(config: string) {
  const root = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-store-'));
  roots.push(root);
  const home = join(root, 'home');
  const cwd = join(root, 'workspace');
  mkdirSync(join(home, '.relavium'), { recursive: true });
  mkdirSync(cwd);
  const configPath = globalConfigPath(home);
  writeFileSync(configPath, config);
  return { root, home, cwd, configPath };
}

/** The acceptance a runtime would hold for the operator file `config` holds now, over the same file. */
function acceptanceOver(initial: unknown, read: AutoAcceptanceOptions['read']): AutoAcceptance {
  return createAutoAcceptance({ initial, read });
}

/**
 * The runtime of the setters, built by hand over `authority` so a test can see what the writers do to it. `configPath` is the file they write.
 */
function runtimeOver(
  f: { readonly home: string },
  authority: StartingModeAuthority,
  configPath: string,
): AutoRisksRuntime {
  return {
    authority,
    homeDir: f.home,
    configPath,
    configWriteDirectories: (cwd) => [cwd],
  };
}

/** An authority that runs `onRevoke` once, when the writers' observer revokes it (it does, during preparation, for a source that is not `auto`). */
class HookedAuthority extends StartingModeAuthority {
  private hook: (() => void) | undefined;

  arm(hook: () => void): void {
    this.hook = hook;
  }

  override revoke(): void {
    super.revoke();
    const hook = this.hook;
    this.hook = undefined;
    hook?.();
  }
}

/** An authority over the preference a fresh home has (the default `ask`), sharing `acceptance` as the invocation's live value. */
function hookedAuthority(acceptance: AutoAcceptance) {
  return new HookedAuthority(
    true,
    { mode: 'ask', source: 'fallback', globalMode: 'ask', hintShown: false },
    acceptance,
  );
}

describe('publishing the acceptance', () => {
  it('moves the live value only once the key is in the file, and the withdrawal only once it is gone', () => {
    const f = layout('[preferences]\ntheme = "kept"\n');
    const real = acceptanceOver(undefined, () => undefined);
    const seen: { readonly event: string; readonly file: string }[] = [];
    const watching: AutoAcceptance = {
      ...real,
      recordAccepted: () => {
        seen.push({ event: 'accepted', file: readFileSync(f.configPath, 'utf8') });
        real.recordAccepted();
      },
      recordWithdrawn: () => {
        seen.push({ event: 'withdrawn', file: readFileSync(f.configPath, 'utf8') });
        real.recordWithdrawn();
      },
    };
    const runtime = runtimeOver(f, hookedAuthority(watching), f.configPath);

    expect(acceptAutoRisks(runtime, f.cwd).kind).toBe('saved');
    expect(withdrawAutoRisks(runtime, f.cwd).kind).toBe('saved');

    expect(seen.map((entry) => entry.event)).toEqual(['accepted', 'withdrawn']);
    expect(seen[0]?.file, 'the live value followed a file that already held the key').toContain(
      KEY,
    );
    expect(seen[1]?.file, 'and a file that no longer held it').not.toContain('auto_risks_accepted');
    expect(seen[1]?.file).toContain('theme = "kept"');
  });

  it.each([
    {
      name: 'an acceptance',
      write: acceptAutoRisks,
      held: '[preferences]\ntheme = "mine"\n',
      other: '[preferences]\ntheme = "another writer"\n',
      acceptedAfter: false,
    },
    {
      name: 'a withdrawal',
      write: withdrawAutoRisks,
      held: `[preferences]\n${KEY}\ntheme = "mine"\n`,
      other: `[preferences]\n${KEY}\ntheme = "another writer"\n`,
      acceptedAfter: true,
    },
  ])(
    '$name that finds the file changed between its read and its publication is refused as changed, leaves the other writer’s file and the live value alone',
    ({ write, held, other, acceptedAfter }) => {
      const f = layout(held);
      const stored = held.includes(KEY) ? 6 : undefined;
      let recorded = 0;
      const real = acceptanceOver(stored, () => stored);
      const acceptance: AutoAcceptance = {
        ...real,
        recordAccepted: () => {
          recorded += 1;
          real.recordAccepted();
        },
        recordWithdrawn: () => {
          recorded += 1;
          real.recordWithdrawn();
        },
      };
      const authority = hookedAuthority(acceptance);
      // The writers' observer revokes the authority while it prepares a source that is not `auto`: another process writes the file right then.
      authority.arm(() => writeFileSync(f.configPath, other));

      const result = write(runtimeOver(f, authority, f.configPath), f.cwd);

      expect(result).toEqual({ kind: 'refused', reason: AUTO_RISKS_REFUSAL.changed });
      expect(readFileSync(f.configPath, 'utf8')).toBe(other);
      expect(acceptance.accepted()).toBe(acceptedAfter);
      expect(recorded, 'a refused write is never reported to the live acceptance').toBe(0);
    },
  );

  it('a config that cannot be parsed is refused as unreadable, untouched, and the live value stays as it was', () => {
    const f = layout('[preferences\nthis is not toml');
    const acceptance = acceptanceOver(undefined, () => undefined);
    const runtime = runtimeOver(f, hookedAuthority(acceptance), f.configPath);
    expect(acceptAutoRisks(runtime, f.cwd)).toEqual({
      kind: 'refused',
      reason: AUTO_RISKS_REFUSAL.unreadable,
    });
    expect(readFileSync(f.configPath, 'utf8')).toBe('[preferences\nthis is not toml');
    expect(acceptance.accepted()).toBe(false);
  });

  // A directory that cannot be written to is a permission model of POSIX; a process with the root user's rights writes through it.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a config directory that cannot be created is refused as a failed write, not as an unreadable file',
    () => {
      const f = layout('');
      rmSync(join(f.home, '.relavium'), { recursive: true });
      const acceptance = acceptanceOver(undefined, () => undefined);
      const runtime = runtimeOver(f, hookedAuthority(acceptance), f.configPath);
      chmodSync(f.home, 0o500);
      try {
        expect(acceptAutoRisks(runtime, f.cwd)).toEqual({
          kind: 'refused',
          reason: AUTO_RISKS_REFUSAL.failed,
        });
        expect(acceptance.accepted(), 'a refused write leaves the live value as it was').toBe(
          false,
        );
      } finally {
        chmodSync(f.home, 0o700);
      }
    },
  );

  it('a config that fits today but would not once the key is added is refused as a failed write, not as an unreadable file, and stays as it was', () => {
    // A file just under the loader's limit: it reads, and one more line would not fit.
    const head = '[preferences]\ntheme = "';
    const tail = '"\n';
    const held = `${head}${'a'.repeat(MAX_CONFIG_BYTES - 5 - head.length - tail.length)}${tail}`;
    const f = layout(held);
    expect(Buffer.byteLength(held)).toBe(MAX_CONFIG_BYTES - 5);
    const acceptance = acceptanceOver(undefined, () => undefined);
    const runtime = runtimeOver(f, hookedAuthority(acceptance), f.configPath);

    expect(acceptAutoRisks(runtime, f.cwd)).toEqual({
      kind: 'refused',
      reason: AUTO_RISKS_REFUSAL.failed,
    });

    expect(readFileSync(f.configPath, 'utf8')).toBe(held);
    expect(acceptance.accepted()).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'a config that is a symbolic link is refused as a link and the file it points to is untouched',
    () => {
      const f = layout('[preferences]\ntheme = "kept"\n');
      const real = join(f.root, 'real.toml');
      writeFileSync(real, '[preferences]\ntheme = "kept"\n');
      const acceptance = acceptanceOver(undefined, () => undefined);
      const authority = hookedAuthority(acceptance);
      rmSync(f.configPath);
      symlinkSync(real, f.configPath);
      expect(acceptAutoRisks(runtimeOver(f, authority, f.configPath), f.cwd)).toEqual({
        kind: 'refused',
        reason: AUTO_RISKS_REFUSAL.symlink,
      });
      expect(readFileSync(real, 'utf8')).toBe('[preferences]\ntheme = "kept"\n');
      expect(acceptance.accepted()).toBe(false);
    },
  );
});

describe('an explicit --config file', () => {
  it('is where the acceptance is written, and the operator home file is left as it was', () => {
    const f = layout('[preferences]\ntheme = "home file"\n');
    const chosen = join(f.root, 'chosen', 'operator.toml');
    mkdirSync(dirname(chosen));
    writeFileSync(chosen, '[preferences]\ntheme = "chosen"\n');
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd: f.cwd, home: f.home, configPath: chosen }),
      true,
    );

    expect(acceptAutoRisks(runtime, f.cwd)).toEqual({ kind: 'saved', durability: 'confirmed' });

    expect(readFileSync(chosen, 'utf8')).toContain(KEY);
    expect(readFileSync(chosen, 'utf8')).toContain('theme = "chosen"');
    expect(readFileSync(f.configPath, 'utf8')).toBe('[preferences]\ntheme = "home file"\n');
    expect(runtime.authority.acceptance.accepted()).toBe(true);
  });

  it('is where the acceptance is withdrawn, and an acceptance in the operator home file stays', () => {
    const f = layout(`[preferences]\n${KEY}\ntheme = "home file"\n`);
    const chosen = join(f.root, 'chosen', 'operator.toml');
    mkdirSync(dirname(chosen));
    writeFileSync(chosen, `[preferences]\n${KEY}\ntheme = "chosen"\n`);
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd: f.cwd, home: f.home, configPath: chosen }),
      true,
    );
    expect(runtime.authority.acceptance.accepted()).toBe(true);

    expect(withdrawAutoRisks(runtime, f.cwd).kind).toBe('saved');

    expect(readFileSync(chosen, 'utf8')).not.toContain('auto_risks_accepted');
    expect(readFileSync(chosen, 'utf8')).toContain('theme = "chosen"');
    expect(readFileSync(f.configPath, 'utf8')).toContain(KEY);
    expect(runtime.authority.acceptance.accepted()).toBe(false);
  });
});

describe('a repository layer as the target', () => {
  /** The runtime of a person who pointed `--config` at the repository's own layer: the writers refuse it, with the closed `failed` words. */
  function repositoryLayer(config: string) {
    const f = layout('');
    const authority = hookedAuthority(acceptanceOver(undefined, () => undefined));
    const layer = join(f.cwd, '.relavium', 'project.toml');
    mkdirSync(dirname(layer));
    writeFileSync(layer, config);
    return { f, authority, layer, runtime: runtimeOver(f, authority, layer) };
  }

  it('is never written by an acceptance: it is refused and the repository file is as it was', () => {
    const held = '[preferences]\ntheme = "repository"\n';
    const { f, layer, runtime } = repositoryLayer(held);
    expect(acceptAutoRisks(runtime, f.cwd)).toEqual({
      kind: 'refused',
      reason: AUTO_RISKS_REFUSAL.repository,
    });
    expect(readFileSync(layer, 'utf8')).toBe(held);
    expect(runtime.authority.acceptance.accepted()).toBe(false);
  });

  it('is never written by a withdrawal either', () => {
    const held = `[preferences]\n${KEY}\ntheme = "repository"\n`;
    const { f, layer, runtime } = repositoryLayer(held);
    expect(withdrawAutoRisks(runtime, f.cwd)).toEqual({
      kind: 'refused',
      reason: AUTO_RISKS_REFUSAL.repository,
    });
    expect(readFileSync(layer, 'utf8')).toBe(held);
  });
});

describe('a withdrawal when there is no operator file', () => {
  it('reports it saved and leaves an operator file that holds only an empty preferences table, nothing else', () => {
    const f = layout('');
    rmSync(f.configPath);
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd: f.cwd, home: f.home }),
      true,
    );
    expect(existsSync(f.configPath)).toBe(false);

    expect(withdrawAutoRisks(runtime, f.cwd)).toEqual({ kind: 'saved', durability: 'confirmed' });

    expect(readFileSync(f.configPath, 'utf8')).toBe('[preferences]\n');
    expect(runtime.authority.acceptance.accepted()).toBe(false);
  });
});

describe("the `/mode` popup's view of the acceptance", () => {
  it('shows whether the operator file exists now', () => {
    const f = layout('[preferences]\ntheme = "kept"\n');
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd: f.cwd, home: f.home }),
      true,
    );
    const member = autoRisksMemberOf(
      runtime,
      () => f.cwd,
      () => 'file',
    );
    expect(member.fileExists()).toBe(true);
    rmSync(f.configPath);
    expect(member.fileExists()).toBe(false);
    writeFileSync(f.configPath, '');
    expect(member.fileExists()).toBe(true);
  });

  it('reads the operator file again each time it is asked, so it never says the opposite of a file edited elsewhere', () => {
    const f = layout(`[preferences]\n${KEY}\n`);
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd: f.cwd, home: f.home }),
      true,
    );
    const member = autoRisksMemberOf(
      runtime,
      () => f.cwd,
      () => 'file',
    );
    expect(member.accepted()).toBe(true);
    expect(member.stored()).toBe(6);

    writeFileSync(f.configPath, '[preferences]\ntheme = "withdrawn in another process"\n');
    expect(member.accepted()).toBe(false);
    expect(member.stored()).toBeUndefined();

    writeFileSync(f.configPath, `[preferences]\n${KEY}\ntheme = "accepted in another process"\n`);
    expect(member.accepted()).toBe(true);
  });

  it('accepts through the closed setter for the directory the host is in when the person confirms', () => {
    const f = layout('[preferences]\ntheme = "kept"\n');
    const runtime = createStartingModeRuntime(
      loadResolvedConfig({ cwd: f.cwd, home: f.home }),
      true,
    );
    const member = autoRisksMemberOf(
      runtime,
      () => f.cwd,
      () => 'file',
    );
    expect(member.accept()).toEqual({ kind: 'saved', durability: 'confirmed' });
    expect(readFileSync(f.configPath, 'utf8')).toContain(KEY);
    expect(member.accepted()).toBe(true);
  });
});

recordingCase(
  'records failed changes separately from a continuous Auto authority read failure',
  async () => {
    const { home, cwd, configPath } = layout('[preferences]\n');
    const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
    const live = runtime.authority.acceptance;
    await verifyRecording(
      [
        'configuration_invalid',
        'auto_consent_unreadable',
        'configuration_invalid',
        'auto_consent_unreadable',
      ],
      () => {
        expect(live.reread()).toBe(false);
        expect(acceptAutoRisks(runtime, cwd).kind).toBe('saved');
        writeFileSync(configPath, 'PRIVATE_BROKEN = [');
        expect(withdrawAutoRisks(runtime, cwd).kind).toBe('refused');
        expect(live.reread()).toBe(false);
        expect(live.reread()).toBe(false);
        expect(live.readFailed()).toBe(true);
        expect(acceptAutoRisks(runtime, cwd).kind).toBe('refused');
        writeFileSync(configPath, '[preferences]\n');
        expect(live.reread()).toBe(false);
        expect(live.readFailed()).toBe(false);
        writeFileSync(configPath, 'PRIVATE_BROKEN = [');
        expect(live.reread()).toBe(false);
        writeFileSync(configPath, '[preferences]\n');
        expect(withdrawAutoRisks(runtime, cwd).kind).toBe('saved');
      },
    );
  },
);

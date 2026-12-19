import {
  appendFileSync,
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COMMAND_GRANT_LIMITS,
  COMMAND_GRANTS_KEY_ACCOUNT,
  canonicalRoot,
  commandGrantsPath,
} from '../permissions/command-grants.js';
import { grantLine } from '../permissions/command-grants.test-support.js';
import { CliError, projectCliError } from '../process/cli-error.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { KeychainUnavailableError, type KeychainStore } from '../secrets/keychain.js';
import { captureIo, parseNdjson } from '../test-support.js';
import {
  permissionsListCommand,
  permissionsRevokeCommand,
  type PermissionsDeps,
} from './permissions.js';
import { buildPermissionsRevokeArgs } from './permissions-input.js';

/**
 * `relavium permissions list|revoke` over what an older version left behind (ADR-0118 §2; Remember is retired, ADR-0174): the
 * keychain is an in-memory fake, the file system a real temp tree, and every entry is SEEDED, because nothing writes one any more.
 */
class FakeKeychain implements KeychainStore {
  readonly entries = new Map<string, string>();
  locked = false;
  /** How many times the key was asked for, whether or not the keychain answered. */
  reads = 0;
  get(account: string): string | null {
    this.reads += 1;
    if (this.locked) throw new KeychainUnavailableError('locked');
    return this.entries.get(account) ?? null;
  }
  set(account: string, secret: string): void {
    if (this.locked) throw new KeychainUnavailableError('locked');
    this.entries.set(account, secret);
  }
  delete(account: string): boolean {
    // A locked keychain refuses a delete as it refuses a read (the seam's contract: a backend failure throws), and the entry stays.
    if (this.locked) throw new KeychainUnavailableError('locked');
    return this.entries.delete(account);
  }
}

let home: string;
let project: string;
let other: string;
let keychain: FakeKeychain;
let counter = 0;

beforeEach(() => {
  // realpath: on macOS the temp directory is a symlink, and the store keys grants by the resolved real path.
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-permissions-home-')));
  project = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-permissions-project-')));
  other = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-permissions-other-')));
  keychain = new FakeKeychain();
  counter = 0;
});
afterEach(() => {
  for (const directory of [home, project, other])
    rmSync(directory, { recursive: true, force: true });
});

const file = (): string => commandGrantsPath(home);

function globalOptions(cwd: string, json = false): GlobalOptions {
  return { json, color: false, cwd, configPath: undefined, verbosity: 'normal' };
}

function deps(
  cwd = project,
  json = false,
  io?: CliIo,
): { deps: PermissionsDeps; out: () => string; err: () => string } {
  const captured = captureIo();
  return {
    deps: { io: io ?? captured.io, global: globalOptions(cwd, json), homeDir: home, keychain },
    out: captured.out,
    err: captured.err,
  };
}

const KEY = Buffer.alloc(32, 5);
const REMEMBERED_AT = '2026-11-19T12:00:00.000Z';

/**
 * One entry for the project `root`, as an older version's chat would have left it: the digest key in the keychain and a grant line
 * in the file. Its program is named only for the programs that version's PATH lookup would have found.
 */
function remembered(root: string, argv: readonly string[]): string {
  const id = `grant-${String(++counter)}`;
  const first = argv[0];
  const program = first !== undefined && ['npm', 'git', 'curl'].includes(first) ? first : undefined;
  keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, KEY.toString('base64'));
  mkdirSync(dirname(file()), { recursive: true });
  appendFileSync(
    file(),
    `\n${grantLine(KEY, canonicalRoot(root), argv, id, { ...(program === undefined ? {} : { program }), at: REMEMBERED_AT })}\n`,
  );
  return id;
}

function refusal(action: () => unknown): CliError {
  try {
    action();
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error('expected the command to refuse');
}

describe('relavium permissions list', () => {
  it('says so when nothing is remembered, exits 0, and never creates the digest key just to look', () => {
    const run = deps();
    expect(permissionsListCommand(run.deps)).toBe(EXIT_CODES.success);
    expect(run.out()).toBe('No remembered commands for this project.\n');
    expect(keychain.entries.size).toBe(0);
    expect(existsSync(file())).toBe(false);
  });

  it('with no file it answers "nothing remembered" without asking the keychain, which a headless machine may not have', () => {
    keychain.locked = true;
    const run = deps();
    expect(permissionsListCommand(run.deps)).toBe(EXIT_CODES.success);
    expect(run.out()).toBe('No remembered commands for this project.\n');
    expect(run.err()).toBe('');
    const revoke = refusal(() => permissionsRevokeCommand({ all: false, index: 1 }, deps().deps));
    expect(
      revoke.message,
      'a revoke with no file is "no such number", not "unlock the keychain"',
    ).toContain('There is no remembered command with that number');
    expect(keychain.reads, 'neither the list nor the revoke asked the keychain').toBe(0);
  });

  it('lists this project’s entries by number, program name, argument count and date, says they have no effect, and says nothing else', () => {
    remembered(project, ['npm', 'test']);
    remembered(project, ['git', 'status', '--short']);
    remembered(project, ['git']);
    const run = deps();
    expect(permissionsListCommand(run.deps)).toBe(EXIT_CODES.success);
    expect(run.out()).toBe(
      'Remembered commands for this project (3):\n' +
        '  1. npm  (1 argument)  remembered 2026-11-19T12:00:00.000Z\n' +
        '  2. git  (2 arguments)  remembered 2026-11-19T12:00:00.000Z\n' +
        '  3. git  (0 arguments)  remembered 2026-11-19T12:00:00.000Z\n' +
        'They have no effect any more: no command runs unasked because of them. They are listed only so you can delete them.\n' +
        'Revoke one with `relavium permissions revoke <number>`, or delete all of them with `relavium permissions revoke --all`.\n',
    );
  });

  it('never prints a command, an argument or a digest: only the label, in both forms', () => {
    const secret = 'sk-live-CANARY-0123456789';
    remembered(project, ['curl', '-H', `Authorization: Bearer ${secret}`, 'https://x']);
    remembered(project, [`./deploy-${secret}`, '--token', secret]);
    for (const json of [false, true]) {
      const run = deps(project, json);
      permissionsListCommand(run.deps);
      expect(run.out()).not.toContain(secret);
      expect(run.out()).not.toContain('Bearer');
      expect(run.out()).not.toContain('https://x');
      // The file holds three keyed digests per entry; none of them is something to show.
      expect(run.out()).not.toMatch(/[0-9a-f]{64}/u);
      expect(run.out()).toContain('(unnamed program)');
    }
  });

  it('shows another project’s entries nowhere: the listing is for the project it is run in', () => {
    remembered(project, ['npm', 'test']);
    remembered(other, ['git', 'push']);
    const run = deps(other);
    permissionsListCommand(run.deps);
    expect(run.out()).toContain('git');
    expect(run.out()).not.toContain('npm');
    expect(deps(project).deps.global.cwd).toBe(project);
  });

  it('keys a subdirectory of the project to the project, as the chat did', () => {
    mkdirSync(join(project, '.relavium'));
    const subdirectory = join(project, 'packages', 'app');
    mkdirSync(subdirectory, { recursive: true });
    remembered(project, ['npm', 'test']);
    const run = deps(subdirectory);
    permissionsListCommand(run.deps);
    expect(run.out()).toContain('1. npm');
  });

  it('--json writes one record per entry with exactly the listed fields, and nothing for an empty list', () => {
    const empty = deps(project, true);
    expect(permissionsListCommand(empty.deps)).toBe(EXIT_CODES.success);
    expect(empty.out()).toBe('');
    remembered(project, ['npm', 'test']);
    remembered(project, ['git', 'status']);
    const run = deps(project, true);
    permissionsListCommand(run.deps);
    expect(parseNdjson(run.out())).toEqual([
      { index: 1, id: 'grant-1', program: 'npm', args: 1, grantedAt: '2026-11-19T12:00:00.000Z' },
      { index: 2, id: 'grant-2', program: 'git', args: 1, grantedAt: '2026-11-19T12:00:00.000Z' },
    ]);
  });

  it('a hand-edited time carrying a newline or an escape makes the file unreadable: nothing of it is ever printed', () => {
    remembered(project, ['npm', 'test']);
    writeFileSync(
      file(),
      readFileSync(file(), 'utf8').replace(
        /"at":"[^"]*"/u,
        String.raw`"at":"\u001b]0;pwned\u0007\n  2. sudo  (0 arguments)"`,
      ),
    );
    for (const json of [false, true]) {
      const run = deps(project, json);
      const failure = refusal(() => permissionsListCommand(run.deps));
      expect(failure.code).toBe('config_error');
      expect(run.out(), 'a refused listing prints no rows').toBe('');
    }
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a directory that cannot be inspected is an unreadable store (exit 2), never an empty list',
    () => {
      remembered(project, ['npm', 'test']);
      chmodSync(dirname(file()), 0o000);
      try {
        const failure = refusal(() => permissionsListCommand(deps().deps));
        expect(failure.code).toBe('config_error');
        expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
      } finally {
        chmodSync(dirname(file()), 0o700);
      }
    },
  );

  it('a record this installation’s key did not make is ignored and SAID so on stderr, so a reset keychain is not mistaken for an empty list', () => {
    remembered(project, ['npm', 'test']);
    // The keychain was reset (or the file came from another machine): the record no longer verifies.
    keychain.entries.set(
      'relavium-internal:command-grants-digest-key',
      Buffer.alloc(32, 9).toString('base64'),
    );
    const run = deps();
    expect(permissionsListCommand(run.deps)).toBe(EXIT_CODES.success);
    expect(run.out()).toContain('No remembered commands for this project.');
    expect(run.err()).toContain('were not made with this installation');
    expect(run.err()).toContain('no effect');
    expect(run.err()).toContain('revoke --all');
    // `--json` keeps stdout to the listing alone.
    const json = deps(project, true);
    expect(permissionsListCommand(json.deps)).toBe(EXIT_CODES.success);
    expect(json.out()).toBe('');
    expect(json.err()).toContain('were not made with this installation');
    expect(json.err()).toBe(run.err());
    expect(
      json.err().endsWith('`relavium permissions revoke --all` removes the file and the key.\n'),
    ).toBe(true);
  });

  it('a locked keychain is a clean exit-2 refusal that says they have no effect, names the way out and leaks nothing', () => {
    remembered(project, ['npm', 'test']);
    keychain.locked = true;
    const failure = refusal(() => permissionsListCommand(deps().deps));
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(failure.message).toContain('keychain');
    const json = refusal(() => permissionsListCommand(deps(project, true).deps));
    expect(json.message).toBe(failure.message);
    expect(json.message).toContain('to start over, which removes the file and clears the entry.');
    const terminal = captureIo({ TERM: 'xterm' });
    const interactive = refusal(() =>
      permissionsListCommand({
        ...deps().deps,
        io: { ...terminal.io, stdinIsTty: true, stdoutIsTty: true },
      }),
    );
    expect(interactive.message).toContain('every project');
    expect(failure.message).toContain('no effect');
    expect(failure.message).toContain('relavium permissions revoke --all');
  });

  it('an unreadable file is a config error that names the file, says its entries have no effect and names the recovery', () => {
    remembered(project, ['npm', 'test']);
    writeFileSync(file(), `${readFileSync(file(), 'utf8')}not json\n`);
    const failure = refusal(() => permissionsListCommand(deps().deps));
    expect(failure.code).toBe('config_error');
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(failure.message).toContain(file());
    expect(failure.message).toContain('no effect');
    expect(failure.message).toContain('relavium permissions revoke --all');
  });

  it('output that cannot be delivered is output_unavailable, never a silent success', () => {
    remembered(project, ['npm', 'test']); // an empty --json listing writes nothing, so there must be a record to lose
    const broken: CliIo = {
      ...captureIo().io,
      writeOut: () => {
        throw new Error('EPIPE');
      },
    };
    expect(refusal(() => permissionsListCommand(deps(project, false, broken).deps)).code).toBe(
      'output_unavailable',
    );
    expect(refusal(() => permissionsListCommand(deps(project, true, broken).deps)).code).toBe(
      'output_unavailable',
    );
  });
});

describe('what a refused revoke says (the words a person reads, after the CLI error policy)', () => {
  const shown = (error: CliError): string => projectCliError(error)?.message ?? '';

  it('a file at its line bound says the entries have no effect and that --all removes it', () => {
    remembered(project, ['npm', 'test']);
    appendFileSync(
      file(),
      Array.from({ length: COMMAND_GRANT_LIMITS.lines - 1 }, (_, at) =>
        JSON.stringify({ v: 1, revoked: `filler-${String(at)}`, at: REMEMBERED_AT }),
      ).join('\n') + '\n',
    );
    const failure = refusal(() => permissionsRevokeCommand({ all: false, index: 1 }, deps().deps));
    expect(shown(failure)).toContain('no effect any more');
    expect(shown(failure)).toContain('revoke --all');
  });

  it.skipIf(process.platform === 'win32')(
    'a file that cannot be changed (a hard link) keeps its storage code and exit, and stderr says it is the person’s to remove',
    () => {
      remembered(project, ['npm', 'test']);
      linkSync(file(), join(home, 'second-name'));
      const run = deps();
      const failure = refusal(() => permissionsRevokeCommand({ all: false, index: 1 }, run.deps));
      expect(failure.code).toBe('storage_unavailable');
      expect(failure.exitCode).toBe(EXIT_CODES.workflowFailed);
      expect(run.err()).toContain('remove it by hand');
      expect(run.err()).toContain('no effect any more');
    },
  );

  it('--all with a directory at the path says the same on stderr', () => {
    mkdirSync(file(), { recursive: true });
    const run = deps();
    const failure = refusal(() => permissionsRevokeCommand({ all: true }, run.deps));
    expect(failure.code).toBe('storage_unavailable');
    expect(run.err()).toContain('remove it by hand');
  });

  it('--all with a file and no key in the keychain does not claim the key was removed', () => {
    remembered(project, ['npm', 'test']);
    keychain.entries.clear();
    const run = deps();
    expect(permissionsRevokeCommand({ all: true }, run.deps)).toBe(EXIT_CODES.success);
    expect(run.out()).toBe(
      'Removed every remembered command, for every project. They have no effect any more; this only deletes what is on disk.\n',
    );
  });
});

describe('relavium permissions revoke', () => {
  /** What `permissions list` prints for this project, so a test can see what a revoke left. */
  function listing(cwd = project): string {
    const run = deps(cwd);
    permissionsListCommand(run.deps);
    return run.out();
  }

  it('revokes the numbered entry, says it has no effect, leaves the others, and the numbers close up', () => {
    remembered(project, ['npm', 'test']);
    remembered(project, ['git', 'status']);
    const run = deps();
    expect(permissionsRevokeCommand({ all: false, index: 1 }, run.deps)).toBe(EXIT_CODES.success);
    expect(run.out()).toBe(
      'Revoked remembered command 1: npm, 1 argument. It has no effect any more; the entry is now marked deleted. The numbers have changed: `relavium permissions list` shows them.\n',
    );
    const after = listing();
    expect(after).toContain('1. git');
    expect(after).not.toContain('npm');
  });

  it('a number that names nothing is exit 2 and changes nothing; the refusal does not echo it', () => {
    remembered(project, ['npm', 'test']);
    const before = readFileSync(file(), 'utf8');
    const failure = refusal(() => permissionsRevokeCommand({ all: false, index: 2 }, deps().deps));
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(failure.message).toContain('relavium permissions list');
    expect(failure.message, 'the number typed is not echoed').not.toMatch(/\d/u);
    expect(readFileSync(file(), 'utf8')).toBe(before);
  });

  it('cannot reach another project’s entry by number', () => {
    remembered(other, ['git', 'push']);
    const failure = refusal(() => permissionsRevokeCommand({ all: false, index: 1 }, deps().deps));
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(listing(other)).toContain('1. git');
  });

  it.each(['removed', 'absent', 'kept'] as const)(
    'explains all-project cleanup before deletion and reports a %s key',
    (state) => {
      remembered(project, ['git', 'status']);
      remembered(other, ['git', 'diff']);
      if (state === 'absent') keychain.entries.clear();
      if (state === 'kept') keychain.locked = true;
      const captured = captureIo({ TERM: 'xterm' });
      const run = deps(project, false, {
        ...captured.io,
        stdinIsTty: true,
        stdoutIsTty: true,
        writeErr: (line) => {
          expect(existsSync(file())).toBe(true);
          captured.io.writeErr(line);
        },
      });
      expect(permissionsRevokeCommand({ all: true }, run.deps)).toBe(EXIT_CODES.success);
      expect(captured.err()).toContain('for every project');
      expect(captured.out()).toContain('for every project');
      expect(captured.out()).toContain('Live tool, Web and MCP access stays unchanged.');
      expect(captured.out()).toContain(
        {
          removed: 'Removed the verification key',
          absent: 'No verification key',
          kept: 'Could not confirm deletion',
        }[state],
      );
      expect(existsSync(file())).toBe(false);
    },
  );

  it('--all removes the file for every project, says they have no effect, and says so honestly the second time', () => {
    remembered(project, ['npm', 'test']);
    remembered(other, ['git', 'push']);
    const first = deps();
    expect(permissionsRevokeCommand({ all: true }, first.deps)).toBe(EXIT_CODES.success);
    expect(first.out()).toBe(
      'Removed every remembered command, for every project, and the key that verified them. They have no effect any more; this only deletes what is on disk.\n',
    );
    expect(existsSync(file())).toBe(false);
    expect(listing(other)).toBe('No remembered commands for this project.\n');
    const second = deps();
    permissionsRevokeCommand({ all: true }, second.deps);
    expect(second.out()).toBe('There were no remembered commands to remove.\n');
  });

  it('--all works with a locked keychain and with an unreadable file: it is the recovery', () => {
    remembered(project, ['npm', 'test']);
    writeFileSync(file(), `${readFileSync(file(), 'utf8')}not json\n`);
    keychain.locked = true;
    expect(permissionsRevokeCommand({ all: true }, deps().deps)).toBe(EXIT_CODES.success);
    expect(existsSync(file())).toBe(false);
  });

  it('a numbered revoke with a locked keychain is a clean refusal, not a crash', () => {
    remembered(project, ['npm', 'test']);
    keychain.locked = true;
    const failure = refusal(() => permissionsRevokeCommand({ all: false, index: 1 }, deps().deps));
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(failure.message).toContain('keychain');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '--all that cannot remove the file is a storage failure, never "no remembered commands"',
    () => {
      remembered(project, ['npm', 'test']);
      chmodSync(dirname(file()), 0o500);
      try {
        const failure = refusal(() => permissionsRevokeCommand({ all: true }, deps().deps));
        expect(failure.code).toBe('storage_unavailable');
        expect(failure.exitCode).toBe(EXIT_CODES.workflowFailed);
        expect(existsSync(file())).toBe(true);
      } finally {
        chmodSync(dirname(file()), 0o700);
      }
    },
  );

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a numbered revoke whose tombstone cannot be written is a storage failure (exit 1), never success and never “no such command”',
    () => {
      remembered(project, ['npm', 'test']);
      chmodSync(file(), 0o400);
      try {
        const failure = refusal(() =>
          permissionsRevokeCommand({ all: false, index: 1 }, deps().deps),
        );
        expect(failure.code).toBe('storage_unavailable');
        expect(failure.exitCode).toBe(EXIT_CODES.workflowFailed);
        expect(listing(), 'the entry is still listed, and the exit said so').toContain('1. npm');
      } finally {
        chmodSync(file(), 0o600);
      }
    },
  );

  it('a revoke the file has no room to record names the way out (exit 2) and changes nothing', () => {
    remembered(project, ['npm', 'test']);
    const filler = Array.from({ length: 8191 }, (_, i) =>
      JSON.stringify({ v: 1, revoked: `filler-${String(i)}`, at: '2026-11-19T00:00:00.000Z' }),
    ).join('\n');
    writeFileSync(file(), `${readFileSync(file(), 'utf8')}\n${filler}\n`); // 8,192 lines: the bound
    const before = readFileSync(file(), 'utf8');
    const failure = refusal(() => permissionsRevokeCommand({ all: false, index: 1 }, deps().deps));
    expect(failure.code).toBe('config_error');
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(failure.message).toContain('relavium permissions revoke --all');
    expect(readFileSync(file(), 'utf8')).toBe(before);
  });

  it('--all opens no keychain and needs no project root: it works where neither can be had', () => {
    remembered(project, ['npm', 'test']);
    const touched = vi.spyOn(keychain, 'get');
    const run = deps(project);
    // A working directory that does not exist has no project root to find; the recovery must not care.
    const there = { ...run.deps, global: globalOptions(join(project, 'does', 'not', 'exist')) };
    expect(permissionsRevokeCommand({ all: true }, there)).toBe(EXIT_CODES.success);
    expect(touched).not.toHaveBeenCalled();
    expect(existsSync(file())).toBe(false);
  });

  it('--all removes a symlink at the path, not what it points at', () => {
    const target = join(home, 'precious.txt');
    writeFileSync(target, 'keep me');
    mkdirSync(dirname(file()), { recursive: true });
    symlinkSync(target, file());
    expect(permissionsRevokeCommand({ all: true }, deps().deps)).toBe(EXIT_CODES.success);
    expect(readFileSync(target, 'utf8')).toBe('keep me');
    expect(existsSync(file())).toBe(false);
  });

  it('--all forgets the digest key as well; with a locked keychain it still works and the key stays', () => {
    remembered(project, ['npm', 'test']);
    expect(keychain.entries.size).toBe(1);
    expect(permissionsRevokeCommand({ all: true }, deps().deps)).toBe(EXIT_CODES.success);
    expect(
      keychain.entries.size,
      'the key went with the file, so a restored copy would not verify',
    ).toBe(0);
    remembered(project, ['npm', 'test']);
    const key = keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT);
    expect(key, 'a key exists to be kept').toBeDefined();
    keychain.locked = true;
    const run = deps();
    expect(permissionsRevokeCommand({ all: true }, run.deps)).toBe(EXIT_CODES.success);
    expect(existsSync(file()), 'the file went').toBe(false);
    expect(
      keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT),
      'the locked keychain refused the delete: the key stays, as command-permissions.md says',
    ).toBe(key);
    expect(run.out(), 'and the command does not claim the key went when the keychain kept it').toBe(
      'Removed every remembered command, for every project. The key that verified them could not be removed from the OS keychain, which is harmless without the file. They have no effect any more; this only deletes what is on disk.\n',
    );
    expect(run.err(), 'the failure of the key is ignored, not printed').toBe('');
  });

  it('--all says what it did, in both forms, including that there was nothing to remove', () => {
    const human = deps();
    permissionsRevokeCommand({ all: true }, human.deps);
    expect(human.out()).toBe('There were no remembered commands to remove.\n');
    const json = deps(project, true);
    permissionsRevokeCommand({ all: true }, json.deps);
    expect(parseNdjson(json.out())).toEqual([{ action: 'revoke-all', removed: false }]);
  });

  it('--all with a directory at the path is a storage failure (exit 1): it cannot be removed as a file', () => {
    mkdirSync(file(), { recursive: true });
    const failure = refusal(() => permissionsRevokeCommand({ all: true }, deps().deps));
    expect(failure.code).toBe('storage_unavailable');
    expect(failure.exitCode).toBe(EXIT_CODES.workflowFailed);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '--all removes a read-only file from a writable directory, and with no file in an unwritable directory there is nothing to remove',
    () => {
      remembered(project, ['npm', 'test']);
      chmodSync(file(), 0o400);
      expect(permissionsRevokeCommand({ all: true }, deps().deps)).toBe(EXIT_CODES.success);
      expect(existsSync(file())).toBe(false);
      chmodSync(dirname(file()), 0o500);
      try {
        const run = deps();
        expect(permissionsRevokeCommand({ all: true }, run.deps)).toBe(EXIT_CODES.success);
        expect(run.out()).toBe('There were no remembered commands to remove.\n');
      } finally {
        chmodSync(dirname(file()), 0o700);
      }
    },
  );

  it('the revoke confirmation names what was withdrawn, with the right plural and for a program it could not name', () => {
    remembered(project, ['npm']);
    remembered(project, ['./deploy.sh', '--prod', '--force']);
    const second = deps();
    permissionsRevokeCommand({ all: false, index: 2 }, second.deps);
    expect(second.out()).toContain(': (unnamed program), 2 arguments.');
    const first = deps();
    permissionsRevokeCommand({ all: false, index: 1 }, first.deps);
    expect(first.out()).toContain(': npm, 0 arguments.');
  });

  it('--json answers with one record naming what was done', () => {
    remembered(project, ['npm', 'test']);
    const numbered = deps(project, true);
    permissionsRevokeCommand({ all: false, index: 1 }, numbered.deps);
    expect(parseNdjson(numbered.out())).toEqual([
      { action: 'revoke', index: 1, id: 'grant-1', program: 'npm', args: 1 },
    ]);
    const everything = deps(project, true);
    permissionsRevokeCommand({ all: true }, everything.deps);
    expect(parseNdjson(everything.out())).toEqual([{ action: 'revoke-all', removed: true }]);
  });

  it('output that cannot be delivered after a revoke is output_unavailable (the revoke itself already happened)', () => {
    remembered(project, ['npm', 'test']);
    const broken: CliIo = {
      ...captureIo().io,
      writeOut: () => {
        throw new Error('EPIPE');
      },
    };
    expect(
      refusal(() =>
        permissionsRevokeCommand({ all: false, index: 1 }, deps(project, false, broken).deps),
      ).code,
    ).toBe('output_unavailable');
    expect(listing()).toBe('No remembered commands for this project.\n');
  });
});

describe('the revoke argument builder', () => {
  const input = (positionals: readonly string[], all?: boolean) => ({
    positionals,
    options: all === undefined ? {} : { all },
  });

  it('takes a plain number from 1, or --all, and nothing else', () => {
    expect(buildPermissionsRevokeArgs(input(['1']))).toEqual({ all: false, index: 1 });
    expect(buildPermissionsRevokeArgs(input(['64']))).toEqual({ all: false, index: 64 });
    expect(buildPermissionsRevokeArgs(input([], true))).toEqual({ all: true });
  });

  it.each([
    { why: 'neither a number nor --all', positionals: [], all: undefined },
    { why: 'both a number and --all', positionals: ['1'], all: true },
    { why: 'two numbers', positionals: ['1', '2'], all: undefined },
    { why: 'zero', positionals: ['0'], all: undefined },
    { why: 'a leading zero', positionals: ['01'], all: undefined },
    { why: 'a negative number', positionals: ['-1'], all: undefined },
    { why: 'a fraction', positionals: ['1.5'], all: undefined },
    { why: 'an exponent', positionals: ['1e3'], all: undefined },
    { why: 'hexadecimal', positionals: ['0x10'], all: undefined },
    { why: 'a padded number', positionals: [' 1'], all: undefined },
    { why: 'a number longer than any grant list', positionals: ['9999999'], all: undefined },
    { why: 'a program name', positionals: ['npm'], all: undefined },
  ])('refuses $why as an invalid invocation', ({ positionals, all }) => {
    const failure = refusal(() => buildPermissionsRevokeArgs(input(positionals, all)));
    expect(failure.code).toBe('invalid_invocation');
    expect(failure.exitCode).toBe(EXIT_CODES.invalidInvocation);
  });

  it('never echoes what was typed', () => {
    const canary = 'sk-CANARY-do-not-echo';
    for (const positionals of [[canary], [canary, canary]])
      expect(refusal(() => buildPermissionsRevokeArgs(input(positionals))).message).not.toContain(
        canary,
      );
  });
});

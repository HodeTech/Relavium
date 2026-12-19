import { interactiveReport } from '../process/terminal-display.js';
import {
  commandGrantsPath,
  createCommandGrantStore,
  removeCommandGrantsFile,
  type CommandGrantStore,
  type CommandGrantUnavailable,
} from '../permissions/command-grants.js';
import { findProjectConfigDir, projectStateRoot } from '../config/paths.js';
import { resolveHomeDir } from '../config/load.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeInline, stripTerminalControls } from '../render/sanitize.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import type { KeychainStore } from '../secrets/keychain.js';

/**
 * `relavium permissions list|revoke` — housekeeping over the commands an older version let the operator remember
 * ([ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2). Remember is retired
 * ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §1, OD-U9-38): nothing
 * reads the file, so what is listed has **no effect**, and the command says so. It stays for one release so a person can still see
 * and delete what is on disk. Canonical home: [command-permissions.md](../../../../docs/reference/cli/command-permissions.md).
 *
 * It never prints a command. The store keeps only keyed digests of the commands, so what a list can say is the program's name
 * (when it could be named without risking a credential), how many arguments follow, and when it was remembered. The listing is
 * for THIS project; `revoke --all` removes the whole file and its key, which every project shares.
 */

export interface PermissionsRevokeArgs {
  /** Delete every remembered command, for every project: the file and its key are removed. */
  readonly all: boolean;
  /** The 1-based number of the grant in `permissions list`. Absent exactly when `all` is set. */
  readonly index?: number;
}

export interface PermissionsDeps {
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** The operator's home (the directory that holds `.relavium`). Tests inject a temp directory. */
  readonly homeDir?: string;
  /** The OS keychain by default; tests inject an in-memory one so nothing real is touched. */
  readonly keychain?: KeychainStore;
}

const legacyScope = 'Legacy commands are inactive. Live tool, Web and MCP access stays unchanged.';
const removeAllScope =
  'This removes legacy commands for every project and tries to delete their verification key.';
function describeScope(deps: PermissionsDeps) {
  return !deps.global.json && interactiveReport(deps.io);
}

function homeOf(deps: PermissionsDeps): string {
  return deps.homeDir ?? resolveHomeDir({});
}

function openStore(deps: PermissionsDeps): { store: CommandGrantStore; homeDir: string } {
  const homeDir = homeOf(deps);
  const projectConfigDir = findProjectConfigDir(deps.global.cwd, homeDir);
  const store = createCommandGrantStore({
    homeDir,
    projectRoot: projectStateRoot(deps.global.cwd, projectConfigDir),
    keychain: deps.keychain ?? createOsKeychainStore(),
  });
  return { store, homeDir };
}

/** One refusal per reason, each naming the way out. None of them carries a command, a digest or a keychain message. */
function unavailable(
  reason: CommandGrantUnavailable | 'full',
  homeDir: string,
  scoped: boolean,
): CliError {
  const effect = scoped
    ? 'removes it for every project and tries to delete the verification key.'
    : 'removes it.';
  switch (reason) {
    case 'full':
      return new CliError(
        'config_error',
        'The remembered-command file is at its line or size bound, so another line cannot be added to it. Its entries have no effect any more; `relavium permissions revoke --all` ' +
          effect,
      );
    case 'no-key':
      return new CliError(
        'invalid_invocation',
        'The OS keychain is not available (or holds an unusable entry), so the remembered commands cannot be read. They have no effect any more: unlock it and retry, or run `relavium permissions revoke --all` ' +
          (scoped
            ? 'to remove inactive records for every project and try to delete their verification key.'
            : 'to start over, which removes the file and clears the entry.'),
      );
    case 'unreadable':
      return new CliError(
        'config_error',
        `The remembered-command file ${stripTerminalControls(commandGrantsPath(homeDir))} could not be read, so nothing in it is listed. Its entries have no effect any more; \`relavium permissions revoke --all\` ${effect}`,
      );
    case 'unwritable':
      // The code keeps its fixed text (the policy replaces any message), so the way out is said on stderr by `explainUnwritable`.
      return new CliError('storage_unavailable', '');
  }
}

/** What the fixed storage text cannot say: a directory, a link or a read-only file at the path is the person's to remove. */
function explainUnwritable(deps: PermissionsDeps): void {
  deps.io.writeErr(
    'The remembered-command file cannot be changed here (it is a directory, a link, has several names or is not writable). Its entries have no effect any more; remove it by hand.\n',
  );
}

/** Output that cannot be delivered is its own failure, never a report of success. */
function deliver(deps: PermissionsDeps, emit: (io: CliIo) => void): void {
  try {
    emit(deps.io);
  } catch (error) {
    throw new CliError('output_unavailable', '', { cause: error });
  }
}

const write = (deps: PermissionsDeps, text: string): void =>
  deliver(deps, (io) => io.writeOut(text));
const writeRecords = (deps: PermissionsDeps, records: readonly unknown[]): void =>
  deliver(deps, (io) => writeRecordLines(io, records));

/** `relavium permissions list` — the numbered entries of this project, listed so they can be deleted. Exit 0 for an empty list: nothing remembered is not a fault. */
export function permissionsListCommand(deps: PermissionsDeps): ExitCode {
  const { store, homeDir } = openStore(deps);
  const listed = store.list();
  if (!listed.ok) throw unavailable(listed.reason, homeDir, describeScope(deps));
  // Records this installation's key did not make are ignored, and a list that shows nothing may then be a list that cannot be verified
  // (a reset keychain, a file from another machine): say so on stderr, so a `--json` listing stays one stream.
  if ((listed.ignored ?? 0) > 0) {
    deps.io.writeErr(
      `${String(listed.ignored)} record(s) in ${stripTerminalControls(commandGrantsPath(homeDir))} were not made with this installation's key and are ignored. The entries have no effect any more; \`relavium permissions revoke --all\` ${describeScope(deps) ? 'removes the file for every project and tries to delete its verification key.' : 'removes the file and the key.'}\n`,
    );
  }
  if (deps.global.json) {
    writeRecords(
      deps,
      listed.grants.map((grant) => ({
        index: grant.index,
        id: grant.id,
        program: sanitizeInline(grant.program),
        args: grant.args,
        grantedAt: sanitizeInline(grant.grantedAt),
      })),
    );
    return EXIT_CODES.success;
  }
  if (describeScope(deps)) write(deps, legacyScope + '\n');
  if (listed.grants.length === 0) {
    write(deps, 'No remembered commands for this project.\n');
    return EXIT_CODES.success;
  }
  const lines = listed.grants.map((grant) => {
    const noun = grant.args === 1 ? 'argument' : 'arguments';
    return `  ${grant.index}. ${sanitizeInline(grant.program)}  (${grant.args} ${noun})  remembered ${sanitizeInline(grant.grantedAt)}\n`;
  });
  write(
    deps,
    `Remembered commands for this project (${listed.grants.length}):\n${lines.join('')}` +
      'They have no effect any more: no command runs unasked because of them. They are listed only so you can delete them.\n' +
      (describeScope(deps)
        ? 'Use `relavium permissions revoke <number>` for this project. `relavium permissions revoke --all` removes legacy records for every project and tries to delete their verification key.\n'
        : 'Revoke one with `relavium permissions revoke <number>`, or delete all of them with `relavium permissions revoke --all`.\n'),
  );
  return EXIT_CODES.success;
}

/** `relavium permissions revoke <number>|--all`: delete every remembered command, or the one the list numbers (see {@link revokeOne} for a number that names nothing). */
export function permissionsRevokeCommand(
  args: PermissionsRevokeArgs,
  deps: PermissionsDeps,
): ExitCode {
  return args.all ? revokeAll(deps) : revokeOne(args, deps);
}

/** What `revoke --all` says, in the words of what it did: the key is named as removed only when the keychain held one and deleted it. */
function revokeAllText(removed: boolean, key: 'removed' | 'absent' | 'kept'): string {
  if (!removed) return 'There were no remembered commands to remove.\n';
  const tail = 'They have no effect any more; this only deletes what is on disk.\n';
  const head = 'Removed every remembered command, for every project';
  switch (key) {
    case 'removed':
      return `${head}, and the key that verified them. ${tail}`;
    case 'absent':
      return `${head}. ${tail}`;
    case 'kept':
      return `${head}. The key that verified them could not be removed from the OS keychain, which is harmless without the file. ${tail}`;
  }
}

/** `revoke --all`: delete every remembered command, for every project, and the key when the keychain takes the deletion. */
function revokeAll(deps: PermissionsDeps): ExitCode {
  // The recovery needs no project root and no readable file. It also forgets the digest key (best effort: a locked keychain is
  // ignored), so an older copy of the file restored later stops validating.
  const homeDir = homeOf(deps);
  if (describeScope(deps)) deps.io.writeErr(removeAllScope + ' ' + legacyScope + '\n');
  const removed = removeCommandGrantsFile(homeDir, deps.keychain ?? createOsKeychainStore());
  if (!removed.ok) {
    explainUnwritable(deps);
    throw unavailable(removed.reason, homeDir, describeScope(deps));
  }
  if (deps.global.json) {
    writeRecords(deps, [{ action: 'revoke-all', removed: removed.removed }]);
  } else {
    if (describeScope(deps)) {
      const file = removed.removed
        ? 'Removed legacy commands for every project.'
        : 'No legacy command file to remove for any project.';
      const result = {
        removed: 'Removed the verification key.',
        absent: 'No verification key was present.',
        kept: 'Could not confirm deletion of the verification key. Check the OS keychain.',
      };
      write(deps, file + ' ' + result[removed.key] + ' ' + legacyScope + '\n');
    } else write(deps, revokeAllText(removed.removed, removed.key));
  }
  return EXIT_CODES.success;
}

/** `revoke <number>`: one remembered command of this project, by the number `list` printed. A number that names nothing is an invalid invocation (exit 2), not a silent no-op. */
function revokeOne(args: PermissionsRevokeArgs, deps: PermissionsDeps): ExitCode {
  const { store, homeDir } = openStore(deps);
  if (args.index === undefined) {
    throw new CliError(
      'invalid_invocation',
      'Give the number of the remembered command to revoke.',
    );
  }
  const revoked = store.revoke(args.index);
  if (!revoked.ok) {
    if (revoked.reason === 'no-such-grant') {
      throw new CliError(
        'invalid_invocation',
        'There is no remembered command with that number. `relavium permissions list` shows the numbers.',
      );
    }
    if (revoked.reason === 'unwritable') explainUnwritable(deps);
    throw unavailable(revoked.reason, homeDir, describeScope(deps));
  }
  if (deps.global.json) {
    writeRecords(deps, [
      {
        action: 'revoke',
        index: args.index,
        id: revoked.id,
        program: sanitizeInline(revoked.program),
        args: revoked.args,
      },
    ]);
  } else {
    write(
      deps,
      `Revoked remembered command ${args.index}: ${sanitizeInline(revoked.program)}, ${revoked.args} ${revoked.args === 1 ? 'argument' : 'arguments'}. It has no effect any more; the entry is now marked deleted. The numbers have changed: \`relavium permissions list\` shows them.\n`,
    );
  }
  return EXIT_CODES.success;
}

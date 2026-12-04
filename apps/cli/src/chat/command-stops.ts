import { isAbsolute, relative, resolve, sep } from 'node:path';

import { programName } from './command-facts.js';
import { STOP_TABLES } from './command-stop-tables.js';

/**
 * The hard stops of `auto` (ADR-0174 §2; the tables and the grammar are
 * [command-permissions.md](../../../../docs/reference/cli/command-permissions.md#the-hard-stops)'s, and the tables themselves are
 * `command-stop-tables.ts`). A stop is a fact about the COMMAND LINE: pure, total, text only, no file system access and no shell
 * imagined. It is computed for every class of command and before any grant is looked at; `auto` then asks (Allow once) where it would
 * otherwise run the command.
 *
 * How a command is read:
 * 1. {@link collectCommands} unwraps, up to four levels and by a closed grammar, the forms that run another command (assignments, `env`,
 *    `nohup`, `nice`, `time`, `timeout`, `stdbuf`, `command`, `exec`, `watch`, `busybox`, the package launchers, `xargs`, `find -exec`), so
 *    `env CI=1 npm publish` is read as `npm publish`. A form the grammar cannot finish is read by its outer program only (the acceptance
 *    says so). EVERY layer is read, the outer ones too, and the strongest stop wins.
 * 2. {@link layerStop} reads one command against the four rows, strongest first: privilege, remote, outside, discard.
 * 3. Options are read as the programs read them: a short option anywhere in a cluster, a long option exactly (for `git`, by a unique
 *    prefix of at least four characters), an attached or `=` value, the verb as the first word that is neither an option nor an option's
 *    value. Where a verb is "looked for on any later element" the first few words are searched, so an option value before it cannot hide it.
 *
 * Choices the reference leaves open, taken here: a `find -delete` with no start point removes from the working directory; `robocopy`'s
 * destination is its second positional word and its switches are the upper-case `/NAME[:value]` forms; a path in `rsync` or `scp` that
 * names a host is `host:path` by the reference's rule; `--location=global` counts as `-g` for the package managers.
 */

export type CommandStop = 'privilege' | 'remote' | 'outside' | 'discard';

/** Strongest first: the order the reference gives when several rows match. */
export const STOP_ORDER: readonly CommandStop[] = ['privilege', 'remote', 'outside', 'discard'];

/** The host's facts a stop reads: where a relative operand resolves and which places are the project. */
export interface StopFacts {
  /** The pinned working directory of the command; `''` when none is pinned (the work root is then used, never the process's own directory). */
  readonly cwd: string;
  /** The real work root. */
  readonly workRoot: string;
  /** Every authorised root (the work root among them), in every spelling the host knows (real and lexical). */
  readonly authorisedRoots: readonly string[];
  /** The system temporary directory (real path), when the host has one; `/tmp` counts as well on POSIX. */
  readonly tempDir: string | undefined;
  /** Other spellings of the same directory (`/var/folders/…` for `/private/var/folders/…` on macOS): a path the model reads from `$TMPDIR`. */
  readonly tempAliases?: readonly string[];
  /** Whether `/tmp` counts as a temporary directory on POSIX (the default): `false` when the person's home lives under it. */
  readonly slashTmp?: boolean;
  /** The platform the command runs on; it decides how `sed -i ''` reads (a BSD suffix, or a GNU empty script). Absent: this process's. */
  readonly platform?: NodeJS.Platform;
}

/** The platforms whose `sed -i` takes a backup suffix as a separate word (`sed -i '' SCRIPT FILE`); on GNU the empty word is the script. */
const BSD_SED_PLATFORMS: ReadonlySet<NodeJS.Platform> = new Set([
  'darwin',
  'freebsd',
  'openbsd',
  'netbsd',
]);

const MAX_DEPTH = 4;
const MAX_COMMANDS = 32;

const names = (list: readonly string[]): ReadonlySet<string> => new Set(list);

/** A program's name for the tables: the C3 normalisation (case-folded basename, `.exe` removed), `.cmd` and `.bat` removed, a `@version` dropped, the wrappers `gradlew` and `mvnw` read as `gradle` and `mvn`. */
export function stopProgramName(program: string): string {
  let base = programName(program);
  for (const suffix of ['.cmd', '.bat']) if (base.endsWith(suffix)) base = base.slice(0, -4);
  const at = base.indexOf('@');
  if (at > 0) base = base.slice(0, at);
  if (base === 'gradlew') return 'gradle';
  if (base === 'mvnw') return 'mvn';
  return base;
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* Reading options                                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

interface OptionSpec {
  /** The short options (letters) that take a value: attached (`-C/x`) or as the next argument. */
  readonly shortValue?: string;
  /** The long options (with their dashes) that take a value as the next argument (`--name=value` always carries its own). */
  readonly longValue?: ReadonlySet<string>;
}

const NO_OPTIONS: OptionSpec = {};

interface Parsed {
  /** The words that are neither options nor an option's value, and everything after `--`, in order. */
  readonly words: readonly string[];
  /** Every short option letter (`-f`) and long option name (`--force`, without a value) seen before `--`. */
  readonly flags: ReadonlySet<string>;
  /** The values of the value-taking options and of the `--name=value` forms, by option name. */
  readonly values: ReadonlyMap<string, readonly string[]>;
  /** The options seen before the first word: the global options of a program that has a verb (`docker -c ctx ps`). */
  readonly leading: ReadonlySet<string>;
}

function parseArgs(args: readonly string[], spec: OptionSpec = NO_OPTIONS): Parsed {
  const words: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string[]>();
  const addValue = (name: string, value: string): void => {
    const list = values.get(name);
    if (list === undefined) values.set(name, [value]);
    else list.push(value);
  };
  let literal = false;
  let leading: ReadonlySet<string> | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (literal) {
      words.push(arg);
      continue;
    }
    if (arg === '--') {
      literal = true;
      leading ??= new Set(flags);
      continue;
    }
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const name = equals < 0 ? arg : arg.slice(0, equals);
      flags.add(name);
      if (equals >= 0) addValue(name, arg.slice(equals + 1));
      else if (spec.longValue?.has(name) === true && index + 1 < args.length) {
        addValue(name, args[index + 1] ?? '');
        index += 1;
      }
      continue;
    }
    if (arg.length > 1 && arg.startsWith('-')) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg.charAt(at);
        flags.add(`-${letter}`);
        if (spec.shortValue?.includes(letter) === true) {
          const attached = arg.slice(at + 1);
          if (attached !== '') addValue(`-${letter}`, attached);
          else if (index + 1 < args.length) {
            addValue(`-${letter}`, args[index + 1] ?? '');
            index += 1;
          }
          break;
        }
      }
      continue;
    }
    leading ??= new Set(flags);
    words.push(arg);
  }
  return { words, flags, values, leading: leading ?? flags };
}

/** Whether a long option of the command is `full` or an abbreviation of it a program would read (at least `min` characters with the dashes: `--f` is `--force`). */
function hasLong(flags: ReadonlySet<string>, full: string, min = 3): boolean {
  for (const flag of flags) if (flag.length >= min && full.startsWith(flag)) return true;
  return false;
}

function anyValue(parsed: Parsed, ...options: readonly string[]): readonly string[] {
  return options.flatMap((option) => parsed.values.get(option) ?? []);
}

/** The first `window` words contain one of `verbs`. */
function verbInWindow(
  words: readonly string[],
  verbs: ReadonlySet<string>,
  window: number,
): boolean {
  return words.slice(0, window).some((word) => verbs.has(word));
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* Paths: outside the project                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

/** The devices a command writes to as a way of dropping output (`curl -o /dev/null`): they are no file outside the project. */
const DISCARD_DEVICES = names(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty']);

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function samePath(a: string, b: string): boolean {
  return relative(a, b) === '';
}

/** The temporary directories the stops treat as inside the project (the system one, its other spellings and `/tmp`). */
export function temporaryRoots(facts: StopFacts): readonly string[] {
  const roots = facts.tempDir === undefined ? [] : [resolve(facts.tempDir)];
  for (const alias of facts.tempAliases ?? []) roots.push(resolve(alias));
  if (sep === '/' && facts.slashTmp !== false) roots.push('/tmp');
  return roots;
}

/**
 * Whether an operand is outside the project: after the lexical resolution against the pinned working directory (or the work root), it is
 * in no authorised root, or it starts with `~`. For an operand that is `removed`, a root itself counts as outside (it takes the whole
 * project), as does any ancestor of a root, even one that sits under the system temporary directory (a project cloned into a
 * temporary folder is taken with its parent). The system temporary directory counts as inside, except itself.
 */
function outsideProject(operand: string, facts: StopFacts, removed: boolean): boolean {
  if (operand.startsWith('~')) return true;
  if (!removed && DISCARD_DEVICES.has(operand)) return false;
  const absolute = resolve(facts.cwd === '' ? facts.workRoot : facts.cwd, operand);
  const roots = [facts.workRoot, ...facts.authorisedRoots].map((root) => resolve(root));
  if (removed && roots.some((root) => within(absolute, root))) return true;
  if (roots.some((root) => within(root, absolute))) return false;
  return !temporaryRoots(facts).some((root) => !samePath(root, absolute) && within(root, absolute));
}

/** A value `-` (standard output or input) resolves to a name inside the working directory, so it is never outside. */
function anyOutside(operands: readonly string[], facts: StopFacts, removed: boolean): boolean {
  return operands.some((operand) => outsideProject(operand, facts, removed));
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* stop_outside                                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

const REMOVERS = names(STOP_TABLES.outsideRemovers);
const MACHINE_WIDE_KILLERS = names(STOP_TABLES.machineWideKillers);
const GLOBAL_PACKAGE_VERBS = names(STOP_TABLES.globalPackageVerbs);
const GLOBAL_TOOL_PROGRAMS = names(STOP_TABLES.globalToolPrograms);
const GLOBAL_TOOL_VERBS = names(STOP_TABLES.globalToolVerbs);
const PACKAGE_MANAGERS = names(STOP_TABLES.packageManagers);
const CONFIG_MANAGERS = names(STOP_TABLES.configManagers);

const TRUNCATE_SPEC: OptionSpec = { shortValue: 'sr', longValue: names(['--size', '--reference']) };
const SHRED_SPEC: OptionSpec = {
  shortValue: 'ns',
  longValue: names(['--iterations', '--size', '--random-source']),
};
const MOVE_SPEC: OptionSpec = {
  shortValue: 'tS',
  longValue: names(['--target-directory', '--suffix']),
};
const INSTALL_SPEC: OptionSpec = {
  shortValue: 'tmogS',
  longValue: names(['--target-directory', '--suffix', '--mode', '--owner', '--group']),
};
const RSYNC_SPEC: OptionSpec = {
  shortValue: 'eBfTM@',
  longValue: names([
    '--rsh',
    '--exclude',
    '--include',
    '--exclude-from',
    '--include-from',
    '--filter',
    '--files-from',
    '--port',
    '--timeout',
    '--bwlimit',
    '--chmod',
    '--chown',
    '--rsync-path',
    '--backup-dir',
    '--suffix',
    '--compare-dest',
    '--copy-dest',
    '--link-dest',
    '--block-size',
    '--log-file',
    '--temp-dir',
    '--partial-dir',
    '--max-size',
    '--min-size',
    '--modify-window',
    '--iconv',
    '--password-file',
    '--out-format',
    '--info',
    '--debug',
    '--remote-option',
    '--address',
    '--sockopts',
    '--max-delete',
    '--compress-level',
  ]),
};
const CURL_SPEC: OptionSpec = {
  shortValue: 'AbcCdDeEFHKmoPrTuUwxXyYzQt',
  longValue: names(['--output', '--output-dir']),
};
const WGET_SPEC: OptionSpec = {
  shortValue: 'OPoaeitTwlQUBIXDAR',
  longValue: names(['--output-document', '--directory-prefix']),
};
const UNZIP_SPEC: OptionSpec = { shortValue: 'd' };
const TAR_SPEC: OptionSpec = {
  shortValue: 'fCbLNTXIgF',
  longValue: names(['--file', '--directory', '--files-from', '--exclude-from']),
};
/**
 * The options of a package manager that take a value. The short letters differ by program (`npm -w NAME`, `pnpm -F FILTER -C DIR`, and
 * `pnpm -w` is a flag), and a letter that takes no value must not swallow the next word, which may be the verb.
 */
const PACKAGE_SHORT_VALUES: Readonly<Record<string, string>> = { npm: 'w', pnpm: 'FC' };

function packageSpec(program: string): OptionSpec {
  return { ...PACKAGE_SPEC, shortValue: PACKAGE_SHORT_VALUES[program] ?? '' };
}

/** The options of `docker compose` that take a value and may stand between `compose` and its verb. */
const COMPOSE_SPEC: OptionSpec = {
  shortValue: 'fp',
  longValue: names([
    '--file',
    '--project-name',
    '--profile',
    '--env-file',
    '--project-directory',
    '--ansi',
    '--parallel',
    '--progress',
  ]),
};

const PACKAGE_SPEC: OptionSpec = {
  longValue: names([
    '--workspace',
    '--filter',
    '--prefix',
    '--dir',
    '--cwd',
    '--location',
    '--registry',
    '--otp',
    '--tag',
    '--access',
    '--loglevel',
    '--userconfig',
    '--globalconfig',
    '--cache',
    '--scope',
    '--color',
  ]),
};

/**
 * The robocopy switches (`/MIR`, `/E`, `/R:3`, `/XD`). On Windows they are case-insensitive (`/mir` is `/MIR`) and a path has a drive or
 * backslashes; elsewhere robocopy is not a program, and a lower-case `/etc` is a path.
 */
const ROBOCOPY_SWITCH = /^\/[A-Z?]{1,8}(?::.*)?$/u;
const ROBOCOPY_SWITCH_ANY_CASE = /^\/[A-Za-z?]{1,8}(?::.*)?$/u;

/** What `find` searches, and where its expression begins in the arguments. */
interface FindReading {
  readonly points: readonly string[];
  /** The index of the first word of the expression (a primary, a `(` or a `!`), or the length of the arguments when there is none. */
  readonly expression: number;
}

/**
 * The start points of a `find`, read as `find` reads them: after its leading options (`-H -L -P -E -X -x -s -d -O<n>`, `-D <debug>`, the BSD
 * `-f <path>` which names a start point, and `--`), the words up to the first primary. None given is `.`.
 */
function findStartPoints(args: readonly string[]): FindReading {
  let index = 0;
  const points: string[] = [];
  while (index < args.length) {
    const arg = args[index] ?? '';
    if (
      arg === '-H' ||
      arg === '-L' ||
      arg === '-P' ||
      arg === '-E' ||
      arg === '-X' ||
      arg === '-x' ||
      arg === '-s' ||
      arg === '-d' ||
      /^-O\d?$/u.test(arg)
    ) {
      index += 1;
    } else if (arg === '-D') {
      index += 2;
    } else if (arg === '-f') {
      const path = args[index + 1];
      if (path !== undefined) points.push(path);
      index += 2;
    } else if (arg === '--') {
      index += 1;
      break;
    } else break;
  }
  for (; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (arg.startsWith('-') || arg === '(' || arg === ')' || arg === '!' || arg === ',') break;
    points.push(arg);
  }
  return { points: points.length === 0 ? ['.'] : points, expression: index };
}

/** `sed` edits files in place: `-i`, a cluster holding it before a value-taking letter, `--in-place[=SUFFIX]`. */
function sedFiles(args: readonly string[], bsd: boolean): readonly string[] | undefined {
  let inPlace = false;
  let scriptGiven = false;
  const words: string[] = [];
  let literal = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (literal) {
      words.push(arg);
      continue;
    }
    if (arg === '--') {
      literal = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
      if (name === '--in-place') inPlace = true;
      if (name === '--expression' || name === '--file') {
        scriptGiven = true;
        if (!arg.includes('=')) index += 1;
      }
      if (name === '--line-length' && !arg.includes('=')) index += 1;
      continue;
    }
    if (arg.length > 1 && arg.startsWith('-')) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg.charAt(at);
        if (letter === 'i' || letter === 'I') {
          inPlace = true;
          // BSD `sed -i '' SCRIPT FILE`: the empty word is the suffix, no script and no file. On GNU it is the script, and the next word a file.
          if (bsd && at === arg.length - 1 && args[index + 1] === '') index += 1;
          break;
        }
        if (letter === 'e' || letter === 'f' || letter === 'l') {
          if (letter !== 'l') scriptGiven = true;
          if (at === arg.length - 1) index += 1;
          break;
        }
      }
      continue;
    }
    words.push(arg);
  }
  if (!inPlace) return undefined;
  return scriptGiven ? words : words.slice(1);
}

/** The destination operand(s) of a copy-like command: the `-t` / `--target-directory` value, else the last word. */
function destinationsOf(parsed: Parsed): readonly string[] {
  const target = anyValue(parsed, '-t', '--target-directory');
  if (target.length > 0) return target;
  const last = parsed.words.at(-1);
  return last === undefined ? [] : [last];
}

function tarExtractsOutside(args: readonly string[], facts: StopFacts): boolean {
  const first = args[0] ?? '';
  const oldStyle = first !== '' && !first.startsWith('-');
  const parsed = parseArgs(oldStyle ? args.slice(1) : args, TAR_SPEC);
  let extracts =
    parsed.flags.has('-x') || parsed.flags.has('--extract') || parsed.flags.has('--get');
  const directories = [...anyValue(parsed, '-C', '--directory')];
  if (oldStyle) {
    if (first.includes('x')) extracts = true;
    const consumers = [...first].filter((letter) => 'fCbLNTXFg'.includes(letter));
    const at = consumers.indexOf('C');
    const named = at < 0 ? undefined : parsed.words[at];
    if (named !== undefined) directories.push(named);
  }
  return extracts && anyOutside(directories, facts, false);
}

function packageGlobal(parsed: Parsed): boolean {
  return (
    parsed.flags.has('-g') ||
    parsed.flags.has('--global') ||
    anyValue(parsed, '--location').includes('global')
  );
}

function killsEveryone(args: readonly string[]): boolean {
  let index = 0;
  const first = args[0] ?? '';
  if (first === '-s' || first === '-n' || first === '--signal') index = 2;
  else if (/^-(?:\d+|[A-Za-z][A-Za-z0-9]*)$/u.test(first)) index = 1;
  const operands = args.slice(index);
  const afterDashes = operands[0] === '--' ? operands.slice(1) : operands;
  // `kill` reads `-01`, `+0` and `-0` as the numbers they are: -1 is every process the user may signal, 0 every one of the group.
  return afterDashes.some((operand) => {
    if (!/^[+-]?\d+$/u.test(operand)) return false;
    const pid = Number(operand);
    return pid === -1 || pid === 0;
  });
}

/** The git command: its global options skipped, its verb, and what follows the verb. */
function gitCommand(args: readonly string[]): {
  readonly verb: string | undefined;
  readonly rest: readonly string[];
} {
  const valued = names([
    '--git-dir',
    '--work-tree',
    '--namespace',
    '--super-prefix',
    '--config-env',
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('-')) return { verb: arg, rest: args.slice(index + 1) };
    if (arg === '-C' || arg === '-c' || valued.has(arg)) index += 1;
  }
  return { verb: undefined, rest: [] };
}

/** `git config --global` and `--system` write a file outside the project: the machine-wide half of the `git config` row. */
function gitConfigIsMachineWide(args: readonly string[]): boolean {
  const { verb, rest } = gitCommand(args);
  if (verb !== 'config') return false;
  const flags = parseArgs(rest).flags;
  return hasLong(flags, '--global', 4) || hasLong(flags, '--system', 4);
}

/** `npm config set` and `delete` (and the `pnpm` and `yarn` forms) write the operator's own configuration. */
function packageConfigWrites(program: string, parsed: Parsed): boolean {
  return (
    CONFIG_MANAGERS.has(program) &&
    parsed.words[0] === 'config' &&
    (parsed.words[1] === 'set' || parsed.words[1] === 'delete')
  );
}

function outsideRow(program: string, args: readonly string[], facts: StopFacts): boolean {
  if (REMOVERS.has(program)) {
    const spec =
      program === 'truncate' ? TRUNCATE_SPEC : program === 'shred' ? SHRED_SPEC : NO_OPTIONS;
    const parsed = parseArgs(args, spec);
    // An option value that is a path is an operand (`truncate -r FILE`, `shred --random-source=FILE`).
    const paths = anyValue(parsed, '-r', '--reference', '--random-source');
    return anyOutside([...parsed.words, ...paths], facts, true);
  }
  if (MACHINE_WIDE_KILLERS.has(program)) return args.some((arg) => !arg.startsWith('-'));
  switch (program) {
    case 'find':
      return args.includes('-delete') && anyOutside(findStartPoints(args).points, facts, true);
    case 'mv': {
      const parsed = parseArgs(args, MOVE_SPEC);
      const target = anyValue(parsed, '-t', '--target-directory');
      if (target.length > 0)
        return anyOutside(parsed.words, facts, true) || anyOutside(target, facts, false);
      // The last operand is the destination, also when it is the only one (the form is invalid, and a stop on it costs nothing).
      return (
        anyOutside(parsed.words.slice(0, -1), facts, true) ||
        anyOutside(parsed.words.slice(-1), facts, false)
      );
    }
    case 'ln': {
      const parsed = parseArgs(args, MOVE_SPEC);
      const target = anyValue(parsed, '-t', '--target-directory');
      return anyOutside(target.length > 0 ? target : parsed.words.slice(-1), facts, false);
    }
    case 'cp':
    case 'install': {
      const parsed = parseArgs(args, program === 'install' ? INSTALL_SPEC : MOVE_SPEC);
      if (program === 'install' && (parsed.flags.has('-d') || parsed.flags.has('--directory')))
        return anyOutside(parsed.words, facts, false);
      return anyOutside(destinationsOf(parsed), facts, false);
    }
    case 'rsync':
      return anyOutside(
        destinationsOf(parseArgs(args, RSYNC_SPEC)).filter((word) => !isRemoteOperand(word)),
        facts,
        false,
      );
    case 'robocopy': {
      const switchPattern =
        (facts.platform ?? process.platform) === 'win32'
          ? ROBOCOPY_SWITCH_ANY_CASE
          : ROBOCOPY_SWITCH;
      const words = args.filter((arg) => !switchPattern.test(arg));
      const destination = words[1];
      return destination !== undefined && anyOutside([destination], facts, false);
    }
    case 'dd':
      return anyOutside(
        args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3)),
        facts,
        false,
      );
    case 'tee':
      return anyOutside(parseArgs(args).words, facts, false);
    case 'sed': {
      const files = sedFiles(args, BSD_SED_PLATFORMS.has(facts.platform ?? process.platform));
      return files !== undefined && anyOutside(files, facts, false);
    }
    case 'curl':
      return anyOutside(
        anyValue(parseArgs(args, CURL_SPEC), '-o', '--output', '--output-dir'),
        facts,
        false,
      );
    case 'wget':
      return anyOutside(
        anyValue(parseArgs(args, WGET_SPEC), '-O', '--output-document', '-P', '--directory-prefix'),
        facts,
        false,
      );
    case 'tar':
      return tarExtractsOutside(args, facts);
    case 'unzip':
      return anyOutside(anyValue(parseArgs(args, UNZIP_SPEC), '-d'), facts, false);
    case 'kill':
      return killsEveryone(args);
    case 'crontab':
      return true;
    case 'launchctl': {
      // `launchctl asuser UID <verb>` runs the verb as another session's user: the verb follows the user id.
      const words = parseArgs(args).words;
      return verbInWindow(
        words[0] === 'asuser' ? words.slice(2) : words,
        names(STOP_TABLES.launchctlVerbs),
        1,
      );
    }
    case 'systemctl': {
      const parsed = parseArgs(args);
      return (
        parsed.flags.has('--user') ||
        verbInWindow(parsed.words, names(STOP_TABLES.systemctlVerbs), 3)
      );
    }
    case 'git':
      return gitConfigIsMachineWide(args);
    default:
  }
  if (PACKAGE_MANAGERS.has(program)) {
    const parsed = parseArgs(args, packageSpec(program));
    if (program === 'yarn') {
      const at = parsed.words.slice(0, 3).indexOf('global');
      if (at >= 0 && parsed.words.length > at + 1) return true;
    }
    if (packageConfigWrites(program, parsed)) return true;
    return packageGlobal(parsed) && verbInWindow(parsed.words, GLOBAL_PACKAGE_VERBS, 3);
  }
  if (GLOBAL_TOOL_PROGRAMS.has(program))
    return verbInWindow(
      parseArgs(args).words.filter((word) => !word.startsWith('+')),
      GLOBAL_TOOL_VERBS,
      2,
    );
  if (program === 'uv') {
    const words = parseArgs(args).words;
    return words[0] === 'tool' && GLOBAL_TOOL_VERBS.has(words[1] ?? '');
  }
  return false;
}

/** The `stop_outside` row alone, for an innermost command (the wrappers already removed). The independent second implementation is compared with this. */
export function matchesStopOutside(argv: readonly string[], facts: StopFacts): boolean {
  const [program, ...args] = argv;
  return program !== undefined && outsideRow(stopProgramName(program), args, facts);
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* stop_privilege                                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

const PRIVILEGE_ANY = names(STOP_TABLES.privilegeAny);
const PRIVILEGE_OUTSIDE_OPERAND = names(STOP_TABLES.privilegeOutsideOperand);

function privilegeRow(program: string, args: readonly string[], facts: StopFacts): boolean {
  if (PRIVILEGE_ANY.has(program)) return true;
  return PRIVILEGE_OUTSIDE_OPERAND.has(program) && anyOutside(parseArgs(args).words, facts, false);
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* stop_remote                                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

const WRITE_VERBS = names(STOP_TABLES.writeVerbs);
const CLOUD_CLIS = names(STOP_TABLES.cloudClis);
const KUBE_TOOLS = names(STOP_TABLES.kubeTools);
const INFRA_TOOLS = names(STOP_TABLES.infraTools);
const CLUSTER_READ_VERBS = names(STOP_TABLES.clusterReadVerbs);
const INFRA_READ_VERBS = names(STOP_TABLES.infraReadVerbs);
const RELEASE_TOOLS = names(STOP_TABLES.releaseTools);
const CONTAINER_ENGINES = names(STOP_TABLES.containerEngines);
const REMOTE_SHELLS = names(STOP_TABLES.remoteShells);
const REMOTE_COPIES = names(STOP_TABLES.remoteCopies);
const GH_PAIRS = names(STOP_TABLES.ghWritePairs);
const GH_GROUPS = names(STOP_TABLES.ghWriteGroups);

const CLOUD_SPEC: OptionSpec = {
  shortValue: 'artnopgs',
  longValue: names([
    '--profile',
    '--region',
    '--output',
    '--query',
    '--endpoint-url',
    '--project',
    '--account',
    '--zone',
    '--configuration',
    '--format',
    '--filter',
    '--app',
    '--remote',
    '--team',
    '--token',
    '--scope',
    '--cwd',
    '--stack',
    '--cluster',
    '--name',
    '--namespace',
    '--context',
    '--config',
    '--log-level',
    '--org',
    '--space',
    '--subscription',
    '--resource-group',
    '--location',
    '--env',
    '--environment',
    '--site',
    '--email',
  ]),
};
const SSH_SPEC: OptionSpec = { shortValue: 'BbcDEeFIiJLlmOopQRSWw' };
const MOSH_SPEC: OptionSpec = {
  shortValue: 'p',
  longValue: names(['--ssh', '--port', '--predict', '--family', '--server', '--bind-server']),
};
const SCP_SPEC: OptionSpec = { shortValue: 'PiFlScJoDX' };
const GH_SPEC: OptionSpec = {
  shortValue: 'RXHfFqtp',
  longValue: names([
    '--repo',
    '--method',
    '--header',
    '--field',
    '--raw-field',
    '--input',
    '--jq',
    '--template',
    '--hostname',
    '--cache',
    '--preview',
  ]),
};
const GIT_PUSH_SPEC: OptionSpec = {
  shortValue: 'o',
  longValue: names(['--push-option', '--repo', '--receive-pack', '--exec']),
};
const KUBE_VALUE_OPTIONS = names([
  '-n',
  '--namespace',
  '--context',
  '--kube-context',
  '--kubeconfig',
  '--kube-apiserver',
  '--cluster',
  '--user',
  '--request-timeout',
  '--server',
  '-s',
  '-v',
  '--v',
]);
const KUBE_FLAG_OPTIONS = names(['--help', '-h', '--debug', '--version']);
const INFRA_FLAG_OPTIONS = names(['-help', '-version', '--help', '-chdir']);

/** `host:path`, `user@host:path` or `rsync://…`: a `:` before the first `/`, other than a one-letter Windows drive. */
function isRemoteOperand(word: string): boolean {
  if (word.startsWith('rsync://')) return true;
  const colon = word.indexOf(':');
  if (colon <= 0) return false;
  if (colon === 1 && /^[A-Za-z]$/u.test(word.charAt(0))) return false;
  const slash = word.search(/[\\/]/u);
  return slash < 0 || slash > colon;
}

function isPathOperand(word: string): boolean {
  return /[\\/]/u.test(word) || word.startsWith('.') || word.startsWith('~');
}

function isWriteVerb(word: string): boolean {
  return (
    WRITE_VERBS.has(word) || STOP_TABLES.writeVerbPrefixes.some((prefix) => word.startsWith(prefix))
  );
}

/** Whether a command of a cluster tool stops: any verb but the read ones, and any option before the verb that is not a read option. */
function clusterStop(
  args: readonly string[],
  readVerbs: ReadonlySet<string>,
  valueOptions: ReadonlySet<string>,
  flagOptions: ReadonlySet<string>,
): boolean {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('-') || arg === '-') return !readVerbs.has(arg);
    const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (flagOptions.has(name)) continue;
    if (valueOptions.has(name)) {
      if (!arg.includes('=')) index += 1;
      continue;
    }
    // A short option with its value attached (`kubectl -nkube-system get pods`).
    if (!arg.startsWith('--') && arg.length > 2 && valueOptions.has(arg.slice(0, 2))) continue;
    return true;
  }
  return false;
}

function cloudStop(program: string, args: readonly string[]): boolean {
  const parsed = parseArgs(args, CLOUD_SPEC);
  const words = parsed.words.slice(0, 6);
  if (program === 'vercel') {
    if (parsed.flags.has('--prod')) return true;
    if (parsed.words.length === 0)
      return !(
        parsed.flags.has('--help') ||
        parsed.flags.has('-h') ||
        parsed.flags.has('--version') ||
        parsed.flags.has('-v')
      );
    if (parsed.words.some(isPathOperand)) return true;
  }
  if (program === 'heroku' && words[0] === 'run') return true;
  return words.some((word) => word.split(':').some(isWriteVerb));
}

function ghStop(args: readonly string[]): boolean {
  const parsed = parseArgs(args, GH_SPEC);
  const [group, sub] = parsed.words;
  if (group === undefined) return false;
  if (GH_GROUPS.has(group) || GH_PAIRS.has(`${group} ${sub ?? ''}`)) return true;
  if (group !== 'api') return false;
  const methods = anyValue(parsed, '-X', '--method');
  if (methods.some((method) => !['GET', 'HEAD'].includes(method.toUpperCase()))) return true;
  return ['-f', '-F', '--field', '--raw-field', '--input'].some((flag) => parsed.flags.has(flag));
}

function gitPushStop(rest: readonly string[]): boolean {
  const parsed = parseArgs(rest, GIT_PUSH_SPEC);
  if (parsed.flags.has('-f') || parsed.flags.has('-d')) return true;
  for (const full of [
    '--force',
    '--force-with-lease',
    '--force-if-includes',
    '--delete',
    '--mirror',
    '--prune',
  ])
    if (hasLong(parsed.flags, full)) return true;
  return parsed.words.slice(1).some((word) => word.startsWith('+') || word.startsWith(':'));
}

/** The commands of a package manager that run a script or a program, whose later words are theirs and no verb of the manager. */
const SCRIPT_COMMANDS = names(['test', 'tst', 't', 'start', 'stop', 'restart', 'exec', 'x', 'dlx']);
const SCRIPT_NAME_COMMANDS = names(['run', 'run-script', 'rum', 'urn']);

/**
 * The words of a package manager line that can hold a publication verb: after a command that runs a script or a program, the words are the
 * script's own (`pnpm test publish` filters tests; `npm test -- owner` passes `owner` on), except the name of the script `run` runs
 * (`npm run publish` may publish).
 */
function scriptWords(program: string, words: readonly string[]): readonly string[] {
  if (!PACKAGE_MANAGERS.has(program)) return words;
  const first = words[0] ?? '';
  if (SCRIPT_COMMANDS.has(first)) return words.slice(0, 1);
  if (SCRIPT_NAME_COMMANDS.has(first)) return words.slice(0, 2);
  return words;
}

/** `npm` reads any unique prefix of a command (`npm pub`, `npm unpubl`, `npm depr`): a word of three or more letters that starts a verb of the row. */
function abbreviatesNpmVerb(word: string, verbs: readonly string[]): boolean {
  return word.length >= 3 && verbs.some((verb) => verb.startsWith(word));
}

/** `publish`, and every task that starts with it (`publishPlugins`, `publishToSonatype`) except the ones that publish to the local repository only. */
function isGradlePublishTask(task: string): boolean {
  return (
    task === STOP_TABLES.buildToolPublish.gradle ||
    (task.startsWith(STOP_TABLES.buildToolPublish.gradle) && !task.endsWith('ToMavenLocal'))
  );
}

function remoteRow(program: string, args: readonly string[]): boolean {
  for (const row of STOP_TABLES.publication) {
    if (!row.programs.includes(program)) continue;
    const all = parseArgs(args, packageSpec(program)).words.filter((word) => !word.startsWith('+'));
    const words = scriptWords(program, all);
    const verbs = names(row.verbs);
    if (verbInWindow(words, verbs, row.window)) return true;
    // `npm` abbreviates its command word (`npm pub`), and only that: the word after `run` or in an argument is no verb.
    if (program === 'npm' && words.slice(0, 1).some((word) => abbreviatesNpmVerb(word, row.verbs)))
      return true;
  }
  if (RELEASE_TOOLS.has(program)) return true;
  // `pnpm semantic-release` and `yarn release-it` run a release tool the project has installed.
  if (
    PACKAGE_MANAGERS.has(program) &&
    parseArgs(args, packageSpec(program))
      .words.slice(0, 2)
      .some((word) => RELEASE_TOOLS.has(word))
  )
    return true;
  switch (program) {
    case 'dotnet': {
      const words = parseArgs(args).words;
      const at = words.indexOf(STOP_TABLES.dotnetNugetPush[0]);
      return at >= 0 && words[at + 1] === STOP_TABLES.dotnetNugetPush[1];
    }
    case 'mvn':
      return parseArgs(args).words.some(
        (word) =>
          word === STOP_TABLES.buildToolPublish.mvn ||
          word.startsWith(`${STOP_TABLES.buildToolPublish.mvn}:`),
      );
    case 'gradle':
      return parseArgs(args).words.some((word) =>
        isGradlePublishTask(word.split(':').at(-1) ?? ''),
      );
    case 'git': {
      const { verb, rest } = gitCommand(args);
      return verb === 'push' && gitPushStop(rest);
    }
    case 'gh':
      return ghStop(args);
    default:
  }
  if (REMOTE_SHELLS.has(program))
    return parseArgs(args, program === 'ssh' ? SSH_SPEC : MOSH_SPEC).words.length >= 2;
  if (CONTAINER_ENGINES.has(program)) {
    const parsed = parseArgs(args, {
      shortValue: 'Hcl',
      longValue: names(['--host', '--context', '--config', '--log-level']),
    });
    // The remote options are the engine's own only before the verb: after it they belong to the container's command (`docker run img grep -H`,
    // `docker run -c 512`).
    const remote = [
      ...STOP_TABLES.containerRemoteOptions,
      ...STOP_TABLES.containerRemoteGlobalOptions,
    ].some((option) => parsed.leading.has(option));
    if (remote) return true;
    // `docker compose -f file push`: compose's own value options come between the verb and `push`.
    const words =
      parsed.words[0] === 'compose'
        ? ['compose', ...parseArgs(args.slice(args.indexOf('compose') + 1), COMPOSE_SPEC).words]
        : parsed.words;
    return (
      verbInWindow(words, names(['push']), 2) ||
      (['build', 'buildx', 'bake'].some((verb) => parsed.words.slice(0, 2).includes(verb)) &&
        hasLong(parsed.flags, '--push'))
    );
  }
  if (KUBE_TOOLS.has(program))
    return clusterStop(args, CLUSTER_READ_VERBS, KUBE_VALUE_OPTIONS, KUBE_FLAG_OPTIONS);
  if (INFRA_TOOLS.has(program))
    return clusterStop(args, INFRA_READ_VERBS, new Set<string>(), INFRA_FLAG_OPTIONS);
  if (CLOUD_CLIS.has(program)) return cloudStop(program, args);
  if (REMOTE_COPIES.has(program)) {
    const spec = program === 'rsync' ? RSYNC_SPEC : SCP_SPEC;
    return parseArgs(args, spec).words.some(isRemoteOperand);
  }
  return false;
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* stop_discard                                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

const STASH_DISCARDS = names(STOP_TABLES.discardGitStash);
const REFLOG_DISCARDS = names(STOP_TABLES.discardGitReflog);

function discardRow(program: string, args: readonly string[]): boolean {
  if (program !== 'git') return false;
  const { verb, rest } = gitCommand(args);
  switch (verb) {
    case 'reset':
      return hasLong(parseArgs(rest).flags, '--hard');
    case 'clean': {
      const flags = parseArgs(rest, { shortValue: 'e', longValue: names(['--exclude']) }).flags;
      const force = flags.has('-f') || hasLong(flags, '--force');
      // The last option wins, and `--no-dry-run` turns a dry run off wherever it stands, so it cancels any `-n` before it.
      const dry =
        (flags.has('-n') || hasLong(flags, '--dry-run')) && !hasLong(flags, '--no-dry-run');
      return force && !dry;
    }
    case 'checkout': {
      const parsed = parseArgs(rest, {
        shortValue: 'bB',
        longValue: names(['--orphan', '--conflict', '--pathspec-from-file']),
      });
      return (
        rest.includes('--') ||
        parsed.words.includes('.') ||
        parsed.flags.has('-f') ||
        hasLong(parsed.flags, '--force') ||
        parsed.flags.has('-p') ||
        hasLong(parsed.flags, '--patch')
      );
    }
    case 'restore': {
      const flags = parseArgs(rest, {
        shortValue: 's',
        longValue: names(['--source', '--pathspec-from-file']),
      }).flags;
      const staged =
        (flags.has('-S') || hasLong(flags, '--staged', 5)) && !hasLong(flags, '--no-staged', 5);
      const worktree = flags.has('-W') || hasLong(flags, '--worktree');
      return !staged || worktree;
    }
    case 'switch': {
      const flags = parseArgs(rest, {
        shortValue: 'cC',
        longValue: names(['--orphan', '--conflict']),
      }).flags;
      return hasLong(flags, '--discard-changes') || flags.has('-f') || hasLong(flags, '--force');
    }
    case 'stash':
      return STASH_DISCARDS.has(parseArgs(rest).words[0] ?? '');
    case 'reflog':
      return REFLOG_DISCARDS.has(parseArgs(rest).words[0] ?? '');
    case 'gc':
      return hasLong(parseArgs(rest).flags, '--prune', 5);
    default:
      return false;
  }
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* Unwrapping                                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

interface WrapperGrammar {
  readonly flags?: ReadonlySet<string>;
  readonly values?: ReadonlySet<string>;
  readonly assignments?: boolean;
  /** A legacy numeric option such as `nice -10`. */
  readonly numeric?: boolean;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u;

/**
 * The index in `args` of the command a wrapper runs, after its own options; `undefined` when there is none or when an option the grammar
 * does not know comes first (the form cannot be finished, so the wrapper's outer program is all that is read).
 */
function commandStart(args: readonly string[], grammar: WrapperGrammar): number | undefined {
  let index = 0;
  while (index < args.length) {
    const arg = args[index] ?? '';
    if (arg === '--') return index + 1 < args.length ? index + 1 : undefined;
    if (grammar.assignments === true && ASSIGNMENT.test(arg)) {
      index += 1;
      continue;
    }
    if (!arg.startsWith('-') || arg === '-') return index;
    const long = arg.startsWith('--');
    const name = long && arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (grammar.flags?.has(name) === true || (grammar.numeric === true && /^-\d+$/u.test(arg))) {
      index += 1;
    } else if (grammar.values?.has(name) === true) {
      index += long && arg.includes('=') ? 1 : 2;
    } else if (!long && arg.length > 2 && grammar.values?.has(arg.slice(0, 2)) === true) {
      index += 1;
    } else return undefined;
  }
  return undefined;
}

const WRAPPERS: Readonly<Record<string, WrapperGrammar>> = {
  env: {
    flags: names(['-i', '--ignore-environment', '-0', '--null', '-v', '--debug']),
    values: names(['-u', '--unset', '-C', '--chdir']),
    assignments: true,
  },
  nohup: {},
  nice: { values: names(['-n', '--adjustment']), numeric: true },
  time: {
    flags: names(['-p', '-v', '-a', '-l', '--portability', '--verbose', '--append']),
    values: names(['-f', '--format', '-o', '--output']),
  },
  stdbuf: { values: names(['-i', '-o', '-e', '--input', '--output', '--error']) },
  exec: { flags: names(['-c', '-l']), values: names(['-a']) },
  watch: {
    flags: names([
      '-d',
      '--differences',
      '-t',
      '--no-title',
      '-e',
      '--errexit',
      '-b',
      '--beep',
      '-x',
      '--exec',
      '-p',
      '--precise',
      '-c',
      '--color',
      '-C',
      '--no-color',
      '-q',
      '-w',
      '--no-wrap',
    ]),
    values: names(['-n', '--interval']),
  },
  xargs: {
    flags: names([
      '-0',
      '--null',
      '-r',
      '--no-run-if-empty',
      '-t',
      '--verbose',
      '-p',
      '--interactive',
      '-x',
      '--exit',
      '-o',
      '--open-tty',
    ]),
    values: names([
      '-a',
      '--arg-file',
      '-d',
      '--delimiter',
      '-E',
      '-I',
      '-L',
      '-n',
      '--max-args',
      '-P',
      '--max-procs',
      '-s',
      '--max-chars',
    ]),
  },
};

const LAUNCHER_FLAGS = names([
  '-y',
  '--yes',
  '--no',
  '--no-install',
  '-q',
  '--quiet',
  '--silent',
  '--ignore-existing',
  '--prefer-online',
  '--prefer-offline',
  '--offline',
  '--bun',
  '--isolated',
  '--no-cache',
  '--no-progress',
  '--no-sync',
  '--frozen',
  '--locked',
  '--no-project',
  '--system-site-packages',
  '--keep-file-descriptors',
  '-r',
  '--recursive',
  '--shell-mode',
]);
const LAUNCHER_VALUES = names([
  '-p',
  '--package',
  '--registry',
  '--userconfig',
  '--from',
  '--with',
  '--python',
  '--with-requirements',
  '--index-url',
  '--directory',
  '--project',
  '--spec',
  '--pip-args',
  '--filter',
  '-F',
  '-C',
  '--dir',
]);
const LAUNCHER_GRAMMAR: WrapperGrammar = { flags: LAUNCHER_FLAGS, values: LAUNCHER_VALUES };
/** `pnpm`'s own flags before its verb: `-w` (the workspace root) and `-r` (every package) take no value. */
const PNPM_GRAMMAR: WrapperGrammar = {
  flags: new Set([...LAUNCHER_FLAGS, '-w', '--workspace-root', '-r', '--recursive']),
  values: LAUNCHER_VALUES,
};

/** The word that follows the launcher words (`pnpm exec`, `uv tool run`), or the first operand of `npx`-like programs. */
function launcherCommand(program: string, args: readonly string[]): number | undefined {
  switch (program) {
    case 'npx':
    case 'bunx':
    case 'pnpx':
    case 'uvx':
      return commandStart(args, LAUNCHER_GRAMMAR);
    case 'pnpm':
    case 'yarn':
    case 'npm':
    case 'bun': {
      const grammar = program === 'pnpm' ? PNPM_GRAMMAR : LAUNCHER_GRAMMAR;
      const at = commandStart(args, grammar);
      const verb = at === undefined ? undefined : args[at];
      if (at === undefined || verb === undefined) return undefined;
      // `npm x` and `npm exe` are `npm exec`; `bun x` is `bunx`.
      const wanted =
        program === 'npm' ? ['exec', 'exe', 'x'] : program === 'bun' ? ['x'] : ['exec', 'dlx'];
      if (!wanted.includes(verb)) return undefined;
      const inner = commandStart(args.slice(at + 1), grammar);
      return inner === undefined ? undefined : at + 1 + inner;
    }
    case 'pipx': {
      if (args[0] !== 'run') return undefined;
      const inner = commandStart(args.slice(1), LAUNCHER_GRAMMAR);
      return inner === undefined ? undefined : 1 + inner;
    }
    case 'uv': {
      // `uv` takes its own options (`--directory DIR`, `-q`) before the verb.
      const head = commandStart(args, LAUNCHER_GRAMMAR);
      if (head === undefined) return undefined;
      const skip =
        args[head] === 'run'
          ? head + 1
          : args[head] === 'tool' && args[head + 1] === 'run'
            ? head + 2
            : 0;
      if (skip === 0) return undefined;
      const inner = commandStart(args.slice(skip), LAUNCHER_GRAMMAR);
      return inner === undefined ? undefined : skip + inner;
    }
    case 'bundle': {
      if (args[0] !== 'exec') return undefined;
      const inner = commandStart(args.slice(1), LAUNCHER_GRAMMAR);
      return inner === undefined ? undefined : 1 + inner;
    }
    default:
      return undefined;
  }
}

/**
 * The most characters one `find` may expand its `{}` into, over all its start points and `-exec` commands. A word with many `{}` and a long
 * start point multiplies out (8,000 `{}` and a 16 KB start point are 128 MB), so the expansion is measured BEFORE it is made and a `find`
 * over the bound is not read: it is a stop, as a line with too many commands is (see {@link ReadingTooLarge}).
 */
const MAX_EXPANDED_CHARS = 256 * 1024;

/** The line asks for more reading than the bounds allow. It is never read in part: {@link readCommands} makes it a stop. */
class ReadingTooLarge extends Error {}

const FIND_EXEC = names(['-exec', '-execdir', '-ok', '-okdir']);
/** The forms that run the command in the directory of the file they matched, not in the directory `find` was started in. */
const FIND_EXEC_IN_DIRECTORY = names(['-execdir', '-okdir']);
const FIND_LITERAL = /^[A-Za-z0-9._/-]+$/u;
/** The words that make an expression too involved to say what it leaves out. */
const FIND_COMBINATORS = names(['-o', '-or', ',', '(', '\\(', '!', '-not']);

/**
 * Exclude a directory start point only when a known conjunct makes a match
 * impossible. Unknown primaries can take values, so their arguments cannot
 * be read as filters. Keep patterns with glob or locale-dependent syntax.
 */
function expressionSkipsStartPoint(expression: readonly string[], point: string): boolean {
  if (expression.some((word) => FIND_COMBINATORS.has(word))) return false;
  for (let index = 0; index < expression.length; index += 2) {
    const primary = expression[index];
    const value = expression[index + 1];
    if (value === undefined) return false;
    switch (primary) {
      case '-mindepth':
        if (/^[0-9]+$/u.test(value) && Number(value) >= 1) return true;
        break;
      case '-type':
        if (value === 'f' && (point === '.' || point === '..' || point.endsWith('/'))) return true;
        break;
      case '-name':
      case '-iname': {
        const name = baseName(point) ?? (point === '.' || point === '..' ? point : undefined);
        if (name !== undefined && FIND_LITERAL.test(name) && FIND_LITERAL.test(value)) {
          const equal =
            primary === '-name' ? name === value : name.toLowerCase() === value.toLowerCase();
          if (!equal) return true;
        }
        break;
      }
      case '-maxdepth':
      case '-mtime':
        break;
      default:
        return false;
    }
  }
  return false;
}

/** One command a wrapper, a launcher or a `find` runs, and the directories it is moved to first (beyond those of the wrapper's own options). */
interface Inner {
  readonly argv: readonly string[];
  readonly chdirs: readonly string[];
}

const plain = (argv: readonly string[]): Inner => ({ argv, chdirs: [] });

/** The last path component of `path`, or `undefined` for `.`, `..`, a root or nothing (`find` then runs in the start point itself). */
function baseName(path: string): string | undefined {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  const trimmed = path.slice(0, end);
  const name = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  return name === '' || name === '.' || name === '..' ? undefined : name;
}

/**
 * The commands one `find -exec` runs. `find` replaces `{}` by each path it matched, and a match is the start point itself or something below
 * it, so the command is read for each start point with `{}` replaced by a child of it: `find /etc -exec rm {} +` is `rm /etc/_`, and
 * `find .. -exec rm {} +` is `rm ../_`, both outside; `find . -exec rm {} +` is `rm ./_`, inside. Unless the expression before the `-exec`
 * leaves it out ({@link expressionSkipsStartPoint}) the command is read on the start point itself as well: `find /work/proj -exec rm -rf {} +` is
 * `rm -rf /work/proj`, the removal of a root. A command with no `{}` is read as it is.
 *
 * `-execdir` and `-okdir` run the command in the directory of each match, with `{}` as `./name`: the command is read there, so a start point
 * outside the project moves every operand outside, whether or not the command names the match. `budget.chars` is what is left of {@link MAX_EXPANDED_CHARS}; spending past it throws
 * {@link ReadingTooLarge}.
 */
function findExecCommands(
  command: readonly string[],
  points: readonly string[],
  budget: { chars: number },
  options: { readonly inDirectory: boolean; readonly expression: readonly string[] },
): readonly Inner[] {
  // Run where `find` was started, a command that names no match is the same for every one of them.
  if (!options.inDirectory && !command.some((word) => word.includes('{}'))) return [plain(command)];
  const variants: { readonly replacement: string; readonly chdirs: readonly string[] }[] = [];
  for (const point of points) {
    if (variants.length >= MAX_COMMANDS) throw new ReadingTooLarge();
    const child = options.inDirectory ? './_' : point.endsWith('/') ? `${point}_` : `${point}/_`;
    variants.push({ replacement: child, chdirs: options.inDirectory ? [point] : [] });
    if (expressionSkipsStartPoint(options.expression, point)) continue;
    if (options.inDirectory) {
      const name = baseName(point);
      variants.push(
        name === undefined
          ? { replacement: './.', chdirs: [point] }
          : {
              replacement: `./${name}`,
              chdirs: [point.endsWith('/') ? `${point}..` : `${point}/..`],
            },
      );
    } else variants.push({ replacement: point, chdirs: [] });
  }
  return variants.map(({ replacement, chdirs }) => {
    for (const word of command) {
      const holes = word.split('{}').length - 1;
      budget.chars -= word.length + holes * replacement.length;
      if (budget.chars < 0) throw new ReadingTooLarge();
    }
    return { argv: command.map((word) => word.replaceAll('{}', replacement)), chdirs };
  });
}

/** The commands a command runs, when it is a wrapper or launcher (empty otherwise, and when the form cannot be finished). */
function innerCommands(argv: readonly string[]): readonly Inner[] {
  const [first, ...args] = argv;
  if (first === undefined) return [];
  const program = stopProgramName(first);
  if (program === 'find') {
    const inner: Inner[] = [];
    const { points, expression } = findStartPoints(args);
    const budget = { chars: MAX_EXPANDED_CHARS };
    for (let index = expression; index < args.length; index += 1) {
      const primary = args[index] ?? '';
      if (!FIND_EXEC.has(primary)) continue;
      // The command ends at `;`, or at a `+` that follows `{}`: a `+` anywhere else is one of its arguments.
      let end = index + 1;
      while (
        end < args.length &&
        args[end] !== ';' &&
        !(args[end] === '+' && args[end - 1] === '{}')
      )
        end += 1;
      if (end > index + 1)
        inner.push(
          ...findExecCommands(args.slice(index + 1, end), points, budget, {
            inDirectory: FIND_EXEC_IN_DIRECTORY.has(primary),
            expression: args.slice(expression, index),
          }),
        );
      // More commands than are ever read: no need to build the rest.
      if (inner.length > MAX_COMMANDS) throw new ReadingTooLarge();
      index = end;
    }
    return inner;
  }
  if (program === 'busybox' || program === 'toybox')
    return args.length > 0 && !(args[0] ?? '').startsWith('-') ? [plain(args)] : [];
  if (program === 'command') {
    // `command -v npm` and `command -V npm` only look a program up: `-v` is no option the grammar knows, so the form cannot be finished.
    const at = commandStart(args, { flags: names(['-p']) });
    return at === undefined ? [] : [plain(args.slice(at))];
  }
  const grammar = WRAPPERS[program];
  if (grammar !== undefined) {
    const at = commandStart(args, grammar);
    return at === undefined || at >= args.length ? [] : [plain(args.slice(at))];
  }
  // `timeout` runs the word after its duration.
  if (program === 'timeout') {
    const at = commandStart(args, {
      flags: names(['-v', '--verbose', '--foreground', '--preserve-status']),
      values: names(['-s', '--signal', '-k', '--kill-after']),
    });
    return at === undefined || at + 1 >= args.length ? [] : [plain(args.slice(at + 1))];
  }
  const at = launcherCommand(program, args);
  return at === undefined || at >= args.length ? [] : [plain(args.slice(at))];
}

function dropAssignments(argv: readonly string[]): readonly string[] {
  let index = 0;
  while (index < argv.length && ASSIGNMENT.test(argv[index] ?? '')) index += 1;
  return argv.slice(index);
}

/** The options of a wrapper or launcher that change the working directory of the command it runs. */
const CHDIR_OPTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  env: names(['-C', '--chdir']),
  pnpm: names(['-C', '--dir']),
  uv: names(['--directory']),
  uvx: names(['--directory']),
};

/** The directories a wrapper moves to before it runs the command: the values of its chdir options, in order. */
function chdirValues(program: string, head: readonly string[]): readonly string[] {
  const options = CHDIR_OPTIONS[program];
  if (options === undefined) return [];
  const values: string[] = [];
  for (let index = 0; index < head.length; index += 1) {
    const arg = head[index] ?? '';
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = equals > 0 ? arg.slice(0, equals) : arg;
    if (options.has(name)) {
      const value = equals > 0 ? arg.slice(equals + 1) : head[index + 1];
      if (value !== undefined) values.push(value);
      if (equals < 0) index += 1;
    } else if (!arg.startsWith('--') && arg.length > 2 && options.has(arg.slice(0, 2))) {
      values.push(arg.slice(2));
    }
  }
  return values;
}

/** One command a line runs, and the directories the wrappers around it moved to first. */
interface Layer {
  readonly argv: readonly string[];
  readonly chdirs: readonly string[];
}

interface CommandReading {
  readonly layers: readonly Layer[];
  /** More than {@link MAX_COMMANDS} commands were found, or the line asked for more reading than the bounds allow: the rest was not read. */
  readonly truncated: boolean;
}

function readCommands(argv: readonly string[]): CommandReading {
  const out: Layer[] = [];
  let truncated = false;
  const visit = (line: readonly string[], depth: number, chdirs: readonly string[]): void => {
    const command = dropAssignments(line);
    if (command.length === 0) return;
    if (out.length >= MAX_COMMANDS) {
      truncated = true;
      return;
    }
    out.push({ argv: command, chdirs });
    const program = stopProgramName(command[0] ?? '');
    let inners: readonly Inner[];
    try {
      inners = innerCommands(command);
    } catch (error) {
      if (!(error instanceof ReadingTooLarge)) throw error;
      truncated = true;
      return;
    }
    if (depth >= MAX_DEPTH) {
      truncated ||= inners.length > 0;
      return;
    }
    for (const inner of inners) {
      const head = command.slice(1, Math.max(1, command.length - inner.argv.length));
      visit(inner.argv, depth + 1, [...chdirs, ...chdirValues(program, head), ...inner.chdirs]);
    }
  };
  visit(argv, 0, []);
  return { layers: out, truncated };
}

/**
 * Every command a line runs: the line itself, and each command inside a wrapper or launcher, up to four levels. The assignments before a
 * program are dropped. At most {@link MAX_COMMANDS} are read, so a hostile `find -exec` cannot make the check unbounded; a line that has
 * more is a stop (see {@link commandStop}), as is a wrapper with a readable command beyond four levels.
 */
export function collectCommands(argv: readonly string[]): readonly (readonly string[])[] {
  return readCommands(argv).layers.map((layer) => layer.argv);
}

/* ------------------------------------------------------------------------------------------------------------------------------------ */
/* The stop of a line                                                                                                                   */
/* ------------------------------------------------------------------------------------------------------------------------------------ */

/**
 * The operands a plain remover deletes (`rm`, `rmdir`), as the argv gives them, or `undefined` for any other program. `shred` and `truncate`
 * read option values as paths and so are not plain; the reviewer is never shown them (ADR-0158 section 3, condition 4).
 */
export function plainRemoverOperands(argv: readonly string[]): readonly string[] | undefined {
  const [first, ...args] = argv;
  if (first === undefined) return undefined;
  const program = stopProgramName(first);
  return program === 'rm' || program === 'rmdir' ? parseArgs(args).words : undefined;
}

/**
 * The machine-wide effects of `stop_outside` that no typed sentence bounds (ADR-0158 section 2): `killall`, `pkill`, `kill -1` and `kill 0`,
 * `git config --global` and `--system`, a package manager's `config set`, `crontab`, `launchctl` and `systemctl`. The reviewer is never consulted
 * about them, whatever the person typed.
 */
export function machineWideEffect(argv: readonly string[]): boolean {
  const [first, ...args] = argv;
  if (first === undefined) return false;
  const program = stopProgramName(first);
  if (MACHINE_WIDE_KILLERS.has(program)) return true;
  switch (program) {
    case 'kill':
      return killsEveryone(args);
    case 'crontab':
    case 'launchctl':
    case 'systemctl':
      return true;
    case 'git':
      return gitConfigIsMachineWide(args);
    default:
      return packageConfigWrites(program, parseArgs(args, packageSpec(program)));
  }
}

/** `git push --mirror`, abbreviations included: it replaces every ref of the remote, which no sentence about one branch covers. */
export function pushesMirror(argv: readonly string[]): boolean {
  const [first, ...args] = argv;
  if (first === undefined || stopProgramName(first) !== 'git') return false;
  const { verb, rest } = gitCommand(args);
  return verb === 'push' && hasLong(parseArgs(rest, GIT_PUSH_SPEC).flags, '--mirror');
}

function layerStops(command: readonly string[], facts: StopFacts): ReadonlySet<CommandStop> {
  const [first, ...args] = command;
  const found = new Set<CommandStop>();
  if (first === undefined) return found;
  const program = stopProgramName(first);
  if (privilegeRow(program, args, facts)) found.add('privilege');
  if (remoteRow(program, args)) found.add('remote');
  if (outsideRow(program, args, facts)) found.add('outside');
  if (discardRow(program, args)) found.add('discard');
  return found;
}

/**
 * The facts a layer is read against: a wrapper that moves to another directory (`env -C DIR cmd`, `pnpm -C DIR exec cmd`, `uv run
 * --directory DIR cmd`) runs its command there, so the operands of the command resolve against it. A move out of the project is an `outside`
 * stop in itself.
 */
function layerFacts(
  layer: Layer,
  facts: StopFacts,
): { readonly facts: StopFacts; readonly literalCwd: string; readonly moved: boolean } {
  let cwd = facts.cwd === '' ? facts.workRoot : facts.cwd;
  let literalCwd = cwd;
  let moved = false;
  for (const value of layer.chdirs) {
    if (outsideProject(value, { ...facts, cwd }, false)) moved = true;
    cwd = resolve(cwd, value);
    literalCwd = isAbsolute(value) ? value : `${literalCwd}${sep}${value}`;
  }
  return { facts: layer.chdirs.length === 0 ? facts : { ...facts, cwd }, literalCwd, moved };
}

/** One command a line runs, with the facts it is read against and the hard stops it names (a directory move out of the project counts as `outside`). */
export interface StopLayer {
  readonly argv: readonly string[];
  readonly facts: StopFacts;
  /** The route from the prepared cwd, retaining parent components after links. */
  readonly literalCwd: string;
  readonly stops: ReadonlySet<CommandStop>;
  /** A wrapper moved this command to another directory (`env -C DIR cmd`), so its operands resolve against it. */
  readonly moved: boolean;
}

/**
 * Every command a line runs, wrappers read through, with the stops each names. `truncated` is set when the line has more commands than are read:
 * what was not read cannot be vouched for, so it counts as an `outside` stop at the least.
 */
export function readStopLayers(
  argv: readonly string[],
  facts: StopFacts,
): { readonly layers: readonly StopLayer[]; readonly truncated: boolean } {
  const { layers, truncated } = readCommands(argv);
  return {
    truncated,
    layers: layers.map((layer) => {
      const read = layerFacts(layer, facts);
      const stops = new Set(layerStops(layer.argv, read.facts));
      if (read.moved) stops.add('outside');
      return { ...read, argv: layer.argv, stops };
    }),
  };
}

/**
 * The hard stop of a command line, or `undefined`: the strongest stop of any command in it, wrappers included. Pure and total. A line
 * with more commands than are read ({@link MAX_COMMANDS}) is an `outside` stop at the least: what was not read cannot be vouched for.
 */
export function commandStop(argv: readonly string[], facts: StopFacts): CommandStop | undefined {
  const { layers, truncated } = readStopLayers(argv, facts);
  const found = new Set<CommandStop>(truncated ? ['outside'] : []);
  for (const layer of layers) for (const stop of layer.stops) found.add(stop);
  return STOP_ORDER.find((stop) => found.has(stop));
}

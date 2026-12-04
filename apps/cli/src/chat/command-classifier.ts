import type { CommandClass } from '@relavium/shared';

import { codeCarrier, commandFamily, namesProtectedPath, programName } from './command-facts.js';
import { commandStop, type CommandStop } from './command-stops.js';

export const DEFAULT_VERIFY_SCRIPTS = [
  'test',
  'lint',
  'typecheck',
  'type-check',
  'check',
  'build',
] as const;

export type { CommandClass };
type C3Reason = 'privilege' | 'network' | 'destructive' | 'install' | 'carrier';

export type { CommandStop };

/** What the hard stops measure "outside the project" against: host facts, never the model's or the repository's words. */
export interface CommandProject {
  /** The work root, absolute: where a command with no pinned directory runs, and the project's first root. */
  readonly workRoot: string;
  /** Every authorised root of the chat (the work root is one of them): the project the stops measure "outside" against. */
  readonly authorisedRoots: readonly string[];
  /** The host's real system temporary directory, when it has one: it counts as inside the project, except itself. */
  readonly tempDir: string | undefined;
  /** The other spelling of it (the lexical one next to the real one), when there is one. */
  readonly tempAliases?: readonly string[];
  /** `false` when `/tmp` must not count as a temporary directory because the person's home lives under it; absent: it counts (POSIX). */
  readonly slashTmp?: boolean;
}

export interface CommandClassifyContext extends CommandProject {
  /** The pinned working directory of the command; `''` when none is pinned (the stops then read the work root). */
  readonly cwd: string;
  readonly executableTrusted: boolean;
  readonly operands: 'admitted' | 'unknown' | 'protected';
  readonly verifyScripts: readonly string[];
  /** Set only by Auto on a verified managed macOS route. */
  readonly managedNodeTestMajor?: '22' | '24';
}

/** What a command is, and the hard stop it names, if any ([the hard stops](../../../../docs/reference/cli/command-permissions.md#the-hard-stops)). */
export type CommandClassification = {
  readonly protectedPath: boolean;
  /** The strongest hard stop of the command line (wrappers read through), computed for every class and before any grant. */
  readonly stop?: CommandStop;
} & (
  | { readonly class: 'F' }
  | { readonly class: 'C1'; readonly kind: 'verify' }
  | { readonly class: 'C2' }
  | { readonly class: 'C3'; readonly c3Reason: C3Reason }
);

const MAX_ARGS = 16;
const MAX_ARG_LENGTH = 240;
const MAX_OPERANDS = 8;
const BARE_PROGRAM = /^[A-Za-z0-9._+-]{1,64}$/u;
const PATH_OPERAND = /^[A-Za-z0-9_./-]+$/u;
// Used to reject control characters in command arguments.
// eslint-disable-next-line no-control-regex
const HAS_CONTROL = /[\x00-\x1f\x7f-\x9f]/u;

const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const MAKE_TARGETS: ReadonlySet<string> = new Set(['test', 'check', 'lint', 'build']);
const CARGO_VERIFY_VERBS: ReadonlySet<string> = new Set(['test', 'check', 'clippy', 'build']);
const CARGO_VERIFY_FLAGS: ReadonlySet<string> = new Set([
  '--workspace',
  '--all-targets',
  '--release',
  '--locked',
]);
const JEST_VERIFY_FLAGS: ReadonlySet<string> = new Set(['--runInBand', '--silent']);
const PYTEST_VERIFY_FLAGS: ReadonlySet<string> = new Set(['-q', '-x', '-v']);
const NO_FLAGS: ReadonlySet<string> = new Set();
const NODE_IN_PROCESS_TEST_FLAGS = {
  '22': '--experimental-test-isolation=none',
  '24': '--test-isolation=none',
} as const;

export function inProcessNodeTestCommand(major: '22' | '24'): string {
  return `node --test ${NODE_IN_PROCESS_TEST_FLAGS[major]}`;
}

/** An explicit Node test mode that runs all of the requested tests in the same process. */
export function inProcessNodeTestMajor(args: readonly string[]): '22' | '24' | undefined {
  if (args[0] !== '--test' || args[1] === undefined || !operandsAndFlags(args.slice(2), NO_FLAGS))
    return undefined;
  if (args[1] === NODE_IN_PROCESS_TEST_FLAGS['22']) return '22';
  if (args[1] === NODE_IN_PROCESS_TEST_FLAGS['24']) return '24';
  return undefined;
}
const PRIVILEGE: ReadonlySet<string> = new Set([
  'sudo',
  'doas',
  'su',
  'pkexec',
  'runas',
  'chown',
  'chgrp',
  'setcap',
  'chmod',
  'chattr',
  'setfacl',
  'icacls',
  'reg',
  'schtasks',
]);
const NETWORK: ReadonlySet<string> = new Set([
  'curl',
  'wget',
  'nc',
  'ncat',
  'netcat',
  'ssh',
  'scp',
  'sftp',
  'rsync',
  'ftp',
  'telnet',
  'docker',
  'podman',
  'kubectl',
  'terraform',
  'aws',
  'gcloud',
  'az',
]);
const GIT_NETWORK: ReadonlySet<string> = new Set([
  'clone',
  'fetch',
  'pull',
  'push',
  'remote',
  'submodule',
]);
const DESTRUCTIVE: ReadonlySet<string> = new Set([
  'rm',
  'dd',
  'shred',
  'truncate',
  'kill',
  'pkill',
  'killall',
  'taskkill',
  'robocopy',
]);
const GIT_DESTRUCTIVE: ReadonlySet<string> = new Set([
  'reset',
  'clean',
  'checkout',
  'restore',
  'rebase',
  'gc',
]);
const INSTALL_PROGRAMS: ReadonlySet<string> = new Set([
  'npx',
  'bunx',
  'pnpx',
  'uvx',
  'brew',
  'apt',
  'apt-get',
  'dnf',
  'yum',
  'pacman',
  'apk',
  'winget',
  'choco',
  'scoop',
  'corepack',
]);
const JS_INSTALL: ReadonlySet<string> = new Set([
  'install',
  'i',
  'in',
  'add',
  'ci',
  'update',
  'upgrade',
  'remove',
  'uninstall',
  'link',
  'dlx',
  'exec',
]);
const PYTHON_MANAGERS: ReadonlySet<string> = new Set(['pip', 'pipx', 'uv', 'poetry']);
const PYTHON_INSTALL: ReadonlySet<string> = new Set([
  'install',
  'uninstall',
  'add',
  'remove',
  'sync',
]);
const OTHER_INSTALL: ReadonlySet<string> = new Set(['cargo', 'go', 'gem', 'bundle']);
const LINKED_TOOLS: ReadonlySet<string> = new Set(['open', 'xdg-open', 'certutil']);
const PYTHON: ReadonlySet<string> = new Set(['python', 'pypy', 'py']);

function validOperand(path: string): boolean {
  return (
    PATH_OPERAND.test(path) &&
    !path.startsWith('-') &&
    !path.startsWith('/') &&
    !path.split('/').includes('..')
  );
}

function operandsAndFlags(args: readonly string[], flags: ReadonlySet<string>): boolean {
  let operands = 0;
  for (const arg of args) {
    if (flags.has(arg)) continue;
    if (!validOperand(arg) || ++operands > MAX_OPERANDS) return false;
  }
  return true;
}

function fileOperation(program: string, tail: readonly string[]): boolean {
  let paths: readonly string[];
  switch (program) {
    case 'mkdir':
      paths = tail[0] === '-p' ? tail.slice(1) : tail;
      break;
    case 'mv':
      paths = tail[0] === '-n' ? tail.slice(1) : tail;
      if (paths.length !== 2) return false;
      break;
    case 'rm':
    case 'rmdir':
      paths = tail;
      break;
    default:
      return false;
  }
  return (
    paths.length > 0 &&
    paths.length <= MAX_OPERANDS &&
    paths.every(
      (path) => validOperand(path) && path.split('/').some((part) => part !== '' && part !== '.'),
    )
  );
}

function hasAny(args: readonly string[], values: ReadonlySet<string>): boolean {
  return args.some((arg) => values.has(arg));
}

function longOption(args: readonly string[], option: string): boolean {
  return args.some((arg) => arg === option || arg.startsWith(option + '='));
}

function pairedVerb(args: readonly string[], verb: string, next: string): boolean {
  return args.some((arg, index) => arg === verb && args[index + 1] === next);
}

function goOperand(arg: string): string | undefined {
  if (arg === './...') return '.';
  if (!arg.startsWith('./') || arg.length <= 2 || !validOperand(arg)) return undefined;
  const base = arg.endsWith('/...') ? arg.slice(0, -4) : arg;
  return base.includes('...') ? undefined : base;
}

function classThree(program: string, tail: readonly string[]): C3Reason | undefined {
  const name = programName(program).replace(/\.(?:cmd|bat)$/u, '');
  const family = commandFamily(name);
  const git = name === 'git';
  if (PRIVILEGE.has(name)) return 'privilege';
  if (
    NETWORK.has(name) ||
    (git && hasAny(tail, GIT_NETWORK)) ||
    ((PACKAGE_MANAGERS.has(name) || name === 'cargo') && tail.includes('publish')) ||
    (name === 'gem' && tail.includes('push')) ||
    (name === 'twine' && tail.includes('upload'))
  )
    return 'network';
  if (
    DESTRUCTIVE.has(name) ||
    name.startsWith('mkfs') ||
    (name === 'find' && tail.includes('-delete')) ||
    (git &&
      (hasAny(tail, GIT_DESTRUCTIVE) ||
        (tail.includes('branch') && tail.includes('-D')) ||
        pairedVerb(tail, 'stash', 'drop')))
  )
    return 'destructive';
  if (
    INSTALL_PROGRAMS.has(name) ||
    (PACKAGE_MANAGERS.has(name) && hasAny(tail, JS_INSTALL)) ||
    (name === 'pnpm' && tail.includes('fetch')) ||
    (PYTHON_MANAGERS.has(family) && hasAny(tail, PYTHON_INSTALL)) ||
    (OTHER_INSTALL.has(name) && tail.includes('install'))
  )
    return 'install';
  if (
    LINKED_TOOLS.has(name) ||
    codeCarrier([name, ...tail]) !== undefined ||
    (PYTHON.has(family) && tail.some((arg) => arg.startsWith('-m'))) ||
    (git &&
      (tail[0]?.startsWith('-') === true ||
        tail.includes('config') ||
        pairedVerb(tail, 'bisect', 'run') ||
        tail.includes('filter-branch') ||
        (tail.includes('difftool') && longOption(tail, '--extcmd')))) ||
    (name === 'rg' && longOption(tail, '--pre')) ||
    (name === 'fd' && (longOption(tail, '--exec') || tail.some((arg) => arg.startsWith('-x')))) ||
    (name === 'sort' && longOption(tail, '--compress-program')) ||
    (name === 'tar' && longOption(tail, '--to-command'))
  )
    return 'carrier';
  return undefined;
}

function verifyCommand(
  program: string,
  tail: readonly string[],
  scripts: readonly string[],
  managedNodeTestMajor: CommandClassifyContext['managedNodeTestMajor'],
): boolean {
  if (PACKAGE_MANAGERS.has(program)) {
    const verb = tail[0];
    const script = tail[1];
    const start = verb === 'test' ? 1 : 2;
    if (verb !== 'test' && (verb !== 'run' || script === undefined || !scripts.includes(script)))
      return false;
    return operandsAndFlags(tail.slice(tail[start] === '--' ? start + 1 : start), NO_FLAGS);
  }

  switch (program) {
    case 'make':
      return tail.length === 1 && tail[0] !== undefined && MAKE_TARGETS.has(tail[0]);
    case 'vitest':
      return tail[0] === 'run' && operandsAndFlags(tail.slice(1), NO_FLAGS);
    case 'node':
      return (
        tail[0] === '--test' &&
        ((managedNodeTestMajor !== undefined &&
          inProcessNodeTestMajor(tail) === managedNodeTestMajor) ||
          operandsAndFlags(tail.slice(1), NO_FLAGS))
      );
    case 'jest':
      return operandsAndFlags(tail, JEST_VERIFY_FLAGS);
    case 'pytest':
      return operandsAndFlags(tail, PYTEST_VERIFY_FLAGS);
    case 'go':
      return (
        tail[0] === 'test' &&
        tail.length <= MAX_OPERANDS + 1 &&
        tail.slice(1).every((arg) => goOperand(arg) !== undefined)
      );
    case 'cargo':
      return (
        tail[0] !== undefined &&
        CARGO_VERIFY_VERBS.has(tail[0]) &&
        tail.slice(1).every((arg) => CARGO_VERIFY_FLAGS.has(arg))
      );
    case 'tsc':
      return (
        tail[0] === '--noEmit' &&
        (tail.length === 1 ||
          (tail.length === 3 && tail[1] === '-p' && tail[2] !== undefined && validOperand(tail[2])))
      );
    case 'ruff':
      return tail[0] === 'check' && operandsAndFlags(tail.slice(1), NO_FLAGS);
    case 'prettier':
      return tail[0] === '--check' && operandsAndFlags(tail.slice(1), NO_FLAGS);
    case 'eslint':
    case 'mypy':
      return operandsAndFlags(tail, NO_FLAGS);
    default:
      return false;
  }
}

/** Literal operands the host checks before admitting a verification or file operation shape. */
export function commandOperands(argv: readonly string[]): readonly string[] {
  const [program, ...tail] = argv;
  if (program === undefined || argv.length > MAX_ARGS) return [];
  let input: readonly string[];
  if (PACKAGE_MANAGERS.has(program) && (tail[0] === 'test' || tail[0] === 'run')) {
    input = tail.slice(tail[0] === 'test' ? 1 : 2);
  } else {
    switch (program) {
      case 'make':
      case 'cargo':
        return [];
      case 'vitest':
      case 'ruff':
      case 'prettier':
        input = tail.slice(1);
        break;
      case 'node':
        input =
          tail[0] === '--test'
            ? tail.slice(inProcessNodeTestMajor(tail) === undefined ? 1 : 2)
            : tail;
        break;
      case 'go':
        return tail[0] !== 'test'
          ? []
          : tail
              .slice(1)
              .map(goOperand)
              .filter((path) => path !== undefined);
      default:
        input = tail;
    }
  }
  return input.filter(validOperand);
}

/** Evaluate the approval class without reading the filesystem or acquiring authority. */
export function classifyCommand(
  argv: readonly string[],
  context: CommandClassifyContext,
): CommandClassification {
  const stop = commandStop(argv, {
    cwd: context.cwd,
    workRoot: context.workRoot,
    authorisedRoots: context.authorisedRoots,
    tempDir: context.tempDir,
    ...(context.tempAliases === undefined ? {} : { tempAliases: context.tempAliases }),
    ...(context.slashTmp === undefined ? {} : { slashTmp: context.slashTmp }),
  });
  const protectedPath = context.operands === 'protected' || namesProtectedPath(argv, context.cwd);
  const named = { protectedPath, ...(stop === undefined ? {} : { stop }) };
  const [program, ...tail] = argv;
  if (program === undefined) return { class: 'C2', ...named };

  const bounded =
    argv.length <= MAX_ARGS &&
    argv.every((arg) => arg.length <= MAX_ARG_LENGTH && !HAS_CONTROL.test(arg));
  const trusted = BARE_PROGRAM.test(program) && context.executableTrusted;
  const checkedOperands = context.operands === 'admitted' && !protectedPath;
  if (bounded && trusted && checkedOperands && fileOperation(program, tail))
    return { class: 'F', ...named };

  const c3Reason = classThree(program, tail);
  if (c3Reason !== undefined) return { class: 'C3', c3Reason, ...named };

  if (
    bounded &&
    trusted &&
    checkedOperands &&
    verifyCommand(program, tail, context.verifyScripts, context.managedNodeTestMajor)
  )
    return { class: 'C1', kind: 'verify', ...named };

  return { class: 'C2', ...named };
}

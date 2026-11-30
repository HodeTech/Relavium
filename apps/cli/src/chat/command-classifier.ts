import type { CommandClass } from '@relavium/shared';

import { codeCarrier, namesProtectedPath, programName } from './command-facts.js';

export const DEFAULT_VERIFY_SCRIPTS = [
  'test',
  'lint',
  'typecheck',
  'type-check',
  'check',
  'build',
] as const;

export type { CommandClass };
export type C3Reason = 'privilege' | 'network' | 'destructive' | 'install' | 'carrier';

export interface CommandFacts {
  readonly runsProjectCode: boolean;
  readonly writesWorkspace: boolean;
  readonly writesGit: boolean;
  readonly script?: string;
}

export interface CommandClassifyContext {
  readonly cwd: string;
  readonly executableTrusted: boolean;
  readonly operands: 'admitted' | 'unknown' | 'protected';
  readonly verifyScripts: readonly string[];
}

export type CommandClassification = { readonly protectedPath: boolean } & (
  | { readonly class: 'F' }
  | { readonly class: 'C1'; readonly kind: 'verify' }
  | { readonly class: 'C2'; readonly facts: CommandFacts }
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
const LS_READ_FLAGS: ReadonlySet<string> = new Set(['-a', '-l', '-la', '-al', '--all']);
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
const INTERPRETERS: ReadonlySet<string> = new Set([
  ...PYTHON,
  'node',
  'nodejs',
  'deno',
  'ruby',
  'perl',
  'php',
  'lua',
  'rscript',
]);
const BUILD_TOOLS: ReadonlySet<string> = new Set([
  'make',
  'gmake',
  'rake',
  'just',
  'task',
  'gradle',
  'mvn',
  'ant',
  'bazel',
  'ninja',
]);
const PYTHON_SCRIPT_FLAGS: ReadonlySet<string> = new Set([
  '-B',
  '-E',
  '-I',
  '-O',
  '-OO',
  '-s',
  '-S',
  '-u',
]);
const NODE_SCRIPT_FLAGS: ReadonlySet<string> = new Set(['--no-warnings', '--trace-warnings']);
const RUBY_PERL_SCRIPT_FLAGS: ReadonlySet<string> = new Set(['-w']);
const DEFAULT_FACTS = Object.freeze({
  runsProjectCode: true,
  writesWorkspace: true,
  writesGit: true,
});
const READ_FACTS = Object.freeze({
  runsProjectCode: false,
  writesWorkspace: false,
  writesGit: false,
});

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

function familyName(name: string): string {
  return name.replace(/[0-9]+(?:\.[0-9]+)*$/u, '');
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

function hasAttachedInlineCode(args: readonly string[]): boolean {
  for (const arg of args) {
    if (arg === '--' || !arg.startsWith('-')) return false;
    if (/^-[ceEpr]./u.test(arg)) return true;
  }
  return false;
}

function classThree(program: string, tail: readonly string[]): C3Reason | undefined {
  const name = programName(program).replace(/\.(?:cmd|bat)$/u, '');
  const family = familyName(name);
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
        pairedVerb(tail, 'branch', '-D') ||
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
    (INTERPRETERS.has(family) && hasAttachedInlineCode(tail)) ||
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
    case 'jest':
      return operandsAndFlags(tail, JEST_VERIFY_FLAGS);
    case 'pytest':
      return operandsAndFlags(tail, PYTEST_VERIFY_FLAGS);
    case 'go':
      return (
        tail[0] === 'test' &&
        tail.length <= MAX_OPERANDS + 1 &&
        tail.slice(1).every((arg) => arg.startsWith('./') && arg.length > 2 && validOperand(arg))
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

function scriptOperand(args: readonly string[], flags: ReadonlySet<string>): string | undefined {
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === undefined) return undefined;
    if (flags.has(argument)) continue;
    if (argument === '--') return args[index + 1];
    return argument.startsWith('-') ? undefined : argument;
  }
  return undefined;
}

function scriptFact(program: string, tail: readonly string[]): string | undefined {
  const family = familyName(program);
  let candidate: string | undefined;
  if (PACKAGE_MANAGERS.has(program) && tail[0] === 'run') {
    candidate = tail[1];
  } else if (BUILD_TOOLS.has(program)) {
    candidate = scriptOperand(tail, NO_FLAGS);
  } else if (INTERPRETERS.has(family)) {
    const flags = PYTHON.has(family)
      ? PYTHON_SCRIPT_FLAGS
      : family === 'node' || family === 'nodejs'
        ? NODE_SCRIPT_FLAGS
        : family === 'perl' || family === 'ruby'
          ? RUBY_PERL_SCRIPT_FLAGS
          : NO_FLAGS;
    candidate = scriptOperand(tail, flags)?.split(/[\\/]/u).at(-1);
  }
  return candidate !== undefined && BARE_PROGRAM.test(candidate) ? candidate : undefined;
}

function unknownFacts(program: string, tail: readonly string[], trusted: boolean): CommandFacts {
  if (trusted && program === 'ls' && operandsAndFlags(tail, LS_READ_FLAGS)) return READ_FACTS;
  if (trusted && program === 'git') {
    const [verb, ...rest] = tail;
    if (verb === 'log' && rest.length === 1 && rest[0] === '--oneline') return READ_FACTS;
    if ((verb === 'tag' || verb === 'branch') && operandsAndFlags(rest, NO_FLAGS))
      return { ...READ_FACTS, writesGit: true };
    if (verb === 'add' || verb === 'commit')
      return { runsProjectCode: true, writesWorkspace: false, writesGit: true };
  }
  const script = scriptFact(program, tail);
  return script === undefined ? DEFAULT_FACTS : { ...DEFAULT_FACTS, script };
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
      case 'go':
        return tail[0] !== 'test'
          ? []
          : tail
              .slice(1)
              .filter(validOperand)
              .map((path) => (path.endsWith('/...') ? path.slice(0, -4) : path));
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
  const [program, ...tail] = argv;
  const protectedPath = context.operands === 'protected' || namesProtectedPath(argv, context.cwd);
  if (program === undefined) return { class: 'C2', facts: DEFAULT_FACTS, protectedPath };

  const bounded =
    argv.length <= MAX_ARGS &&
    argv.every((arg) => arg.length <= MAX_ARG_LENGTH && !HAS_CONTROL.test(arg));
  const trusted = BARE_PROGRAM.test(program) && context.executableTrusted;
  const checkedOperands = context.operands === 'admitted' && !protectedPath;
  if (bounded && trusted && checkedOperands && fileOperation(program, tail))
    return { class: 'F', protectedPath };

  const c3Reason = classThree(program, tail);
  if (c3Reason !== undefined) return { class: 'C3', c3Reason, protectedPath };

  if (
    bounded &&
    trusted &&
    checkedOperands &&
    verifyCommand(program, tail, context.verifyScripts)
  )
    return { class: 'C1', kind: 'verify', protectedPath };

  return {
    class: 'C2',
    protectedPath,
    facts: bounded ? unknownFacts(program, tail, trusted) : DEFAULT_FACTS,
  };
}

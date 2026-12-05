/**
 * The one word a command's transcript row may show beside its program (ADR-0174 §1, MVP-5 unit 9 plan 2.2, OD-U9-40): `git commit (3 arguments)`
 * reads differently from `git branch (3 arguments)`, where `git (3 arguments)` reads the same for both. The row stays free of argument text because
 * an argument may hold a credential and the row stays in the transcript; so the word is NEVER the model's: it is an entry of the closed tables
 * below, shown only when the argv's first argument IS that entry, on a program named bare (a path-qualified program is not the table's program).
 * Every entry is a lowercase word (a test pins that), so an entry cannot be a path, a URL, a flag or a value.
 *
 * These are display words, not decisions: the classifier's own tables (`command-classifier.ts`, `command-stop-tables.ts`) decide what a command is.
 *
 * A data module (ADR-0145 §10): no `ink`, no `react`, no Node built-in.
 */

const VERIFY_SCRIPTS = ['test', 'lint', 'typecheck', 'type-check', 'check', 'build'] as const;
const JS_VERBS = [
  ...VERIFY_SCRIPTS,
  'run',
  'start',
  'install',
  'add',
  'ci',
  'update',
  'upgrade',
  'remove',
  'uninstall',
  'publish',
  'exec',
  'dlx',
  'init',
  'pack',
  'audit',
  'outdated',
] as const;

/** Each program with the verbs its row may show. */
export const ROW_VERBS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  git: Object.freeze([
    'status',
    'log',
    'diff',
    'show',
    'blame',
    'grep',
    'ls-files',
    'rev-parse',
    'describe',
    'add',
    'commit',
    'branch',
    'tag',
    'switch',
    'checkout',
    'merge',
    'rebase',
    'cherry-pick',
    'revert',
    'reset',
    'restore',
    'stash',
    'clean',
    'rm',
    'mv',
    'apply',
    'am',
    'bisect',
    'reflog',
    'worktree',
    'config',
    'init',
    'gc',
    'clone',
    'fetch',
    'pull',
    'push',
    'remote',
    'submodule',
  ]),
  npm: Object.freeze([...JS_VERBS]),
  pnpm: Object.freeze([...JS_VERBS]),
  yarn: Object.freeze([...JS_VERBS]),
  bun: Object.freeze([...JS_VERBS]),
  cargo: Object.freeze([
    'build',
    'check',
    'test',
    'clippy',
    'run',
    'fmt',
    'doc',
    'bench',
    'clean',
    'add',
    'update',
    'install',
    'publish',
  ]),
  make: Object.freeze(['test', 'check', 'lint', 'build', 'all', 'clean', 'install']),
  go: Object.freeze(['build', 'test', 'run', 'vet', 'fmt', 'mod', 'get', 'install', 'generate']),
});

/**
 * The verb of the row for `program` and its first argument, when both are in {@link ROW_VERBS}; `undefined` otherwise (the row then shows the
 * program and its argument count alone).
 */
export function rowVerb(program: string, firstArgument: string | undefined): string | undefined {
  if (firstArgument === undefined || !Object.hasOwn(ROW_VERBS, program)) return undefined;
  return ROW_VERBS[program]?.includes(firstArgument) === true ? firstArgument : undefined;
}

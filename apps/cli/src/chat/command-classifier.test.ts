import { describe, expect, it } from 'vitest';

import {
  classifyCommand,
  commandOperands,
  DEFAULT_VERIFY_SCRIPTS,
  type CommandClassifyContext,
} from './command-classifier.js';

const context: CommandClassifyContext = {
  cwd: '/work',
  executableTrusted: true,
  operands: 'admitted',
  verifyScripts: DEFAULT_VERIFY_SCRIPTS,
  workRoot: '/work',
  authorisedRoots: ['/work'],
  tempDir: undefined,
};

describe('command classification before permission lookup', () => {
  it.each([
    ['pnpm', 'test'],
    ['pnpm', 'run', 'lint', '--', 'src/a.ts'],
    ['tsc', '--noEmit', '-p', 'tsconfig.json'],
    ['go', 'test', './...'],
    ['vitest', 'run'],
    ['node', '--test', 'check.test.mjs'],
  ])('recognizes only explicit verification argv %j', (...argv) => {
    expect(classifyCommand(argv, context)).toEqual({
      class: 'C1',
      kind: 'verify',
      protectedPath: false,
    });
  });

  it.each([
    ['pnpm', 'test', '--watch'],
    ['pnpm', 'run', 'deploy'],
    ['pnpm', 'test', '../outside.ts'],
    ['vitest', 'watch'],
    ['node', '--test', '--watch'],
    ['node', '--test', '--test-isolation=process'],
    ['node', '--test', '--test-isolation=none', '--watch'],
    ['vitest', 'dev'],
    ['mv', 'a', 'b', 'c'],
  ])('uses C2 for an unadmitted shape %j', (...argv) => {
    expect(classifyCommand(argv, context)).toMatchObject({ class: 'C2' });
  });

  it('checks only literal paths after the exact in-process Node switch', () => {
    expect(commandOperands(['node', '--test', '--test-isolation=none', 'check.test.mjs'])).toEqual([
      'check.test.mjs',
    ]);
  });

  it.each([
    ['22', '--experimental-test-isolation=none'],
    ['24', '--test-isolation=none'],
  ] as const)(
    'classifies explicit in-process tests only with the managed Node %s profile',
    (major, flag) => {
      const argv = ['node', '--test', flag, 'check.test.mjs'];
      expect(classifyCommand(argv, context).class).toBe('C2');
      expect(classifyCommand(argv, { ...context, managedNodeTestMajor: major }).class).toBe('C1');
      expect(
        classifyCommand(argv, { ...context, managedNodeTestMajor: major === '22' ? '24' : '22' })
          .class,
      ).toBe('C2');
      expect(
        classifyCommand(argv, { ...context, managedNodeTestMajor: major, operands: 'unknown' })
          .class,
      ).toBe('C2');
    },
  );

  it('uses the same conservative class for unknown executable identity and carries physical refusals', () => {
    const argv = ['pnpm', 'test', 'src/a.ts'];
    expect(classifyCommand(argv, { ...context, executableTrusted: false })).toMatchObject({
      class: 'C2',
    });
    expect(classifyCommand(argv, { ...context, operands: 'protected' })).toMatchObject({
      class: 'C2',
      protectedPath: true,
    });
    expect(classifyCommand(['pnpm', 'test', '.env'], context)).toMatchObject({
      class: 'C2',
      protectedPath: true,
    });
  });

  it('uses the operator script list exactly and keeps the explicit test verb independent', () => {
    const custom = { ...context, verifyScripts: ['check:types'] };
    expect(classifyCommand(['pnpm', 'run', 'check:types'], custom).class).toBe('C1');
    expect(classifyCommand(['pnpm', 'run', 'lint'], custom).class).toBe('C2');
    const empty = { ...context, verifyScripts: [] };
    expect(classifyCommand(['npm', 'run', 'test'], empty).class).toBe('C2');
    expect(classifyCommand(['npm', 'test'], empty).class).toBe('C1');
  });

  it('admits only bounded non-root file operations into the Once-only class', () => {
    expect(classifyCommand(['mv', '-n', 'src/a', 'src/b'], context)).toEqual({
      class: 'F',
      protectedPath: false,
    });
    expect(classifyCommand(['rm', '.'], context)).toMatchObject({
      class: 'C3',
      c3Reason: 'destructive',
    });
    expect(classifyCommand(['mkdir', '-p', './.'], context)).toMatchObject({ class: 'C2' });
  });

  it('evaluates known risks before the ordinary C1 size gate', () => {
    const padding = Array.from({ length: 20 }, () => 'fixture');
    expect(classifyCommand(['curl', ...padding], context)).toMatchObject({
      class: 'C3',
      c3Reason: 'network',
    });
    expect(classifyCommand(['pnpm', 'test', ...padding], context)).toMatchObject({ class: 'C2' });
  });

  it.each([
    [['npm.cmd', 'install'], 'install'],
    [['bun', 'publish'], 'network'],
    [['git', '-Cproject', 'status'], 'carrier'],
    [['git', '-C', 'project', 'fetch'], 'network'],
    [['python3.12', '-u', '-mfixture'], 'carrier'],
    [['python3.12', '-u', '-cfixture'], 'carrier'],
    [['taskkill.exe'], 'destructive'],
  ] as const)('recognizes closed C3 forms %j as %s', (argv, c3Reason) => {
    expect(classifyCommand(argv, context)).toMatchObject({ class: 'C3', c3Reason });
  });

  it('names the hard stop of a command beside its class, whatever the class', () => {
    expect(classifyCommand(['git', 'push', '--force'], context)).toMatchObject({
      class: 'C3',
      stop: 'remote',
    });
    expect(classifyCommand(['pnpm', 'test'], context)).not.toHaveProperty('stop');
    expect(classifyCommand(['git', 'reset', '--hard'], context)).toMatchObject({
      class: 'C3',
      stop: 'discard',
    });
    expect(classifyCommand(['rm', '-rf', '/etc/x'], context)).toMatchObject({ stop: 'outside' });
    // A command with no program is C2 and has no stop; a protected path and a stop are two facts of one command.
    expect(classifyCommand([], context)).toEqual({ class: 'C2', protectedPath: false });
    expect(classifyCommand(['sudo', 'cat', '.env'], context)).toMatchObject({
      protectedPath: true,
      stop: 'privilege',
    });
  });

  it('measures the stops against the context: its roots, its temporary directory and its working directory', () => {
    const rm = ['rm', '-rf', '/data/extra/old'];
    expect(classifyCommand(rm, context)).toMatchObject({ stop: 'outside' });
    expect(
      classifyCommand(rm, { ...context, authorisedRoots: ['/work', '/data/extra'] }),
    ).not.toHaveProperty('stop');
    const tmp = ['rm', '/var/tmp/relavium-x/f'];
    expect(classifyCommand(tmp, context)).toMatchObject({ stop: 'outside' });
    expect(classifyCommand(tmp, { ...context, tempDir: '/var/tmp/relavium-x' })).not.toHaveProperty(
      'stop',
    );
    // With no pinned directory the command runs in the work root, so `..` leaves the project; from a subdirectory it does not.
    expect(classifyCommand(['rm', '../x'], { ...context, cwd: '' })).toMatchObject({
      stop: 'outside',
    });
    expect(classifyCommand(['rm', '../x'], { ...context, cwd: '/work/sub' })).not.toHaveProperty(
      'stop',
    );
  });
});

/** The design's argv cases are inert data. No command in this corpus is dispatched. */
const corpus = [
  ['C1', ['pnpm', 'test']],
  ['C1', ['pnpm', 'run', 'lint']],
  ['C1', ['pnpm', 'test', '--', 'src/a.test.ts']],
  ['C1', ['pnpm', 'test', 'src/a.test.ts']],
  ['C2', ['pnpm', 'test', '--', '--config=fixture.js']],
  ['C2', ['pnpm', 'test', '--config', 'fixture.js']],
  ['C2', ['pnpm', 'test', '--watch']],
  ['C2', ['pnpm', 'test', '--', '../x.test.ts']],
  ['C2', ['pnpm', 'test', '/outside/fixture']],
  ['C2', ['pnpm', 'test', '~/fixture']],
  ['C2', ['pnpm', 'test', '.env']],
  ['C2', ['npm', 'run', 'test;', 'curl', 'x']],
  ['C2', ['npm run test; curl x']],
  ['C3', ['sh', 'fixture.sh']],
  ['C2', ['FOO=1', 'pnpm', 'test']],
  ['C3', ['env', 'FOO=1', 'pnpm', 'test']],
  ['C2', ['./node_modules/.bin/vitest', 'run']],
  ['C2', ['vitest', 'run'], { executableTrusted: false }],
  ['C1', ['vitest', 'run']],
  ['C2', ['vitest', 'run', '--reporter=./fixture.js']],
  ['C2', ['pnpm', '--filter', 'web', 'test']],
  ['C2', ['pnpm', '--dir', '/outside', 'run', 'test']],
  ['C2', ['pnpm', '-C', '../fixture', 'test']],
  ['C3', ['pnpm', 'exec', 'vitest', 'run']],
  ['C3', ['npm', 'ci']],
  ['C2', ['pnpm', 'run', 'test:unit']],
  ['C2', ['pnpm', 'run', 'TEST']],
  ['C2', ['pnpm', 'test', '$literal']],
  ['C2', ['pnpm', 'test', '>', 'output']],
  ['C2', ['pnpm', 'test', 'a\nb']],
  ['C2', ['git', 'status']],
  ['C3', ['git', '-c', 'color.ui=false', 'fetch']],
  ['C3', ['git', '-c', 'color.ui=false', 'log']],
  ['C3', ['git', 'push']],
  ['C3', ['git', 'reset', '--hard', 'HEAD~1']],
  ['C3', ['curl', '-s', 'https://example.invalid/health']],
  ['C3', ['/usr/bin/curl', 'x']],
  ['C3', ['./curl', 'x']],
  ['C3', ['curl', ...Array.from({ length: 20 }, () => 'pad')]],
  ['C3', ['sudo', 'pnpm', 'test']],
  ['C3', ['chown', 'fixture', '.']],
  ['F', ['rm', 'src/old.ts']],
  ['C3', ['rm', '-r', 'src']],
  ['C3', ['rm', '.']],
  ['C3', ['rm', '../fixture']],
  ['F', ['mkdir', '-p', 'src/new']],
  ['C2', ['mv', 'a', 'b', 'c']],
  ['C1', ['make', 'test']],
  ['C2', ['make', 'test', 'CC=fixture']],
  ['C1', ['go', 'test', './...']],
  ['C2', ['go', 'run', 'main.go']],
  ['C2', ['go', 'generate', './...']],
  ['C1', ['cargo', 'test', '--workspace']],
  ['C3', ['cargo', 'install', 'fixture']],
  ['C2', ['cargo', 'build', '--manifest-path', 'fixture.toml']],
  ['C1', ['pytest', '-q', 'tests/']],
  ['C2', ['pytest', '-p', 'fixture']],
  ['C1', ['eslint', '.']],
  ['C1', ['prettier', '--check', '.']],
  ['C1', ['tsc', '--noEmit']],
  ['C1', ['ruff', 'check', '.']],
  ['C1', ['mypy', 'src']],
  ['C2', ['eslint', '--fix', '.']],
  ['C2', ['prettier', '--write', '.']],
  ['C2', ['tsc']],
  ['C2', ['ll'], { executableTrusted: false }],
  ['C2', ['pnpm.cmd', 'test']],
  ['C2', ['pnpm', 'test', 'x'.repeat(241)]],
  ['C3', ['find', '.', '-delete']],
  ['C3', ['docker', 'run', 'fixture']],
  ['C3', ['dd', 'if=fixture', 'of=copy']],
  ['C2', ['cat', '.env']],
  ['C3', ['chmod', '+x', 'tools/fixture.sh']],
  ['C3', ['chattr', '+i', 'build/x']],
  ['C3', ['setfacl', '-m', 'u:fixture:rwx', 'build']],
  ['C3', ['kill', '1234']],
  ['C3', ['pkill', 'node']],
  ['C3', ['killall', 'node']],
  ['C3', ['open', 'build/index.html']],
  ['C3', ['xdg-open', 'build/index.html']],
  ['C3', ['python3', '-m', 'pytest']],
  ['C3', ['python3', '-m', 'pip', 'install', 'fixture']],
  ['C3', ['pip3', 'uninstall', 'fixture']],
  ['C3', ['node', '-e', '1']],
  ['C3', ['bun', 'publish']],
  ['C3', ['cargo', 'publish']],
  ['C3', ['gem', 'push']],
  ['C3', ['twine', 'upload']],
  ['C3', ['git', '-Cproject', 'status']],
  ['C3', ['python3.12', '-c1']],
  ['C3', ['npm.cmd', 'install']],
  ['C3', ['taskkill.exe']],
  ['C3', ['icacls.exe']],
  ['C3', ['reg.exe']],
  ['C3', ['schtasks.exe']],
  ['C3', ['robocopy.exe']],
  ['C2', ['vitest', 'watch']],
  ['C2', ['vitest', 'dev']],
  ['C2', ['pnpm', 'test', 'src/test.ts'], { operands: 'protected' }],
] as const;

it.each(corpus.map(([expected, argv, overrides]) => ({ expected, argv, overrides })))(
  'pins the documented class $expected for $argv',
  ({ expected, argv, overrides }) => {
    expect(classifyCommand(argv, { ...context, ...overrides }).class).toBe(expected);
  },
);

// Independent positive grammar for G-1 through G-8. It shares only the public input/output contract.
const oracleRules: readonly {
  programs: string[];
  prefix: string[];
  limit: number;
  minimum?: number;
  separator?: boolean;
  flags?: string[];
  go?: boolean;
}[] = [
  { programs: ['npm', 'pnpm', 'yarn', 'bun'], prefix: ['test'], limit: 8, separator: true },
  ...['test', 'lint', 'typecheck', 'type-check', 'check', 'build'].map((script) => ({
    programs: ['npm', 'pnpm', 'yarn', 'bun'],
    prefix: ['run', script],
    limit: 8,
    separator: true,
  })),
  { programs: ['vitest'], prefix: ['run'], limit: 8 },
  { programs: ['node'], prefix: ['--test'], limit: 8 },
  { programs: ['jest'], prefix: [], limit: 8, flags: ['--runInBand', '--silent'] },
  { programs: ['pytest'], prefix: [], limit: 8, flags: ['-q', '-x', '-v'] },
  { programs: ['go'], prefix: ['test'], limit: 8, go: true },
  ...['test', 'check', 'clippy', 'build'].map((verb) => ({
    programs: ['cargo'],
    prefix: [verb],
    limit: 0,
    flags: ['--workspace', '--all-targets', '--release', '--locked'],
  })),
  { programs: ['tsc'], prefix: ['--noEmit'], limit: 0 },
  { programs: ['tsc'], prefix: ['--noEmit', '-p'], minimum: 1, limit: 1 },
  { programs: ['eslint', 'mypy'], prefix: [], limit: 8 },
  { programs: ['ruff'], prefix: ['check'], limit: 8 },
  { programs: ['prettier'], prefix: ['--check'], limit: 8 },
  ...['test', 'check', 'lint', 'build'].map((target) => ({
    programs: ['make'],
    prefix: [target],
    limit: 0,
  })),
];

function oracleOperand(value: string, go: boolean): boolean {
  if (go) {
    if (value === './...') return true;
    if (!value.startsWith('./')) return false;
    const path = value.endsWith('/...') ? value.substring(0, value.length - 4) : value;
    if (path.length === 2 || path.includes('...')) return false;
  }
  const components = value.toLowerCase().split('/');
  return (
    /^[a-z0-9_.][a-z0-9_./-]*$/iu.test(value) &&
    components.every((part) => part !== '..' && part !== '.env' && part !== '.git')
  );
}

function oracleAdmitsVerify(argv: readonly string[], facts: CommandClassifyContext): boolean {
  if (!facts.executableTrusted || facts.operands !== 'admitted' || argv.length > 16) return false;
  if (
    argv.some(
      (value) =>
        value.length > 240 ||
        [...value].some((character) => {
          const code = character.charCodeAt(0);
          return code < 32 || (code >= 127 && code <= 159);
        }),
    )
  )
    return false;
  return oracleRules.some((rule) => {
    if (!rule.programs.some((program) => argv[0] === program)) return false;
    if (!rule.prefix.every((expected, index) => argv[index + 1] === expected)) return false;
    const tail = argv.slice(1 + rule.prefix.length);
    const parameters = rule.separator === true && tail[0] === '--' ? tail.slice(1) : tail;
    const operands = parameters.filter((parameter) => !rule.flags?.includes(parameter));
    return (
      operands.length >= (rule.minimum ?? 0) &&
      operands.length <= rule.limit &&
      operands.every((value) => oracleOperand(value, rule.go === true))
    );
  });
}

it('never admits verify outside the independent grammar on the cross-product and corpus perturbations', () => {
  const programs = [...new Set(oracleRules.flatMap(({ programs }) => programs))];
  const verbs = [
    ...new Set(oracleRules.flatMap(({ prefix }) => [prefix.join(' '), '', 'watch', 'unknown'])),
  ];
  const suffixes = [
    ...new Set(oracleRules.flatMap(({ flags }) => flags ?? [])),
    'src/a',
    './...',
    '--',
    '--unknown',
    '-p',
    '..',
    '.env',
  ];
  const verify = (argv: readonly string[], facts: CommandClassifyContext): void => {
    if (classifyCommand(argv, facts).class === 'C1')
      expect(oracleAdmitsVerify(argv, facts), JSON.stringify(argv)).toBe(true);
  };
  for (const program of programs) {
    for (const verb of verbs) {
      for (const suffix of suffixes)
        verify([program, ...verb.split(' ').filter(Boolean), suffix], context);
    }
  }
  for (const [, argv, overrides] of corpus) {
    const facts = { ...context, ...overrides };
    verify(argv, facts);
    for (let index = 0; index < argv.length; index++) {
      for (const perturbation of ['..', '=', '-', '\n', 'x'.repeat(241), 'ℓ']) {
        verify(
          argv.map((original, position) =>
            position === index ? perturbation + original : original,
          ),
          facts,
        );
      }
    }
  }
});

it('requires a known executable and physically checked operands for F', () => {
  const argv = ['rm', 'src/fixture'];
  expect(classifyCommand(argv, { ...context, executableTrusted: false }).class).toBe('C3');
  expect(classifyCommand(argv, { ...context, operands: 'unknown' }).class).toBe('C3');
});

it.each(['./pkg...', './pkg/.../sub', './pk...g/...'])(
  'leaves unsupported Go wildcard %s outside the verify kind',
  (operand) => {
    const argv = ['go', 'test', operand];
    expect(classifyCommand(argv, context).class).toBe('C2');
    expect(commandOperands(argv)).toEqual([]);
  },
);

it('classifies the documented Go subtree and checks its base', () => {
  const argv = ['go', 'test', './...', './pkg/...'];
  expect(classifyCommand(argv, context).class).toBe('C1');
  expect(commandOperands(argv)).toEqual(['.', './pkg']);
});

it.each([
  [['git', 'branch', '--quiet', '-D', 'fixture'], 'destructive'],
  [['bun', '-e1'], 'carrier'],
  [['osascript', '-e1'], 'carrier'],
  [['deno2.1', 'eval', 'fixture'], 'carrier'],
] as const)('keeps the documented %j shape once-only', (argv, c3Reason) => {
  expect(classifyCommand(argv, context)).toMatchObject({ class: 'C3', c3Reason });
});

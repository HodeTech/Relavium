import { describe, expect, it } from 'vitest';

import {
  classifyCommand,
  DEFAULT_VERIFY_SCRIPTS,
  type CommandClassifyContext,
} from './command-classifier.js';

const context: CommandClassifyContext = {
  cwd: '/work',
  executableTrusted: true,
  operands: 'admitted',
  verifyScripts: DEFAULT_VERIFY_SCRIPTS,
};

describe('command classification before permission lookup', () => {
  it.each([
    ['pnpm', 'test'],
    ['pnpm', 'run', 'lint', '--', 'src/a.ts'],
    ['tsc', '--noEmit', '-p', 'tsconfig.json'],
    ['go', 'test', './...'],
    ['vitest', 'run'],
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
    ['vitest', 'dev'],
    ['mv', 'a', 'b', 'c'],
  ])('uses C2 for an unadmitted shape %j', (...argv) => {
    expect(classifyCommand(argv, context)).toMatchObject({ class: 'C2' });
  });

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

  it('reports a script only at a position proved by the option grammar', () => {
    expect(classifyCommand(['python3.12', '-u', 'tools/check.py'], context)).toMatchObject({
      class: 'C2',
      facts: { runsProjectCode: true, writesWorkspace: true, writesGit: true, script: 'check.py' },
    });
    expect(classifyCommand(['python3', '--unknown', 'tools/check.py'], context)).toMatchObject({
      class: 'C2',
      facts: { runsProjectCode: true, writesWorkspace: true, writesGit: true },
    });
    expect(classifyCommand(['python3', '--unknown', 'tools/check.py'], context)).not.toHaveProperty(
      'facts.script',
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
  ['C3', ['pnpm', 'exec', 'vitest', 'run']],
  ['C3', ['npm', 'ci']],
  ['C2', ['pnpm', 'run', 'test:unit']],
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
  ['C3', ['curl', ...Array.from({ length: 20 }, () => 'pad')]],
  ['C3', ['sudo', 'pnpm', 'test']],
  ['C3', ['chown', 'fixture', '.']],
  ['F', ['rm', 'src/old.ts']],
  ['C3', ['rm', '-r', 'src']],
  ['C3', ['rm', '.']],
  ['F', ['mkdir', '-p', 'src/new']],
  ['C2', ['mv', 'a', 'b', 'c']],
  ['C1', ['make', 'test']],
  ['C2', ['make', 'test', 'CC=fixture']],
  ['C1', ['go', 'test', './...']],
  ['C2', ['go', 'run', 'main.go']],
  ['C1', ['cargo', 'test', '--workspace']],
  ['C3', ['cargo', 'install', 'fixture']],
  ['C2', ['cargo', 'build', '--manifest-path', 'fixture.toml']],
  ['C1', ['pytest', '-q', 'tests/']],
  ['C2', ['pytest', '-p', 'fixture']],
  ['C1', ['eslint', '.']],
  ['C2', ['eslint', '--fix', '.']],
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
  ['C3', ['git', '-Cproject', 'status']],
  ['C3', ['python3.12', '-c1']],
  ['C3', ['npm.cmd', 'install']],
  ['C3', ['taskkill.exe']],
  ['C2', ['vitest', 'dev']],
  ['C2', ['pnpm', 'test', 'src/test.ts'], { operands: 'protected' }],
] as const;

it.each(corpus.map(([expected, argv, overrides]) => ({ expected, argv, overrides })))(
  'pins the documented class $expected for $argv',
  ({ expected, argv, overrides }) => {
    expect(classifyCommand(argv, { ...context, ...overrides }).class).toBe(expected);
  },
);

it('requires a known executable and physically checked operands for F', () => {
  const argv = ['rm', 'src/fixture'];
  expect(classifyCommand(argv, { ...context, executableTrusted: false }).class).toBe('C3');
  expect(classifyCommand(argv, { ...context, operands: 'unknown' }).class).toBe('C3');
});

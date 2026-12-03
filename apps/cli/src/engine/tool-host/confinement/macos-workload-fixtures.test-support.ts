/** The fixed, disposable Unit 8 workloads shared by both macOS evidence routes. */
interface Workload {
  readonly id: string;
  readonly program: string;
  readonly args: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  readonly modules?: 'cli' | 'jest';
}

const nodeTest = "import { test } from 'node:test'; test('fixture', () => {});";
const nodeScripts = JSON.stringify({
  private: true,
  type: 'module',
  scripts: { test: 'node --test' },
});
const pnpmPackage = (scripts: Record<string, string>) =>
  JSON.stringify({ private: true, type: 'module', packageManager: 'pnpm@9.12.3', scripts });
const goFiles = {
  'go.mod': 'module example.invalid/fixture\n\ngo 1.19\n',
  'fixture.go': 'package fixture\nfunc Count() int { return 2 }\n',
  'fixture_test.go':
    'package fixture\nimport "testing"\nfunc TestCount(t *testing.T) { if Count() != 2 { t.Fail() } }\n',
  'helper/count.go': 'package helper\nfunc Count() int { return 2 }\n',
};
const rustFiles = {
  'Cargo.toml': '[package]\nname = "fixture"\nversion = "0.1.0"\nedition = "2021"\n',
  'src/lib.rs': '#[test] fn fixture() { assert_eq!(2 + 2, 4); }\n',
};

// V18–V20 have their own stock-launcher and approval comparison.
export const macosWorkloads: readonly Workload[] = [
  { id: 'V01', program: process.execPath, args: ['--version'] },
  {
    id: 'V02',
    program: process.execPath,
    args: ['-e', "require('node:fs').writeFileSync('out.txt', 'fixture')"],
  },
  {
    id: 'V03',
    program: process.execPath,
    args: ['--test'],
    files: {
      'verify.test.mjs': `${nodeTest}\n
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('scratch', () => writeFileSync(join(tmpdir(), 'fixture.txt'), 'fixture'));`,
    },
  },
  {
    id: 'V04',
    program: 'pnpm',
    args: ['test'],
    modules: 'cli',
    files: {
      'package.json': pnpmPackage({ test: 'vitest run' }),
      'verify.test.js':
        "import { test, expect } from 'vitest'; test('fixture', () => expect(1).toBe(1));",
    },
  },
  {
    id: 'V05',
    program: 'pnpm',
    args: ['run', 'lint'],
    modules: 'cli',
    files: {
      'package.json': pnpmPackage({ lint: 'eslint --cache verify.js' }),
      'verify.js': 'export const count = 1;',
      'eslint.config.js': "export default [{ rules: { 'no-debugger': 'error' } }];",
    },
  },
  {
    id: 'V06',
    program: 'pnpm',
    args: ['run', 'typecheck'],
    modules: 'cli',
    files: {
      'package.json': pnpmPackage({ typecheck: 'tsc --strict --noEmit --types node verify.ts' }),
      'verify.ts': 'export const count: number = 1;',
    },
  },
  {
    id: 'V07',
    program: 'npm',
    args: ['test'],
    files: { 'package.json': nodeScripts, 'verify.test.mjs': nodeTest },
  },
  {
    id: 'V08',
    program: 'yarn',
    args: ['run', 'test'],
    files: {
      'package.json':
        '{"private":true,"packageManager":"yarn@1.22.22","scripts":{"test":"node --test"}}',
      'verify.test.mjs': nodeTest,
    },
  },
  {
    id: 'V09',
    program: 'bun',
    args: ['test'],
    files: {
      'verify.test.js':
        "import { test, expect } from 'bun:test'; test('fixture', () => expect(1).toBe(1));",
    },
  },
  {
    id: 'V10',
    program: 'pnpm',
    args: ['exec', 'jest'],
    modules: 'jest',
    files: {
      'package.json': pnpmPackage({}),
      'jest.config.cjs': 'module.exports = { maxWorkers: 2 };',
      'verify.test.js':
        "test('one', () => expect(1).toBe(1)); test('two', () => expect(2).toBe(2));",
    },
  },
  {
    id: 'V11',
    program: 'pytest',
    args: ['-q'],
    files: {
      'test_fixture.py':
        'def test_one():\n    assert 1 == 1\n\ndef test_two():\n    assert 2 == 2\n\ndef test_three():\n    assert 3 == 3\n',
    },
  },
  { id: 'V12', program: 'ruff', args: ['check', '.'], files: { 'fixture.py': 'count = 1\n' } },
  { id: 'V13', program: 'mypy', args: ['.'], files: { 'fixture.py': 'count: int = 1\n' } },
  { id: 'V14', program: 'go', args: ['test', './...'], files: goFiles },
  { id: 'V15', program: 'go', args: ['vet', './...'], files: goFiles },
  { id: 'V16', program: 'cargo', args: ['test', '--offline'], files: rustFiles },
  { id: 'V17', program: 'cargo', args: ['clippy', '--offline'], files: rustFiles },
];

export const macosLauncherWorkloads = [
  { id: 'V18', program: 'make', args: ['test'] },
  { id: 'V19', program: 'git', args: ['--no-optional-locks', 'status', '--porcelain'] },
  { id: 'V20', program: 'git', args: ['log', '-1', '--stat'] },
] as const;

export const macosMakeFixture = {
  'fixture.c': '#include <stdio.h>\nint main(void) { puts("fixture"); return 0; }\n',
  Makefile: 'test:\n\t$(CC) fixture.c -o fixture-program\n\t./fixture-program\n',
};

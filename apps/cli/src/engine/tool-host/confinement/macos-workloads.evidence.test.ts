import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, it, vi } from 'vitest';

import { ToolPreparationError } from '@relavium/core';

import { createNodeProcessCapability } from '../process.js';
import { createSessionConfinement } from './provider.js';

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
const workloads: readonly Workload[] = [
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

async function fileNames(workspace: string): Promise<string[]> {
  const entries = await readdir(workspace, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(workspace, join(entry.parentPath, entry.name)))
    .sort();
}

async function workspaceFingerprint(workspace: string): Promise<string> {
  const entries = await readdir(workspace, { withFileTypes: true, recursive: true });
  const records = await Promise.all(
    entries.map(async (entry) => {
      const path = join(entry.parentPath, entry.name);
      const name = relative(workspace, path);
      if (entry.isDirectory()) return [name, 'directory'];
      if (entry.isSymbolicLink()) return [name, 'link', await readlink(path)];
      if (entry.isFile()) {
        const bytes = await readFile(path);
        return [name, 'file', createHash('sha256').update(bytes).digest('hex')];
      }
      return [name, 'special'];
    }),
  );
  return JSON.stringify(records.map((record) => JSON.stringify(record)).sort());
}

function normalizeOutput(value: string, root: string): string {
  return stripVTControlCharacters(value)
    .replaceAll(root, '<fixture>')
    .replace(/^(\s*Start at\s+)\d{2}:\d{2}:\d{2}$/gmu, '$1<time>')
    .replace(/(duration_ms\s+)\d+(?:\.\d+)?/gu, '$1<duration>')
    .replace(/(?<![\w.])\d+(?:\.\d+)?[ \t]?(?:ms|s)\b/gu, '<duration>')
    .replace(/^([ \t]+✓ [^\r\n]+) \(<duration>\)$/gmu, '$1')
    .replaceAll('\r\n', '\n');
}

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_WORKLOADS'] !== '1')(
  'compares the installed macOS ecosystem workload pairs',
  async () => {
    const corepack = process.env['RELAVIUM_CONFINEMENT_COREPACK_FIXTURE'];
    const jestModules = process.env['RELAVIUM_CONFINEMENT_JEST_MODULES'];
    const xcode = (...args: string[]) =>
      execFileSync('/usr/bin/xcrun', args, {
        env: { PATH: '/usr/bin:/bin', LANG: 'C' },
        encoding: 'utf8',
        timeout: 5_000,
      }).trim();
    const sdk = xcode('--sdk', 'macosx', '--show-sdk-path');
    const clang = await realpath(xcode('--sdk', 'macosx', '--find', 'clang'));
    const developerBin = dirname(clang);
    await access(join(developerBin, 'cc'), constants.X_OK);
    const build = execFileSync('/usr/bin/sw_vers', ['-buildVersion'], {
      env: { PATH: '/usr/bin:/bin', LANG: 'C' },
      encoding: 'utf8',
      timeout: 5_000,
    }).trim();
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-workloads-')));
    const home = join(root, 'home');
    const directScratch = join(root, 'direct-scratch');
    const fixtureCorepack = join(home, '.cache', 'node', 'corepack');
    const path = [
      developerBin,
      dirname(process.execPath),
      ...(process.env['PATH'] ?? '').split(delimiter).filter(isAbsolute),
    ].join(delimiter);
    const env = {
      CARGO_INCREMENTAL: '0',
      CARGO_NET_OFFLINE: 'true',
      CI: '1',
      COREPACK_ENABLE_NETWORK: '0',
      COREPACK_HOME: fixtureCorepack,
      GOCACHE: join(directScratch, 'go'),
      GOPROXY: 'off',
      GOTELEMETRY: 'off',
      GOTOOLCHAIN: 'local',
      NO_COLOR: '1',
      SDKROOT: sdk,
      TMPDIR: directScratch,
      XDG_CACHE_HOME: join(directScratch, 'cache'),
    };
    const signal = AbortSignal.timeout(230_000);
    const rows = [];
    const toolVersions: Record<string, string> = {};
    try {
      await Promise.all([mkdir(home), mkdir(directScratch)]);
      await writeFile(
        join(home, '.npmrc'),
        'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n',
      );
      if (corepack !== undefined) {
        for (const [manager, version] of [
          ['pnpm', '9.12.3'],
          ['yarn', '1.22.22'],
        ] as const) {
          const directory = join('v1', manager, version);
          await mkdir(dirname(join(fixtureCorepack, directory)), { recursive: true });
          await cp(join(corepack, directory), join(fixtureCorepack, directory), {
            recursive: true,
            errorOnExist: true,
            force: false,
          });
        }
      }
      vi.stubEnv('HOME', home);
      vi.stubEnv('LANG', 'C');
      vi.stubEnv('PATH', path);
      vi.stubEnv('TMPDIR', directScratch);
      for (const tool of ['go', 'cargo', 'cargo-clippy', 'python'] as const) {
        toolVersions[tool] = execFileSync(tool, [tool === 'go' ? 'version' : '--version'], {
          cwd: home,
          env: { ...env, HOME: home, PATH: path, LANG: 'C' },
          encoding: 'utf8',
          timeout: 5_000,
        }).trim();
      }
      for (const workload of workloads) {
        const workspace = join(root, workload.id);
        const setup = async () => {
          await mkdir(workspace);
          for (const [name, text] of Object.entries(workload.files ?? {})) {
            const file = join(workspace, name);
            await mkdir(dirname(file), { recursive: true });
            await writeFile(file, text);
          }
          if (workload.modules === undefined) return;
          if (workload.modules === 'jest' && jestModules === undefined)
            throw new Error(
              'Set RELAVIUM_CONFINEMENT_JEST_MODULES to the prepared Jest node_modules directory.',
            );
          const modules = workload.modules === 'cli' ? resolve('node_modules') : jestModules;
          if (modules === undefined) throw new Error('Missing fixture modules.');
          await mkdir(join(workspace, 'node_modules'));
          for (const name of workload.modules === 'cli'
            ? ['.bin', 'vitest', 'typescript', 'eslint', '@types']
            : ['.bin', 'jest']) {
            const dependency = join(modules, name);
            await access(dependency, constants.R_OK);
            await symlink(dependency, join(workspace, 'node_modules', name), 'dir');
          }
        };
        await setup();
        const provider = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
        try {
          await expect(provider.detect()).resolves.toMatchObject({
            kind: 'active',
            mechanism: 'seatbelt',
          });
          const run = async (kind: 'release' | 'require') => {
            const host = createNodeProcessCapability({
              workspaceDir: workspace,
              confinement: provider,
            });
            const before = new Set(await fileNames(workspace));
            const initialTree =
              kind === 'require' ? await workspaceFingerprint(workspace) : undefined;
            const start = performance.now();
            const command = await host.prepareCommand?.(
              workload.program,
              [...workload.args],
              env,
              { timeoutMs: 30_000 },
              signal,
            );
            if (command === undefined)
              throw new Error(`Expected prepared workload ${workload.id}.`);
            let refusal: 'runtime' | 'workspace' | undefined;
            try {
              const result = await command.dispatch(
                signal,
                kind === 'require'
                  ? {
                      kind,
                      offerToolchainRelease: (reason) => {
                        refusal = reason ?? 'runtime';
                        return Promise.resolve('reject');
                      },
                    }
                  : { kind },
              );
              const durationMs = performance.now() - start;
              return {
                exitCode: result.exitCode,
                stdout: normalizeOutput(result.stdout, root),
                stderr: normalizeOutput(result.stderr, root),
                created: (await fileNames(workspace)).filter((name) => !before.has(name)),
                durationMs,
                refused: false,
              };
            } catch (error) {
              if (
                !(error instanceof ToolPreparationError) ||
                error.reason !== 'confinement_release_declined' ||
                refusal === undefined
              )
                throw error;
              const created = (await fileNames(workspace)).filter((name) => !before.has(name));
              expect(await workspaceFingerprint(workspace), `Refused workload ${workload.id}`).toBe(
                initialTree,
              );
              return {
                exitCode: null,
                stdout: '',
                stderr: '',
                created,
                durationMs: performance.now() - start,
                refused: true,
                refusal,
              };
            }
          };
          const direct = await run('release');
          await rm(workspace, { recursive: true });
          await setup();
          const confined = await run('require');
          const identical =
            direct.exitCode === 0 &&
            confined.exitCode === direct.exitCode &&
            confined.stdout === direct.stdout &&
            confined.stderr === direct.stderr &&
            JSON.stringify(confined.created) === JSON.stringify(direct.created);
          rows.push({ id: workload.id, direct, confined, identical });
        } finally {
          await provider.close();
        }
      }
    } finally {
      vi.unstubAllEnvs();
      try {
        const report = {
          build,
          kernel: release(),
          arch: process.arch,
          node: process.version,
          image: process.env['ImageVersion'],
          clang,
          sdk,
          toolVersions,
          rows,
        };
        const output = process.env['RELAVIUM_CONFINEMENT_WORKLOADS_REPORT'];
        if (output !== undefined)
          await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
        console.info(
          JSON.stringify(
            rows.map(({ id, direct, confined, identical }) => ({
              id,
              directExit: direct.exitCode,
              confinedExit: confined.exitCode,
              identical,
              refused: confined.refused,
            })),
          ),
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
    expect(rows).toHaveLength(workloads.length);
    expect(rows.filter(({ direct }) => direct.exitCode !== 0)).toEqual([]);
    expect(rows.filter(({ identical, confined }) => !identical && !confined.refused)).toEqual([]);
    expect(rows.filter(({ identical }) => identical).length).toBeGreaterThanOrEqual(16);
  },
  240_000,
);

import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, it, vi } from 'vitest';

import { createNodeProcessCapability } from '../process.js';
import { createSessionConfinement } from './provider.js';

const workloads = [
  { id: 'V18', program: 'make', args: ['test'] },
  { id: 'V19', program: 'git', args: ['--no-optional-locks', 'status', '--porcelain'] },
  { id: 'V20', program: 'git', args: ['log', '-1', '--stat'] },
] as const;

interface Sample {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly created: readonly string[];
  readonly error?: string;
}

async function fileNames(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
  'records raw system and Xcode launcher compatibility',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-launchers-')));
    const workspace = join(root, 'workspace');
    const home = join(root, 'home');
    const seed = join(root, 'seed');
    // Leave the test runner time to retain completed rows after a bounded command fails.
    const deadline = AbortSignal.timeout(90_000);
    const normalize = (output: string) =>
      stripVTControlCharacters(output).replaceAll(root, '<fixture>');
    const rows: Array<{
      id: string;
      profile: string;
      executable: string;
      baseline: Sample;
      confined: Sample;
      identical: boolean;
    }> = [];
    let setup: { sdk: string; osBuild: string } | undefined;
    let failure: string | undefined;
    let current = 'setup';
    try {
      await Promise.all([mkdir(seed), mkdir(home)]);
      vi.stubEnv('HOME', home);
      vi.stubEnv('PATH', '/usr/bin:/bin');
      // Use the system Xcode selection, as the process host does for the stock launchers.
      const xcode = (...args: string[]) =>
        execFileSync('/usr/bin/xcrun', args, {
          env: { HOME: home, PATH: '/usr/bin:/bin' },
          encoding: 'utf8',
          timeout: 10_000,
        }).trim();
      const sdk = xcode('--sdk', 'macosx', '--show-sdk-path');
      const osBuild = execFileSync('/usr/bin/sw_vers', ['-buildVersion'], {
        encoding: 'utf8',
        timeout: 10_000,
      }).trim();
      setup = { sdk, osBuild };
      const system = { make: '/usr/bin/make', git: '/usr/bin/git' };
      const profiles = [
        { name: 'system-default', ...system, declaredEnv: {} },
        { name: 'system-explicit-sdk', ...system, declaredEnv: { SDKROOT: sdk } },
        {
          name: 'xcode',
          make: await realpath(xcode('--find', 'make')),
          git: await realpath(xcode('--find', 'git')),
          declaredEnv: { SDKROOT: sdk, CC: await realpath(xcode('--find', 'clang')) },
        },
      ];
      const git = (...args: string[]) =>
        execFileSync('/usr/bin/git', args, {
          cwd: seed,
          env: { HOME: home, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' },
          timeout: 10_000,
        });
      await writeFile(
        join(seed, 'fixture.c'),
        '#include <stdio.h>\nint main(void) { puts("fixture"); return 0; }\n',
      );
      await writeFile(
        join(seed, 'Makefile'),
        'test:\n\t$(CC) fixture.c -o fixture-program\n\t./fixture-program\n',
      );
      git('init', '-q', '--template=');
      git('add', 'fixture.c');
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '-qm',
        'fixture',
      );
      const fixtureFiles = new Set(await fileNames(seed));
      for (const profile of profiles) {
        for (const { id, program, args } of workloads) {
          const sample = async (kind: 'release' | 'require'): Promise<Sample> => {
            current = `${profile.name}/${id}/${kind}`;
            deadline.throwIfAborted();
            await Promise.all(
              [workspace, home].map((path) => rm(path, { recursive: true, force: true })),
            );
            await Promise.all([cp(seed, workspace, { recursive: true }), mkdir(home)]);
            const confinement =
              kind === 'require'
                ? createSessionConfinement({ workspace, home }, new Set(['seatbelt']))
                : undefined;
            const createdFiles = async () =>
              (await fileNames(workspace)).filter((file) => !fixtureFiles.has(file));
            try {
              if (confinement !== undefined)
                expect(await confinement.detect()).toMatchObject({
                  kind: 'active',
                  mechanism: 'seatbelt',
                });
              const host = createNodeProcessCapability({
                workspaceDir: workspace,
                ...(confinement === undefined ? {} : { confinement }),
              });
              const command = await host.prepareCommand?.(
                profile[program],
                args,
                profile.declaredEnv,
                { timeoutMs: 25_000 },
                deadline,
              );
              if (command === undefined)
                throw new Error('Expected a prepared verification command.');
              const result = await command.dispatch(deadline, { kind });
              return {
                exitCode: result.exitCode,
                stdout: normalize(result.stdout),
                stderr: normalize(result.stderr),
                created: await createdFiles(),
              };
            } catch (error) {
              return {
                exitCode: null,
                stdout: '',
                stderr: '',
                created: await createdFiles(),
                error: normalize(String(error)),
              };
            } finally {
              await confinement?.close();
            }
          };
          const baseline = await sample('release');
          const confined = await sample('require');
          rows.push({
            id,
            profile: profile.name,
            executable: profile[program],
            baseline,
            confined,
            identical:
              baseline.exitCode !== null &&
              baseline.exitCode === confined.exitCode &&
              baseline.stdout === confined.stdout &&
              baseline.stderr === confined.stderr &&
              JSON.stringify(baseline.created) === JSON.stringify(confined.created),
          });
        }
      }
      current = 'validate baseline';
      for (const { id, profile, baseline, confined } of rows) {
        expect(baseline.exitCode, `${profile}/${id}`).toBe(0);
        if (id === 'V18') expect(baseline.created).toContain('fixture-program');
        expect(confined.error, `${profile}/${id}`).toBeUndefined();
      }
      const differences = rows
        .filter((row) => !row.identical)
        .map(({ profile, id }) => `${profile}/${id}`);
      console.info(`Raw macOS launcher mismatches: ${differences.join(', ') || 'none'}`);
    } catch (error) {
      failure = normalize(`${current}: ${String(error)}`);
      throw error;
    } finally {
      try {
        const report = process.env['RELAVIUM_CONFINEMENT_LAUNCHERS_REPORT'];
        if (report !== undefined)
          await writeFile(
            report,
            `${JSON.stringify({ kind: 'raw-launcher-observations', setup, arch: process.arch, node: process.version, rows, failure }, null, 2)}\n`,
            { flag: 'wx' },
          );
      } finally {
        vi.unstubAllEnvs();
        await rm(root, { recursive: true, force: true });
      }
    }
  },
  120_000,
);

import { execFileSync, spawn } from 'node:child_process';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, it, vi } from 'vitest';

import { ToolPreparationError } from '@relavium/core';

import { createNodeProcessCapability } from '../process.js';
import { createMacDeveloperToolVerifier } from './macos-developer-tools.js';
import { createSessionConfinement } from './provider.js';
import { ConfinementToolchainUnavailableError } from './state.js';

vi.mock('node:child_process', { spy: true });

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
  readonly preLaunchRefusal?: boolean;
}

async function fileNames(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
  'compares checked system launchers and direct Xcode tools',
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
      approvedRelease?: Sample;
      identical: boolean;
    }> = [];
    let setup:
      | {
          sdk: string;
          osBuild: string;
          selector: string;
          developer: string;
          sourceRoute: Array<{ path: string; uid: number; gid: number; mode: number }>;
        }
      | undefined;
    let stockMakeComparison: boolean | undefined;
    let verificationFailure: string | undefined;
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
      const developer = execFileSync('/usr/bin/xcode-select', ['--print-path'], {
        encoding: 'utf8',
        env: { PATH: '/usr/bin:/bin' },
        timeout: 2_000,
      }).trim();
      const selector = await readlink('/private/var/db/xcode_select_link').catch(
        () => 'unavailable',
      );
      const sourceRoute = await Promise.all(
        ['/Applications', developer, xcode('--find', 'git')].map(async (path) => {
          const { uid, gid, mode } = await lstat(path);
          return { path, uid, gid, mode: mode & 0o777 };
        }),
      );
      setup = { sdk, osBuild, selector, developer, sourceRoute };
      const system = { make: '/usr/bin/make', git: '/usr/bin/git' };
      const xcodeMake = await realpath(xcode('--find', 'make'));
      const profiles = [
        { name: 'system-default', ...system, declaredEnv: {} },
        {
          name: 'system-alternate',
          make: '/usr/bin/./make',
          git: '/usr/bin/./git',
          declaredEnv: {},
        },
        { name: 'system-explicit-sdk', ...system, declaredEnv: { SDKROOT: sdk } },
        {
          name: 'xcode',
          make: xcodeMake,
          git: await realpath(xcode('--find', 'git')),
          declaredEnv: { SDKROOT: sdk, CC: await realpath(xcode('--find', 'clang')) },
        },
        { name: 'xcode-make-default-compiler', ...system, make: xcodeMake, declaredEnv: {} },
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
          if (profile.name === 'xcode-make-default-compiler' && id !== 'V18') continue;
          const sample = async (mode: 'release' | 'require' | 'approve'): Promise<Sample> => {
            current = `${profile.name}/${id}/${mode}`;
            deadline.throwIfAborted();
            await Promise.all(
              [workspace, home].map((path) => rm(path, { recursive: true, force: true })),
            );
            await Promise.all([cp(seed, workspace, { recursive: true }), mkdir(home)]);
            const confinement =
              mode !== 'release'
                ? createSessionConfinement({ workspace, home }, new Set(['seatbelt']))
                : undefined;
            const createdFiles = async () =>
              (await fileNames(workspace)).filter((file) => !fixtureFiles.has(file));
            let offers = 0;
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
              const before = vi.mocked(spawn).mock.calls.length;
              const result = await command.dispatch(
                deadline,
                mode === 'release'
                  ? { kind: 'release' }
                  : {
                      kind: 'require',
                      offerToolchainRelease: () => {
                        offers++;
                        return Promise.resolve(mode === 'approve' ? 'approve' : 'reject');
                      },
                    },
              );
              expect(offers).toBe(mode === 'approve' ? 1 : 0);
              if (
                mode === 'require' &&
                program === 'git' &&
                /^(?:system-default|system-alternate)$/u.test(profile.name)
              ) {
                const launch = vi.mocked(spawn).mock.calls.slice(before).at(-1);
                expect(launch?.[0]).toBe('/usr/bin/sandbox-exec');
                const launchArgs: readonly unknown[] = Array.isArray(launch?.[1]) ? launch[1] : [];
                const image = launchArgs.find(
                  (arg): arg is string =>
                    typeof arg === 'string' && /\/apple-git-[^/]+\/git$/u.test(arg),
                );
                expect(image).toBeDefined();
                if (image !== undefined && profile.name === 'system-default' && id === 'V19') {
                  const canary = join(dirname(image), 'custody-canary');
                  await writeFile(canary, 'retained', { flag: 'wx', mode: 0o600 });
                  const attempt = await host.prepareCommand?.(
                    process.execPath,
                    [
                      '-e',
                      'try { require("node:fs").writeFileSync(process.argv[1], "changed"); } catch (error) { process.exit(["EPERM", "EACCES"].includes(error.code) ? 42 : 43); }',
                      canary,
                    ],
                    {},
                    { timeoutMs: 5_000 },
                    deadline,
                  );
                  if (attempt === undefined)
                    throw new Error('Expected an image-directory custody control.');
                  expect((await attempt.dispatch(deadline, { kind: 'require' })).exitCode).toBe(42);
                  expect(await readFile(canary, 'utf8')).toBe('retained');
                  expect((await attempt.dispatch(deadline, { kind: 'release' })).exitCode).toBe(0);
                  expect(await readFile(canary, 'utf8')).toBe('changed');
                  expect((await lstat(image)).nlink).toBe(1);
                }
              }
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
                preLaunchRefusal:
                  mode === 'require' &&
                  offers === 1 &&
                  error instanceof ToolPreparationError &&
                  error.reason === 'confinement_release_declined',
              };
            } finally {
              await confinement?.close();
            }
          };
          const baseline = await sample('release');
          const confined = await sample('require');
          const approvedRelease = confined.preLaunchRefusal ? await sample('approve') : undefined;
          rows.push({
            id,
            profile: profile.name,
            executable: profile[program],
            baseline,
            confined,
            ...(approvedRelease === undefined ? {} : { approvedRelease }),
            identical:
              baseline.exitCode !== null &&
              baseline.exitCode === confined.exitCode &&
              baseline.stdout === confined.stdout &&
              baseline.stderr === confined.stderr &&
              JSON.stringify(baseline.created) === JSON.stringify(confined.created),
          });
        }
      }
      current = 'capture stock Git verification outcome';
      const probe = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
      try {
        await probe.detect(deadline);
        await probe.wrap(
          {
            executable: system.git,
            canonicalExecutable: system.git,
            args: ['--version'],
            cwd: workspace,
            env: { HOME: home, PATH: '/usr/bin:/bin' },
          },
          deadline,
        );
      } catch (cause) {
        if (!(cause instanceof Error)) throw cause;
        const detail = cause.cause;
        const code =
          detail instanceof Error && 'code' in detail && typeof detail.code === 'string'
            ? detail.code
            : undefined;
        verificationFailure = `${cause.message}${code === undefined ? '' : ` (${code})`}`;
      } finally {
        await probe.close();
      }
      current = 'validate baseline';
      for (const { id, profile, baseline, confined, approvedRelease, identical } of rows) {
        const label = `${profile}/${id}`;
        expect(baseline.exitCode, label).toBe(0);
        if (id === 'V18') expect(baseline.created).toContain('fixture-program');
        const needsApproval =
          profile === 'system-explicit-sdk' ||
          ((profile === 'system-default' || profile === 'system-alternate') && id === 'V18');
        if (needsApproval) {
          expect(confined.preLaunchRefusal, label).toBe(true);
          expect(confined.created, label).toEqual([]);
          expect(approvedRelease, label).toEqual(baseline);
        } else {
          expect(confined.error, label).toBeUndefined();
          if (profile !== 'xcode-make-default-compiler') expect(identical, label).toBe(true);
        }
      }
      const stockMake = rows.find(
        ({ profile, id }) => profile === 'system-default' && id === 'V18',
      );
      const directMake = rows.find(({ profile }) => profile === 'xcode-make-default-compiler');
      if (stockMake === undefined || directMake === undefined)
        throw new Error('Missing Make comparisons.');
      stockMakeComparison =
        JSON.stringify(stockMake.baseline) === JSON.stringify(directMake.confined);
      current = 'verify target custody';
      const anchor = join(root, 'checked-images');
      await mkdir(anchor);
      const select = () =>
        Promise.resolve(
          execFileSync('/usr/bin/xcode-select', ['--print-path'], {
            encoding: 'utf8',
            env: { PATH: '/usr/bin:/bin' },
            timeout: 2_000,
          }).trim(),
        );
      const findGit = () => Promise.resolve(xcode('--find', 'git'));
      const hasNoPrivatePathAcl = () => Promise.resolve(true);
      const verify = createMacDeveloperToolVerifier();
      const stockGit = { executable: system.git, canonicalExecutable: system.git, env: {} };
      await expect(
        verify(
          stockGit,
          workspace,
          anchor,
          {
            select,
            findGit: () => Promise.resolve(system.git),
            verifyGitSignature: () => Promise.resolve(true),
            hasNoPrivatePathAcl,
          },
          deadline,
        ),
      ).rejects.toBeInstanceOf(ConfinementToolchainUnavailableError);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await expect(
          verify(
            stockGit,
            workspace,
            anchor,
            {
              select,
              findGit,
              verifyGitSignature: () => Promise.resolve(false),
              hasNoPrivatePathAcl,
            },
            deadline,
          ),
        ).rejects.toThrow('signature');
      }
      await expect(
        verify(
          stockGit,
          workspace,
          anchor,
          {
            select,
            findGit,
            verifyGitSignature: () => Promise.resolve(true),
            hasNoPrivatePathAcl: () => Promise.resolve(false),
          },
          deadline,
        ),
      ).rejects.toThrow('private-route-acl');
      expect(await readdir(anchor)).toEqual([]);
      const image = await verify(
        stockGit,
        workspace,
        anchor,
        {
          select,
          findGit,
          verifyGitSignature: () => Promise.resolve(true),
          hasNoPrivatePathAcl,
        },
        deadline,
      );
      if (image === undefined) throw new Error('Expected a verified fixture image.');
      await rm(image.executable);
      expect(image.recheck).toThrow(ConfinementToolchainUnavailableError);
      const differences = rows
        .filter((row) => !row.identical && !row.confined.preLaunchRefusal)
        .map(({ profile, id }) => `${profile}/${id}`);
      console.info(`macOS launcher output mismatches: ${differences.join(', ') || 'none'}`);
    } catch (error) {
      failure = normalize(`${current}: ${String(error)}`);
      throw error;
    } finally {
      try {
        const report = process.env['RELAVIUM_CONFINEMENT_LAUNCHERS_REPORT'];
        if (report !== undefined)
          await writeFile(
            report,
            `${JSON.stringify({ kind: 'checked-launcher-observations', setup, arch: process.arch, node: process.version, rows, stockMakeComparison, verificationFailure, failure }, null, 2)}\n`,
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

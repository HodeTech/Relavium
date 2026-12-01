import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, it, vi } from 'vitest';

import { createNodeProcessCapability } from '../process.js';
import { createSessionConfinement } from './provider.js';

const workloads = [
  { id: 'V18', program: 'make', args: ['test'] },
  { id: 'V19', program: 'git', args: ['--no-optional-locks', 'status', '--porcelain'] },
  { id: 'V20', program: 'git', args: ['log', '-1', '--stat'] },
] as const;

it.skipIf(process.platform !== 'darwin' || process.env['RELAVIUM_CONFINEMENT_EVIDENCE'] !== '1')(
  'records direct and confined output from the system and Xcode launchers',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-macos-launchers-')));
    const workspace = join(root, 'workspace');
    const home = join(root, 'home');
    const provider = createSessionConfinement({ workspace, home }, new Set(['seatbelt']));
    try {
      await Promise.all([mkdir(workspace), mkdir(home)]);
      vi.stubEnv('HOME', home);
      const xcode = (...args: string[]) =>
        execFileSync('/usr/bin/xcrun', args, { encoding: 'utf8', timeout: 10_000 }).trim();
      const sdk = xcode('--sdk', 'macosx', '--show-sdk-path');
      const profiles = [
        { name: 'system', make: '/usr/bin/make', git: '/usr/bin/git', cc: '/usr/bin/cc' },
        {
          name: 'xcode',
          make: await realpath(xcode('--find', 'make')),
          git: await realpath(xcode('--find', 'git')),
          cc: await realpath(xcode('--find', 'clang')),
        },
      ];
      const git = (...args: string[]) =>
        execFileSync('/usr/bin/git', args, {
          cwd: workspace,
          env: { HOME: home, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' },
          timeout: 10_000,
        });
      await writeFile(join(workspace, 'fixture.c'), 'int main(void) { return 0; }\n');
      await writeFile(
        join(workspace, 'Makefile'),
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
      const fixture = await readFile(join(workspace, 'fixture.c'));
      const state = await provider.detect();
      expect(state).toMatchObject({ kind: 'active', mechanism: 'seatbelt' });
      const host = createNodeProcessCapability({ workspaceDir: workspace, confinement: provider });
      const normalize = (output: string) =>
        stripVTControlCharacters(output).replaceAll(root, '<fixture>');
      const rows = [];
      for (const profile of profiles) {
        for (const { id, program, args } of workloads) {
          const sample = async (kind: 'release' | 'require') => {
            const command = await host.prepareCommand?.(
              profile[program],
              args,
              { CC: profile.cc, SDKROOT: sdk },
              {},
            );
            if (command === undefined) throw new Error('Expected a prepared verification command.');
            const result = await command.dispatch(undefined, { kind });
            const binary = join(workspace, 'fixture-program');
            const madeProgram =
              program === 'make' && result.exitCode === 0 && (await stat(binary)).isFile();
            await rm(binary, { force: true });
            return {
              exitCode: result.exitCode,
              stdout: normalize(result.stdout),
              stderr: normalize(result.stderr),
              madeProgram,
            };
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
              baseline.exitCode === confined.exitCode &&
              baseline.stdout === confined.stdout &&
              baseline.stderr === confined.stderr &&
              baseline.madeProgram === confined.madeProgram,
          });
        }
      }
      const report = process.env['RELAVIUM_CONFINEMENT_LAUNCHERS_REPORT'];
      if (report !== undefined)
        await writeFile(
          report,
          `${JSON.stringify({ state, arch: process.arch, node: process.version, rows }, null, 2)}\n`,
          { flag: 'wx' },
        );
      expect(await readFile(join(workspace, 'fixture.c'))).toEqual(fixture);
      for (const { baseline, confined } of rows) {
        expect(baseline.exitCode).toBe(0);
        expect(confined.exitCode).toBe(0);
        expect(confined.stdout).toBe(baseline.stdout);
        expect(confined.madeProgram).toBe(baseline.madeProgram);
      }
    } finally {
      try {
        await provider.close();
      } finally {
        vi.unstubAllEnvs();
        await rm(root, { recursive: true, force: true });
      }
    }
  },
  90_000,
);

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { globalConfigPath, prepareMcpRegistration } from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { captureIo } from '../test-support.js';
import type { CommandInput } from './input.js';
import { executeLazyCommand } from './lazy-dispatch.js';

describe.skipIf(process.platform === 'win32')(
  'MCP registration through the actual shell dispatch',
  () => {
    it('exclusively creates the operator config with a preview, then refuses stale and authored writes', async () => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-registration-'));
      const cwd = join(home, 'project');
      const projectDir = join(cwd, '.relavium');
      mkdirSync(projectDir, { recursive: true });
      const authored = join(projectDir, 'project.toml');
      const project =
        '[[mcp_servers]]\nname = "project-tools"\ntransport = "stdio"\ncommand = "/bin/echo"\n';
      writeFileSync(authored, project);
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      const run = async (
        action: string,
        positionals: readonly string[] = [],
        options: CommandInput['options'] = {},
        configPath?: string,
      ) => {
        const io = captureIo({});
        const code = await executeLazyCommand(
          'mcp.' + action,
          { positionals, options },
          {
            io: io.io,
            global: { cwd, json: true, color: false, configPath, verbosity: 'normal' },
          },
        );
        return { code, result: JSON.parse(io.out()) as unknown, err: io.err() };
      };
      try {
        const target = globalConfigPath(home);
        expect(await run('list')).toMatchObject({
          code: 0,
          result: {
            status: 'ok',
            revision: 'absent',
            registrations: [{ source: 'project', serverId: 'project-tools' }],
          },
        });
        const name = ['local-tools'];
        const declaration = {
          transport: 'stdio',
          command: '/bin/echo',
          envSecret: ['SERVICE_KEY=sample'],
        };
        expect(await run('add', name, declaration)).toMatchObject({
          code: 2,
          result: { reason: 'revision_required' },
        });
        expect(await run('add', name, { ...declaration, dryRun: true })).toMatchObject({
          code: 0,
          result: {
            status: 'ok',
            outcome: 'draft',
            revision: 'absent',
            preview: { attachment: 'detached' },
          },
        });
        expect(existsSync(target)).toBe(false);
        expect(await run('add', name, { ...declaration, ifRevision: 'absent' })).toMatchObject({
          code: 0,
          result: { status: 'ok', outcome: 'committed' },
        });
        const saved = readFileSync(target, 'utf8');
        expect(saved).toContain('{{secrets.sample}}');
        expect(
          await run('add', ['another'], { ...declaration, ifRevision: 'absent' }),
        ).toMatchObject({
          code: 2,
          result: { outcome: 'conflict' },
        });
        expect(
          await run('add', ['another'], { ...declaration, dryRun: true }, target),
        ).toMatchObject({
          code: 2,
          result: { reason: 'operator_target_required' },
        });
        expect(await run('edit', ['project-tools'], { arg: ['new'], dryRun: true })).toMatchObject({
          code: 2,
          result: { status: 'refused' },
        });
        expect(
          await run('edit', name, { arg: ['--api-key=not-a-key-reference'], dryRun: true }),
        ).toMatchObject({
          code: 2,
          result: { status: 'refused' },
        });
        const credential = 'sk-proj-' + 'a'.repeat(52);
        for (const attempt of [
          await run('add', [credential], { ...declaration, dryRun: true }),
          await run('add', ['stdio-unsafe'], {
            ...declaration,
            envSecret: ['SERVICE_KEY=' + credential],
            dryRun: true,
          }),
          await run('add', ['http-unsafe'], {
            transport: 'http',
            url: 'https://fixture.invalid/mcp',
            auth: 'bearer',
            bearerSecret: credential,
            dryRun: true,
          }),
        ]) {
          expect(attempt).toMatchObject({ code: 2, result: { status: 'refused' } });
          expect(JSON.stringify(attempt)).not.toContain(credential);
        }
        expect(await run('remove', name, { ifRevision: 'requires-force' })).toMatchObject({
          code: 2,
          result: { reason: 'confirmation_required' },
        });
        expect(readFileSync(target, 'utf8')).toBe(saved);
        expect(readFileSync(authored, 'utf8')).toBe(project);
      } finally {
        vi.unstubAllEnvs();
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('keeps legacy credential fields out of shell reviews and offers repair', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-legacy-enable-'));
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      try {
        mkdirSync(join(home, '.relavium'), { mode: 0o700 });
        writeFileSync(
          globalConfigPath(home),
          '[[mcp_servers]]\nname = "legacy"\ntransport = "stdio"\ndisabled = true\n' +
            'command = "/bin/echo"\nargs = ["--token=fixture-opaque"]\n',
          { mode: 0o600 },
        );
        const run = async (action: string) => {
          const io = captureIo({});
          const code = await executeLazyCommand(
            'mcp.' + action,
            { positionals: ['legacy'], options: { dryRun: true } },
            {
              io: io.io,
              global: {
                cwd: home,
                json: false,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          );
          expect(io.out() + io.err()).not.toContain('fixture-opaque');
          return { code, out: io.out(), err: io.err() };
        };
        const enable = await run('enable');
        expect(enable.code).toBe(2);
        expect(enable.err).toContain('Use named MCP secret references for credentials.');
        expect(enable.out).toBe('');
        expect((await run('remove')).code).toBe(0);
        expect((await run('disable')).code).toBe(0);
      } finally {
        vi.unstubAllEnvs();
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('does not let a stale first writer replace a newly created config', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-config-race-'));
      try {
        const prepare = (name: string) =>
          prepareMcpRegistration(
            { home, cwd: home, ifRevision: 'absent' },
            { action: 'add', registration: { name, transport: 'stdio', command: '/bin/echo' } },
          );
        const pending = prepare('pending');
        prepare('winner').publish();
        const target = globalConfigPath(home);
        expect(() => pending.publish()).toThrow();
        expect(readFileSync(target, 'utf8')).toContain('winner');
        expect(readFileSync(target, 'utf8')).not.toContain('pending');
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('tests a registered stdio connection through the SDK using exact invocation consent', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-test-connection-'));
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      try {
        const script = fileURLToPath(
          new URL('../../../../packages/mcp/test-fixtures/echo-mcp-server.mjs', import.meta.url),
        );
        prepareMcpRegistration(
          { home, cwd: home },
          {
            action: 'add',
            registration: {
              name: 'local-test',
              transport: 'stdio',
              command: process.execPath,
              args: [script],
            },
          },
        ).publish();
        const run = async (allowed: readonly string[]) => {
          const io = captureIo({});
          const code = await executeLazyCommand(
            'mcp.test',
            { positionals: ['local-test'], options: { allowMcpStdio: allowed } },
            {
              io: io.io,
              global: {
                cwd: home,
                json: true,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          );
          return { code, record: JSON.parse(io.out()) as unknown, err: io.err() };
        };
        const review = await run([]);
        expect(review).toMatchObject({ code: 2, record: { reason: 'stdio_consent_required' } });
        const digest = /v1:[0-9a-f]{64}/u.exec(review.err)?.[0];
        if (digest === undefined) throw new Error('The test did not show the consent digest.');
        const actual = await run([digest]);
        expect(actual, actual.err).toMatchObject({
          code: 0,
          record: {
            status: 'ok',
            discovery: 'complete',
            authentication: 'none',
            tools: 3,
            cached: true,
          },
        });
        const list = async () => {
          const io = captureIo({});
          await executeLazyCommand(
            'mcp.list',
            { positionals: [], options: {} },
            {
              io: io.io,
              global: {
                cwd: home,
                json: true,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          );
          const record: unknown = JSON.parse(io.out());
          return record;
        };
        expect(await list()).toMatchObject({
          registrations: [{ lastCheck: 'complete', attachment: 'detached', tools: 3 }],
        });
        const cache = join(home, '.relavium', 'mcp-cache', 'v1');
        const files = readdirSync(cache);
        expect(files).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/u)]);
        const file = files[0];
        if (file === undefined) throw new Error('No complete discovery record was stored.');
        writeFileSync(join(cache, file), 'invalid fixture bytes');
        expect(await list()).toMatchObject({
          registrations: [{ lastCheck: 'never', attachment: 'detached' }],
        });
        expect(existsSync(join(home, '.relavium', 'mcp-consent.ndjson'))).toBe(false);
      } finally {
        vi.unstubAllEnvs();
        rmSync(home, { recursive: true, force: true });
      }
    });
  },
);

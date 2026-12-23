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
import { displayWidth } from '../render/tui/viewport.js';

import { describe, expect, it, vi } from 'vitest';

import { McpRegistrationCollisionError } from '../config/resolve.js';
import {
  globalConfigPath,
  inspectMcpConfigRevision,
  prepareMcpRegistration,
} from '../config/write.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  mcpRegistrationSelectionNamespace,
  readMcpRegistrationInventory,
  readMcpRegistrations,
} from '../mcp/registrations.js';
import { captureIo } from '../test-support.js';
import type { CommandInput } from './input.js';
import { executeLazyCommand } from './lazy-dispatch.js';

describe.skipIf(process.platform === 'win32')(
  'MCP registration through the actual shell dispatch',
  () => {
    it.each([
      ['http://docs.example/private-path', 'HTTPS'],
      ['https://127.0.0.1/private-path', '--allow-local-endpoint'],
      ['https://169.254.169.254/private-path', 'metadata'],
      ['file:///private-path', 'HTTPS'],
      ['https://user:secret@docs.example/private-path', 'credentials'],
      ['http://user:secret@docs.example/private-path', 'credentials'],
      ['https://user:p%40ss@docs.example/private-path', 'credentials'],
      ['malformed-private-path', 'valid --url'],
    ])(
      'offers a specific credential-free remedy in a rejected HTTP dry-run for %s',
      async (url, repair) => {
        const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-repair-'));
        vi.stubEnv('HOME', home);
        vi.stubEnv('USERPROFILE', home);
        const io = captureIo({});
        try {
          const code = await executeLazyCommand(
            'mcp.add',
            { positionals: ['tools'], options: { transport: 'http', url, dryRun: true } },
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
          expect(code).toBe(2);
          expect(io.err()).toContain(repair);
          expect(io.err()).not.toMatch(
            /docs\.example|private-path|127\.0\.0\.1|169\.254|user:|p%40ss/u,
          );
          expect(existsSync(globalConfigPath(home))).toBe(false);
        } finally {
          vi.unstubAllEnvs();
          rmSync(home, { recursive: true, force: true });
        }
      },
    );

    it.each([
      [
        { transport: 'stdio', command: process.execPath, bearerSecret: 'private' },
        '--bearer-secret',
      ],
      [
        { transport: 'http', url: 'https://docs.example', bearerSecret: 'private', arg: ['a'] },
        '--arg',
      ],
      [
        { transport: 'websocket', url: 'ws://user:secret@localhost:1', allowLocalEndpoint: true },
        'credentials',
      ],
      [
        { transport: 'websocket', url: 'wss://user:secret@localhost:1', allowLocalEndpoint: true },
        'credentials',
      ],
      [
        { transport: 'websocket', url: 'wss://user:p%40ss@localhost:1', allowLocalEndpoint: true },
        'credentials',
      ],
    ] as const)('identifies only the invalid connection field in %j', async (fields, repair) => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-repair-'));
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      const io = captureIo({});
      try {
        expect(
          await executeLazyCommand(
            'mcp.add',
            { positionals: ['tools'], options: { ...fields, dryRun: true } },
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
          ),
        ).toBe(2);
        expect(io.err()).toContain(repair);
        expect(io.err()).not.toMatch(/private|user:|p%40ss|docs\.example/);
      } finally {
        vi.unstubAllEnvs();
        rmSync(home, { recursive: true, force: true });
      }
    });
    it.each([
      [
        {
          transport: 'stdio',
          command: '/bin/echo',
          arg: ['hello'],
          envSecret: ['SERVICE_KEY=sample'],
        },
        { transport: 'http', url: 'https://docs.example/mcp' },
        { clear: ['command', 'args', 'env'] },
        '--clear command --clear args --clear env',
      ],
      [
        { transport: 'http', url: 'https://docs.example/mcp', bearerSecret: 'sample' },
        { transport: 'stdio', command: '/bin/echo' },
        { clear: ['url', 'auth'] },
        '--clear url --clear auth',
      ],
      [
        { transport: 'websocket', url: 'ws://localhost:1234/mcp', allowLocalEndpoint: true },
        { transport: 'stdio', command: '/bin/echo' },
        { clear: ['url', 'local-endpoint'] },
        '--clear url --clear local-endpoint',
      ],
      [
        { transport: 'http', url: 'https://docs.example/mcp', bearerSecret: 'sample' },
        { url: 'malformed' },
        { url: 'https://docs.example/updated' },
        'valid --url',
      ],
      [
        { transport: 'http', url: 'https://docs.example/mcp', bearerSecret: 'sample' },
        { url: 'http://docs.example/mcp' },
        { url: 'https://docs.example/updated' },
        'public HTTPS --url',
      ],
      [
        { transport: 'http', url: 'http://localhost/mcp', allowLocalEndpoint: true },
        { url: 'https://docs.example/mcp', bearerSecret: 'sample' },
        { clear: ['local-endpoint'] },
        '--clear local-endpoint',
      ],
    ] as const)(
      'offers the relevant repair when editing a saved %j registration to %j',
      async (saved, replacement, repair, advice) => {
        const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-clear-'));
        vi.stubEnv('HOME', home);
        vi.stubEnv('USERPROFILE', home);
        const run = async (action: string, options: CommandInput['options']) => {
          const io = captureIo({});
          const code = await executeLazyCommand(
            'mcp.' + action,
            { positionals: ['tools'], options },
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
          return { code, err: io.err() };
        };
        try {
          expect(await run('add', { ...saved, ifRevision: 'absent' })).toMatchObject({ code: 0 });
          const before = readFileSync(globalConfigPath(home), 'utf8');
          const refusal = await run('edit', { ...replacement, dryRun: true });
          expect(refusal.code).toBe(2);
          expect(refusal.err).toContain(advice);
          if ('url' in repair)
            expect(refusal.err).not.toMatch(/--clear|--bearer-secret|named secret/);
          expect(refusal.err).not.toMatch(/Remove --|docs\.example|sample|localhost/);
          expect(await run('edit', { ...replacement, ...repair, dryRun: true })).toMatchObject({
            code: 0,
          });
          expect(readFileSync(globalConfigPath(home), 'utf8')).toBe(before);
        } finally {
          vi.unstubAllEnvs();
          rmSync(home, { recursive: true, force: true });
        }
      },
    );

    it.each(['1', '600000', '0', '600001', '9999999', '2.5', 'private-timing'])(
      'checks both endpoints of the MCP timeout range and rejects invalid values (%s)',
      async (connectTimeoutMs) => {
        const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-timeout-'));
        vi.stubEnv('HOME', home);
        vi.stubEnv('USERPROFILE', home);
        try {
          for (const connection of [
            { transport: 'stdio', command: process.execPath },
            { transport: 'http', url: 'https://docs.example/mcp' },
          ]) {
            const io = captureIo({});
            const code = await executeLazyCommand(
              'mcp.add',
              {
                positionals: ['tools'],
                options: { ...connection, connectTimeoutMs, dryRun: true },
              },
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
            if (connectTimeoutMs === '1' || connectTimeoutMs === '600000') {
              expect(code).toBe(0);
              continue;
            }
            expect(code).toBe(2);
            expect(io.err()).toContain('--connect-timeout-ms to a whole number from 1 to 600000');
            expect(io.err()).not.toMatch(/--command|private-timing|docs\.example/u);
          }
        } finally {
          vi.unstubAllEnvs();
          rmSync(home, { recursive: true, force: true });
        }
      },
    );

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
        const remote = {
          transport: 'websocket',
          url: 'wss://docs.example/private-path',
          dryRun: true,
        };
        const shell = captureIo({});
        expect(
          await executeLazyCommand(
            'mcp.add',
            { positionals: name, options: remote },
            {
              io: shell.io,
              global: {
                cwd,
                json: false,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          ),
        ).toBe(2);
        expect(shell.err()).toMatch(/WebSocket.*local.*Streamable HTTP/u);
        expect(shell.err()).not.toContain('docs.example');
        expect(await run('add', name, remote)).toMatchObject({
          code: 2,
          result: { reason: 'invalid_registration' },
          err: '',
        });
        for (const candidate of [
          { ...remote, url: 'ws://127.0.0.1:15743/mcp', allowLocalEndpoint: true },
          { ...remote, transport: 'http', url: 'https://docs.example/mcp' },
          { ...remote, transport: 'sse', url: 'https://docs.example/sse' },
        ])
          expect(await run('add', name, candidate)).toMatchObject({
            code: 0,
            result: { outcome: 'draft' },
          });
        expect(existsSync(target)).toBe(false);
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
        const conflict = { code: 2, result: { reason: 'revision_conflict', outcome: 'conflict' } };
        expect(await run('add', name, { ...declaration, ifRevision: 'absent' })).toMatchObject(
          conflict,
        );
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
        const removal = { ifRevision: inspectMcpConfigRevision(home), force: true };
        const removed = captureIo({});
        expect(
          await executeLazyCommand(
            'mcp.remove',
            { positionals: name, options: removal },
            {
              io: removed.io,
              global: {
                cwd,
                json: false,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          ),
        ).toBe(0);
        expect(removed.out()).toContain('MCP registration removed.');
        expect(await run('remove', name, removal)).toMatchObject(conflict);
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
        const target = globalConfigPath(home);
        writeFileSync(
          target,
          readFileSync(target, 'utf8').replace('disabled = true', 'disabled = false'),
        );
        const test = await run('test');
        expect(test.code).toBe(2);
        expect(test.err).toContain('named MCP secret references');
      } finally {
        vi.unstubAllEnvs();
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('reports the next bounded MCP list page through shell dispatch', async () => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-list-pages-'));
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      try {
        mkdirSync(join(home, '.relavium'), { mode: 0o700 });
        const rows = Array.from(
          { length: 513 },
          (_, index) =>
            `[[mcp_servers]]\nname = "server-${index}"\ntransport = "http"\nurl = "https://fixture.invalid/mcp"\n`,
        );
        writeFileSync(globalConfigPath(home), rows.join('\n'), { mode: 0o600 });
        for (const width of [80, 100]) {
          const screen = captureIo({ TERM: 'xterm', COLUMNS: String(width), NO_COLOR: '1' });
          const code = await executeLazyCommand(
            'mcp.list',
            { positionals: [], options: {} },
            {
              io: { ...screen.io, stdinIsTty: true, stdoutIsTty: true },
              global: {
                cwd: home,
                json: false,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          );
          expect(code).toBe(0);
          expect(screen.err()).toBe('');
          expect(screen.out()).toContain('Server');
          expect(screen.out()).toContain('server-0');
          expect(screen.out()).toContain('Auto off');
          expect(
            screen
              .out()
              .split('\n')
              .every((line) => displayWidth(line) <= width),
          ).toBe(true);
          expect(screen.out()).toContain('--offset 512');
          expect(screen.out()).not.toContain('https://fixture.invalid');
        }
        const list = async (options: CommandInput['options'] = {}) => {
          const io = captureIo({});
          const code = await executeLazyCommand(
            'mcp.list',
            { positionals: [], options },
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
          return { code, result: JSON.parse(io.out()) as unknown };
        };
        expect(await list()).toMatchObject({
          code: 0,
          result: { offset: 0, nextOffset: 512, total: 513 },
        });
        expect(await list({ offset: '512' })).toMatchObject({
          code: 0,
          result: {
            offset: 512,
            previousOffset: 0,
            total: 513,
            registrations: [{ serverId: 'server-512' }],
          },
        });
        expect(await list({ offset: '1' })).toMatchObject({
          code: 2,
          result: { reason: 'invalid_offset' },
        });
      } finally {
        vi.unstubAllEnvs();
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('uses opaque legacy identifiers only to restrict exact operator registrations', async () => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-legacy-selection-'));
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      try {
        const cwd = join(home, 'project');
        const operatorName = 'operator-' + 'a'.repeat(140);
        const projectName = 'project-' + 'b'.repeat(140);
        const declaration = (name: string) =>
          `[[mcp_servers]]\nname = "${name}"\ntransport = "stdio"\ncommand = "/bin/echo"\n`;
        mkdirSync(join(home, '.relavium'), { mode: 0o700 });
        mkdirSync(join(cwd, '.relavium'), { recursive: true });
        writeFileSync(globalConfigPath(home), declaration(operatorName) + declaration('other'), {
          mode: 0o600,
        });
        const authored = join(cwd, '.relavium', 'project.toml');
        writeFileSync(authored, declaration(projectName));
        const run = async (
          action: string,
          positionals: readonly string[] = [],
          options: CommandInput['options'] = {},
          json = true,
        ) => {
          const io = captureIo({});
          const code = await executeLazyCommand(
            'mcp.' + action,
            { positionals, options },
            {
              io: io.io,
              global: { cwd, json, color: false, configPath: undefined, verbosity: 'normal' },
            },
          );
          expect(io.out() + io.err()).not.toContain(operatorName);
          expect(io.out() + io.err()).not.toContain(projectName);
          return { code, result: json ? (JSON.parse(io.out()) as unknown) : io.out() };
        };
        const token = mcpRegistrationSelectionNamespace(operatorName);
        const projectToken = mcpRegistrationSelectionNamespace(projectName);
        expect(token).toMatch(/^legacy\/[a-f0-9]{64}$/u);
        const list = await run('list');
        expect(list).toMatchObject({
          code: 0,
          result: {
            registrations: [
              { namespace: token, source: 'operator' },
              { serverId: 'other' },
              { namespace: projectToken, source: 'project' },
            ],
          },
        });
        expect((await run('list', [], {}, false)).result).toContain(token);
        for (const action of ['add', 'edit', 'enable'])
          expect(await run(action, [token], { dryRun: true })).toMatchObject({
            code: 2,
            result: { reason: 'invalid_name' },
          });
        expect(await run('disable', [operatorName], { dryRun: true })).toMatchObject({
          code: 2,
          result: { reason: 'invalid_name' },
        });
        expect(await run('remove', [projectToken], { dryRun: true })).toMatchObject({
          code: 2,
          result: { reason: 'registration_unavailable' },
        });
        const disable = await run('disable', [token], { dryRun: true });
        expect(disable).toMatchObject({
          code: 0,
          result: { outcome: 'draft', preview: { namespace: token } },
        });
        const disableRevision = inspectMcpConfigRevision(home);
        expect(await run('disable', [token], { ifRevision: disableRevision })).toMatchObject({
          code: 0,
          result: { outcome: 'committed' },
        });
        expect(readMcpRegistrations({ home, cwd })[0]?.registration.disabled).toBe(true);
        expect(
          await run('remove', [token], { ifRevision: disableRevision, force: true }),
        ).toMatchObject({
          code: 2,
          result: { reason: 'revision_conflict' },
        });
        const removeRevision = inspectMcpConfigRevision(home);
        expect(
          await run('remove', [token], { ifRevision: removeRevision, force: true }),
        ).toMatchObject({
          code: 0,
          result: { outcome: 'committed' },
        });
        expect(
          readMcpRegistrations({ home, cwd }).map(({ registration }) => registration.name),
        ).toEqual(['other', projectName]);
        expect(readFileSync(authored, 'utf8')).toBe(declaration(projectName));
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

    it('allows scoped restrictive shell repair while config execution remains fail-closed', async () => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-collision-'));
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      try {
        const cwd = join(home, 'project');
        mkdirSync(join(home, '.relavium'), { mode: 0o700 });
        mkdirSync(join(cwd, '.relavium'), { recursive: true });
        const rows = ['files', 'search']
          .map(
            (name) =>
              `[[mcp_servers]]\nname = "${name}"\ntransport = "stdio"\ncommand = "/bin/echo"\n`,
          )
          .join('\n');
        const target = globalConfigPath(home);
        const authored = join(cwd, '.relavium', 'project.toml');
        writeFileSync(target, rows, { mode: 0o600 });
        writeFileSync(authored, rows);
        const context = { home, cwd };
        expect(() => readMcpRegistrations(context)).toThrow(McpRegistrationCollisionError);
        const inventory = readMcpRegistrationInventory(context);
        const operator = inventory.entries.find(
          (row) => row.source === 'operator' && row.registration.name === 'files',
        );
        const project = inventory.entries.find(
          (row) => row.source === 'project' && row.registration.name === 'files',
        );
        if (operator === undefined || project === undefined)
          throw new Error('Missing scoped registrations.');
        expect(operator.namespace).not.toBe(project.namespace);
        const run = async (
          action: string,
          positionals: readonly string[] = [],
          options: CommandInput['options'] = {},
        ) => {
          const io = captureIo({});
          const code = await executeLazyCommand(
            'mcp.' + action,
            { positionals, options },
            {
              io: io.io,
              global: { cwd, json: true, color: false, configPath: undefined, verbosity: 'normal' },
            },
          );
          return { code, result: JSON.parse(io.out()) as unknown };
        };
        expect(await run('list')).toMatchObject({
          code: 0,
          result: {
            registrationCollision: true,
            registrations: [
              {
                source: 'operator',
                namespace: operator.namespace,
                registrationCollision: 'blocked',
              },
              { source: 'operator' },
              {
                source: 'project',
                namespace: project.namespace,
                registrationCollision: 'blocked',
              },
              { source: 'project' },
            ],
          },
        });
        expect(await run('remove', [project.namespace], { dryRun: true })).toMatchObject({
          code: 2,
          result: { reason: 'registration_unavailable' },
        });
        expect(
          await run('disable', [operator.namespace], {
            ifRevision: inspectMcpConfigRevision(home),
          }),
        ).toMatchObject({ code: 0, result: { outcome: 'committed' } });
        expect(readFileSync(target, 'utf8')).toContain('disabled = true');
        expect(() => readMcpRegistrations(context)).toThrow(McpRegistrationCollisionError);
        expect(
          await run('remove', [operator.namespace], {
            force: true,
            ifRevision: inspectMcpConfigRevision(home),
          }),
        ).toMatchObject({ code: 0, result: { outcome: 'committed' } });
        expect(() => readMcpRegistrations(context)).toThrow(McpRegistrationCollisionError);
        expect(
          await run('remove', ['search'], {
            force: true,
            ifRevision: inspectMcpConfigRevision(home),
          }),
        ).toMatchObject({ code: 0, result: { outcome: 'committed' } });
        expect(readMcpRegistrations(context).map(({ source }) => source)).toEqual([
          'project',
          'project',
        ]);
        expect(readFileSync(authored, 'utf8')).toBe(rows);
        const duplicates = rows.replace('name = "search"', 'name = "files"');
        writeFileSync(target, duplicates, { mode: 0o600 });
        expect(await run('remove', [operator.namespace], { dryRun: true })).toMatchObject({
          code: 2,
          result: { reason: 'ambiguous_registration' },
        });
        expect(readFileSync(target, 'utf8')).toBe(duplicates);
      } finally {
        vi.unstubAllEnvs();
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
        const live = async (allowed: readonly string[]) => {
          const screen = captureIo({ TERM: 'xterm' });
          const code = await executeLazyCommand(
            'mcp.test',
            { positionals: ['local-test'], options: { allowMcpStdio: allowed } },
            {
              io: { ...screen.io, stdinIsTty: true, stdoutIsTty: true },
              global: {
                cwd: home,
                json: false,
                color: false,
                configPath: undefined,
                verbosity: 'normal',
              },
            },
          );
          return {
            code,
            notices: screen.err().split('Checking tools on the local MCP server...').length - 1,
          };
        };
        expect(await live([])).toEqual({ code: 2, notices: 0 });
        expect(await live([digest])).toEqual({ code: 0, notices: 1 });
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

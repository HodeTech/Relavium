import { Readable } from 'node:stream';
import type { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import { buildProgram } from '../program.js';
import type { ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { CommandInput } from './dispatch.js';
import { COMMAND_DESCRIPTORS } from './descriptors.js';

function capture(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      writeOut: (text) => {
        out.push(text);
      },
      writeErr: (text) => {
        err.push(text);
      },
      writeOutAcknowledged: (text) => {
        out.push(text);
        return Promise.resolve();
      },
      writeErrAcknowledged: (text) => {
        err.push(text);
        return Promise.resolve();
      },
      env: {},
      stdoutIsTty: false,
      stdinIsTty: false,
      stdin: Readable.from([]),
    },
  };
}

type Options = Readonly<Record<string, string | boolean | readonly string[]>>;
interface Case {
  readonly id: string;
  readonly argv: readonly string[];
  readonly positionals: readonly string[];
  readonly options: Options;
}

/** Independent argv/payload examples, not generated from the registry under test. */
const cases: readonly Case[] = [
  {
    id: 'run',
    argv: [
      'run',
      'wf',
      '--input',
      'n=-1',
      'text=a=b',
      '--input',
      'third=c',
      '--secret-inputs-stdin',
      '--allow-mcp-stdio',
      'd1',
      'd2',
      '--allow-mcp-stdio',
      'd3',
    ],
    positionals: ['wf'],
    options: {
      input: ['n=-1', 'text=a=b', 'third=c'],
      secretInputsStdin: true,
      allowMcpStdio: ['d1', 'd2', 'd3'],
    },
  },
  {
    id: 'chat',
    argv: ['chat', '--agent', 'helper'],
    positionals: [],
    options: { agent: 'helper' },
  },
  { id: 'chat', argv: ['chat', '--continue'], positionals: [], options: { continue: true } },
  {
    id: 'chat',
    argv: ['chat', '--managed', 'example'],
    positionals: [],
    options: { managed: 'example' },
  },
  { id: 'update', argv: ['update', '--check'], positionals: [], options: { check: true } },
  {
    id: 'update',
    argv: ['update', '--version=0.4.1'],
    positionals: [],
    options: { version: '0.4.1' },
  },
  {
    id: 'init',
    argv: ['init', '--managed', 'example', '--mount', 'empty-volume', '--revision', 'abcd'],
    positionals: [],
    options: { managed: 'example', mount: 'empty-volume', revision: 'abcd' },
  },
  {
    id: 'chat',
    argv: ['chat', '--no-instructions'],
    positionals: [],
    options: { instructions: false },
  },
  {
    id: 'chat',
    argv: ['chat', '--continue', '--trust-instructions'],
    positionals: [],
    options: { continue: true, trustInstructions: true },
  },
  {
    id: 'chat',
    argv: ['chat', '--model', 'm', '--provider', 'anthropic', '--print', '-'],
    positionals: [],
    options: { model: 'm', provider: 'anthropic', print: '-' },
  },
  {
    id: 'chat',
    argv: ['chat', '-p', 'task', '--mode', 'auto', '--accept-auto-risks', '6'],
    positionals: [],
    options: { print: 'task', mode: 'auto', acceptAutoRisks: '6' },
  },
  { id: 'chat-resume', argv: ['chat-resume', 's1'], positionals: ['s1'], options: {} },
  {
    id: 'chat-resume',
    argv: ['chat', 'resume', 's1', '--no-instructions'],
    positionals: ['s1'],
    options: { instructions: false },
  },
  {
    id: 'chat-resume',
    argv: ['chat', 'resume', 's1', '--trust-instructions'],
    positionals: ['s1'],
    options: { trustInstructions: true },
  },
  { id: 'chat-list', argv: ['chat-list'], positionals: [], options: {} },
  {
    id: 'chat-export',
    argv: ['chat-export', 's1', '--out', 'export.yaml', '--force'],
    positionals: ['s1'],
    options: { out: 'export.yaml', force: true },
  },
  { id: 'create', argv: ['create', '--force'], positionals: [], options: { force: true } },
  {
    id: 'export',
    argv: ['export', 'wf', '--out', 'copy.yaml', '--force'],
    positionals: ['wf'],
    options: { out: 'copy.yaml', force: true },
  },
  {
    id: 'import',
    argv: ['import', 'source.yaml', '--force'],
    positionals: ['source.yaml'],
    options: { force: true },
  },
  {
    id: 'agent.run',
    argv: [
      'agent',
      'run',
      'helper',
      '--input',
      'x=1',
      'y=a=b',
      '--fixture',
      'cassette.json',
      '--allow-mcp-stdio',
      'd1',
      'd2',
    ],
    positionals: ['helper'],
    options: { input: ['x=1', 'y=a=b'], fixture: 'cassette.json', allowMcpStdio: ['d1', 'd2'] },
  },
  {
    id: 'gate',
    argv: [
      'gate',
      'r1',
      '--approve',
      '--reject',
      '--comment',
      'reviewed',
      '--input',
      'payload',
      '--gate',
      'g1',
      '--secret-stdin',
      '--allow-mcp-stdio',
      'd1',
      'd2',
    ],
    positionals: ['r1'],
    options: {
      approve: true,
      reject: true,
      comment: 'reviewed',
      input: 'payload',
      gate: 'g1',
      secretStdin: true,
      allowMcpStdio: ['d1', 'd2'],
    },
  },
  {
    id: 'gate',
    argv: ['gate', '--close-private', 's1'],
    positionals: [],
    options: { closePrivate: 's1' },
  },
  {
    id: 'gate',
    argv: ['gate', 'r1', '--close-private', 's1'],
    positionals: ['r1'],
    options: { closePrivate: 's1' },
  },
  {
    id: 'gate',
    argv: ['gate', 'r1', '--close-tree'],
    positionals: ['r1'],
    options: { closeTree: true },
  },
  {
    id: 'budget.resume',
    argv: [
      'budget',
      'resume',
      'r1',
      '--approve-amount',
      '0',
      '--abort',
      '--gate',
      'b1',
      '--secret-stdin',
      '--allow-mcp-stdio',
      'd1',
      'd2',
    ],
    positionals: ['r1'],
    options: {
      approveAmount: '0',
      abort: true,
      gate: 'b1',
      secretStdin: true,
      allowMcpStdio: ['d1', 'd2'],
    },
  },
  { id: 'gate.list', argv: ['gate', 'list', 'r1'], positionals: ['r1'], options: {} },
  { id: 'list', argv: ['list', '--agents'], positionals: [], options: { agents: true } },
  { id: 'list', argv: ['list', '--runs'], positionals: [], options: { runs: true } },
  { id: 'logs', argv: ['logs', 'r1'], positionals: ['r1'], options: {} },
  {
    id: 'logs',
    argv: ['logs', 'r1', '--follow', '--failed'],
    positionals: ['r1'],
    options: { follow: true, failed: true },
  },
  { id: 'status', argv: ['status'], positionals: [], options: {} },
  { id: 'status', argv: ['status', 'r1'], positionals: ['r1'], options: {} },
  { id: 'models', argv: ['models'], positionals: [], options: {} },
  {
    id: 'chat',
    argv: ['chat', '--provider', 'demo', '--model', 'Lab/Chat', '--route', 'local'],
    positionals: [],
    options: { provider: 'demo', model: 'Lab/Chat', route: 'local' },
  },
  {
    id: 'provider.add',
    argv: [
      'provider',
      'add',
      'demo',
      '--base-url',
      'https://api.example.test/v1',
      '--protocol',
      'openai-chat',
      '--auth-mode',
      'bearer',
    ],
    positionals: ['demo'],
    options: {
      baseUrl: 'https://api.example.test/v1',
      protocol: 'openai-chat',
      authMode: 'bearer',
    },
  },
  {
    id: 'provider.add',
    argv: [
      'provider',
      'add',
      'local-lab',
      '--base-url',
      'http://127.0.0.1:11434/v1',
      '--protocol',
      'openai-chat',
      '--auth-mode',
      'none',
    ],
    positionals: ['local-lab'],
    options: {
      baseUrl: 'http://127.0.0.1:11434/v1',
      protocol: 'openai-chat',
      authMode: 'none',
    },
  },
  {
    id: 'models.alias',
    argv: ['models', 'alias', 'demo/model', '', '--route', 'local'],
    positionals: ['demo/model', ''],
    options: { route: 'local' },
  },
  {
    id: 'models.favorite',
    argv: ['models', 'favorite', 'demo/model', '--remove', '--route', 'local'],
    positionals: ['demo/model'],
    options: { remove: true, route: 'local' },
  },
  {
    id: 'models.hide',
    argv: ['models', 'hide', 'demo/model', '--route', 'local'],
    positionals: ['demo/model'],
    options: { route: 'local' },
  },
  {
    id: 'models.show',
    argv: ['models', 'show', 'demo/model', '--route', 'local'],
    positionals: ['demo/model'],
    options: { route: 'local' },
  },
  {
    id: 'models.default',
    argv: ['models', 'default', 'demo/model', '--scope', 'project', '--route', 'local'],
    positionals: ['demo/model'],
    options: { scope: 'project', route: 'local' },
  },
  {
    id: 'models.add',
    argv: [
      'models',
      'add',
      'demo/model',
      '--context-tokens',
      '2048',
      '--max-output-tokens',
      '256',
      '--streaming',
      '--local-execution',
      '--route',
      'local',
    ],
    positionals: ['demo/model'],
    options: {
      contextTokens: '2048',
      maxOutputTokens: '256',
      streaming: true,
      localExecution: true,
      route: 'local',
    },
  },
  {
    id: 'provider.enable',
    argv: ['provider', 'enable', 'demo'],
    positionals: ['demo'],
    options: {},
  },
  {
    id: 'provider.disable',
    argv: ['provider', 'disable', 'demo', '--force'],
    positionals: ['demo'],
    options: { force: true },
  },
  {
    id: 'provider.remove',
    argv: ['provider', 'remove', 'demo', '--force'],
    positionals: ['demo'],
    options: { force: true },
  },

  { id: 'mcp.list', argv: ['mcp', 'list'], positionals: [], options: {} },
  {
    id: 'mcp.list',
    argv: ['mcp', 'list', '--offset', '512'],
    positionals: [],
    options: { offset: '512' },
  },
  ...(['add', 'edit'] as const).map((action) => ({
    id: 'mcp.' + action,
    argv: [
      'mcp',
      action,
      'fixture',
      '--transport',
      'stdio',
      '--command',
      'example',
      '--arg',
      'arg-1',
      '--env-secret',
      'TOKEN=named',
      '--url',
      'https://example.org/mcp',
      '--bearer-secret',
      'named',
      '--connect-timeout-ms',
      '1000',
      '--allow-local-endpoint',
      '--if-revision',
      'absent',
      '--dry-run',
      ...(action === 'edit' ? ['--clear', 'url'] : []),
    ],
    positionals: ['fixture'],
    options: {
      transport: 'stdio',
      command: 'example',
      arg: ['arg-1'],
      envSecret: ['TOKEN=named'],
      url: 'https://example.org/mcp',
      bearerSecret: 'named',
      connectTimeoutMs: '1000',
      allowLocalEndpoint: true,
      ifRevision: 'absent',
      dryRun: true,
      ...(action === 'edit' ? { clear: ['url'] } : {}),
    },
  })),
  ...(['enable', 'disable', 'remove'] as const).map((action) => ({
    id: 'mcp.' + action,
    argv: [
      'mcp',
      action,
      'fixture',
      '--if-revision',
      'opaque',
      '--dry-run',
      ...(action === 'remove' ? ['--force'] : []),
    ],
    positionals: ['fixture'],
    options: {
      ifRevision: 'opaque',
      dryRun: true,
      ...(action === 'remove' ? { force: true } : {}),
    },
  })),
  {
    id: 'mcp.test',
    argv: ['mcp', 'test', 'fixture', '--allow-mcp-stdio', 'proof'],
    positionals: ['fixture'],
    options: { allowMcpStdio: ['proof'] },
  },
  ...(['set-secret', 'remove-secret'] as const).map((action) => ({
    id: 'mcp.' + action,
    argv: [
      'mcp',
      action,
      'named',
      '--server',
      'fixture',
      '--if-revision',
      'opaque',
      ...(action === 'remove-secret'
        ? ['--scope', 'project', '--force']
        : ['--sse-continuation-path', '/messages']),
    ],
    positionals: ['named'],
    options: {
      server: 'fixture',
      ifRevision: 'opaque',
      ...(action === 'remove-secret'
        ? { scope: 'project', force: true }
        : { sseContinuationPath: '/messages' }),
    },
  })),
  {
    id: 'mcp.attach',
    argv: [
      'mcp',
      'attach',
      'fixture',
      '--scope',
      'project',
      '--tool',
      'mcp_fixture_read',
      '--allow-mcp-stdio',
      'proof',
    ],
    positionals: ['fixture'],
    options: { scope: 'project', tool: ['mcp_fixture_read'], allowMcpStdio: ['proof'] },
  },
  {
    id: 'mcp.detach',
    argv: ['mcp', 'detach', 'fixture', '--scope', 'project', '--if-revision', 'opaque', '--force'],
    positionals: ['fixture'],
    options: { scope: 'project', ifRevision: 'opaque', force: true },
  },
  {
    id: 'mcp.detach',
    argv: [
      'mcp',
      'detach',
      'fixture',
      '--scope',
      'operator',
      '--auto-only',
      '--if-revision',
      'auto-revision',
      '--force',
    ],
    positionals: ['fixture'],
    options: { scope: 'operator', autoOnly: true, ifRevision: 'auto-revision', force: true },
  },
  { id: 'catalog.status', argv: ['catalog', 'status'], positionals: [], options: {} },
  { id: 'catalog.verify', argv: ['catalog', 'verify'], positionals: [], options: {} },
  { id: 'catalog.update', argv: ['catalog', 'update'], positionals: [], options: {} },
  {
    id: 'catalog.import',
    argv: ['catalog', 'import', 'input.json'],
    positionals: ['input.json'],
    options: {},
  },
  {
    id: 'catalog.export',
    argv: ['catalog', 'export', 'output.json'],
    positionals: ['output.json'],
    options: {},
  },
  { id: 'catalog.pin', argv: ['catalog', 'pin', 'digest'], positionals: ['digest'], options: {} },
  { id: 'catalog.unpin', argv: ['catalog', 'unpin'], positionals: [], options: {} },
  { id: 'catalog.diff', argv: ['catalog', 'diff'], positionals: [], options: {} },
  { id: 'catalog.diff', argv: ['catalog', 'diff', 'digest'], positionals: ['digest'], options: {} },
  {
    id: 'models.explain',
    argv: ['models', 'explain', 'Team/Model-1', '--provider', 'example-ai', '--route', 'local'],
    positionals: ['Team/Model-1'],
    options: { provider: 'example-ai', route: 'local' },
  },
  {
    id: 'models.refresh',
    argv: ['models', 'refresh', '--providers', '--catalog'],
    positionals: [],
    options: { providers: true, catalog: true },
  },
  {
    id: 'models.pricing',
    argv: [
      'models',
      'pricing',
      'Lab/Model',
      '--provider',
      'fixture-ai',
      '--route',
      'default',
      '--binding-policy',
      'binding.toml',
      '--rate-file',
      'rating.json',
      '--dry-run',
      '--if-revision',
      '0',
    ],
    positionals: ['Lab/Model'],
    options: {
      provider: 'fixture-ai',
      route: 'default',
      bindingPolicy: 'binding.toml',
      rateFile: 'rating.json',
      dryRun: true,
      ifRevision: '0',
    },
  },
  {
    id: 'models.pricing',
    argv: [
      'models',
      'pricing',
      'm1',
      '--provider',
      'openai',
      '--input',
      '1.25',
      '--output',
      '2.5',
      '--cached',
      '0.25',
      '--image',
      '0.1',
      '--audio',
      '0.2',
      '--video',
      '0.3',
      '--clear',
    ],
    positionals: ['m1'],
    options: {
      provider: 'openai',
      input: '1.25',
      output: '2.5',
      cached: '0.25',
      image: '0.1',
      audio: '0.2',
      video: '0.3',
      clear: true,
    },
  },
  {
    id: 'provider.checks',
    argv: ['provider', 'checks', '--page', '2'],
    positionals: [],
    options: { page: '2' },
  },
  {
    id: 'provider.list',
    argv: ['provider', 'list', '--verify', '--authorize-checks', 'scope'],
    positionals: [],
    options: { verify: true, authorizeChecks: 'scope' },
  },
  {
    id: 'provider.add',
    argv: [
      'provider',
      'add',
      'openai',
      '--base-url',
      'https://proxy.example/v1',
      '--pricing-url',
      'https://prices.example/',
    ],
    positionals: ['openai'],
    options: { baseUrl: 'https://proxy.example/v1', pricingUrl: 'https://prices.example/' },
  },
  {
    id: 'provider.set-key',
    argv: ['provider', 'set-key', 'openai'],
    positionals: ['openai'],
    options: {},
  },
  {
    id: 'provider.set-key',
    argv: ['provider', 'set-key', 'example-ai', '--route', 'eu', '--binding-policy', 'policy.toml'],
    positionals: ['example-ai'],
    options: { route: 'eu', bindingPolicy: 'policy.toml' },
  },
  {
    id: 'media.prune-temporaries',
    argv: ['media', 'prune-temporaries', '--legacy-offline', '--force'],
    positionals: [],
    options: { legacyOffline: true, force: true },
  },
  { id: 'permissions.list', argv: ['permissions', 'list'], positionals: [], options: {} },
  {
    id: 'permissions.revoke',
    argv: ['permissions', 'revoke', '2'],
    positionals: ['2'],
    options: {},
  },
  {
    id: 'permissions.revoke',
    argv: ['permissions', 'revoke', '--all'],
    positionals: [],
    options: { all: true },
  },
  {
    id: 'provider.remove-key',
    argv: ['provider', 'remove-key', 'openai'],
    positionals: ['openai'],
    options: {},
  },
  {
    id: 'provider.remove-key',
    argv: [
      'provider',
      'remove-key',
      'example-ai',
      '--route',
      'eu',
      '--force',
      '--if-draft',
      '2:' + 'a'.repeat(64),
    ],
    positionals: ['example-ai'],
    options: { route: 'eu', force: true, ifDraft: '2:' + 'a'.repeat(64) },
  },
  {
    id: 'provider.test',
    argv: ['provider', 'test', 'openai', '--model', 'cheap'],
    positionals: ['openai'],
    options: { model: 'cheap' },
  },
  {
    id: 'provider.test',
    argv: ['provider', 'test', 'example-ai', '--route', 'local', '--binding-policy', 'policy.toml'],
    positionals: ['example-ai'],
    options: { route: 'local', bindingPolicy: 'policy.toml' },
  },
  {
    id: 'provider.refresh',
    argv: [
      'provider',
      'refresh',
      'example-ai',
      '--route',
      'local',
      '--binding-policy',
      'policy.toml',
    ],
    positionals: ['example-ai'],
    options: { route: 'local', bindingPolicy: 'policy.toml' },
  },
  {
    id: 'provider.probe',
    argv: [
      'provider',
      'probe',
      'example-ai',
      '--route',
      'local',
      '--binding-policy',
      'policy.toml',
      '--model',
      'm1',
    ],
    positionals: ['example-ai'],
    options: { route: 'local', bindingPolicy: 'policy.toml', model: 'm1' },
  },
  {
    id: 'provider.validate',
    argv: ['provider', 'validate', 'example.toml'],
    positionals: ['example.toml'],
    options: {},
  },
  {
    id: 'provider.import',
    argv: ['provider', 'import', 'example.toml'],
    positionals: ['example.toml'],
    options: {},
  },
  {
    id: 'provider.import',
    argv: ['provider', 'import', 'example.toml', '--replace', '1:' + 'a'.repeat(64)],
    positionals: ['example.toml'],
    options: { replace: '1:' + 'a'.repeat(64) },
  },
  {
    id: 'provider.explain',
    argv: ['provider', 'explain', 'example-ai', '--route', 'local'],
    positionals: ['example-ai'],
    options: { route: 'local' },
  },
  {
    id: 'provider.init',
    argv: ['provider', 'init', 'example-ai', '--format', 'yaml', '--output', 'example.yaml'],
    positionals: ['example-ai'],
    options: { format: 'yaml', output: 'example.yaml' },
  },
  {
    id: 'provider.export',
    argv: ['provider', 'export', 'example-ai', '--format', 'toml', '--output', 'example.toml'],
    positionals: ['example-ai'],
    options: { format: 'toml', output: 'example.toml' },
  },
  {
    id: 'provider.rebind',
    argv: [
      'provider',
      'rebind',
      'example-ai',
      '--route',
      'local',
      '--binding-policy',
      'policy.toml',
    ],
    positionals: ['example-ai'],
    options: { route: 'local', bindingPolicy: 'policy.toml' },
  },
];

function walk(command: Command, parent = ''): { path: string; command: Command }[] {
  return command.commands.flatMap((child) => {
    const path = parent === '' ? child.name() : `${parent}.${child.name()}`;
    return [{ path, command: child }, ...walk(child, path)];
  });
}

describe('descriptor-derived real Commander actions (compatibility grammar only)', () => {
  it.each(cases)(
    '$id parses and forwards every present binding and awaits its exit',
    async (testCase) => {
      const { io } = capture();
      const result: { exitCode?: ExitCode } = {};
      const global = {
        json: false,
        color: false,
        cwd: '/test',
        configPath: undefined,
        verbosity: 'normal' as const,
      };
      const execute = vi.fn<(id: string, input: CommandInput, ctx: unknown) => Promise<ExitCode>>(
        () => Promise.resolve(3),
      );
      const context = { io, global, result };
      const program = buildProgram(io, { context, execute });
      await program.parseAsync(['node', 'relavium', ...testCase.argv]);
      expect(execute).toHaveBeenCalledTimes(1);
      const call = execute.mock.calls[0];
      if (call === undefined) throw new Error('missing action callback');
      expect(call[0]).toBe(testCase.id);
      expect(call[1].positionals).toEqual(testCase.positionals);
      expect(
        Object.fromEntries(
          Object.entries(call[1].options).filter(([, value]) => value !== undefined),
        ),
      ).toEqual(testCase.options);
      expect(call[2]).toBe(context);
      expect(result.exitCode).toBe(3);
    },
  );

  it('retains all actual command paths and mandatory/variadic grammar independently of model schema', () => {
    const nodes = walk(buildProgram(capture().io));
    // A command with mutually exclusive options (`list --agents` / `--runs`) or an optional positional needs
    // several cases; its grammar is the union of theirs.
    const ids = [...new Set(cases.map((testCase) => testCase.id))];
    expect(nodes.map((node) => node.path).sort()).toEqual(
      [
        ...ids,
        'agent',
        'budget',
        'catalog',
        'mcp',
        'provider',
        'media',
        'permissions',
        ...COMMAND_DESCRIPTORS.filter(
          (entry) => entry.path[0] === 'chat' && entry.path.length > 1,
        ).map((entry) => entry.path.join('.')),
      ].sort(),
    );
    for (const id of ids) {
      const group = cases.filter((testCase) => testCase.id === id);
      // The case with the most positionals states the full positional grammar.
      const testCase = group.reduce((widest, next) =>
        next.positionals.length > widest.positionals.length ? next : widest,
      );
      const command = nodes.find((node) => node.path === id)?.command;
      if (command === undefined) throw new Error(`missing command ${id}`);
      expect(command.options.map((option) => option.long).sort()).toEqual(
        [
          ...new Set(
            group.flatMap((each) =>
              each.argv
                .filter((token) => token.startsWith('--'))
                .map((token) => token.split('=')[0]),
            ),
          ),
        ].sort(),
      );
      expect(
        command.options.map((option) => [option.attributeName(), option.required]).sort(),
      ).toEqual(
        Object.entries(group.reduce<Options>((all, each) => ({ ...all, ...each.options }), {}))
          .map(([key, value]) => [key, typeof value !== 'boolean'])
          .sort(),
      );
      expect(
        command.registeredArguments.map((arg) => [arg.name(), arg.required, arg.variadic]),
      ).toEqual(
        testCase.positionals.map((_value, index) => {
          const names: Readonly<Record<string, string>> = {
            run: 'workflow',
            'chat-resume': 'sessionId',
            'chat-export': 'sessionId',
            export: 'id',
            import: 'path',
            'agent.run': 'agent',
            gate: 'runId',
            'gate.list': 'runId',
            'budget.resume': 'runId',
            logs: 'runId',
            status: 'runId',
            'models.pricing': 'model',
            'models.explain': 'model',
            'models.alias': 'model',
            'models.favorite': 'model',
            'models.hide': 'model',
            'models.show': 'model',
            'models.default': 'model',
            'models.add': 'model',
            'provider.enable': 'provider',
            'provider.disable': 'provider',
            'provider.remove': 'provider',
            'mcp.add': 'name',
            'mcp.edit': 'name',
            'mcp.enable': 'name',
            'mcp.disable': 'name',
            'mcp.remove': 'name',
            'mcp.test': 'name',
            'mcp.set-secret': 'name',
            'mcp.remove-secret': 'name',
            'mcp.attach': 'name',
            'mcp.detach': 'name',
            'catalog.import': 'file',
            'catalog.export': 'file',
            'catalog.pin': 'generation',
            'catalog.diff': 'generation',
            'provider.add': 'name',
            'provider.set-key': 'name',
            'provider.remove-key': 'name',
            'provider.test': 'name',
            'provider.refresh': 'name',
            'provider.probe': 'name',
            'provider.validate': 'file',
            'provider.import': 'file',
            'provider.explain': 'id',
            'provider.init': 'id',
            'provider.export': 'id',
            'provider.rebind': 'id',
            'permissions.revoke': 'number',
          };
          if (testCase.id === 'models.alias' && index === 1) return ['alias', true, false];
          expect(index).toBe(0);
          return [
            names[testCase.id],
            ![
              'gate',
              'gate.list',
              'status',
              'chat-resume',
              'permissions.revoke',
              'catalog.diff',
            ].includes(testCase.id),
            false,
          ];
        }),
      );
    }
    const options = nodes.flatMap(({ path, command }) =>
      command.options.map((option) => ({
        path,
        binding: option.attributeName(),
        required: option.required,
        optional: option.optional,
        mandatory: option.mandatory,
        variadic: option.variadic,
        negate: option.negate,
        hasDefault: option.defaultValue !== undefined,
      })),
    );
    expect(
      options.filter((option) => option.mandatory).map((option) => [option.path, option.binding]),
    ).toEqual([
      ['models.add', 'contextTokens'],
      ['models.add', 'maxOutputTokens'],
      ['models.pricing', 'provider'],
      ['provider.probe', 'model'],
    ]);
    expect(
      options.filter((option) => option.variadic).map((option) => [option.path, option.binding]),
    ).toEqual([
      ['run', 'input'],
      ['run', 'allowMcpStdio'],
      ['agent.run', 'input'],
      ['agent.run', 'allowMcpStdio'],
      ['gate', 'allowMcpStdio'],
      ['budget.resume', 'allowMcpStdio'],
    ]);
    expect(options.filter((option) => option.optional || option.hasDefault)).toEqual([]);
    expect(
      options.filter((option) => option.negate).map((option) => [option.path, option.binding]),
    ).toEqual([
      ['chat', 'instructions'],
      ['chat.resume', 'instructions'],
      ['chat-resume', 'instructions'],
    ]);
    expect(
      nodes
        .find((node) => node.path === 'gate')
        ?.command.registeredArguments.map((arg) => [arg.name(), arg.required, arg.variadic]),
    ).toEqual([['runId', false, false]]);
    expect(
      nodes
        .find((node) => node.path === 'gate.list')
        ?.command.registeredArguments.map((arg) => [arg.name(), arg.required, arg.variadic]),
    ).toEqual([['runId', false, false]]);
  });

  it.each(
    [
      ['models', 'pricing', 'm1', '--input', '1'],
      ['models', 'add', 'demo/model', '--context-tokens', '2048'],
      ['run'],
      ['logs'],
      ['agent', 'run'],
      ['budget', 'resume'],
      ['run', 'wf', 'extra'],
      ['media', 'prune-temporaries', 'extra'],
      ['permissions', 'list', 'extra'],
      ['chat', '--model', 'm', 'resume', 's1'],
      ['chat', 'resume', 's1', '--model', 'm'],
      ['chat', 'list', '--provider', 'anthropic'],
      ['chat', '-p', 'hello', 'export', 's1'],
      ['chat-resume', 's1', '-p', 'hello'],
      ['chat', '--agent', 'a', '--model', 'm'],
      ['chat', '--continue', '-p', 'hello'],
      ['permissions', 'revoke', '1', '2'],
    ].map((argv) => ({ argv })),
  )(
    'refuses missing required grammar/excess arguments before dispatch: $argv',
    async ({ argv }) => {
      const execute = vi.fn(() => Promise.resolve(0 as const));
      const { io } = capture();
      const program = buildProgram(io, {
        context: {
          io,
          global: {
            json: false,
            color: false,
            cwd: '/test',
            configPath: undefined,
            verbosity: 'normal',
          },
          result: {},
        },
        execute,
      });
      await expect(program.parseAsync(['node', 'relavium', ...argv])).rejects.toBeDefined();
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('refuses list --agents with --runs before any action runs (MVP-1)', async () => {
    const parse = async (argv: readonly string[]): Promise<number> => {
      const { io } = capture();
      const execute = vi.fn(() => Promise.resolve(0 as const));
      const context = {
        io,
        global: {
          json: false,
          color: false,
          cwd: '/test',
          configPath: undefined,
          verbosity: 'normal' as const,
        },
        result: {},
      };
      const program = buildProgram(io, { context, execute });
      program.exitOverride();
      await program.parseAsync(['node', 'relavium', ...argv]).catch(() => undefined);
      return execute.mock.calls.length;
    };
    expect(await parse(['list', '--runs'])).toBe(1);
    expect(await parse(['list', '--agents'])).toBe(1);
    expect(await parse(['list', '--agents', '--runs'])).toBe(0);
  });

  it.each([
    ['list', '--mode', 'auto'],
    ['list', '--accept-auto-risks', '6'],
    ['export', 'x', '--mode', 'auto'],
    ['resume', 'x', '--accept-auto-risks', '6'],
    ['list', '--model', 'm'],
  ])(
    'refuses a chat start option beside the chat subcommand (chat %s %s) before the subcommand runs',
    async (...argv) => {
      const { io } = capture();
      const execute = vi.fn(() => Promise.resolve(0 as const));
      const context = {
        io,
        global: {
          json: false,
          color: false,
          cwd: '/test',
          configPath: undefined,
          verbosity: 'normal' as const,
        },
        result: {},
      };
      const program = buildProgram(io, { context, execute });
      program.exitOverride();
      await expect(program.parseAsync(['node', 'relavium', 'chat', ...argv])).rejects.toMatchObject(
        {
          message: 'Chat start options cannot be combined with a chat subcommand.',
        },
      );
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('dispatches explicit init through its implemented descriptor', async () => {
    const execute = vi.fn(() => Promise.resolve(0 as const));
    const { io } = capture();
    const global = {
      json: false,
      color: false,
      cwd: '/test',
      configPath: undefined,
      verbosity: 'normal' as const,
    };
    const context = { io, global, result: {} };
    await buildProgram(io, { context, execute }).parseAsync(['node', 'relavium', 'init']);
    expect(execute).toHaveBeenCalledWith(
      'init',
      { positionals: [], options: {} },
      expect.anything(),
    );
  });

  it.each(
    [
      ['gate', '--approve'],
      ['gate', 'list'],
    ].map((argv) => ({ argv })),
  )('omits absent optional runId bindings: $argv', async ({ argv }) => {
    const execute = vi.fn<(id: string, input: CommandInput, ctx: unknown) => Promise<ExitCode>>(
      () => Promise.resolve(0),
    );
    const { io } = capture();
    await buildProgram(io, {
      context: {
        io,
        global: {
          json: false,
          color: false,
          cwd: '/test',
          configPath: undefined,
          verbosity: 'normal',
        },
        result: {},
      },
      execute,
    }).parseAsync(['node', 'relavium', ...argv]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[1].positionals).toEqual([]);
    expect(execute.mock.calls[0]?.[0]).toBe(argv[1] === 'list' ? 'gate.list' : 'gate');
  });

  it('refuses a missing executor wiring with fixed infrastructure classification', async () => {
    const { io } = capture();
    const program = buildProgram(io, {
      context: {
        io,
        global: {
          json: false,
          color: false,
          cwd: '/test',
          configPath: undefined,
          verbosity: 'normal',
        },
        result: {},
      },
    });
    await expect(program.parseAsync(['node', 'relavium', 'status'])).rejects.toMatchObject({
      code: 'cli_internal',
      exitCode: 9,
    });
  });
});

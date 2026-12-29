import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFileCatalogSeed } from '../process/file-catalog-seed.js';
import { createCliInvocation } from '../process/invocation.js';
import { COMMAND_DESCRIPTORS } from './descriptors.js';
import type { CommandInput, DispatchCommand, DispatchContext } from './input.js';

// These are route-boundary tests: executors are doubles, not eleven production DB-owner journeys.
const PRICED = [
  'run',
  'create',
  'export',
  'import',
  'chat',
  'chat-resume',
  'agent.run',
  'gate',
  'budget.resume',
  'models',
  'models.refresh',
  'models.pricing',
];
const UNPRICED = [
  'init',
  'chat-list',
  'chat-export',
  'gate.list',
  'list',
  'logs',
  'status',
  'provider.list',
  'provider.add',
  'provider.set-key',
  'provider.remove-key',
  'provider.test',
];
const INPUT: CommandInput = { positionals: ['literal-model-or-file'], options: {} };
let events: string[];
let execute: ReturnType<typeof vi.fn<DispatchCommand>>;
let media: ReturnType<typeof vi.fn>;
let permissionsList: ReturnType<typeof vi.fn>;
let permissionsRevoke: ReturnType<typeof vi.fn>;

function context(seed: () => Promise<void>): DispatchContext {
  return {
    invocation: { ...createCliInvocation(), seedFileCatalogOnce: seed },
    io: {
      writeOut: () => undefined,
      writeErr: () => undefined,
      writeOutAcknowledged: () => Promise.resolve(),
      writeErrAcknowledged: () => Promise.resolve(),
      env: {},
      stdoutIsTty: false,
      stdinIsTty: false,
      stdin: Readable.from([]),
    },
    global: {
      json: false,
      color: false,
      cwd: '/unused',
      configPath: undefined,
      verbosity: 'normal',
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  events = [];
  execute = vi.fn<DispatchCommand>(() => {
    events.push('execute');
    return Promise.resolve(0);
  });
  media = vi.fn(() => Promise.resolve(0));
  vi.doMock('./dispatch.js', () => {
    events.push('import runtime');
    return { executeCommand: execute };
  });
  vi.doMock('./media.js', () => {
    events.push('import media');
    return { pruneTemporariesCommand: media };
  });
  permissionsList = vi.fn(() => Promise.resolve(0));
  permissionsRevoke = vi.fn(() => Promise.resolve(0));
  vi.doMock('./permissions.js', () => {
    events.push('import permissions');
    return {
      permissionsListCommand: permissionsList,
      permissionsRevokeCommand: permissionsRevoke,
    };
  });
});

afterEach(() => {
  vi.doUnmock('./update.js');
  vi.doUnmock('./dispatch.js');
  vi.doUnmock('./media.js');
  vi.doUnmock('./permissions.js');
});

describe('finite lazy route boundary (ADR-0111)', () => {
  it('binds every advertised executor exactly once without importing its runtime', async () => {
    const { LAZY_COMMAND_IDS } = await import('./lazy-dispatch.js');
    const advertised = COMMAND_DESCRIPTORS.flatMap((descriptor) =>
      descriptor.executorId === undefined ? [] : [descriptor.executorId],
    );
    expect(LAZY_COMMAND_IDS).toHaveLength(66);
    expect(new Set(LAZY_COMMAND_IDS).size).toBe(66);
    expect([...LAZY_COMMAND_IDS].sort()).toEqual([...advertised].sort());
    expect([...LAZY_COMMAND_IDS].sort()).toEqual(
      [
        ...PRICED,
        ...UNPRICED,
        'update',
        'mcp.list',
        'mcp.add',
        'mcp.edit',
        'mcp.enable',
        'mcp.disable',
        'mcp.remove',
        'mcp.test',
        'mcp.set-secret',
        'mcp.remove-secret',
        'mcp.attach',
        'mcp.detach',
        'media.prune-temporaries',
        'permissions.list',
        'permissions.revoke',
        'models.explain',
        'models.add',
        'models.alias',
        'models.favorite',
        'models.hide',
        'models.show',
        'models.default',
        'provider.enable',
        'provider.disable',
        'provider.remove',
        'catalog.status',
        'catalog.verify',
        'catalog.update',
        'catalog.import',
        'catalog.export',
        'catalog.pin',
        'catalog.unpin',
        'catalog.diff',
        'provider.validate',
        'provider.import',
        'provider.explain',
        'provider.init',
        'provider.export',
        'provider.rebind',
        'provider.refresh',
        'provider.checks',
        'provider.probe',
      ].sort(),
    );
    expect(events).toEqual([]);
  });

  it.each(PRICED)('%s awaits the seed before importing or executing runtime', async (id) => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    let release: () => void = () => undefined;
    const seed = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          events.push('seed');
          release = resolve;
        }),
    );
    const ctx = context(seed);
    const result = executeLazyCommand(id, INPUT, ctx);
    expect(events).toEqual(['seed']);
    expect(execute).not.toHaveBeenCalled();
    release();
    await expect(result).resolves.toBe(0);
    expect(events).toEqual(['seed', 'import runtime', 'execute']);
    expect(execute).toHaveBeenCalledExactlyOnceWith(id, INPUT, ctx);
  });

  it.each(UNPRICED)('%s forwards input and invocation without seeding', async (id) => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const seed = vi.fn(() => Promise.resolve());
    const ctx = context(seed);
    await expect(executeLazyCommand(id, INPUT, ctx)).resolves.toBe(0);
    expect(seed).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledExactlyOnceWith(id, INPUT, ctx);
  });

  it('forwards update flags to the dedicated lazy executor without a seed or runtime', async () => {
    const updateCommand = vi.fn(() => Promise.resolve(0));
    vi.doMock('./update.js', () => ({ updateCommand }));
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const seed = vi.fn(() => Promise.resolve());
    const ctx = context(seed);
    const input = { positionals: [], options: { check: true } };
    await expect(executeLazyCommand('update', input, ctx)).resolves.toBe(0);
    expect(updateCommand).toHaveBeenCalledExactlyOnceWith(input, ctx);
    expect(seed).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it.each(['cassette.json', ''])(
    'agent fixture string %j skips the external file seed',
    async (fixture) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const seed = vi.fn(() => Promise.resolve());
      await executeLazyCommand('agent.run', { ...INPUT, options: { fixture } }, context(seed));
      expect(seed).not.toHaveBeenCalled();
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it.each([true, false, ['cassette.json'], undefined])(
    'non-string fixture %j does not bypass seeding',
    async (fixture) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const seed = vi.fn(() => Promise.resolve());
      await executeLazyCommand('agent.run', { ...INPUT, options: { fixture } }, context(seed));
      expect(seed).toHaveBeenCalledTimes(1);
    },
  );

  it('two priced routes sharing an invocation cannot reseed after the first runtime', async () => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const load = vi.fn(() => {
      events.push('file');
    });
    const ctx = context(createFileCatalogSeed(load));
    await executeLazyCommand('chat', INPUT, ctx);
    await executeLazyCommand('chat-resume', INPUT, ctx);
    expect(load).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['file', 'import runtime', 'execute', 'execute']);
    expect(execute.mock.calls.every((call) => call[2].invocation === ctx.invocation)).toBe(true);
  });

  it.each(['../dispatch.js', 'constructor', 'toString', 'unknown'])(
    'rejects unknown id %s before seed or import',
    async (id) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const seed = vi.fn(() => Promise.resolve());
      await expect(executeLazyCommand(id, INPUT, context(seed))).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
      expect(seed).not.toHaveBeenCalled();
      expect(events).toEqual([]);
    },
  );

  it.each(['run', 'models', 'provider.list', 'media.prune-temporaries', 'update'])(
    '%s refuses unsupported FS grants before seed or import',
    async (id) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const seed = vi.fn(() => Promise.resolve());
      const ctx = context(seed);
      await expect(
        executeLazyCommand(id, INPUT, {
          ...ctx,
          global: { ...ctx.global, allowFsRoots: ['/admitted-but-unsupported'] },
        }),
      ).rejects.toMatchObject({ code: 'invalid_invocation' });
      expect(seed).not.toHaveBeenCalled();
      expect(events).toEqual([]);
    },
  );

  it('valid media maintenance imports only media and never seeds', async () => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const seed = vi.fn(() => Promise.resolve());
    const ctx = context(seed);
    await executeLazyCommand(
      'media.prune-temporaries',
      {
        positionals: [],
        options: { legacyOffline: true, force: true },
      },
      ctx,
    );
    expect(events).toEqual(['import media']);
    expect(media).toHaveBeenCalledExactlyOnceWith({ legacyOffline: true, force: true }, ctx);
    expect(seed).not.toHaveBeenCalled();
  });

  it.each([
    { positionals: [], options: {} },
    { positionals: [], options: { legacyOffline: true } },
    { positionals: [], options: { legacyOffline: 'true', force: true } },
    { positionals: ['unexpected'], options: { legacyOffline: true, force: true } },
  ])('invalid media maintenance refuses before any runtime import: %j', async (input) => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const seed = vi.fn(() => Promise.resolve());
    await expect(
      executeLazyCommand('media.prune-temporaries', input, context(seed)),
    ).rejects.toMatchObject({ code: 'invalid_invocation' });
    expect(events).toEqual([]);
    expect(seed).not.toHaveBeenCalled();
  });
});

describe('the permissions routes (ADR-0118 §2)', () => {
  it('list imports only permissions, never seeds, and runs the LIST core with the context', async () => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const seed = vi.fn(() => Promise.resolve());
    const ctx = context(seed);
    await executeLazyCommand('permissions.list', { positionals: [], options: {} }, ctx);
    expect(events).toEqual(['import permissions']);
    expect(permissionsList).toHaveBeenCalledExactlyOnceWith(ctx);
    expect(permissionsRevoke).not.toHaveBeenCalled();
    expect(seed).not.toHaveBeenCalled();
  });

  it.each([
    { input: { positionals: ['3'], options: {} }, args: { all: false, index: 3 } },
    { input: { positionals: [], options: { all: true } }, args: { all: true } },
  ])('revoke passes the PARSED arguments, never a fixed "all": %j', async ({ input, args }) => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const ctx = context(() => Promise.resolve());
    await executeLazyCommand('permissions.revoke', input, ctx);
    expect(events).toEqual(['import permissions']);
    expect(permissionsRevoke).toHaveBeenCalledExactlyOnceWith(args, ctx);
    expect(permissionsList).not.toHaveBeenCalled();
  });

  it.each([
    { positionals: [], options: {} },
    { positionals: ['1'], options: { all: true } },
    { positionals: ['1', '2'], options: {} },
    { positionals: ['0'], options: {} },
    { positionals: ['npm'], options: {} },
  ])('revoke refuses invalid arguments before the module is even imported: %j', async (input) => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    await expect(
      executeLazyCommand(
        'permissions.revoke',
        input,
        context(() => Promise.resolve()),
      ),
    ).rejects.toMatchObject({ code: 'invalid_invocation' });
    expect(events).toEqual([]);
    expect(permissionsRevoke).not.toHaveBeenCalled();
  });

  it.each(['permissions.list', 'permissions.revoke'])(
    '%s runs nothing once the invocation is terminating',
    async (id) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const ctx = context(() => Promise.resolve());
      const invocation = ctx.invocation;
      if (invocation === undefined) throw new Error('the test context carries an invocation');
      const terminating = {
        ...ctx,
        invocation: {
          ...invocation,
          registry: { ...invocation.registry, termination: { kind: 'signal' } },
        },
      } as unknown as DispatchContext;
      await expect(
        executeLazyCommand(id, { positionals: ['1'], options: {} }, terminating),
      ).resolves.toBe(0);
      expect(permissionsList).not.toHaveBeenCalled();
      expect(permissionsRevoke).not.toHaveBeenCalled();
    },
  );

  it.each(['permissions.list', 'permissions.revoke'])(
    '%s refuses --allow-fs-root: it applies only to Home and chat',
    async (id) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const ctx = context(() => Promise.resolve());
      await expect(
        executeLazyCommand(
          id,
          { positionals: ['1'], options: {} },
          {
            ...ctx,
            global: { ...ctx.global, allowFsRoots: ['/x'] },
          },
        ),
      ).rejects.toMatchObject({ code: 'invalid_invocation' });
      expect(events).toEqual([]);
    },
  );
});

describe('screen admission before loading the chat runtime', () => {
  it.each(['chat', 'chat-resume'])('pins the terminal before preparing %s', async (id) => {
    const { executeLazyCommand } = await import('./lazy-dispatch.js');
    const env = { TERM: 'xterm-direct', LC_ALL: 'C' };
    const ctx = context(() => Promise.resolve());
    const prepareRenderer = vi.fn(() => {
      env.TERM = 'dumb';
      return Promise.resolve();
    });
    const io = { ...ctx.io, env, stdoutIsTty: true, stdinIsTty: true, prepareRenderer };
    expect(await executeLazyCommand(id, INPUT, { ...ctx, io })).toBe(0);
    expect(prepareRenderer).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[2].global.terminal).toEqual({
      cursor: true,
      unicode: false,
      trueColor: true,
    });
  });

  it.each(['print', 'stdin', 'stdout', 'CI', 'json'])(
    'leaves %s on the scripted driver without an advisory',
    async (mode) => {
      const { executeLazyCommand } = await import('./lazy-dispatch.js');
      const ctx = context(() => Promise.resolve());
      const io = {
        ...ctx.io,
        env: { TERM: 'dumb', CI: mode === 'CI' ? 'true' : '' },
        stdoutIsTty: mode !== 'stdout',
        stdinIsTty: mode !== 'stdin',
        prepareRenderer: vi.fn(() => Promise.resolve()),
        writeErr: vi.fn(),
        writeOut: vi.fn(),
      };
      const global = { ...ctx.global, json: mode === 'json', color: true };
      const options = mode === 'print' ? { print: 'hello' } : {};
      expect(
        await executeLazyCommand('chat', { positionals: [], options }, { ...ctx, io, global }),
      ).toBe(0);
      expect(execute.mock.calls[0]?.[2].global).toBe(global);
      expect(io.writeOut).not.toHaveBeenCalled();
      expect(io.writeErr).not.toHaveBeenCalled();
      expect(io.prepareRenderer).not.toHaveBeenCalled();
    },
  );
});

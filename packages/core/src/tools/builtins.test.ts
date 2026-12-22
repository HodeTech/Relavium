import { INLINE_MEDIA_CEILING, compileJsonSchemaToZod } from '@relavium/shared';
import type { Scope } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { createAbortController } from '../engine/execution-host.js';
import { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './builtins.js';
import { ToolArgsInvalidError, ToolPolicyError, ToolUnavailableError } from './errors.js';
import { takeMediaAttachment } from './media-attachment.js';
import type { MediaReadAccess, ToolDef, ToolDispatchContext, ToolHost } from './types.js';
import { unwiredEffectJournal } from '@relavium/shared';

function tool(id: string): ToolDef {
  const found = BUILTIN_TOOLS.find((candidate) => candidate.id === id);
  if (found === undefined) {
    throw new Error(`no built-in tool: ${id}`);
  }
  return found;
}

function fullHost(): ToolHost {
  return {
    fs: {
      readFile: (path) =>
        Promise.resolve({
          content: `c:${path}`,
          mimeType: 'text/plain',
          sizeBytes: 1,
          lastModified: 't',
        }),
      writeFile: (path, data) => Promise.resolve({ path, bytesWritten: data.length }),
      listDirectory: () =>
        Promise.resolve({
          entries: [{ name: 'a', type: 'file', sizeBytes: 1, lastModified: 't' }],
        }),
    },
    process: {
      spawn: () => Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    },
    git: {
      inspect: () => Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    },
    egress: { fetch: () => Promise.resolve({ status: 200, headers: {}, body: '{}' }) },
    os: { readClipboard: () => Promise.resolve('clip'), notify: () => Promise.resolve() },
    mcp: { call: () => Promise.resolve({ ok: true }) },
    outputStore: {
      spill: (text) => Promise.resolve({ ref: 'spill://1', byteLength: text.length }),
    },
  };
}

const ctx: ToolDispatchContext = {
  nodeId: 'n',
  grantedToolIds: new Set(BUILTIN_TOOL_IDS),
  config: {},
  toolPolicy: {},
  fsScope: 'sandboxed',
  gateApproved: true,
  // No effects are dispatched here, so the journal is deliberately the LOUD unwired one: a silent
  // no-op would make a real wiring mistake look exactly like a fixture that never had effects.
  effects: unwiredEffectJournal(),
  effectSlot: 0,
};

// `requireX` throws synchronously inside the dispatch arrow (the registry catches it in its
// `try { await dispatch() }`), so a thunk-wrapper is needed to surface it as a rejection in tests.
async function rejection(thunk: () => unknown): Promise<unknown> {
  try {
    await thunk();
  } catch (error) {
    return error;
  }
  throw new Error('expected the dispatch to fail, but it succeeded');
}

interface ToolCase {
  readonly id: string;
  readonly args: unknown;
  readonly cap?: string;
}

// One representative valid call per tool (covers each dispatch arrow + its `?? []`/`?? {}` branches).
const CASES: readonly ToolCase[] = [
  { id: 'read_file', args: { path: 'a', glob: true }, cap: 'fs' },
  {
    id: 'write_file',
    args: { path: 'a', content: 'x', append: true, createDirs: true },
    cap: 'fs',
  },
  { id: 'list_directory', args: { path: 'a', recursive: true, glob: '*.ts' }, cap: 'fs' },
  {
    id: 'run_command',
    args: { command: 'ls', args: ['-l'], cwd: '/w', timeoutMs: 5, env: { X: '1' } },
    cap: 'process',
  },
  { id: 'git_status', args: { command: 'log', args: ['--oneline'] }, cap: 'git' },
  { id: 'git_inspect', args: { op: 'show', rev: 'HEAD~1', paths: ['src/a.ts'] }, cap: 'git' },
  { id: 'git_commit', args: { message: 'm', files: ['a.ts'] }, cap: 'process' },
  {
    id: 'http_request',
    args: { method: 'POST', url: 'https://x', headers: { a: 'b' }, body: '{}' },
    cap: 'egress',
  },
  {
    id: 'web_search',
    args: { query: 'q', endpoint: 'https://s', credentialRef: 'r' },
    cap: 'egress',
  },
  { id: 'mcp_call', args: { server: 's', tool: 't', args: { a: 1 } }, cap: 'mcp' },
  { id: 'read_clipboard', args: {}, cap: 'os' },
  { id: 'notify', args: { title: 't', body: 'b' }, cap: 'os' },
];

describe('built-in catalog', () => {
  it.each([
    { id: 'git_commit', valid: { message: 'commit' }, empty: { message: '' } },
    {
      id: 'git_commit',
      valid: { message: 'commit', files: ['a.ts'] },
      empty: { message: 'commit', files: [''] },
    },
    { id: 'web_search', valid: { query: 'search' }, empty: { query: '' } },
    { id: 'notify', valid: { title: 'notice', body: '' }, empty: { title: '', body: '' } },
  ])('advertises $id nonempty strings in the model-facing validator', ({ id, valid, empty }) => {
    const compiled = compileJsonSchemaToZod(
      tool(id).llmVisibleParams,
      {
        maxDepth: 16,
        maxNodes: 2000,
        maxEnumMembers: 1000,
        maxProperties: 500,
        maxStringBytes: 65536,
        maxPropertyNameBytes: 256,
      },
      'strict',
    );
    if (!compiled.ok) throw new Error(`builtin schema refused: ${compiled.reason}`);
    expect(compiled.schema.safeParse(valid).success).toBe(true);
    expect(compiled.schema.safeParse(empty).success).toBe(false);
  });
  it('registers 34 unique built-ins, all sourced "builtin"', () => {
    expect(BUILTIN_TOOLS).toHaveLength(34);
    expect(new Set(BUILTIN_TOOL_IDS).size).toBe(34);
    expect(BUILTIN_TOOLS.every((candidate) => candidate.source === 'builtin')).toBe(true);
  });

  it('never exposes a config-only param in the LLM-visible schema', () => {
    for (const candidate of BUILTIN_TOOLS) {
      const props = (candidate.llmVisibleParams['properties'] ?? {}) as Record<string, unknown>;
      for (const configOnly of candidate.configOnlyParams ?? []) {
        expect(props).not.toHaveProperty(configOnly);
      }
    }
  });
});

describe('built-in dispatch', () => {
  it('preserves structural cancellation when releasing the checked file also fails', async () => {
    const target = tool('delete_file');
    const fs = fullHost().fs;
    if (!fs || !target.prepare) throw new Error('missing structural fixture');
    const controller = createAbortController();
    const release = vi.fn(() => Promise.reject(new Error('private release detail')));
    const checkedHost: ToolHost = {
      fs: {
        ...fs,
        prepareStructural: () => {
          controller.abort();
          return Promise.resolve({
            preview: { kind: 'operation' as const, fields: [] },
            removedText: 'before',
            coverage: { state: 'covered' as const },
            targets: ['notes.txt'],
            release,
            execute: () => Promise.reject(new Error('unexpected execution')),
          });
        },
      },
    };
    await expect(
      target.prepare(target.parseArgs({ path: 'notes.txt' }), checkedHost, {
        ...ctx,
        signal: controller.signal,
        approval: { confirm: () => Promise.reject(new Error('unexpected review')) },
      }),
    ).rejects.toMatchObject({ name: 'ToolCancelledError' });
    expect(release).toHaveBeenCalledOnce();
  });

  it('binds folder creation to the prepared host plan and append to the parsed write', async () => {
    const target = tool('write_file');
    const fs = fullHost().fs;
    if (fs === undefined) throw new Error('missing fixture');
    for (const foldersToCreate of [0, 2]) {
      const args = target.parseArgs({
        path: 'a/b/c',
        content: 'text',
        append: true,
        createDirs: true,
      });
      const prepared = await target.prepare?.(
        args,
        {
          fs: {
            ...fs,
            prepareWrite: (request) =>
              Promise.resolve({
                path: request.path,
                foldersToCreate,
                before: null,
                after: 'text',
                execute: () => fs.writeFile(request.path, 'text', {}),
                release: () => undefined,
              }),
          },
        },
        ctx,
      );
      expect(prepared?.preview.append).toBe(true);
      expect(prepared?.preview.foldersToCreate).toBe(foldersToCreate === 0 ? undefined : 2);
      await prepared?.release();
    }
  });

  it.each(CASES)('$id dispatches through the host capability', async ({ id, args }) => {
    const target = tool(id);
    const host = fullHost();
    const fs = host.fs;
    const preparedHost: ToolHost =
      fs === undefined
        ? host
        : {
            ...host,
            fs: {
              ...fs,
              prepareWrite: async (request) => {
                await Promise.resolve();
                return {
                  path: request.path,
                  before: null,
                  after: request.kind === 'write' ? request.content : request.newString,
                  execute: () =>
                    fs.writeFile(
                      request.path,
                      request.kind === 'write' ? request.content : request.newString,
                      {},
                    ),
                  release: () => undefined,
                };
              },
            },
          };
    const prepared = await target.prepare?.(target.parseArgs(args), preparedHost, ctx);
    const result =
      prepared === undefined
        ? await target.dispatch(target.parseArgs(args), preparedHost, ctx)
        : await prepared.dispatch(ctx);
    await prepared?.release();
    expect(result).toBeDefined();
  });

  it.each(
    CASES.filter((toolCase): toolCase is ToolCase & { cap: string } => toolCase.cap !== undefined),
  )(
    '$id fails with a typed ToolUnavailableError when the $cap capability is absent',
    async ({ id, args, cap }) => {
      const target = tool(id);
      const err = await rejection(() =>
        target.prepare === undefined
          ? target.dispatch(target.parseArgs(args), {}, ctx)
          : target.prepare(target.parseArgs(args), {}, ctx),
      );
      expect(err).toBeInstanceOf(ToolUnavailableError);
      expect(err).toMatchObject({ capability: cap });
    },
  );

  it('invoke_agent delegates to ctx.invokeAgent and fails typed without it', async () => {
    const target = tool('invoke_agent');
    const out = await target.dispatch(
      target.parseArgs({ nodeId: 'n2', input: 1 }),
      {},
      {
        ...ctx,
        invokeAgent: (nodeId) => Promise.resolve({ ranNode: nodeId }),
      },
    );
    expect(out).toEqual({ ranNode: 'n2' });
    const err = await rejection(() => target.dispatch(target.parseArgs({ nodeId: 'n2' }), {}, ctx));
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('pages only selected workflow names and distinguishes an empty page from an unavailable source', async () => {
    const target = tool('list_workflows');
    const read = (listWorkflows: NonNullable<typeof ctx.listWorkflows>, page?: number) =>
      target.dispatch(
        target.parseArgs(page === undefined ? {} : { page }),
        {},
        { ...ctx, listWorkflows },
      );
    const names = Array.from({ length: 9 }, (_, i) => 'name-' + String(i));
    expect(await read(() => Promise.resolve([...names].reverse()))).toEqual({
      status: 'ok',
      names: names.slice(0, 8),
      nextPage: 2,
    });
    expect(await read(() => Promise.resolve(names), 2)).toEqual({
      status: 'ok',
      names: names.slice(8),
    });
    expect(await read(() => Promise.resolve([]))).toEqual({ status: 'ok', names: [] });
    expect(await read(() => Promise.resolve(undefined))).toEqual({ status: 'unavailable' });
    expect(await read(() => Promise.reject(new Error('private path')))).toEqual({
      status: 'unavailable',
    });
    expect(await read(() => Promise.resolve(['a/private.yaml']))).toEqual({
      status: 'unavailable',
    });
    expect(
      await read(() => Promise.resolve(Array.from({ length: 33 }, (_, i) => String(i)))),
    ).toEqual({
      status: 'unavailable',
    });
    for (const bad of [{ page: 0 }, { page: 5 }, { page: 1.5 }, { slug: 'guess' }])
      expect(() => target.parseArgs(bad)).toThrow();
    expect(await rejection(() => target.dispatch(target.parseArgs({}), {}, ctx))).toBeInstanceOf(
      ToolUnavailableError,
    );
  });

  it('list_agents delegates to ctx.listAgents and fails typed without it', async () => {
    const target = tool('list_agents');
    const out = await target.dispatch(
      target.parseArgs({}),
      {},
      {
        ...ctx,
        listAgents: () =>
          Promise.resolve([{ id: 'reviewer', name: 'Reviewer', tools: ['read_file'] }]),
      },
    );
    expect(out).toEqual([{ id: 'reviewer', name: 'Reviewer', tools: ['read_file'] }]);
    const err = await rejection(() => target.dispatch(target.parseArgs({}), {}, ctx));
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('distinguishes an unreadable catalog from a successful empty catalog', async () => {
    const target = tool('list_agents');
    const empty = await target.dispatch(
      target.parseArgs({}),
      {},
      {
        ...ctx,
        listAgents: () => Promise.resolve([]),
      },
    );
    expect(empty).toEqual([]);
    const refused = await target.dispatch(
      target.parseArgs({}),
      {},
      {
        ...ctx,
        listAgents: () => Promise.reject(new Error('PRIVATE catalog error')),
      },
    );
    expect(refused).toEqual({ status: 'refused', reason: 'The agent catalog could not be read.' });
  });

  it('delegate_task forwards the bounded spec and fails typed without a delegate', async () => {
    const target = tool('delegate_task');
    const spec = { name: 'Reviewer', task: 'Review the diff' };
    const out = await target.dispatch(
      target.parseArgs(spec),
      {},
      {
        ...ctx,
        delegateTask: (input) => Promise.resolve({ status: 'refused', reason: input.name }),
      },
    );
    expect(out).toEqual({ status: 'refused', reason: 'Reviewer' });
    const err = await rejection(() => target.dispatch(target.parseArgs(spec), {}, ctx));
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('delegation_status forwards ids and a bounded wait, and fails typed without a delegate', async () => {
    const target = tool('delegation_status');
    const out = await target.dispatch(
      target.parseArgs({ ids: ['w1'], wait_ms: 10 }),
      {},
      {
        ...ctx,
        delegationStatus: (ids, waitMs) =>
          Promise.resolve([{ status: 'refused', reason: `${ids?.join(',')}:${String(waitMs)}` }]),
      },
    );
    expect(out).toEqual([{ status: 'refused', reason: 'w1:10' }]);
    const err = await rejection(() => target.dispatch(target.parseArgs({}), {}, ctx));
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('delegation_control forwards a follow-up or stop, and fails typed without a delegate', async () => {
    const target = tool('delegation_control');
    const out = await target.dispatch(
      target.parseArgs({ action: 'stop', id: 'w1' }),
      {},
      {
        ...ctx,
        delegationControl: (control) =>
          Promise.resolve({ status: 'refused', reason: control.action }),
      },
    );
    expect(out).toEqual({ status: 'refused', reason: 'stop' });
    const err = await rejection(() =>
      target.dispatch(target.parseArgs({ action: 'stop', id: 'w1' }), {}, ctx),
    );
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('save_agent forwards an explicit destination and fails typed without a delegate', async () => {
    const target = tool('save_agent');
    const out = await target.dispatch(
      target.parseArgs({ id: 'w1', destination: 'project' }),
      {},
      {
        ...ctx,
        saveAgent: (id, destination) =>
          Promise.resolve({ status: 'saved', destination, path: `${id}.agent.yaml` }),
      },
    );
    expect(out).toEqual({
      status: 'saved',
      destination: 'project',
      path: 'w1.agent.yaml',
    });
    const err = await rejection(() =>
      target.dispatch(target.parseArgs({ id: 'w1', destination: 'project' }), {}, ctx),
    );
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('author_workflow forwards its YAML, signal and slug and fails typed without a delegate', async () => {
    const target = tool('author_workflow');
    const args = target.parseArgs({ slug: 'review', yaml: 'schema_version: "1.0"\n' });
    // The protected destination and the native-write effect tier must be on the tool itself; the approval
    // classifier reads the target, and the effect journal reads the tier.
    expect(target.policyTarget?.(args)).toEqual({
      path: '.relavium/workflows/review.relavium.yaml',
    });
    expect(target.effect?.(args)).toBe(3);
    const seen: unknown[] = [];
    const out = await target.dispatch(
      target.parseArgs({ slug: 'review', yaml: 'schema_version: "1.0"\n' }),
      {},
      {
        ...ctx,
        authorWorkflow: (request, signal) => {
          seen.push(request, signal);
          return Promise.resolve({
            status: 'saved',
            slug: request.slug,
            path: '.relavium/workflows/review.relavium.yaml',
            display: '.relavium/workflows/review.relavium.yaml',
            note: 'Saved.',
          });
        },
      },
    );
    expect(out).toMatchObject({ status: 'saved', slug: 'review' });
    expect(seen[0]).toEqual({ slug: 'review', yaml: 'schema_version: "1.0"\n' });
    const err = await rejection(() =>
      target.dispatch(
        target.parseArgs({ slug: 'review', yaml: 'schema_version: "1.0"\n' }),
        {},
        ctx,
      ),
    );
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('run_workflow forwards only the slug and fails typed without a delegate', async () => {
    const target = tool('run_workflow');
    const out = await target.dispatch(
      target.parseArgs({ workflow: 'review' }),
      {},
      {
        ...ctx,
        runWorkflow: (request) => {
          if (!('workflow' in request)) throw new Error('expected a saved request');
          return Promise.resolve({
            status: 'queued',
            workflow: request.workflow,
            note: 'Queued.',
          });
        },
      },
    );
    expect(out).toEqual({ status: 'queued', workflow: 'review', note: 'Queued.' });
    const err = await rejection(() =>
      target.dispatch(target.parseArgs({ workflow: 'review' }), {}, ctx),
    );
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('run_workflow forwards inline YAML and inputs, and refuses both or neither', async () => {
    const target = tool('run_workflow');
    const seen: unknown[] = [];
    const out = await target.dispatch(
      target.parseArgs({ yaml: 'schema_version: "1.0"\n', inputs: { topic: 'x' } }),
      {},
      {
        ...ctx,
        runWorkflow: (request) => {
          seen.push(request);
          return Promise.resolve({ status: 'refused', reason: 'test' });
        },
      },
    );
    expect(out).toEqual({ status: 'refused', reason: 'test' });
    expect(seen[0]).toEqual({ yaml: 'schema_version: "1.0"\n', inputs: { topic: 'x' } });
    expect(() => target.parseArgs({ yaml: 'x', workflow: 'review' })).toThrow();
    expect(() => target.parseArgs({})).toThrow();
  });

  it('notify acknowledges delivery', async () => {
    const target = tool('notify');
    expect(
      await target.dispatch(target.parseArgs({ title: 't', body: 'b' }), fullHost(), ctx),
    ).toEqual({ delivered: true });
  });
});

/** A ToolHost whose egress records each fetch's url + credentialRef — for the web_search url tests. */
function captureFetch(): {
  host: ToolHost;
  calls: Array<{ url: string; credentialRef: string | undefined }>;
} {
  const calls: Array<{ url: string; credentialRef: string | undefined }> = [];
  const host: ToolHost = {
    egress: {
      fetch: (request) => {
        calls.push({ url: request.url, credentialRef: request.credentialRef });
        return Promise.resolve({ status: 200, headers: {}, body: '{}' });
      },
    },
  };
  return { host, calls };
}

describe('web_search url construction + endpoint validation', () => {
  it('appends `?q=` when the endpoint has no query string', async () => {
    const target = tool('web_search');
    const { host, calls } = captureFetch();
    await target.dispatch(
      target.parseArgs({ query: 'a b', endpoint: 'https://s.example/search' }),
      host,
      ctx,
    );
    expect(calls[0]?.url).toBe('https://s.example/search?q=a%20b');
  });

  it('uses `&` (not a double `?`) when the endpoint already has a query string', async () => {
    const target = tool('web_search');
    const { host, calls } = captureFetch();
    await target.dispatch(
      target.parseArgs({ query: 'q', endpoint: 'https://s.example/search?engine=foo' }),
      host,
      ctx,
    );
    expect(calls[0]?.url).toBe('https://s.example/search?engine=foo&q=q');
  });

  it('threads a validated maxResults into the url, encoded', async () => {
    const target = tool('web_search');
    const { host, calls } = captureFetch();
    await target.dispatch(
      target.parseArgs({ query: 'q', maxResults: 5, endpoint: 'https://s.example/search' }),
      host,
      ctx,
    );
    expect(calls[0]?.url).toBe('https://s.example/search?q=q&maxResults=5');
  });

  it('rejects a missing endpoint at parse time (config-only, required)', () => {
    expect(() => tool('web_search').parseArgs({ query: 'q' })).toThrow();
  });

  it('rejects a non-HTTPS endpoint and never forwards the credentialRef', async () => {
    const target = tool('web_search');
    const { host, calls } = captureFetch();
    const err = await rejection(() =>
      target.dispatch(
        target.parseArgs({ query: 'q', endpoint: 'http://s.example', credentialRef: 'r' }),
        host,
        ctx,
      ),
    );
    expect(err).toBeInstanceOf(ToolArgsInvalidError);
    expect(err).toMatchObject({ fields: ['endpoint'] });
    expect(calls).toHaveLength(0); // no egress, so no credentialRef leaked to the host
  });

  it('rejects a non-absolute endpoint with a typed args error', async () => {
    const target = tool('web_search');
    const { host, calls } = captureFetch();
    const err = await rejection(() =>
      target.dispatch(
        target.parseArgs({ query: 'q', endpoint: '/relative/path', credentialRef: 'r' }),
        host,
        ctx,
      ),
    );
    expect(err).toBeInstanceOf(ToolArgsInvalidError);
    expect(calls).toHaveLength(0);
  });
});

describe('built-in policy targets', () => {
  it('run_command resolves the argv for the exact allowlist and the joined string for globs', () => {
    const target = tool('run_command');
    expect(
      target.policyTarget?.(target.parseArgs({ command: 'npm', args: ['run', 'build'] })),
    ).toEqual({
      command: 'npm run build',
      argv: ['npm', 'run', 'build'],
    });
  });

  it('run_command keeps an argument with a space as ONE argv element (ADR-0118 §3)', () => {
    const target = tool('run_command');
    expect(target.policyTarget?.(target.parseArgs({ command: 'cat', args: ['a b'] }))).toEqual({
      command: 'cat a b', // the joined string cannot tell this from `cat a` + `b` …
      argv: ['cat', 'a b'], // … the argv can
    });
  });

  it('http_request exposes its url as the egress policy target', () => {
    const target = tool('http_request');
    expect(target.policyTarget?.(target.parseArgs({ url: 'https://x/y' }))).toEqual({
      url: 'https://x/y',
    });
  });

  it('a pre-approved git_status has no policy target', () => {
    expect(tool('git_status').policyTarget).toBeUndefined();
  });
});

describe('built-in arg validation', () => {
  it('rejects an unknown key (strict)', () => {
    expect(() => tool('read_file').parseArgs({ path: 'a', surprise: 1 })).toThrow();
  });

  it.each([
    { 'bad name': 'x' },
    { 'name:': 'x' },
    { 'X-Header': 'value\r\nOther: injection' },
    { 'X-Header': 'nul\0' },
    { 'X-Header': 'bad\n' },
    { 'X-Header': '🌿' },
  ])('rejects invalid HTTP headers before dispatch, case %#', (headers) => {
    const request = { url: 'https://example.test/', headers };
    expect(() => tool('http_request').parseArgs(request)).toThrow();
    expect(() =>
      tool('http_request').parseArgs({ ...request, headers: { 'X-Custom': 'yes\tindeed' } }),
    ).not.toThrow();
  });

  it('rejects a missing required field', () => {
    expect(() => tool('git_commit').parseArgs({})).toThrow();
    expect(() => tool('mcp_call').parseArgs({ server: 's' })).toThrow();
  });
});

describe('built-in git tool hardening', () => {
  it('git_status exposes only the subcommand to the model; args is config-only (H2)', () => {
    const props = (tool('git_status').llmVisibleParams['properties'] ?? {}) as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty('command');
    expect(props).not.toHaveProperty('args'); // a model cannot inject git flags
    expect(tool('git_status').configOnlyParams).toContain('args');
  });

  it('git_commit rejects a pathspec starting with "-" (option injection) (M1)', () => {
    expect(() => tool('git_commit').parseArgs({ message: 'm', files: ['--amend'] })).toThrow();
    expect(() => tool('git_commit').parseArgs({ message: 'm', files: ['--no-verify'] })).toThrow();
    expect(() => tool('git_commit').parseArgs({ message: 'm', files: ['ok.ts'] })).not.toThrow();
  });

  it.each([
    ':!other',
    ':(glob)*',
    ':/',
    '*.ts',
    '../a',
    '/a',
    'x\\y',
    'a/.',
    'a//b',
    'a\0',
    'C:/a',
  ])('git_commit refuses nonliteral or non-relative path %j', (file) => {
    expect(() => tool('git_commit').parseArgs({ message: 'm', files: [file] })).toThrow();
  });

  it('git_commit inserts a `--` separator before pathspecs (M1)', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
    );
    const target = tool('git_commit');
    await target.dispatch(
      target.parseArgs({ message: 'm', files: ['a.ts', 'b.ts'] }),
      { process: { spawn } },
      ctx,
    );
    expect(spawn).toHaveBeenCalledWith(
      'git',
      ['commit', '-m', 'm', '--', 'a.ts', 'b.ts'],
      {},
      {},
      undefined,
    );
  });

  it('git_commit with no files still terminates options with `--` (TG-6)', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
    );
    const target = tool('git_commit');
    await target.dispatch(target.parseArgs({ message: 'm' }), { process: { spawn } }, ctx);
    expect(spawn).toHaveBeenCalledWith('git', ['commit', '-m', 'm', '--'], {}, {}, undefined);
  });
});

describe('read_media (1.AF/D12 + `CR-50` — scope-set authz, whole handle, delivered as an attachment)', () => {
  const HANDLE = `media://sha256-${'a'.repeat(64)}`;
  const SESSION: Scope = { kind: 'session', id: 's1' };

  function access(allowed: readonly Scope[], byteLength = 5): MediaReadAccess {
    return {
      describe: () =>
        Promise.resolve({ mimeType: 'image/png', byteLength, allowedScopes: allowed }),
      readRange: () => Promise.reject(new Error('read_media must not deliver bytes itself')),
    };
  }
  function mediaCtx(requestingScope: Scope, mediaRead: MediaReadAccess): ToolDispatchContext {
    return { ...ctx, requestingScope, mediaRead };
  }

  it('answers with a text descriptor and attaches the handle as media (ADR-0089 §1)', async () => {
    const t = tool('read_media');
    const out = await t.dispatch(
      t.parseArgs({ handle: HANDLE }),
      {},
      mediaCtx(SESSION, access([SESSION], 5)),
    );
    const { value, media } = takeMediaAttachment(out);
    // The model-facing RESULT is text — mime, size, handle. No bytes, so nothing for the I3 boundary
    // (`outputSummary` / the spill / the durable event) to redact after the fact.
    expect(value).toBe(`image/png, 5 bytes, ${HANDLE} — attached below.`);
    expect(media).toEqual([
      { type: 'media', mimeType: 'image/png', source: { kind: 'handle', ref: HANDLE } },
    ]);
  });

  it('never delivers bytes itself — the attachment is a HANDLE, and `readRange` is never called', async () => {
    const t = tool('read_media');
    let read = false;
    const spy: MediaReadAccess = {
      describe: () =>
        Promise.resolve({ mimeType: 'image/png', byteLength: 5, allowedScopes: [SESSION] }),
      readRange: () => {
        read = true;
        return Promise.resolve({ kind: 'base64', data: 'x' });
      },
    };
    const { media } = takeMediaAttachment(
      await t.dispatch(t.parseArgs({ handle: HANDLE }), {}, mediaCtx(SESSION, spy)),
    );
    // The chain's egress re-materialization resolves the handle per attempt (ADR-0043 §1) — the tool does
    // not, which is what keeps a failover/resume re-resolving from the canonical handle.
    expect(media[0]?.source).toEqual({ kind: 'handle', ref: HANDLE });
    expect(read).toBe(false);
  });

  it('exposes NO range parameters — `start`/`end` are rejected, not silently ignored (`CR-50`)', () => {
    const t = tool('read_media');
    // The arg schema is `.strict()`, so a model that sends a range gets a typed parse failure. Pinned
    // because "we removed the parameters" is otherwise indistinguishable from "we ignore them", and the
    // second would let a model believe it read bytes 0–99 when it received the whole object.
    expect(() => t.parseArgs({ handle: HANDLE, start: 0, end: 3 })).toThrow();
    expect(() => t.parseArgs({ handle: HANDLE, start: 0 })).toThrow();
    // And the LLM-visible projection advertises only `handle` — a model cannot ask for what it will be
    // refused for asking. (The two are separate objects; a removal from one is not a removal from both.)
    // `toEqual`, not `toMatchObject`: an EXTRA advertised property must fail this, and toMatchObject
    // would let `start` back into the projection without a word.
    expect(t.llmVisibleParams).toEqual({
      type: 'object',
      properties: {
        handle: {
          type: 'string',
          description:
            'Whole media://sha256-<64hex> handle authorized for this conversation; byte ranges are not supported.',
        },
      },
      required: ['handle'],
      additionalProperties: false,
    });
  });

  it('REFUSES a handle the delivery rail cannot carry — over the inline ceiling, correctably', async () => {
    // The bytes reach the model as an in-flight base64 part, and the seam's own schema refuses an image
    // over 256 KiB. Without this check the tool authorized the handle and described it, and the NEXT
    // request died on a `ZodError` — after the tool had run, on every plan entry, telling the caller to
    // "pass a handle instead", which is exactly what the engine had passed.
    const t = tool('read_media');
    const err = await rejection(() =>
      t.dispatch(
        t.parseArgs({ handle: HANDLE }),
        {},
        mediaCtx(SESSION, access([SESSION], INLINE_MEDIA_CEILING.image + 1)),
      ),
    );
    expect(err).toBeInstanceOf(ToolArgsInvalidError); // correctable — the model can pick another handle
    expect(err instanceof Error ? err.message : '').toContain('over the'); // narrowed, never an `as`
  });

  it('REFUSES video and PDF outright — they are never inline, at any size', async () => {
    const t = tool('read_media');
    for (const mimeType of ['video/mp4', 'application/pdf']) {
      const typed: MediaReadAccess = {
        describe: () => Promise.resolve({ mimeType, byteLength: 10, allowedScopes: [SESSION] }),
        readRange: () => Promise.reject(new Error('must not read')),
      };
      const err = await rejection(() =>
        t.dispatch(t.parseArgs({ handle: HANDLE }), {}, mediaCtx(SESSION, typed)),
      );
      // `INLINE_MEDIA_CEILING` is 0 for both — the worst amplification surfaces, handle-only by design.
      expect(err).toBeInstanceOf(ToolArgsInvalidError);
      expect(err instanceof Error ? err.message : '').toContain('cannot be delivered inline');
    }
  });

  it('accepts a handle exactly AT the ceiling — the boundary is inclusive', async () => {
    const t = tool('read_media');
    const { media } = takeMediaAttachment(
      await t.dispatch(
        t.parseArgs({ handle: HANDLE }),
        {},
        mediaCtx(SESSION, access([SESSION], INLINE_MEDIA_CEILING.image)),
      ),
    );
    expect(media).toHaveLength(1); // `>` not `>=` — a handle at the limit is deliverable
  });

  it('denies (media_scope_denied) when the scope is NOT in allowedScopes', async () => {
    const t = tool('read_media');
    const err = await rejection(() =>
      t.dispatch(
        t.parseArgs({ handle: HANDLE }),
        {},
        mediaCtx(SESSION, access([{ kind: 'session', id: 'other' }], 5)),
      ),
    );
    expect(err).toBeInstanceOf(ToolPolicyError);
    if (err instanceof ToolPolicyError) {
      expect(err.reason).toBe('media_scope_denied'); // narrow, never an unsafe `as` cast
      // A media SCOPE denial is refused before any delivery, so it is RECOVERABLE (Step 14) — pinned at the
      // source (the constructor ternary), not only via the agent-turn integration test.
      expect(err.recoverable).toBe(true);
    }
  });

  it('answers an UNKNOWN handle exactly as an unauthorized one — no existence oracle', async () => {
    // Splitting the two made the tool tell a caller who guessed a sha256 whether those bytes exist in the
    // store. It never revealed the content, so ADR-0044 §1's "knowing a sha256 is not authorization" held —
    // but one bit is one bit, and both errors are fed back to the model. The two answers are now identical,
    // which is what this asserts: same class, same reason, same message.
    const t = tool('read_media');
    const unknown: MediaReadAccess = {
      describe: () => Promise.resolve(undefined),
      readRange: () => Promise.reject(new Error('must not read')),
    };
    const missing = await rejection(() =>
      t.dispatch(t.parseArgs({ handle: HANDLE }), {}, mediaCtx(SESSION, unknown)),
    );
    const denied = await rejection(() =>
      t.dispatch(
        t.parseArgs({ handle: HANDLE }),
        {},
        mediaCtx(SESSION, access([{ kind: 'session', id: 'other' }], 5)),
      ),
    );
    expect(missing).toBeInstanceOf(ToolPolicyError);
    expect(denied).toBeInstanceOf(ToolPolicyError);
    expect(missing instanceof Error ? missing.message : 'a').toBe(
      denied instanceof Error ? denied.message : 'b',
    );
  });

  it('is unavailable when the host wires no media-read delegate', async () => {
    const t = tool('read_media');
    const err = await rejection(() => t.dispatch(t.parseArgs({ handle: HANDLE }), {}, ctx));
    expect(err).toBeInstanceOf(ToolUnavailableError);
  });

  it('forwards ctx.signal to describe() (cancellation threading)', async () => {
    const t = tool('read_media');
    const signal = new AbortController().signal;
    const seen: { describe?: unknown } = {};
    const capturing: MediaReadAccess = {
      describe: (_handle, s) => {
        seen.describe = s;
        return Promise.resolve({ mimeType: 'image/png', byteLength: 5, allowedScopes: [SESSION] });
      },
      readRange: () => Promise.reject(new Error('must not read')),
    };
    await t.dispatch(
      t.parseArgs({ handle: HANDLE }),
      {},
      { ...mediaCtx(SESSION, capturing), signal },
    );
    expect(seen.describe).toBe(signal);

    // Absent-signal branch — the optional, non-breaking forward: a ctx with no signal hands the delegate
    // `undefined` (the path most likely to silently regress if the optional param were dropped).
    seen.describe = 'unset';
    // `mediaCtx` carries no `signal` (the base ctx sets none), so this is the absent-signal context — omit the
    // key rather than assign `signal: undefined` (which `exactOptionalPropertyTypes` rejects for `signal?`).
    await t.dispatch(t.parseArgs({ handle: HANDLE }), {}, mediaCtx(SESSION, capturing));
    expect(seen.describe).toBeUndefined();
  });

  it('attaches a zero-byte handle like any other — the empty-base64 hazard is gone with the byte path', async () => {
    const t = tool('read_media');
    const { value, media } = takeMediaAttachment(
      await t.dispatch(
        t.parseArgs({ handle: HANDLE }),
        {},
        mediaCtx(SESSION, access([SESSION], 0)),
      ),
    );
    // Pre-`CR-50` this needed a special case: a whole-handle read of 0 bytes would have produced
    // `{ kind:'base64', data:'' }`, which the schema's nonEmptyString contract forbids. Delivering a
    // handle removes the branch rather than guarding it.
    expect(value).toBe(`image/png, 0 bytes, ${HANDLE} — attached below.`);
    expect(media[0]?.source).toEqual({ kind: 'handle', ref: HANDLE });
  });

  it('denies (media_scope_denied) a zero-byte handle when the scope is NOT granted — authz FIRST', async () => {
    const t = tool('read_media');
    const err = await rejection(() =>
      t.dispatch(
        t.parseArgs({ handle: HANDLE }),
        {},
        mediaCtx(SESSION, access([{ kind: 'session', id: 'other' }], 0)),
      ),
    );
    expect(err).toBeInstanceOf(ToolPolicyError);
    expect(err).toMatchObject({ reason: 'media_scope_denied' });
  });

  it('rejects a syntactically malformed handle at parse time (engine-pure structural check)', () => {
    const t = tool('read_media');
    expect(() => t.parseArgs({ handle: '../../etc/passwd' })).toThrow();
    expect(() => t.parseArgs({ handle: 'media://sha256-not-hex' })).toThrow();
  });
});

for (const id of ['http_request', 'web_search'])
  it(`${id} forwards execution-only lifetime authority separately from model arguments`, async () => {
    const authority = { retainWork: <T>(factory: () => Promise<T>): Promise<T> => factory() };
    const controller = new AbortController();
    const fetch = vi.fn<NonNullable<ToolHost['egress']>['fetch']>(() =>
      Promise.resolve({ status: 200, headers: {}, body: 'ok' }),
    );
    const host = { ...fullHost(), egress: { fetch } };
    const args =
      id === 'http_request'
        ? { url: 'https://api.example/x' }
        : {
            query: 'offline',
            endpoint: 'https://api.example/search',
            credentialRef: 'synthetic-ref',
          };
    await tool(id).dispatch(args, host, {
      ...ctx,
      signal: controller.signal,
      hostCallOptions: authority,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]).toHaveLength(3);
    expect(fetch.mock.calls[0]?.[1]).toBe(controller.signal);
    expect(fetch.mock.calls[0]?.[2]).toBe(authority);
    expect(fetch.mock.calls[0]?.[0]).not.toHaveProperty('retainWork');
    expect(fetch.mock.calls[0]?.[0]).not.toHaveProperty('hostCallOptions');
  });

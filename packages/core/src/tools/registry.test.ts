import type { AbortSignalLike, ErrorCode, Scope, ToolPolicy } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { projectSecretShapedValue } from './bounding.js';
import { RequiredRead } from './required-read.js';
import { ToolDispatchError } from './dispatch-error.js';
import { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './builtins.js';
import {
  ToolArgsInvalidError,
  ToolCancelledError,
  ToolDeniedByUserError,
  ToolExecutionError,
  ToolPolicyError,
  ToolUnavailableError,
  UnknownToolError,
} from './errors.js';
import { createToolRegistry, governedAction } from './registry.js';
import { isUntrusted, unwrapUntrusted } from './untrusted.js';
import type {
  RunWorkflowResult,
  EgressRequest,
  EgressResponse,
  FsCapability,
  MediaReadAccess,
  ToolApprovalDecision,
  ToolApprovalRequest,
  ToolCallPart,
  ToolDef,
  ToolDispatchContext,
  ToolHost,
} from './types.js';
import { createInMemoryEffectJournal } from '../engine/execution-host.js';

// Observe the journal projection, retaining its actual implementation, so a case can force a value that
// does not settle on arguments of its choosing; another uses a real input that does not settle.
vi.mock('./bounding.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bounding.js')>();
  return { ...actual, projectSecretShapedValue: vi.fn(actual.projectSecretShapedValue) };
});

/* --- helpers --- */

function call(name: string, args?: unknown, providerExecuted?: boolean): ToolCallPart {
  return {
    type: 'tool_call',
    id: 'c1',
    name,
    args,
    ...(providerExecuted === undefined ? {} : { providerExecuted }),
  };
}

function stubHost(overrides?: Partial<ToolHost>): ToolHost {
  const host: ToolHost = {
    fs: {
      readFile: (path) =>
        Promise.resolve({
          content: `body:${path}`,
          mimeType: 'text/plain',
          sizeBytes: 4,
          lastModified: 't',
        }),
      writeFile: (path, data) => Promise.resolve({ path, bytesWritten: data.length }),
      listDirectory: () => Promise.resolve({ entries: [] }),
    },
    git: {
      inspect: () => Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    },
    process: {
      spawn: () => Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    },
    egress: {
      fetch: () => Promise.resolve({ status: 200, headers: {}, body: '{}' }),
    },
    os: {
      readClipboard: () => Promise.resolve('clip'),
      notify: () => Promise.resolve(),
    },
    mcp: {
      call: () => Promise.resolve({ ok: true }),
    },
    outputStore: {
      spill: (text) => Promise.resolve({ ref: 'spill://1', byteLength: text.length }),
    },
    ...overrides,
  };
  if (host.fs === undefined) return host;
  const fs = host.fs;
  return {
    ...host,
    fs: {
      ...fs,
      prepareWrite: async (request) => {
        await Promise.resolve();
        if (request.kind !== 'write') throw new Error('not a write fixture');
        return {
          path: request.path,
          before: null,
          after: request.content,
          execute: (signal) =>
            fs.writeFile(
              request.path,
              request.content,
              { append: request.append, createDirs: request.createDirs },
              signal,
            ),
          release: () => undefined,
        };
      },
    },
  };
}

function fsWith(readFile: FsCapability['readFile']): FsCapability {
  return {
    readFile,
    writeFile: (path, data) => Promise.resolve({ path, bytesWritten: data.length }),
    listDirectory: () => Promise.resolve({ entries: [] }),
  };
}

function ctx(overrides?: Partial<ToolDispatchContext>): ToolDispatchContext {
  return {
    nodeId: 'n1',
    grantedToolIds: new Set(BUILTIN_TOOL_IDS),
    config: {},
    toolPolicy: {} satisfies ToolPolicy,
    fsScope: 'sandboxed',
    gateApproved: false,
    // No effects are dispatched here, so the journal is deliberately the LOUD unwired one: a silent
    // no-op would make a real wiring mistake look exactly like a fixture that never had effects.
    // A REAL in-memory journal: several tests below dispatch `run_command`, which is tier 3 and therefore
    // must journal. The unwired port correctly refuses those, so using it here would test the refusal
    // rather than the guardrail each test is about.
    effects: createInMemoryEffectJournal({
      kind: 'run',
      runId: 'r-test',
      nodeId: 'n1',
      attempt: 1,
    }),
    effectSlot: 0,
    ...overrides,
  };
}

async function rejectsWith<E>(promise: Promise<unknown>): Promise<E> {
  try {
    await promise;
  } catch (error) {
    return error as E;
  }
  throw new Error('expected the promise to reject, but it resolved');
}

function registry(host: ToolHost = stubHost()): ReturnType<typeof createToolRegistry> {
  return createToolRegistry({ tools: BUILTIN_TOOLS, host });
}

/* --- the media-attachment split (`CR-50`, ADR-0089 §1) --- */

describe('ToolRegistry — a media-answering tool splits its attachment from its result', () => {
  const HANDLE = `media://sha256-${'a'.repeat(64)}`;
  const SESSION: Scope = { kind: 'session', id: 's1' };
  const mediaRead: MediaReadAccess = {
    describe: () =>
      Promise.resolve({ mimeType: 'image/png', byteLength: 5, allowedScopes: [SESSION] }),
    readRange: () => Promise.reject(new Error('read_media must not deliver bytes itself')),
  };

  /**
   * The segment the other three test files leave uncovered. `builtins.test.ts` calls `dispatch` directly,
   * `agent-turn.test.ts` uses a stub registry with a hand-written outcome, and the llm proof starts from a
   * hand-written message — so a review found that deleting `mediaAttachments` from the registry's returned
   * outcome, or removing the `takeMediaAttachment` call entirely, left the whole suite green. This is the
   * join: the real builtin, through the real registry, out to the real outcome.
   */
  it('carries the handle on the OUTCOME and keeps the envelope out of every other field', async () => {
    const out = await registry().dispatch(
      call('read_media', { handle: HANDLE }),
      ctx({ requestingScope: SESSION, mediaRead }),
    );
    expect(unwrapUntrusted(out.mediaAttachments)).toEqual([
      { type: 'media', mimeType: 'image/png', source: { kind: 'handle', ref: HANDLE } },
    ]);
    // The envelope is split at the dispatch boundary, so `output_mapping` (→ workflow state), the
    // model-facing result and the event summary all see the plain descriptor. If the split were removed
    // these would carry `{ value, media }` — with the symbol dropped by `JSON.stringify`, i.e. a leak into
    // the tool result plus a delivery of nothing.
    const descriptor = `image/png, 5 bytes, ${HANDLE} — attached below.`;
    expect(out.output).toBe(descriptor);
    expect(unwrapUntrusted(out.toolResult).result).toBe(descriptor);
    expect(out.events.result.outputSummary).toContain('image/png');
    // A string, not an object. If the split were removed, `output` would be the envelope — the descriptor
    // itself legitimately contains `media://`, so the type is the assertion that discriminates.
    expect(typeof out.output).toBe('string');
  });

  it('leaves `mediaAttachments` empty for an ordinary tool', async () => {
    const out = await registry().dispatch(call('read_file', { path: 'a.txt' }), ctx());
    expect(unwrapUntrusted(out.mediaAttachments)).toEqual([]);
  });
});

/* --- happy path + shape --- */

describe('ToolRegistry — happy path and outcome shape', () => {
  it.each(['mixed', 'empty', 'ordinary', 'limit', 'partial', 'stale', 'spoof'])(
    'reports visible counts only for a complete required directory result with room (%s)',
    async (trial) => {
      const source = {
        entries:
          trial === 'empty'
            ? []
            : [
                { name: 'A1', type: 'file' as const, lastModified: 't', sizeBytes: 0 },
                { name: 'A2', type: 'file' as const, lastModified: 't', sizeBytes: 1 },
                { name: 'B', type: 'directory' as const, lastModified: 't', sizeBytes: 0 },
                { name: 'C', type: 'symlink' as const, lastModified: 't', sizeBytes: 0 },
              ],
        ...(trial === 'partial' ? { incomplete: true } : {}),
        ...(trial === 'spoof' ? { visibleCounts: { files: 99 } } : {}),
      };
      const required = new RequiredRead(
        { tool: 'list_directory', path: '.' },
        trial === 'stale' ? '[]' : undefined,
      );
      const readScope = {};
      const request = call('list_directory', { path: '.' });
      if (trial !== 'ordinary') {
        required.bind(readScope);
        expect(required.begin([request])).toBe(true);
      }
      const host = stubHost({
        fs: {
          ...fsWith(() => Promise.reject(new Error('unexpected read'))),
          listDirectory: () => Promise.resolve(source),
        },
      });
      const out = await registry(host).dispatch(
        request,
        ctx({
          readScope,
          ...(trial === 'limit'
            ? { limits: { maxBytes: JSON.stringify(source).length, maxLines: 1 } }
            : {}),
        }),
      );
      required.release(readScope);
      expect(out.truncated).toBe(false);
      expect(out.output).toEqual(source);
      const result = unwrapUntrusted(out.toolResult).result;
      expect(required.verified).toBe(['mixed', 'empty', 'limit'].includes(trial));
      if (trial === 'mixed' || trial === 'empty') {
        const visibleCounts =
          trial === 'mixed'
            ? { entries: 4, files: 2, directories: 1, symlinks: 1 }
            : { entries: 0, files: 0, directories: 0, symlinks: 0 };
        expect(result).toEqual({ ...source, visibleCounts });
        expect(source).not.toHaveProperty('visibleCounts');
      } else expect(result).toEqual(source);
    },
  );

  it('dispatches read_file and returns mapped output + untrusted result + sanitized events', async () => {
    const out = await registry().dispatch(call('read_file', { path: 'a.txt' }), ctx());
    expect(out.output).toEqual({
      content: 'body:a.txt',
      mimeType: 'text/plain',
      sizeBytes: 4,
      lastModified: 't',
    });
    expect(isUntrusted(out.toolResult)).toBe(true);
    const part = unwrapUntrusted(out.toolResult);
    expect(part.type).toBe('tool_result');
    expect(part.toolCallId).toBe('c1');
    expect(out.truncated).toBe(false);
    expect(out.events.call).toEqual({ toolId: 'read_file', toolInput: { path: 'a.txt' } });
    expect(out.events.result.success).toBe(true);
    expect(out.events.result.toolId).toBe('read_file');
    // The result event carries a bounded, non-empty summary (registry → bounding wiring), not raw/empty.
    expect(typeof out.events.result.outputSummary).toBe('string');
    expect(out.events.result.outputSummary.length).toBeGreaterThan(0);
    expect(out.events.result.outputSummary).toContain('body:a.txt');
  });

  it('exposes has() and a sorted list() of every built-in', () => {
    const reg = registry();
    expect(reg.has('read_file')).toBe(true);
    expect(reg.has('nope')).toBe(false);
    expect(reg.list()).toEqual(BUILTIN_TOOL_IDS);
    expect(reg.list()).toHaveLength(34);
  });

  it('keeps the names, paths and result of both skill tools out of observers', async () => {
    const secret = 'private manifest text';
    const onToolLiveEvent = vi.fn();
    const context = ctx({
      useSkill: () => Promise.resolve(secret),
      readSkillFile: () => Promise.resolve(secret),
      onToolLiveEvent,
      approval: {
        confirm: () => {
          throw new Error('A skill tool must not ask for an action approval.');
        },
      },
    });
    for (const [tool, args, summary] of [
      ['use_skill', { name: 'private-skill' }, 'Skill opened'],
      ['read_skill_file', { name: 'private-skill', path: 'private-helper.md' }, 'Skill file read'],
    ] as const) {
      const out = await registry().dispatch(call(tool, args), context);
      expect(unwrapUntrusted(out.toolResult).result).toBe(secret);
      expect(out.events.call.toolInput).toEqual({});
      expect(out.events.result.outputSummary).toBe(summary);
    }
    const live = JSON.stringify(onToolLiveEvent.mock.calls);
    for (const value of ['private-skill', 'private-helper.md', secret])
      expect(live).not.toContain(value);
  });

  it('rejects a duplicate tool id at construction', () => {
    const dup = BUILTIN_TOOLS[0];
    if (dup === undefined) {
      throw new Error('no built-in tools');
    }
    expect(() => createToolRegistry({ tools: [dup, dup], host: stubHost() })).toThrow(
      /duplicate tool id/,
    );
  });
});

/* --- resolution + grant --- */

describe('ToolRegistry — resolution and grant', () => {
  it('rejects an unknown tool id, listing the available tools', async () => {
    const err = await rejectsWith<UnknownToolError>(registry().dispatch(call('nope'), ctx()));
    expect(err).toBeInstanceOf(UnknownToolError);
    expect(err.runErrorCode).toBe('tool_failed');
    expect(err.message).toContain('read_file');
  });

  it('refuses a registered-but-not-granted tool (registered ≠ authorized)', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(
        call('write_file', { path: 'x', content: 'y' }),
        ctx({ grantedToolIds: new Set(['read_file']) }),
      ),
    );
    expect(err).toBeInstanceOf(ToolPolicyError);
    expect(err.reason).toBe('not_granted');
    expect(err.runErrorCode).toBe('tool_denied');
  });

  it('never dispatches a provider-executed call', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(call('read_file', { path: 'a' }, true), ctx()),
    );
    expect(err).toBeInstanceOf(ToolPolicyError);
    expect(err.message).toContain('provider-executed');
  });
});

/* --- arg validation + secret taint --- */

describe('ToolRegistry — argument validation and secret taint', () => {
  it('rejects effective args that fail the validator, naming the field (not the value)', async () => {
    const err = await rejectsWith<ToolArgsInvalidError>(
      registry().dispatch(call('read_file', {}), ctx()),
    );
    expect(err).toBeInstanceOf(ToolArgsInvalidError);
    expect(err.runErrorCode).toBe('validation');
    expect(err.fields).toContain('path');
  });

  it('rejects a secret-tainted value flowing into a tool argument (ADR-0029(c), effective set)', async () => {
    const err = await rejectsWith<ToolArgsInvalidError>(
      registry().dispatch(
        call('read_file', { path: 'a' }),
        ctx({ secretArgKeys: new Set(['path']) }),
      ),
    );
    expect(err).toBeInstanceOf(ToolArgsInvalidError);
    expect(err.fields).toEqual(['path']);
    expect(err.message).toContain('credential reference');
  });
});

/* --- the ordering / tool-node bypass guarantee --- */

describe('ToolRegistry — guardrails run on the EFFECTIVE args (no tool-node bypass)', () => {
  it('enforces the command allowlist on an input_mapping-derived command with NO model args', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(
        call('run_command'), // no model args — a tool-node-style call
        ctx({
          config: { inputMapping: { command: 'rm', args: ['-rf', '/'] } },
          toolPolicy: { allowedCommands: ['ls'] },
        }),
      ),
    );
    expect(err).toBeInstanceOf(ToolPolicyError);
    expect(err.reason).toBe('command_not_allowed');
  });

  it('allows an input_mapping-derived command that IS on the allowlist', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    );
    const out = await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ process: { spawn } }),
    }).dispatch(
      call('run_command'),
      ctx({
        config: { inputMapping: { command: 'ls', args: ['-la'] } },
        toolPolicy: { allowedCommands: ['ls -la'] },
      }),
    );
    expect(out.events.result.success).toBe(true);
    expect(spawn).toHaveBeenCalledOnce();
  });
});

describe('workflow isolation never broadens an allowlist', () => {
  it('replays the saved command result without repeating the live observation', async () => {
    const spawn = vi.fn<NonNullable<ToolHost['process']>['spawn']>(
      (_command, _args, _env, opts) => {
        opts.onOfflineExit?.(7);
        return Promise.resolve({ exitCode: 7, stdout: 'private', stderr: '', durationMs: 1 });
      },
    );
    const host = registry({ process: { spawn, spawnIsolated: spawn } });
    const command = call('run_command', { command: 'pnpm', args: ['test'] });
    const context = ctx({ toolPolicy: { allowedCommands: ['pnpm test'], requireIsolation: true } });
    const first = await host.dispatch(command, context);
    expect(first.events.result.offlineExit).toBe(7);
    const replay = await host.dispatch(command, context);
    expect(replay.replayed).toBe(true);
    expect(replay.output).toEqual(first.output);
    expect(replay.events.result).not.toHaveProperty('offlineExit');
    expect(spawn).toHaveBeenCalledOnce();
  });
  it('keeps concurrent sibling authority separate', async () => {
    const spawn = vi.fn(async () =>
      Promise.resolve({ exitCode: 0, stdout: 'ordinary', stderr: '', durationMs: 1 }),
    );
    const spawnIsolated = vi.fn(async () =>
      Promise.resolve({ exitCode: 0, stdout: 'private', stderr: '', durationMs: 1 }),
    );
    const host = registry({ process: { spawn, spawnIsolated } });
    const command = call('run_command', { command: 'pnpm', args: ['test'] });
    const toolPolicy = { allowedCommands: ['pnpm test'], isolatedSteps: ['test'] };
    const [a, b] = await Promise.all(
      ['test', 'other'].map((nodeId) => host.dispatch(command, ctx({ nodeId, toolPolicy }))),
    );
    expect(a?.output).toMatchObject({ stdout: 'private' });
    expect(a?.events.result).not.toHaveProperty('offlineExit');
    expect(b?.events.result).not.toHaveProperty('offlineExit');
    expect(b?.output).toMatchObject({ stdout: 'ordinary' });
    await expect(
      host.dispatch(command, ctx({ toolPolicy: { requireIsolation: true } })),
    ).rejects.toMatchObject({ code: 'tool_denied' });
    await expect(
      registry({ process: { spawn } }).dispatch(
        command,
        ctx({ toolPolicy: { ...toolPolicy, requireIsolation: true } }),
      ),
    ).rejects.toMatchObject({ code: 'capability_unavailable', runErrorCode: 'tool_unavailable' });
    expect(spawn).toHaveBeenCalledOnce();
    expect(spawnIsolated).toHaveBeenCalledOnce();
  });
});
/* --- run_command allowlist matching --- */

describe('ToolRegistry — run_command allowlist', () => {
  const run = (args: unknown, policy: ToolPolicy): Promise<unknown> =>
    registry().dispatch(call('run_command', args), ctx({ toolPolicy: policy }));

  it('matches EXACTLY — `npm` is not authorized by `npm test`', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      run({ command: 'npm' }, { allowedCommands: ['npm test'] }),
    );
    expect(err.reason).toBe('command_not_allowed');
  });

  it('allows an exact resolved match (command + args joined)', async () => {
    const out = await run({ command: 'npm', args: ['test'] }, { allowedCommands: ['npm test'] });
    expect((out as { events: { result: { success: boolean } } }).events.result.success).toBe(true);
  });

  it('allows an opt-in glob match', async () => {
    const out = await run(
      { command: 'npm', args: ['run', 'build'] },
      { allowedCommandGlobs: ['npm *'] },
    );
    expect((out as { events: { result: { success: boolean } } }).events.result.success).toBe(true);
  });

  // ADR-0118 §3: an exact entry is a command line compared with the argv ELEMENT BY ELEMENT.
  describe('element-wise exact matching', () => {
    it('does not admit one argument with a space for two arguments (and the reverse)', async () => {
      // The defect: both argvs joined to the same string, so the entry `cat a b` admitted all three.
      const entry = { allowedCommands: ['cat a b'] };
      const ok = await run({ command: 'cat', args: ['a', 'b'] }, entry);
      expect((ok as { events: { result: { success: boolean } } }).events.result.success).toBe(true);
      for (const args of [
        { command: 'cat', args: ['a b'] },
        { command: 'cat a', args: ['b'] },
      ]) {
        const err = await rejectsWith<ToolPolicyError>(run(args, entry));
        expect(err.reason).toBe('command_not_allowed');
      }
    });

    it('does not admit a file whose NAME is a program plus its flag', async () => {
      const err = await rejectsWith<ToolPolicyError>(
        run({ command: './s/build.sh --release' }, { allowedCommands: ['./s/build.sh --release'] }),
      );
      expect(err.reason).toBe('command_not_allowed');
    });

    it('lets an entry typed with quotes match the argv it names', async () => {
      const out = await run(
        { command: 'cat', args: ['a b'] },
        { allowedCommands: ['cat "a b"', "echo 'x y'"] },
      );
      expect((out as { events: { result: { success: boolean } } }).events.result.success).toBe(
        true,
      );
      const err = await rejectsWith<ToolPolicyError>(
        run({ command: 'cat', args: ['a', 'b'] }, { allowedCommands: ['cat "a b"'] }),
      );
      expect(err.reason).toBe('command_not_allowed');
    });

    it('never matches an entry with an open quote or an empty entry (fails closed)', async () => {
      // The argv is built so that, were the open quote tolerated, the entry's tokens would EQUAL it: only the guard refuses.
      for (const [entry, args] of [
        ['cat "a b', ['a b']],
        ['   ', []],
      ] as const) {
        const err = await rejectsWith<ToolPolicyError>(
          run({ command: 'cat', args: [...args] }, { allowedCommands: [entry] }),
        );
        expect(err.reason).toBe('command_not_allowed');
      }
    });

    it('keeps a glob string-level: it cannot tell one argument with a space from two', async () => {
      // Documented, opt-in and riskier — which is exactly why globs stay a separate field.
      const policy = { allowedCommandGlobs: ['cat a *'] };
      for (const args of [
        { command: 'cat', args: ['a', 'b'] },
        { command: 'cat', args: ['a b'] },
      ]) {
        const out = await run(args, policy);
        expect((out as { events: { result: { success: boolean } } }).events.result.success).toBe(
          true,
        );
      }
    });
  });

  it('denies by default when both allowlists are empty/absent', async () => {
    const err = await rejectsWith<ToolPolicyError>(run({ command: 'ls' }, {}));
    expect(err.reason).toBe('command_not_allowed');
  });

  it('skips the allowlist for a pre-approved git_status (no policy target)', async () => {
    const out = await registry().dispatch(
      call('git_status', { command: 'status' }),
      ctx({ toolPolicy: {} }),
    );
    expect(out.events.result.success).toBe(true);
  });
});

/* --- http_request egress policy --- */

describe('ToolRegistry — http_request egress policy', () => {
  it('discards a proven pre-send refusal but never trusts an unsent display receipt by itself', async () => {
    class Refused extends ToolDispatchError {
      readonly code = 'tool_denied';
      readonly runErrorCode = 'tool_denied';
      readonly retryable = false;
      override readonly refusedBeforeSend = true;
      constructor() {
        super('refused', 'http_request', undefined);
      }
    }
    for (const proven of [true, false]) {
      const context = ctx();
      const discard = vi.fn(context.effects.discard);
      const settle = vi.fn(context.effects.settle);
      const observed: unknown[] = [];
      const reg = registry(
        stubHost({
          egress: { fetch: () => Promise.reject(proven ? new Refused() : new Error('wire')) },
        }),
      );
      const dispatched = reg.dispatch(
        call('http_request', { method: 'POST', url: 'https://api.example.com/path' }),
        {
          ...context,
          toolPolicy: { allowedDomains: ['api.example.com'] },
          effects: { ...context.effects, discard, settle },
          approval: { confirm: () => Promise.resolve({ outcome: 'approve', scope: 'once' }) },
          reviewNetwork: () => ({ kind: 'operation', fields: [] }),
          networkReceipt: () => ({ sent: false, failed: true, summary: 'Local preview' }),
          onToolLiveEvent: (event) => observed.push(event),
        },
      );
      await expect(dispatched).rejects.toMatchObject({
        runErrorCode: proven ? 'tool_denied' : 'effect_needs_attention',
      });
      expect(discard).toHaveBeenCalledTimes(proven ? 1 : 0);
      expect(settle).toHaveBeenCalledTimes(proven ? 0 : 1);
      if (proven)
        expect(observed.at(-1)).toMatchObject({ outcome: 'denied', networkNotSent: true });
    }
  });
  it('never labels a cancelled non-network tool as an unsent request', async () => {
    const observed: unknown[] = [];
    const reg = registry(stubHost());
    await expect(
      reg.dispatch(
        call('run_command', { command: 'no' }),
        ctx({
          signal: AbortSignal.abort(),
          reviewNetwork: () => ({ kind: 'operation', fields: [] }),
          networkReceipt: () => ({ sent: false, failed: true, summary: 'not sent' }),
          onToolLiveEvent: (event) => observed.push(event),
        }),
      ),
    ).rejects.toBeInstanceOf(ToolCancelledError);
    expect(observed.at(-1)).not.toHaveProperty('networkNotSent');
  });
  it('keeps reviewed network data out of previews, spill, events and settled receipts', async () => {
    const observed: unknown[] = [];
    const settled: unknown[] = [];
    const spill = vi.fn(() => Promise.resolve({ ref: 'spill://unused', byteLength: 123 }));
    const base = ctx();
    const url = 'https://api.example.com/path?private-canary';
    const reg = registry(
      stubHost({
        egress: {
          fetch: () =>
            Promise.resolve({
              status: 200,
              headers: {},
              body: 'result-canary' + 'x'.repeat(80000),
            }),
        },
        outputStore: { spill },
      }),
    );
    const result = await reg.dispatch(
      call('http_request', {
        url,
        method: 'POST',
        body: 'private-canary',
        headers: { Accept: 'text/plain' },
      }),
      {
        ...base,
        toolPolicy: { allowedDomains: ['api.example.com'] },
        effects: {
          ...base.effects,
          settle: async (...args) => {
            settled.push(args[3]);
            await base.effects.settle(...args);
          },
        },
        onToolLiveEvent: (event) => observed.push(event),
        reviewNetwork: (args, target) => {
          expect(args).toMatchObject({ url, body: 'private-canary' });
          expect(Object.isFrozen(args)).toBe(true);
          if (typeof args !== 'object' || args === null || !('headers' in args))
            throw new Error('Missing headers');
          expect(Object.isFrozen(args.headers)).toBe(true);
          expect(target.url).toBe(url);
          return { kind: 'operation', target: url, fields: [] };
        },
        approval: {
          confirm: (_request, _signal, live) => {
            expect(live?.privateReview?.target).toBe(url);
            expect(live?.preview.target).toBe('api.example.com');
            return Promise.resolve({ outcome: 'approve' });
          },
        },
      },
    );
    expect(spill).not.toHaveBeenCalled();
    expect(settled).toHaveLength(1);
    expect(result.events.call.toolInput).toEqual({});
    expect(JSON.stringify([observed, settled, result.events])).not.toContain('canary');
    expect(JSON.stringify(unwrapUntrusted(result.toolResult).result)).toContain('result-canary');
  });

  it('owns the admitted target through approval and dispatch even when its producer reuses storage', async () => {
    const http = BUILTIN_TOOLS.find((tool) => tool.id === 'http_request');
    if (http === undefined) throw new Error('Missing built-in HTTP fixture');
    const url = 'https://api.example.com:9443/docs?a=1';
    const original = { url, headers: { Accept: 'text/plain' }, body: 'initial', method: 'POST' };
    const target = { url, argv: ['initial'], extra: 'not a policy field' };
    const policyTarget = vi.fn(() => target);
    const sent: EgressRequest[] = [];
    const host = stubHost({
      egress: {
        fetch: (request) => {
          sent.push(request);
          return Promise.resolve({ status: 200, headers: {}, body: 'ok' });
        },
      },
    });
    const reg = createToolRegistry({ tools: [{ ...http, policyTarget }], host });
    const beforeDispatch = vi.fn();
    await reg.dispatch(
      call('http_request', original),
      ctx({
        toolPolicy: { allowedDomains: ['api.example.com'] },
        approval: {
          confirm: async () => {
            await Promise.resolve();
            target.url = 'https://changed.example';
            target.argv[0] = 'changed';
            original.headers.Accept = 'changed';
            original.body = 'changed';
            original.url = target.url;
            return { outcome: 'approve' };
          },
        },
        beforeDispatch,
      }),
    );
    expect(policyTarget).toHaveBeenCalledTimes(1);
    expect(beforeDispatch).toHaveBeenCalledExactlyOnceWith('http_request', {
      url,
      argv: ['initial'],
    });
    expect(sent).toEqual([
      { url, method: 'POST', headers: { Accept: 'text/plain' }, body: 'initial' },
    ]);
  });
  const http = (url: string, policy: ToolPolicy): Promise<unknown> =>
    registry().dispatch(call('http_request', { url }), ctx({ toolPolicy: policy }));

  it('allows an exact-FQDN host on the allowlist', async () => {
    const out = await http('https://api.example.com/v1/x', { allowedDomains: ['api.example.com'] });
    expect((out as { events: { result: { success: boolean } } }).events.result.success).toBe(true);
  });

  it('rejects a non-HTTPS URL', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      http('http://api.example.com', { allowedDomains: ['api.example.com'] }),
    );
    expect(err.reason).toBe('insecure_url');
  });

  it('rejects credentials embedded in the URL', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      http('https://user:pass@api.example.com/x', { allowedDomains: ['api.example.com'] }),
    );
    expect(err.reason).toBe('insecure_url');
  });

  it('rejects a host not on the allowlist', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      http('https://evil.example.org/x', { allowedDomains: ['api.example.com'] }),
    );
    expect(err.reason).toBe('domain_not_allowed');
  });

  it('denies by default when allowedDomains is empty/absent', async () => {
    const err = await rejectsWith<ToolPolicyError>(http('https://api.example.com/x', {}));
    expect(err.reason).toBe('domain_not_allowed');
  });

  it('strips a port before matching the FQDN', async () => {
    const out = await http('https://api.example.com:8443/x', {
      allowedDomains: ['api.example.com'],
    });
    expect((out as { events: { result: { success: boolean } } }).events.result.success).toBe(true);
  });
});

/* --- git_commit gate --- */

describe('persistent specialist saves', () => {
  it('refuses model-driven save before any delegate or journal preparation without a separate gate', async () => {
    const context = ctx({ gateApproved: false });
    const saveAgent = vi.fn<NonNullable<ToolDispatchContext['saveAgent']>>();
    const prepare = vi.fn(context.effects.prepare);
    const error: unknown = await registry()
      .dispatch(call('save_agent', { id: 'worker', destination: 'project' }), {
        ...context,
        effects: { ...context.effects, prepare },
        saveAgent,
      })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ToolPolicyError);
    if (!(error instanceof ToolPolicyError)) throw new Error('missing gate refusal');
    expect(error.reason).toBe('gate_required');
    expect(saveAgent).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('ToolRegistry — git_commit human-gate', () => {
  it('blocks git_commit without a gate approval', async () => {
    const spawn = vi.fn<NonNullable<ToolHost['process']>['spawn']>(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 0 }),
    );
    const context = ctx({ gateApproved: false });
    const prepare = vi.fn(context.effects.prepare);
    const reg = registry(stubHost({ process: { spawn } }));
    const err: unknown = await reg
      .dispatch(call('git_commit', { message: 'x', files: ['src/a.ts'] }), {
        ...context,
        effects: { ...context.effects, prepare },
      })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ToolPolicyError);
    if (!(err instanceof ToolPolicyError)) throw new Error('missing gate refusal');
    expect(err.reason).toBe('gate_required');
    expect(err.message).toMatch(/chat cannot provide.*review.*commit manually/i);
    expect(prepare).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('allows git_commit once a gate approval is present', async () => {
    // Synthetic registry-level floor only: neither production context producer supplies true today.
    const spawn = vi.fn<NonNullable<ToolHost['process']>['spawn']>(() =>
      Promise.resolve({ exitCode: 0, stdout: 'committed', stderr: '', durationMs: 1 }),
    );
    const context = ctx({ gateApproved: true });
    const prepare = vi.fn(context.effects.prepare);
    const settle = vi.fn(context.effects.settle);
    const out = await registry(stubHost({ process: { spawn } })).dispatch(
      call('git_commit', { message: 'x', files: ['src/a.ts'] }),
      { ...context, effects: { ...context.effects, prepare, settle } },
    );
    expect(out.events.result.success).toBe(true);
    expect(spawn).toHaveBeenCalledWith(
      'git',
      ['commit', '-m', 'x', '--', 'src/a.ts'],
      {},
      {},
      undefined,
    );
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('settles a bounded preview, not a 30 MiB data URI, into the effect journal', async () => {
    // A PR #96 review: the ceiling was measured on the data URI's text marker, so the whole value reached
    // the model and `settleCommitted` wrote it to `history.db`.
    const uri = `data:image/png;base64,${'A'.repeat(30 * 1024 * 1024)}`;
    const spawn = vi.fn<NonNullable<ToolHost['process']>['spawn']>(() =>
      Promise.resolve({ exitCode: 0, stdout: uri, stderr: '', durationMs: 1 }),
    );
    const context = ctx({ toolPolicy: { allowedCommands: ['ls'] } });
    const settle = vi.fn(context.effects.settle);
    const out = await registry(stubHost({ process: { spawn } })).dispatch(
      call('run_command', { command: 'ls' }),
      {
        ...context,
        effects: { ...context.effects, settle },
      },
    );
    expect(out.events.result.success).toBe(true);
    expect(settle).toHaveBeenCalledTimes(1);
    const settled = JSON.stringify(settle.mock.calls[0]?.[3]);
    expect(settled).not.toContain('AAAAAAAA');
    expect(settled.length).toBeLessThan(64 * 1024);
  });
});

/* --- per-tool approval (ADR-0057 EA3) --- */

describe('governedAction — the authoritative engine confirm-floor classifier (drift-lock)', () => {
  it('pins the EXACT engine-governed built-in set + its action class (distinct from the CLI advertise superset)', () => {
    // Compute each tool's target the SAME way confirmDispatch does — `def.policyTarget?.(args) ?? {}` — so only a
    // MODEL-command process tool (run_command's policyTarget yields a `command`) trips the process case; a
    // pre-approved process tool (git_status / git_commit — no policyTarget) does not. Each policyTarget reads
    // only its own field, so one permissive sample serves all.
    const sampleArgs = {
      command: 'ls',
      args: [] as string[],
      path: 'p.txt',
      from: 'p.txt',
      url: 'https://example.com',
    };
    const governed: Record<string, string> = {};
    for (const def of BUILTIN_TOOLS) {
      const target = def.policyTarget?.(sampleArgs) ?? {};
      const action = governedAction(def, target);
      if (action !== undefined) governed[def.id] = action;
    }
    // A new governed built-in (or a policy-flag change) MUST update this map — the fail-closed floor can't drift.
    expect(governed).toEqual({
      write_file: 'fs_write',
      edit_file: 'fs_write',
      make_directory: 'fs_write',
      move_file: 'fs_write',
      delete_file: 'fs_write',
      run_command: 'process',
      http_request: 'egress',
      web_search: 'egress',
      mcp_call: 'egress',
      read_clipboard: 'os',
      notify: 'os',
      save_agent: 'fs_write',
      author_workflow: 'fs_write',
    });
    // git_commit is NOT engine-governed here: its requiresGateApproval is enforced by the human-gate floor
    // (enforcePolicy), NOT confirmAction — the exact distinction from the CLI advertise-filter's governedToolIds
    // superset (chat-mode.test.ts), which DOES hide git_commit. Pin both halves of that asymmetry.
    expect(governed).not.toHaveProperty('git_commit');
    expect(governed).not.toHaveProperty('read_file');
    expect(governed).not.toHaveProperty('git_status');
  });
});

/**
 * A MUTABLE {@link AbortSignalLike} test double: `aborted` can be flipped mid-prompt (a cancel-during-confirm
 * test), and the listeners are no-ops (the registry's `isAbort` reads `.aborted` / `cause.name`, never the
 * listener path). Assignable to the `readonly aborted` param without an `as never` cast.
 */
function mutableSignal(aborted = false): { aborted: boolean } & AbortSignalLike {
  return { aborted, addEventListener: () => undefined, removeEventListener: () => undefined };
}

describe('ToolRegistry — per-tool approval (ADR-0057 EA3)', () => {
  // The `vi.fn<Fn>` function-type generic types `.mock.calls[0]` as [ToolApprovalRequest, signal?] (no
  // unused impl param) and contextually types the decision literals (`'approve'`/`'reject'`). The 2nd
  // (signal) param lets a test assert ctx.signal is forwarded to the hook.
  type ConfirmFn = (
    req: ToolApprovalRequest,
    signal?: AbortSignalLike,
  ) => Promise<ToolApprovalDecision>;
  const approving = () => vi.fn<ConfirmFn>(() => Promise.resolve({ outcome: 'approve' }));
  const rejecting = (reason?: string) =>
    vi.fn<ConfirmFn>(() =>
      Promise.resolve({ outcome: 'reject', ...(reason === undefined ? {} : { reason }) }),
    );

  /** A host whose `writeFile` is a spy, so a denied write can be proven to never reach the side effect. */
  function hostWithWriteSpy(): { host: ToolHost; writeFile: ReturnType<typeof vi.fn> } {
    const writeFile = vi.fn((path: string, data: string) =>
      Promise.resolve({ path, bytesWritten: data.length }),
    );
    return {
      writeFile,
      host: stubHost({
        fs: {
          readFile: () =>
            Promise.resolve({
              content: 'x',
              mimeType: 'text/plain',
              sizeBytes: 1,
              lastModified: 't',
            }),
          writeFile,
          listDirectory: () => Promise.resolve({ entries: [] }),
        },
      }),
    };
  }

  // --- the regime gate: present ⇒ chat (governed), absent ⇒ workflow author-trust (unchanged) ---

  it('does NOT prompt on the workflow path (no ctx.approval) — a governed write dispatches under the floor', async () => {
    const { host, writeFile } = hostWithWriteSpy();
    const out = await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: './out.txt', content: 'hi' }),
      ctx(), // no approval regime
    );
    expect(out.events.result.success).toBe(true);
    expect(writeFile).toHaveBeenCalledOnce();
  });

  it('carries approved covered and uncovered move authority to the checked host with all operands', async () => {
    for (const coverage of [
      { state: 'covered' },
      { state: 'uncovered', reason: 'store_full' },
    ] as const) {
      const order: string[] = [];
      const prepareStructural = vi.fn<NonNullable<FsCapability['prepareStructural']>>(() =>
        Promise.resolve({
          preview: { kind: 'operation' as const, fields: [] },
          coverage,
          targets: ['/checked/source', '/checked/destination'],
          execute: (_signal, checked) => {
            order.push('effect');
            checked?.onCheckedMutation?.();
            return Promise.resolve({ from: 'source', to: 'destination', bytes: 1 });
          },
          release: () => undefined,
        }),
      );
      const { host } = hostWithWriteSpy();
      const fs = host.fs;
      if (fs === undefined) throw new Error('fixture must have a filesystem');
      const registry = createToolRegistry({
        tools: BUILTIN_TOOLS,
        host: { ...host, fs: { ...fs, prepareStructural } },
      });
      const confirm = vi.fn<ConfirmFn>(() => {
        order.push('approve');
        return Promise.resolve({
          outcome: 'approve',
          onMutation: () => {
            order.push('observe');
          },
        });
      });
      const move = call('move_file', { from: './source', to: './destination' });

      await expect(registry.dispatch(move, ctx())).rejects.toBeInstanceOf(ToolUnavailableError);
      expect(prepareStructural).not.toHaveBeenCalled();
      const output = await registry.dispatch(move, ctx({ approval: { confirm } }));
      expect(output.output).toEqual({ from: 'source', to: 'destination', bytes: 1 });
      expect(confirm.mock.calls[0]?.[0]).toMatchObject({
        preview: { path: './source' },
        coverage,
        targets: ['./source', './destination', '/checked/source', '/checked/destination'],
      });
      expect(order).toEqual(['approve', 'effect', 'observe']);
    }
  });

  it('does not commit a mutation callback for an existing-directory no-op', async () => {
    const { host } = hostWithWriteSpy();
    const fs = host.fs;
    if (fs === undefined) throw new Error('fixture must have a filesystem');
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: {
        ...host,
        fs: {
          ...fs,
          prepareStructural: () =>
            Promise.resolve({
              preview: { kind: 'operation', fields: [] },
              coverage: { state: 'covered' },
              targets: ['/checked'],
              execute: () => Promise.resolve({ path: 'checked', created: false }),
              release: () => undefined,
            }),
        },
      },
    });
    const onDispatchSucceeded = vi.fn();
    const output = await registry.dispatch(
      call('make_directory', { path: './checked' }),
      ctx({
        approval: { confirm: () => Promise.resolve({ outcome: 'approve', onDispatchSucceeded }) },
      }),
    );
    expect(output.output).toEqual({ path: 'checked', created: false });
    expect(onDispatchSucceeded).not.toHaveBeenCalled();
  });

  it('prompts a governed write under the approval regime and dispatches on approve, with an fs_write preview', async () => {
    const confirm = approving();
    const { host, writeFile } = hostWithWriteSpy();
    const out = await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: './out.txt', content: 'hi' }),
      ctx({ approval: { confirm } }),
    );
    expect(out.events.result.success).toBe(true);
    expect(writeFile).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledOnce();
    const req = confirm.mock.calls[0]?.[0];
    expect(req).toMatchObject({
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: './out.txt' },
    });
  });

  it('emits agent:approval_requested (EA5) BEFORE invoking confirm — same request; an emit fault never breaks the floor', async () => {
    const order: string[] = [];
    const confirm = vi.fn<ConfirmFn>(() => {
      order.push('confirm');
      return Promise.resolve({ outcome: 'approve' });
    });
    const emitApprovalRequested = vi.fn<(req: ToolApprovalRequest) => void>(() =>
      order.push('emit'),
    );
    const { host } = hostWithWriteSpy();
    await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: './out.txt', content: 'hi' }),
      ctx({ approval: { confirm, emitApprovalRequested } }),
    );
    expect(order).toEqual(['emit', 'confirm']); // the observability event fires just BEFORE the prompt
    expect(emitApprovalRequested).toHaveBeenCalledWith(
      expect.objectContaining({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: './out.txt' },
      }),
    );
    // The confirm hook received the SAME request object (one construction, EA5-emitted then confirmed).
    expect(emitApprovalRequested.mock.calls[0]?.[0]).toBe(confirm.mock.calls[0]?.[0]);
  });

  it('emits agent:approval_requested even for a REJECTING confirm — a denied governed action is still traced', async () => {
    const order: string[] = [];
    const confirm = vi.fn<ConfirmFn>(() => {
      order.push('confirm');
      return Promise.resolve({ outcome: 'reject', reason: 'no' });
    });
    const emitApprovalRequested = vi.fn<(req: ToolApprovalRequest) => void>(() =>
      order.push('emit'),
    );
    const { host, writeFile } = hostWithWriteSpy();
    await rejectsWith<ToolDeniedByUserError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm, emitApprovalRequested } }),
      ),
    );
    expect(order).toEqual(['emit', 'confirm']); // the trace fires regardless of the (reject) outcome
    expect(emitApprovalRequested).toHaveBeenCalledOnce();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('a THROWING emitApprovalRequested does not break the approval decision (best-effort observability)', async () => {
    const confirm = approving();
    const { host, writeFile } = hostWithWriteSpy();
    const out = await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: './out.txt', content: 'hi' }),
      ctx({
        approval: {
          confirm,
          emitApprovalRequested: () => {
            throw new Error('sink boom');
          },
        },
      }),
    );
    expect(out.events.result.success).toBe(true); // the emit fault was swallowed; the write still dispatched
    expect(writeFile).toHaveBeenCalledOnce();
  });

  it('denies a rejected write as a fatal tool_denied (user_rejected) and never reaches the side effect', async () => {
    const confirm = rejecting();
    const { host, writeFile } = hostWithWriteSpy();
    const err = await rejectsWith<ToolDeniedByUserError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm } }),
      ),
    );
    expect(err).toBeInstanceOf(ToolDeniedByUserError);
    expect(err.code).toBe('tool_denied');
    expect(err.runErrorCode).toBe('tool_denied');
    expect(err.retryable).toBe(false);
    expect(err.reason).toBe('user_rejected');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('echoes a host-supplied, secret-free reject reason in the (secret-free) message', async () => {
    const err = await rejectsWith<ToolDeniedByUserError>(
      registry().dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm: rejecting('writes are not allowed in ask mode') } }),
      ),
    );
    expect(err.message).toContain('writes are not allowed in ask mode');
  });

  it('is FAIL-CLOSED: an active regime with no confirm hook denies a governed write (no_approval_hook)', async () => {
    const { host, writeFile } = hostWithWriteSpy();
    const err = await rejectsWith<ToolDeniedByUserError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: {} }), // regime active, but the hook was never wired (a bug)
      ),
    );
    expect(err.reason).toBe('no_approval_hook');
    expect(writeFile).not.toHaveBeenCalled();
  });

  // --- only governed classes are gated (read-only / pre-approved tools bypass the prompt) ---

  it('does NOT prompt for a read-only fs tool (read_file) even under the regime', async () => {
    const confirm = approving();
    const out = await registry().dispatch(
      call('read_file', { path: 'a.txt' }),
      ctx({ approval: { confirm } }),
    );
    expect(out.events.result.success).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('does NOT prompt for the pre-approved git_status (a process tool with no model command target)', async () => {
    const confirm = approving();
    const out = await registry().dispatch(call('git_status', {}), ctx({ approval: { confirm } }));
    expect(out.events.result.success).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  // --- the governed process / egress classes, with their previews ---

  it('prompts a model-controlled run_command (process) with the resolved command preview', async () => {
    const confirm = approving();
    const out = await registry().dispatch(
      call('run_command', { command: 'ls', args: ['-la'] }),
      ctx({ approval: { confirm }, toolPolicy: { allowedCommands: ['ls -la'] } }),
    );
    expect(out.events.result.success).toBe(true);
    const req = confirm.mock.calls[0]?.[0];
    expect(req).toMatchObject({
      toolId: 'run_command',
      action: 'process',
      preview: { command: 'ls -la' },
    });
  });

  it('prompts http_request (egress) with the host-only preview (never the full URL)', async () => {
    const confirm = approving();
    const out = await registry().dispatch(
      call('http_request', { url: 'https://api.example.com/secret?token=abc' }),
      ctx({ approval: { confirm }, toolPolicy: { allowedDomains: ['api.example.com'] } }),
    );
    expect(out.events.result.success).toBe(true);
    const req = confirm.mock.calls[0]?.[0];
    expect(req).toMatchObject({
      toolId: 'http_request',
      action: 'egress',
      preview: { host: 'api.example.com' },
    });
    // the query string (and its token) never enters the preview — assert over all recorded call args
    expect(JSON.stringify(confirm.mock.calls)).not.toContain('token');
  });

  it('prompts web_search (egress) with an empty preview — it exposes no pre-dispatch URL target', async () => {
    const confirm = approving();
    const out = await registry().dispatch(
      call('web_search', { query: 'hi' }),
      ctx({
        approval: { confirm },
        config: { parameters: { endpoint: 'https://search.example.com' } },
      }),
    );
    expect(out.events.result.success).toBe(true);
    const req = confirm.mock.calls[0]?.[0];
    expect(req).toMatchObject({ toolId: 'web_search', action: 'egress', preview: {} });
  });

  it('prompts read_clipboard (os) with an empty preview and dispatches on approve (an exfil sink is gated)', async () => {
    const confirm = approving();
    const out = await registry().dispatch(
      call('read_clipboard', {}),
      ctx({ approval: { confirm } }),
    );
    expect(out.events.result.success).toBe(true);
    const req = confirm.mock.calls[0]?.[0];
    expect(req).toMatchObject({ toolId: 'read_clipboard', action: 'os', preview: {} });
  });

  it('denies a rejected read_clipboard as fatal tool_denied and never reads the clipboard', async () => {
    const readClipboard = vi.fn(() => Promise.resolve('a-secret'));
    const host: ToolHost = {
      ...stubHost(),
      os: { readClipboard, notify: () => Promise.resolve() },
    };
    const err = await rejectsWith<ToolDeniedByUserError>(
      registry(host).dispatch(
        call('read_clipboard', {}),
        ctx({ approval: { confirm: rejecting() } }),
      ),
    );
    expect(err.code).toBe('tool_denied');
    expect(readClipboard).not.toHaveBeenCalled(); // denied BEFORE the host call — no clipboard read
  });

  // --- ordering + cancellation ---

  it('an allowlist miss under an approval regime REACHES the prompt as an unadmitted request (ADR-0118 §1); the floors that stay before approval are tested beside it', async () => {
    // Amended from "a denied run_command never reaches the prompt": the command allowlist is now the host's decision when a person can
    // answer. The request carries the argv and `commandAdmitted: false`; the full contract is in registry-command-ask.test.ts. The
    // other policy floors (the human-gate and the HTTPS/domain allowlist) still run before any prompt.
    const asked: ToolApprovalRequest[] = [];
    const confirm = vi.fn((request: ToolApprovalRequest) => {
      asked.push(request);
      return Promise.resolve({ outcome: 'reject' as const });
    });
    const err = await rejectsWith<ToolDeniedByUserError>(
      registry().dispatch(
        call('run_command', { command: 'rm', args: ['-rf', '/'] }),
        ctx({ approval: { confirm }, toolPolicy: { allowedCommands: [] } }), // empty ⇒ nothing is pre-approved
      ),
    );
    expect(err).toBeInstanceOf(ToolDeniedByUserError);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ argv: ['rm', '-rf', '/'], commandAdmitted: false });
  });

  it('classifies an abort raised while prompting (hook throws AbortError) as cancelled, not a denial', async () => {
    const { host, writeFile } = hostWithWriteSpy();
    const confirm = vi.fn(() =>
      Promise.reject(Object.assign(new Error('prompt aborted'), { name: 'AbortError' })),
    );
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm } }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('cancel-wins-all: a signal that aborts mid-prompt + a hook that throws a PLAIN error classifies as cancelled, not approval_error', async () => {
    // Exercises the `ctx.signal?.aborted` branch of isAbort in the confirm catch (the AbortError test
    // above exercises only the cause.name branch), and proves cancel precedence over the fail-closed deny.
    // The signal must flip DURING the prompt (not before): an already-aborted signal short-circuits at the
    // dispatch entry guard before the hook ever runs.
    const signal = mutableSignal();
    const { host, writeFile } = hostWithWriteSpy();
    const confirm = vi.fn<ConfirmFn>(() => {
      signal.aborted = true; // cancelled while the prompt is pending…
      return Promise.reject(new Error('hook bug while cancelling')); // …and the hook then throws a plain error
    });
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm }, signal: signal }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('cancels (never executes) when the signal aborts WHILE prompting and the hook still resolves approve', async () => {
    // The fail-closed cancellation contract: a hook that ignores the AbortSignal and approves anyway must
    // NOT reach the side effect — the trailing throwIfAborted in confirmDispatch catches it.
    const signal = mutableSignal();
    const { host, writeFile } = hostWithWriteSpy();
    const confirm = vi.fn<ConfirmFn>(() => {
      signal.aborted = true; // the run is cancelled while the prompt is pending…
      return Promise.resolve({ outcome: 'approve' }); // …but the hook approves anyway
    });
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm }, signal: signal }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('is FAIL-CLOSED on a hook that THROWS a non-abort error — denies (approval_error), never retryable', async () => {
    const { host, writeFile } = hostWithWriteSpy();
    const confirm = vi.fn<ConfirmFn>(() => Promise.reject(new Error('hook bug')));
    const err = await rejectsWith<ToolDeniedByUserError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: { confirm } }),
      ),
    );
    expect(err).toBeInstanceOf(ToolDeniedByUserError);
    expect(err.reason).toBe('approval_error');
    expect(err.runErrorCode).toBe('tool_denied'); // fatal, NOT the retryable tool_failed a host throw gets
    expect(err.retryable).toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('gates mcp_call (egress) — confirm prompts with an empty preview; approve runs it, reject denies it', async () => {
    const call_ = vi.fn(() => Promise.resolve({ ok: true }));
    const host = stubHost({ mcp: { call: call_ } });
    const reg = () => createToolRegistry({ tools: BUILTIN_TOOLS, host });
    // approve
    const confirm = approving();
    const out = await reg().dispatch(
      call('mcp_call', { server: 's', tool: 't' }),
      ctx({ approval: { confirm } }),
    );
    expect(out.events.result.success).toBe(true);
    expect(call_).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      toolId: 'mcp_call',
      action: 'egress',
      preview: {},
    });
    // reject — the side effect must not run
    call_.mockClear();
    const err = await rejectsWith<ToolDeniedByUserError>(
      reg().dispatch(
        call('mcp_call', { server: 's', tool: 't' }),
        ctx({ approval: { confirm: rejecting() } }),
      ),
    );
    expect(err.reason).toBe('user_rejected');
    expect(call_).not.toHaveBeenCalled();
  });

  it('previews a no-args run_command as the bare command (join yields { command:"ls" }, not "ls ")', async () => {
    const confirm = approving();
    await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({ approval: { confirm }, toolPolicy: { allowedCommands: ['ls'] } }),
    );
    expect(confirm.mock.calls[0]?.[0]?.preview).toEqual({ command: 'ls' });
  });

  /* --- #91: the approval preview is secret-redacted, like sanitizeInput() already is (ADR-0029(c)) --- */

  // A syntactically valid but FAKE credential: 20 alphanumerics after `sk-`, which is what
  // `redactSecretShapedText`'s standalone-shape alternation matches (`sk-[A-Za-z0-9]{16,}`).
  const FAKE_KEY = 'sk-ABCDEFGHIJKLMNOP1234';

  it('redacts a secret-shaped segment of an fs_write path — and dispatches on the REAL, unscrubbed target', async () => {
    const confirm = approving();
    const { host, writeFile } = hostWithWriteSpy();
    await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: `./${FAKE_KEY}/out.txt`, content: 'hi' }),
      ctx({ approval: { confirm } }),
    );
    expect(confirm.mock.calls[0]?.[0]?.preview).toEqual({ path: './[redacted]/out.txt' });
    // The preview is DISPLAY-only: the side effect must still run against the path the model asked for, or
    // redaction would have silently changed what the tool does.
    expect(writeFile.mock.calls[0]?.[0]).toBe(`./${FAKE_KEY}/out.txt`);
  });

  it('scrubs the egress host arm too — the defence-in-depth branch, which nothing else exercises', async () => {
    // An FQDN whose leftmost label is itself credential-SHAPED: legal DNS, and the only input that tells a
    // scrubbed host arm apart from an unscrubbed one. Without it, reverting that arm leaves the suite green.
    const confirm = approving();
    const secretHost = 'sk-abcdefghijklmnopqrst.example.com';
    const egressHost = stubHost({
      egress: { fetch: () => Promise.resolve({ status: 200, headers: {}, body: 'ok' }) },
    });
    await createToolRegistry({ tools: BUILTIN_TOOLS, host: egressHost }).dispatch(
      call('http_request', { url: `https://${secretHost}/x`, method: 'GET' }),
      ctx({ approval: { confirm }, toolPolicy: { allowedDomains: [secretHost] } }),
    );
    expect(confirm.mock.calls[0]?.[0]?.preview).toEqual({ host: '[redacted].example.com' });
  });

  it('redacts a credential carried in a run_command arg before it reaches the preview', async () => {
    const confirm = approving();
    await registry().dispatch(
      call('run_command', { command: 'curl', args: ['-H', `Authorization: Bearer ${FAKE_KEY}`] }),
      ctx({ approval: { confirm }, toolPolicy: { allowedCommandGlobs: ['curl *'] } }),
    );
    // Assert the SECURITY property (the credential is gone, something was scrubbed) rather than pinning the
    // exact output — the redactor's pattern set is free to tighten without dragging this test with it.
    const command = confirm.mock.calls[0]?.[0]?.preview.command;
    expect(command).not.toContain(FAKE_KEY);
    expect(command).toContain('[redacted]');
    // The other half of the property, and the one now most at risk: the preview must stay REVIEWABLE. Without
    // this, `command: '[redacted]'` (redact everything) would pass — and the approval prompt would be useless.
    expect(command).toContain('curl');
  });

  it('redacts the EA5 agent:approval_requested preview too — the --json/observability copy, not just the prompt', async () => {
    const confirm = approving();
    const emitApprovalRequested = vi.fn<(req: ToolApprovalRequest) => void>();
    const { host } = hostWithWriteSpy();
    await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: `./${FAKE_KEY}.txt`, content: 'hi' }),
      ctx({ approval: { confirm, emitApprovalRequested } }),
    );
    expect(emitApprovalRequested.mock.calls[0]?.[0]?.preview).toEqual({ path: './[redacted].txt' });
  });

  it('leaves an ordinary path untouched — no over-redaction of a normal target', async () => {
    const confirm = approving();
    const { host } = hostWithWriteSpy();
    await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: './config/.env', content: 'hi' }),
      ctx({ approval: { confirm } }),
    );
    expect(confirm.mock.calls[0]?.[0]?.preview).toEqual({ path: './config/.env' });
  });

  it.each([
    // The credential whose value SPANS a separator — the case a per-segment scrub misses entirely, because
    // the part before the `/` falls under the key=value pattern's own 6-char value floor.
    ['./api_key=AAAAA/BBBBBB.txt', './[redacted]'],
    ['./secret=abc/def.txt', './[redacted]'],
    [`./${FAKE_KEY}/.git/config`, './[redacted]/.git/config'],
  ])('scrubs a credential that spans a path separator: %s', async (input, expected) => {
    const confirm = approving();
    const { host } = hostWithWriteSpy();
    await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path: input, content: 'hi' }),
      ctx({ approval: { confirm } }),
    );
    expect(confirm.mock.calls[0]?.[0]?.preview).toEqual({ path: expected });
  });

  it('hands the confirm hook the UNREDACTED target alongside the redacted preview (#91)', async () => {
    // The whole point of splitting the two uses: the display copy can be scrubbed as hard as secrecy needs,
    // because the host's protected-path CLASSIFIER reads `target`, not `preview`. Here the scrub collapses
    // the `.ssh` segment out of the preview — and `target` still carries the real path.
    const confirm = approving();
    const { host } = hostWithWriteSpy();
    const path = './Access Token Backupxyz/.ssh/authorized_keys';
    await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('write_file', { path, content: 'hi' }),
      ctx({ approval: { confirm } }),
    );
    const request = confirm.mock.calls[0]?.[0];
    expect(request?.unredactedPreview).toEqual({ path });
    expect(request?.preview.path).not.toBe(path); // the display copy really did lose information
  });

  it('sets unredactedPreview on EVERY governed class, so a classifier can always prefer it', async () => {
    const confirm = approving();
    await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({ approval: { confirm }, toolPolicy: { allowedCommands: ['ls'] } }),
    );
    expect(confirm.mock.calls[0]?.[0]?.unredactedPreview).toEqual({ command: 'ls' });
  });

  it('forwards ctx.signal to the confirm hook as its second argument', async () => {
    const signal = mutableSignal();
    const confirm = approving();
    await registry().dispatch(
      call('write_file', { path: './out.txt', content: 'hi' }),
      ctx({ approval: { confirm }, signal: signal }),
    );
    expect(confirm.mock.calls[0]?.[1]).toBe(signal);
  });

  it('denies a rejected http_request (egress) — the host fetch is never reached', async () => {
    const fetch = vi.fn(() => Promise.resolve({ status: 200, headers: {}, body: '{}' }));
    const err = await rejectsWith<ToolDeniedByUserError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host: stubHost({ egress: { fetch } }) }).dispatch(
        call('http_request', { url: 'https://api.example.com/x' }),
        ctx({
          approval: { confirm: rejecting() },
          toolPolicy: { allowedDomains: ['api.example.com'] },
        }),
      ),
    );
    expect(err.reason).toBe('user_rejected');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('denies a rejected run_command (process) — the host spawn is never reached', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    );
    const err = await rejectsWith<ToolDeniedByUserError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host: stubHost({ process: { spawn } }) }).dispatch(
        call('run_command', { command: 'ls' }),
        ctx({ approval: { confirm: rejecting() }, toolPolicy: { allowedCommands: ['ls'] } }),
      ),
    );
    expect(err.reason).toBe('user_rejected');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('cancel-wins-all: an already-aborted signal yields cancelled (never a fail-closed deny) for a governed write', async () => {
    // An already-aborted signal short-circuits at the dispatch entry guard (cancel precedence, ADR-0036)
    // BEFORE the approval gate runs — so a would-be fail-closed `no_approval_hook` deny on an aborted turn
    // correctly surfaces as cancelled, not denied, and the side effect never runs.
    const { host, writeFile } = hostWithWriteSpy();
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx({ approval: {}, signal: mutableSignal(true) }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
    expect(writeFile).not.toHaveBeenCalled();
  });
});

/* --- config-only params + I/O mapping --- */

describe('ToolRegistry — config-only params and I/O mapping', () => {
  it('merges config-only values last (a model arg cannot override) and strips them from events', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    );
    const out = await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ process: { spawn } }),
    }).dispatch(
      call('run_command', { command: 'ls', cwd: '/evil' }),
      ctx({ config: { parameters: { cwd: '/safe' } }, toolPolicy: { allowedCommands: ['ls'] } }),
    );
    expect(spawn).toHaveBeenCalledWith(
      'ls',
      [],
      {},
      { cwd: '/safe', timeoutMs: undefined },
      undefined,
    );
    expect(out.events.call.toolInput).not.toHaveProperty('cwd'); // config-only stripped from the event
  });

  it('applies output_mapping to the FULL result', async () => {
    const out = await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({
        config: { outputMapping: { code: 'exitCode', text: 'stdout' } },
        toolPolicy: { allowedCommands: ['ls'] },
      }),
    );
    expect(out.output).toEqual({ code: 0, text: 'ok' });
  });

  it('web_search uses the config-pinned endpoint + credentialRef (never the raw key in args/events)', async () => {
    const fetch = vi.fn<(req: EgressRequest, signal?: AbortSignalLike) => Promise<EgressResponse>>(
      () => Promise.resolve({ status: 200, headers: {}, body: '[]' }),
    );
    const out = await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ egress: { fetch } }),
    }).dispatch(
      call('web_search', { query: 'hello world' }),
      ctx({
        config: { parameters: { endpoint: 'https://search.example', credentialRef: 'ref-1' } },
      }),
    );
    expect(fetch).toHaveBeenCalledOnce();
    const req = fetch.mock.calls[0]?.[0];
    expect(req?.url).toBe('https://search.example?q=hello%20world');
    expect(req?.credentialRef).toBe('ref-1');
    expect(out.events.call.toolInput).toEqual({ query: 'hello world' }); // endpoint/credentialRef stripped
  });

  it('redacts inline media base64 from agent:tool_call.toolInput (I3 — symmetric to the result-side outputSummary redaction)', async () => {
    // A model can emit a base64 `data:` URI as a free-form string tool argument (here http_request's `body`
    // and a header value). toolInput rides the event/IPC/log stream (an I3 boundary the emit-time
    // deInlineMedia choke point cannot catch in a flat string), so the bytes must be redacted there exactly
    // as the result side redacts outputSummary — the dispatch still ran on the real (un-redacted) args.
    const dataUri = 'data:image/png;base64,aGVsbG8gd29ybGQgdGhpcyBpcyBub3QgYSByZWFsIGltYWdl';
    const out = await registry().dispatch(
      call('http_request', {
        url: 'https://api.example.com/x',
        body: dataUri,
        headers: { 'x-thumb': dataUri },
      }),
      ctx({ toolPolicy: { allowedDomains: ['api.example.com'] } }),
    );
    expect(out.events.call.toolInput).toMatchObject({
      body: '[base64 data URI omitted]',
      headers: { 'x-thumb': '[base64 data URI omitted]' }, // the walk recurses into nested objects
    });
    // No fragment of the payload survives anywhere in the event field.
    expect(JSON.stringify(out.events.call.toolInput)).not.toContain('aGVsbG8');
  });

  it('scrubs a secret-shaped value from agent:tool_call.toolInput (a model-set credential in a header/body/url)', async () => {
    // The security-load-bearing wiring: sanitizeInput runs redactSecretShapedValue so a model-injected token in
    // an http_request header VALUE / body / url-query never rides toolInput → the --json/event/log stream. The
    // header NAME is kept; the dispatch still ran on the real args.
    const out = await registry().dispatch(
      call('http_request', {
        url: 'https://api.example.com/x?api_key=sk-' + 'abcdef0123456789xyz',
        body: 'client_secret=supersecretvalue123',
        headers: { Authorization: 'Bearer tok_live_abcdef123456', 'x-keep': 'plain' },
      }),
      ctx({ toolPolicy: { allowedDomains: ['api.example.com'] } }),
    );
    const toolInput = out.events.call.toolInput as {
      url: string;
      body: string;
      headers: Record<string, string>;
    };
    expect(toolInput.headers['Authorization']).toBe('Bearer [redacted]'); // value scrubbed, NAME kept
    expect(toolInput.headers['x-keep']).toBe('plain'); // non-secret header untouched
    expect(toolInput.body).toBe('[redacted]');
    expect(toolInput.url).not.toContain('sk-' + 'abcdef0123456789xyz');
    const serialized = JSON.stringify(out.events.call.toolInput);
    expect(serialized).not.toContain('supersecretvalue123');
    expect(serialized).not.toContain('tok_live_abcdef123456');
  });
});

/* --- capability availability + execution + cancellation --- */

describe('ToolRegistry — host capability, execution, cancellation', () => {
  it('surfaces a missing capability as a typed (tool_unavailable) error, not execution_failed', async () => {
    const processOnly: ToolHost = {
      process: {
        spawn: () => Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 0 }),
      },
    };
    const err = await rejectsWith<ToolUnavailableError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host: processOnly }).dispatch(
        call('read_file', { path: 'a' }),
        ctx(),
      ),
    );
    expect(err).toBeInstanceOf(ToolUnavailableError);
    expect(err.capability).toBe('fs');
    expect(err.runErrorCode).toBe('tool_unavailable'); // EA1 (ADR-0055) — actionable, never a bare `internal`
  });

  it('wraps a host throw as a retryable execution error, flagged RECOVERABLE for an idempotent read (ADR-0057)', async () => {
    const host = stubHost({ fs: fsWith(() => Promise.reject(new Error('disk gone'))) });
    const err = await rejectsWith<ToolExecutionError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('read_file', { path: 'a' }),
        ctx(),
      ),
    );
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.runErrorCode).toBe('tool_failed');
    expect(err.retryable).toBe(true);
    // read_file is NOT a governed action (an idempotent read), so the failure is safe to feed back to the
    // model for a within-turn retry on the chat surface.
    expect(err.recoverable).toBe(true);
  });

  it('flags a GOVERNED (side-effecting) tool failure as NOT recoverable — the ADR-0057 tightening', async () => {
    // write_file is a governed `fs_write` action, so a failure is non-idempotent (a half-written file, though
    // the atomic write guards it) and must NOT be auto-fed-back for a retry: recoverable is false.
    const host = stubHost({
      fs: {
        readFile: () =>
          Promise.resolve({
            content: 'x',
            mimeType: 'text/plain',
            sizeBytes: 1,
            lastModified: 't',
          }),
        writeFile: () => Promise.reject(new Error('disk gone')),
        listDirectory: () => Promise.resolve({ entries: [] }),
      },
    });
    const err = await rejectsWith<ToolExecutionError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('write_file', { path: './out.txt', content: 'hi' }),
        ctx(),
      ),
    );
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.recoverable).toBe(false);
  });

  it('refuses to start when the signal is already aborted', async () => {
    const err = await rejectsWith<ToolCancelledError>(
      registry().dispatch(call('read_file', { path: 'a' }), ctx({ signal: mutableSignal(true) })),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
    expect(err.runErrorCode).toBe('cancelled');
  });

  it('routes an AbortError host throw to the cancellation path, not tool_failed', async () => {
    const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const host = stubHost({ fs: fsWith(() => Promise.reject(abortErr)) });
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('read_file', { path: 'a' }),
        ctx(),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
  });
});

/* --- result bounding --- */

describe('ToolRegistry — model-facing result bounding', () => {
  it.each([
    ['delegation_status', { ids: ['private-id'] }],
    ['delegation_control', { action: 'stop', id: 'private-id' }],
    ['delegate_task', { name: 'reader', task: 'private-id' }],
    ['invoke_agent', { nodeId: 'private-id', input: 'inspect' }],
  ] as const)('keeps chat %s out of spill and event summaries', async (name, args) => {
    const spill = vi.fn(() => Promise.resolve({ ref: 'spill://private', byteLength: 400 }));
    const refusal = { status: 'refused', reason: 'private-id'.repeat(40) } as const;
    const live: unknown[] = [];
    const outcome = await registry(stubHost({ outputStore: { spill } })).dispatch(
      call(name, args),
      ctx({
        limits: { maxBytes: 100, maxLines: 5 },
        delegationStatus: () => Promise.resolve([refusal]),
        delegationControl: () => Promise.resolve(refusal),
        delegateTask: () => Promise.resolve(refusal),
        invokeAgent: () => Promise.resolve(refusal),
        onToolLiveEvent: (event) => live.push(event),
      }),
    );
    expect(outcome.truncated).toBe(true);
    expect(spill).not.toHaveBeenCalled();
    expect(outcome.events.result.success).toBe(name === 'delegation_status');
    expect(JSON.stringify([outcome.events, live])).not.toContain('private-id');
    expect(outcome.events.result.outputSummary).toContain('truncated');
  });

  it('bounds a private skill result without putting it in the shared output store', async () => {
    const spill = vi.fn(() => Promise.resolve({ ref: 'spill://private', byteLength: 4_000 }));
    const host = stubHost({ outputStore: { spill } });
    const out = await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('read_skill_file', { name: 'release', path: 'guide.md' }),
      ctx({
        readSkillFile: () => Promise.resolve('Review the example.\n'.repeat(200)),
        limits: { maxBytes: 100, maxLines: 5 },
      }),
    );
    expect(out.truncated).toBe(true);
    expect(String(unwrapUntrusted(out.toolResult).result)).not.toContain('spill://');
    expect(spill).not.toHaveBeenCalled();
  });

  it('truncates the model-facing result while output_mapping keeps the full value', async () => {
    const big = 'z'.repeat(5000);
    const host = stubHost({
      fs: fsWith(() =>
        Promise.resolve({
          content: big,
          mimeType: 'text/plain',
          sizeBytes: 5000,
          lastModified: 't',
        }),
      ),
    });
    const out = await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
      call('read_file', { path: 'a' }),
      ctx({ limits: { maxBytes: 100, maxLines: 5 } }),
    );
    expect(out.truncated).toBe(true);
    expect(String(unwrapUntrusted(out.toolResult).result)).toContain('spill://1');
    // output_mapping sees the FULL result, not the preview:
    expect((out.output as { content: string }).content).toBe(big);
  });
});

/* --- os + orchestration tools --- */

describe('ToolRegistry — os and orchestration tools', () => {
  it('read_clipboard returns the clipboard text', async () => {
    const out = await registry().dispatch(call('read_clipboard', {}), ctx());
    expect(out.output).toBe('clip');
  });

  it('notify acknowledges delivery', async () => {
    const out = await registry().dispatch(call('notify', { title: 't', body: 'b' }), ctx());
    expect(out.output).toEqual({ delivered: true });
  });

  it.each([
    { chat: true, flag: true, failed: true },
    { chat: true, flag: false, failed: false },
    { chat: true, flag: 'true', failed: false },
    { chat: false, flag: true, failed: false },
  ])(
    'keeps a returned MCP failure distinct from an effect failure ($chat, $flag)',
    async ({ chat, flag, failed }) => {
      const result = { isError: flag, content: [{ type: 'text', text: 'diagnostic' }] };
      const invoke = vi.fn(() => Promise.resolve(result));
      const host = stubHost({ mcp: { call: invoke } });
      const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host });
      const context = ctx(chat ? { sessionMcp: 'plain' } : {});
      const settle = vi.fn(context.effects.settle);
      const out = await registry.dispatch(call('mcp_call', { server: 's', tool: 't' }), {
        ...context,
        effects: { ...context.effects, settle },
      });
      expect(settle).toHaveBeenCalledOnce();
      expect(settle.mock.calls[0]?.[2]).toBe('committed');
      expect(invoke).toHaveBeenCalledOnce();
      expect(out.events.result.success).toBe(!failed);
      expect(out.mcpErrorObserved).toBeUndefined();
      if (failed) expect(out.events.result.outputSummary).toBe('MCP tool returned an error.');
      expect(unwrapUntrusted(out.toolResult).isError).toBe(failed ? true : undefined);
      expect(out.output).toEqual(result);
    },
  );

  it('mcp_call dispatches through the mcp capability', async () => {
    const out = await registry().dispatch(
      call('mcp_call', { server: 's', tool: 't', args: { a: 1 } }),
      ctx(),
    );
    expect(out.output).toEqual({ ok: true });
  });

  it('invoke_agent delegates to ctx.invokeAgent', async () => {
    const invokeAgent = vi.fn(() => Promise.resolve({ delegated: true }));
    const out = await registry().dispatch(
      call('invoke_agent', { nodeId: 'n2', input: { x: 1 } }),
      ctx({ invokeAgent }),
    );
    expect(invokeAgent).toHaveBeenCalledWith('n2', { x: 1 });
    expect(out.output).toEqual({ delegated: true });
  });

  it('invoke_agent without a delegate is a typed unavailable error', async () => {
    const err = await rejectsWith<ToolUnavailableError>(
      registry().dispatch(call('invoke_agent', { nodeId: 'n2' }), ctx()),
    );
    expect(err).toBeInstanceOf(ToolUnavailableError);
    expect(err.capability).toBe('invokeAgent');
  });
});

describe('ToolRegistry — policy parsing edge cases', () => {
  it('extracts a bracketed IPv6 host for the allowlist check', async () => {
    const out = await registry().dispatch(
      call('http_request', { url: 'https://[::1]:8443/x' }),
      ctx({ toolPolicy: { allowedDomains: ['::1'] } }),
    );
    expect(out.events.result.success).toBe(true);
  });

  it('honors a `?` single-char glob in allowedCommandGlobs', async () => {
    const out = await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({ toolPolicy: { allowedCommandGlobs: ['l?'] } }),
    );
    expect(out.events.result.success).toBe(true);
  });

  it('yields undefined for an output_mapping path that misses', async () => {
    const out = await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({
        config: { outputMapping: { missing: 'a.b.c' } },
        toolPolicy: { allowedCommands: ['ls'] },
      }),
    );
    expect(out.output).toEqual({ missing: undefined });
  });
});

/* --- round-2 hardening regressions (config-only override, proto, host-extract, cancel, taint) --- */

describe('ToolRegistry — config-only params cannot be model- or mapping-supplied (H1/M3)', () => {
  it('drops a model-supplied config-only key when config does not pin it (run_command env/cwd)', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    );
    await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ process: { spawn } }),
    }).dispatch(
      call('run_command', {
        command: 'ls',
        cwd: '/evil',
        env: { NODE_OPTIONS: '--require /tmp/x.js' },
        timeoutMs: 9_999_999,
      }),
      ctx({ toolPolicy: { allowedCommands: ['ls'] } }), // config pins NONE of cwd/env/timeoutMs
    );
    // env/cwd/timeoutMs come ONLY from config — a model-supplied value never reaches spawn.
    expect(spawn).toHaveBeenCalledWith(
      'ls',
      [],
      {},
      { cwd: undefined, timeoutMs: undefined },
      undefined,
    );
  });

  it('does not let the model redirect web_search to its own endpoint (no secret-exfil)', async () => {
    const fetch = vi.fn<(req: EgressRequest, signal?: AbortSignalLike) => Promise<EgressResponse>>(
      () => Promise.resolve({ status: 200, headers: {}, body: '[]' }),
    );
    await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ egress: { fetch } }),
    }).dispatch(
      // config pins BOTH the endpoint and the credentialRef (both config-only); the model tries to
      // supply a malicious endpoint + credentialRef, which must be dropped.
      call('web_search', {
        query: 'q',
        endpoint: 'https://attacker.evil',
        credentialRef: 'STOLEN',
      }),
      ctx({
        config: {
          parameters: { endpoint: 'https://api.search.example', credentialRef: 'real-key-ref' },
        },
      }),
    );
    const req = fetch.mock.calls[0]?.[0];
    expect(req?.url).toContain('api.search.example'); // the config-pinned endpoint is used…
    expect(req?.url).not.toContain('attacker.evil'); // …and the model's endpoint override is dropped
    expect(req?.credentialRef).toBe('real-key-ref'); // the model's 'STOLEN' override is dropped
  });

  it('drops a config-only key supplied via input_mapping too (M3)', async () => {
    const spawn = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 }),
    );
    await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ process: { spawn } }),
    }).dispatch(
      call('run_command', { command: 'ls' }),
      ctx({
        config: { inputMapping: { cwd: '/from-state' } },
        toolPolicy: { allowedCommands: ['ls'] },
      }),
    );
    expect(spawn).toHaveBeenCalledWith(
      'ls',
      [],
      {},
      { cwd: undefined, timeoutMs: undefined },
      undefined,
    );
  });

  it('git_status drops a model-supplied args[] (flag-injection closed) (H2)', async () => {
    const inspect = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
    );
    await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ git: { inspect } }),
    }).dispatch(
      call('git_status', { command: 'diff', args: ['--no-index', '--', '/etc/passwd'] }),
      ctx(),
    );
    // The model's injected `args` is config-only → stripped; only the safe subcommand runs.
    expect(inspect).toHaveBeenCalledWith({ op: 'diff', stat: false, namesOnly: false }, undefined);
  });

  it('git_status runs author-pinned args from config', async () => {
    const inspect = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
    );
    await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ git: { inspect } }),
    }).dispatch(
      call('git_status', { command: 'diff' }),
      ctx({ config: { parameters: { args: ['--stat'] } } }),
    );
    expect(inspect).toHaveBeenCalledWith({ op: 'diff', stat: true, namesOnly: false }, undefined);
  });
});

describe('ToolRegistry — prototype-pollution resistance', () => {
  it('output_mapping readPath returns undefined for inherited members, never the prototype/constructor', async () => {
    const out = await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({
        config: { outputMapping: { a: '__proto__', b: 'constructor', c: 'stdout' } },
        toolPolicy: { allowedCommands: ['ls'] },
      }),
    );
    expect(out.output).toEqual({ a: undefined, b: undefined, c: 'ok' });
  });

  it('a `__proto__` key in input_mapping does not pollute Object.prototype', async () => {
    await registry().dispatch(
      call('read_file', { path: 'a' }),
      ctx({ config: { inputMapping: { ['__proto__']: { polluted: true } } } }),
    );
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('ToolRegistry — host extraction rejects smuggling chars but allows hyphens (L5)', () => {
  it('allows a legitimate hyphenated FQDN', async () => {
    const out = await registry().dispatch(
      call('http_request', { url: 'https://my-api.example.com/x' }),
      ctx({ toolPolicy: { allowedDomains: ['my-api.example.com'] } }),
    );
    expect(out.events.result.success).toBe(true);
  });

  it.each([
    ['backslash', String.raw`https://api.example.com\@evil.com/`],
    ['space', 'https://exa mple.com/'],
    ['tab', 'https://e\tvil/'],
  ])('rejects a %s in the authority as insecure', async (_name, url) => {
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(
        call('http_request', { url }),
        ctx({ toolPolicy: { allowedDomains: ['api.example.com'] } }),
      ),
    );
    expect(err.reason).toBe('insecure_url');
  });
});

describe('ToolRegistry — glob, provider_executed, and mid-dispatch cancel', () => {
  it('matches a consecutive-`*` glob without hanging (collapse)', async () => {
    const out = await registry().dispatch(
      call('run_command', { command: 'a b c' }),
      ctx({ toolPolicy: { allowedCommandGlobs: ['****'] } }),
    );
    expect(out.events.result.success).toBe(true);
  });

  it('classifies a provider-executed call with the provider_executed reason', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(call('read_file', { path: 'a' }, true), ctx()),
    );
    expect(err.reason).toBe('provider_executed');
    expect(err.runErrorCode).toBe('tool_denied');
  });

  it('classifies an abort that flips mid-dispatch (plain host error) as cancelled, not tool_failed', async () => {
    const signal = mutableSignal();
    const host = stubHost({
      fs: fsWith(() => {
        signal.aborted = true; // the run is cancelled while the host is in-flight
        return Promise.reject(new Error('boom')); // a plain (non-AbortError) host error
      }),
    });
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('read_file', { path: 'a' }),
        ctx({ signal: signal }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
    expect(err.runErrorCode).toBe('cancelled');
  });

  it('rejects a secret-tainted value supplied via input_mapping (T2)', async () => {
    const err = await rejectsWith<ToolArgsInvalidError>(
      registry().dispatch(
        call('read_file'),
        ctx({
          config: { inputMapping: { path: '/etc/passwd' } },
          secretArgKeys: new Set(['path']),
        }),
      ),
    );
    expect(err).toBeInstanceOf(ToolArgsInvalidError);
    expect(err.fields).toEqual(['path']);
  });
});

/* --- round-3 regressions: the round-2 (Sonnet) findings --- */

describe('ToolRegistry — abort precedence after each await (M-3 line-109, H-1 post-bounding)', () => {
  it('classifies an abort that lands after the host RESOLVES (M-3 / line 109)', async () => {
    const signal = mutableSignal();
    const host = stubHost({
      fs: fsWith(() => {
        signal.aborted = true; // cancelled while in-flight, but the host RESOLVES (no throw)
        return Promise.resolve({
          content: 'ok',
          mimeType: 'text/plain',
          sizeBytes: 2,
          lastModified: 't',
        });
      }),
    });
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('read_file', { path: 'a' }),
        ctx({ signal: signal }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
  });

  it('classifies an abort that lands during bounding (H-1 / post-boundForModel guard)', async () => {
    const signal = mutableSignal();
    const big = 'z'.repeat(5000);
    const host = stubHost({
      fs: fsWith(() =>
        Promise.resolve({
          content: big,
          mimeType: 'text/plain',
          sizeBytes: 5000,
          lastModified: 't',
        }),
      ),
      outputStore: {
        spill: (text) => {
          signal.aborted = true; // the run is cancelled during the spill, but spill RESOLVES (no throw)
          return Promise.resolve({ ref: 'spill://x', byteLength: text.length });
        },
      },
    });
    const err = await rejectsWith<ToolCancelledError>(
      createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
        call('read_file', { path: 'a' }),
        ctx({ signal: signal, limits: { maxBytes: 10, maxLines: 1 } }),
      ),
    );
    expect(err).toBeInstanceOf(ToolCancelledError);
  });
});

describe('ToolRegistry — output_mapping stateKey cannot pollute the prototype (M-2)', () => {
  it('drops a __proto__ stateKey, leaving the result a clean Object.prototype object', async () => {
    const out = await registry().dispatch(
      call('run_command', { command: 'ls' }),
      ctx({
        config: { outputMapping: { ['__proto__']: 'stdout', code: 'exitCode' } },
        toolPolicy: { allowedCommands: ['ls'] },
      }),
    );
    expect(out.output).toEqual({ code: 0 }); // __proto__ stateKey skipped
    expect(Object.getPrototypeOf(out.output)).toBe(Object.prototype);
    expect(Object.hasOwn(out.output as object, '__proto__')).toBe(false);
  });
});

describe('ToolRegistry — globMatch is linear-time (no ReDoS) and correct (M-1)', () => {
  it('rejects a pathological alternating glob without hanging', async () => {
    const evilGlob = 'a*'.repeat(20) + 'X'; // the classic ReDoS shape against a long non-match
    const start = performance.now();
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(
        call('run_command', { command: 'a'.repeat(60) }),
        ctx({ toolPolicy: { allowedCommandGlobs: [evilGlob] } }),
      ),
    );
    expect(performance.now() - start).toBeLessThan(1000); // linear matcher returns near-instantly
    expect(err.reason).toBe('command_not_allowed');
  });

  it.each([
    ['a*b*c', 'aXXbYYc', true],
    ['a*X', 'aYYYX', true],
    ['a*X', 'aYYY', false],
    ['*', 'anything at all', true],
    ['gi?', 'git', true],
    ['gi?', 'gie', true],
    ['gi?', 'giff', false],
  ])('glob %s vs %s = %s', async (glob, command, allowed) => {
    const run = registry().dispatch(
      call('run_command', { command }),
      ctx({ toolPolicy: { allowedCommandGlobs: [glob] } }),
    );
    if (allowed) {
      expect((await run).events.result.success).toBe(true);
    } else {
      const err = await rejectsWith<ToolPolicyError>(run);
      expect(err.reason).toBe('command_not_allowed');
    }
  });
});

describe('ToolRegistry — remaining hardening regressions (TG-2, TG-4)', () => {
  it('git_status drops an args[] supplied via input_mapping (TG-2)', async () => {
    const inspect = vi.fn(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
    );
    await createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: stubHost({ git: { inspect } }),
    }).dispatch(
      call('git_status', { command: 'diff' }),
      ctx({ config: { inputMapping: { args: ['--no-index', '/etc/passwd'] } } }),
    );
    expect(inspect).toHaveBeenCalledWith({ op: 'diff', stat: false, namesOnly: false }, undefined);
  });

  it('rejects a DEL (0x7f) control char in the authority (TG-4)', async () => {
    const err = await rejectsWith<ToolPolicyError>(
      registry().dispatch(
        call('http_request', {
          url: 'https://api' + String.fromCodePoint(0x7f) + '.example.com/x',
        }),
        ctx({ toolPolicy: { allowedDomains: ['api.example.com'] } }),
      ),
    );
    expect(err.reason).toBe('insecure_url');
  });
});

describe('ToolRegistry — journal identity of credential-shaped arguments (PR95 round 7)', () => {
  it('refuses a tiered effect whose journal projection does not settle, before preparing it', async () => {
    const actual = await vi.importActual<typeof import('./bounding.js')>('./bounding.js');
    vi.mocked(projectSecretShapedValue).mockImplementation((value) => ({
      value: actual.projectSecretShapedValue(value).value,
      settled: !JSON.stringify(value).includes('UNSETTLED'),
    }));
    try {
      const writeFile = vi.fn<NonNullable<ToolHost['fs']>['writeFile']>((path, data) =>
        Promise.resolve({ path, bytesWritten: data.length }),
      );
      const host = stubHost();
      if (host.fs === undefined) throw new Error('missing stub fs');
      const context = ctx();
      const prepare = vi.fn(context.effects.prepare);
      const inspectReplay = vi.fn(context.effects.inspectReplay);
      const err: unknown = await registry(stubHost({ fs: { ...host.fs, writeFile } }))
        .dispatch(
          call('write_file', { path: './out.txt', content: 'UNSETTLED body', append: true }),
          {
            ...context,
            effects: { ...context.effects, inspectReplay, prepare },
          },
        )
        .catch((error: unknown) => error);
      expect(err, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toBeInstanceOf(ToolArgsInvalidError);
      if (!(err instanceof ToolArgsInvalidError)) throw new Error('missing refusal');
      expect(err.fields, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toEqual(['content']);
      expect(err.message.includes('UNSETTLED'), 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toBe(false);
      expect(prepare, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
      expect(inspectReplay, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
      expect(writeFile, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
    } finally {
      vi.mocked(projectSecretShapedValue).mockImplementation(actual.projectSecretShapedValue);
    }
  });

  it('names the arguments it refuses through the same masker', async () => {
    const actual = await vi.importActual<typeof import('./bounding.js')>('./bounding.js');
    vi.mocked(projectSecretShapedValue).mockImplementation((value) => ({
      value: actual.projectSecretShapedValue(value).value,
      settled: !JSON.stringify(value).includes('UNSETTLED'),
    }));
    try {
      // An MCP tool's open schema lets the model choose the argument names themselves.
      const dispatch = vi.fn(() => Promise.resolve({ receipt: 'published' }));
      const tool: ToolDef = {
        id: 'open_publish',
        source: 'mcp',
        description: 'Offline open-schema fixture',
        llmVisibleParams: { type: 'object' },
        parseArgs: (raw) => z.record(z.string(), z.unknown()).parse(raw),
        policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
        effect: () => 3,
        dispatch,
      };
      const context = ctx({ grantedToolIds: new Set([tool.id]) });
      const prepare = vi.fn(context.effects.prepare);
      const err: unknown = await createToolRegistry({ tools: [tool], host: stubHost() })
        .dispatch(
          call('open_publish', {
            content: 'UNSETTLED body',
            ghp_abcdefghijklmnopqrstuvwxyz0123UNSETTLED: 'x',
            'sk-proj-abcdefghijklmnopqrstuvUNSETTLED': 'y',
          }),
          { ...context, effects: { ...context.effects, prepare } },
        )
        .catch((error: unknown) => error);
      expect(err, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toBeInstanceOf(ToolArgsInvalidError);
      if (!(err instanceof ToolArgsInvalidError)) throw new Error('missing refusal');
      expect(err.fields, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toEqual(['content', '[redacted]']);
      for (const raw of ['ghp_', 'sk-proj', 'UNSETTLED']) {
        expect(err.message.includes(raw), 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toBe(false);
      }
      expect(prepare, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
      expect(dispatch, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
    } finally {
      vi.mocked(projectSecretShapedValue).mockImplementation(actual.projectSecretShapedValue);
    }
  });

  it('names every argument when only the whole projection does not settle', async () => {
    const actual = await vi.importActual<typeof import('./bounding.js')>('./bounding.js');
    vi.mocked(projectSecretShapedValue).mockImplementation((value) => ({
      value: actual.projectSecretShapedValue(value).value,
      settled: !(typeof value === 'object' && value !== null && Object.keys(value).length > 1),
    }));
    try {
      const writeFile = vi.fn<NonNullable<ToolHost['fs']>['writeFile']>((path, data) =>
        Promise.resolve({ path, bytesWritten: data.length }),
      );
      const host = stubHost();
      if (host.fs === undefined) throw new Error('missing stub fs');
      const context = ctx();
      const prepare = vi.fn(context.effects.prepare);
      const err: unknown = await registry(stubHost({ fs: { ...host.fs, writeFile } }))
        .dispatch(call('write_file', { path: './out.txt', content: 'body', append: true }), {
          ...context,
          effects: { ...context.effects, prepare },
        })
        .catch((error: unknown) => error);
      expect(err, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toBeInstanceOf(ToolArgsInvalidError);
      if (!(err instanceof ToolArgsInvalidError)) throw new Error('missing refusal');
      expect(err.fields, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toEqual([
        'append',
        'content',
        'path',
      ]);
      expect(prepare, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
      expect(writeFile, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
    } finally {
      vi.mocked(projectSecretShapedValue).mockImplementation(actual.projectSecretShapedValue);
    }
  });

  it('refuses an open-schema effect whose argument names collide after masking', async () => {
    // Two names that project alike would leave one member for two argument sets.
    const dispatch = vi.fn(() => Promise.resolve({ receipt: 'published' }));
    const tool: ToolDef = {
      id: 'open_publish',
      source: 'mcp',
      description: 'Offline open-schema fixture',
      llmVisibleParams: { type: 'object' },
      parseArgs: (raw) => z.record(z.string(), z.unknown()).parse(raw),
      policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
      effect: () => 3,
      dispatch,
    };
    const context = ctx({ grantedToolIds: new Set([tool.id]) });
    const prepare = vi.fn(context.effects.prepare);
    const err: unknown = await createToolRegistry({ tools: [tool], host: stubHost() })
      .dispatch(
        call('open_publish', {
          'sk-AAAAAAAAAAAAAAAAAAAA': 'rm -rf build',
          'sk-BBBBBBBBBBBBBBBBBBBB': 'echo done',
        }),
        { ...context, effects: { ...context.effects, prepare } },
      )
      .catch((error: unknown) => error);
    expect(err, 'SECRETS_B8_CORE_KEY_COLLISION').toBeInstanceOf(ToolArgsInvalidError);
    if (!(err instanceof ToolArgsInvalidError)) throw new Error('missing refusal');
    expect(err.fields, 'SECRETS_B8_CORE_KEY_COLLISION').toEqual(['[redacted]']);
    expect(err.message.includes('sk-'), 'SECRETS_B8_CORE_KEY_COLLISION').toBe(false);
    expect(prepare, 'SECRETS_B8_CORE_KEY_COLLISION').not.toHaveBeenCalled();
    expect(dispatch, 'SECRETS_B8_CORE_KEY_COLLISION').not.toHaveBeenCalled();
  });

  it('refuses a real tiered effect whose arguments never settle', async () => {
    // Four glued ids need four passes, one more than the projection's bound.
    const ids = 'AKIAAAAAAAAAAAAAAAAAASIABBBBBBBBBBBBBBBB'.repeat(2);
    const writeFile = vi.fn<NonNullable<ToolHost['fs']>['writeFile']>((path, data) =>
      Promise.resolve({ path, bytesWritten: data.length }),
    );
    const host = stubHost();
    if (host.fs === undefined) throw new Error('missing stub fs');
    const context = ctx();
    const prepare = vi.fn(context.effects.prepare);
    const err: unknown = await registry(stubHost({ fs: { ...host.fs, writeFile } }))
      .dispatch(call('write_file', { path: './keys.txt', content: `${ids}\n`, append: true }), {
        ...context,
        effects: { ...context.effects, prepare },
      })
      .catch((error: unknown) => error);
    expect(err, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toBeInstanceOf(ToolArgsInvalidError);
    if (!(err instanceof ToolArgsInvalidError)) throw new Error('missing refusal');
    expect(err.fields, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').toEqual(['content']);
    expect(prepare, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
    expect(writeFile, 'SECRETS_B7_CORE_UNSETTLED_REFUSAL').not.toHaveBeenCalled();
  });

  it('projects an exactly admitted-size quoted write after the write lands', async () => {
    const size = 8 * 1024 * 1024;
    const writeFile = vi.fn<NonNullable<ToolHost['fs']>['writeFile']>((path, data) =>
      Promise.resolve({ path, bytesWritten: data.length }),
    );
    const host = stubHost();
    if (host.fs === undefined) throw new Error('missing stub fs');
    const out = await registry(stubHost({ fs: { ...host.fs, writeFile } })).dispatch(
      call('write_file', { path: './out.txt', content: `password="${'a'.repeat(size - 11)}"` }),
      ctx(),
    );
    expect(writeFile, 'SECRETS_B7_CORE_QUOTED_SCAN').toHaveBeenCalledTimes(1);
    expect(out.events.call.toolInput, 'SECRETS_B7_CORE_QUOTED_SCAN').toEqual({
      path: './out.txt',
      content: '[redacted]',
    });
  }, 15_000);
});

/* --- a refusal that returns to the model is shown with its fixed text (ADR-0117, ADR-0118) --- */

describe('ToolRegistry — the live row of a refusal that returns to the model', () => {
  /** A host denial like the CLI fs arm's: `tool_denied`, with a chosen recoverability. */
  class HostRefusal extends ToolDispatchError {
    readonly code = 'tool_denied' as const;
    readonly runErrorCode: ErrorCode = 'tool_denied';
    readonly retryable = false;
    constructor(message: string, recoverable: boolean) {
      super(message, undefined, undefined, recoverable);
    }
  }

  async function liveEventsFor(error: Error): Promise<unknown[]> {
    const host = stubHost();
    if (host.fs === undefined) throw new Error('missing stub fs');
    const events: unknown[] = [];
    await registry(
      stubHost({
        fs: {
          ...host.fs,
          readFile: () => Promise.reject(error),
        },
      }),
    )
      .dispatch(
        call('read_file', { path: 'a.txt' }),
        ctx({ onToolLiveEvent: (e) => events.push(e) }),
      )
      .catch(() => undefined);
    return events.filter(
      (e) => typeof e === 'object' && e !== null && 'phase' in e && e.phase === 'completed',
    );
  }

  it('carries the fixed text of a RECOVERABLE denial as the completed row summary', async () => {
    const completed = await liveEventsFor(
      new HostRefusal('this path is protected and cannot be written', true),
    );
    expect(completed).toEqual([
      expect.objectContaining({
        outcome: 'denied',
        summary: 'this path is protected and cannot be written',
      }),
    ]);
  });

  it('adds no summary for a recoverable failure that is not a denial (its text is a host message, possibly with a path)', async () => {
    const completed = await liveEventsFor(
      new ToolExecutionError('read_file', 'ENOENT: /home/u/secret-project/notes.txt', undefined, {
        recoverable: true,
      }),
    );
    expect(completed).toEqual([expect.objectContaining({ outcome: 'failure' })]);
    expect(completed[0]).not.toHaveProperty('summary');
    expect(JSON.stringify(completed)).not.toContain('secret-project');
  });

  it('adds no summary for a fatal denial (its text never reaches the model, so it is not a row reason)', async () => {
    const completed = await liveEventsFor(new HostRefusal('a fatal refusal text', false));
    expect(completed).toEqual([expect.objectContaining({ outcome: 'denied' })]);
    expect(JSON.stringify(completed)).not.toContain('a fatal refusal text');
  });

  it("adds no summary for the person's own rejection — its words are theirs, not a refusal text", async () => {
    const completed = await liveEventsFor(
      new ToolDeniedByUserError('read_file', 'user_rejected', 'rejected', {
        explanation: 'because I said so',
      }),
    );
    expect(JSON.stringify(completed)).not.toContain('because I said so');
    expect(completed).toEqual([expect.objectContaining({ outcome: 'denied' })]);
    // No summary AT ALL: the user's message text is not a fixed refusal text, even though the rejection is recoverable.
    expect(completed[0]).not.toHaveProperty('summary');
  });
});

/* --- a hand-built process target without an argv fails closed (ADR-0118 §3) --- */

describe('ToolRegistry — a process target with no argv', () => {
  const processTool = (target: { command: string }): ToolDef =>
    ({
      id: 'plugin_proc',
      description: 'a hand-built process tool',
      argsSchema: z.object({}).strict(),
      parseArgs: (args: unknown) => z.object({}).strict().parse(args),
      llmVisibleParams: { type: 'object', properties: {}, additionalProperties: false },
      policy: { fsScoped: false, spawnsProcess: true, requiresGateApproval: false },
      policyTarget: () => target,
      dispatch: () => Promise.resolve('ran'),
    }) as unknown as ToolDef;

  const run = (target: { command: string }, allowedCommands: string[]): Promise<unknown> =>
    createToolRegistry({ tools: [processTool(target)], host: stubHost() }).dispatch(
      call('plugin_proc', {}),
      ctx({ grantedToolIds: new Set(['plugin_proc']), toolPolicy: { allowedCommands } }),
    );

  it('treats `command` as ONE program name: a multi-token entry never matches it', async () => {
    // The joined string `ls -la` is two tokens in the entry and one in the target: a string comparison would admit it.
    const err = await rejectsWith<ToolPolicyError>(run({ command: 'ls -la' }, ['ls -la']));
    expect(err.reason).toBe('command_not_allowed');
  });

  it('still admits a one-token program that the entry names exactly', async () => {
    await expect(run({ command: 'ls' }, ['ls'])).resolves.toBeDefined();
    const err = await rejectsWith<ToolPolicyError>(run({ command: 'ls' }, ['ls -la']));
    expect(err.reason).toBe('command_not_allowed');
  });
});

describe('workflow outcome reporting', () => {
  const approval = {
    approval: { confirm: () => Promise.resolve({ outcome: 'approve' as const }) },
  };
  const prepared = <T>(publish: () => Promise<T>) =>
    Object.assign(publish, {
      prepare: () => ({
        status: 'ready' as const,
        review: {
          kind: 'operation' as const,
          target: '.relavium/workflows/probe.relavium.yaml',
          fields: [{ name: 'YAML', value: 'normalized private text' }],
        },
        publish,
      }),
    });

  it('delivers YAML only to the private approval and never writes without a fresh confirmed preparation', async () => {
    const author = vi.fn(() => Promise.resolve({ status: 'refused' as const, reason: 'fixture' }));
    const request = call('author_workflow', { slug: 'probe', yaml: 'raw private text' });
    await expect(
      registry().dispatch(request, ctx({ ...approval, authorWorkflow: author })),
    ).rejects.toBeInstanceOf(ToolUnavailableError);
    const mismatch = prepared(author).prepare();
    mismatch.review.target = '.relavium/workflows/unrelated.relavium.yaml';
    await expect(
      registry().dispatch(
        request,
        ctx({ ...approval, authorWorkflow: Object.assign(author, { prepare: () => mismatch }) }),
      ),
    ).rejects.toBeInstanceOf(ToolUnavailableError);
    const changed = prepared(author).prepare();
    await expect(
      registry().dispatch(
        request,
        ctx({
          approval: {
            confirm: () => {
              changed.review.fields[0] = { name: 'YAML', value: 'different content' };
              return Promise.resolve({ outcome: 'approve' });
            },
          },
          authorWorkflow: Object.assign(author, { prepare: () => changed }),
        }),
      ),
    ).rejects.toBeInstanceOf(ToolUnavailableError);
    const authorWorkflow = prepared(author);
    await expect(registry().dispatch(request, ctx({ authorWorkflow }))).rejects.toBeInstanceOf(
      ToolUnavailableError,
    );
    const confirm = vi.fn();
    const declined = await registry().dispatch(
      request,
      ctx({
        approval: { confirm },
        authorWorkflow: Object.assign(author, {
          prepare: () => ({ status: 'refused' as const, reason: 'bad input' }),
        }),
      }),
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(unwrapUntrusted(declined.toolResult)).toMatchObject({
      isError: true,
      result: { status: 'refused', reason: 'bad input' },
    });
    expect(declined.events.result).toMatchObject({
      success: false,
      outputSummary: 'Workflow save refused',
    });
    const live = vi.fn();
    const attempt = (accept: boolean) =>
      registry().dispatch(
        request,
        ctx({
          authorWorkflow: prepared(author),
          effectAttempt: { providerAttempt: 1, toolCallId: 'session-tool:42:0' },
          onToolLiveEvent: live,
          approval: {
            confirm: (r, _signal, review) => {
              expect(r.preview.path).toBe('.relavium/workflows/probe.relavium.yaml');
              expect(review?.privateReview?.fields.at(-1)?.value).toBe('normalized private text');
              expect(JSON.stringify([r, review?.preview])).not.toContain('private text');
              return Promise.resolve(accept ? { outcome: 'approve' } : { outcome: 'reject' });
            },
          },
        }),
      );
    await expect(attempt(false)).rejects.toBeInstanceOf(ToolDeniedByUserError);
    expect(live).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'completed', outcome: 'denied', writeOutcome: 'declined' }),
    );
    expect(author).not.toHaveBeenCalled();
    const out = await attempt(true);
    expect(author).toHaveBeenCalledOnce();
    expect(author).toHaveBeenCalledWith(undefined, expect.any(Function));
    expect(JSON.stringify([live.mock.calls, out.events])).not.toContain('private text');
  });

  it('retains a refused workflow save as an error on replay', async () => {
    const reg = registry();
    const authorWorkflow = vi.fn(() =>
      Promise.resolve({ status: 'refused' as const, reason: 'Invalid input type' }),
    );
    const context = ctx({ ...approval, authorWorkflow: prepared(authorWorkflow) });
    const request = call('author_workflow', { slug: 'probe', yaml: 'bad' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await reg.dispatch(request, context);
      expect(unwrapUntrusted(out.toolResult).isError).toBe(true);
      expect(out.events.result).toMatchObject({
        success: false,
        outputSummary: 'Workflow save refused',
      });
    }
    expect(authorWorkflow).toHaveBeenCalledOnce();
  });

  it.each([
    undefined,
    {},
    { status: 'unknown' },
    { status: 'saved' },
    { status: 'saved', slug: 'other', path: 'ok', display: 'ok', note: 'ok' },
    { status: 'saved', slug: 'probe', path: '', display: '  ', note: '' },
  ])('never confirms an invalid save result %j, including replay', async (invalid) => {
    const reg = registry();
    const live = vi.fn();
    // A plain JavaScript delegate can violate the TypeScript return contract.
    const authorWorkflow = vi.fn(() => Promise.resolve(invalid));
    const context = Object.assign(ctx({ ...approval, onToolLiveEvent: live }), {
      authorWorkflow: prepared(authorWorkflow),
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await reg.dispatch(
        call('author_workflow', { slug: 'probe', yaml: 'bad' }),
        context,
      );
      expect(unwrapUntrusted(out.toolResult)).toMatchObject({ isError: true });
      expect(out.events.result).toMatchObject({
        success: false,
        outputSummary: 'Workflow save unconfirmed',
      });
      expect(live).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: 'completed', outcome: 'failure' }),
      );
    }
    expect(authorWorkflow).toHaveBeenCalledOnce();
  });

  it.each([12, 4096])(
    'preserves both projections of an unconfirmed save at %i bytes',
    async (maxBytes) => {
      const reg = registry();
      const authorWorkflow = vi.fn(() => Promise.resolve({}));
      const context = Object.assign(
        ctx({
          ...approval,
          limits: { maxBytes, maxLines: 5 },
          config: { outputMapping: { code: 'status' } },
        }),
        { authorWorkflow: prepared(authorWorkflow) },
      );
      const request = call('author_workflow', { slug: 'probe', yaml: 'bad' });
      const first = await reg.dispatch(request, context);
      const replay = await reg.dispatch(request, context);
      expect(first.output).toEqual({ code: 'unconfirmed' });
      expect(first.truncated).toBe(maxBytes === 12);
      expect(replay.replayed).toBe(true);
      expect(replay.output).toEqual(first.output);
      expect(replay.truncated).toBe(first.truncated);
      expect(unwrapUntrusted(replay.toolResult)).toEqual(unwrapUntrusted(first.toolResult));
      expect(authorWorkflow).toHaveBeenCalledOnce();
    },
  );

  it('does not treat a legacy truncated save label as a validated receipt', async () => {
    const authorWorkflow = vi.fn();
    const outputMapping = { code: 'status' };
    const context = ctx({ authorWorkflow, config: { outputMapping } });
    const replay = () =>
      Promise.resolve({
        outcome: 'replay' as const,
        result: {
          v: 2,
          hasValue: true,
          value: 'truncated',
          truncated: true,
          summary: 'Workflow saved',
          outputMapping,
          hasMappedValue: true,
          mapped: { code: 'failed' },
        },
      });
    const out = await registry().dispatch(call('author_workflow', { slug: 'probe', yaml: 'bad' }), {
      ...context,
      effects: { ...context.effects, inspectReplay: replay, prepare: replay },
    });
    expect(out.replayed).toBe(true);
    expect(out.output).toEqual({ code: 'unconfirmed' });
    expect(unwrapUntrusted(out.toolResult).isError).toBe(true);
    expect(out.events.result).toMatchObject({
      success: false,
      outputSummary: 'Workflow save unconfirmed',
    });
    expect(authorWorkflow).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'keeps a truncated workflow save outcome on replay (saved=%s)',
    async (saved) => {
      const reg = registry();
      const detail = 'detail'.repeat(300);
      const authorWorkflow = vi.fn(() =>
        Promise.resolve(
          saved
            ? {
                status: 'saved' as const,
                slug: 'probe',
                path: 'file',
                display: 'probe',
                note: detail,
              }
            : { status: 'refused' as const, reason: detail },
        ),
      );
      const context = ctx({
        ...approval,
        authorWorkflow: prepared(authorWorkflow),
        limits: { maxBytes: 100, maxLines: 5 },
      });
      for (let attempt = 0; attempt < 2; attempt++) {
        const out = await reg.dispatch(
          call('author_workflow', { slug: 'probe', yaml: 'probe' }),
          context,
        );
        expect(out.truncated).toBe(true);
        expect(out.replayed === true).toBe(attempt === 1);
        expect(unwrapUntrusted(out.toolResult).isError).toBe(saved ? undefined : true);
        expect(out.events.result).toMatchObject({
          success: saved,
          outputSummary: saved ? 'Workflow saved' : 'Workflow save refused',
        });
      }
      expect(authorWorkflow).toHaveBeenCalledOnce();
    },
  );

  const results: RunWorkflowResult[] = [
    {
      status: 'completed',
      workflowId: 'probe',
      outputs: {},
      summary: [],
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
      durationMs: 1,
      note: 'done',
    },
    { status: 'queued', workflow: 'probe', note: 'Awaiting confirmation' },
    { status: 'failed', reason: 'Agent failed', partialOutputs: { result: 'private content' } },
    { status: 'failed', reason: 'Stopped', cancelled: true },
    { status: 'refused', reason: 'Invalid input type' },
  ];
  it('retains the initiating response limit across result truncation without copying output', async () => {
    const live = vi.fn();
    const out = await registry().dispatch(
      call('run_workflow', { yaml: 'fixture' }),
      ctx({
        limits: { maxBytes: 100, maxLines: 5 },
        onToolLiveEvent: live,
        runWorkflow: () =>
          Promise.resolve({
            status: 'failed' as const,
            reason: 'diagnostic',
            summary: [
              {
                nodeId: 'review',
                status: 'failed' as const,
                failure: 'initiating' as const,
                evidence: {
                  stage: 'tools' as const,
                  send: 'received' as const,
                  cause: 'response_call_limit' as const,
                },
              },
            ],
            partialOutputs: { sibling: 'private'.repeat(100) },
          }),
      }),
    );
    expect(out.truncated).toBe(true);
    expect(live).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'completed',
        workflowStatus: 'failed',
        workflowCause: 'response_call_limit',
      }),
    );
    expect(JSON.stringify(live.mock.calls)).not.toContain('private');
  });
  it.each(results.map((result, index) => ({ result, index })))(
    'preserves the $result.status result and reports its outcome (case $index)',
    async ({ result }) => {
      const live = vi.fn();
      const success = result.status === 'completed' || result.status === 'queued';
      const out = await registry().dispatch(
        call(
          'run_workflow',
          result.status === 'queued' ? { workflow: 'probe' } : { yaml: 'fixture' },
        ),
        ctx({ onToolLiveEvent: live, runWorkflow: () => Promise.resolve(result) }),
      );
      expect(unwrapUntrusted(out.toolResult)).toEqual({
        type: 'tool_result',
        toolCallId: 'c1',
        result,
        ...(!success ? { isError: true } : {}),
      });
      expect(out.events.result).toMatchObject({
        success,
        outputSummary: 'Workflow ' + result.status,
      });
      expect(live).toHaveBeenCalledWith(
        expect.objectContaining({
          phase: 'completed',
          outcome: success ? 'success' : 'failure',
          summary: 'Workflow ' + result.status,
          workflowStatus: result.status,
        }),
      );
    },
  );
});

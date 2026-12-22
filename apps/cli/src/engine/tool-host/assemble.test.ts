import { createCliInvocation } from '../../process/invocation.js';
import { nativeProcessesForInvocation } from '../../process/native-process-owner.js';
import { witnessNativeToolProcess } from '../../commands/native-forwarding.test-support.js';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BUILTIN_TOOLS,
  createInMemoryEffectJournal,
  createToolRegistry,
  ToolUnavailableError,
  type ToolDef,
  type ToolHost,
} from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { assembleToolEnv, wiredToolIds } from './assemble.js';

/**
 * The factory is the single seam both surfaces use (ADR-0055). These tests pin the three profiles' wired arms
 * (read-only chat, the full-capability `chat-read-write` host that closes the 2.5.E egress/os deferral, and the
 * author-trusted run host), the read-only fail-close, the chat-tier clamp, and the advertise-filter's tool→arm
 * mapping (the subtle MCP-vs-egress case).
 */

let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-env-')));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
});

describe('assembleToolEnv', () => {
  it('lets a scheduled timer cancel a large prepared diff before approval or dispatch', async () => {
    const { host } = assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'chat-read-write',
      fsScopeTier: 'sandboxed',
      workspaceDir: workspace,
    });
    const controller = new AbortController();
    const release = vi.fn();
    const execute = vi.fn();
    const confirm = vi.fn();
    const effects = createInMemoryEffectJournal({
      kind: 'run',
      runId: 'r',
      nodeId: 'n',
      attempt: 1,
    });
    const prepare = vi.spyOn(effects, 'prepare');
    let timerFired = false;
    const fs = host.fs!;
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: {
        ...host,
        fs: {
          ...fs,
          prepareWrite: async () => {
            setTimeout(() => {
              timerFired = true;
              controller.abort();
            }, 0);
            await Promise.resolve();
            return {
              path: 'a',
              before: 'a\n'.repeat(5000),
              after: 'b\n'.repeat(5000),
              execute,
              release,
            };
          },
        },
      },
    });
    await expect(
      registry.dispatch(
        { type: 'tool_call', id: 'id', name: 'write_file', args: { path: 'a', content: 'b' } },
        {
          nodeId: 'n',
          grantedToolIds: new Set(['write_file']),
          config: {},
          toolPolicy: {},
          fsScope: 'sandboxed',
          gateApproved: false,
          effects,
          effectSlot: 0,
          signal: controller.signal,
          approval: { confirm },
        },
      ),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(timerFired).toBe(true);
    expect(release).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it('carries native authority inertly, then registers a real process in the original invocation', async () => {
    const invocation = createCliInvocation();
    const nativeProcesses = nativeProcessesForInvocation(invocation);
    const exitListeners = process.listenerCount('exit');
    assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'chat-read-write',
      fsScopeTier: 'project',
      workspaceDir: workspace,
      ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
    });
    expect(invocation.registry.activeOwners).toBe(0);
    expect(process.listenerCount('exit')).toBe(exitListeners);
    await witnessNativeToolProcess(nativeProcesses, invocation, workspace);
    expect(process.listenerCount('exit')).toBe(exitListeners);
  });

  it('chat-read-only: fs reads a real file but write_file fail-closes as tool_unavailable; process is wired', async () => {
    await writeFile(join(workspace, 'a.txt'), 'hello');
    const { host, policy } = assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'chat-read-only',
      fsScopeTier: 'sandboxed',
      workspaceDir: workspace,
    });
    expect(host.fs).toBeDefined();
    expect(host.process).toBeDefined();
    expect((await host.fs!.readFile('a.txt', {})).content).toBe('hello'); // the wired read actually works
    await expect(host.fs!.writeFile('b.txt', 'x', {})).rejects.toBeInstanceOf(ToolUnavailableError);
    expect(policy).toEqual({}); // chat default: empty allowlists ⇒ run_command denied, git_status pre-approved
  });

  it('workflow-read-write: fs can write', async () => {
    const { host } = assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'workflow-read-write',
      fsScopeTier: 'sandboxed',
      workspaceDir: workspace,
    });
    const fs = host.fs;
    expect(fs).toBeDefined();
    if (fs === undefined) return;
    const written = await fs.writeFile('out.txt', 'data', {});
    expect(written.bytesWritten).toBe(4);
    expect((await fs.readFile('out.txt', {})).content).toBe('data');
  });

  it('does NOT wire egress or os for the read-only chat or the workflow-run profile', () => {
    for (const profile of ['chat-read-only', 'workflow-read-write'] as const) {
      const { host } = assembleToolEnv({
        operatorHomeDir: workspace,
        profile,
        fsScopeTier: 'sandboxed',
        workspaceDir: workspace,
      });
      expect(host.egress).toBeUndefined();
      expect(host.os).toBeUndefined();
    }
  });

  it('chat-read-write: the full-capability host wires fs-write + process + egress + os (ADR-0057)', async () => {
    const { host, policy } = assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'chat-read-write',
      fsScopeTier: 'sandboxed',
      workspaceDir: workspace,
    });
    expect(host.fs).toBeDefined();
    expect(host.process).toBeDefined();
    expect(host.egress).toBeDefined(); // the egress arm — gated by the ADR-0057 approval floor at the session
    expect(host.os).toBeDefined(); // the os arm (clipboard/notify) — non-governed, gated by the advertise-filter
    // fs is write-capable (readOnly:false) — its writes are gated by the approval floor + protected-paths, not
    // by capability absence; a plain in-workspace write succeeds at the host layer.
    const written = await host.fs!.writeFile('w.txt', 'data', {});
    expect(written.bytesWritten).toBe(4);
    expect(policy).toEqual({});
  });

  it('chat-read-write: clamps the `full` tier to `project` (a write-capable chat still cannot read whole-FS)', async () => {
    const outside = join(workspace, '..', 'outside-rw-clamp');
    await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'secret.txt'), 'SECRET');
    try {
      const { host } = assembleToolEnv({
        operatorHomeDir: workspace,
        profile: 'chat-read-write',
        fsScopeTier: 'full',
        workspaceDir: workspace,
      });
      await expect(host.fs!.readFile(join(outside, 'secret.txt'), {})).rejects.toThrow();
    } finally {
      await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('chat-read-write: threads the egress credentialRef resolver into the egress arm (host-side bearer)', async () => {
    let resolvedRef: string | undefined;
    const { host } = assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'chat-read-write',
      fsScopeTier: 'sandboxed',
      workspaceDir: workspace,
      egressCredentialResolver: (ref) => {
        resolvedRef = ref;
        return Promise.resolve(undefined);
      },
    });
    // A fetch to a non-resolving public host fails (no network in the unit env) AFTER consulting the resolver;
    // we only assert the resolver was threaded, not the (environment-dependent) network outcome.
    await host
      .egress!.fetch({ method: 'GET', url: 'https://example.test/x', credentialRef: 'kc:search' })
      .catch(() => undefined);
    expect(resolvedRef).toBe('kc:search');
  });

  it('clamps the `full` tier to `project` for chat (read-only does not stop whole-FS exfiltration)', async () => {
    const outside = join(workspace, '..', 'outside-clamp');
    await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'secret.txt'), 'SECRET');
    await writeFile(join(workspace, 'in.txt'), 'INSIDE');
    try {
      // chat-read-only + full ⇒ clamped to project (workspace-only): the OUTSIDE read is REJECTED, but an
      // IN-workspace read still works (so the clamp landed at project/workspace-only, not something stricter).
      const chat = assembleToolEnv({
        operatorHomeDir: workspace,
        profile: 'chat-read-only',
        fsScopeTier: 'full',
        workspaceDir: workspace,
      });
      const chatFs = chat.host.fs;
      expect(chatFs).toBeDefined();
      if (chatFs === undefined) return;
      await expect(chatFs.readFile(join(outside, 'secret.txt'), {})).rejects.toThrow();
      expect((await chatFs.readFile('in.txt', {})).content).toBe('INSIDE');
      // workflow-read-write + full ⇒ NOT clamped (author-trusted): the outside read succeeds.
      const run = assembleToolEnv({
        operatorHomeDir: workspace,
        profile: 'workflow-read-write',
        fsScopeTier: 'full',
        workspaceDir: workspace,
      });
      const runFs = run.host.fs;
      expect(runFs).toBeDefined();
      if (runFs === undefined) return;
      expect((await runFs.readFile(join(outside, 'secret.txt'), {})).content).toBe('SECRET');
    } finally {
      await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});

describe('wiredToolIds (advertise-filter)', () => {
  // The real factory pins the workspace. These tests inspect the advertised arms without dispatching work.
  const fsHost: ToolHost = assembleToolEnv({
    profile: 'workflow-read-write',
    fsScopeTier: 'sandboxed',
    workspaceDir: process.cwd(),
  }).host;
  const mcpHost: ToolHost = { ...fsHost, mcp: { call: () => Promise.resolve(undefined) } };
  const mcpCallDef = BUILTIN_TOOLS.find((d) => d.id === 'mcp_call');
  if (mcpCallDef === undefined) throw new Error('the mcp_call built-in is missing');
  const mcpTool: ToolDef = { ...mcpCallDef, id: 'mcp__server__read', source: 'mcp' };
  const defs = [...BUILTIN_TOOLS, mcpTool];

  it('keeps fs and Git tools when their arms are wired', () => {
    const grant = ['read_file', 'list_directory', 'git_status', 'git_inspect'];
    expect(wiredToolIds(grant, fsHost, defs)).toEqual(grant);
    const processOnly: ToolHost = fsHost.process === undefined ? {} : { process: fsHost.process };
    expect(wiredToolIds(grant, processOnly, defs)).toEqual([]);
  });

  it('drops egress (http/search) tools when the egress arm is absent', () => {
    const kept = wiredToolIds(['read_file', 'http_request', 'web_search'], fsHost, defs);
    expect(kept).toEqual(['read_file']); // egress not wired ⇒ http_request / web_search not advertised
  });

  it('keeps egress (http/search) tools on the full-capability chat-read-write host', () => {
    const fullHost: ToolHost = assembleToolEnv({
      operatorHomeDir: workspace,
      profile: 'chat-read-write',
      fsScopeTier: 'sandboxed',
      workspaceDir: '/tmp/relavium-advertise-full',
    }).host;
    const kept = wiredToolIds(['read_file', 'http_request', 'web_search'], fullHost, defs);
    expect(kept).toEqual(['read_file', 'http_request', 'web_search']); // egress wired ⇒ all advertised
  });

  it('keeps write_file because its fs arm is present (the read-only writeFile fail-closes at dispatch instead)', () => {
    // The advertise-filter is capability-presence based; the read-only fs writeFile is the authoritative gate.
    expect(wiredToolIds(['write_file'], fsHost, defs)).toEqual(['write_file']);
  });

  it('profile-aware (readOnly): drops a WRITE tool but keeps read/list on a read-only host (Step 15)', () => {
    // With `{ readOnly: true }` the filter stops advertising an always-denied write (its fs arm is wired but the
    // read-only arm refuses the write), the complement to the dispatch refusal — a read/list fs tool is unaffected.
    expect(
      wiredToolIds(['read_file', 'list_directory', 'write_file'], fsHost, defs, { readOnly: true }),
    ).toEqual(['read_file', 'list_directory']);
    // Default (read-write) is unchanged — write_file stays advertised.
    expect(wiredToolIds(['write_file'], fsHost, defs)).toEqual(['write_file']);
  });

  it('routes MCP tools (discovered + the mcp_call built-in) to host.mcp, not host.egress', () => {
    expect(wiredToolIds(['mcp__server__read', 'mcp_call'], fsHost, defs)).toEqual([]); // no host.mcp ⇒ dropped
    expect(wiredToolIds(['mcp__server__read', 'mcp_call'], mcpHost, defs)).toEqual([
      'mcp__server__read',
      'mcp_call',
    ]); // host.mcp present ⇒ both advertised
  });

  it('advertises discovery only when its declared filesystem operation is actually wired', () => {
    const fs = fsHost.fs;
    if (fs === undefined) throw new Error('missing fixture filesystem');
    const base: ToolHost = {
      fs: {
        readFile: fs.readFile.bind(fs),
        writeFile: fs.writeFile.bind(fs),
        listDirectory: fs.listDirectory.bind(fs),
      },
    };
    expect(
      wiredToolIds(['read_file', 'search_files', 'find_files'], fsHost, BUILTIN_TOOLS),
    ).toEqual(['read_file', 'search_files', 'find_files']);
    expect(wiredToolIds(['read_file', 'search_files', 'find_files'], base, BUILTIN_TOOLS)).toEqual([
      'read_file',
    ]);
    const stats = {
      entriesVisited: 0,
      filesScanned: 0,
      bytesScanned: 0,
      skippedBinary: 0,
      skippedOversize: 0,
      unreadable: 0,
      incomplete: false,
    };
    const host: ToolHost = {
      fs: {
        ...base.fs,
        readFile: fs.readFile.bind(fs),
        writeFile: fs.writeFile.bind(fs),
        listDirectory: fs.listDirectory.bind(fs),
        searchFiles: () => Promise.resolve({ matches: [], stats }),
      },
    };
    expect(wiredToolIds(['read_file', 'search_files', 'find_files'], host, BUILTIN_TOOLS)).toEqual([
      'read_file',
      'search_files',
    ]);
  });

  it('keeps an unknown granted id (a dynamically-registered tool resolved elsewhere)', () => {
    expect(wiredToolIds(['not_a_builtin'], fsHost, defs)).toEqual(['not_a_builtin']);
  });

  it('CR-73: drops delegate-backed tools (invoke_agent/read_media) when the caller wires no delegate', () => {
    // **The advertisement was permanently false, not merely best-effort.** Nothing in the tree sets
    // `ctx.invokeAgent` or `ctx.mediaRead`, so both tools were offered to every model granted them and every
    // call answered `tool_unavailable` — a backstop firing after the model had already committed the turn.
    expect(wiredToolIds(['read_file', 'invoke_agent', 'read_media'], fsHost, defs)).toEqual([
      'read_file',
    ]);
  });

  it('CR-73: keeps a delegate-backed tool when the caller declares that delegate — and only that one', () => {
    // The negative control for the test above: the filter drops these two for a REASON, not by id. A caller
    // that will set `ctx.mediaRead` gets `read_media` advertised, and `invoke_agent` still goes, because its
    // own delegate is still absent. Without this pair the first test would also pass if the filter simply
    // blacklisted both ids forever.
    expect(
      wiredToolIds(['invoke_agent', 'read_media'], fsHost, defs, { delegates: ['mediaRead'] }),
    ).toEqual(['read_media']);
    expect(
      wiredToolIds(['invoke_agent', 'read_media'], fsHost, defs, { delegates: ['invokeAgent'] }),
    ).toEqual(['invoke_agent']);
  });

  it('ADR-0132: ask_user is dropped unless the caller declares the askUser delegate — the SECOND advertise gate', () => {
    // `narrowToWired` applies this list to the EFFECTIVE grant; the engine's `delegateAvailable` is the first gate. If this
    // one did not know the delegate, the tool would vanish from the grant on an interactive driver that wired it.
    expect(wiredToolIds(['read_file', 'ask_user'], fsHost, defs)).toEqual(['read_file']);
    expect(wiredToolIds(['read_file', 'ask_user'], fsHost, defs, { delegates: [] })).toEqual([
      'read_file',
    ]);
    expect(
      wiredToolIds(['read_file', 'ask_user'], fsHost, defs, { delegates: ['askUser'] }),
    ).toEqual(['read_file', 'ask_user']);
    // Declaring a DIFFERENT delegate does not light it up.
    expect(
      wiredToolIds(['ask_user'], fsHost, defs, { delegates: ['mediaRead', 'invokeAgent'] }),
    ).toEqual([]);
  });

  it('CR-73: the delegate-backed built-ins actually DECLARE their delegate', () => {
    // The filter is only as good as the declaration it reads. A built-in that forgets `requiresDelegate`
    // falls through to `true` and is advertised again — which is exactly the state CR-73 found. Asserting on
    // the catalog (not on a fixture) is what makes a future delegate-backed tool fail here until it declares.
    const byId = new Map(BUILTIN_TOOLS.map((d) => [d.id, d]));
    expect(byId.get('invoke_agent')?.requiresDelegate).toBe('invokeAgent');
    expect(byId.get('read_media')?.requiresDelegate).toBe('mediaRead');
    expect(byId.get('ask_user')?.requiresDelegate).toBe('askUser');
    expect(byId.get('text_perspectives')?.requiresDelegate).toBe('textPerspectives');
    expect(byId.get('propose_note')?.requiresDelegate).toBe('noteProposal');
    expect(byId.get('recall_note')?.requiresDelegate).toBe('noteRecall');
    expect(byId.get('use_skill')?.requiresDelegate).toBe('useSkill');
    expect(byId.get('read_skill_file')?.requiresDelegate).toBe('readSkillFile');
    // And nothing else claims one — a stray declaration would silently un-advertise a working tool.
    expect(
      BUILTIN_TOOLS.filter((d) => d.requiresDelegate !== undefined)
        .map((d) => d.id)
        .sort(),
    ).toEqual([
      'ask_user',
      'author_workflow',
      'delegate_task',
      'delegation_control',
      'delegation_status',
      'invoke_agent',
      'list_agents',
      'list_workflows',
      'propose_note',
      'read_media',
      'read_skill_file',
      'recall_note',
      'run_workflow',
      'save_agent',
      'text_perspectives',
      'use_skill',
    ]);
  });

  it('keeps os tools (read_clipboard/notify) even when host.os is absent — the EA1 backstop is their gate', () => {
    // OS_POLICY carries no arm class (no fsScoped/spawnsProcess/egress), so requiredArmPresent falls through to
    // keep them: the advertise-filter is best-effort for os tools and the dispatch tool_unavailable backstop
    // (EA1) is their authoritative gate. `fsHost` has no `os` arm, yet both are still advertised.
    expect(wiredToolIds(['read_clipboard', 'notify'], fsHost, defs)).toEqual([
      'read_clipboard',
      'notify',
    ]);
  });
});

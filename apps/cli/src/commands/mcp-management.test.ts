import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareMcpRegistration, withMcpOperatorClaim } from '../config/write.js';
import * as servers from '../engine/mcp-servers.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import * as discoveryCache from '../mcp/discovery-cache.js';
import { readMcpToolDisplay } from '../mcp/discovery-cache.js';
import type { McpDiscovery } from '@relavium/mcp';
import { connectAttachedMcp } from '../mcp/attached-client.js';
import { approveMcpAttachment, inspectMcpAttachment } from '../mcp/attachment-authority.js';
import { prepareMcpAttachmentReview } from '../mcp/attachment-review.js';
import {
  networkAutoPermission,
  permittedNetworkTools,
  prepareNetworkAuto,
} from '../mcp/network-permission.js';
import {
  prepareNetworkAttachmentTarget,
  prepareMcpAttachmentTarget,
} from '../mcp/attachment-target.js';
import { readMcpRegistrations } from '../mcp/registrations.js';
import { inspectStdioSecret } from '../mcp/stdio-custody.js';
import { mcpSecretAccount } from '../secrets/mcp-secret.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import { captureIo, parseNdjson } from '../test-support.js';
import type { CommandInput } from './input.js';
import { installedNetworkProfiles } from '../web/installed-profiles.js';
import * as terminal from '../mcp/terminal-review.js';
import { offlineMcpEndpoint } from '../mcp/network-fixture.test-support.js';
import { createCliInvocation } from '../process/invocation.js';
import { executeLazyCommand } from './lazy-dispatch.js';

vi.mock('../secrets/os-keychain.js', () => ({ createOsKeychainStore: vi.fn() }));
vi.mock('../secrets/read-secret.js', () => ({ readSecretFromStdin: vi.fn() }));

const local = { name: 'fixture', transport: 'stdio', command: process.execPath } as const;
const tools = ['mcp_fixture_echo'];
const value = 'synthetic-local-fixture';
let context: { home: string; cwd: string };

beforeEach(() => {
  vi.resetAllMocks();
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-management-'));
  context = { home, cwd: home };
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(context.home, { recursive: true, force: true });
});

async function run(action: string, options: CommandInput['options'] = {}) {
  const capture = captureIo();
  const code = await executeLazyCommand(
    'mcp.' + action,
    { positionals: [local.name], options },
    {
      io: capture.io,
      global: {
        cwd: context.cwd,
        json: true,
        color: false,
        configPath: undefined,
        verbosity: 'normal',
      },
    },
  );
  expect(capture.out() + capture.err()).not.toContain(value);
  const records = parseNdjson(capture.out());
  expect(records).toMatchObject([{ schemaVersion: 1, action: 'mcp ' + action }]);
  return { code, record: records[0] };
}

it('validates MCP test, attachment and credential inputs before requesting local resources', async () => {
  const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue(undefined);
  expect(await run('test', { allowMcpStdio: ['invalid'] })).toMatchObject({
    code: 2,
    record: { status: 'refused', reason: 'invalid_stdio_digest' },
  });
  expect(await run('attach', { scope: 'workspace' })).toMatchObject({
    code: 2,
    record: { status: 'refused', reason: 'invalid_scope' },
  });
  expect(await run('set-secret', { scope: 'project' })).toMatchObject({
    code: 2,
    record: { status: 'refused', reason: 'invalid_scope' },
  });
  expect(connect).not.toHaveBeenCalled();
  expect(readSecretFromStdin).not.toHaveBeenCalled();
  expect(createOsKeychainStore).not.toHaveBeenCalled();
});

it('never borrows a process TTY for an invocation without native input', () => {
  const io = { ...captureIo().io, stdinIsTty: true, stdoutIsTty: true };
  const profiles = installedNetworkProfiles(io, {
    json: false,
    configPath: undefined,
  }).networkProfiles;
  expect(profiles?.tty?.isTTY).toBe(false);
});

async function approveLocal() {
  const [entry] = readMcpRegistrations(context);
  if (!entry) throw new Error('Missing local registration.');
  const target = await prepareMcpAttachmentTarget(context, entry, 'operator');
  if (!target) throw new Error('Missing local attachment target.');
  return approveMcpAttachment(
    target,
    {
      identity: { protocolVersion: '2025-11-25', peerVersion: 'fixture', toolListRevision: 0 },
      tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
    },
    tools,
    undefined,
    () => undefined,
  );
}

// Writing the local authority store requires a supported operator home.
describe.skipIf(process.platform === 'win32')('MCP management through shell dispatch', () => {
  beforeEach(async () => {
    await preparePermissionState();
    prepareMcpRegistration(context, { action: 'add', registration: local }).publish();
  });

  it.each(['disable', 'remove', 'edit'] as const)(
    'retires stored tool details after shell %s',
    async (action) => {
      const [entry] = readMcpRegistrations(context);
      if (!entry) throw new Error('Missing fixture');
      const partition = await discoveryCache.mcpDiscoveryKey(context, entry);
      if (!partition) throw new Error('Missing fixture partition');
      expect(
        await discoveryCache.retainMcpDiscovery(
          context,
          entry,
          partition,
          {
            identity: {
              protocolVersion: '2025-11-25',
              peerVersion: 'fixture',
              toolListRevision: 0,
            },
            tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
          },
          Date.now() - 1000,
          () => undefined,
          () => true,
        ),
      ).toBe(true);
      const options = action === 'edit' ? { arg: ['--version'] } : { force: true };
      const draft = await run(action, { ...options, dryRun: true });
      expect((await readMcpToolDisplay(context, entry))?.rows).toHaveLength(1);
      const revision = prepareMcpRegistration(
        context,
        action === 'edit'
          ? { action, registration: { ...local, args: ['--version'] } }
          : { action, name: local.name },
      ).revision;
      expect(draft.record).toMatchObject({ revision });
      expect(await run(action, { ...options, ifRevision: revision })).toMatchObject({
        code: 0,
        record: { outcome: 'committed', cleanupPending: false },
      });
      expect(await readMcpToolDisplay(context, entry)).toBeUndefined();
    },
  );
  it.each(['missing', 'malformed', 'no directory'])(
    'retires orphaned display names with a %s observation',
    async (damage) => {
      prepareMcpRegistration(context, {
        action: 'add',
        registration: { ...local, name: 'other' },
      }).publish();
      const cache = join(context.home, '.relavium', 'mcp-cache');
      const bytes = () => readFileSync(join(cache, 'display-v1'), 'utf8');
      let slot = '';
      const rows = readMcpRegistrations(context);
      for (const entry of rows) {
        const name = entry.registration.name;
        const partition = await discoveryCache.mcpDiscoveryKey(context, entry);
        if (!partition) throw new Error('Missing partition');
        if (name === local.name) slot = join(cache, 'v1', partition);
        expect(
          await discoveryCache.retainMcpDiscovery(
            context,
            entry,
            partition,
            {
              identity: {
                protocolVersion: '2025-11-25',
                peerVersion: 'fixture',
                toolListRevision: 0,
              },
              tools: [{ name: name + 'tool', inputSchema: { type: 'object' } }],
            },
            Date.now() - 1000,
            () => undefined,
            () => true,
          ),
        ).toBe(true);
      }
      expect(bytes()).toContain('fixturetool');
      expect(bytes()).toContain('othertool');
      const staged = [cache, join(cache, 'v1')].map((dir) => join(dir, '.pending-' + randomUUID()));
      for (const path of staged) writeFileSync(path, bytes(), { mode: 0o600 });
      if (damage === 'missing') rmSync(slot);
      else if (damage === 'malformed') writeFileSync(slot, '{');
      else rmSync(join(cache, 'v1'), { recursive: true });
      const draft = prepareMcpRegistration(context, { action: 'disable', name: local.name });
      expect(await run('disable', { ifRevision: draft.revision })).toMatchObject({
        code: 0,
        record: { outcome: 'committed', cleanupPending: damage === 'malformed' },
      });
      for (const path of staged) expect(existsSync(path)).toBe(false);
      expect(bytes()).not.toContain('fixturetool');
      expect(bytes().includes('othertool')).toBe(damage !== 'no directory');
    },
  );
  it('keeps a committed registration visible when cleanup fails', async () => {
    const draft = prepareMcpRegistration(context, { action: 'disable', name: local.name });
    vi.spyOn(discoveryCache, 'retireMcpDisplay').mockReturnValue(false);
    expect(await run('disable', { ifRevision: draft.revision })).toMatchObject({
      code: 0,
      record: { outcome: 'committed', cleanupPending: true },
    });
  });
  it.each(['operator', 'project'])(
    'reports an unresolved stdio attachment in %s scope',
    async (scope) => {
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { ...local, command: './missing-program' },
      }).publish();
      expect(await run('attach', { scope })).toMatchObject({
        code: 2,
        record: { status: 'refused', reason: 'stdio_unavailable' },
      });
    },
  );
  it('reviews network discovery and the exact selection before interactive shell attachment', async () => {
    prepareMcpRegistration(context, {
      action: 'edit',
      registration: { name: local.name, transport: 'http', url: 'https://docs.example/mcp' },
    }).publish();
    const endpoint = offlineMcpEndpoint({
      identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
      tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
    });
    vi.spyOn(discoveryCache, 'mcpDiscoveryInvalidation').mockReturnValue(() => false);
    const { io, out, err } = captureIo();
    vi.spyOn(terminal, 'mcpInteractiveTerminal').mockImplementation(({ commandLifetime }) =>
      commandLifetime
        ? { lifetime: commandLifetime, input: process.stdin, output: process.stdout }
        : undefined,
    );
    const review = vi.spyOn(terminal, 'reviewMcpDecision').mockResolvedValue('approved');
    const code = await executeLazyCommand(
      'mcp.attach',
      { positionals: [local.name], options: { scope: 'project', tool: tools } },
      {
        io: { ...io, stdinIsTty: true, stdoutIsTty: true },
        invocation: createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() }),
        global: {
          cwd: context.cwd,
          configPath: undefined,
          color: false,
          json: false,
          verbosity: 'normal',
        },
      },
    );
    expect(code).toBe(0);
    expect(out()).toContain('MCP attachment saved');
    expect(err()).toContain('Older MCP check may appear elsewhere. Test again.');
    expect(review.mock.calls.map(([, , action]) => action.title)).toEqual([
      'Network MCP discovery',
      'Network MCP attachment',
    ]);
    expect(endpoint.methods.filter((m) => m === 'tools/list')).toHaveLength(2);
    expect(endpoint.methods).not.toContain('tools/call');
    expect(networkAutoPermission(context, local.name, 'project').state).toBe('off');
    expect(createOsKeychainStore).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'withdraws Auto with an independent revision (missing attachment marker=%s)',
    async (stale) => {
      const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue(undefined);
      const scope = 'operator';
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { name: local.name, transport: 'http', url: 'https://docs.example/mcp' },
      }).publish();
      const [entry] = readMcpRegistrations(context);
      if (!entry) throw new Error('missing registration');
      const target = prepareNetworkAttachmentTarget(
        context,
        entry,
        scope,
        { current: () => true, enabled: () => true },
        'tools',
      );
      if (!target) throw new Error('missing target');
      const attachment = approveMcpAttachment(
        target,
        {
          identity: { protocolVersion: '2025-11-25', peerVersion: 'test', toolListRevision: 0 },
          tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
        },
        tools,
        undefined,
        () => {},
      );
      const auto = prepareNetworkAuto(
        target,
        attachment,
        { current: () => true, proof: 'e'.repeat(64) },
        { isTTY: true },
      )
        .review(tools)
        .publish(() => {});
      if (stale)
        rmSync(join(context.home, '.relavium', 'mcp-attachment-anchors-v1', target.subject));
      expect(await run('list')).toMatchObject({
        code: 0,
        record: {
          registrations: [
            {
              attachment: stale ? 'review_required' : 'approved',
              unattended: stale ? 'review_required' : 'unverified',
              attachments: [
                {
                  ...(stale ? {} : { revision: attachment }),
                  activeToolIds: stale ? [] : tools,
                  auto: {
                    version: auto,
                    ids: tools,
                    state: stale ? 'review_required' : 'unverified',
                  },
                },
              ],
            },
          ],
        },
      });
      const draft = prepareMcpRegistration(context, { action: 'disable', name: local.name });
      expect(await run('disable', { dryRun: true })).toMatchObject({
        record: { revision: draft.revision },
      });
      const withdraw = (ifRevision: string, force: boolean) =>
        run('detach', { scope, autoOnly: true, ifRevision, force });
      expect(await withdraw(attachment, true)).toMatchObject({
        code: 2,
        record: { reason: 'revision_changed' },
      });
      expect(await withdraw(auto, false)).toMatchObject({
        code: 2,
        record: { reason: 'confirmation_required' },
      });
      expect(networkAutoPermission(context, local.name, scope).state).toBe('approved');
      expect(await withdraw(auto, true)).toMatchObject({ code: 0, record: { autoOnly: true } });
      expect(await run('disable', { ifRevision: draft.revision })).toMatchObject({
        code: 2,
        record: { reason: 'revision_conflict' },
      });
      expect(networkAutoPermission(context, local.name, scope).state).toBe('off');
      expect(permittedNetworkTools(target, attachment)).toEqual(stale ? [] : tools);
      expect(await run('list')).toMatchObject({
        code: 0,
        record: { registrations: [{ unattended: 'none' }] },
      });
      expect(await run('attach', { scope, tool: tools })).toMatchObject({
        code: stale ? 2 : 0,
        record: stale
          ? { reason: 'interactive_approval_required' }
          : { revision: attachment, outcome: 'committed' },
      });
      expect(await run('attach', { scope, tool: ['mcp_fixture_extra'] })).toMatchObject({
        code: 2,
        record: { reason: 'interactive_approval_required' },
      });
      expect(connect).not.toHaveBeenCalled();
    },
  );
  it.each(['complete', 'partial', 'late failure'] as const)(
    'reports an uncertain previous check alongside the actual shell outcome (%s)',
    async (state) => {
      const live: McpDiscovery = {
        identity: { protocolVersion: '2025-11-25', peerVersion: value, toolListRevision: 0 },
        tools: [],
        ...(state === 'partial' ? { hasUnadmittedTools: true, omittedCount: 1 } : {}),
      };
      const [entry] = readMcpRegistrations(context);
      if (!entry) throw new Error('Missing fixture');
      const partition = await discoveryCache.mcpDiscoveryKey(context, entry);
      if (!partition) throw new Error('Missing fixture partition');
      await discoveryCache.retainMcpDiscovery(
        context,
        entry,
        partition,
        { identity: live.identity, tools: [{ name: 'echo', inputSchema: { type: 'object' } }] },
        Date.now() - 1000,
        () => undefined,
        () => true,
      );
      expect((await readMcpToolDisplay(context, entry))?.rows).toMatchObject([{ name: 'echo' }]);
      // Keep a real competing claim only during retirement, independent of custody.
      const invalidate = discoveryCache.mcpDiscoveryInvalidation;
      vi.spyOn(discoveryCache, 'mcpDiscoveryInvalidation').mockImplementation(
        (home, key, start) => {
          const observe = invalidate(home, key, start);
          return (...args) => withMcpOperatorClaim(home, () => observe(...args));
        },
      );
      const retain = vi.spyOn(discoveryCache, 'retainMcpDiscovery');
      vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
        capability: { call: () => Promise.reject(new Error('unexpected')) },
        toolDefs: [],
        skipped: [],
        childPids: [],
        toolIdsByServer: new Map(),
        readDiscovery: () => live,
        close: () => Promise.resolve(),
      });
      if (state === 'late failure')
        vi.spyOn(servers, 'closePreparedMcp').mockRejectedValue(
          new servers.McpConnectionFailedError(false, value),
        );
      for (const json of [false, true]) {
        const { io, out, err } = captureIo();
        const code = await executeLazyCommand(
          'mcp.test',
          { positionals: [local.name], options: {} },
          {
            io,
            global: {
              cwd: context.cwd,
              json,
              color: false,
              configPath: undefined,
              verbosity: 'normal',
            },
          },
        );
        expect(code).toBe(state === 'complete' ? 0 : 1);
        expect(out() + err()).not.toContain(value);
        if (json) {
          expect(err()).toBe('');
          expect(parseNdjson(out())).toEqual([
            {
              schemaVersion: 1,
              action: 'mcp test',
              transport: 'stdio',
              ...(state === 'late failure'
                ? { status: 'failed', reason: 'connection_refused' }
                : {
                    status: state === 'partial' ? 'partial' : 'ok',
                    ...(state === 'partial' ? { reason: 'partial_discovery' } : {}),
                    authentication: 'none',
                    discovery: state,
                    tools: 0,
                    skipped: state === 'partial' ? 1 : 0,
                    cached: false,
                  }),
            },
          ]);
        } else {
          expect(err()).toContain('Older MCP check may appear elsewhere. Test again.');
          expect(out() + err()).toContain(
            state === 'late failure' ? 'could not complete' : 'discovery ' + state,
          );
        }
      }
      expect(retain).not.toHaveBeenCalled();
      expect(await readMcpToolDisplay(context, entry)).toBeUndefined();
    },
  );
  it('retires names contradicted by a partial shell test without discarding an unchallenged observation', async () => {
    const [entry] = readMcpRegistrations(context);
    if (!entry) throw new Error('Missing fixture');
    const identity = { protocolVersion: '2025-11-25', peerVersion: 'fixture', toolListRevision: 0 };
    let observed: McpDiscovery | undefined = {
      identity,
      tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
    };
    vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
      capability: { call: () => Promise.reject(new Error('unexpected')) },
      toolDefs: [],
      skipped: [],
      childPids: [],
      toolIdsByServer: new Map(),
      hasToolsCapability: () => true,
      readDiscovery: () => observed,
      close: () => Promise.resolve(),
    });
    expect(await run('test')).toMatchObject({ code: 0, record: { cached: true } });
    const saved = await readMcpToolDisplay(context, entry);
    expect(saved?.rows).toMatchObject([{ name: 'echo' }]);
    observed = undefined;
    expect(await run('test')).toMatchObject({ code: 1 });
    expect(await readMcpToolDisplay(context, entry)).toEqual(saved);
    observed = { identity, tools: [], hasUnadmittedTools: true, omittedCount: 1 };
    expect(await run('test')).toMatchObject({ code: 1, record: { cached: false } });
    expect(await readMcpToolDisplay(context, entry)).toBeUndefined();
  });
  it.each([true, false])(
    'reports incomplete discovery separately from no tool capability (tools=%s)',
    async (hasTools) => {
      const call = vi.fn(() => Promise.resolve('unexpected'));
      const close = vi.fn(() => Promise.resolve());
      const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
        capability: { call },
        toolDefs: [],
        skipped: [],
        childPids: [],
        toolIdsByServer: new Map(),
        hasToolsCapability: () => hasTools,
        readDiscovery: () => undefined,
        close,
      });
      expect(await run('test')).toMatchObject({
        code: hasTools ? 1 : 0,
        record: {
          status: hasTools ? 'partial' : 'ok',
          discovery: hasTools ? 'partial' : 'not_supported',
          ...(hasTools ? { reason: 'partial_discovery' } : {}),
          cached: false,
          tools: 0,
          transport: 'stdio',
        },
      });
      expect(connect).toHaveBeenCalledOnce();
      expect(call).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledOnce();
    },
  );

  it('refuses oversized stdio input before calling the keychain', async () => {
    const previous = inspectStdioSecret(context.home, local.name);
    vi.mocked(readSecretFromStdin).mockResolvedValue('ä'.repeat(4096) + 'x');
    const set = vi.fn();
    vi.mocked(createOsKeychainStore).mockReturnValue({ get: () => null, set, delete: () => false });
    expect(await run('set-secret', { ifRevision: previous.token })).toMatchObject({
      code: 2,
      record: { status: 'refused', reason: 'credential_invalid' },
    });
    expect(set).not.toHaveBeenCalled();
    expect(inspectStdioSecret(context.home, local.name)).toEqual(previous);
  });

  it('sets and withdraws a stdio secret only at the reviewed revision', async () => {
    const stored = new Map<string, string>();
    vi.mocked(readSecretFromStdin).mockResolvedValue(value + '\n');
    vi.mocked(createOsKeychainStore).mockReturnValue({
      get: (account) => stored.get(account) ?? null,
      set: (account, secret) => {
        stored.set(account, secret);
      },
      delete: (account) => stored.delete(account),
    });
    const state = () => inspectStdioSecret(context.home, local.name);
    const prior = state().token;
    const set = await run('set-secret', { ifRevision: prior });
    const current = state();
    expect(current).toMatchObject({ state: 'approved', current: true });
    expect(current.token).not.toBe(prior);
    expect(set).toMatchObject({
      code: 0,
      record: {
        status: 'ok',
        outcome: 'committed',
        revision: current.token,
        cleanupPending: false,
      },
    });
    expect(stored.get(mcpSecretAccount(local.name))).toBe(value);
    for (const action of ['set-secret', 'remove-secret']) {
      expect(await run(action, { force: true, ifRevision: prior })).toMatchObject({
        code: 2,
        record: { status: 'refused', reason: 'revision_changed', outcome: 'conflict' },
      });
    }
    expect(await run('remove-secret', { ifRevision: current.token })).toMatchObject({
      code: 2,
      record: { reason: 'confirmation_required' },
    });
    expect(readSecretFromStdin).toHaveBeenCalledOnce();
    expect(state()).toEqual(current);
    expect(stored.size).toBe(1);
    const removed = await run('remove-secret', { force: true, ifRevision: current.token });
    expect(state()).toMatchObject({ state: 'withdrawn', current: true });
    expect(removed).toMatchObject({
      code: 0,
      record: { status: 'ok', outcome: 'committed', revision: state().token },
    });
    expect(stored.size).toBe(0);
  });

  it('repeats only an exact approved selection and requires confirmed current withdrawal', async () => {
    const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue(undefined);
    const scope = 'operator';
    const attach = (tool: string[]) => run('attach', { scope, tool });
    const refusal = { code: 2, record: { reason: 'interactive_approval_required' } };
    expect(await attach(tools)).toMatchObject(refusal);
    const revision = await approveLocal();
    expect(await attach(tools)).toMatchObject({
      code: 0,
      record: { status: 'ok', outcome: 'committed', scope, revision },
    });
    expect(await attach([])).toMatchObject(refusal);
    expect(await attach([...tools, 'mcp_fixture_other'])).toMatchObject(refusal);
    expect(await run('detach', { scope, ifRevision: revision })).toMatchObject({
      code: 2,
      record: { reason: 'confirmation_required' },
    });
    expect(await run('detach', { scope, force: true, ifRevision: 'stale' })).toMatchObject({
      code: 2,
      record: { reason: 'revision_changed', outcome: 'conflict' },
    });
    expect(inspectMcpAttachment(context, local.name, scope)).toMatchObject({
      state: 'approved',
      token: revision,
    });
    expect(await run('detach', { scope, force: true, ifRevision: revision })).toMatchObject({
      code: 0,
      record: { status: 'ok', outcome: 'committed', scope },
    });
    expect(inspectMcpAttachment(context, local.name, scope)?.state).toBe('withdrawn');
    expect(await attach(tools)).toMatchObject(refusal);
    expect(connect).not.toHaveBeenCalled();
  });

  it('permits a fresh reviewed network selection to replace a suspended stdio selection', async () => {
    const previous = await approveLocal();
    prepareMcpRegistration(context, {
      action: 'edit',
      registration: { name: local.name, transport: 'http', url: 'https://docs.example/mcp' },
    }).publish();
    const [entry] = readMcpRegistrations(context);
    if (!entry) throw new Error('missing registration');
    const profile = { current: () => true, enabled: () => true };
    const target = prepareNetworkAttachmentTarget(context, entry, 'operator', profile, 'tools');
    if (!target) throw new Error('missing target');
    const version = approveMcpAttachment(
      target,
      {
        identity: { protocolVersion: '2025-11-25', peerVersion: 'test', toolListRevision: 0 },
        tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
      },
      tools,
      previous,
      () => {},
    );
    expect(permittedNetworkTools(target, version)).toEqual(tools);
    expect(permittedNetworkTools(target, previous)).toEqual([]);
  });
  it.each(['http', 'sse', 'websocket'] as const)(
    'requires interactive review after stdio changes to %s',
    async (transport) => {
      const revision = await approveLocal();
      const endpoint =
        transport === 'websocket'
          ? { url: 'ws://127.0.0.1:4000/ws', allow_local_endpoint: true }
          : { url: 'https://fixture.invalid/mcp' };
      prepareMcpRegistration(context, {
        action: 'edit',
        registration: { name: local.name, transport, ...endpoint },
      }).publish();
      const [entry] = readMcpRegistrations(context);
      if (!entry) throw new Error('Missing network registration.');
      expect(entry.registration.transport).toBe(transport);
      const connect = vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue(undefined);
      for (const scope of ['operator', 'project'] as const) {
        expect(await run('attach', { scope, tool: tools })).toMatchObject({
          code: 2,
          record: { status: 'refused', reason: 'interactive_approval_required' },
        });
        await expect(
          prepareMcpAttachmentReview(
            context,
            { source: entry.source, namespace: local.name },
            scope,
            { assertAdmitting: () => undefined },
          ),
        ).rejects.toMatchObject({ reason: 'conflict' });
        await expect(prepareMcpAttachmentTarget(context, entry, scope)).resolves.toBeUndefined();
      }
      const consentGate = vi.fn(() => Promise.resolve(new Map()));
      const assertAdmitting = vi.fn();
      await expect(
        connectAttachedMcp(context, { cwd: context.cwd, consentGate, assertAdmitting }),
      ).resolves.toBeUndefined();
      expect(assertAdmitting).toHaveBeenCalledOnce();
      expect(consentGate).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
      expect(inspectMcpAttachment(context, local.name, 'operator')).toMatchObject({
        state: 'approved',
        token: revision,
      });
      expect(inspectMcpAttachment(context, local.name, 'project')).toBeUndefined();
    },
  );
});

import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMcpClient, type McpDiscovery } from '@relavium/mcp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { executeLazyCommand } from '../commands/lazy-dispatch.js';
import { prepareMcpRegistration } from '../config/write.js';
import { connectAgentMcp } from '../engine/mcp-servers.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import * as native from '../secrets/os-keychain.js';
import { captureIo } from '../test-support.js';
import {
  approveMcpAttachment,
  mcpAttachmentVersion,
  mcpLiveToolProofs,
  withdrawMcpAttachment,
} from './attachment-authority.js';
import { prepareMcpAttachmentTarget, currentMcpAttachmentTarget } from './attachment-target.js';
import { prepareMcpCredentialReview } from './credential-review.js';
import {
  mcpDiscoveryInvalidation,
  mcpDiscoveryKey,
  retainMcpDiscovery,
} from './discovery-cache.js';
import { authoredRegistrationChecks } from './authored-client.js';
import { readMcpManagementView } from './management-view.js';
import { readMcpRegistrations } from './registrations.js';
import { inspectStdioSecret, writeStdioSecret } from './stdio-custody.js';
import { testMcpConnection } from './test-connection.js';

const remote = { name: 'local', transport: 'http', url: 'https://example.invalid/mcp' } as const;
const local = { name: 'local', transport: 'stdio', command: process.execPath } as const;
const live: McpDiscovery = {
  identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
  tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
};

describe.skipIf(process.platform === 'win32')(
  'MCP registration authority across host boundaries',
  () => {
    let context: { home: string; cwd: string };
    const entry = () => {
      const [row] = readMcpRegistrations(context);
      if (!row) throw new Error('missing registration');
      return row;
    };
    const target = async () => {
      const result = await prepareMcpAttachmentTarget(context, entry(), 'operator');
      if (!result) throw new Error('missing target');
      return result;
    };
    beforeEach(async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-review-'));
      context = { home, cwd: home };
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      rmSync(context.home, { recursive: true, force: true });
    });

    it('preflights the whole decision before replacing the marker and keeps a changed transport withdrawable', async () => {
      prepareMcpRegistration(context, { action: 'add', registration: local }).publish();
      const program = await target();
      const revision = approveMcpAttachment(
        program,
        live,
        ['mcp_local_echo'],
        undefined,
        () => undefined,
      );
      const many = {
        ...live,
        tools: Array.from({ length: 256 }, (_, i) => ({
          name: 'a'.repeat(95) + i,
          inputSchema: { type: 'object' },
        })),
      };
      const ids = mcpLiveToolProofs('local', many).map(({ id }) => id);
      expect(ids).toHaveLength(256);
      expect(() => approveMcpAttachment(program, many, ids, revision, () => undefined)).toThrow(
        /fewer MCP tools/,
      );
      expect(mcpAttachmentVersion(program)).toBe(revision);
      prepareMcpRegistration(context, { action: 'edit', registration: remote }).publish();
      const view = await readMcpManagementView(context);
      expect(view.registrations[0]).toMatchObject({
        transport: 'http',
        attachment: 'review_required',
        attachments: [{ revision }],
      });
      withdrawMcpAttachment(context, 'local', 'operator', revision, () => undefined);
      expect((await readMcpManagementView(context)).registrations[0]?.attachments).toEqual([]);
    });

    it('binds spaced references to inventory and authority revisions and reports interrupted stdio withdrawal', async () => {
      prepareMcpRegistration(context, {
        action: 'add',
        registration: { ...local, env: { TOKEN: '{{ secrets.fixture }}' } },
      }).publish();
      const program = await target();
      expect((await readMcpManagementView(context)).registrations[0]?.credentialNames).toEqual([
        'fixture',
      ]);
      const keys = {
        get: () => 'synthetic-value',
        set: () => undefined,
        delete: () => {
          throw new KeychainUnavailableError('fixture');
        },
      };
      writeStdioSecret(
        context.home,
        'fixture',
        'synthetic-value',
        inspectStdioSecret(context.home, 'fixture').token,
        keys,
        () => undefined,
      );
      expect(currentMcpAttachmentTarget(program)).toBe(false);
      vi.spyOn(native, 'createOsKeychainStore').mockReturnValue(keys);
      const selection = { source: 'operator', namespace: 'local' };
      const review = prepareMcpCredentialReview(
        context,
        selection,
        'fixture',
        true,
        createNativePromptChannel().flow,
        'home',
        () => undefined,
      );
      await expect(review.publish()).resolves.toBe('disarmed');
      const stale = prepareMcpCredentialReview(
        context,
        selection,
        'fixture',
        true,
        createNativePromptChannel().flow,
        'home',
        () => undefined,
      );
      prepareMcpRegistration(context, { action: 'remove', name: 'local' }).publish();
      await expect(stale.publish()).resolves.toBe('unconfirmed');
    });

    it('allows only declared inline ids when there is no registration to recheck', () => {
      const checks = authoredRegistrationChecks(
        context,
        [],
        [{ id: 'docs', transport: 'stdio', command: process.execPath }],
      );
      expect(checks.current('docs')).toBe(true);
      expect(checks.current('other')).toBe(false);
      expect(() => checks.assertCurrent('other')).toThrow('registration changed');
    });

    it.each([local, remote])(
      'fences a previously connected $transport registration after disable and re-enable',
      async (registration) => {
        prepareMcpRegistration(context, { action: 'add', registration }).publish();
        const call = vi.fn(() => Promise.resolve('ok'));
        let gate: ((name: string, dispatch: () => Promise<void>) => Promise<void>) | undefined;
        const dispatch = vi.fn(() => Promise.resolve());
        const client = await connectAgentMcp([{ ref: 'local' }], {
          cwd: context.cwd,
          authoredContext: context,
          registrations: [entry().registration],
          consentGate: () => Promise.resolve(new Map()),
          startMcpClient: () =>
            Promise.resolve({
              capability: { call },
              installStdioToolAdmission: (_, admission) => {
                gate = admission;
                return true;
              },
              toolDefs: [],
              skipped: [],
              childPids: [],
              toolIdsByServer: new Map([['local', ['mcp_local_echo']]]),
              close: () => Promise.resolve(),
            }),
        });
        if (client === undefined) throw new Error('missing client');
        const input = { server: 'local', tool: 'echo', args: {} };
        expect(client.availableToolIds?.()).toEqual(new Set(['mcp_local_echo']));
        await expect(client.capability.call(input)).resolves.toBe('ok');
        await expect(client.capability.call({ ...input, server: 'other' })).rejects.toThrow();
        if (registration.transport === 'stdio') {
          if (!gate) throw new Error('Missing program gate');
          await gate('a-different-tool', dispatch);
          expect(dispatch).toHaveBeenCalledOnce();
        } else expect(gate).toBeUndefined();
        for (const action of ['disable', 'enable'] as const) {
          prepareMcpRegistration(context, { action, name: 'local' }).publish();
          await expect(client.capability.call(input)).rejects.toThrow();
          if (gate) {
            await expect(gate('echo', dispatch)).rejects.toThrow();
            expect(dispatch).toHaveBeenCalledOnce();
          }
          expect(client.availableToolIds?.()).toEqual(new Set());
        }
        expect(call).toHaveBeenCalledOnce();
        await client.close();
      },
    );

    recordingCase(
      'warns about partial discovery without calling a tool or copying a server echo',
      async () => {
        prepareMcpRegistration(context, { action: 'add', registration: remote }).publish();
        const call = vi.fn(() => Promise.resolve('PRIVATE_RESPONSE'));
        await verifyRecording(['mcp_partial'], async () => {
          const result = await testMcpConnection(entry(), {
            cwd: context.cwd,
            startMcpClient: () =>
              Promise.resolve({
                capability: { call },
                toolDefs: [],
                skipped: [],
                childPids: [],
                toolIdsByServer: new Map(),
                close: () => Promise.resolve(),
              }),
          });
          expect(result.discovery).toBe('partial');
          expect(call).not.toHaveBeenCalled();
        });
      },
    );

    it('invalidates a superseded cache generation and records a successful resource-only connection', async () => {
      prepareMcpRegistration(context, { action: 'add', registration: remote }).publish();
      const row = entry();
      const key = await mcpDiscoveryKey(context, row);
      if (!key) throw new Error('missing key');
      const save = (startedAt: number) =>
        retainMcpDiscovery(
          context,
          row,
          key,
          live,
          startedAt,
          () => undefined,
          () => true,
        );
      expect(await save(Date.now() - 300)).toBe(true);
      const old = mcpDiscoveryInvalidation(context.home, key);
      old?.('local', { ...live, tools: [] });
      expect((await readMcpManagementView(context)).registrations[0]?.lastCheck).toBe('never');
      expect(await save(Date.now() - 200)).toBe(true);
      const prior = mcpDiscoveryInvalidation(context.home, key);
      expect(await save(Date.now() - 100)).toBe(true);
      prior?.('local', { ...live, tools: [] });
      expect((await readMcpManagementView(context)).registrations[0]?.tools).toBe(1);
      const result = await testMcpConnection(
        row,
        {
          cwd: context.cwd,
          startMcpClient: () =>
            startMcpClient([
              {
                id: 'local',
                captureDiscovery: true,
                open: () =>
                  Promise.resolve({
                    hasToolsCapability: () => false,
                    discoveryIdentity: () => live.identity,
                    listTools: () => Promise.reject(new Error('Unexpected listing')),
                    callTool: () => Promise.reject(new Error('Unexpected call')),
                    close: () => Promise.resolve(),
                  }),
              },
            ]),
        },
        (snapshot, check, unsupported) =>
          retainMcpDiscovery(
            context,
            row,
            key,
            snapshot,
            Date.now(),
            () => undefined,
            check,
            unsupported,
          ),
      );
      expect(result).toMatchObject({ discovery: 'not_supported', cached: true, tools: 0 });
      expect((await readMcpManagementView(context)).registrations[0]).toMatchObject({
        lastCheck: 'not_supported',
        tools: 0,
      });
    });

    it('requires reviewed credentials for a shell network attachment', async () => {
      vi.stubEnv('HOME', context.home);
      vi.stubEnv('USERPROFILE', context.home);
      prepareMcpRegistration(context, {
        action: 'add',
        registration: { ...remote, auth: { mode: 'bearer', secret: 'offline' } },
      }).publish();
      const keys = vi.spyOn(native, 'createOsKeychainStore').mockImplementation(() => {
        throw new Error('unexpected native operation');
      });
      for (const [action, argument, reason] of [
        ['attach', 'local', 'attachment_target_unavailable'],
        ['set-secret', 'offline', 'binding_required'],
        ['test', 'local', 'credential_binding_required'],
      ] as const) {
        const io = captureIo({});
        const code = await executeLazyCommand(
          'mcp.' + action,
          {
            positionals: [argument],
            options: action === 'set-secret' ? { server: 'local' } : { scope: 'operator' },
          },
          {
            io: io.io,
            global: {
              cwd: context.cwd,
              configPath: undefined,
              color: false,
              json: true,
              verbosity: 'normal',
            },
          },
        );
        expect(code).toBe(2);
        expect(JSON.parse(io.out())).toMatchObject({ status: 'refused', reason });
      }
      expect(keys).not.toHaveBeenCalled();
    });
  },
);

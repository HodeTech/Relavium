import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { McpAuthorityDatabaseError } from '@relavium/db';

import {
  globalConfigPath,
  McpRegistrationCredentialFieldsError,
  McpRegistrationRestrictedError,
  prepareMcpRegistration,
} from '../config/write.js';
import { connectAgentMcp, type ConnectAgentMcpOptions } from '../engine/mcp-servers.js';
import { testMcpConnection } from './test-connection.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import { connectAttachedMcp } from './attached-client.js';
import {
  approveMcpAttachment,
  inspectMcpAttachment,
  mcpAttachmentVersion,
  mcpLiveToolProofs,
  withdrawMcpAttachment,
} from './attachment-authority.js';
import { prepareMcpAttachmentReview } from './attachment-review.js';
import {
  currentMcpAttachmentTarget,
  prepareMcpAttachmentTarget,
  prepareMcpStdioTestTarget,
} from './attachment-target.js';
import { prepareMcpConnectionReview } from './connection-review.js';
import { mcpDiscoveryKey, readMcpToolDisplay, retainMcpDiscovery } from './discovery-cache.js';
import { readMcpManagementView } from './management-view.js';
import { readMcpRegistrations } from './registrations.js';

const renameFault = vi.hoisted(() => ({ target: '' }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync(
      source: Parameters<typeof actual.renameSync>[0],
      destination: Parameters<typeof actual.renameSync>[1],
    ) {
      if (destination === renameFault.target) throw new Error('fixture config rename failure');
      actual.renameSync(source, destination);
    },
  };
});

describe.skipIf(process.platform === 'win32')(
  'attached MCP stdio capability through the SDK',
  () => {
    it('uses the runtime namespace encoding for non-BMP tool names', () => {
      expect(
        mcpLiveToolProofs('server', {
          identity: { protocolVersion: '2025-11-25', peerVersion: 'test', toolListRevision: 0 },
          tools: [{ name: 'read😀', inputSchema: { type: 'object' } }],
        }),
      ).toMatchObject([{ id: 'mcp_server_read__', name: 'read😀' }]);
    });

    it('preserves a project restriction after an attachment row disappears during restore', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-anchor-'));
      try {
        const context = { home, cwd: home };
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { name: 'local', transport: 'stdio', command: process.execPath },
        }).publish();
        const entry = readMcpRegistrations(context)[0];
        if (entry === undefined) throw new Error('Missing registration.');
        const operator = await prepareMcpAttachmentTarget(context, entry, 'operator');
        const project = await prepareMcpAttachmentTarget(context, entry, 'project');
        if (operator === undefined || project === undefined) throw new Error('Missing scope.');
        const live = {
          identity: { protocolVersion: '2025-11-25', peerVersion: 'fixture', toolListRevision: 0 },
          tools: [
            { name: 'read', inputSchema: { type: 'object' } },
            { name: 'write', inputSchema: { type: 'object' } },
          ],
        };
        const review = () => undefined;
        approveMcpAttachment(
          operator,
          live,
          ['mcp_local_read', 'mcp_local_write'],
          undefined,
          review,
        );
        const authority = join(home, '.relavium', 'mcp-authority.db');
        const prior = readFileSync(authority);
        approveMcpAttachment(project, live, ['mcp_local_read'], undefined, review);
        writeFileSync(authority, prior);

        expect(inspectMcpAttachment(context, 'local', 'project')).toMatchObject({
          state: 'repair_required',
        });
        expect(inspectMcpAttachment(context, 'local', 'operator')).toMatchObject({
          state: 'approved',
          current: true,
        });
        expect((await readMcpManagementView(context)).registrations[0]).toMatchObject({
          attachment: 'repair_required',
        });
        const consentGate = vi.fn(() => Promise.resolve(new Map([[operator.id, operator.spawn]])));
        await expect(
          connectAttachedMcp(context, { cwd: home, consentGate }),
        ).resolves.toBeUndefined();
        expect(consentGate).not.toHaveBeenCalled();

        const revision = mcpAttachmentVersion(project);
        expect(revision).toBeDefined();
        approveMcpAttachment(project, live, ['mcp_local_read'], revision, review);
        expect(inspectMcpAttachment(context, 'local', 'project')).toMatchObject({
          state: 'approved',
          current: true,
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('keeps approval withdrawable when the reviewed executable is no longer present', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-missing-executable-'));
      try {
        const context = { home, cwd: home };
        const command = join(home, 'local-program');
        writeFileSync(command, '#!/bin/sh\n', { mode: 0o700 });
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { name: 'local', transport: 'stdio', command },
        }).publish();
        const [entry] = readMcpRegistrations(context);
        if (entry === undefined) throw new Error('Missing registration.');
        const target = await prepareMcpAttachmentTarget(context, entry, 'operator');
        if (target === undefined) throw new Error('Missing review target.');
        const revision = approveMcpAttachment(
          target,
          {
            identity: {
              protocolVersion: '2025-11-25',
              peerVersion: 'fixture',
              toolListRevision: 0,
            },
            tools: [{ name: 'read', inputSchema: { type: 'object' } }],
          },
          ['mcp_local_read'],
          undefined,
          () => undefined,
        );
        unlinkSync(command);

        const { registrations } = await readMcpManagementView(context);
        expect(registrations).toMatchObject([
          {
            attachment: 'review_required',
            attachments: [{ scope: 'operator', revision, state: 'review_required' }],
          },
        ]);
        withdrawMcpAttachment(context, 'local', 'operator', revision, () => undefined);
        expect(inspectMcpAttachment(context, 'local', 'operator')?.state).toBe('withdrawn');
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('refuses ambiguous stdio paths before attaching or preparing one test spawn', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-path-'));
      try {
        // Fullwidth F looks like its ASCII sibling after the Home review scrub.
        const cwd = join(home, '\uff26ixture');
        mkdirSync(cwd);
        const context = { home, cwd };
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { name: 'local', transport: 'stdio', command: process.execPath },
        }).publish();
        const entry = readMcpRegistrations(context)[0];
        if (entry === undefined) throw new Error('Missing registration.');
        await expect(prepareMcpStdioTestTarget(context, entry)).rejects.toThrow(
          'a local program has a path that cannot be shown as it is',
        );
        await expect(prepareMcpAttachmentTarget(context, entry, 'operator')).rejects.toThrow(
          'a local program has a path that cannot be shown as it is',
        );
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it('refuses legacy credential options before Home Test or Attach reveals arguments', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-credential-option-'));
      try {
        const context = { home, cwd: home };
        const config = globalConfigPath(home);
        mkdirSync(join(home, '.relavium'), { mode: 0o700 });
        writeFileSync(
          config,
          '[[mcp_servers]]\nname = "legacy"\ntransport = "stdio"\n' +
            'command = "/bin/echo"\nargs = ["--accessToken", "fixture-opaque"]\n',
          { mode: 0o600 },
        );
        const native = {
          reserve: vi.fn<NativeProcessController['reserve']>(),
          observeMcp: vi.fn<NativeProcessController['observeMcp']>(),
        };
        const owner = { assertAdmitting: () => undefined, native };
        const selection = { source: 'operator', namespace: 'legacy' };
        await expect(prepareMcpConnectionReview(context, selection, owner)).rejects.toThrow(
          McpRegistrationCredentialFieldsError,
        );
        await expect(
          prepareMcpAttachmentReview(context, selection, 'operator', owner),
        ).rejects.toThrow(McpAuthorityDatabaseError);
        expect(native.reserve).not.toHaveBeenCalled();
        expect(native.observeMcp).not.toHaveBeenCalled();
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it.each(['changed', 'unsupported'])(
      'retires only the affected tool after schema discovery returns %s',
      async (schemaChange) => {
        await preparePermissionState();
        const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-attachment-'));
        try {
          const context = { home, cwd: home };
          const script = fileURLToPath(
            new URL('../../../../packages/mcp/test-fixtures/echo-mcp-server.mjs', import.meta.url),
          );
          const trigger = join(home, 'change-tool-list');
          prepareMcpRegistration(context, {
            action: 'add',
            registration: {
              name: 'fixture',
              transport: 'stdio',
              command: process.execPath,
              args: [script, trigger, schemaChange],
            },
          }).publish();
          const entry = readMcpRegistrations(context)[0];
          if (entry === undefined) throw new Error('Missing registration.');
          const target = await prepareMcpAttachmentTarget(context, entry, 'operator');
          if (target === undefined) throw new Error('Missing stdio proof.');
          const notify = vi.fn();
          const options: ConnectAgentMcpOptions = {
            cwd: home,
            onCacheCleanupUnconfirmed: notify,
            consentGate: () => Promise.resolve(new Map([[target.id, target.spawn]])),
          };
          await expect(connectAttachedMcp(context, options)).resolves.toBeUndefined();
          const review = await connectAgentMcp([{ ref: 'fixture' }], {
            ...options,
            registrations: [entry.registration],
            captureDiscovery: true,
          });
          if (review === undefined) throw new Error('Missing discovery client.');
          let revision: string;
          let cacheFile: string;
          try {
            const live = review.readDiscovery?.(target.id);
            if (live === undefined) throw new Error('Missing complete discovery.');
            const key = await mcpDiscoveryKey(context, entry);
            if (!key) throw new Error('Missing cache partition.');
            cacheFile = join(realpathSync.native(home), '.relavium', 'mcp-cache', 'v1', key);
            expect(
              await retainMcpDiscovery(
                context,
                entry,
                key,
                live,
                Date.now(),
                () => undefined,
                () => true,
              ),
            ).toBe(true);
            revision = approveMcpAttachment(
              target,
              live,
              ['mcp_fixture_echo', 'mcp_fixture_add'],
              undefined,
              () => undefined,
            );
          } finally {
            await review.close();
          }
          const onIsolationSkip = vi.fn();
          const unexpectedStart = vi.fn(() => Promise.reject(new Error('must not start')));
          await expect(
            connectAttachedMcp(context, {
              ...options,
              requireIsolation: true,
              onIsolationSkip,
              startMcpClient: unexpectedStart,
            }),
          ).resolves.toBeUndefined();
          expect(unexpectedStart).not.toHaveBeenCalled();
          expect(onIsolationSkip).toHaveBeenCalledWith(
            expect.stringContaining('Isolated mode skipped local MCP'),
          );
          const attached = await connectAttachedMcp(context, options);
          if (attached === undefined) throw new Error('Missing approved discovery.');
          try {
            expect(attached.attachmentObservations()).toEqual([{ server: target.id, tools: 2 }]);
            expect(attached.availableToolIds()).toEqual(
              new Set(['mcp_fixture_echo', 'mcp_fixture_add']),
            );
            expect(attached.toolDefs.map(({ id }) => id)).toEqual([
              'mcp_fixture_echo',
              'mcp_fixture_add',
            ]);
            await expect(
              attached.capability.call({ server: target.id, tool: 'whoami', args: {} }),
            ).rejects.toThrow();
            const call = { server: target.id, tool: 'echo', args: { text: 'fixture' } };
            await expect(attached.capability.call(call)).resolves.toMatchObject({ isError: false });
            prepareMcpRegistration(context, {
              action: 'add',
              registration: {
                name: 'network-fixture',
                transport: 'http',
                url: 'https://example.invalid/mcp',
              },
            }).publish();
            expect(currentMcpAttachmentTarget(target)).toBe(true);
            expect(await readMcpToolDisplay(context, entry)).toBeDefined();
            expect(notify).not.toHaveBeenCalled();
            // Exercise an unwritable cache at the atomic replacement boundary.
            if (schemaChange === 'changed') renameFault.target = cacheFile;
            try {
              writeFileSync(trigger, 'fixture');
              await expect.poll(() => attached.availableToolIds()).toEqual(new Set());
            } finally {
              renameFault.target = '';
            }
            expect(notify).toHaveBeenCalledTimes(schemaChange === 'changed' ? 1 : 0);
            expect(await readMcpToolDisplay(context, entry)).toBeUndefined();
            expect(attached.attachmentObservations()).toEqual([{ server: target.id }]);
            const program = await prepareMcpStdioTestTarget(context, entry);
            expect(program).toBeDefined();
            await testMcpConnection(entry, options, undefined, program);
            expect(
              (await readMcpManagementView(context)).registrations[0]?.attachments,
            ).toMatchObject([{ retiredToolIds: ['mcp_fixture_add'] }]);
            await attached.refreshToolDiscovery(new AbortController().signal);
            expect(attached.attachmentObservations()).toEqual([{ server: target.id, tools: 1 }]);
            expect(attached.availableToolIds()).toEqual(new Set(['mcp_fixture_echo']));
            await expect(
              attached.capability.call({ server: target.id, tool: 'add', args: { a: 1, b: 2 } }),
            ).rejects.toThrow();
            rmSync(trigger);
            const reopened = await connectAttachedMcp(context, options);
            if (reopened === undefined)
              throw new Error('The unchanged sibling tool should remain eligible.');
            try {
              expect(reopened.availableToolIds()).toEqual(new Set(['mcp_fixture_echo']));
            } finally {
              await reopened.close();
            }
            const local = (await readMcpManagementView(context)).registrations.find(
              ({ serverId }) => serverId === 'fixture',
            );
            expect(local).toMatchObject({
              attachment: 'review_required',
              attachments: [{ retiredToolIds: ['mcp_fixture_add'] }],
            });
            renameFault.target = globalConfigPath(realpathSync.native(home));
            try {
              expect(() =>
                prepareMcpRegistration(context, { action: 'remove', name: target.name }).publish(),
              ).toThrow(McpRegistrationRestrictedError);
            } finally {
              renameFault.target = '';
            }
            expect(
              readMcpRegistrations(context).some(
                ({ registration }) => registration.name === target.name,
              ),
            ).toBe(true);
            expect(inspectMcpAttachment(context, target.name, 'operator')?.state).toBe('withdrawn');
            prepareMcpRegistration(context, { action: 'remove', name: target.name }).publish();
            expect(inspectMcpAttachment(context, target.name, 'operator')?.state).toBe('withdrawn');
            expect(mcpAttachmentVersion(target)).not.toBe(revision);
            expect(() =>
              withdrawMcpAttachment(context, target.name, 'operator', revision, () => undefined),
            ).toThrow();
            expect(attached.availableToolIds()).toEqual(new Set());
            expect(attached.attachmentObservations()).toEqual([{ server: target.id }]);
            await expect(attached.capability.call(call)).rejects.toThrow();
            const startMcpClient = vi.fn();
            await expect(
              connectAttachedMcp(context, { ...options, startMcpClient }),
            ).resolves.toBeUndefined();
            expect(startMcpClient).not.toHaveBeenCalled();
          } finally {
            await attached.close();
          }
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      },
    );
  },
);

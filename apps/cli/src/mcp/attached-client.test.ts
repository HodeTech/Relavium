import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { prepareMcpRegistration } from '../config/write.js';
import { connectAgentMcp, type ConnectAgentMcpOptions } from '../engine/mcp-servers.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { connectAttachedMcp } from './attached-client.js';
import { approveMcpAttachment, withdrawMcpAttachment } from './attachment-authority.js';
import { prepareMcpAttachmentTarget } from './attachment-target.js';
import { readMcpRegistrations } from './registrations.js';

describe.skipIf(process.platform === 'win32')(
  'attached MCP stdio capability through the SDK',
  () => {
    it('requires live exact tool scope and fences the selected tool after a withdrawal', async () => {
      await preparePermissionState();
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-attachment-'));
      try {
        const context = { home, cwd: home };
        const script = fileURLToPath(
          new URL('../../../../packages/mcp/test-fixtures/echo-mcp-server.mjs', import.meta.url),
        );
        prepareMcpRegistration(context, {
          action: 'add',
          registration: {
            name: 'fixture',
            transport: 'stdio',
            command: process.execPath,
            args: [script],
          },
        }).publish();
        const entry = readMcpRegistrations(context)[0];
        if (entry === undefined) throw new Error('Missing registration.');
        const target = await prepareMcpAttachmentTarget(context, entry, 'operator');
        if (target === undefined) throw new Error('Missing stdio proof.');
        const options: ConnectAgentMcpOptions = {
          cwd: home,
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
        try {
          const live = review.readDiscovery?.(target.id);
          if (live === undefined) throw new Error('Missing complete discovery.');
          revision = approveMcpAttachment(target, live, ['mcp_fixture_echo'], 0, () => undefined);
        } finally {
          await review.close();
        }
        const attached = await connectAttachedMcp(context, options);
        if (attached === undefined) throw new Error('Missing approved discovery.');
        try {
          expect(attached.availableToolIds()).toEqual(new Set(['mcp_fixture_echo']));
          expect(attached.toolDefs.map(({ id }) => id)).toEqual(['mcp_fixture_echo']);
          await expect(
            attached.capability.call({ server: target.id, tool: 'add', args: { a: 1, b: 2 } }),
          ).rejects.toThrow();
          const call = { server: target.id, tool: 'echo', args: { text: 'fixture' } };
          await expect(attached.capability.call(call)).resolves.toMatchObject({ isError: false });
          expect(
            withdrawMcpAttachment(context, target.name, 'operator', revision, () => undefined),
          ).not.toBe(revision);
          expect(attached.availableToolIds()).toEqual(new Set());
          await expect(attached.capability.call(call)).rejects.toThrow();
        } finally {
          await attached.close();
        }
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });
  },
);

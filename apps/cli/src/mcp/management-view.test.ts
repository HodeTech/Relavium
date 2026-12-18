import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { stringify } from 'smol-toml';
import { describe, expect, it } from 'vitest';

import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';
import { readMcpManagementView } from './management-view.js';
import { prepareMcpRegistrationReview } from './registration-review.js';

const reportTiming = process.env['RELAVIUM_MCP_VIEW_TIMING'] === '1';

describe.skipIf(process.platform === 'win32')('local MCP management projection', () => {
  it('omits key-shaped declared names and references while retaining removal by safe selection', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-view-legacy-'));
    try {
      const root = join(home, '.relavium');
      mkdirSync(root, { mode: 0o700 });
      const credential = 'sk-proj-' + 'a'.repeat(52);
      writeFileSync(
        join(root, 'config.toml'),
        stringify({
          mcp_servers: [
            {
              name: credential,
              transport: 'http',
              url: 'https://fixture.invalid/name',
              auth: { mode: 'bearer', secret: 'safe-reference' },
            },
            {
              name: 'legacy-bearer',
              transport: 'http',
              url: 'https://fixture.invalid/bearer',
              auth: { mode: 'bearer', secret: credential },
            },
            {
              name: 'legacy-stdio',
              transport: 'stdio',
              command: '/bin/echo',
              env: { TOKEN: '{{secrets.' + credential + '}}', SAFE: '{{secrets.safe-reference}}' },
            },
          ],
        }),
        { mode: 0o600 },
      );
      const context = { home, cwd: home };
      const { registrations: rows } = await readMcpManagementView(context);
      expect(JSON.stringify(rows)).not.toContain(credential);
      const masked = rows.find((row) => row.serverId === 'Registration name withheld');
      expect(masked?.namespace).toMatch(/^legacy\/[a-f0-9]{64}$/u);
      expect(rows.find((row) => row.serverId === 'legacy-bearer')?.credentialNames).toEqual([]);
      expect(rows.find((row) => row.serverId === 'legacy-stdio')?.credentialNames).toEqual([
        'safe-reference',
      ]);
      if (masked === undefined) throw new Error('Missing masked legacy registration.');
      const removal = prepareMcpRegistrationReview(context, {
        action: 'remove',
        selection: { source: 'operator', namespace: masked.namespace },
      });
      expect(removal.lines.join('\n')).not.toContain(credential);
      removal.publish();
      expect((await readMcpManagementView(context)).registrations).toHaveLength(2);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('lists 300 authenticated registrations from local facts without reading credentials', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-view-'));
    try {
      const root = join(home, '.relavium');
      mkdirSync(root, { mode: 0o700 });
      writeFileSync(
        join(root, 'config.toml'),
        stringify({
          mcp_servers: Array.from({ length: 300 }, (_, i) => ({
            name: 'fixture-' + i,
            transport: 'http',
            url: 'https://fixture.invalid/mcp/' + i,
            auth: { mode: 'bearer', secret: 'review-' + i },
          })),
        }),
        { mode: 0o600 },
      );
      // Exercise the populated authority store's local-read path without provisioning a credential.
      withLocalMcpAuthority(home, true, () => mcpDigest(['fixture']));
      const timings: number[] = [];
      for (let i = 0; i < (reportTiming ? 31 : 1); i += 1) {
        const start = performance.now();
        const { registrations: rows } = await readMcpManagementView({ home, cwd: home });
        timings.push(performance.now() - start);
        expect(rows).toHaveLength(300);
        expect(
          rows.every((row) => row.credential === 'binding_required' && row.lastCheck === 'never'),
        ).toBe(true);
      }
      if (reportTiming) {
        const [first, ...repeat] = timings;
        repeat.sort((left, right) => left - right);
        process.stdout.write(
          JSON.stringify({ first, warmP50: repeat[14], warmP95: repeat[28] }) + '\n',
        );
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('returns bounded pages and can locate an operator selection beyond the first page', async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-view-paging-'));
    try {
      const root = join(home, '.relavium');
      mkdirSync(root, { mode: 0o700 });
      writeFileSync(
        join(root, 'config.toml'),
        stringify({
          mcp_servers: Array.from({ length: 513 }, (_, index) => ({
            name: 'server-' + index,
            transport: 'http',
            url: 'https://fixture.invalid/mcp',
          })),
        }),
        { mode: 0o600 },
      );
      const context = { home, cwd: home };
      const first = await readMcpManagementView(context);
      expect(first).toMatchObject({ total: 513, offset: 0, nextOffset: 512 });
      expect(first.registrations).toHaveLength(512);
      const second = await readMcpManagementView(context, { offset: first.nextOffset ?? 0 });
      expect(second).toMatchObject({
        total: 513,
        offset: 512,
        previousOffset: 0,
        registrations: [{ serverId: 'server-512' }],
      });
      expect(await readMcpManagementView(context, { query: 'SERVER-512' })).toMatchObject({
        total: 1,
        offset: 0,
        registrations: [{ serverId: 'server-512' }],
      });
      expect((await readMcpManagementView(context, { query: 'server-.*' })).total).toBe(0);
      expect((await readMcpManagementView(context, { query: 'https' })).total).toBe(513);
      expect(second.nextOffset).toBeUndefined();
      expect(
        await readMcpManagementView(context, {
          selection: { source: 'operator', namespace: 'server-512' },
        }),
      ).toEqual(second);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

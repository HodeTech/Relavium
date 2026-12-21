import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { describe, it, expect } from 'vitest';
import { runOfflineEngine } from './offline-engine.js';
import { z } from 'zod';

describe.skipIf(process.platform === 'win32')('offline cleanup after a create response', () => {
  it.each(['cancel', 'wrong-owner', 'warning', 'lost-response'])(
    'retires only a proven job after %s',
    async (scenario) => {
      const cwd = await mkdtemp(join(tmpdir(), 'rl-'));
      const socket = join(cwd, 's');
      const id = 'a'.repeat(64);
      const cancel = new AbortController();
      let checks = 0,
        deleted = false;
      let labels: Record<string, string> = {};
      const server = createServer((request, response) => {
        const ok = (value: unknown) => response.end(JSON.stringify(value));
        if (request.method === 'POST') {
          let body = '';
          request.on('data', (bytes: Buffer) => {
            body += bytes.toString();
          });
          request.on('end', () => {
            labels = z
              .object({ Labels: z.record(z.string(), z.string()) })
              .parse(JSON.parse(body)).Labels;
            if (scenario === 'lost-response') response.destroy();
            else ok({ Id: id, Warnings: scenario === 'warning' ? ['unsupported setting'] : null });
          });
        } else if (request.method === 'DELETE') {
          deleted = request.url === '/v1.47/containers/' + id + '?force=1&v=1';
          ok({});
        } else if (deleted) {
          response.writeHead(404);
          response.end();
        } else if (++checks === 1 && scenario === 'cancel') {
          cancel.abort();
          response.destroy();
        } else ok({ Id: id, Config: { Labels: scenario === 'wrong-owner' ? {} : labels } });
      });
      try {
        server.listen(socket);
        await once(server, 'listening');
        const execution = runOfflineEngine({
          socket,
          image: 'sha256:' + id,
          argv: ['pnpm', 'test'],
          files: [],
          timeout: 3000,
          signal: cancel.signal,
          admit: () => cancel.signal.throwIfAborted(),
          revalidate: () => Promise.resolve(),
        });
        if (scenario === 'wrong-owner' || scenario === 'lost-response')
          await expect(execution).rejects.toMatchObject({ stage: 'not-sent' });
        else await expect(execution).rejects.toThrow('could not be verified');
        expect(deleted).toBe(scenario === 'cancel' || scenario === 'warning');
        if (scenario === 'cancel') expect(checks).toBe(2);
      } finally {
        server.closeAllConnections();
        server.close();
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
});

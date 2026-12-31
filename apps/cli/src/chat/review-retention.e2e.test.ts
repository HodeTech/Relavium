import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { createClient, runMigrations, createSessionReviewStore } from '@relavium/db';
import { recoveryHistory } from './review-recovery.js';
const helper = (file: string) =>
  fileURLToPath(new URL('../engine/fixtures/' + file, import.meta.url));

it.each(['admitted', 'pending', 'promoting', 'committed', 'acknowledged', 'removed'])(
  'recovers after abrupt writer exit while %s',
  async (cut) => {
    const dir = mkdtempSync(join(tmpdir(), 'review-exit-'));
    const path = join(dir, 'history.db');
    const writer = spawn(process.execPath, [
      '--experimental-strip-types',
      '--no-warnings',
      '--import',
      helper('usage-coverage-crash-register.mjs'),
      helper('review-retention-worker.ts'),
      path,
      cut,
    ]);
    let ready = false,
      output = '',
      errors = '';
    const close = new Promise<void>((resolve) => writer.once('close', () => resolve()));
    writer.once('error', () => {
      errors = 'Spawn failed';
    });
    writer.stderr.on('data', (chunk: Buffer) => {
      errors += chunk.toString();
    });
    writer.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      if (output === 'READY\n') ready = writer.kill('SIGKILL');
    });
    const timeout = setTimeout(() => writer.kill('SIGKILL'), 20000);
    try {
      await close;
      expect(ready, errors).toBe(true);
      expect(writer.exitCode).not.toBe(0);
      const staged = cut === 'pending' || cut === 'promoting';
      for (let pass = 0; pass < 2; pass++) {
        const client = createClient(path);
        try {
          runMigrations(client.db, { dbPath: path });
          const access = {
            sessionId: 's',
            project: 'a'.repeat(64),
            recipient: 'b'.repeat(64),
            current: () => true,
            now: () => 201,
            policyRevision: () => 0,
            permits: () => true,
          };
          const history = recoveryHistory(client.db, access);
          const [entry] = history.list();
          if (!entry) throw Error('Missing operation');
          const result = history.inspect(entry.key);
          expect(result.report.supported).toBe(
            cut === 'admitted' ? 0 : staged || cut === 'removed' ? 185 : 186,
          );
          expect(result.report.results.filter((r) => r.state === 'unstarted')).toHaveLength(
            cut === 'admitted' ? 200 : 14,
          );
          if (staged) expect(result.report.results[185]?.state).toBe('pending');
          if (cut === 'removed') expect(result.report.results[11]?.state).toBe('withdrawn');
          const owners = createSessionReviewStore(client.db, access.now).usage(
            's',
            entry.key.operation,
          );
          expect(owners).toHaveLength(cut === 'admitted' ? 0 : 186);
          expect(result.uncertain).toBe(owners.length);
          expect(result.report.complete).toBe(false);
        } finally {
          client.sqlite.close();
        }
      }
    } finally {
      clearTimeout(timeout);
      if (writer.exitCode === null && writer.signalCode === null) writer.kill('SIGKILL');
      await close;
      rmSync(dir, { force: true, recursive: true });
    }
  },
  30000,
);

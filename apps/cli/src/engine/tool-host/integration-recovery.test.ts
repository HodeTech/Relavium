/** Interrupt the native editor at both receipt boundaries. A file's
 * contents cannot replace a missing outcome. The owner reconciles it. */
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { IntegrationReview } from '@relavium/core';
import { createNodeFsCapability } from './fs.js';
import { integrationReport } from '../../render/tui/integration-report.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
it.each(
  ['solo', 'team'].flatMap((method) =>
    ['edit', 'same-length', 'first', 'second', 'control'].map((stop) => ({ method, stop })),
  ),
)(
  'reconciles two reviewed changes after $stop · $method',
  async ({ method, stop }) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'integration-recovery-')));
    try {
      const workspaceDir = join(root, 'fixture');
      await mkdir(workspaceDir);
      const files = ['left', 'right', 'operator', 'originals'];
      const old = ['one:v1', 'two:v1', 'user', 'one:v1\ntwo:v1'];
      const after = ['one:v2', 'two:v2', 'user', 'one:v1\ntwo:v1'];
      const edit = (file: string, text: string) => writeFile(join(workspaceDir, file), text);
      await Promise.all(files.map((name, i) => edit(name, old[i] ?? '')));
      const context = { workspaceDir, operatorHomeDir: root, tier: 'sandboxed' as const };
      const read = async () =>
        Promise.all(files.map((name) => readFile(join(workspaceDir, name), 'utf8')));
      const observed: string[] = [];
      const reader = () => createNodeFsCapability({ ...context, readOnly: true });
      if (method === 'team')
        observed.push(
          ...(await Promise.all(
            files.map(async (name) => (await reader().readFile(name, {})).content),
          )),
        );
      else {
        const solo = reader();
        for (const name of files) observed.push((await solo.readFile(name, {})).content);
      }
      expect(observed).toEqual(old);
      const owner = createNodeFsCapability({ ...context, readOnly: false });
      const identity = (bytes: string[]) => digest(JSON.stringify(bytes));
      const changes = files.slice(0, 2).map((file, i) => ({
        file,
        before: digest(observed[i] ?? ''),
        after: digest(after[i] ?? ''),
        metadata: 'fixture',
        expectedCandidate: identity([...after.slice(0, i + 1), ...old.slice(i + 1)]),
        consumers: ['reader'],
        rule: 'migrate',
      }));
      const command = {
        executable: 'verify',
        arguments: 'old-data',
        directory: 'fixture',
        output: 'private',
        permission: 'one',
        environment: 'local',
        isolation: 'local',
      };
      const record = new IntegrationReview(owner, {
        scope: 'fixture',
        baseline: identity(old),
        operatorEdits: digest('user'),
        failures: [],
        checks: ['retained'],
        heldOut: ['retained'],
        command,
        changes,
      });
      for (const row of changes)
        record.observe({
          reader: 'migration',
          file: row.file,
          version: row.before,
          proposal: row.after,
          evidence: 'originals',
          rule: row.rule,
          severity: 'high',
        });
      expect(record.seal(owner, record.preview())).toBe(true);
      const executed: string[] = [];
      const conflict = stop === 'edit' || stop === 'same-length';
      for (const [i, row] of changes.entries()) {
        if (i === 1 && conflict) {
          await edit('right', stop === 'edit' ? 'changed by user' : 'two:v9');
          await edit('operator', 'unrelated');
        }
        const prepared = await owner.prepareWrite?.({
          kind: 'write',
          path: row.file,
          content: after[i] ?? '',
        });
        if (!prepared) throw Error();
        try {
          const ticket = record.begin(owner, 'fixture', identity(await read()), 'write-' + i, {
            ...row,
            before: digest(prepared.before ?? ''),
            after: digest(prepared.after),
          });
          if (!ticket) {
            expect(conflict && i === 1).toBe(true);
            break;
          }
          await prepared.execute();
          executed.push(row.file);
          if (stop === (i === 0 ? 'first' : 'second')) {
            record.stop(owner);
            expect(record.settle(owner, ticket, 'uncertain')).toBe(true);
            break;
          }
          const now = await read();
          expect(
            record.settle(owner, ticket, 'applied', {
              candidate: identity(now),
              content: digest(now[i] ?? ''),
              operatorEdits: digest(now[2] ?? ''),
            }),
          ).toBe(true);
        } finally {
          await prepared.release();
        }
      }
      const current = await read();
      const stamp = identity(current);
      expect(current[3]).toBe(old[3]);
      expect(current[0]).toBe(after[0]);
      expect(executed).toEqual(conflict || stop === 'first' ? ['left'] : ['left', 'right']);
      const summary = integrationReport(record, 'fixture', stamp).join(' ');
      const check = record.startCheck(owner, 'fixture', stamp, 'checks', command);
      if (stop === 'control') {
        expect(current).toEqual(after);
        if (!check) throw Error();
        expect(
          record.finishCheck(owner, check, {
            candidate: stamp,
            operation: 'checks',
            command,
            exit: 0,
            complete: true,
            observed: [{ id: 'retained', result: 'passed' }],
          }),
        ).toBe(true);
        expect(record.inspect('fixture', stamp).check).toBe('verified');
      } else {
        expect(check).toBeUndefined();
        const first = changes[0];
        if (!first) throw Error();
        expect(record.begin(owner, 'fixture', stamp, 'retry', first)).toBeUndefined();
        if (conflict) {
          expect(current.slice(1, 3)).toEqual([
            stop === 'edit' ? 'changed by user' : 'two:v9',
            'unrelated',
          ]);
          expect(summary).toContain('skipped');
        } else {
          expect(current[1]).toBe(stop === 'first' ? old[1] : after[1]);
          expect(summary).toContain('Reconcile the original');
          expect(record.inspect('fixture', stamp).files.map((row) => row.effect)).toEqual(
            stop === 'first' ? ['uncertain', 'skipped'] : ['applied', 'uncertain'],
          );
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);
